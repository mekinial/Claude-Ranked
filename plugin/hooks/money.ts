import type { EngineInterface } from 'claude-code'

import type { Currency, Money } from '../types'

// The ten most traded currencies (BIS survey, April 2025), largest first.
export const CURRENCIES: readonly { code: Currency; sign: string; name: string }[] = [
  { code: 'USD', sign: '$', name: 'US dollar' },
  { code: 'EUR', sign: '€', name: 'Euro' },
  { code: 'JPY', sign: '¥', name: 'Japanese yen' },
  { code: 'GBP', sign: '£', name: 'British pound' },
  { code: 'CNY', sign: 'CN¥', name: 'Chinese yuan' },
  { code: 'CHF', sign: 'CHF ', name: 'Swiss franc' },
  { code: 'AUD', sign: 'A$', name: 'Australian dollar' },
  { code: 'CAD', sign: 'C$', name: 'Canadian dollar' },
  { code: 'HKD', sign: 'HK$', name: 'Hong Kong dollar' },
  { code: 'SGD', sign: 'S$', name: 'Singapore dollar' },
]

export const US_DOLLARS: Money = { code: 'USD', perUsd: 1, date: '' }

export const currencyOf = (text: string): Currency | undefined =>
  CURRENCIES.find(one => one.code === text.trim().toUpperCase())?.code

/** What one US dollar buys, from the European Central Bank's table per euro. */
export const parseRates = (xml: string): Rates | undefined => {
  const date = /time=['"](\d{4}-\d{2}-\d{2})['"]/.exec(xml)?.[1]
  const perEuro: Record<string, number> = { EUR: 1 }
  for (const [, code, rate] of xml.matchAll(/currency=['"]([A-Z]{3})['"]\s+rate=['"]([\d.]+)['"]/g)) {
    perEuro[code!] = Number(rate)
  }
  const usd = perEuro.USD
  if (!date || !usd || !CURRENCIES.every(({ code }) => perEuro[code]! > 0)) return undefined
  return {
    date,
    perUsd: Object.fromEntries(CURRENCIES.map(({ code }) => [code, perEuro[code]! / usd])) as Rates['perUsd'],
  }
}

type Rates = { date: string; perUsd: Record<Currency, number> }

// The bank publishes once each working day.
const KEEP = 6 * 3_600_000

/** Every currency's rate, or undefined with none to be had. */
export async function allRates($: EngineInterface): Promise<Rates | undefined> {
  const held = (await $.store.get('rates')) as (Rates & { fetchedAt: number }) | undefined
  const now = await $.clock.now()
  if (held && now - held.fetchedAt < KEEP) return held
  const answer = await $.http
    .fetch('https://www.ecb.europa.eu/stats/eurofxref/eurofxref-daily.xml', { timeoutMs: 10_000 })
    .catch(() => undefined)
  const fresh = answer?.ok ? parseRates(answer.text) : undefined
  // Older rates, dated on screen, beat none.
  if (!fresh) return held
  await $.store.set('rates', { ...fresh, fetchedAt: now })
  return fresh
}

/** The currency chosen on this computer. Dollars need no rates, so ask nobody. */
export async function chosenMoney($: EngineInterface): Promise<Money> {
  const code = ((await $.store.get('currency')) as Currency | undefined) ?? 'USD'
  return (await moneyIn($, code)) ?? US_DOLLARS
}

async function moneyIn($: EngineInterface, code: Currency): Promise<Money | undefined> {
  if (code === 'USD') return US_DOLLARS
  const table = await allRates($)
  return table && { code, perUsd: table.perUsd[code], date: table.date }
}

/** Switches to a currency and remembers it, or changes nothing without its rate. */
export async function chooseMoney($: EngineInterface, code: Currency): Promise<Money | undefined> {
  const money = await moneyIn($, code)
  if (money) await $.store.set('currency', code)
  return money
}
