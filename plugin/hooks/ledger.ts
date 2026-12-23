import { addDays, dayOf, isDay, periodStart } from './dates'
import { costMicros } from './prices'
import type { Counts } from './prices'
import type { Bar, Cell, Days, Ledger, Period, Summary } from '../types'

// Copies of a message (a resumed or forked session repeats its history) are told
// apart by id for this long. Anything older had been read by the last scan.
const SEAL_DAYS = 35

export const emptyLedger = (): Ledger => ({
  version: 1,
  days: {},
  files: {},
  ids: {},
  lastScanAt: 0,
})

export type Entry = {
  /** Fixed-length hash of the message's id. */
  id: string
  day: string
  model: string
  cell: Cell
}

const ALPHABET =
  '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz-_'
const ID_LENGTH = 7

/** 42 bits of cyrb53: short enough to keep a month of ids in the store. */
export const shortId = (text: string): string => {
  let a = 0xdeadbeef
  let b = 0x41c6ce57
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i)
    a = Math.imul(a ^ c, 2654435761)
    b = Math.imul(b ^ c, 1597334677)
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909)
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909)
  let n = (b & 0x3ff) * 2 ** 32 + (a >>> 0)
  let out = ''
  for (let i = 0; i < ID_LENGTH; i++) {
    out += ALPHABET[n % 64]
    n = Math.floor(n / 64)
  }
  return out
}

const count = (value: unknown): number =>
  typeof value === 'number' && Number.isFinite(value) && value > 0
    ? Math.floor(value)
    : 0

/** One transcript line's usage, or undefined where it carries none. */
export const parseLine = (line: string): Entry | undefined => {
  if (!line.includes('"usage"')) return undefined
  let row: any
  try {
    row = JSON.parse(line)
  } catch {
    return undefined
  }
  const message = row?.message
  const usage = message?.usage
  const at = Date.parse(row?.timestamp)
  if (row?.type !== 'assistant' || !usage || Number.isNaN(at)) return undefined
  if (typeof message.model !== 'string' || message.model === '<synthetic>') {
    return undefined
  }

  const written = count(usage.cache_creation_input_tokens)
  const hour = Math.min(
    written,
    count(usage.cache_creation?.ephemeral_1h_input_tokens),
  )
  const n: Counts = {
    input: count(usage.input_tokens),
    output: count(usage.output_tokens),
    cacheRead: count(usage.cache_read_input_tokens),
    cacheWrite5m: written - hour,
    cacheWrite1h: hour,
  }
  const cost = costMicros(message.model, n, {
    isFast: usage.speed === 'fast',
    isUsOnly: usage.inference_geo === 'us',
    webSearches: count(usage.server_tool_use?.web_search_requests),
  })

  return {
    id: shortId(`${message.id ?? row.uuid}:${row.requestId ?? ''}`),
    day: dayOf(at),
    model: message.model,
    cell: [n.input, n.output, n.cacheRead, written, cost],
  }
}

export const cellTokens = (c: Cell): number => c[0] + c[1] + c[2] + c[3]

const plus = (a: Cell | undefined, b: Cell): Cell =>
  a ? [a[0] + b[0], a[1] + b[1], a[2] + b[2], a[3] + b[3], a[4] + b[4]] : b

/** The first day whose messages are still told apart by id. */
export const sealedBefore = (lastScanAt: number): string =>
  lastScanAt === 0 ? '2000-01-01' : addDays(dayOf(lastScanAt), -SEAL_DAYS)

/** Counts messages into a ledger, each once however often it is written. */
export const counter = (ledger: Ledger) => {
  const sealed = sealedBefore(ledger.lastScanAt)
  const seen = new Set<string>()
  for (const joined of Object.values(ledger.ids)) {
    for (let i = 0; i < joined.length; i += ID_LENGTH) {
      seen.add(joined.slice(i, i + ID_LENGTH))
    }
  }
  const fresh = new Map<string, string[]>()
  let added = 0

  return {
    /** `entries` of one file. A reply is written a line per block, last one final. */
    add(entries: readonly Entry[]) {
      const last = new Map(entries.map(one => [one.id, one]))
      for (const { id, day, model, cell } of last.values()) {
        if (day < sealed || seen.has(id)) continue
        seen.add(id)
        const ids = fresh.get(day)
        if (ids) ids.push(id)
        else fresh.set(day, [id])
        const models = (ledger.days[day] ??= {})
        models[model] = plus(models[model], cell)
        added++
      }
    },
    /** Files the ids and drops those no later scan needs. */
    finish(now: number): number {
      for (const [day, ids] of fresh) {
        ledger.ids[day] = (ledger.ids[day] ?? '') + ids.join('')
      }
      const keep = sealedBefore(now)
      for (const day of Object.keys(ledger.ids)) {
        if (day < keep) delete ledger.ids[day]
      }
      ledger.lastScanAt = now
      return added
    },
  }
}

/**
 * The history in Claude Code's own `stats-cache.json` (behind /stats), which
 * outlives the transcripts. It has tokens per model per day, and the split into
 * input, output and cache per model only, so each day gets its share of that.
 */
export const parseStatsCache = (text: string): Days => {
  let cache: any
  try {
    cache = JSON.parse(text)
  } catch {
    return {}
  }
  const days: Days = {}
  for (const one of Array.isArray(cache?.dailyActivity) ? cache.dailyActivity : []) {
    if (isDay(one?.date) && count(one.messageCount) > 0) days[one.date] ??= {}
  }

  const daily = (Array.isArray(cache?.dailyModelTokens) ? cache.dailyModelTokens : [])
    .filter((one: any) => isDay(one?.date))
    .sort((a: any, b: any) => (a.date < b.date ? -1 : 1))
  for (const [model, use] of Object.entries<any>(cache?.modelUsage ?? {})) {
    if (model === '<synthetic>') continue
    const whole = [
      count(use?.inputTokens),
      count(use?.outputTokens),
      count(use?.cacheReadInputTokens),
      count(use?.cacheCreationInputTokens),
    ] as const
    const rows = daily
      .map((one: any) => [one.date, count(one.tokensByModel?.[model])] as const)
      .filter(([, tokens]: readonly [string, number]) => tokens > 0)
    const sum = rows.reduce((n: number, [, tokens]: readonly [string, number]) => n + tokens, 0)

    // Shares are taken off a running total, so rounding never loses a token.
    let upTo = 0
    for (const [day, tokens] of rows) {
      const share = (n: number) =>
        Math.round((n * (upTo + tokens)) / sum) - Math.round((n * upTo) / sum)
      const [input, output, read, write] = whole.map(share) as [
        number, number, number, number,
      ]
      upTo += tokens
      const cost = costMicros(
        model,
        { input, output, cacheRead: read, cacheWrite5m: write, cacheWrite1h: 0 },
        { isSingleRequest: false },
      )
      ;(days[day] ??= {})[model] = [input, output, read, write, cost]
    }
  }
  return days
}

const dayTokens = (models: Record<string, Cell> | undefined): number =>
  Object.values(models ?? {}).reduce((n, c) => n + cellTokens(c), 0)

/**
 * Adds imported history to a first scan. The last four weeks are the
 * transcripts' to tell; before that, some have been cleaned up, so the fuller
 * record of a day wins. The two are never summed.
 */
export const importHistory = (days: Days, history: Days, today: string): Days => {
  const recent = addDays(today, -28)
  const out = { ...days }
  for (const [day, models] of Object.entries(history)) {
    const own = out[day]
    if (!own || (day < recent && dayTokens(models) > dayTokens(own))) {
      out[day] = models
    }
  }
  return out
}

/** Days in a row up to today; one not used yet today is still alive. */
export const streaks = (active: readonly string[], today: string) => {
  const days = [...active].sort()
  let longest = 0
  let run = 0
  let before = ''
  for (const day of days) {
    run = before !== '' && addDays(before, 1) === day ? run + 1 : 1
    longest = Math.max(longest, run)
    before = day
  }
  const isAlive = before === today || before === addDays(today, -1)
  return { current: isAlive ? run : 0, longest }
}

const MONTHS = 'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' ')
const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
const shortDay = (day: string) =>
  `${MONTHS[Number(day.slice(5, 7)) - 1]} ${Number(day.slice(8))}`

const barsOf = (days: Days, period: Period, today: string): Bar[] => {
  const span = (label: string, from: string, to: string): Bar => ({
    label,
    tokens: Object.entries(days)
      .filter(([day]) => day >= from && day <= to)
      .reduce((n, [, models]) => n + dayTokens(models), 0),
  })
  const start = periodStart(period, today)
  if (period === 'day') return []
  if (period === 'week') {
    return WEEKDAYS.map((label, i) => {
      const day = addDays(start, i)
      return span(label, day, day)
    })
  }
  if (period === 'month') {
    const bars: Bar[] = []
    for (let from = start; from <= today; from = addDays(from, 7)) {
      const month = addDays(from, 6)
      const end = month.slice(0, 7) === from.slice(0, 7) ? month : `${from.slice(0, 7)}-31`
      bars.push(span(shortDay(from), from, end))
    }
    return bars
  }
  const bars: Bar[] = []
  let year = Number(today.slice(0, 4))
  let month = Number(today.slice(5, 7))
  for (let i = 0; i < 12; i++) {
    const key = `${year}-${String(month).padStart(2, '0')}`
    bars.unshift(span(MONTHS[month - 1] ?? '', `${key}-01`, `${key}-31`))
    month--
    if (month === 0) [year, month] = [year - 1, 12]
  }
  const first = bars.findIndex(bar => bar.tokens > 0)
  return first < 0 ? [] : bars.slice(first)
}

export const summarize = (days: Days, period: Period, today: string): Summary => {
  const from = periodStart(period, today)
  const inside = Object.entries(days).filter(([day]) => day >= from && day <= today)
  const total: Cell = [0, 0, 0, 0, 0]
  const models = new Map<string, Cell>()
  for (const [, used] of inside) {
    for (const [model, cell] of Object.entries(used)) {
      cell.forEach((n, i) => (total[i as 0] += n))
      models.set(model, plus(models.get(model), cell))
    }
  }
  const all = Object.keys(days).filter(day => day <= today)
  const { current, longest } = streaks(all, today)

  return {
    tokens: cellTokens(total),
    input: total[0],
    output: total[1],
    cacheRead: total[2],
    cacheWrite: total[3],
    costMicros: total[4],
    activeDays: inside.length,
    streak: current,
    longestStreak: longest,
    since: all.sort()[0] ?? today,
    models: [...models]
      .map(([model, cell]) => ({ model, tokens: cellTokens(cell), costMicros: cell[4] }))
      .sort((a, b) => b.tokens - a.tokens),
    bars: barsOf(days, period, today),
  }
}
