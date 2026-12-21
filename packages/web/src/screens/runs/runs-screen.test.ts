// @vitest-environment jsdom
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { buildRepoModel, listRuns, type Board, type BoardRepo, type Claim, type HostedSession, type PrStatus, type RunSummary } from '@openaflow/model'
import { createElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { loadFixture } from '@openaflow/model/testing'
import { renderDom, type Dom } from '../../../test/dom.ts'
import { buttonsIn, elementsIn, primaryIn, tabsIn } from '../../../test/markup.ts'
import { Button, buttonVariants } from '../../components/ui/Button.tsx'
import { Tabs, TabsList, TabsTrigger } from '../../components/ui/Tabs.tsx'
import type { StreamState } from '../../board-stream.ts'
import { hashFor, type View } from '../../selection.ts'
import { MENU_TRIGGER_ID } from './header/BarMenu.tsx'
import { confirmView, moreButtonId, removeTarget } from './repo-actions/remove-flow.ts'
import { RunsList } from './list/RunsList.tsx'
import { RunsScreen } from './RunsScreen.tsx'
import { TYPED } from './sessions/new-session-flow.ts'
import type { TabStorage } from './tab-memory.ts'

// chess-web as in next-step.test.ts: plan sparring-ladder on wave 3 of sprint ladder, three PENDING entries for you.
const NOW = Date.UTC(2026, 9, 20, 12)
const PLAN = 'sparring-ladder'
const QUEUE = 'pod-docs/handoff-queue.md'
const LADDER = 'pod-docs/sprints/ladder.md'

type Files = Record<string, string>
type Edit = (files: Files) => void

const entry = (type: string, route: string, fields: string, body: string) => `- \`[2026-10-19 · ${type} · ${route}${fields ? ` · ${fields}` : ''}]\` ${body} **Resolution:** pending`
// An autopilot halt: the run stops, so its wave PR waits on you, and the halted plan shows no reply.
const HALT = entry('BLOCKED', 'orchestrator → human', `plan: ${PLAN}`, 'Gate 1: T1 is blocked, the rates file is missing.')

const onlyQueue = (...lines: string[]): Edit => (f) => {
  f[QUEUE] = ['# Handoff Queue', '', ...lines, ''].join('\n')
}
const manual: Edit = (f) => {
  for (const doc of ['pod-docs/plans/sparring-ladder.md', LADDER]) f[doc] = f[doc]!.replace(/^<!-- autopilot-run.*-->\r?\n/m, '')
}
const t1Pushed: Edit = (f) => {
  f[LADDER] = f[LADDER]!.replace('| ladder-T1 | — | pending | — |', '| ladder-T1 | #78 | pushed | medium |')
}
/** Three sprints: `warmup` done (two merged waves), `ladder` current as in the fixture, `rematch` named but not drafted. */
const threeSprints: Edit = (f) => {
  const plan = 'pod-docs/plans/sparring-ladder.md'
  f[plan] = f[plan]!.replace(/^(\| ladder \|.*\| active \| )— \|$/m, (_row, head: string) =>
    ['| warmup | Warm up | done | — |', `${head}warmup |`, '| rematch | Rematch | planned | ladder |'].join('\n'),
  )
  f['pod-docs/sprints/warmup.md'] = [
    '# Sprint: Warm up',
    '',
    '_From plan: pod-docs/plans/sparring-ladder.md · Slug: warmup · Status: done · Generated: 2026-10-17_',
    '',
    '## Status board',
    '',
    '| Wave | Slice | Title | Branch | PR | Status | Confidence | Depends on |',
    '|------|-------|-------|--------|----|--------|------------|------------|',
    '| 1 | A1 | First | warmup-A1 | #70 | merged | high | — |',
    '| 2 | B1 | Second | warmup-B1 | #71 | merged | high | A1 |',
    '',
  ].join('\n')
}
const gh = (number: number, state: PrStatus['state'], over: Partial<PrStatus> = {}): PrStatus => ({ number, state, checks: 'pass', checkedAt: NOW, ...over })

function chess(edits: Edit[] = [], extra: Partial<BoardRepo> = {}): BoardRepo {
  const files = loadFixture('chess-web')
  for (const e of edits) e(files)
  return { id: 'chess', name: 'chess-web', path: '/c', source: 'registered', model: buildRepoModel(files), agents: [], prs: [], claims: [], ...extra }
}
const boardOf = (...repos: BoardRepo[]): Board => ({ generatedAt: NOW, gh: 'ok', repos, actions: [] })

/** A tab store holding `value`; writes are kept so a test could read them. */
function storage(value: string | null = null): TabStorage {
  let v = value
  return {
    getItem: () => v,
    setItem: (_k, x) => {
      v = x
    },
    removeItem: () => {
      v = null
    },
  }
}

type Render = { repo: BoardRepo; others?: BoardRepo[]; run?: RunSummary; plan?: string; view?: View; stream?: StreamState; tab?: string | null; agent?: string }

/** The screen's markup for a Board of `repo` (then `others`), the run of `repo` picked by plan (or given). */
function render({ repo, others = [], run, plan = PLAN, view = 'pipeline', stream = 'live', tab = null, agent }: Render): { html: string; run: RunSummary } {
  const board = boardOf(repo, ...others)
  const runs = listRuns(board, NOW)
  const selected = run ?? runs.find((r) => r.repoId === repo.id && r.plan === plan)
  if (!selected) throw new Error(`no run ${plan}`)
  const html = renderToStaticMarkup(
    createElement(RunsScreen, { board, stream, runs, selected, view, slice: undefined, agent, now: NOW, storage: storage(tab) }),
  )
  return { html, run: selected }
}

/** The Next step card's own markup. */
function cardOf(html: string): string {
  const m = /<section class="card[^"]*next-step[^"]*"[\s\S]*?<\/section>/.exec(html)
  expect(m, 'the Next step card').not.toBeNull()
  return m![0]
}
const text = (html: string) => html.replace(/<[^>]*>/g, ' ')

/** Renders with `window.openaflow` on the page, as the desktop app's preload puts it. */
function onPage<T>(openaflow: object, fn: () => T): T {
  const page = window as { openaflow?: unknown }
  page.openaflow = openaflow
  try {
    return fn()
  } finally {
    delete page.openaflow
  }
}
const count = (html: string, re: RegExp) => [...html.matchAll(new RegExp(re.source, 'g'))].length

describe('runs screen', () => {
  it('card then closed tabs', () => {
    const { html } = render({ repo: chess([onlyQueue(), manual, t1Pushed], { prs: [gh(78, 'open')] }) })
    const card = cardOf(html)
    // The card: Merge as its one primary button, the only primary button on the page.
    expect(primaryIn(html)).toEqual(['Merge'])
    expect(primaryIn(card)).toEqual(['Merge'])
    expect(card).toMatch(/id="merge-pr-78"/)
    expect(text(card)).toMatch(/Merge PR #78/)
    expect(text(card)).toMatch(/Needs you/)
    // The header (with its progress strip and wave), then the flow, then the card.
    expect(html.indexOf('run-header')).toBeGreaterThan(-1)
    expect(html.indexOf('run-header')).toBeLessThan(html.indexOf('aria-label="Run flow"'))
    expect(html.indexOf('aria-label="Run flow"')).toBeLessThan(html.indexOf('next-step'))
    expect(headerOf(html)).toMatch(/class="strip" role="img" aria-label="\d+ of \d+ steps done"/)
    expect(text(headerOf(html))).toMatch(/Wave 3 of 3/)
    // Tabs follow the card, all closed, with no panel. The flow replaced the Plan tab.
    expect(html.indexOf('role="tablist"')).toBeGreaterThan(html.indexOf('next-step'))
    const tabs = tabsIn(html)
    expect(tabs.map((t) => t.label.replace(/ \d+$/, ''))).toEqual(['Waiting', 'Log', 'Files'])
    expect(tabs.every((t) => !t.open)).toBe(true)
    expect(html).not.toMatch(/role="tabpanel"/)
    // No `live` chip anywhere, and no top bar.
    expect(text(html)).not.toMatch(/\blive\b/i)
    expect(html).not.toMatch(/class="bar"/)
    // The old views are gone.
    // (The header's short wave board link says "Wave board"; the old Wave board tab is gone from the tabs.)
    expect(text(html)).not.toMatch(/Waiting on you|Add a repo/)
    expect(tabsIn(html).some((t) => /Wave board/.test(t.label))).toBe(false)
    // Read from the new markup alone: the old tab and the old primary button read as nothing.
    expect(tabsIn('<button class="tab" aria-expanded="true">Log</button>')).toEqual([])
    expect(primaryIn('<button class="btn primary">Merge</button>')).toEqual([])
  })

  it('shows the connection status only while lost', () => {
    const repo = chess([onlyQueue()])
    expect(text(render({ repo, stream: 'lost' }).html)).toMatch(/lost · retrying/)
    expect(text(render({ repo, stream: 'connecting' }).html)).not.toMatch(/connecting|retrying/)
  })

  it('blocked first, rest counted', () => {
    const { html } = render({ repo: chess([onlyQueue(HALT), t1Pushed], { prs: [gh(78, 'open')] }) })
    const card = cardOf(html)
    expect(primaryIn(card)).toEqual(['Answer'])
    expect(card).not.toMatch(/>Merge</)
    expect(text(card)).toMatch(/Blocked/)
    // The PR is the one other item.
    expect(tabsIn(html)[0]!.label).toBe('Waiting 1')
  })

  it('nothing to do', () => {
    const { html } = render({ repo: chess([onlyQueue()]) })
    const card = cardOf(html)
    expect(card).toMatch(/^<section class="card calm next-step"/)
    expect(text(card)).toMatch(/Nothing to do/)
    expect(card).not.toMatch(/<button/)
    expect(tabsIn(html)[0]!.label).toBe('Waiting 0')
  })

  it('remembered tab', () => {
    // A `plan` stored before the Plan tab went away opens nothing.
    const plan = render({ repo: chess([onlyQueue()]), tab: 'plan' })
    expect(tabsIn(plan.html).map((t) => t.label.replace(/ \d+$/, ''))).toEqual(['Waiting', 'Log', 'Files'])
    expect(tabsIn(plan.html).every((t) => !t.open)).toBe(true)
    expect(plan.html).not.toMatch(/role="tabpanel"/)
    // A stored waiting tab opens the Waiting panel.
    expect(render({ repo: chess([onlyQueue()]), tab: 'waiting' }).html).toMatch(/waiting-tab/)

    // A plan-less row: the same two tabs, no flow, and the stored plan shows nothing.
    const row: RunSummary = { repoId: 'chess', repo: 'chess-web', where: 'no active plan', state: 'idle' }
    const bare = render({ repo: chess(), run: row, tab: 'plan' })
    expect(tabsIn(bare.html).map((t) => t.label.replace(/ \d+$/, ''))).toEqual(['Waiting', 'Log'])
    expect(bare.html).not.toMatch(/tab-panel/)
    expect(bare.html).not.toMatch(/aria-label="Run flow"/)

    // The agent view shows Log, whatever is stored.
    const name = 'fix-scroll'
    const claim: Claim = { portBase: 3100, repoPath: '/c', plan: name }
    const fix = render({ repo: chess([], { claims: [claim] }), plan: name, view: 'agent', agent: 'f1', tab: 'plan' })
    expect(tabsIn(fix.html).find((t) => t.label === 'Log')?.open).toBe(true)
    expect(fix.html).toMatch(/log-tab/)
    expect(tabsIn(fix.html).map((t) => t.label.replace(/ \d+$/, ''))).toEqual(['Waiting', 'Log'])

    // A stored Files tab opens the Files panel on a plan run: the plan doc is always a file. On a plan-less
    // row or a one-off run it reads closed.
    const files = render({ repo: chess([onlyQueue()]), tab: 'files' })
    expect(tabsIn(files.html).find((t) => t.label === 'Files')?.open).toBe(true)
    expect(count(files.html, /class="[^"]*\bfiles-tab\b/)).toBe(1)
    expect(files.html).toMatch(/<a class="files-row" href="#\/chess\/sparring-ladder\/file\/plans%2Fsparring-ladder\.md">/)
    expect(render({ repo: chess(), run: row, tab: 'files' }).html).not.toMatch(/files-tab/)
    expect(tabsIn(render({ repo: chess([], { claims: [claim] }), plan: name, tab: 'files' }).html).some((t) => t.label === 'Files')).toBe(false)
  })

  it('wave board view', () => {
    const { html, run } = render({ repo: chess(), view: 'board', tab: 'log' })
    expect(html).toMatch(/class="wave-board"/)
    expect(html).toMatch(new RegExp(`<a[^>]*href="${hashFor(run).replace(/[/#]/g, (c) => `\\${c}`)}"[^>]*>Back to the run</a>`))
    expect(html).toMatch(/run-header/)
    expect(html).not.toMatch(/next-step/)
    expect(html).not.toMatch(/role="tab/)
  })
})

type ScreenProps = Parameters<typeof RunsScreen>[0]
/** The screen's props for a Board of `repos`, on the plan run of the first one unless `selected` is given. */
function propsOf(repos: BoardRepo[], over: Partial<ScreenProps> = {}): ScreenProps {
  const board = boardOf(...repos)
  const runs = listRuns(board, NOW)
  return { board, stream: 'live', runs, selected: runs.find((r) => r.plan === PLAN), view: 'pipeline', slice: undefined, now: NOW, storage: storage(), ...over }
}
const screenOf = (props: ScreenProps) => createElement(RunsScreen, props)
const focused = () => document.activeElement
/** Whether `a` comes before `b` in the page. */
const before = (a: Element, b: Element) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0
/** The open tab's name without its count, or undefined with all tabs closed. */
const openTab = (dom: Dom) => dom.queryByRole('tab', { selected: true })?.textContent?.replace(/\s*\d+$/, '')
const tabNamed = (dom: Dom, name: string) => dom.getByRole('tab', { name: new RegExp(`^${name}`) })

describe('tabs open and close', () => {
  const page = (over: Partial<ScreenProps> = {}) => propsOf([chess([onlyQueue()])], over)

  it('a press opens a closed tab and closes the open one, by click', async () => {
    const store = storage()
    const dom = renderDom(screenOf(page({ storage: store })))
    expect(openTab(dom)).toBeUndefined()
    expect(dom.queryByRole('tabpanel')).toBeNull()
    await dom.user.click(tabNamed(dom, 'Log'))
    expect(openTab(dom)).toBe('Log')
    expect(dom.getAllByRole('tabpanel')).toEqual([dom.getByRole('tabpanel', { name: 'Log' })])
    expect(store.getItem('')).toBe('log')
    // Another tab takes its place: one tab is open at most.
    await dom.user.click(tabNamed(dom, 'Files'))
    expect(openTab(dom)).toBe('Files')
    expect(dom.getAllByRole('tabpanel')).toEqual([dom.getByRole('tabpanel', { name: 'Files' })])
    // The open tab, pressed once, closes, and stays closed.
    await dom.user.click(tabNamed(dom, 'Files'))
    expect(openTab(dom)).toBeUndefined()
    expect(dom.queryByRole('tabpanel')).toBeNull()
    expect(store.getItem('')).toBeNull()
  })

  it.each(['{Enter}', ' '])('the key "%s" presses a tab, and its focus stays', async (key) => {
    const dom = renderDom(screenOf(page()))
    tabNamed(dom, 'Log').focus()
    for (const open of ['Log', undefined, 'Log']) {
      await dom.user.keyboard(key)
      expect(openTab(dom)).toBe(open)
      expect(focused()).toBe(tabNamed(dom, 'Log'))
    }
  })

  it('arrow keys move focus, wrap, and open nothing', async () => {
    const dom = renderDom(screenOf(page({ storage: storage('log') })))
    tabNamed(dom, 'Log').focus()
    for (const name of ['Files', 'Waiting', 'Log', 'Files']) {
      await dom.user.keyboard('{ArrowRight}')
      await dom.waitFor(() => expect(focused()).toBe(tabNamed(dom, name)))
      expect(openTab(dom)).toBe('Log')
    }
    await dom.user.keyboard('{ArrowLeft}')
    await dom.waitFor(() => expect(focused()).toBe(tabNamed(dom, 'Log')))
    expect(openTab(dom)).toBe('Log')
  })

  it('with all tabs closed, the Tab key reaches the bar, also after the tab that had focus is gone', async () => {
    const props = page()
    const dom = renderDom(screenOf(props))
    const stops = () => dom.getAllByRole('tab').filter((t) => t.tabIndex === 0)
    // From the control just before the bar, Tab lands on a tab.
    const reach = async () => {
      ;(focused() as HTMLElement | null)?.blur()
      for (let i = 0; i < 40; i++) {
        await dom.user.tab()
        if (focused()?.getAttribute('role') === 'tab') return true
      }
      return false
    }
    expect(openTab(dom)).toBeUndefined()
    expect(await reach()).toBe(true)
    // Files holds the stop; the repo's own row has no Files tab.
    await dom.user.click(tabNamed(dom, 'Files'))
    await dom.user.click(tabNamed(dom, 'Files'))
    const row: RunSummary = { repoId: 'chess', repo: 'chess-web', where: 'no active plan', state: 'idle' }
    dom.rerender(screenOf({ ...props, selected: row }))
    expect(dom.getAllByRole('tab')).toHaveLength(2)
    expect(openTab(dom)).toBeUndefined()
    await dom.waitFor(() => expect(stops()).toHaveLength(1))
    expect(await reach()).toBe(true)
  })

  it('is a named tab bar whose open tab names its panel', async () => {
    const dom = renderDom(screenOf(page({ storage: storage('waiting') })))
    expect(dom.getByRole('tablist', { name: 'More about this run' })).toBeTruthy()
    expect(dom.getAllByRole('tab').map((t) => t.hasAttribute('aria-expanded'))).toEqual([false, false, false])
    const panel = dom.getByRole('tabpanel', { name: 'Waiting 0' })
    await dom.waitFor(() => expect(tabNamed(dom, 'Waiting').getAttribute('aria-controls')).toBe(panel.id))
  })
})

describe('remembered tab', () => {
  const name = 'fix-scroll'
  const claim: Claim = { portBase: 3100, repoPath: '/c', plan: name }

  it('the stored tab opens after a new mount', async () => {
    const store = storage()
    const props = propsOf([chess([onlyQueue()])], { storage: store })
    const first = renderDom(screenOf(props))
    await first.user.click(tabNamed(first, 'Files'))
    first.unmount()
    const second = renderDom(screenOf(props))
    expect(openTab(second)).toBe('Files')
    // Closed, it stays closed.
    await second.user.click(tabNamed(second, 'Files'))
    second.unmount()
    expect(openTab(renderDom(screenOf(props)))).toBeUndefined()
  })

  it('a storage that refuses still opens the tab', async () => {
    const refuse = () => {
      throw new Error('blocked')
    }
    const dom = renderDom(screenOf(propsOf([chess([onlyQueue()])], { storage: { getItem: refuse, setItem: refuse, removeItem: refuse } })))
    await dom.user.click(tabNamed(dom, 'Log'))
    expect(openTab(dom)).toBe('Log')
  })

  it('the agent view always shows Log, and a press there leaves it', async () => {
    for (const tab of [null, 'waiting', 'log']) {
      const repo = chess([], { claims: [claim] })
      const run = listRuns(boardOf(repo), NOW).find((r) => r.plan === name)!
      const dom = renderDom(screenOf(propsOf([repo], { selected: run, view: 'agent', agent: 'f1', storage: storage(tab) })))
      expect(openTab(dom), `stored: ${tab}`).toBe('Log')
      expect(dom.getByRole('tabpanel', { name: 'Log' })).toBeTruthy()
      await dom.user.click(tabNamed(dom, 'Waiting'))
      expect(window.location.hash).toBe(hashFor(run))
      dom.unmount()
      window.location.hash = ''
    }
  })
})

describe('reads the markup', () => {
  const tab = (value: string, ...children: ReactNode[]) => createElement(TabsTrigger, { key: value, value }, ...children)
  const stock = (value: string | null) =>
    renderToStaticMarkup(createElement(Tabs, { value }, createElement(TabsList, { variant: 'line' }, tab('waiting', 'Waiting', createElement('span', { className: 'n' }, 2)), tab('log', 'Log'), tab('terminal', createElement('i', { className: 's-run' }), 'Terminal'))))

  it('tabsIn: the label, whether it is open, and what is in it', () => {
    expect(tabsIn(stock('log')).map((t) => [t.label, t.open])).toEqual([['Waiting 2', false], ['Log', true], ['Terminal', false]])
    expect(tabsIn(stock('log')).map((t) => t.html.includes('s-run'))).toEqual([false, false, true])
    // With all tabs closed: the stock Tabs takes null.
    expect(tabsIn(stock(null)).map((t) => t.open)).toEqual([false, false, false])
    // Any attribute order, and no other button.
    expect(tabsIn('<button aria-selected="true" role="tab">A</button><button aria-expanded="true" class="table">B</button>')).toEqual([{ label: 'A', open: true, html: 'A' }])
  })

  it('primaryIn: the primary buttons and links, by name', () => {
    const now = renderToStaticMarkup(
      createElement(
        'div',
        {},
        createElement(Button, { variant: 'outline' }, 'Cancel'),
        createElement(Button, { size: 'sm' }, 'Use <1.0> & go'),
        ...(['ghost', 'destructive', 'secondary', 'link'] as const).map((variant) => createElement(Button, { key: variant, variant }, variant)),
        createElement('a', { className: buttonVariants({ size: 'sm' }), href: '#r' }, 'Open report'),
        createElement('a', { className: buttonVariants({ variant: 'outline' }), href: '#r' }, 'Other'),
        createElement(Button, { 'aria-label': 'Add' }, '+'),
      ),
    )
    expect(primaryIn(now)).toEqual(['Use <1.0> & go', 'Open report', 'Add'])
    expect(primaryIn('<p class="bg-primary">no button</p>')).toEqual([])
  })
})

/** The flow's own markup: its columns' captions, and each step card's class and text. */
function flowOf(html: string): { markup: string; captions: string[]; cards: { cls: string; markup: string; text: string }[] } {
  const m = /<section[^>]*aria-label="Run flow"[\s\S]*?<\/section>/.exec(html)
  expect(m, 'the flow').not.toBeNull()
  const markup = m![0]
  const captions = [...markup.matchAll(/<h2 class="flow-cap">([\s\S]*?)<\/h2>/g)].map((x) => text(x[1]!).trim())
  const cards = [...markup.matchAll(/<li class="(flow-step[^"]*)"[^>]*>([\s\S]*?)<\/li>/g)].map((x) => ({
    cls: x[1]!,
    markup: x[2]!,
    text: text(x[2]!).replace(/\s+/g, ' ').trim(),
  }))
  return { markup, captions, cards }
}

describe('run flow', () => {
  it('shows the plan as columns of step cards with arrows between them', () => {
    // /pod:code run, T1 pushed and PR #78 open: wave 3 is handed back to you.
    const { html, run } = render({ repo: chess([onlyQueue(), manual, t1Pushed], { prs: [gh(78, 'open')] }) })
    const flow = flowOf(html)
    expect(flow.captions).toEqual(['Think', 'You', 'Sprint 1 of 1', 'Check', 'Ship'])
    // No arrow icons: an SVG layer draws the path between the cards (filled in from the page's layout).
    expect(flow.markup).not.toMatch(/flow-arrow/)
    expect(flow.markup).toMatch(/<svg class="flow-lines" aria-hidden="true"/)
    // A grid: one row of headings, then row i holds every column's i-th card (3 at most here: the sprint's waves).
    expect(flow.markup).toMatch(/<div class="flow" style="--flow-cols:5;--flow-rows:3">/)
    const labels = ['Research', 'Plan interview', 'Look picked', 'Replied go', 'Wave 1', 'Wave 2', 'Wave 3', 'Final review', 'Fix pass', 'Final PR']
    expect(flow.cards).toHaveLength(labels.length)
    flow.cards.forEach((c, i) => expect(c.text.startsWith(labels[i]!), c.text).toBe(true))
    // Each card: its label, its muted detail line, an SVG mark, and its state word for screen readers.
    expect(flow.cards[6]!.markup).toMatch(/<span class="flow-detail">PR #78 · you merge<\/span>/)
    for (const c of flow.cards) {
      expect(c.markup, c.text).toMatch(/<span class="flow-mark"[^>]*><svg/)
      expect(c.markup, c.text).toMatch(/<span class="sr-only">/)
    }
    expect(text(flow.markup)).not.toMatch(/[✓●○→•]/)
    // The step that needs you has the highlighted border; waiting ones are dim; done ones neither.
    const wave3 = flow.cards[6]!
    expect(wave3.cls).toMatch(/\byou\b/)
    expect(wave3.cls).toMatch(/\bhi\b/)
    expect(wave3.text).toMatch(/needs you/)
    const review = flow.cards[7]!
    expect(review.cls).toMatch(/\bdim\b/)
    expect(review.cls).not.toMatch(/\bhi\b/)
    // Plan interview is done: neither. Research (no report in the fixture) is skipped: dim.
    expect(flow.cards[1]!.cls).not.toMatch(/\b(hi|dim)\b/)
    expect(flow.cards[0]!.cls).toMatch(/\bskipped\b.*\bdim\b/)
    // No Merge in the flow: the Next step card holds the one Merge for this PR.
    expect(flow.markup).not.toMatch(/>Merge<|merge-pr-/)
    expect(count(flow.markup, /<button/)).toBe(1)
    expect(count(html, /id="merge-pr-78"/)).toBe(1)
    // The fold line for phones: the current step, with its mark, closed at start.
    const [fold] = buttonsIn(flow.markup)
    expect(fold!.text).toContain('Wave 3 · PR #78 · you merge')
    expect(fold!.html).toContain('<svg')
    expect(fold!.attrs['aria-expanded']).toBe('false')
    // The wave board link sits in the header's progress row (see its own tests); not in the flow.
    expect(flow.markup).not.toMatch(/Open the wave board/)
    expect(partsOf(html).meta).toContain(`href="${hashFor(run, 'board')}"`)
  })

  it('several sprints stack in one Sprint column: five columns whatever the sprint count', () => {
    const flow = flowOf(render({ repo: chess([onlyQueue(), threeSprints]) }).html)
    expect(flow.captions).toEqual(['Think', 'You', 'Sprint 2 of 3', 'Check', 'Ship'])
    // The Sprint column is the tallest: warmup, three waves, rematch.
    expect(flow.markup).toMatch(/<div class="flow" style="--flow-cols:5;--flow-rows:5">/)
    const labels = ['Research', 'Plan interview', 'Look picked', 'warmup', 'Wave 1', 'Wave 2', 'Wave 3', 'rematch', 'Final review', 'Fix pass', 'Final PR']
    expect(flow.cards).toHaveLength(labels.length)
    flow.cards.forEach((c, i) => expect(c.text.startsWith(labels[i]!), c.text).toBe(true))
    // The finished sprint folds to one done card; the future one is one dim waiting card.
    expect(flow.cards[3]!.cls).toMatch(/\bdone\b/)
    expect(flow.cards[3]!.text).toMatch(/2 waves/)
    expect(flow.cards[7]!.cls).toMatch(/\bwait\b.*\bdim\b/)
  })

  it('an autopilot run has no Go card; its wave runs (highlighted) only while its own engineer works', () => {
    const flow = flowOf(render({ repo: chess([onlyQueue()]) }).html)
    expect(flow.captions).toEqual(['Think', 'You', 'Sprint 1 of 1', 'Check', 'Ship'])
    expect(flow.cards.some((c) => c.text.startsWith('Replied go'))).toBe(false)
    // Nothing runs and nothing asks: the wave in progress waits, dim.
    const idle = flow.cards.find((c) => c.text.startsWith('Wave 3'))!
    expect(idle.cls).toMatch(/\bwait\b.*\bdim\b/)
    expect(idle.text).toMatch(/waiting/)
    // Autopilot merging T1's pushed PR #78: the run is running, so is the wave (highlighted), with no engineer.
    const pod = { id: 'e', session: 's', type: 'pod:engineer', tokens: 0, ended: true, plan: 'sparring-ladder', lastAt: NOW - 10 * 60_000 }
    const merging = flowOf(render({ repo: chess([onlyQueue(), t1Pushed], { agents: [pod] }) }).html).cards.find((c) => c.text.startsWith('Wave 3'))!
    expect(merging.cls).toMatch(/\blive\b/)
    expect(merging.cls).toMatch(/\bhi\b/)
    expect(merging.text).toMatch(/running/)
    // T1's engineer at work: running, highlighted.
    const engineer = { id: 'e1', session: 's', type: 'pod:engineer', tokens: 0, ended: false, sprint: 'ladder', slice: 'T1', startedAt: NOW - 10 * 60_000, lastAt: NOW - 60_000 }
    const busy = flowOf(render({ repo: chess([onlyQueue()], { agents: [engineer] }) }).html).cards.find((c) => c.text.startsWith('Wave 3'))!
    expect(busy.cls).toMatch(/\blive\b/)
    expect(busy.cls).toMatch(/\bhi\b/)
    expect(busy.text).toMatch(/running/)
  })

  it('a fix run shows Build, Review and Ship, with no wave board link', () => {
    const name = 'fix-scroll'
    const claim: Claim = { portBase: 3100, repoPath: '/c', plan: name }
    const { html } = render({ repo: chess([], { claims: [claim] }), plan: name })
    const flow = flowOf(html)
    expect(flow.captions).toEqual(['Build', 'Review', 'Ship'])
    expect(flow.markup).not.toMatch(/flow-arrow/)
    expect(flow.markup).toMatch(/<div class="flow" style="--flow-cols:3;--flow-rows:2">/)
    expect(flow.markup).not.toMatch(/Open the wave board/)
    expect(headerOf(html)).not.toMatch(/Open the wave board/)
    // A fix run folds too: its first waiting step.
    expect(buttonsIn(flow.markup)[0]!.text).toContain('Engineer · not started')
    expect(html.indexOf('aria-label="Run flow"')).toBeLessThan(html.indexOf('next-step'))
  })

  it('stays off the wave board view', () => {
    const { html } = render({ repo: chess(), view: 'board' })
    expect(html).not.toMatch(/aria-label="Run flow"/)
    // The board view has Back to the run, not a link to itself.
    expect(headerOf(html)).not.toMatch(/Open the wave board/)
  })

  it('an autopilot gate halt reads as a plain sentence with its PR as a link', () => {
    const url = 'https://github.com/iamphduc/pod-trial/pull/9'
    const halt = entry('BLOCKED', 'orchestrator → human', `plan: ${PLAN}`, `gate 3 auto-merge-fail: wave PR ${url} has no passing CI`)
    const { html } = render({ repo: chess([onlyQueue(halt)]) })
    const card = cardOf(html)
    expect(card).toMatch(new RegExp(`<h2[^>]*class="next-title"[^>]*>Autopilot stopped: wave <a href="${url.replace(/[/.]/g, (c) => `\\${c}`)}">PR #9</a> couldn&#x27;t merge</h2>`))
    expect(text(card)).not.toMatch(/auto-merge-fail/)
  })
})

/** The sidebar's own markup. */
function sideOf(html: string): string {
  const m = /<aside class="side"[\s\S]*?<\/aside>/.exec(html)
  expect(m, 'the sidebar').not.toBeNull()
  return m![0]
}
const headerOf = (html: string) => /<header class="run-header"[\s\S]*?<\/header>/.exec(html)?.[0] ?? ''

describe('sidebar', () => {
  /** Add repo in a piece of markup: its place, or -1. */
  const addAt = (html: string) => html.search(/>Add repo<\/button>/)

  it('runs top to bottom: title, runs head, runs list, Add repo', () => {
    const { html } = render({ repo: chess([onlyQueue()]) })
    const side = sideOf(html)
    const at = (needle: string) => side.indexOf(needle)
    expect(at('OpenAFlow')).toBeGreaterThan(-1)
    // Just "Runs": the cards already show each run's state, so no `· N active` count.
    expect(side).toMatch(/<span class="eyebrow runs-head">Runs<\/span>/)
    expect(text(side)).not.toMatch(/active/)
    expect(at('runs-head')).toBeGreaterThan(at('OpenAFlow'))
    expect(at('class="run-list"')).toBeGreaterThan(at('runs-head'))
    expect(addAt(side)).toBeGreaterThan(at('class="run-list"'))
    // The button opens a dialog, and nothing is open at start.
    const add = buttonsIn(side).find((b) => b.name === 'Add repo')!
    expect(add.attrs['aria-haspopup']).toBe('dialog')
    expect(add.html).toMatch(/lucide-plus/)
    expect(html).not.toMatch(/role="dialog"/)
  })

  it('names each card as its run header does, with the repo as a muted line; no sprint or wave', () => {
    const side = sideOf(render({ repo: chess([onlyQueue()]) }).html)
    expect(side).toMatch(/<span class="run-body"><b>Sparring ladder to Liem<\/b><span class="status [^"]*">[^<]*<\/span><span class="run-line"><span class="run-repo muted">chess-web<\/span><\/span><\/span>/)
    expect(side).toMatch(/class="status /)
    expect(text(side)).not.toMatch(/sparring-ladder|wave/i)
  })

  it('names a fix card by its PR title, with one fix tag', () => {
    const name = 'fix-sprint-column'
    const claim: Claim = { portBase: 3100, repoPath: '/c', plan: name }
    const pr = gh(58, 'open', { branch: name, title: 'fix(server): gh pr list times out' })
    const { html } = render({ repo: chess([onlyQueue()], { claims: [claim], prs: [pr] }), plan: name })
    const side = sideOf(html)
    const card = /<a class="run" href="#\/chess\/fix-sprint-column"[\s\S]*?<\/a>/.exec(side)?.[0] ?? ''
    expect(card).toMatch(/<b>gh pr list times out<\/b>/)
    expect(card).toMatch(/<span class="run-repo muted">chess-web<\/span><span class="chip tag">fix<\/span>/)
    // `fix` once: the tag, never also in the name.
    expect(count(text(card), /\bfix\b/)).toBe(1)
    // The same name as the run header.
    expect(headerOf(html)).toMatch(/<h1 class="run-name" tabindex="-1">gh pr list times out<\/h1>/)
  })

  it('names a /pod:task card by its PR title, with one task tag and no fix tag', () => {
    const name = 'task-sprint-column'
    const claim: Claim = { portBase: 3100, repoPath: '/c', plan: name }
    const pr = gh(58, 'open', { branch: name, title: 'fix(server): gh pr list times out' })
    const { html } = render({ repo: chess([onlyQueue()], { claims: [claim], prs: [pr] }), plan: name })
    const side = sideOf(html)
    const card = /<a class="run" href="#\/chess\/task-sprint-column"[\s\S]*?<\/a>/.exec(side)?.[0] ?? ''
    expect(card).toMatch(/aria-label="gh pr list times out [^"]* chess-web task"/)
    expect(card).toMatch(/<span class="run-repo muted">chess-web<\/span><span class="chip tag">task<\/span>/)
    expect(card).not.toMatch(/chip tag">fix/)
    expect(headerOf(html)).toMatch(/<h1 class="run-name" tabindex="-1">gh pr list times out<\/h1>/)
    // No wave board link on a one-off run, and the /board view falls back to the run.
    expect(headerOf(html)).not.toMatch(/wave board/i)
  })

  it('shows lost · retrying beside the title only while lost', () => {
    const repo = chess([onlyQueue()])
    const lost = sideOf(render({ repo, stream: 'lost' }).html)
    expect(lost).toMatch(/class="side-head"[\s\S]*OpenAFlow[\s\S]*lost · retrying/)
    expect(sideOf(render({ repo, stream: 'live' }).html)).not.toMatch(/retrying/)
  })

  it('puts the status and the menu at the right end of the title row', () => {
    const { html } = render({ repo: chess([onlyQueue()]) })
    expect(sideOf(html)).not.toMatch(/aria-label="Menu"/)
    expect(count(html, /aria-label="Menu"/)).toBe(1)
    const props = propsOf([chess([onlyQueue()])], {})
    const runs = props.runs.map((r) => (r === props.selected ? { ...r, state: 'blocked' as const } : r))
    const board = { ...props.board!, autoContinue: [{ repoId: 'chess', run: PLAN }] }
    const dom = renderDom(screenOf({ ...props, board, runs, selected: runs.find((r) => r.plan === PLAN) }))
    const title = dom.getByRole('heading', { level: 1, name: 'Sparring ladder to Liem' })
    const header = title.closest('header')!
    const meta = within(header).getByText(/^chess-web · Plan/)
    const status = within(header).getByText('blocked')
    const menu = within(header).getByRole('button', { name: 'Menu' })
    // Title, meta, then the status, then ⋯; Auto-continue comes after them all, in the progress row.
    const order = [title, meta, status, menu, within(header).getByRole('switch', { name: 'Auto-continue' })]
    for (let i = 1; i < order.length; i++) expect(before(order[i - 1]!, order[i]!), String(i)).toBe(true)
    expect(within(header).getByRole('group', { name: 'Run progress' }).contains(menu)).toBe(false)
    expect(within(header).getByRole('group', { name: 'Run progress' }).contains(status)).toBe(false)
  })

  it.each([
    ['blocked', 'blocked'],
    ['needs-you', 'needs you'],
    ['running', 'running'],
    ['idle', 'idle'],
    ['error', 'error'],
    ['unsupported', 'update pod'],
  ] as const)('header status matches the card (%s)', (state, word) => {
    const at = (s: RunSummary['state'], over: Partial<RunSummary> = {}) => {
      const props = propsOf([chess([onlyQueue()])])
      const runs = props.runs.map((r) => (r === props.selected ? { ...r, state: s, ...over } : r))
      return { ...props, runs, selected: runs.find((r) => r.plan === PLAN) }
    }
    const shown = (dom: Dom, w: string) => {
      const header = dom.getByRole('heading', { level: 1 }).closest('header')!
      const card = dom.getByRole('link', { current: true })
      expect(within(header).getAllByText(w)).toHaveLength(1)
      expect(within(card).getAllByText(w)).toHaveLength(1)
      expect(card.getAttribute('aria-label')).toBe(`Sparring ladder to Liem ${w} chess-web`)
    }
    const dom = renderDom(screenOf(at(state)))
    shown(dom, word)
    // The run's state changes: both change with it.
    const next = state === 'running' ? 'idle' : 'running'
    dom.rerender(screenOf(at(next)))
    shown(dom, next)
    expect(within(dom.getByRole('heading', { level: 1 }).closest('header')!).queryByText(word)).toBeNull()
  })

  it('an unsupported run shows the fix its card names, in the header too', () => {
    const props = propsOf([chess([onlyQueue()])])
    const runs = props.runs.map((r) => (r === props.selected ? { ...r, state: 'unsupported' as const, unsupported: 'newer-state' as const } : r))
    const dom = renderDom(screenOf({ ...props, runs, selected: runs.find((r) => r.plan === PLAN) }))
    expect(within(dom.getByRole('heading', { level: 1 }).closest('header')!).getAllByText('update app')).toHaveLength(1)
    expect(within(dom.getByRole('link', { current: true })).getAllByText('update app')).toHaveLength(1)
  })

  it('heads the run with a plain title and one muted meta line, no crumb', () => {
    const header = headerOf(render({ repo: chess([onlyQueue()]) }).html)
    expect(header).toMatch(/<h1 class="run-name" tabindex="-1">Sparring ladder to Liem<\/h1><p class="run-sub muted">chess-web · Plan · started 2 days ago<\/p>/)
    // No slash crumb and no eyebrow above the title.
    expect(header).not.toMatch(/run-crumb|eyebrow/)
    expect(text(header)).not.toMatch(/\//)
    // Auto-continue and the wave board link sit in the progress row.
    expect(header.indexOf('Auto-continue')).toBeGreaterThan(header.indexOf('class="run-meta"'))
    expect(header.indexOf('Open the wave board')).toBeGreaterThan(header.indexOf('class="run-meta"'))
  })

  it('heads a fix run with its readable slug while it has no PR', () => {
    const name = 'fix-sprint-column'
    const claim: Claim = { portBase: 3100, repoPath: '/c', plan: name }
    const header = headerOf(render({ repo: chess([], { claims: [claim] }), plan: name }).html)
    expect(header).toMatch(/<h1 class="run-name" tabindex="-1">Sprint column<\/h1><p class="run-sub muted">chess-web · Fix<\/p>/)
    expect(header).not.toMatch(/fix · /)
  })

  it('keeps the menu on the wave board header', () => {
    expect(headerOf(render({ repo: chess(), view: 'board' }).html)).toMatch(/aria-label="Menu"/)
  })

  it('keeps the menu reachable with no repos', () => {
    // No run, so no header: the theme must still be reachable.
    const board: Board = { generatedAt: NOW, gh: 'ok', repos: [], actions: [] }
    const html = renderToStaticMarkup(
      createElement(RunsScreen, { board, stream: 'live', runs: [], selected: undefined, view: 'pipeline', slice: undefined, now: NOW, storage: storage() }),
    )
    expect(html).toMatch(/<main[\s\S]*aria-label="Menu"/)
    expect(text(html)).toMatch(/No repos yet/)
    expect(text(html)).toMatch(/Add repo/)
    expect(text(html)).not.toMatch(/in the bar/)
    expect(addAt(sideOf(html))).toBeGreaterThan(-1)
    // The app ships claude-pod, so no screen names pod's install steps.
    expect(text(html)).not.toContain('/plugin marketplace add')
    expect(text(html)).not.toContain('/plugin install pod@pod')
  })

  it("reads the started time against the Board's transcript window", () => {
    const D = 24 * 3_600_000
    const repo = chess([onlyQueue()], { agents: [{ id: 'a', session: 's', type: 'pod:engineer', tokens: 0, ended: true, startedAt: NOW - 10 * D, plan: PLAN }] })
    const headerWith = (transcriptDays: number | undefined) => {
      const board: Board = { ...boardOf(repo), ...(transcriptDays === undefined ? {} : { transcriptDays }) }
      const runs = listRuns(board, NOW)
      const html = renderToStaticMarkup(
        createElement(RunsScreen, { board, stream: 'live', runs, selected: runs.find((r) => r.plan === PLAN), view: 'pipeline', slice: undefined, now: NOW, storage: storage() }),
      )
      return text(headerOf(html))
    }
    // No window on the Board: 30 days, so the agent 10 days back counts.
    expect(headerWith(undefined)).toMatch(/started 10 days ago/)
    // A 10-day window: that start is at the edge, so it reads as a date.
    const day = new Date(NOW - 10 * D)
    expect(headerWith(10)).toContain(`started ${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][day.getMonth()]} ${day.getDate()}`)
  })
})

describe('sidebar buttons', () => {
  it('Add repo opens its dialog, and Escape gives focus back to it', async () => {
    const dom = renderDom(screenOf(propsOf([chess([onlyQueue()])])))
    const add = dom.getByRole('button', { name: 'Add repo' })
    await dom.user.click(add)
    await dom.findByRole('dialog')
    await dom.user.keyboard('{Escape}')
    await dom.waitFor(() => expect(dom.queryByRole('dialog')).toBeNull())
    await dom.waitFor(() => expect(focused()).toBe(add))
  })

  it('Settings goes to the settings page once; Back gives focus back to it', async () => {
    // The settings page reads its values from the server, which takes its time here.
    server()
    const navigate = vi.fn()
    const props = propsOf([chess([onlyQueue()])], { navigate })
    const dom = renderDom(screenOf(props))
    const settings = () => dom.getByRole('button', { name: 'Settings' })
    await dom.user.click(settings())
    expect(navigate.mock.calls).toEqual([['#settings']])
    // On the page already: a press goes nowhere.
    dom.rerender(screenOf({ ...props, selected: undefined, settings: { back: '#/chess/sparring-ladder' } }))
    expect(settings().getAttribute('aria-current')).toBe('page')
    await dom.user.click(settings())
    expect(navigate).toHaveBeenCalledTimes(1)
    await dom.user.click(dom.getByRole('button', { name: 'Back' }))
    expect(navigate.mock.calls.at(-1)).toEqual(['#/chess/sparring-ladder'])
    await dom.waitFor(() => expect(focused()).toBe(settings()))
  })
})

describe('sidebar resize handle', () => {
  /** A store keyed like localStorage. */
  const keyed = (init: Record<string, string> = {}): TabStorage => {
    const m = new Map(Object.entries(init))
    return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, v), removeItem: (k) => void m.delete(k) }
  }
  const renderWith = (store: TabStorage) => {
    const repo = chess([onlyQueue()])
    const board = boardOf(repo)
    const runs = listRuns(board, NOW)
    return renderToStaticMarkup(
      createElement(RunsScreen, { board, stream: 'live', runs, selected: runs.find((r) => r.plan === PLAN), view: 'pipeline', slice: undefined, now: NOW, storage: store }),
    )
  }
  const handleOf = (html: string) => /<div[^>]*class="side-handle"[^>]*><\/div>/.exec(html)?.[0] ?? ''

  it('is a focusable vertical separator with its value, min, and max', () => {
    const handle = handleOf(renderWith(keyed()))
    expect(handle).toMatch(/role="separator"/)
    expect(handle).toMatch(/aria-orientation="vertical"/)
    expect(handle).toMatch(/aria-valuenow="260"/)
    expect(handle).toMatch(/aria-valuemin="200"/)
    expect(handle).toMatch(/aria-valuemax="400"/)
    expect(handle).toMatch(/tabindex="0"/)
    expect(handle).toMatch(/aria-label="Resize the sidebar"/)
    expect(handle).toMatch(/aria-controls="side"/)
  })

  it('sizes the sidebar column from the stored width, clamped', () => {
    const at = (stored: Record<string, string>) => {
      const html = renderWith(keyed(stored))
      return { value: /aria-valuenow="(\d+)"/.exec(handleOf(html))?.[1], style: /<div class="screen-body" style="([^"]*)"/.exec(html)?.[1] }
    }
    expect(at({})).toEqual({ value: '260', style: '--side-width:260px' })
    expect(at({ 'openaflow-sidebar-width': '320' })).toEqual({ value: '320', style: '--side-width:320px' })
    expect(at({ 'openaflow-sidebar-width': '9000' })).toEqual({ value: '400', style: '--side-width:400px' })
    expect(at({ 'openaflow-sidebar-width': 'wide' })).toEqual({ value: '260', style: '--side-width:260px' })
  })

  it('sits between the sidebar and the main column', () => {
    const html = renderWith(keyed())
    expect(html).toMatch(/<aside class="side" id="side">/)
    expect(html.indexOf('class="side-handle"')).toBeGreaterThan(html.indexOf('</aside>'))
    expect(html.indexOf('class="side-handle"')).toBeLessThan(html.indexOf('<main'))
  })
})

describe('sibling keys', () => {
  // React keeps a stale child when two siblings share a key: switching runs left the last run's flow on screen.
  it('the flow and the Next step card never share a key', () => {
    const src = readFileSync(join(import.meta.dirname, 'RunsScreen.tsx'), 'utf8')
    const keyOf = (tag: string) => new RegExp(`<${tag} key={([^}]+}?)}`).exec(src)?.[1]
    expect(keyOf('Flow')).toBeDefined()
    expect(keyOf('NextStepCard')).toBeDefined()
    expect(keyOf('Flow')).not.toBe(keyOf('NextStepCard'))
  })
})

describe('urgent banner', () => {
  // X (selected) waits on a decision; another repo's run waits on a halt or on less.
  const decision = entry('PENDING', 'engineer → human', `plan: ${PLAN}`, 'decision: pick the port.')
  const someday = entry('PENDING', 'engineer → human', `plan: ${PLAN}`, 'someday: trim the cache.')
  const x = () => chess([onlyQueue(decision), manual])
  /** A second repo from the same fixture, with its own id, name and queue. */
  function other(...lines: string[]): BoardRepo {
    return { ...chess([onlyQueue(...lines), manual]), id: 'other', name: 'other-web', path: '/o' }
  }
  const mainOf = (html: string) => /<main class="main[^"]*">([\s\S]*)<\/main>/.exec(html)?.[1] ?? ''
  const slotOf = (html: string) => /<div class="urgent-slot" role="status">([\s\S]*?)<\/div><\/div>|<div class="urgent-slot" role="status"><\/div>/.exec(html)

  it('urgent banner shows another run\'s halt above the header', () => {
    const { html } = render({ repo: x(), others: [other(HALT)], stream: 'lost' })
    const main = mainOf(html)
    // The live region is the first child of main; the banner sits in it, before the error notices and the header.
    expect(main).toMatch(/^<div class="urgent-slot" role="status"><div class="urgent">/)
    expect(main.indexOf('class="urgent"')).toBeLessThan(main.indexOf('class="banners"'))
    expect(main.indexOf('class="banners"')).toBeLessThan(main.indexOf('class="run-header"'))
    const slot = slotOf(main)?.[0] ?? ''
    expect(text(slot).replace(/\s+/g, ' ').trim()).toBe('Blocked Autopilot stopped: a slice is blocked · other-web · Sparring ladder to Liem Open run')
    expect(slot).toMatch(/href="#\/other\/sparring-ladder"/)
    expect(slot).toMatch(/aria-label="Open run Sparring ladder to Liem"/)
    // X's own card is still the decision, with the page's one primary button.
    expect(text(cardOf(html))).toMatch(/pick the port/)
    expect(primaryIn(html)).toHaveLength(1)
  })

  it('no banner when nothing outranks', () => {
    const { html } = render({ repo: x(), others: [other(someday)], stream: 'lost' })
    const main = mainOf(html)
    // The region stays, empty, so a later item is announced; then today's order.
    expect(main).toMatch(/^<div class="urgent-slot" role="status"><\/div><div class="banners">/)
    expect(main).not.toMatch(/class="urgent"/)
    expect(main.indexOf('class="banners"')).toBeLessThan(main.indexOf('class="run-header"'))
    // With no error notice, the header follows the empty region.
    expect(mainOf(render({ repo: x(), others: [other(someday)] }).html)).toMatch(/^<div class="urgent-slot" role="status"><\/div><header class="run-header"/)
  })

  it('banner only on screen 1 views', () => {
    const board = render({ repo: x(), others: [other(HALT)], view: 'board' }).html
    expect(board).toMatch(/class="wave-board"/)
    expect(board).not.toMatch(/urgent/)
    // A fix run's Log on screen 1 (the agent view) has it.
    const name = 'fix-scroll'
    const claim: Claim = { portBase: 3100, repoPath: '/c', plan: name }
    const agent = render({ repo: chess([onlyQueue(), manual], { claims: [claim] }), others: [other(HALT)], plan: name, view: 'agent', agent: 'f1' }).html
    expect(mainOf(agent)).toMatch(/^<div class="urgent-slot" role="status"><div class="urgent">/)
    expect(text(slotOf(agent)?.[0] ?? '')).toMatch(/other-web/)
  })
})

describe('one remove modal', () => {
  const repo = chess([onlyQueue()])
  const runs = listRuns(boardOf(repo), NOW)
  const run = runs.find((r) => r.plan === PLAN)!

  it('the header and sidebar ⋯ open the same modal, which differs only in where focus goes back', () => {
    const open = (returnTo: string) => confirmView({ kind: 'confirm', seq: 1, target: removeTarget(repo, { repos: [repo], runs, returnTo })! })!
    const header = open(MENU_TRIGGER_ID)
    const side = open(moreButtonId(run))
    expect(header.returnFocusTo).toBe(MENU_TRIGGER_ID)
    expect(side.returnFocusTo).toBe(moreButtonId(run))
    expect({ ...side, returnFocusTo: '' }).toEqual({ ...header, returnFocusTo: '' })
    expect(header.details).toEqual([{ label: 'Folder', value: '/c' }])
  })

  it('leaves no in-place remove panel: one ConfirmModal on the screen, no panel slot under a card', () => {
    const src = readFileSync(join(import.meta.dirname, 'RunsScreen.tsx'), 'utf8')
    expect(count(src, /<ConfirmModal\b/)).toBe(1)
    expect(src).not.toMatch(/RemoveConfirm|panelFor|panelAt/)
    expect(existsSync(join(import.meta.dirname, 'RemoveConfirm.tsx'))).toBe(false)
    const list = renderToStaticMarkup(createElement(RunsList, { runs, selected: run, repos: [repo], removable: () => true, onRemove: () => {}, panelFor: () => 'PANEL' } as never))
    expect(list).not.toContain('PANEL')
    // Nothing is open at start.
    expect(render({ repo }).html).not.toMatch(/<dialog|remove-confirm/)
  })
})

/** The header's top row (title, Auto-continue, ⋯) and its progress row (strip, wave, wave board link). */
function partsOf(html: string): { top: string; meta: string } {
  const header = headerOf(html)
  const at = header.indexOf('<div class="run-meta"')
  return { top: at < 0 ? header : header.slice(0, at), meta: at < 0 ? '' : header.slice(at) }
}
/** The server, at the page's edge: it records each action, and the test answers it. */
function server() {
  const meta = document.createElement('meta')
  meta.setAttribute('name', 'openaflow-token')
  meta.setAttribute('content', 'k')
  document.head.append(meta)
  const sent: { path: string; body: unknown; answer: (status: number, body: object) => void }[] = []
  vi.stubGlobal('fetch', (url: string, init: RequestInit) =>
    new Promise<Response>((resolve) => {
      sent.push({ path: url, body: JSON.parse(String(init.body)), answer: (status, body) => resolve(new Response(JSON.stringify(body), { status })) })
    }),
  )
  return sent
}
afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  document.querySelector('meta[name="openaflow-token"]')?.remove()
})

describe('auto-continue switch', () => {
  const FIX: Claim = { portBase: 3100, repoPath: '/c', plan: 'fix-scroll' }
  const autoOf = (dom: Dom) => dom.getByRole('switch', { name: 'Auto-continue' })
  const checked = (dom: Dom) => autoOf(dom).getAttribute('aria-checked')
  /** The header's progress row: the strip, the wave, Auto-continue, and the wave board link. */
  const progressOf = (dom: Dom) => dom.queryByRole('group', { name: 'Run progress' })
  /** The screen on a plan run, with Auto-continue on or off in the Board. */
  const page = (on: boolean, over: Partial<ScreenProps> = {}) => {
    const props = propsOf([chess([onlyQueue()])], over)
    return { ...props, board: { ...props.board!, autoContinue: on ? [{ repoId: 'chess', run: PLAN }] : [] } }
  }

  it('the switch sits in the progress row before the wave board link', () => {
    const dom = renderDom(screenOf(page(true)))
    const row = progressOf(dom)!
    expect(row).not.toBeNull()
    const sw = within(row).getByRole('switch', { name: 'Auto-continue' })
    const link = within(row).getByRole('link', { name: 'Open the wave board' })
    expect(before(within(row).getByRole('img', { name: /steps done/ }), sw)).toBe(true)
    expect(before(sw, link)).toBe(true)
    expect(checked(dom)).toBe('true')
    dom.rerender(screenOf(page(false)))
    expect(checked(dom)).toBe('false')
    expect(dom.getAllByRole('switch')).toHaveLength(1)
    // The old pressed button is gone.
    expect(dom.queryByRole('button', { name: 'Auto-continue' })).toBeNull()
  })

  it('shows on a fix run and on the wave board, and not on a repo row', () => {
    const repo = chess([], { claims: [FIX] })
    const fix = listRuns(boardOf(repo), NOW).find((r) => r.plan === 'fix-scroll')!
    const row: RunSummary = { repoId: 'chess', repo: 'chess-web', where: 'no active plan', state: 'idle' }
    // A fix run: no strip and no wave, so the row holds the switch alone.
    const dom = renderDom(screenOf(propsOf([repo], { selected: fix })))
    expect(within(progressOf(dom)!).getByRole('switch', { name: 'Auto-continue' })).toBe(autoOf(dom))
    expect(within(progressOf(dom)!).queryByRole('img')).toBeNull()
    expect(checked(dom)).toBe('false')
    // The wave board view: the switch, and no wave board link.
    dom.rerender(screenOf(page(true, { view: 'board' })))
    expect(within(progressOf(dom)!).getByRole('switch', { name: 'Auto-continue' })).toBe(autoOf(dom))
    expect(within(progressOf(dom)!).queryByRole('link', { name: 'Open the wave board' })).toBeNull()
    expect(checked(dom)).toBe('true')
    // A repo row: no switch, and no empty progress row.
    dom.rerender(screenOf(page(true, { selected: row })))
    expect(dom.queryByRole('switch')).toBeNull()
    expect(progressOf(dom)).toBeNull()
  })

  it.each(['click', '{Enter}', ' ', 'label'])('the switch by click, keys, and label: one toggle, and none while it saves (%s)', async (how) => {
    const sent = server()
    const dom = renderDom(screenOf(page(false)))
    const press = () =>
      how === 'click' ? dom.user.click(autoOf(dom)) : how === 'label' ? dom.user.click(dom.getByText('Auto-continue')) : dom.user.keyboard(how)
    autoOf(dom).focus()
    await press()
    expect(sent.map((s) => [s.path, s.body])).toEqual([['/api/actions/auto-continue', { repoId: 'chess', run: PLAN, on: true }]])
    // It shows the value asked for. A disabled switch would drop the focus to the page.
    expect(checked(dom)).toBe('true')
    expect(autoOf(dom).getAttribute('aria-disabled')).toBe('true')
    expect(autoOf(dom).hasAttribute('disabled')).toBe(false)
    if (how === 'label') autoOf(dom).focus()
    await press()
    expect(sent).toHaveLength(1)
    expect(checked(dom)).toBe('true')
    expect(focused()).toBe(autoOf(dom))
    // Saved: it stays on, and the next press turns it off.
    sent[0]!.answer(200, { on: true })
    await dom.waitFor(() => expect(autoOf(dom).hasAttribute('aria-disabled')).toBe(false))
    expect(checked(dom)).toBe('true')
    expect(focused()).toBe(autoOf(dom))
    await press()
    expect(sent.map((s) => s.body)).toEqual([{ repoId: 'chess', run: PLAN, on: true }, { repoId: 'chess', run: PLAN, on: false }])
  })

  it('a failed save shows one message, goes back to the value before, and a new press clears it', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const sent = server()
    const dom = renderDom(screenOf(page(false)))
    await dom.user.click(autoOf(dom))
    expect(dom.queryAllByRole('alert')).toEqual([])
    sent[0]!.answer(409, { error: 'not a run' })
    const alert = await dom.findByRole('alert')
    expect(dom.getAllByRole('alert')).toEqual([alert])
    expect(alert.textContent).toBe('This run is already gone')
    expect(dom.getAllByText('This run is already gone')).toHaveLength(1)
    expect(autoOf(dom).getAttribute('aria-describedby')).toBe(alert.id)
    expect(checked(dom)).toBe('false')
    expect(focused()).toBe(autoOf(dom))
    await dom.user.click(autoOf(dom))
    expect(sent).toHaveLength(2)
    expect(dom.queryAllByRole('alert')).toEqual([])
  })

  // Found in the browser: with one key, switching runs left the last run's Auto-continue beside the new one, and a
  // press on it posted the toggle for the run you had left.
  it('Auto-continue and the ⋯ menu never share a key: after a switch to another run, neither keeps the last state', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const other: BoardRepo = { ...chess([onlyQueue(), manual]), id: 'other', name: 'other-web', path: '/o' }
    const props = propsOf([chess([onlyQueue()]), other])
    const there = props.runs.find((r) => r.repoId === 'other' && r.plan === PLAN)!
    const sent = server()
    const dom = renderDom(screenOf(props))
    await dom.user.click(autoOf(dom))
    sent[0]!.answer(409, { error: 'not a run' })
    await dom.findByRole('alert')
    await dom.user.click(dom.getByRole('button', { name: 'Menu' }))
    await dom.findByRole('menu')
    dom.rerender(screenOf({ ...props, selected: there }))
    await dom.waitFor(() => expect(dom.queryByRole('menu')).toBeNull())
    expect(dom.queryAllByRole('alert')).toEqual([])
    expect(autoOf(dom).hasAttribute('aria-describedby')).toBe(false)
    expect(dom.getByRole('button', { name: 'Menu' }).getAttribute('aria-expanded')).toBe('false')
    // A press here posts for this run, not the one left.
    await dom.user.click(autoOf(dom))
    expect(sent.map((s) => s.body)).toEqual([{ repoId: 'chess', run: PLAN, on: true }, { repoId: 'other', run: PLAN, on: true }])
  })
  it('a save still in flight when the run changes stays with its own run', async () => {
    const other: BoardRepo = { ...chess([onlyQueue(), manual]), id: 'other', name: 'other-web', path: '/o' }
    const props = propsOf([chess([onlyQueue()]), other])
    const there = props.runs.find((r) => r.repoId === 'other' && r.plan === PLAN)!
    const sent = server()
    const dom = renderDom(screenOf(props))
    await dom.user.click(autoOf(dom))
    expect(autoOf(dom).getAttribute('aria-disabled')).toBe('true')
    dom.rerender(screenOf({ ...props, selected: there }))
    // The new run's switch is its own: not saving, and off as its Board says.
    expect(autoOf(dom).hasAttribute('aria-disabled')).toBe(false)
    expect(checked(dom)).toBe('false')
    // The last run's answer comes late: nothing changes here.
    sent[0]!.answer(200, { on: true })
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(checked(dom)).toBe('false')
    expect(dom.queryAllByRole('alert')).toEqual([])
    await dom.user.click(autoOf(dom))
    expect(sent.map((s) => s.body)).toEqual([{ repoId: 'chess', run: PLAN, on: true }, { repoId: 'other', run: PLAN, on: true }])
  })
})

describe('focus after a confirm', () => {
  // Two repos: the open run's, and one whose card holds the ⋯ that opens the confirm.
  const other = (): BoardRepo => ({ ...chess([onlyQueue(), manual]), id: 'other', name: 'other-web', path: '/o' })
  const MORE = 'More for Sparring ladder to Liem (other-web)'
  const headerMore = (dom: Dom) => dom.getByRole('button', { name: 'Menu' })
  async function confirmFrom(dom: Dom, opener: HTMLElement, item: string, dialog: RegExp) {
    opener.focus()
    await dom.user.keyboard('{Enter}')
    await dom.findByRole('menu')
    dom.getByRole('menuitem', { name: item }).focus()
    await dom.user.keyboard('{Enter}')
    await dom.findByRole('dialog', { name: dialog })
    // The closing menu leaves the focus to the dialog.
    await dom.waitFor(() => expect(dom.queryByRole('menu')).toBeNull())
    await dom.waitFor(() => expect(focused()?.textContent).toBe('Cancel'))
  }
  const gone = (dom: Dom) => dom.waitFor(() => expect(dom.queryByRole('dialog')).toBeNull())
  /** Past each return of focus, which runs one tick after the dialog leaves. */
  const settled = () => new Promise((resolve) => setTimeout(resolve, 50))

  it.each(['{Enter}', '{Escape}'])('a cancelled removal gives focus back to the card ⋯ that opened it (%s)', async (key) => {
    const dom = renderDom(screenOf(propsOf([chess([onlyQueue()]), other()])))
    await confirmFrom(dom, dom.getByRole('button', { name: MORE }), 'Remove repo', /Remove other-web/)
    await dom.user.keyboard(key)
    await gone(dom)
    await settled()
    expect(focused()).toBe(dom.getByRole('button', { name: MORE }))
  })

  it("goes to the header's ⋯ when that card is gone", async () => {
    const dom = renderDom(screenOf(propsOf([chess([onlyQueue()]), other()])))
    await confirmFrom(dom, dom.getByRole('button', { name: MORE }), 'Remove repo', /Remove other-web/)
    dom.rerender(screenOf(propsOf([chess([onlyQueue()])])))
    expect(dom.queryByRole('button', { name: MORE, hidden: true })).toBeNull()
    await dom.user.keyboard('{Enter}')
    await gone(dom)
    await settled()
    expect(focused()).toBe(headerMore(dom))
  })

  it("gives focus back to the header's ⋯ after its own two confirms", async () => {
    // A leftover one-off run: the only kind of run that Forget takes.
    const claim: Claim = { portBase: 3100, repoPath: '/c', plan: 'task-scroll' }
    const repo = chess([], { claims: [claim] })
    const run = listRuns(boardOf(repo), NOW).find((r) => r.plan === 'task-scroll')!
    const dom = renderDom(screenOf(propsOf([repo], { selected: run })))
    for (const [item, dialog] of [['Remove repo', /Remove chess-web/], ['Forget this run', /Forget/]] as const) {
      await confirmFrom(dom, headerMore(dom), item, dialog)
      await dom.user.keyboard('{Enter}')
      await gone(dom)
      await settled()
      expect(focused(), item).toBe(headerMore(dom))
    }
  })
})

describe('Open the wave board in the progress row', () => {
  it('sits at the right end of the progress row, after the wave, not in the header top row', () => {
    const { html, run } = render({ repo: chess([onlyQueue()]) })
    const { top, meta } = partsOf(html)
    expect(top).not.toMatch(/wave board/i)
    const [link, ...more] = elementsIn(meta, 'a')
    expect(more).toEqual([])
    expect(link!.attrs['href']).toBe(hashFor(run, 'board'))
    expect(link!.attrs['aria-label']).toBe('Open the wave board')
    // Full label on desktop, short on phones, then a right arrow. Quiet: never the page's primary button.
    expect(link!.html).toMatch(/Open the wave board<\/span><span[^>]*>Wave board<\/span><svg[^>]*lucide-arrow-right/)
    expect(primaryIn(meta)).toEqual([])
    expect(meta.indexOf('run-wave')).toBeLessThan(meta.indexOf('<a '))
  })

  it('a fix run and the wave board view have none', () => {
    const claim: Claim = { portBase: 3100, repoPath: '/c', plan: 'fix-scroll' }
    expect(headerOf(render({ repo: chess([], { claims: [claim] }), plan: 'fix-scroll' }).html)).not.toMatch(/wave board/i)
    expect(headerOf(render({ repo: chess(), view: 'board' }).html)).not.toMatch(/Open the wave board/)
  })
})

// Hosted sessions (terminal-tab N1): what the card draws in the desktop app (a terminal bridge on the page) and in the
// browser build (none).
describe('hosted cards', () => {
  const inDesktop = <T>(fn: () => T): T => onPage({ connectTerminals: () => Promise.resolve() }, fn)
  const session = (over: Partial<HostedSession> = {}): HostedSession => ({
    marker: '7f3c9a12-0000-4000-8000-00000000abcd',
    sessionId: 'sess-x',
    liveSession: 'sess-x',
    sessions: ['sess-x'],
    skill: 'plan',
    startedAt: NOW - 120_000,
    state: 'live',
    hooked: true,
    prompted: true,
    ...over,
  })
  const files = { 'pod-docs/README.md': '# pod docs\n\npod docs: 2\n', 'pod-docs/handoff-queue.md': '' }
  const bare = (extra: Partial<BoardRepo> = {}): BoardRepo => ({ id: 'notes', name: 'notes-app', path: '/n', source: 'registered', model: buildRepoModel(files), agents: [], prs: [], claims: [], ...extra })
  const rowOf = (repo: BoardRepo) => listRuns(boardOf(repo), NOW).find((r) => r.plan === undefined)!

  it('the start card: the form in the desktop app, the desktop note in the browser', () => {
    const repo = bare()
    const desk = cardOf(inDesktop(() => render({ repo, run: rowOf(repo) }).html))
    expect(desk).toMatch(/^<section class="card next-step"/)
    expect(text(desk)).toMatch(/No active plan/)
    expect(text(desk)).toMatch(/Pick what to start, then describe it\./)
    expect(desk).toMatch(/<form class="new-session"/)
    expect(desk).toMatch(/role="combobox"/)
    expect(text(desk)).toMatch(/Start with/)
    expect(text(desk)).toMatch(/What to build/)
    expect(desk).toMatch(/maxLength="2000"/)
    expect(desk).not.toMatch(/autofocus/i)
    expect(primaryIn(desk)).toEqual(['New session'])

    const web = cardOf(render({ repo, run: rowOf(repo) }).html)
    expect(text(web)).toMatch(/Open the desktop app to start a session\./)
    expect(web).not.toMatch(/<form|<button/)
  })

  it('the waiting card: Open terminal in the desktop app, the desktop note in the browser', () => {
    const repo = bare({ hosted: [session({ hooked: false, prompted: false })] })
    const desk = cardOf(inDesktop(() => render({ repo, run: rowOf(repo) }).html))
    expect(text(desk)).toMatch(/Claude waits for you in the terminal/)
    expect(text(desk)).toMatch(/It may ask you to trust this folder or to sign in\. The app never answers for you\./)
    expect(text(desk)).toMatch(/Needs you/)
    expect(primaryIn(desk)).toEqual(['Open terminal'])

    const web = cardOf(render({ repo, run: rowOf(repo) }).html)
    expect(text(web)).toMatch(/Open the desktop app to use the terminal\./)
    expect(web).not.toMatch(/<button/)
  })

  it('the running card: Open terminal in the desktop app, the desktop note in the browser', () => {
    for (const state of ['starting', 'live'] as const) {
      const repo = bare({ hosted: [session({ state, prompted: false })] })
      const desk = cardOf(inDesktop(() => render({ repo, run: rowOf(repo) }).html))
      expect(desk, state).toMatch(/^<section class="card next-step"/)
      expect(text(desk)).toContain('A session runs in this repo&#x27;s terminal')
      expect(text(desk).replace(/\s+/g, ' ')).toMatch(/It started with \/pod:plan \./)
      expect(desk).toContain('<code class="mono">/pod:plan</code>')
      expect(text(desk)).toMatch(/Running/)
      expect(text(desk)).not.toMatch(/Nothing to do|No active plan/)
      expect(primaryIn(desk)).toEqual(['Open terminal'])

      const web = cardOf(render({ repo, run: rowOf(repo) }).html)
      expect(text(web)).toContain('A session runs in this repo&#x27;s terminal')
      expect(text(web)).toMatch(/Open the desktop app to use the terminal\./)
      expect(web).not.toMatch(/<button/)
    }
  })

  it("a hosted run's reply: the word in code and Open terminal, no Continue, Copy or Run it yourself", () => {
    const eng = { id: 'e1', session: 'sess-1', type: 'pod:engineer', tokens: 0, ended: true, plan: PLAN, sprint: 'ladder', slice: 'T1', startedAt: NOW - 3_600_000, lastAt: NOW - 2_400_000 }
    const outside = chess([onlyQueue(), manual, t1Pushed], { prs: [gh(78, 'merged')], agents: [eng] })
    // Outside the app: today's Continue.
    expect(primaryIn(cardOf(inDesktop(() => render({ repo: outside }).html)))).toEqual(['Continue'])

    const hosted = { ...outside, hosted: [session({ sessionId: 'sess-1', liveSession: 'sess-1', sessions: ['sess-1'] })] }
    const desk = cardOf(inDesktop(() => render({ repo: hosted }).html))
    expect(text(desk)).toMatch(/Send continue/)
    expect(text(desk).replace(/\s+/g, ' ')).toMatch(/Open the terminal and type continue \./)
    expect(desk).toContain('<code class="mono">continue</code>')
    expect(primaryIn(desk)).toEqual(['Open terminal'])
    expect(text(desk)).not.toMatch(/\bCopy\b|Run it yourself|Continue\b/)

    const web = cardOf(render({ repo: hosted }).html)
    expect(text(web)).toMatch(/Open the desktop app to use the terminal\./)
    expect(web).not.toMatch(/<button/)
  })

  it('the line to type yourself, whole in one code span, until prompted', () => {
    const marker = '7f3c9a12-0000-4000-8000-0000000000ty'
    TYPED.remember(marker, '/pod:task fix `npm ci`')
    const repo = bare({ hosted: [session({ marker, prompted: false, typeYourself: true })] })
    const card = cardOf(inDesktop(() => render({ repo, run: rowOf(repo) }).html))
    expect(card).toContain('Type <code class="mono">/pod:task fix `npm ci`</code> in the terminal.')
    // The running card says nothing it started with: the line isn't typed yet.
    expect(text(card)).not.toMatch(/It started with/)
    // Prompted: gone.
    const done = bare({ hosted: [session({ marker, prompted: true })] })
    expect(text(cardOf(inDesktop(() => render({ repo: done, run: rowOf(done) }).html)))).not.toMatch(/in the terminal\./)
  })
})


// Settings (settings §8): the sidebar foot's button, and the page in the main column on #settings.
describe('sidebar settings button', () => {
  const inDesktop = <T>(fn: () => T): T => onPage({ connectTerminals: () => Promise.resolve(), openAtLogin: async () => false, setOpenAtLogin: async (on: boolean) => on }, fn)
  const screen = (over: Partial<Parameters<typeof RunsScreen>[0]> = {}) => {
    const board = boardOf(chess([onlyQueue()]))
    const runs = listRuns(board, NOW)
    return renderToStaticMarkup(
      createElement(RunsScreen, { board, stream: 'live', runs, selected: runs[0], view: 'pipeline', slice: undefined, now: NOW, storage: storage(), ...over }),
    )
  }

  it('the sidebar foot holds Settings after Add repo, in both builds', () => {
    for (const html of [screen(), inDesktop(() => screen())]) {
      const foot = /<div class="side-foot">[\s\S]*?<\/div>/.exec(sideOf(html))?.[0] ?? ''
      expect(buttonsIn(foot).map((b) => b.name)).toEqual(['Add repo', 'Settings'])
      // Not open: no current page, and the run screen in the main column.
      expect(foot).not.toMatch(/aria-current/)
      expect(html).not.toMatch(/class="settings"/)
    }
  })

  it('on #settings the main column is the settings page, beside the sidebar, with no run selected', () => {
    for (const html of [screen({ selected: undefined, settings: { back: '#/chess/sparring-ladder' } }), inDesktop(() => screen({ selected: undefined, settings: { back: '' } }))]) {
      expect(buttonsIn(sideOf(html)).find((b) => b.name === 'Settings')!.attrs['aria-current']).toBe('page')
      expect(sideOf(html)).not.toMatch(/aria-current="true"/)
      const main = /<main class="main settings-main">[\s\S]*<\/main>/.exec(html)?.[0] ?? ''
      // Back, then the title.
      expect(buttonsIn(main)[0]!.name).toBe('Back')
      expect(main.indexOf('>Back<')).toBeLessThan(main.search(/<h1[^>]*>Settings<\/h1>/))
      expect(main).toMatch(/Loading settings…/)
      // No run, no "No repos yet", no tabs.
      expect(main).not.toMatch(/No repos yet|run-header|role="tab/)
    }
    // Before the first Board too: the page needs none.
    const early = screen({ board: undefined, runs: [], selected: undefined, settings: { back: '' } })
    expect(early).toMatch(/<main class="main settings-main">/)
    expect(early).not.toMatch(/Connecting to the server/)
  })
})
