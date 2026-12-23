// USD per million tokens, from https://platform.claude.com/docs/en/about-claude/pricing
// (checked 2026-12-23). [input, output, cache read]. Cache writes are 1.25x input
// for the 5-minute cache and 2x input for the 1-hour cache on every model.
type Rate = readonly [input: number, output: number, cacheRead: number]

const RATES: Record<string, Rate> = {
  'fable-5-2': [8, 40, 0.2],
  'mythos-5-2': [8, 40, 0.2],
  'fable-5-1': [10, 50, 0.25],
  'mythos-5-1': [10, 50, 0.25],
  'fable-5': [10, 50, 1],
  'mythos-5': [10, 50, 1],
  'opus-5-6': [4, 20, 0.2],
  'opus-5-5': [4, 20, 0.2],
  'opus-5': [5, 25, 0.5],
  'opus-4-8': [5, 25, 0.5],
  'opus-4-7': [5, 25, 0.5],
  'opus-4-6': [5, 25, 0.5],
  'opus-4-5': [5, 25, 0.5],
  'opus-4-1': [15, 75, 1.5],
  'opus-4': [15, 75, 1.5],
  'sonnet-5-6': [2, 10, 0.1],
  'sonnet-5-5': [2, 10, 0.1],
  'sonnet-5': [2, 10, 0.2],
  'sonnet-4-6': [3, 15, 0.3],
  'sonnet-4-5': [3, 15, 0.3],
  'sonnet-4': [3, 15, 0.3],
  'haiku-5-5': [0.1, 0.5, 0.01],
  'haiku-4-5': [1, 5, 0.1],
  // Retired and no longer on the pricing page; last published rates.
  'sonnet-3': [3, 15, 0.3],
  'opus-3': [15, 75, 1.5],
  'haiku-3': [0.8, 4, 0.08],
}

// A model newer than this table is priced as the newest of its family here.
const NEWEST: Record<string, string> = {
  fable: 'fable-5-2',
  mythos: 'mythos-5-2',
  opus: 'opus-5-6',
  sonnet: 'sonnet-5-6',
  haiku: 'haiku-5-5',
}

const HAIKU_55_LONG: Rate = [0.5, 2.5, 0.05]
const FAMILY = 'fable|mythos|opus|sonnet|haiku'

/** `claude-opus-4-5-20251101`, `us.anthropic.claude-opus-4-5` -> `opus-4-5`. */
export const modelKey = (model: string): string | undefined => {
  const old = new RegExp(`claude-3(?:-\\d)?-(${FAMILY})`).exec(model)
  if (old) return `${old[1]}-3`
  const found = new RegExp(`(${FAMILY})-(\\d{1,2})(?:-(\\d{1,2}))?(?!\\d)`).exec(
    model,
  )
  if (!found) return undefined
  const [, family, major, minor] = found
  return minor ? `${family}-${major}-${minor}` : `${family}-${major}`
}

export const modelLabel = (model: string): string => {
  const key = modelKey(model)
  if (!key) return model
  const [family = '', ...version] = key.split('-')
  return `${family[0]?.toUpperCase()}${family.slice(1)} ${version.join('.')}`
}

export type Counts = {
  input: number
  output: number
  cacheRead: number
  cacheWrite5m: number
  cacheWrite1h: number
}

export type PriceExtras = {
  isFast?: boolean
  isUsOnly?: boolean
  webSearches?: number
  /** False for summed usage, whose prompt sizes are unknown. */
  isSingleRequest?: boolean
}

/** What the usage would cost at API list prices, in millionths of a dollar. */
export const costMicros = (
  model: string,
  n: Counts,
  extras: PriceExtras = {},
): number => {
  const key = modelKey(model)
  // Not a Claude model (a gateway's own): its tokens count, its price is unknown.
  if (!key) return 0
  const family = key.split('-')[0] ?? ''
  let rate = RATES[key] ?? RATES[NEWEST[family] ?? '']
  if (!rate) return 0

  const prompt = n.input + n.cacheRead + n.cacheWrite5m + n.cacheWrite1h
  if (key === 'haiku-5-5' && extras.isSingleRequest !== false && prompt > 1e5) {
    rate = HAIKU_55_LONG
  }

  const [input, output, read] = rate
  const tokens =
    n.input * input +
    n.output * output +
    n.cacheRead * read +
    n.cacheWrite5m * input * 1.25 +
    n.cacheWrite1h * input * 2
  const factor = (extras.isFast ? 2 : 1) * (extras.isUsOnly ? 1.1 : 1)

  return Math.round(tokens * factor + (extras.webSearches ?? 0) * 10_000)
}
