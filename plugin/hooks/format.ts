import { modelLabel } from './prices'
import type { Board, BoardRow, Metric, Period, Summary } from '../types'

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

export const dollars = (micros: number): string => {
  const usd = micros / 1e6
  if (usd >= 1000) return `$${Math.round(usd).toLocaleString('en-US')}`
  return `$${usd.toFixed(2)}`
}

export const plural = (n: number, word: string): string =>
  `${n} ${word}${n === 1 ? '' : 's'}`

export const score = (row: BoardRow, metric: Metric): string => {
  if (metric === 'tokens') return tokens(row.tokens)
  if (metric === 'cost') return dollars(row.costMicros)
  return `${plural(row.activeDays, 'day')}, streak ${row.streak}`
}

export const JOIN_TERMS =
  'Joining publishes your nickname with your totals, active days and streak. ' +
  'It sends token counts and estimated cost per day, never prompts, code, or file or project names.'

/** The whole report as text, for a session that draws no pane. */
export const report = (
  stats: Record<Period, Summary>,
  board: Board | null,
  notice: string,
): string => {
  const lines = ['Your Claude Code usage', '']
  for (const { id, label } of PERIODS) {
    const s = stats[id]
    lines.push(
      `${label.padEnd(9)} ${tokens(s.tokens).padStart(8)} tokens  ` +
        `${dollars(s.costMicros).padStart(9)}  ${plural(s.activeDays, 'active day')}`,
    )
  }
  const { streak, longestStreak, since, models } = stats.all
  lines.push('', `Streak: ${plural(streak, 'day')} (longest ${longestStreak}). Since ${since}.`)
  if (models[0]) lines.push(`Most used model: ${modelLabel(models[0].model)}`)
  lines.push('Cost is an estimate at API list prices, not your bill.')

  if (board) {
    const period = PERIODS.find(one => one.id === board.period)?.name
    const metric = METRICS.find(one => one.id === board.metric)?.label.toLowerCase()
    lines.push('', `Leaderboard, ${period}, by ${metric} (${plural(board.players, 'player')})`)
    for (const row of board.rows) {
      lines.push(
        `${String(row.rank).padStart(4)}  ${row.handle.padEnd(20)} ` +
          `${score(row, board.metric)}${row.isMe ? '  <- you' : ''}`,
      )
    }
    if (board.rows.length === 0) lines.push('Nobody yet.')
  }
  if (notice) lines.push('', notice)
  return lines.join('\n')
}
