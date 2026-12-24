import type { EngineInterface } from 'claude-code'

import { BACKEND } from './backend'
import { account } from './board'
import { badgesOf, LEVELS } from './game'
import { cellTokens } from './ledger'
import { CURRENCIES, allRates, chosenMoney } from './money'
import { modelLabel } from './prices'
import { configDir } from './scan'
import type { Days, Period, Summary } from '../types'

// A page of its own beside the person's settings: it holds their usage, so it is
// never served or uploaded, only opened from this folder.
async function folder($: EngineInterface): Promise<string> {
  return `${await configDir($)}/claude-ranked-app`
}

/** `file://` address of a path, Windows drive letters included. */
export const fileUrl = (path: string): string => {
  const parts = path.replaceAll('\\', '/').split('/')
  const coded = parts.map((part, i) => (i === 0 && /^[A-Za-z]:$/.test(part) ? part : encodeURIComponent(part).replaceAll("'", '%27')))
  return `file://${coded[0] === '' ? '' : '/'}${coded.join('/')}`
}

/** Writes the figures for the page to read, if it has ever been opened here. */
export async function writeFigures(
  $: EngineInterface,
  stats: Record<Period, Summary> | null,
  days: Days,
  today: string,
): Promise<void> {
  if (!(await $.store.get('app'))) return
  const table = await allRates($)
  const figures = {
    at: await $.clock.now(),
    today,
    handle: (await account($))?.handle ?? '',
    currency: (await chosenMoney($)).code,
    currencies: CURRENCIES,
    rates: table ? { date: table.date, perUsd: table.perUsd } : null,
    levels: LEVELS.map(({ name, from }) => ({ name, from })),
    badges: stats ? badgesOf(stats.all) : [],
    stats: stats && Object.fromEntries(
      Object.entries(stats).map(([period, one]) => [
        period,
        { ...one, bars: undefined, models: one.models.map(({ model, tokens }) => ({ label: modelLabel(model), tokens })) },
      ]),
    ),
    daily: Object.fromEntries(
      Object.entries(days).map(([day, models]) => {
        const cells = Object.values(models)
        return [day, [cells.reduce((n, c) => n + cellTokens(c), 0), cells.reduce((n, c) => n + c[4], 0)]]
      }),
    ),
    backend: BACKEND,
  }
  await $.fs.write(`${await folder($)}/data.js`, `onRanked(${JSON.stringify(figures)})\n`)
}

const LINUX = `
for name in google-chrome google-chrome-stable chromium chromium-browser microsoft-edge brave-browser; do
  if command -v "$name" >/dev/null; then
    ("$name" --app="$1" --window-size=1240,900 >/dev/null 2>&1 &)
    exit 0
  fi
done
command -v xdg-open >/dev/null || exit 1
(xdg-open "$1" >/dev/null 2>&1 &)
`

/** The commands that open an address in a window, best first. */
export const openers = (platform: string | undefined, url: string): string[][] => {
  if (platform === 'windows') {
    // Edge comes with Windows, and draws an app window without tabs.
    const script = `try { Start-Process msedge -ArgumentList '--app=${url}','--window-size=1240,900' -ErrorAction Stop } catch { Start-Process '${url}' -ErrorAction Stop }`
    return [['powershell.exe', '-NoProfile', '-NonInteractive', '-Command', script]]
  }
  if (platform === 'macos') {
    return [
      ['open', '-na', 'Google Chrome', '--args', `--app=${url}`, '--window-size=1240,900'],
      ['open', url],
    ]
  }
  return platform === 'linux' ? [['sh', '-c', LINUX, 'sh', url]] : []
}

/** Puts the page in place and gives the ways to open it: none without a screen here. */
export async function prepareWindow($: EngineInterface): Promise<string[][]> {
  try {
    const { platform, isHosted, isWorkspaceRemote } = await $.session.info()
    if (isHosted || isWorkspaceRemote || (await $.env.get('SSH_CONNECTION'))) return []
    if (platform === 'linux' && !(await $.env.get('DISPLAY')) && !(await $.env.get('WAYLAND_DISPLAY'))) return []
    const to = await folder($)
    const url = fileUrl(`${to}/index.html`)
    const commands = openers(platform, url)
    if (commands.length === 0) return []
    await $.fs.write(`${to}/index.html`, await $.fs.read(`${$.plugin.root}/app/index.html`))
    await $.store.set('app', true)
    return commands
  } catch {
    // No window here; the caller has another way to show the figures.
    return []
  }
}

/**
 * Opens the window with the first command that works. A browser can hold its
 * command open, so nothing the page needs may wait for this.
 */
export async function openWindow($: EngineInterface, commands: string[][]): Promise<boolean> {
  for (const argv of commands) {
    try {
      const { exitCode } = await $.process.run(argv, { timeoutMs: 12_000 })
      if (exitCode === 0) return true
    } catch {
      // Not on this computer; the next may be.
    }
  }
  return false
}
