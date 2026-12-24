// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { buildFixPipeline, buildFlow, buildRepoModel, listRuns, type Board, type BoardRepo, type Claim, type HostedSession, type PrStatus, type RunSummary } from '@openaflow/model'
import { act, createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { loadFixture } from '@openaflow/model/testing'
import { renderDom, type Dom } from '../../../../test/dom.ts'
import { elementsIn, partIn, partsIn, primaryIn, statusesIn, type Element as Part } from '../../../../test/markup.ts'
import { hashFor, type View } from '../../../selection.ts'
import { RunsScreen } from '../RunsScreen.tsx'
import { TYPED } from '../sessions/new-session-flow.ts'
import { RunFlow } from './RunFlow.tsx'
import { flowEdges, flowStages } from './plan-view.ts'

// chess-web as in next-step.test.ts: plan sparring-ladder on wave 3 of sprint ladder, three PENDING entries for you.
const NOW = Date.UTC(2026, 9, 20, 12)
const PLAN = 'sparring-ladder'
const QUEUE = 'pod-docs/handoff-queue.md'
const LADDER = 'pod-docs/sprints/ladder.md'

type Files = Record<string, string>
type Edit = (files: Files) => void

const entry = (type: string, route: string, fields: string, body: string) => `- \`[2026-10-19 · ${type} · ${route}${fields ? ` · ${fields}` : ''}]\` ${body} **Resolution:** pending`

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
/** T1's engineer at work, so wave 3 runs. */
const T1_WORKS = { id: 'e1', session: 's', type: 'pod:engineer', tokens: 0, ended: false, sprint: 'ladder', slice: 'T1', startedAt: NOW - 10 * 60_000, lastAt: NOW - 60_000 }
const boardOf = (...repos: BoardRepo[]): Board => ({ generatedAt: NOW, gh: 'ok', repos, actions: [] })

type Render = { repo: BoardRepo; run?: RunSummary; plan?: string; view?: View }

/** The screen's markup for a Board of `repo`, its run picked by plan (or given), with all tabs closed. */
function render({ repo, run, plan = PLAN, view = 'pipeline' }: Render): { html: string; run: RunSummary } {
  const board = boardOf(repo)
  const runs = listRuns(board, NOW)
  const selected = run ?? runs.find((r) => r.plan === plan)
  if (!selected) throw new Error(`no run ${plan}`)
  const storage = { getItem: () => null, setItem: () => {}, removeItem: () => {} }
  return { html: renderToStaticMarkup(createElement(RunsScreen, { board, stream: 'live', runs, selected, view, slice: undefined, now: NOW, storage })), run: selected }
}

/** The Next step card. */
const cardOf = (html: string): Part => partIn(html, 'next-step')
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

const headerOf = (html: string): string => elementsIn(html, 'header')[0]?.html ?? ''

/** The flow: its columns' captions, and each step card with the state its data attributes give. */
function flowOf(html: string) {
  const flow = elementsIn(html, 'section').find((e) => e.attrs['aria-label'] === 'Run flow')
  if (!flow) throw new Error('no flow')
  const cards = partsIn(flow.html, 'flow-step').map((e) => ({
    state: e.attrs['data-state'],
    highlight: 'data-highlight' in e.attrs,
    dim: 'data-dim' in e.attrs,
    markup: e.html,
    text: e.text,
  }))
  return { markup: flow.html, captions: elementsIn(flow.html, 'h2').map((e) => e.text), grid: partIn(flow.html, 'flow-grid').attrs['style'], cards }
}
type Step = ReturnType<typeof flowOf>['cards'][number]
const lookOf = (step: Step) => ({ state: step.state, highlight: step.highlight, dim: step.dim })

/**
 * A page that measures: the flow is `px` wide until `to` changes it, as a sidebar drag does. `scrollBar` is the width of
 * the page's scroll bar. jsdom lays nothing out, so the size of every box is given here.
 */
function measuredPage(px: number, scrollBar: () => number = () => 0) {
  let width = px
  const watching = new Map<object, { tell: ResizeObserverCallback; on: Set<Element> }>()
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(tell: ResizeObserverCallback) {
        watching.set(this, { tell, on: new Set() })
      }
      observe(el: Element) {
        watching.get(this)!.on.add(el)
      }
      disconnect() {
        watching.delete(this)
      }
    },
  )
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(() => new DOMRect(0, 0, width, 40))
  vi.spyOn(document.documentElement, 'clientWidth', 'get').mockImplementation(() => window.innerWidth - scrollBar())
  /** The browser's answer to a layout: every observer still watching hears the width. */
  const tell = () =>
    act(() => {
      for (const [o, w] of watching) {
        // As in the browser, an observer that watches nothing hears nothing.
        if (w.on.size === 0) continue
        const entries = [...w.on].map((target) => ({ target, contentRect: new DOMRect(0, 0, width, 40) }) as unknown as ResizeObserverEntry)
        w.tell(entries, o as ResizeObserver)
      }
    })
  return {
    tell,
    to(next: number) {
      width = next
      tell()
    },
  }
}

/** What the flow shows: how many steps, how many paths, and its flow summary's button. */
function shown(dom: Dom) {
  const flow = dom.getByRole('region', { name: 'Run flow' })
  return {
    steps: flow.querySelectorAll('[data-slot="flow-step"]').length,
    paths: flow.querySelectorAll('[data-slot="flow-edges"] path').length,
    fold: flow.querySelector('button')?.getAttribute('aria-expanded'),
  }
}

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('run flow', () => {
  it('shows the plan as columns of step cards with arrows between them', () => {
    // /pod:code run, T1 pushed and PR #78 open: wave 3 is handed back to you.
    const { html, run } = render({ repo: chess([onlyQueue(), manual, t1Pushed], { prs: [gh(78, 'open')] }) })
    const flow = flowOf(html)
    expect(flow.captions).toEqual(['Think', 'You', 'Sprint 1 of 1', 'Check', 'Ship'])
    // No arrow icons: an SVG layer draws the path between the cards (filled in from the page's layout).
    expect(partIn(flow.markup, 'flow-edges')).toMatchObject({ tag: 'svg', attrs: { 'aria-hidden': 'true' } })
    // A grid: one row of headings, then row i holds every column's i-th card (3 at most here: the sprint's waves).
    expect(flow.grid).toBe('--flow-cols:5;--flow-rows:3')
    const labels = ['Research', 'Plan interview', 'Look picked', 'Replied go', 'Wave 1', 'Wave 2', 'Wave 3', 'Final review', 'Fix pass', 'Final PR']
    expect(flow.cards).toHaveLength(labels.length)
    flow.cards.forEach((c, i) => expect(c.text.startsWith(labels[i]!), c.text).toBe(true))
    // Each card: its label, its muted detail line, an SVG mark, and its state word for screen readers.
    expect(flow.cards[6]!.text).toBe('Wave 3 (needs you) PR #78 · you merge')
    for (const c of flow.cards) {
      expect(elementsIn(c.markup, 'svg'), c.text).toHaveLength(1)
      expect(c.text).toMatch(/ \([a-z ]+\) ./)
    }
    expect(text(flow.markup)).not.toMatch(/[✓●○→•]/)
    // The step that needs you has the highlighted border; waiting ones are dim; done ones neither.
    expect(lookOf(flow.cards[6]!)).toEqual({ state: 'you', highlight: true, dim: false })
    expect(lookOf(flow.cards[7]!)).toEqual({ state: 'wait', highlight: false, dim: true })
    // Plan interview is done: neither. Research (no report in the fixture) is skipped: dim.
    expect(lookOf(flow.cards[1]!)).toEqual({ state: 'done', highlight: false, dim: false })
    expect(lookOf(flow.cards[0]!)).toEqual({ state: 'skipped', highlight: false, dim: true })
    // With T1's engineer at work, wave 3 is live: highlighted.
    const busy = flowOf(render({ repo: chess([onlyQueue(), manual], { agents: [T1_WORKS] }) }).html)
    expect(lookOf(busy.cards.find((c) => c.text.startsWith('Wave 3'))!)).toEqual({ state: 'live', highlight: true, dim: false })
    // No Merge in the flow: the Next step card holds the one Merge for this PR.
    expect(flow.markup).not.toMatch(/>Merge<|merge-pr-/)
    expect(count(html, /id="merge-pr-78"/)).toBe(1)
    // The wave board link sits in the header's progress row (see its own tests); not in the flow.
    expect(flow.markup).not.toMatch(/Open the wave board/)
    expect(headerOf(html)).toContain(`href="${hashFor(run, 'board')}"`)
  })

  it('several sprints stack in one Sprint column: five columns whatever the sprint count', () => {
    const flow = flowOf(render({ repo: chess([onlyQueue(), threeSprints]) }).html)
    expect(flow.captions).toEqual(['Think', 'You', 'Sprint 2 of 3', 'Check', 'Ship'])
    // The Sprint column is the tallest: warmup, three waves, rematch.
    expect(flow.grid).toBe('--flow-cols:5;--flow-rows:5')
    const labels = ['Research', 'Plan interview', 'Look picked', 'warmup', 'Wave 1', 'Wave 2', 'Wave 3', 'rematch', 'Final review', 'Fix pass', 'Final PR']
    expect(flow.cards).toHaveLength(labels.length)
    flow.cards.forEach((c, i) => expect(c.text.startsWith(labels[i]!), c.text).toBe(true))
    // The finished sprint folds to one done card; the future one is one dim waiting card.
    expect(lookOf(flow.cards[3]!)).toEqual({ state: 'done', highlight: false, dim: false })
    expect(flow.cards[3]!.text).toMatch(/2 waves/)
    expect(lookOf(flow.cards[7]!)).toEqual({ state: 'wait', highlight: false, dim: true })
  })

  it('an autopilot run has no Go card; its wave runs (highlighted) only while its own engineer works', () => {
    const flow = flowOf(render({ repo: chess([onlyQueue()]) }).html)
    expect(flow.captions).toEqual(['Think', 'You', 'Sprint 1 of 1', 'Check', 'Ship'])
    expect(flow.cards.some((c) => c.text.startsWith('Replied go'))).toBe(false)
    // Nothing runs and nothing asks: the wave in progress waits, dim.
    const idle = flow.cards.find((c) => c.text.startsWith('Wave 3'))!
    expect(lookOf(idle)).toEqual({ state: 'wait', highlight: false, dim: true })
    expect(idle.text).toMatch(/waiting/)
    // Autopilot merging T1's pushed PR #78: the run is running, so is the wave (highlighted), with no engineer.
    const pod = { id: 'e', session: 's', type: 'pod:engineer', tokens: 0, ended: true, plan: 'sparring-ladder', lastAt: NOW - 10 * 60_000 }
    const merging = flowOf(render({ repo: chess([onlyQueue(), t1Pushed], { agents: [pod] }) }).html).cards.find((c) => c.text.startsWith('Wave 3'))!
    expect(lookOf(merging)).toEqual({ state: 'live', highlight: true, dim: false })
    expect(merging.text).toMatch(/running/)
    // T1's engineer at work: running, highlighted.
    const busy = flowOf(render({ repo: chess([onlyQueue()], { agents: [T1_WORKS] }) }).html).cards.find((c) => c.text.startsWith('Wave 3'))!
    expect(lookOf(busy)).toEqual({ state: 'live', highlight: true, dim: false })
    expect(busy.text).toMatch(/running/)
  })

  it('the edges say which steps you walked and which are only a detour, and run from step to step', () => {
    const plan = buildFlow(chess([onlyQueue(), manual]), PLAN, NOW)!
    const fix = buildFixPipeline(chess([], { claims: [{ portBase: 3100, repoPath: '/c', plan: 'fix-scroll' }] }), 'fix-scroll', NOW)!.stages
    // jsdom lays nothing out: the box of the step in column c, row r is 100 by 40 at (200c, 100r).
    const boxes = new Map([plan, fix].flatMap((stages) => flowStages(stages).flatMap((c, col) => c.steps.map((s, row) => [s.key, new DOMRect(200 * col, 100 * row, 100, 40)] as const))))
    let keys: string[] = []
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      const at = [...document.querySelectorAll('[data-slot="flow-step"]')].indexOf(this)
      return at < 0 ? new DOMRect(0, 0, 1000, 500) : boxes.get(keys[at]!)!
    })
    const planned = flowEdges(flowStages(plan))
    expect(planned.some((e) => e.walked) && planned.some((e) => !e.walked) && planned.some((e) => e.optional)).toBe(true)
    const kinds = new Set<string>()
    for (const stages of [plan, fix]) {
      const edges = flowEdges(flowStages(stages))
      keys = flowStages(stages).flatMap((c) => c.steps.map((s) => s.key))
      const dom = renderDom(createElement(RunFlow, { stages }))
      const paths = [...dom.container.querySelectorAll('[data-slot="flow-edges"] path')]
      expect(paths).toHaveLength(2 * edges.length)
      const having = (mark: string) => paths.filter((p) => p.hasAttribute(mark)).length
      // A walked edge marks its head too; an optional one is marked on the line only.
      expect(having('data-walked')).toBe(2 * edges.filter((e) => e.walked).length)
      expect(having('data-optional')).toBe(edges.filter((e) => e.optional).length)
      // Walked edges come last, so they sit on top.
      const drawn = [...edges.filter((e) => !e.walked), ...edges.filter((e) => e.walked)]
      drawn.forEach((e, i) => {
        kinds.add(e.kind)
        const [from, to] = [boxes.get(e.from)!, boxes.get(e.to)!]
        const line = paths[2 * i]!.getAttribute('d')!.match(/-?[\d.]+/g)!.map(Number)
        const tip = paths[2 * i + 1]!.getAttribute('d')!.match(/-?[\d.]+/g)!.map(Number).slice(2, 4)
        // Down: bottom to top. Across: right side to left side. Back: left side to right side. The head's tip is on the target.
        const [x1, x2] = { down: [from.x + 50, to.x + 50], across: [from.right, to.left], back: [from.left, to.right] }[e.kind]
        const name = `${e.from}>${e.to}`
        expect([line[0], line.at(-2), tip[0]], name).toEqual([x1, x2, x2])
        if (e.kind === 'down') expect([line[1], line.at(-1), tip[1]], name).toEqual([from.bottom, to.top, to.top])
        expect([paths[2 * i]!.hasAttribute('data-walked'), paths[2 * i]!.hasAttribute('data-optional')], name).toEqual([e.walked, e.optional])
      })
      dom.unmount()
    }
    expect([...kinds].sort()).toEqual(['across', 'back', 'down'])
  })

  // Wave 3 waits on you: PR #78 is open.
  const stages = () => buildFlow(chess([onlyQueue(), manual, t1Pushed], { prs: [gh(78, 'open')] }), PLAN, NOW)!
  const STEPS = 10

  it('wide: the whole flow, with no flow summary', () => {
    const whole = { steps: STEPS, fold: undefined }
    // No ResizeObserver, so no measure.
    vi.stubGlobal('ResizeObserver', undefined)
    const none = renderDom(createElement(RunFlow, { stages: stages() }))
    expect(shown(none)).toMatchObject(whole)
    none.unmount()
    // Measured: the whole flow starts at 384 px. A box with no width (not laid out yet) is no measure.
    for (const px of [384, 1120, 0]) {
      const page = measuredPage(px)
      const dom = renderDom(createElement(RunFlow, { stages: stages() }))
      expect(shown(dom), `${px} px`).toMatchObject(whole)
      page.tell()
      expect(shown(dom), `${px} px, told`).toMatchObject(whole)
      dom.unmount()
    }
    // A narrow flow whose box goes away for a moment stays narrow.
    const page = measuredPage(383)
    const dom = renderDom(createElement(RunFlow, { stages: stages() }))
    page.to(0)
    expect(shown(dom).fold).toBe('false')
  })

  it('narrow: the flow summary opens and closes the panel', async () => {
    measuredPage(383)
    const dom = renderDom(createElement(RunFlow, { stages: stages() }))
    const fold = dom.getByRole('button')
    // Folded to its current step, with its mark and its state in words.
    expect(shown(dom)).toMatchObject({ steps: 0, fold: 'false' })
    expect(fold.textContent).toBe('Wave 3 · PR #78 · you merge (needs you), all steps')
    expect(fold.querySelector('svg')).not.toBeNull()
    const press = [() => dom.user.click(fold), () => dom.user.keyboard('{Enter}'), () => dom.user.keyboard(' ')]
    for (const [i, go] of press.entries()) {
      await go()
      expect(shown(dom), `press ${i} opens`).toMatchObject({ steps: STEPS, fold: 'true' })
      // The button names the stock panel, which holds the steps.
      const panel = document.getElementById(fold.getAttribute('aria-controls')!)
      expect(panel?.dataset['slot']).toBe('collapsible-content')
      expect(panel!.querySelectorAll('[data-slot="flow-step"]')).toHaveLength(STEPS)
      expect(document.activeElement).toBe(fold)
      await go()
      expect(shown(dom), `press ${i} closes`).toMatchObject({ steps: 0, fold: 'false' })
      expect(document.activeElement).toBe(fold)
    }
    dom.unmount()
    // A fix run folds too: its first waiting step.
    const fix = buildFixPipeline(chess([], { claims: [{ portBase: 3100, repoPath: '/c', plan: 'fix-scroll' }] }), 'fix-scroll', NOW)!
    expect(renderDom(createElement(RunFlow, { stages: fix.stages })).getByRole('button').textContent).toContain('Engineer · not started')
  })

  it('a width change and a run change', async () => {
    const page = measuredPage(383)
    const board = boardOf(chess([onlyQueue()]), chess([onlyQueue()], { id: 'other', name: 'other-web' }))
    const runs = listRuns(board, NOW)
    const screen = (id: string) =>
      createElement(RunsScreen, { board, stream: 'live', runs, selected: runs.find((r) => r.repoId === id && r.plan === PLAN)!, view: 'pipeline', slice: undefined, now: NOW, storage: undefined })
    const dom = renderDom(screen('chess'))
    const fold = () => shown(dom).fold
    const foldButton = () => dom.getByRole('region', { name: 'Run flow' }).querySelector('button')!
    expect(fold()).toBe('false')
    // Folded: wide shows the whole flow, and narrow is folded again.
    page.to(384)
    expect(shown(dom)).toMatchObject({ steps: 9, fold: undefined })
    page.to(383)
    expect(shown(dom)).toMatchObject({ steps: 0, fold: 'false' })
    // Opened: narrow again is open, after a wide time too.
    await dom.user.click(foldButton())
    page.to(900)
    page.to(300)
    expect(shown(dom)).toMatchObject({ steps: 9, fold: 'true' })
    // Another run starts folded, and so does this one when you come back.
    dom.rerender(screen('other'))
    expect(fold()).toBe('false')
    dom.rerender(screen('chess'))
    expect(fold()).toBe('false')
  })

  it('the scroll bar that the open flow brings does not make it open and fold in a loop', () => {
    // 390 px with no scroll bar. The whole flow makes the page scroll, and the bar takes 15 px of the flow.
    let dom: Dom | undefined
    const bar = () => (dom && shown(dom).steps > 0 ? 15 : 0)
    const page = measuredPage(390, bar)
    dom = renderDom(createElement(RunFlow, { stages: stages() }))
    const seen: unknown[] = []
    for (let i = 0; i < 6; i++) {
      page.to(390 - bar())
      seen.push(shown(dom).fold)
    }
    expect(seen).toEqual(Array(6).fill('false'))
    // With room for the flow and the bar, it is whole again.
    page.to(398)
    expect(shown(dom).fold).toBe('false')
    page.to(399)
    expect(shown(dom).fold).toBeUndefined()
    page.to(399 - bar())
    expect(shown(dom).fold).toBeUndefined()
    dom.unmount()
    // A page that scrolls anyway keeps its bar, so 384 px of flow is enough.
    const long = measuredPage(383, () => 15)
    dom = renderDom(createElement(RunFlow, { stages: stages() }))
    expect(shown(dom).fold).toBe('false')
    long.to(384)
    expect(shown(dom).fold).toBeUndefined()
  })

  it('edges after opening', async () => {
    const page = measuredPage(300)
    const dom = renderDom(createElement(RunFlow, { stages: stages() }))
    const paths = 2 * flowEdges(flowStages(stages())).length
    // Folded from the start: nothing to draw.
    expect(shown(dom).paths).toBe(0)
    await dom.user.click(dom.getByRole('button'))
    expect(shown(dom).paths).toBe(paths)
    const size = () => dom.getByRole('region', { name: 'Run flow' }).querySelector('[data-slot="flow-edges"]')!.getAttribute('width')
    expect(size()).toBe('300')
    // The box changed while it was folded, then again while it is open: each time the edges follow it.
    await dom.user.click(dom.getByRole('button'))
    page.to(320)
    await dom.user.click(dom.getByRole('button'))
    expect(size()).toBe('320')
    page.to(340)
    expect(size()).toBe('340')
  })

  it('a fix run shows Build, Review and Ship, with no wave board link', () => {
    const name = 'fix-scroll'
    const claim: Claim = { portBase: 3100, repoPath: '/c', plan: name }
    const { html } = render({ repo: chess([], { claims: [claim] }), plan: name })
    const flow = flowOf(html)
    expect(flow.captions).toEqual(['Build', 'Review', 'Ship'])
    expect(flow.grid).toBe('--flow-cols:3;--flow-rows:2')
    expect(flow.markup).not.toMatch(/Open the wave board/)
    expect(headerOf(html)).not.toMatch(/Open the wave board/)
    expect(html.indexOf('aria-label="Run flow"')).toBeLessThan(html.indexOf('data-slot="next-step"'))
  })

  it('stays off the wave board view', () => {
    const { html } = render({ repo: chess(), view: 'board' })
    expect(html).not.toMatch(/aria-label="Run flow"/)
    // The board view has Back to the run, not a link to itself.
    expect(headerOf(html)).not.toMatch(/Open the wave board/)
  })

  it('an autopilot gate halt reads as a plain sentence with its PR as a link', () => {
    const url = 'https://github.com/o/r/pull/9'
    const halt = entry('BLOCKED', 'orchestrator → human', `plan: ${PLAN}`, `gate 3 auto-merge-fail: wave PR ${url} has no passing CI`)
    const { html } = render({ repo: chess([onlyQueue(halt)]) })
    const card = cardOf(html)
    const title = partIn(card.html, 'next-title')
    expect([title.tag, title.text]).toEqual(['h2', "Autopilot stopped: wave PR #9 couldn't merge"])
    expect(elementsIn(title.html, 'a').map((a) => [a.text, a.attrs['href']])).toEqual([['PR #9', url]])
    expect(card.text).not.toMatch(/auto-merge-fail/)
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
    expect(desk.attrs).not.toHaveProperty('data-calm')
    expect(desk.text).toMatch(/No active plan/)
    expect(desk.text).toMatch(/Pick what to start, then describe it\./)
    expect(elementsIn(desk.html, 'form')).toHaveLength(1)
    expect(desk.html).toMatch(/role="combobox"/)
    expect(desk.text).toMatch(/Start with/)
    expect(desk.text).toMatch(/What to build/)
    expect(desk.html).toMatch(/maxLength="2000"/)
    expect(desk.html).not.toMatch(/autofocus/i)
    expect(primaryIn(desk.html)).toEqual(['New session'])

    const web = cardOf(render({ repo, run: rowOf(repo) }).html)
    expect(web.text).toMatch(/Open the desktop app to start a session\./)
    expect(web.html).not.toMatch(/<form|<button/)
  })

  it('an entry card shows its status, then its kind, each as a dot and word', () => {
    const decision = entry('PENDING', 'engineer → human', `plan: ${PLAN}`, 'decision: pick the port. Value in use: 3000.')
    const card = cardOf(render({ repo: chess([onlyQueue(decision), manual]) }).html)
    expect(statusesIn(card.html)).toEqual([{ word: 'Idle', tone: 's-idle' }, { word: 'decision', tone: 's-run' }])
    // A kind is no live state, so its blue dot never breathes; a running card's status does.
    const breathes = (html: string) => partsIn(html, 'status').map((e) => /animate-breathe/.test(e.attrs['class'] ?? ''))
    expect(breathes(card.html)).toEqual([false, false])
    const live = cardOf(inDesktop(() => render({ repo: bare({ hosted: [session()] }), run: rowOf(bare({ hosted: [session()] })) }).html))
    expect(statusesIn(live.html)).toEqual([{ word: 'Running', tone: 's-run' }])
    expect(breathes(live.html)).toEqual([true])
  })

  it('the waiting card: Open terminal in the desktop app, the desktop note in the browser', () => {
    const repo = bare({ hosted: [session({ hooked: false, prompted: false })] })
    const desk = cardOf(inDesktop(() => render({ repo, run: rowOf(repo) }).html))
    expect(desk.text).toMatch(/Claude waits for you in the terminal/)
    expect(desk.text).toMatch(/It may ask you to trust this folder or to sign in\. The app never answers for you\./)
    expect(desk.text).toMatch(/Needs you/)
    expect(primaryIn(desk.html)).toEqual(['Open terminal'])

    const web = cardOf(render({ repo, run: rowOf(repo) }).html)
    expect(web.text).toMatch(/Open the desktop app to use the terminal\./)
    expect(web.html).not.toMatch(/<button/)
  })

  it('the running card: Open terminal in the desktop app, the desktop note in the browser', () => {
    for (const state of ['starting', 'live'] as const) {
      const repo = bare({ hosted: [session({ state, prompted: false })] })
      const desk = cardOf(inDesktop(() => render({ repo, run: rowOf(repo) }).html))
      expect(desk.attrs, state).not.toHaveProperty('data-calm')
      expect(desk.text).toContain("A session runs in this repo's terminal")
      expect(desk.text).toMatch(/It started with \/pod:plan \./)
      expect(elementsIn(desk.html, 'code').map((c) => c.text)).toEqual(['/pod:plan'])
      expect(desk.text).toMatch(/Running/)
      expect(desk.text).not.toMatch(/Nothing to do|No active plan/)
      expect(primaryIn(desk.html)).toEqual(['Open terminal'])

      const web = cardOf(render({ repo, run: rowOf(repo) }).html)
      expect(web.text).toContain("A session runs in this repo's terminal")
      expect(web.text).toMatch(/Open the desktop app to use the terminal\./)
      expect(web.html).not.toMatch(/<button/)
    }
  })

  it("a hosted run's reply: the word in code and Open terminal, no Continue, Copy or Run it yourself", () => {
    const eng = { id: 'e1', session: 'sess-1', type: 'pod:engineer', tokens: 0, ended: true, plan: PLAN, sprint: 'ladder', slice: 'T1', startedAt: NOW - 3_600_000, lastAt: NOW - 2_400_000 }
    const outside = chess([onlyQueue(), manual, t1Pushed], { prs: [gh(78, 'merged')], agents: [eng] })
    // Outside the app: today's Continue.
    expect(primaryIn(cardOf(inDesktop(() => render({ repo: outside }).html)).html)).toEqual(['Continue'])

    const hosted = { ...outside, hosted: [session({ sessionId: 'sess-1', liveSession: 'sess-1', sessions: ['sess-1'] })] }
    const desk = cardOf(inDesktop(() => render({ repo: hosted }).html))
    expect(desk.text).toMatch(/Send continue/)
    expect(desk.text).toMatch(/Open the terminal and type continue \./)
    expect(elementsIn(desk.html, 'code').map((c) => c.text)).toEqual(['continue'])
    expect(primaryIn(desk.html)).toEqual(['Open terminal'])
    expect(desk.text).not.toMatch(/\bCopy\b|Run it yourself|Continue\b/)

    const web = cardOf(render({ repo: hosted }).html)
    expect(web.text).toMatch(/Open the desktop app to use the terminal\./)
    expect(web.html).not.toMatch(/<button/)
  })

  it('the line to type yourself, whole in one code span, until prompted', () => {
    const marker = '7f3c9a12-0000-4000-8000-0000000000ty'
    TYPED.remember(marker, '/pod:task fix `npm ci`')
    const repo = bare({ hosted: [session({ marker, prompted: false, typeYourself: true })] })
    const card = cardOf(inDesktop(() => render({ repo, run: rowOf(repo) }).html))
    expect(card.text).toContain('Type /pod:task fix `npm ci` in the terminal.')
    expect(elementsIn(card.html, 'code').map((c) => c.text)).toEqual(['/pod:task fix `npm ci`'])
    // The running card says nothing it started with: the line isn't typed yet.
    expect(card.text).not.toMatch(/It started with/)
    // Prompted: gone.
    const done = bare({ hosted: [session({ marker, prompted: true })] })
    expect(cardOf(inDesktop(() => render({ repo: done, run: rowOf(done) }).html)).text).not.toMatch(/in the terminal\./)
  })
})
