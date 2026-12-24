import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import { account, BoardError, fetchBoard, isConnected, join, leave, link, sync } from './board'
import { dayOf } from './dates'
import { cost, costNote, daysScore, JOIN_TERMS, METRICS, PERIODS, plural, report, tokens } from './format'
import { badgesOf, chase, levelGoal, levelOf, news, nextBadge } from './game'
import type { Reached } from './game'
import { summarize } from './ledger'
import { chooseMoney, chosenMoney, CURRENCIES, currencyOf, US_DOLLARS } from './money'
import { modelLabel } from './prices'
import { scan } from './scan'
import { openWindow, prepareWindow, writeFigures } from './window'
import type { Board, BoardRow, Currency, Period, Summary, View } from '../types'

const PANE = 'ranked'
// Above the prompt a pane gets a third of the window unless it asks for more.
const PANE_ROWS = 24
const MEDALS = ['🥇', '🥈', '🥉']
const MODEL_COLORS = ['claude', 'suggestion', 'success', 'warning', 'merged']

const view = atom({ plugin: 'ranked', key: 'view' } as const, { period: 'day', metric: 'tokens', isListingBadges: false } as View, { shape: 'view-2' })
const stats = atom({ plugin: 'ranked', key: 'stats' } as const, null as Record<Period, Summary> | null, { shape: 'stats-1' })
const board = atom({ plugin: 'ranked', key: 'board' } as const, null as Board | null, { shape: 'board-1' })
const handle = atom({ plugin: 'ranked', key: 'handle' } as const, '', { shape: 'handle-1' })
const money = atom({ plugin: 'ranked', key: 'money' } as const, US_DOLLARS, { shape: 'money-1' })
const notice = atom({ plugin: 'ranked', key: 'notice' } as const, '', { shape: 'notice-1' })

const USAGE = [
  '/ranked                  open your stats and the leaderboard in a window',
  '/ranked panel            open them here in the terminal instead',
  '/ranked text             print them',
  '/ranked currency <code>  show costs in another currency, such as SGD',
  '/ranked join <nickname>  join the leaderboard',
  '/ranked leave            leave it and delete your entry',
  '/ranked code             show the code that adds another computer',
  '/ranked link <code>      add this computer to your entry',
].join('\n')

const reason = (error: unknown): string =>
  error instanceof BoardError ? error.message : `Something went wrong: ${(error as Error)?.message ?? error}`

async function today($: EngineInterface) {
  return dayOf(await $.clock.now())
}

/** Reads new usage and updates the figures shown. */
async function refreshStats($: EngineInterface) {
  const { days } = await scan($)
  const date = await today($)
  const fresh = Object.fromEntries(
    PERIODS.map(({ id }) => [id, summarize(days, id, date)]),
  ) as Record<Period, Summary>
  await update($, stats, () => fresh)
  return days
}

/** Says so once when a level or badge is reached. The first look only takes note. */
async function celebrate($: EngineInterface) {
  const all = (await read($, stats))?.all
  if (!all) return
  const level = levelOf(all.tokens)
  const badges = badgesOf(all)
  const before = (await $.store.get('reached')) as Reached | undefined
  const said = before ? news(before, level, badges) : ''
  if (before && !said) return
  await $.store.set('reached', {
    level: Math.max(level.index, before?.level ?? 0),
    badges: [...new Set([...(before?.badges ?? []), ...badges.filter(one => one.isEarned).map(one => one.id)])],
  } satisfies Reached)
  if (said) $.ui.toast(`${said} Type ranked to see it.`)
}

async function refreshBoard($: EngineInterface) {
  if (!isConnected()) return
  const { period, metric } = await read($, view)
  const fresh = await fetchBoard($, period, metric, await today($))
  // A tab pressed meanwhile has its own answer coming.
  const now = await read($, view)
  if (now.period === period && now.metric === metric) await update($, board, () => fresh)
}

// The leaderboard is only fetched once someone has asked to see it.
let hasViewer = false
let running: Promise<void> | undefined

/** Everything at once; calls made while one runs share it. */
function refresh($: EngineInterface): Promise<void> {
  running ??= (async () => {
    try {
      const days = await refreshStats($)
      // A scripted run has nobody to tell, so it leaves the news for the next session.
      if (lastBackground !== undefined) await celebrate($)
      const problem = await writeFigures($, await read($, stats), days, await today($)).then(() => '', reason)
      const me = await account($)
      await update($, handle, () => me?.handle ?? '')
      if (me && isConnected()) await sync($, days)
      if (hasViewer) {
        const chosen = await chosenMoney($)
        await update($, money, () => chosen)
        await refreshBoard($)
      }
      await update($, notice, () => problem)
    } catch (error) {
      await update($, notice, () => reason(error))
    } finally {
      running = undefined
    }
  })()
  return running
}

/** Runs a change to the entry, says how it went, and shows the result. */
async function act($: EngineInterface, change: () => Promise<string>): Promise<string> {
  // One already under way would answer for the entry as it was.
  await running
  let said: string
  try {
    said = await change()
  } catch (error) {
    said = reason(error)
    await update($, notice, () => said)
    return said
  }
  await refresh($)
  const problem = await read($, notice)
  return problem ? `${said} ${problem}` : said
}

function joinAs($: EngineInterface, name: string) {
  return act($, async () => {
    const me = await account($)
    if (me) return `You're already on the leaderboard as ${me.handle}.`
    await join($, name)
    return `You're on the leaderboard as ${name}.`
  })
}

async function show($: EngineInterface, change: Partial<View>) {
  await update($, view, now => ({ ...now, ...change }))
  try {
    await refreshBoard($)
    await update($, notice, () => '')
  } catch (error) {
    await update($, notice, () => reason(error))
  }
}

async function showIn($: EngineInterface, code: Currency): Promise<string> {
  const chosen = await chooseMoney($, code)
  const said = chosen ? '' : "Couldn't get exchange rates, so the currency stays as it was."
  if (chosen) await update($, money, () => chosen)
  await update($, notice, () => said)
  return said || `Costs are now in ${code}.`
}

/** Opens the pane, or says that this session has nowhere to draw it. */
async function openPane($: EngineInterface): Promise<boolean> {
  hasViewer = true
  const { isPlaced } = await $.ui.open({
    id: PANE,
    title: 'Claude Ranked',
    rows: PANE_ROWS,
    // The tabs' keys work at once, and Escape closes it.
    focus: true,
    closeOnEscape: true,
  })
  // One started in the background may have skipped the leaderboard.
  if (isPlaced) void (running ?? Promise.resolve()).then(() => refresh($))
  return isPlaced
}

/** Opens the window where the person is at this computer, not on their phone. */
async function openApp($: EngineInterface): Promise<boolean> {
  const surfaces = await $.session.surfaces()
  if (surfaces.length === 0 || surfaces.includes('mobile')) return false
  const commands = await prepareWindow($)
  if (commands.length === 0) return false
  // The page picks the figures up whenever they are written.
  void (running ?? Promise.resolve()).then(() => refresh($))
  return openWindow($, commands)
}

/**
 * A stopped message goes back in the typing box. The pane gets the keyboard only
 * over an empty box, so this empties it first.
 */
async function openAfterDrop($: EngineInterface): Promise<void> {
  await $.clock.sleep(50)
  await $.prompt.fill({ text: '' })
  if (!(await openApp($)) && !(await openPane($))) $.ui.toast('Type /ranked text to see your stats here.')
}

/** Everything as text, for a session that draws no pane. */
async function asText($: EngineInterface): Promise<string> {
  await refresh($)
  const figures = await read($, stats)
  const said = await read($, notice)
  return figures ? report(figures, await read($, board), said, await read($, money)) : said
}

const BACKGROUND_EVERY = 5 * 60_000
// Set by an interactive start: a scripted `claude -p` run does nothing unasked.
let lastBackground: number | undefined

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: 'ranked',
      description: 'Your Claude Code usage, and how it ranks',
      argumentHint: '[panel | text | currency <code> | join <nickname> | leave | code | link <code>]',
    })
    // Keeps the record ahead of Claude Code's transcript clean-up.
    if (e.isInteractive) {
      lastBackground = await $.clock.now()
      void refresh($)
    }
    return next(e)
  })

  on('turn.complete', async ($, e, next) => {
    if (lastBackground !== undefined) {
      const now = await $.clock.now()
      if (now - lastBackground >= BACKGROUND_EVERY) {
        lastBackground = now
        void refresh($)
      }
    }
    return next(e)
  })

  on('command.run', { command: 'ranked' }, async ($, e) => {
    const [verb = '', ...rest] = e.args.trim().split(/\s+/)
    const value = rest.join(' ')
    hasViewer = true
    switch (verb) {
      case '':
        if (await openApp($)) return { text: 'Opened Claude Ranked in its own window. For the terminal panel, type /ranked panel.' }
        if (await openPane($)) return { text: 'Opened Claude Ranked.' }
        break
      case 'panel':
        if (await openPane($)) return { text: 'Opened Claude Ranked.' }
        break
      case 'app': {
        // From the "ranked" terminal command, whose session ends with this answer.
        const commands = await prepareWindow($)
        if (commands.length === 0) break
        const [isOpen] = await Promise.all([openWindow($, commands), refresh($)])
        if (!isOpen) break
        return { text: `Opened Claude Ranked. ${await read($, notice)}`.trim() }
      }
      case 'text':
        break
      case 'currency': {
        const code = currencyOf(value)
        if (code) return { text: await showIn($, code) }
        const codes = CURRENCIES.map(one => `${one.code}  ${one.name}`).join('\n')
        return { text: `Choose a currency, such as /ranked currency SGD:\n${codes}` }
      }
      case 'join':
        if (!value && (await account($))) return { text: await joinAs($, value) }
        if (!value) return { text: `Choose a nickname: /ranked join <nickname>\n${JOIN_TERMS}` }
        return { text: await joinAs($, value) }
      case 'leave':
        return {
          text: await act($, async () => {
            if (!(await account($))) return "You're not on the leaderboard."
            await leave($)
            return 'You left the leaderboard, and your entry was deleted. Your own stats stay here.'
          }),
        }
      case 'code': {
        const me = await account($)
        if (!me) return { text: "You're not on the leaderboard yet." }
        return {
          text: `On your other computer, run:\n/ranked link ${me.token}\nKeep this code private: anyone who has it can change your entry.`,
          isTextDisplayOnly: true,
        }
      }
      case 'link':
        if (!value) return { text: 'Run /ranked code on your other computer to get the code.' }
        return {
          text: await act($, async () => {
            const me = await account($)
            if (me) return `This computer is already on the leaderboard as ${me.handle}. Leave first.`
            return `This computer now counts toward ${await link($, value)}.`
          }),
          isTextDisplayOnly: true,
        }
      default:
        return { text: USAGE }
    }
    return { text: await asText($) }
  })

  // "ranked" without the slash, as the whole message, is meant for the plugin.
  // It stops here, so Claude never answers it.
  on('prompt.submit', async ($, e, next) => {
    const isTyped = e.origin.kind === 'composer' || e.origin.kind === 'bridge'
    if (!isTyped || e.command || e.attachments?.length || e.text.trim().toLowerCase() !== 'ranked') return next(e)
    void openAfterDrop($)
    return { drop: 'Opening Claude Ranked.' }
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Text, Button, Input, Select } = $.ui.resolve(e)
    const { period, metric, isListingBadges } = await read($, view)
    const all = await read($, stats)
    const ranking = await read($, board)
    const me = await read($, handle)
    const shown = await read($, money)
    const said = await read($, notice)
    const isTerminal = e.surface === 'terminal'

    if (!all) return <Text dimColor>{said || 'Reading your usage…'}</Text>

    const mine = all[period]
    const isCurrent = ranking?.period === period && ranking.metric === metric
    const rows = isConnected() && ranking && isCurrent ? ranking.rows : undefined
    const place = rows?.find(row => row.isMe)
    const width = e.props.bodyColumns
    const isWide = width >= 72

    const level = levelOf(all.all.tokens)
    const badges = badgesOf(all.all)
    const earned = badges.filter(one => one.isEarned)
    const upcoming = nextBadge(badges)
    const rival = rows && ranking ? chase(ranking, shown) : ''

    const tiles = [
      { label: 'TOKENS', value: tokens(mine.tokens) },
      { label: 'COST', value: cost(mine.costMicros, shown) },
      { label: 'STREAK', value: `${plural(mine.streak, 'day')}${mine.streak >= 7 ? ' 🔥' : ''}` },
      { label: 'RANK', value: place ? `#${place.rank} of ${ranking?.players}` : me && !rows && !said ? '…' : '–' },
      { label: 'BADGES', value: `${earned.length} of ${badges.length}` },
    ]

    // The terminal draws a bar as a line of its own; other surfaces draw a thin box.
    const bar = (part: number, color: string, columns: number) => {
      if (!isTerminal) {
        return (
          <Box flexGrow={1} height={0.3} backgroundColor="promptBorder">
            <Box width={`${part === 0 ? 0 : Math.max(1, Math.round(part * 100))}%`} height={0.3} backgroundColor={color} />
          </Box>
        )
      }
      const full = part === 0 ? 0 : Math.max(1, Math.round(part * columns))
      return <Text color={color}>{'━'.repeat(full)}<Text color="subtle">{'─'.repeat(Math.max(0, columns - full))}</Text></Text>
    }

    const chart =
      period === 'day'
        ? mine.models.slice(0, 5).map((one, k) => ({ label: modelLabel(one.model), tokens: one.tokens, color: MODEL_COLORS[k]! }))
        : mine.bars.map(one => ({ ...one, color: 'claude' }))
    const most = Math.max(1, ...chart.map(one => one.tokens))
    const labelWidth = Math.max(4, ...chart.map(one => one.label.length)) + 2
    const amount = (row: BoardRow) =>
      metric === 'tokens' ? row.tokens : metric === 'cost' ? row.costMicros : row.activeDays
    const best = Math.max(1, ...(rows ?? []).map(amount))
    const nameWidth = Math.min(28, Math.max(12, ...(rows ?? []).map(row => row.handle.length + (row.isMe ? 6 : 0))) + 2)
    // Only lifetime figures say what level someone else is on.
    const levelWidth = isWide && period === 'all' ? 15 : 0
    const streakWidth = isWide ? 8 : 0
    const scoreWidth = metric === 'days' ? 9 : 20
    const barWidth = width - 4 - nameWidth - levelWidth - streakWidth - scoreWidth

    return (
      <Box flexDirection="column" gap={1}>
        <Box columnGap={2} flexWrap="wrap" justifyContent="space-between">
          <Box columnGap={1} flexWrap="wrap">
            {PERIODS.map(one => (
              <Button
                key={`period-${one.id}`}
                label={one.label}
                hotkey={one.hotkey}
                variant={one.id === period && !isListingBadges ? 'primary' : 'secondary'}
                onPress={() => show($, { period: one.id, isListingBadges: false })}
              />
            ))}
            <Button
              key="badges"
              label="Badges"
              hotkey="b"
              variant={isListingBadges ? 'primary' : 'secondary'}
              onPress={() => update($, view, now => ({ ...now, isListingBadges: !now.isListingBadges }))}
            />
          </Box>
          <Select
            key="currency"
            label="Currency"
            value={shown.code}
            options={CURRENCIES.map(one => ({ value: one.code, label: `${one.code} ${one.name}` }))}
            onSelect={code => void showIn($, code as Currency)}
          />
        </Box>

        <Box flexDirection={isWide ? 'row' : 'column'} columnGap={2}>
          <Box flexShrink={0}><Text bold size="heading" color={level.color}>◆ {level.name}</Text></Box>
          <Box flexGrow={1} alignItems="center">{bar(level.part, level.color, isWide ? width - level.name.length - 2 - levelGoal(all.all.tokens, level).length - 4 : width)}</Box>
          <Box flexShrink={0}><Text dimColor>{levelGoal(all.all.tokens, level)}</Text></Box>
        </Box>

        <Box flexDirection="column">
          <Box flexWrap="wrap">
            {tiles.map(tile => (
              <Box flexDirection="column" width={Math.floor(width / (isWide ? 5 : 2))}>
                <Text dimColor size="caption">{tile.label}</Text>
                <Text bold size="title">{tile.value}</Text>
              </Box>
            ))}
          </Box>
          {upcoming && !isListingBadges && (
            <Text dimColor>Next badge: {upcoming.name}, for {upcoming.how} ({Math.floor(upcoming.part * 100)}%)</Text>
          )}
        </Box>

        {isListingBadges && (
          <Box flexDirection="column">
            {badges.map(one => (
              <Box>
                <Box width={15} flexShrink={0}><Text bold={one.isEarned} color={one.isEarned ? level.color : undefined} dimColor={!one.isEarned}>{one.isEarned ? '◆' : '◇'} {one.name}</Text></Box>
                <Box width={isWide ? 36 : undefined} flexGrow={isWide ? 0 : 1}><Text dimColor wrap="truncate-end">{one.how}</Text></Box>
                {isWide && <Box flexGrow={1} alignItems="center">{bar(one.part, one.isEarned ? level.color : 'inactive', width - 15 - 36 - 8)}</Box>}
                <Box width={8} flexShrink={0} justifyContent="flex-end"><Text tabular dimColor={!one.isEarned}>{one.isEarned ? 'Earned' : `${Math.floor(one.part * 100)}%`}</Text></Box>
              </Box>
            ))}
          </Box>
        )}

        {!isListingBadges && (
          <Box flexDirection="column">
            <Box columnGap={1} flexWrap="wrap">
              <Text bold size="heading">Leaderboard</Text>
              {isConnected() && METRICS.map(one => (
                <Button
                  key={`metric-${one.id}`}
                  label={one.label}
                  hotkey={one.hotkey}
                  variant={one.id === metric ? 'primary' : 'secondary'}
                  onPress={() => show($, { metric: one.id })}
                />
              ))}
            </Box>
            {!isConnected() && <Text dimColor>The global leaderboard is not open yet.</Text>}
            {isConnected() && !rows && !said && <Text dimColor>Loading…</Text>}
            {rows?.length === 0 && <Text dimColor>Nobody has used Claude Code in this period yet.</Text>}
            {isWide && rows && rows.length > 0 && (
              <Box>
                <Box width={4}><Text dimColor size="caption">#</Text></Box>
                <Box width={nameWidth}><Text dimColor size="caption">PLAYER</Text></Box>
                {levelWidth > 0 && <Box width={levelWidth}><Text dimColor size="caption">LEVEL</Text></Box>}
                <Box flexGrow={1} />
                <Box width={streakWidth} justifyContent="flex-end"><Text dimColor size="caption">STREAK</Text></Box>
                {metric === 'days' && <Box width={scoreWidth} justifyContent="flex-end"><Text dimColor size="caption">DAYS</Text></Box>}
                {metric !== 'days' && <Box width={8} justifyContent="flex-end"><Text dimColor size="caption">TOKENS</Text></Box>}
                {metric !== 'days' && <Box width={12} justifyContent="flex-end"><Text dimColor size="caption">COST</Text></Box>}
              </Box>
            )}
            {rows?.map(row => (
              <Box backgroundColor={row.isMe ? 'userMessageBackground' : undefined}>
                <Box width={4} flexShrink={0}><Text tabular dimColor>{MEDALS[row.rank - 1] ?? row.rank}</Text></Box>
                <Box width={isWide ? nameWidth : undefined} flexGrow={isWide ? 0 : 1}>
                  <Text wrap="truncate-end" bold={row.isMe} color={row.isMe ? 'claude' : undefined}>{row.handle}{row.isMe ? ' (you)' : ''}</Text>
                </Box>
                {levelWidth > 0 && <Box width={levelWidth} flexShrink={0}><Text color={levelOf(row.tokens).color}>{levelOf(row.tokens).name}</Text></Box>}
                {isWide && <Box flexGrow={1} alignItems="center">{bar(amount(row) / best, row.isMe ? 'claude' : 'inactive', barWidth)}</Box>}
                {isWide && <Box width={streakWidth} flexShrink={0} justifyContent="flex-end"><Text tabular dimColor>{row.streak}d</Text></Box>}
                {metric === 'days' && <Box width={isWide ? scoreWidth : undefined} flexShrink={0} justifyContent="flex-end"><Text tabular bold>{isWide ? row.activeDays : daysScore(row)}</Text></Box>}
                {metric !== 'days' && (
                  <Box width={scoreWidth} flexShrink={0}>
                    <Box width={8} justifyContent="flex-end"><Text tabular bold={metric === 'tokens'} dimColor={metric !== 'tokens'}>{tokens(row.tokens)}</Text></Box>
                    <Box width={12} justifyContent="flex-end"><Text tabular bold={metric === 'cost'} dimColor={metric !== 'cost'}>{cost(row.costMicros, shown)}</Text></Box>
                  </Box>
                )}
              </Box>
            ))}
            {rival !== '' && <Text color="suggestion">{rival}</Text>}
          </Box>
        )}

        {isConnected() && !me && (
          <Box flexDirection="column">
            <Input
              key="nickname"
              label="Join as"
              placeholder="nickname"
              submitLabel="Join"
              onSubmit={name => joinAs($, name.trim())}
            />
            <Text dimColor>{JOIN_TERMS}</Text>
          </Box>
        )}
        {mine.tokens > 0 && !isListingBadges && (
          <Box flexDirection="column" gap={isTerminal ? 0 : 0.5}>
            <Text bold size="heading">{period === 'day' ? 'By model' : 'Over time'}</Text>
            {chart.map(one => (
              <Box alignItems="center">
                <Box width={labelWidth} flexShrink={0}><Text dimColor>{one.label}</Text></Box>
                <Box flexGrow={1} alignItems="center">{bar(one.tokens / most, one.color, width - labelWidth - 8)}</Box>
                <Box width={8} flexShrink={0} justifyContent="flex-end"><Text tabular>{tokens(one.tokens)}</Text></Box>
              </Box>
            ))}
          </Box>
        )}

        {said !== '' && <Text color="warning">{said}</Text>}
        {!isListingBadges && (
          <Box flexDirection="column">
            <Text dimColor>
              {plural(mine.activeDays, 'active day')} · input {tokens(mine.input)} · output {tokens(mine.output)} · cache read {tokens(mine.cacheRead)} · cache write {tokens(mine.cacheWrite)}
            </Text>
            {period === 'all' && (
              <Text dimColor>Since {mine.since} · longest streak {plural(mine.longestStreak, 'day')}</Text>
            )}
            <Text dimColor>{costNote(shown)}</Text>
          </Box>
        )}
      </Box>
    )
  })
}
