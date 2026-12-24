import { CURRENCIES } from './money'
import { badgesOf, levelGoal, levelOf, nextBadge } from './game'
import { modelLabel } from './prices'
import type { Board, BoardRow, Metric, Money, Period, Summary } from '../types'

export const PERIODS: readonly { id: Period; label: string; name: string; hotkey: string }[] = [
  { id: 'day', label: 'Today', name: 'today', hotkey: 'd' },
  { id: 'week', label: 'Week', name: 'this week', hotkey: 'w' },
  { id: 'month', label: 'Month', name: 'this month', hotkey: 'm' },
  { id: 'all', label: 'Lifetime', name: 'lifetime', hotkey: 'l' },
]

export const METRICS: readonly { id: Metric; label: string; hotkey: string }[] = [
  { id: 'tokens', label: 'Tokens', hotkey: 't' },
  { id: 'cost', label: 'Cost', hotkey: 'c' },
  { id: 'days', label: 'Active days', hotkey: 'a' },
]

export const tokens = (n: number): string => {
  if (n < 1000) return String(n)
  // 999,950 and up would round to "1000.0K": step to the next unit first.
  for (const [size, unit] of [[1e3, 'K'], [1e6, 'M'], [1e9, 'B']] as const) {
    if (n < size * 999.95 || unit === 'B') return `${(n / size).toFixed(1)}${unit}`
  }
  return String(n)
}

/** A cost kept in millionths of a US dollar, in the currency chosen. */
export const cost = (micros: number, { code, perUsd }: Money): string => {
  const amount = (micros / 1e6) * perUsd
  const sign = CURRENCIES.find(one => one.code === code)?.sign ?? `${code} `
  // Yen have no smaller unit in use.
  if (amount >= 1000 || code === 'JPY') return `${sign}${Math.round(amount).toLocaleString('en-US')}`
  return `${sign}${amount.toFixed(2)}`
}

export const costNote = ({ code, date }: Money): string =>
  'Cost is an estimate at API list prices, not your bill.' +
  (code === 'USD' ? '' : ` In ${code} at the European Central Bank's rate of ${date}.`)

export const plural = (n: number, word: string): string =>
  `${n} ${word}${n === 1 ? '' : 's'}`

export const daysScore = (row: BoardRow): string =>
  `${plural(row.activeDays, 'day')}, streak ${row.streak}`

export const JOIN_TERMS =
  'Joining publishes your nickname with your totals, active days and streak. ' +
  'It sends token counts and estimated cost per day, never prompts, code, or file or project names.'

/** The whole report as text, for a session that draws no pane. */
export const report = (
  stats: Record<Period, Summary>,
  board: Board | null,
  notice: string,
  money: Money,
): string => {
  const lines = ['Your Claude Code usage', '']
  for (const { id, label } of PERIODS) {
    const s = stats[id]
    lines.push(
      `${label.padEnd(9)} ${tokens(s.tokens).padStart(8)} tokens  ` +
        `${cost(s.costMicros, money).padStart(11)}  ${plural(s.activeDays, 'active day')}`,
    )
  }
  const { streak, longestStreak, since, models } = stats.all
  lines.push('', `Streak: ${plural(streak, 'day')} (longest ${longestStreak}). Since ${since}.`)
  const level = levelOf(stats.all.tokens)
  const badges = badgesOf(stats.all)
  const earned = badges.filter(one => one.isEarned)
  const next = nextBadge(badges)
  lines.push(`Level: ${level.name} (${levelGoal(stats.all.tokens, level)})`)
  lines.push(`Badges: ${earned.length} of ${badges.length}${earned.length ? ` (${earned.map(one => one.name).join(', ')})` : ''}`)
  if (next) lines.push(`Next badge: ${next.name}, for ${next.how}`)
  if (models[0]) lines.push(`Most used model: ${modelLabel(models[0].model)}`)
  lines.push(costNote(money))

  if (board) {
    const period = PERIODS.find(one => one.id === board.period)?.name
    const metric = METRICS.find(one => one.id === board.metric)?.label.toLowerCase()
    lines.push('', `Leaderboard, ${period}, by ${metric} (${plural(board.players, 'player')})`)
    for (const row of board.rows) {
      const figures =
        board.metric === 'days'
          ? daysScore(row)
          : `${tokens(row.tokens).padStart(8)}  ${cost(row.costMicros, money).padStart(11)}`
      lines.push(
        `${String(row.rank).padStart(4)}  ${row.handle.padEnd(20)} ` +
          `${figures}${row.isMe ? '  <- you' : ''}`,
      )
    }
    if (board.rows.length === 0) lines.push('Nobody yet.')
  }
  if (notice) lines.push('', notice)
  return lines.join('\n')
}
