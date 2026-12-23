import type { EngineInterface } from 'claude-code'

import { BACKEND } from './backend'
import { cellTokens } from './ledger'
import { configDir } from './scan'
import type { Account, Board, Days, Metric, Period } from '../types'

export const isConnected = () => BACKEND.url !== '' && BACKEND.key !== ''

const REASONS: Record<string, string> = {
  handle_taken: 'That nickname is taken. Try another.',
  handle_invalid: 'Use 2 to 20 letters, digits, "-" or "_" for the nickname.',
  busy: 'Too many people are joining right now. Try again in a minute.',
  token_unknown: 'The leaderboard no longer knows this entry. Leave, then join again.',
  days_invalid: 'The leaderboard refused these usage numbers.',
  too_many_devices: 'This entry already has the most computers it can have.',
}

export class BoardError extends Error {}

async function call($: EngineInterface, name: string, body: object): Promise<any> {
  if (!isConnected()) throw new BoardError('The leaderboard is not open yet.')
  const answer = await $.http
    .fetch(`${BACKEND.url}/rest/v1/rpc/${name}`, {
      method: 'POST',
      headers: { apikey: BACKEND.key, 'content-type': 'application/json' },
      body: JSON.stringify(body),
      timeoutMs: 15_000,
    })
    .catch(() => {
      throw new BoardError("Couldn't reach the leaderboard. Your own stats are up to date.")
    })
  let data: any
  try {
    data = answer.text === '' ? null : JSON.parse(answer.text)
  } catch {
    data = undefined
  }
  if (!answer.ok || data === undefined) {
    throw new BoardError(
      REASONS[data?.message] ?? `The leaderboard had a problem (${answer.status}). Try again later.`,
    )
  }
  return data
}

export async function account($: EngineInterface): Promise<Account | undefined> {
  return (await $.store.get('account')) as Account | undefined
}

// Outside the plugin's store, so that a reinstall is the same computer still and
// its days are not added to the board a second time.
async function deviceId($: EngineInterface): Promise<string> {
  const path = `${await configDir($)}/claude-ranked-device`
  const held = (await $.fs.read(path).catch(() => '')).trim()
  if (/^[0-9a-f-]{36}$/.test(held)) return held
  const id = crypto.randomUUID()
  await $.fs.write(path, id)
  return id
}

const BATCH = 300

/** Sends the days that changed since they were last sent. */
export async function sync($: EngineInterface, days: Days): Promise<void> {
  const me = await account($)
  if (!me) return
  const changed: { d: string; i: number; o: number; r: number; w: number; c: number }[] = []
  const sent = { ...me.sent }
  for (const [d, models] of Object.entries(days)) {
    const sum = [0, 0, 0, 0, 0] as [number, number, number, number, number]
    for (const cell of Object.values(models)) cell.forEach((n, k) => (sum[k as 0] += n))
    const mark = `${cellTokens(sum)}:${sum[4]}`
    if (sent[d] === mark) continue
    sent[d] = mark
    changed.push({ d, i: sum[0], o: sum[1], r: sum[2], w: sum[3], c: sum[4] })
  }
  if (changed.length === 0) return
  for (let i = 0; i < changed.length; i += BATCH) {
    await call($, 'ranked_sync', {
      p_token: me.token,
      p_device: me.device,
      p_days: changed.slice(i, i + BATCH),
    })
  }
  // Left meanwhile, in this session or another: don't bring the entry back.
  if ((await account($))?.token === me.token) await $.store.set('account', { ...me, sent })
}

export async function join($: EngineInterface, handle: string): Promise<void> {
  if (!/^[A-Za-z0-9_-]{2,20}$/.test(handle)) throw new BoardError(REASONS.handle_invalid)
  const device = await deviceId($)
  const token = await call($, 'ranked_join', { p_handle: handle })
  await $.store.set('account', { handle, token, device, sent: {} } satisfies Account)
}

/** Adds this computer to an entry made on another one. */
export async function link($: EngineInterface, token: string): Promise<string> {
  const device = await deviceId($)
  const handle = await call($, 'ranked_sync', { p_token: token, p_device: device, p_days: [] })
  await $.store.set('account', { handle, token, device, sent: {} } satisfies Account)
  return handle
}

export async function leave($: EngineInterface): Promise<void> {
  const me = await account($)
  if (!me) return
  await call($, 'ranked_leave', { p_token: me.token }).catch(error => {
    // Already gone there: forget it here too.
    if ((error as Error).message !== REASONS.token_unknown) throw error
  })
  await $.store.delete('account')
}

export async function fetchBoard(
  $: EngineInterface,
  period: Period,
  metric: Metric,
  today: string,
): Promise<Board> {
  const me = await account($)
  const rows = await call($, 'ranked_board', {
    p_period: period,
    p_metric: metric,
    p_today: today,
    p_token: me?.token ?? null,
    p_limit: 10,
  })
  return {
    period,
    metric,
    players: Number(rows[0]?.players ?? 0),
    rows: rows.map((row: any) => ({
      rank: Number(row.rank),
      handle: String(row.handle),
      tokens: Number(row.tokens),
      costMicros: Number(row.cost_micros),
      activeDays: Number(row.active_days),
      streak: Number(row.streak),
      isMe: row.is_me === true,
    })),
  }
}
