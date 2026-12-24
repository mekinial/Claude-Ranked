import { expect, mock, test } from 'claude-code/testing'

import { BACKEND } from '../hooks/backend'
import { badgesOf, chase, levelGoal, levelOf, news, nextBadge } from '../hooks/game'
import { US_DOLLARS } from '../hooks/money'
import { fileUrl, openers } from '../hooks/window'

const HOME = '/home/me'
const FILE = `${HOME}/.claude/projects/-app/s.jsonl`
const NOW = new Date(2026, 11, 23, 12).getTime()
const reply = (id: string, output: number) =>
  `${JSON.stringify({
    type: 'assistant',
    timestamp: new Date(NOW).toISOString(),
    requestId: id,
    message: { id, model: 'claude-opus-5-6', usage: { output_tokens: output } },
  })}\n`

/** A machine with one transcript, `files` holding whatever is on its disk. */
const machine = (on: any, files: Record<string, string>, opened?: unknown[], screen = { platform: 'linux' }) => {
  const clock = mock.clock(on, { now: NOW })
  mock.store(on)
  mock.env(on, { HOME })
  on('command.register', () => ({ value: { command: 'ranked' } }))
  on('session.start', (_: unknown, e: any) => ({ cwd: e.cwd }))
  on('session.info', () => ({ value: { transcriptPath: '', platform: screen.platform } }))
  on('session.surfaces', () => ({ value: ['terminal'] }))
  on('ui.open', (_: unknown, e: any) => {
    opened?.push(e)
    return { value: opened ? { isPlaced: true } : { isPlaced: false, reason: 'headless' } }
  })
  on('fs.exists', () => ({ value: true }))
  on('fs.list', (_: unknown, e: any) => ({
    value: e.path.endsWith('/projects')
      ? [{ name: '-app', kind: 'dir', size: 0, mtimeMs: 0, isLink: false }]
      : [{ name: 's.jsonl', kind: 'file', size: files[FILE]?.length ?? 0, mtimeMs: 0, isLink: false }],
  }))
  on('fs.read', (_: unknown, e: any) => {
    const text = e.path.endsWith('/app/index.html') ? '<page>' : files[e.path]
    if (text === undefined) throw new Error(`${e.path} failed: ENOENT`)
    if (e.as !== 'bytes') return { value: text }
    const part = text.slice(e.offset ?? 0, (e.offset ?? 0) + e.length)
    return { value: { base64: (new TextEncoder().encode(part) as any).toBase64() } }
  })
  on('fs.write', (_: unknown, e: any) => {
    files[e.path] = e.text
    return { value: undefined }
  })
  return clock
}

test('/ranked text reports, and a second run reads only what was added', async ($, on) => {
  const files = { [FILE]: reply('a', 1500) }
  machine(on, files)
  expect((await $.command.run({ command: 'ranked', args: 'text' } as any)).text).toMatch(/Today\s+1\.5K tokens/)

  // A line still being written waits for its end.
  files[FILE] += reply('b', 500) + reply('c', 9000).slice(0, 40)
  expect((await $.command.run({ command: 'ranked', args: 'text' } as any)).text).toMatch(/Today\s+2\.0K tokens/)
  files[FILE] = files[FILE]!.slice(0, -40) + reply('c', 9000)
  expect((await $.command.run({ command: 'ranked', args: 'text' } as any)).text).toMatch(/Today\s+11\.0K tokens/)
})

test('nothing is sent anywhere before joining, and leaving stops it', async ($, on) => {
  const connected = { ...BACKEND }
  // The plugin's own copy of BACKEND is out of a test's reach, so this follows
  // whatever the build ships: closed, no request at all; open, reads only.
  const calls: { name: string; body: any }[] = []
  machine(on, { [FILE]: reply('a', 1500) })
  on('http.fetch', (_: unknown, e: any) => {
    const name = e.url.split('/').pop()
    calls.push({ name, body: JSON.parse(e.init.body) })
    const text = name === 'ranked_board' ? '[]' : name === 'ranked_leave' ? '' : JSON.stringify(name === 'ranked_join' ? 'tok' : 'me')
    return { value: { status: 200, ok: true, headers: {}, text } }
  })
  await $.command.run({ command: 'ranked', args: 'text' } as any)
  expect(calls.filter(one => one.name !== 'ranked_board')).toEqual([])

  // The installer asks this, so that a player is not asked for a nickname again.
  const ask = async () => (await $.command.run({ command: 'ranked', args: 'join' } as any)).text
  expect(await ask()).not.toContain('on the leaderboard as')
  const joined = (await $.command.run({ command: 'ranked', args: 'join me' } as any)).text
  if (connected.url === '') {
    expect(joined).toBe('The leaderboard is not open yet.')
    expect(calls).toEqual([])
    return
  }
  expect(joined).toBe("You're on the leaderboard as me.")
  expect(await ask()).toBe("You're already on the leaderboard as me.")
  const sent = calls.find(one => one.name === 'ranked_sync')?.body
  expect(sent.p_days).toEqual([{ d: '2026-12-23', i: 0, o: 1500, r: 0, w: 0, c: 30000 }])
  expect(Object.keys(sent).sort()).toEqual(['p_days', 'p_device', 'p_token'])

  // Nothing changed: nothing to send.
  calls.length = 0
  await $.command.run({ command: 'ranked', args: 'text' } as any)
  expect(calls.map(one => one.name)).toEqual(['ranked_board'])

  await $.command.run({ command: 'ranked', args: 'leave' } as any)
  calls.length = 0
  await $.command.run({ command: 'ranked', args: 'text' } as any)
  expect(calls.every(one => one.name === 'ranked_board' && one.body.p_token === null)).toBe(true)
})

test('the pane draws and switches period on every surface', async ($, on) => {
  for (const surface of ['terminal', 'desktop', 'vscode', 'mobile'] as const) {
    if (surface === 'terminal') {
      machine(on, { [FILE]: reply('a', 1500) })
      on('http.fetch', () => ({ value: { status: 200, ok: true, headers: {}, text: '[]' } }))
      await $.command.run({ command: 'ranked', args: 'text' } as any)
    }
    const ui = await $.ui.mount({
      plugin: 'ranked',
      surface,
      component: 'Pane',
      requestId: 'ranked',
      props: { title: 'Claude Ranked', isFocused: false, bodyColumns: 50, placement: 'dock', scroll: { offset: 0, bodyRows: 40 }, view: {} },
    } as any)
    expect(await ui.find({ type: 'Text', text: /^1\.5K$/ })).toBeDefined()
    await ui.press({ key: 'period-all' })
    expect(await ui.find({ type: 'Text', text: /^Since 2026-12-23/ })).toBeDefined()
    await ui.press({ key: 'badges' })
    expect(await ui.find({ type: 'Text', text: /Iron Month/ })).toBeDefined()
    await ui.press({ key: 'period-day' })
    expect(await ui.find({ type: 'Text', text: /Iron Month/ })).toBeUndefined()
    await ui.unmount()
  }
})

test('"ranked" alone opens the pane and never reaches Claude; other messages do', async ($, on) => {
  const opened: unknown[] = []
  const clock = machine(on, { [FILE]: reply('a', 1500) }, opened)
  on('http.fetch', () => ({ value: { status: 200, ok: true, headers: {}, text: '[]' } }))
  on('prompt.fill', () => ({ isFilled: true }))
  on('prompt.submit', (_: unknown, e: any) => ({ text: e.text }))
  const say = (text: string, kind = 'composer') =>
    $.prompt.submit({ text, wait: false, origin: { kind } } as any) as Promise<any>

  expect((await say(' Ranked ')).drop).toBe('Opening Claude Ranked.')
  // The box is emptied a moment after the message was stopped.
  await clock.advance(100)
  expect(opened.length).toBe(1)
  for (const text of ['ranked choice voting', 'how am I ranked', '']) expect((await say(text)).text).toBe(text)
  // A script's own message is not a person asking for the panel.
  expect((await say('ranked', 'sdk')).text).toBe('ranked')
  expect(opened.length).toBe(1)
  // Lets the refresh that the pane started finish inside the test.
  await $.command.run({ command: 'ranked', args: 'text' } as any)
})

test('a currency is remembered, needs a rate, and dollars ask nobody', async ($, on) => {
  machine(on, { [FILE]: reply('a', 1_000_000) })
  const asked: string[] = []
  let isDown = true
  const euro = ['USD', 'JPY', 'GBP', 'CNY', 'CHF', 'AUD', 'CAD', 'HKD'].map(code => `<Cube currency='${code}' rate='1'/>`).join('')
  on('http.fetch', (_: unknown, e: any) => {
    const { host } = new URL(e.url)
    asked.push(host)
    if (host !== 'www.ecb.europa.eu') return { value: { status: 200, ok: true, headers: {}, text: '[]' } }
    return { value: { status: isDown ? 503 : 200, ok: !isDown, headers: {}, text: `<Cube time='2026-12-23'>${euro}<Cube currency='SGD' rate='1.3'/>` } }
  })
  const run = async (args: string) => (await $.command.run({ command: 'ranked', args } as any)).text

  expect(await run('text')).toMatch(/Today\s+1\.0M tokens\s+\$20\.00/)
  expect(asked).not.toContain('www.ecb.europa.eu')

  expect(await run('currency sgd')).toMatch(/^Couldn't get exchange rates/)
  expect(await run('text')).toMatch(/\$20\.00/)
  isDown = false
  expect(await run('currency sgd')).toBe('Costs are now in SGD.')
  isDown = true
  expect(await run('text')).toMatch(/Today\s+1\.0M tokens\s+S\$26\.00/)
  expect(await run('currency pounds')).toMatch(/^Choose a currency/)
  expect(await run('currency USD')).toBe('Costs are now in USD.')
})

test('levels, badges and the next player follow from the figures', () => {
  expect(levelOf(0)).toMatchObject({ index: 0, name: 'Bronze III', part: 0 })
  expect(levelOf(24_999_999).name).toBe('Bronze II')
  expect(levelOf(25_000_000)).toMatchObject({ name: 'Bronze I', part: 0 })
  expect(levelOf(9.41e9).name).toBe('Platinum I')
  expect(levelGoal(9.41e9, levelOf(9.41e9))).toBe('590.0M tokens to Diamond III')
  expect(levelOf(1e15)).toMatchObject({ name: 'Grandmaster', part: 1, next: undefined })

  const all = { tokens: 9.41e9, cacheRead: 8.9e9, longestStreak: 44, activeDays: 44, models: [{}, {}] } as any
  const badges = badgesOf(all)
  expect(badges.filter(one => one.isEarned).map(one => one.id)).toEqual(['streak-7', 'streak-30', 'days-25', 'cache-90', 'tokens-1b'])
  expect(nextBadge(badges)?.id).toBe('models-3')
  expect(badgesOf({ ...all, tokens: 0, cacheRead: 0, longestStreak: 0, activeDays: 0, models: [] }).some(one => one.isEarned || one.part !== 0)).toBe(false)

  const reached = { level: levelOf(9.41e9).index, badges: badges.filter(one => one.isEarned).map(one => one.id) }
  expect(news(reached, levelOf(9.5e9), badges)).toBe('')
  expect(news(reached, levelOf(10e9), badgesOf({ ...all, models: [{}, {}, {}] }))).toBe('Level up: you reached Diamond III! New badge: Explorer')

  const row = (handle: string, tokens: number, isMe = false) => ({ rank: 1, handle, tokens, costMicros: tokens, activeDays: 3, streak: 1, isMe })
  const on = (rows: any[], metric: any = 'tokens') => chase({ period: 'day', metric, rows, players: rows.length }, US_DOLLARS)
  expect(on([row('ada', 5e6), row('me', 2e6, true)])).toBe('3.0M tokens behind ada')
  expect(on([row('me', 5e6, true), row('ada', 2e6)], 'cost')).toBe('Leading ada by $3.00')
  expect(on([row('ada', 5e6), row('me', 2e6, true)], 'days')).toBe('Level with ada; the longer streak wins')
  expect(on([row('me', 1, true)])).toMatch(/^You're the only one/)
  expect(on([row('ada', 1)])).toBe('')
})

test('a level-up is announced once, and never on the first look', async ($, on) => {
  const files = { [FILE]: reply('a', 9_000_000) }
  machine(on, files)
  const toasts: string[] = []
  on('ui.toast', (_: unknown, e: any) => {
    toasts.push(JSON.stringify(e))
    return { value: undefined }
  })
  on('http.fetch', () => ({ value: { status: 200, ok: true, headers: {}, text: '[]' } }))
  const look = () => $.command.run({ command: 'ranked', args: 'text' } as any)
  await $.session.start({ cwd: HOME, isInteractive: true } as any)
  await look()
  expect(toasts).toEqual([])
  files[FILE] += reply('b', 2_000_000)
  await look()
  await look()
  expect(toasts.length).toBe(1)
  expect(toasts[0]).toMatch(/Level up: you reached Bronze II!/)
})

test('a file address survives drive letters, spaces and quotes', () => {
  expect(fileUrl("C:\\Users\\Ana O'Neil\\.claude/x.html")).toBe('file:///C:/Users/Ana%20O%27Neil/.claude/x.html')
  expect(fileUrl('/Users/a b/#1.html')).toBe('file:///Users/a%20b/%231.html')
  expect(openers('windows', 'file:///C:/x.html')[0]!.at(-1)).toContain("Start-Process msedge -ArgumentList '--app=file:///C:/x.html'")
  expect(openers('unknown', 'file:///x')).toEqual([])
})

test('/ranked opens a window with the figures, and the panel where none can open', async ($, on) => {
  const files: Record<string, string> = { [FILE]: reply('a', 1500) }
  const opened: unknown[] = []
  const screen = { platform: 'macos' }
  machine(on, files, opened, screen)
  on('http.fetch', () => ({ value: { status: 200, ok: true, headers: {}, text: '[]' } }))
  const ran: string[][] = []
  const to = `${HOME}/.claude/claude-ranked-app`
  // No Chrome on this Mac, so the usual browser gets it. It holds its command
  // open, as a browser can, until the figures are there.
  on('process.run', async (_: unknown, e: any): Promise<any> => {
    ran.push(e.argv)
    for (let i = 0; i < 1000 && !files[`${to}/data.js`]; i++) await Promise.resolve()
    if (!files[`${to}/data.js`]) throw new Error('The figures waited for the browser')
    return { value: { exitCode: e.argv.includes('Google Chrome') ? 1 : 0, stdout: '', stderr: '' } }
  })
  const run = async (args: string) => (await $.command.run({ command: 'ranked', args } as any)).text

  expect(await run('app')).toBe('Opened Claude Ranked.')
  expect(ran.at(-1)).toEqual(['open', `file://${to}/index.html`])
  expect(files[`${to}/index.html`]).toBe('<page>')
  const figures = JSON.parse(files[`${to}/data.js`]!.slice('onRanked('.length, -2))
  expect(figures.stats.all.tokens).toBe(1500)
  expect(figures.daily).toEqual({ '2026-12-23': [1500, 30000] })

  expect(await run('')).toMatch(/own window/)
  expect(opened).toEqual([])
  screen.platform = 'linux'
  expect(await run('')).toBe('Opened Claude Ranked.')
  expect(opened.length).toBe(1)
  // Lets both openings' refreshes finish inside the test.
  await run('text')
  await run('text')
})
