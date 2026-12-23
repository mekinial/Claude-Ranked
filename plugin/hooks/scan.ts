import type { EngineInterface } from 'claude-code'

import { dayOf } from './dates'
import {
  counter,
  emptyLedger,
  importHistory,
  parseLine,
  parseStatsCache,
} from './ledger'
import type { Entry } from './ledger'
import type { Ledger } from '../types'

const CHUNK = 4 * 1024 * 1024
const NEWLINE = 10
const MAX_DEPTH = 6

// Newer than the library types the plugin is checked against.
const { fromBase64 } = Uint8Array as unknown as {
  fromBase64: (text: string) => Uint8Array
}

export async function configDir($: EngineInterface): Promise<string> {
  const own = await $.env.get('CLAUDE_CONFIG_DIR')
  if (own) return own
  const home = (await $.env.get('HOME')) ?? (await $.env.get('USERPROFILE'))
  if (!home) throw new Error('no home folder')
  return `${home}/.claude`
}

type Transcript = { path: string; size: number }

/** Every transcript under the projects folder, subagents' own included. */
async function transcripts(
  $: EngineInterface,
  root: string,
  under = '',
  depth = 0,
): Promise<Transcript[]> {
  const entries = await $.fs.list(under ? `${root}/${under}` : root)
  const found: Transcript[] = []
  for (const { name, kind, size } of entries) {
    const path = under ? `${under}/${name}` : name
    if (kind === 'file' && name.endsWith('.jsonl')) found.push({ path, size })
    if (kind === 'dir' && name !== 'tool-results' && depth < MAX_DEPTH) {
      // A folder that went away meanwhile holds nothing to count.
      found.push(...(await transcripts($, root, path, depth + 1).catch(() => [])))
    }
  }
  return found
}

/** Reads what a transcript gained since `from`, whole lines only. */
async function readNew(
  $: EngineInterface,
  path: string,
  from: number,
  size: number,
): Promise<{ entries: Entry[]; offset: number }> {
  const entries: Entry[] = []
  let offset = from
  while (offset < size) {
    const { base64 } = await $.fs.read(path, { as: 'bytes', offset, length: CHUNK })
    const bytes = fromBase64.call(Uint8Array, base64)
    if (bytes.length === 0) break
    const end = bytes.lastIndexOf(NEWLINE) + 1
    if (end === 0) {
      // The last line is still being written: read it next time.
      if (bytes.length < CHUNK) break
      // One line longer than a read is a pasted file or picture, never usage.
      offset += bytes.length
      continue
    }
    for (const line of new TextDecoder().decode(bytes.subarray(0, end)).split('\n')) {
      const entry = parseLine(line)
      if (entry) entries.push(entry)
    }
    offset += end
  }
  return { entries, offset }
}

const isLedger = (value: unknown): value is Ledger =>
  (value as Ledger | undefined)?.version === 1

/**
 * Brings the stored record up to date with the transcripts and returns it.
 * Sessions share the record: one that finds another wrote first starts over.
 */
export async function scan($: EngineInterface): Promise<Ledger> {
  const config = await configDir($)
  const root = `${config}/projects`

  for (let attempt = 0; attempt < 4; attempt++) {
    const held = await $.store.get('ledger', { isVersioned: true })
    const ledger = isLedger(held.value)
      ? (structuredClone(held.value) as Ledger)
      : emptyLedger()
    const isFirst = ledger.lastScanAt === 0
    const now = await $.clock.now()

    const files = (await $.fs.exists(root)) ? await transcripts($, root) : []
    const tally = counter(ledger)
    const offsets: Record<string, number> = {}
    let hasNew = false
    for (const { path, size } of files) {
      const before = ledger.files[path] ?? 0
      // A file that shrank was rewritten; ids keep its messages from counting twice.
      const from = size < before ? 0 : before
      offsets[path] = from
      if (from === size) continue
      const read = await readNew($, `${root}/${path}`, from, size).catch(() => undefined)
      if (!read || read.offset === from) continue
      tally.add(read.entries)
      offsets[path] = read.offset
      hasNew = true
    }
    if (!isFirst && !hasNew) return ledger

    ledger.files = offsets
    tally.finish(now)
    if (isFirst) {
      const cache = await $.fs.read(`${config}/stats-cache.json`).catch(() => '')
      ledger.days = importHistory(ledger.days, parseStatsCache(cache), dayOf(now))
    }
    const { isSet } = await $.store.set('ledger', ledger, { ifVersion: held.version })
    if (isSet) return ledger
  }
  throw new Error('another session is updating the usage record')
}
