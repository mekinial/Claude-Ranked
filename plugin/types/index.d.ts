export type Period = 'day' | 'week' | 'month' | 'all'
export type Metric = 'tokens' | 'cost' | 'days'

/** [input, output, cache read, cache write, cost in millionths of a dollar] */
export type Cell = [number, number, number, number, number]
/** Day, then model id. A day with no models was active with its tokens unknown. */
export type Days = Record<string, Record<string, Cell>>

/** Kept in `$.store`: the usage record, and how far each transcript was read. */
export type Ledger = {
  version: 1
  days: Days
  /** Bytes read of each transcript, by path under the projects folder. */
  files: Record<string, number>
  /** Hashed ids of the messages counted, a day's joined end to end. */
  ids: Record<string, string>
  /** 0 until the first scan ends. */
  lastScanAt: number
}

/** Kept in `$.store` while on the leaderboard. */
export type Account = {
  handle: string
  /** Proves the entry is this person's. Anyone who has it can change the entry. */
  token: string
  device: string
  /** What was last sent for each day, so only changed days are sent. */
  sent: Record<string, string>
}

export type Bar = { label: string; tokens: number }

export type Summary = {
  tokens: number
  input: number
  output: number
  cacheRead: number
  cacheWrite: number
  costMicros: number
  activeDays: number
  streak: number
  longestStreak: number
  since: string
  models: { model: string; tokens: number; costMicros: number }[]
  bars: Bar[]
}

export type BoardRow = {
  rank: number
  handle: string
  tokens: number
  costMicros: number
  activeDays: number
  streak: number
  isMe: boolean
}

export type Board = {
  period: Period
  metric: Metric
  rows: BoardRow[]
  players: number
}

export type Currency = 'USD' | 'EUR' | 'JPY' | 'GBP' | 'CNY' | 'CHF' | 'AUD' | 'CAD' | 'HKD' | 'SGD'

/** What costs are shown in. `date` is the exchange rate's, empty for US dollars. */
export type Money = { code: Currency; perUsd: number; date: string }

export type View = { period: Period; metric: Metric; isListingBadges: boolean }

declare module 'claude-code' {
  interface PluginState {
    ranked: {
      view: Shaped<View>
      stats: Shaped<Record<Period, Summary> | null>
      board: Shaped<Board | null>
      handle: Shaped<string>
      money: Shaped<Money>
      notice: Shaped<string>
    }
  }
}
