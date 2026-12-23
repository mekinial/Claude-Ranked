import type { Period } from '../types'

// A day is a `YYYY-MM-DD` string, on the person's own calendar.
const pad = (n: number) => String(n).padStart(2, '0')

export const dayOf = (ms: number): string => {
  const at = new Date(ms)
  return `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}`
}

/** Calendar arithmetic in UTC, so a daylight-saving change skips no day. */
export const addDays = (day: string, n: number): string =>
  new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000)
    .toISOString()
    .slice(0, 10)

export const isDay = (day: unknown): day is string =>
  typeof day === 'string' && /^20\d\d-\d\d-\d\d$/.test(day)

/** The Monday on or before `day`. */
export const weekStart = (day: string): string =>
  addDays(day, -((new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7))

/** The first day of the period `today` is in. */
export const periodStart = (period: Period, today: string): string => {
  if (period === 'day') return today
  if (period === 'week') return weekStart(today)
  if (period === 'month') return `${today.slice(0, 7)}-01`
  return '2000-01-01'
}
