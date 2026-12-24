import type { Board, Metric, Money, Summary } from '../types'
import { cost, plural, tokens } from './format'

// Mid-tones, readable on light and dark backgrounds alike.
const TIERS: readonly { name: string; color: string; from: readonly number[] }[] = [
  { name: 'Bronze', color: '#c07a3a', from: [0, 10e6, 25e6] },
  { name: 'Silver', color: '#8a96a8', from: [50e6, 100e6, 250e6] },
  { name: 'Gold', color: '#cf9b1d', from: [500e6, 1e9, 1.75e9] },
  { name: 'Platinum', color: '#2fa7a0', from: [2.5e9, 4e9, 6.5e9] },
  { name: 'Diamond', color: '#4d94f0', from: [10e9, 17.5e9, 30e9] },
  { name: 'Master', color: '#a673f0', from: [50e9, 85e9, 150e9] },
  { name: 'Grandmaster', color: '#e8536f', from: [250e9] },
]

export const LEVELS = TIERS.flatMap(({ name, color, from }) =>
  from.map((start, i) => ({
    name: from.length > 1 ? `${name} ${['III', 'II', 'I'][i]}` : name,
    color,
    from: start,
  })),
)

export type Level = {
  /** Place in the list of levels, 0 the lowest. */
  index: number
  name: string
  color: string
  /** How far to the next level, 0 to 1; 1 at the top. */
  part: number
  next?: { name: string; from: number }
}

/** The level that this many lifetime tokens reach. */
export const levelOf = (lifetime: number): Level => {
  const index = Math.max(0, LEVELS.findLastIndex(one => lifetime >= one.from))
  const { name, color, from } = LEVELS[index]!
  const next = LEVELS[index + 1]
  return { index, name, color, next, part: next ? Math.max(0, lifetime - from) / (next.from - from) : 1 }
}

export const levelGoal = (lifetime: number, { next }: Level): string =>
  next ? `${tokens(next.from - lifetime)} tokens to ${next.name}` : 'Top level reached'

export type Badge = { id: string; name: string; how: string; part: number; isEarned: boolean }

/** Every badge, worked out from the lifetime figures. Most reward habits, not volume. */
export const badgesOf = (all: Summary): Badge[] => {
  const share = all.tokens === 0 ? 0 : all.cacheRead / all.tokens
  const list: [id: string, name: string, how: string, have: number, need: number][] = [
    ['streak-7', 'Full Week', 'a 7-day streak', all.longestStreak, 7],
    ['streak-30', 'Iron Month', 'a 30-day streak', all.longestStreak, 30],
    ['streak-100', 'Unstoppable', 'a 100-day streak', all.longestStreak, 100],
    ['days-25', 'Regular', '25 active days', all.activeDays, 25],
    ['days-100', 'Veteran', '100 active days', all.activeDays, 100],
    ['days-365', 'Year One', '365 active days', all.activeDays, 365],
    ['models-3', 'Explorer', '3 different models used', all.models.length, 3],
    // A small sample says nothing yet about how someone works.
    ['cache-90', 'Efficient', '90% of 10M+ tokens read from cache', Math.min(share / 0.9, all.tokens / 10e6), 1],
    ['tokens-1b', 'Billionaire', '1B lifetime tokens', all.tokens, 1e9],
  ]
  return list.map(([id, name, how, have, need]) => ({
    id, name, how, part: Math.min(1, have / need), isEarned: have >= need,
  }))
}

/** The unearned badge that is closest. */
export const nextBadge = (badges: readonly Badge[]): Badge | undefined =>
  badges.filter(one => !one.isEarned).sort((a, b) => b.part - a.part)[0]

const gap = (metric: Metric, amount: number, money: Money): string =>
  metric === 'tokens' ? `${tokens(amount)} tokens` : metric === 'cost' ? cost(amount, money) : plural(amount, 'active day')

/** Who to catch, or who is catching up; empty for someone not on this board. */
export const chase = ({ rows, metric }: Board, money: Money): string => {
  const at = rows.findIndex(row => row.isMe)
  if (at < 0) return ''
  const score = (i: number) =>
    metric === 'tokens' ? rows[i]!.tokens : metric === 'cost' ? rows[i]!.costMicros : rows[i]!.activeDays
  const other = rows[at === 0 ? 1 : at - 1]
  if (!other) return "You're the only one here so far. Invite someone to compete with."
  const by = Math.abs(score(at) - score(at === 0 ? 1 : at - 1))
  if (by === 0) return `Level with ${other.handle}${metric === 'days' ? '; the longer streak wins' : ''}`
  return at === 0 ? `Leading ${other.handle} by ${gap(metric, by, money)}` : `${gap(metric, by, money)} behind ${other.handle}`
}

/** What was reached since `before`, as one message; empty for nothing new. */
export const news = (before: Reached, level: Level, badges: readonly Badge[]): string => {
  const fresh = badges.filter(one => one.isEarned && !before.badges.includes(one.id))
  return [
    ...(level.index > before.level ? [`Level up: you reached ${level.name}!`] : []),
    ...(fresh.length > 0 ? [`New ${fresh.length === 1 ? 'badge' : 'badges'}: ${fresh.map(one => one.name).join(', ')}`] : []),
  ].join(' ')
}

/** Kept in `$.store`: the highest level and the badges already announced. */
export type Reached = { level: number; badges: string[] }
