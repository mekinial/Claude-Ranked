import { describe, expect, test } from 'claude-code/testing'

import { addDays, periodStart, weekStart } from '../hooks/dates'
import { cost, tokens } from '../hooks/format'
import { parseRates, US_DOLLARS } from '../hooks/money'
import {
  cellTokens,
  counter,
  emptyLedger,
  importHistory,
  parseLine,
  parseStatsCache,
  streaks,
  summarize,
} from '../hooks/ledger'
import type { Entry } from '../hooks/ledger'
import { costMicros, modelKey, modelLabel } from '../hooks/prices'

const line = (id: string, at: string, usage: object, model = 'claude-opus-5-6') =>
  JSON.stringify({
    type: 'assistant',
    timestamp: at,
    requestId: `req_${id}`,
    message: { id, model, usage },
  })
const entry = (id: string, day: string, output = 1) =>
  parseLine(line(id, `${day}T12:00:00Z`, { output_tokens: output })) as Entry
const NOW = Date.parse('2026-12-23T12:00:00Z')
const total = (days: ReturnType<typeof emptyLedger>['days']) =>
  Object.values(days).flatMap(day => Object.values(day)).reduce((n, c) => n + cellTokens(c), 0)

describe('prices', () => {
  const million = { input: 1e6, output: 1e6, cacheRead: 1e6, cacheWrite5m: 1e6, cacheWrite1h: 1e6 }
  test('every kind of token at its own rate', async () => {
    // 4 + 20 + 0.20 + 5 + 8
    expect(costMicros('claude-opus-5-6', million)).toBe(37_200_000)
    expect(costMicros('claude-opus-5-6', million, { isFast: true })).toBe(74_400_000)
    expect(costMicros('claude-opus-5-6', { ...million, output: 0 }, { webSearches: 2 })).toBe(17_220_000)
  })
  test('Haiku 5.5 costs more past 100K of prompt', async () => {
    const at = (input: number) => ({ input, output: 0, cacheRead: 0, cacheWrite5m: 0, cacheWrite1h: 0 })
    expect(costMicros('claude-haiku-5-5', at(100_000))).toBe(10_000)
    expect(costMicros('claude-haiku-5-5', at(200_000))).toBe(100_000)
  })
  test('model ids as each platform spells them', async () => {
    expect(modelKey('claude-opus-4-5-20251101')).toBe('opus-4-5')
    expect(modelKey('claude-sonnet-4-20250514')).toBe('sonnet-4')
    expect(modelKey('global.anthropic.claude-opus-5-6')).toBe('opus-5-6')
    expect(modelKey('claude-opus-4-5@20251101')).toBe('opus-4-5')
    expect(modelKey('claude-3-5-sonnet-20241022')).toBe('sonnet-3')
    expect(modelKey('gpt-9')).toBeUndefined()
    expect(modelLabel('claude-opus-5-6')).toBe('Opus 5.6')
  })
  test('a model newer than the table is priced as its family', async () => {
    expect(costMicros('claude-opus-9-1', million)).toBe(costMicros('claude-opus-5-6', million))
  })
})

describe('counting', () => {
  test('a reply written over several lines counts once, at its last figures', async () => {
    const ledger = emptyLedger()
    const tally = counter(ledger)
    tally.add([entry('a', '2026-12-23', 5), entry('a', '2026-12-23', 50)])
    tally.finish(NOW)
    expect(total(ledger.days)).toBe(50)
  })
  test('a forked session repeating history adds nothing, in this scan or a later one', async () => {
    const ledger = emptyLedger()
    const first = counter(ledger)
    first.add([entry('a', '2026-12-20', 7)])
    first.add([entry('a', '2026-12-20', 7), entry('b', '2026-12-23', 1)])
    first.finish(NOW)
    const later = counter(ledger)
    later.add([entry('a', '2026-12-20', 7), entry('c', '2026-12-23', 1)])
    later.finish(NOW)
    expect(total(ledger.days)).toBe(9)
  })
  test('history older than the ids kept is not counted again', async () => {
    const ledger = emptyLedger()
    const first = counter(ledger)
    first.add([entry('old', '2026-10-01', 7)])
    first.finish(NOW)
    expect(ledger.ids).toEqual({})
    const later = counter(ledger)
    later.add([entry('old', '2026-10-01', 7)])
    later.finish(NOW)
    expect(total(ledger.days)).toBe(7)
  })
  test('lines without real usage are passed over', async () => {
    expect(parseLine('{"type":"user","message":{"content":"\\"usage\\""}}')).toBeUndefined()
    expect(parseLine('{"usage": broken')).toBeUndefined()
    expect(parseLine(line('x', '2026-12-23T00:00:00Z', {}, '<synthetic>'))).toBeUndefined()
  })
})

describe('history from /stats', () => {
  const cache = JSON.stringify({
    dailyActivity: [
      { date: '2026-01-05', messageCount: 3 },
      { date: '2026-01-06', messageCount: 3 },
      { date: '2026-01-07', messageCount: 1 },
    ],
    dailyModelTokens: [
      { date: '2026-01-05', tokensByModel: { 'claude-opus-5': 1 } },
      { date: '2026-01-06', tokensByModel: { 'claude-opus-5': 2 } },
    ],
    modelUsage: {
      'claude-opus-5': { inputTokens: 100, outputTokens: 10, cacheReadInputTokens: 1000, cacheCreationInputTokens: 1 },
    },
  })
  test('lifetime totals are kept to the token, and a day with none known is active', async () => {
    const days = parseStatsCache(cache)
    expect(total(days)).toBe(1111)
    expect(Object.keys(days)).toEqual(['2026-01-05', '2026-01-06', '2026-01-07'])
    expect(days['2026-01-07']).toEqual({})
  })
  test('is never added on top of a day the transcripts cover', async () => {
    const own = { '2026-01-05': { m: [1, 0, 0, 0, 0] as [number, number, number, number, number] },
      '2026-12-22': { m: [5, 0, 0, 0, 0] as [number, number, number, number, number] } }
    const history = { '2026-01-05': { m: [9, 0, 0, 0, 0] as [number, number, number, number, number] },
      '2026-12-22': { m: [9, 0, 0, 0, 0] as [number, number, number, number, number] } }
    const merged = importHistory(own, history, '2026-12-23')
    expect(merged['2026-01-05']?.m?.[0]).toBe(9)
    expect(merged['2026-12-22']?.m?.[0]).toBe(5)
  })
  test('a broken file is no history', async () => {
    expect(parseStatsCache('{')).toEqual({})
    expect(parseStatsCache('{"modelUsage":{"x":null}}')).toEqual({})
  })
})

describe('periods', () => {
  test('weeks start on Monday, across a year', async () => {
    expect(weekStart('2027-01-03')).toBe('2026-12-28')
    expect(weekStart('2026-12-28')).toBe('2026-12-28')
    expect(periodStart('month', '2026-12-23')).toBe('2026-12-01')
    expect(addDays('2028-02-28', 1)).toBe('2028-02-29')
  })
  test('a streak survives a today not used yet, not a missed day', async () => {
    const days = ['2026-12-18', '2026-12-19', '2026-12-20', '2026-12-22']
    expect(streaks(days, '2026-12-23')).toEqual({ current: 1, longest: 3 })
    expect(streaks(days, '2026-12-24')).toEqual({ current: 0, longest: 3 })
    expect(streaks([], '2026-12-24')).toEqual({ current: 0, longest: 0 })
  })
  test('each period sums its own days, and its bars add up to it', async () => {
    const one = (n: number) => ({ m: [n, 0, 0, 0, 0] as [number, number, number, number, number] })
    const days = { '2025-06-01': one(1000), '2026-12-01': one(100), '2026-12-21': one(10), '2026-12-23': one(1) }
    const sums = (['day', 'week', 'month', 'all'] as const).map(p => summarize(days, p, '2026-12-23').tokens)
    expect(sums).toEqual([1, 11, 111, 1111])
    for (const p of ['week', 'month'] as const) {
      const s = summarize(days, p, '2026-12-23')
      expect(s.bars.reduce((n, bar) => n + bar.tokens, 0)).toBe(s.tokens)
    }
  })
})

test('figures read naturally at every size', async () => {
  expect([0, 999, 1000, 999_949, 999_950, 1_500_000, 2.5e9, 3e12].map(tokens)).toEqual(
    ['0', '999', '1.0K', '999.9K', '1.0M', '1.5M', '2.5B', '3000.0B'])
  expect([0, 1_234_567, 1_234_000_000].map(one => cost(one, US_DOLLARS))).toEqual(['$0.00', '$1.23', '$1,234'])
})

const TABLE = `<Cube time='2026-12-23'><Cube currency='USD' rate='1.25'/><Cube currency='JPY' rate='200'/>
<Cube currency='GBP' rate='0.8'/><Cube currency='CHF' rate='0.9'/><Cube currency='AUD' rate='1.6'/>
<Cube currency='CAD' rate='1.5'/><Cube currency='CNY' rate='7'/><Cube currency='HKD' rate='8'/>
<Cube currency='SGD' rate='1.5'/></Cube>`

test("the bank's rates per euro become rates per dollar", () => {
  const { date, perUsd } = parseRates(TABLE)!
  expect(date).toBe('2026-12-23')
  const shown = (['USD', 'EUR', 'JPY', 'GBP', 'CNY', 'CHF', 'AUD', 'CAD', 'HKD', 'SGD'] as const).map(code =>
    cost(100_000_000, { code, perUsd: perUsd[code], date }),
  )
  expect(shown).toEqual(['$100.00', '€80.00', '¥16,000', '£64.00', 'CN¥560.00', 'CHF 72.00', 'A$128.00', 'C$120.00', 'HK$640.00', 'S$120.00'])
  // A page that is not the table, or lacks a currency, gives no rates at all.
  expect(parseRates('<html>')).toBeUndefined()
  expect(parseRates(TABLE.replace('SGD', 'XXX'))).toBeUndefined()
})
