// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { buildFixPipeline, buildFlow, buildRepoModel, listRuns, type Board, type BoardRepo, type Claim, type HostedSession, type PrStatus, type RunSummary, type Stage, type StepState } from '@openaflow/model'
import { fireEvent } from '@testing-library/dom'
import { act, createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { loadFixture, withAppRuns } from '@openaflow/model/testing'
import { renderDom, type Dom } from '../../../../test/dom.ts'
import { buttonsIn, elementsIn, partIn, partsIn, primaryIn, statusesIn, type Element as Part } from '../../../../test/markup.ts'
import { hashFor, type View } from '../../../selection.ts'
import { RunsScreen } from '../RunsScreen.tsx'
import { TYPED } from '../sessions/new-session-flow.ts'
import { HEIGHT_KEY, useCanvasHeight } from './canvas-height.ts'
import { RunFlow, type Split } from './RunFlow.tsx'
import { flowEdges, flowStages } from './flow-view.ts'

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
  return withAppRuns({ id: 'chess', name: 'chess-web', path: '/c', source: 'registered', model: buildRepoModel(files), agents: [], prs: [], claims: [], ...extra })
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
 * the page's scroll bar. jsdom lays nothing out, so the size of every box is given here: by `boxOf`, else the flow's width.
 */
function measuredPage(px: number, scrollBar: () => number = () => 0, boxOf: (el: Element) => DOMRect | undefined = () => undefined) {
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
      unobserve(el: Element) {
        watching.get(this)?.on.delete(el)
      }
      disconnect() {
        watching.delete(this)
      }
    },
  )
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    return boxOf(this) ?? new DOMRect(0, 0, width, 40)
  })
  vi.spyOn(document.documentElement, 'clientWidth', 'get').mockImplementation(() => window.innerWidth - scrollBar())
  /** The browser's answer to a layout: every observer still watching hears the width. */
  const tell = () =>
    act(() => {
      for (const [o, w] of watching) {
        // As in the browser, an observer that watches nothing hears nothing.
        if (w.on.size === 0) continue
        const entries = [...w.on].map((target) => ({ target, contentRect: boxOf(target) ?? new DOMRect(0, 0, width, 40) }) as unknown as ResizeObserverEntry)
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

/** The flow with the page's saved canvas height, as the run screen gives it. */
const Flow = ({ stages, split }: { stages: Stage[]; split?: Split }) => createElement(RunFlow, { stages, split, canvas: useCanvasHeight(window.localStorage) })

/** The canvas's handle, and what a drag of it needs: jsdom has no pointer capture. */
const handleOf = (dom: Dom) => dom.getByRole('separator', { name: 'Resize the run flow canvas' })
function pointers() {
  vi.stubGlobal('PointerEvent', MouseEvent)
  Object.assign(HTMLElement.prototype, { setPointerCapture: () => {}, hasPointerCapture: () => false })
}

/** What the flow shows: how many steps, how many paths, and its flow summary's button. */
function shown(dom: Dom) {
  const flow = dom.getByRole('region', { name: 'Run flow' })
  return {
    steps: flow.querySelectorAll('[data-slot="flow-step"]').length,
    paths: flow.querySelectorAll('[data-slot="flow-edge"] path').length,
    fold: flow.querySelector('button[aria-expanded]')?.getAttribute('aria-expanded'),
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
    // A grid: one row of headings, then row i holds every column's i-th card (3 at most here: the sprint's waves).
    expect(flow.grid).toBe('--flow-cols:5;--flow-rows:3')
    const labels = ['Start', 'Research', 'Plan interview', 'Look picked', 'Replied go', 'Wave 1', 'Wave 2', 'Wave 3', 'Final review', 'Fix pass', 'Final PR']
    expect(flow.cards).toHaveLength(labels.length)
    flow.cards.forEach((c, i) => expect(c.text.startsWith(labels[i]!), c.text).toBe(true))
    // Each card: its label, its muted detail line, an SVG mark, and its state word for screen readers.
    expect(flow.cards[7]!.text).toBe('Wave 3 (needs you) PR #78 · you merge')
    for (const c of flow.cards) {
      expect(elementsIn(c.markup, 'svg'), c.text).toHaveLength(1)
      expect(c.text).toMatch(/ \([a-z ]+\) ./)
    }
    expect(text(flow.markup)).not.toMatch(/[✓●○→•]/)
    // The step that needs you has the highlighted border; neither a waiting nor a done one is dim.
    expect(lookOf(flow.cards[7]!)).toEqual({ state: 'you', highlight: true, dim: false })
    expect(lookOf(flow.cards[8]!)).toEqual({ state: 'wait', highlight: false, dim: false })
    // Plan interview is done: neither. Research (no report in the fixture) is skipped: dim.
    expect(lookOf(flow.cards[2]!)).toEqual({ state: 'done', highlight: false, dim: false })
    expect(lookOf(flow.cards[1]!)).toEqual({ state: 'skipped', highlight: false, dim: true })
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
    const labels = ['Start', 'Research', 'Plan interview', 'Look picked', 'warmup', 'Wave 1', 'Wave 2', 'Wave 3', 'rematch', 'Final review', 'Fix pass', 'Final PR']
    expect(flow.cards).toHaveLength(labels.length)
    flow.cards.forEach((c, i) => expect(c.text.startsWith(labels[i]!), c.text).toBe(true))
    // The finished sprint folds to one done card; the future one is one waiting card.
    expect(lookOf(flow.cards[4]!)).toEqual({ state: 'done', highlight: false, dim: false })
    expect(flow.cards[4]!.text).toMatch(/2 waves/)
    expect(lookOf(flow.cards[8]!)).toEqual({ state: 'wait', highlight: false, dim: false })
  })

  it('an autopilot run has no Go card; its wave runs (highlighted) only while its own engineer works', () => {
    const flow = flowOf(render({ repo: chess([onlyQueue()]) }).html)
    expect(flow.captions).toEqual(['Think', 'You', 'Sprint 1 of 1', 'Check', 'Ship'])
    expect(flow.cards.some((c) => c.text.startsWith('Replied go'))).toBe(false)
    // Nothing runs and nothing asks: the wave in progress waits.
    const idle = flow.cards.find((c) => c.text.startsWith('Wave 3'))!
    expect(lookOf(idle)).toEqual({ state: 'wait', highlight: false, dim: false })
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
    measuredPage(1000, undefined, (el) => boxes.get(keys[[...document.querySelectorAll('[data-slot="flow-step"]')].indexOf(el)]!))
    const planned = flowEdges(flowStages(plan))
    expect(planned.some((e) => e.walked) && planned.some((e) => !e.walked) && planned.some((e) => e.optional)).toBe(true)
    const kinds = new Set<string>()
    for (const stages of [plan, fix]) {
      const edges = flowEdges(flowStages(stages))
      keys = flowStages(stages).flatMap((c) => c.steps.map((s) => s.key))
      const dom = renderDom(createElement(Flow, { stages }))
      const paths = [...dom.container.querySelectorAll('[data-slot="flow-edge"] path')]
      expect(paths).toHaveLength(2 * edges.length)
      // The canvas draws each step once, with the look that the list gives it. The list alone is for screen readers.
      const looks = (slot: string) => [...dom.container.querySelectorAll<HTMLElement>(`[data-slot="${slot}"]`)].map((e) => [e.textContent, { ...e.dataset, slot: '' }])
      expect(looks('canvas-step')).toEqual(looks('flow-step'))
      expect(dom.container.querySelector('[data-slot="canvas-step"]')!.closest('[aria-hidden="true"]')).not.toBeNull()
      expect(dom.container.querySelector('[data-slot="flow-step"]')!.closest('[aria-hidden="true"]')).toBeNull()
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
    const none = renderDom(createElement(Flow, { stages: stages() }))
    expect(shown(none)).toMatchObject(whole)
    none.unmount()
    // Measured: the whole flow starts at 384 px. A box with no width (not laid out yet) is no measure.
    for (const px of [384, 1120, 0]) {
      const page = measuredPage(px)
      const dom = renderDom(createElement(Flow, { stages: stages() }))
      expect(shown(dom), `${px} px`).toMatchObject(whole)
      page.tell()
      expect(shown(dom), `${px} px, told`).toMatchObject(whole)
      dom.unmount()
    }
    // A narrow flow whose box goes away for a moment stays narrow.
    const page = measuredPage(383)
    const dom = renderDom(createElement(Flow, { stages: stages() }))
    page.to(0)
    expect(shown(dom).fold).toBe('false')
  })

  it('narrow: the flow summary opens and closes the panel', async () => {
    measuredPage(383)
    const dom = renderDom(createElement(Flow, { stages: stages() }))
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
    expect(renderDom(createElement(Flow, { stages: fix.stages })).getByRole('button').textContent).toContain('Engineer · not started')
  })

  it('the border of the flow box', async () => {
    const page = measuredPage(1000)
    const board = boardOf(chess([onlyQueue()]))
    const runs = listRuns(board, NOW)
    const screen = (state: RunSummary['state']) => {
      const changed = runs.map((r) => (r.plan === PLAN ? { ...r, state } : r))
      return createElement(RunsScreen, { board, stream: 'live', runs: changed, selected: changed.find((r) => r.plan === PLAN)!, view: 'pipeline', slice: undefined, now: NOW, storage: window.localStorage })
    }
    const dom = renderDom(screen('blocked'))
    const flow = () => dom.getByRole('region', { name: 'Run flow' })
    const box = () => flow().querySelector<HTMLElement>('[data-slot="flow-canvas"]')
    const line = () => flow().querySelector<HTMLElement>('button[aria-expanded]')
    const toned = [['blocked', 'blocked'], ['needs-you', 'needs-you'], ['running', undefined], ['idle', undefined]] as const
    for (const [state, tone] of toned) {
      dom.rerender(screen(state))
      expect(box()!.dataset['tone'], state).toBe(tone)
    }
    // Narrow and folded, the flow summary line has the tone. Opened, the box has it, and the line no more.
    page.to(383)
    for (const [state, tone] of toned) {
      dom.rerender(screen(state))
      expect(line()!.dataset['tone'], state).toBe(tone)
    }
    dom.rerender(screen('needs-you'))
    await dom.user.click(line()!)
    expect([line()!.dataset['tone'], box()!.dataset['tone']]).toEqual([undefined, 'needs-you'])
  })

  it('a width change and a run change', async () => {
    const page = measuredPage(383)
    const board = boardOf(chess([onlyQueue()]), chess([onlyQueue()], { id: 'other', name: 'other-web' }))
    const runs = listRuns(board, NOW)
    const screen = (id: string) =>
      createElement(RunsScreen, { board, stream: 'live', runs, selected: runs.find((r) => r.repoId === id && r.plan === PLAN)!, view: 'pipeline', slice: undefined, now: NOW, storage: window.localStorage })
    const dom = renderDom(screen('chess'))
    const fold = () => shown(dom).fold
    const foldButton = () => dom.getByRole('region', { name: 'Run flow' }).querySelector('button')!
    expect(fold()).toBe('false')
    // Folded: wide shows the whole flow, and narrow is folded again.
    page.to(384)
    expect(shown(dom)).toMatchObject({ steps: 10, fold: undefined })
    page.to(383)
    expect(shown(dom)).toMatchObject({ steps: 0, fold: 'false' })
    // Opened: narrow again is open, after a wide time too.
    await dom.user.click(foldButton())
    page.to(900)
    page.to(300)
    expect(shown(dom)).toMatchObject({ steps: 10, fold: 'true' })
    // Another run starts folded, and so does this one when you come back.
    dom.rerender(screen('other'))
    expect(fold()).toBe('false')
    dom.rerender(screen('chess'))
    expect(fold()).toBe('false')
    // The canvas's height is one for all runs, and it is saved.
    pointers()
    page.to(900)
    const heights = () => [handleOf(dom).getAttribute('aria-valuenow'), document.getElementById(handleOf(dom).getAttribute('aria-controls')!)!.style.height]
    expect(heights()).toEqual(['400', '400px'])
    fireEvent.pointerDown(handleOf(dom), { button: 0, clientY: 0 })
    fireEvent.pointerMove(handleOf(dom), { clientY: 120 })
    fireEvent.pointerUp(handleOf(dom))
    expect(heights()).toEqual(['520', '520px'])
    dom.rerender(screen('other'))
    expect(heights()).toEqual(['520', '520px'])
    expect(localStorage.getItem(HEIGHT_KEY)).toBe('520')
  })

  it('a resize keeps the flow open when the taller canvas brings a scroll bar that makes the column narrow', () => {
    pointers()
    // 394 px. A canvas over 410 px makes the page scroll, and the bar takes 15 px.
    const bar = () => (Number(document.querySelector('[role="separator"]')?.getAttribute('aria-valuenow')) > 410 ? 15 : 0)
    const page = measuredPage(394, bar)
    const layOut = () => page.to(394 - bar())
    const resizes: [name: string, resize: (dom: Dom) => void, height: string][] = [
      [
        'a drag',
        (dom) => {
          fireEvent.pointerDown(handleOf(dom), { button: 0, clientY: 0 })
          fireEvent.pointerMove(handleOf(dom), { clientY: 20 })
          layOut()
          fireEvent.pointerMove(handleOf(dom), { clientY: 120 })
          fireEvent.pointerUp(handleOf(dom))
        },
        '520',
      ],
      ['a key', (dom) => void fireEvent.keyDown(handleOf(dom), { key: 'ArrowDown' }), '416'],
    ]
    for (const [name, resize, height] of resizes) {
      localStorage.clear()
      const dom = renderDom(createElement(Flow, { stages: stages() }))
      expect(shown(dom), name).toMatchObject({ steps: STEPS, fold: undefined })
      resize(dom)
      layOut()
      expect(shown(dom), name).toMatchObject({ steps: STEPS, fold: 'true' })
      expect([handleOf(dom).getAttribute('aria-valuenow'), localStorage.getItem(HEIGHT_KEY)], name).toEqual([height, height])
      // Back to 400 px: the bar goes, and the flow is still open.
      fireEvent.doubleClick(handleOf(dom))
      layOut()
      expect(shown(dom).steps, `${name}, reset`).toBe(STEPS)
      dom.unmount()
      layOut()
    }
  })

  it('the scroll bar that the open flow brings does not make it open and fold in a loop', () => {
    // 390 px with no scroll bar. The whole flow makes the page scroll, and the bar takes 15 px of the flow.
    let dom: Dom | undefined
    const bar = () => (dom && shown(dom).steps > 0 ? 15 : 0)
    const page = measuredPage(390, bar)
    dom = renderDom(createElement(Flow, { stages: stages() }))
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
    dom = renderDom(createElement(Flow, { stages: stages() }))
    expect(shown(dom).fold).toBe('false')
    long.to(384)
    expect(shown(dom).fold).toBeUndefined()
  })

  it('the canvas is there once the flow is open', async () => {
    const page = measuredPage(300)
    // What React Flow reads when it measures a card, and jsdom lacks.
    for (const side of ['offsetWidth', 'offsetHeight'] as const) vi.spyOn(HTMLElement.prototype, side, 'get').mockReturnValue(188)
    vi.stubGlobal('DOMMatrixReadOnly', class { m22 = 1 })
    const dom = renderDom(createElement(Flow, { stages: stages() }))
    expect(shown(dom).paths).toBe(0)
    await dom.user.click(dom.getByRole('button'))
    const paths = 2 * flowEdges(flowStages(stages())).length
    expect(shown(dom).paths).toBe(paths)
    // It then measures them. The edges stay.
    page.tell()
    expect(shown(dom).paths).toBe(paths)
  })

  it('a fix run shows Build, Review and Ship, with no wave board link', () => {
    const name = 'fix-scroll'
    const claim: Claim = { portBase: 3100, repoPath: '/c', plan: name }
    const { html } = render({ repo: chess([], { claims: [claim] }), plan: name })
    const flow = flowOf(html)
    expect(flow.captions).toEqual(['Build', 'Review', 'Ship'])
    expect(flow.grid).toBe('--flow-cols:3;--flow-rows:3')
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

  it('the start card: a link to the New session page in the desktop app, the desktop note in the browser', () => {
    const repo = bare()
    const desk = cardOf(inDesktop(() => render({ repo, run: rowOf(repo) }).html))
    expect(desk.attrs).not.toHaveProperty('data-calm')
    expect(desk.text).toMatch(/No active plan/)
    expect(primaryIn(desk.html)).toEqual(['New session'])
    expect(elementsIn(desk.html, 'a').map((a) => a.attrs['href'])).toEqual([`#new/${repo.id}`])
    expect(desk.html).not.toMatch(/<form/)

    const web = cardOf(render({ repo, run: rowOf(repo) }).html)
    expect(web.text).toMatch(/Open the desktop app to start a session\./)
    expect(web.html).not.toMatch(/<a |<button/)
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
    // A chat outside the app: its word to copy, and nothing that sends.
    expect(buttonsIn(cardOf(inDesktop(() => render({ repo: outside }).html)).html).map((b) => b.name)).toEqual(['Copy continue', 'Run it yourself'])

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

describe('run flow canvas', () => {
  /** A Sprint column of `states`, then a Ship column. Six steps are too tall to read whole, so the canvas opens on the current step. */
  const sprint = (...states: StepState[]): Stage[] => [
    { key: 'sprint', caption: 'Sprint', steps: states.map((state, i) => ({ key: `w${i}`, label: `Wave ${i}`, detail: 'one line', state })) },
    { key: 'ship', caption: 'Ship', steps: [{ key: 'pr', label: 'Final PR', detail: 'one line', state: 'wait' }] },
  ]
  /** Six steps with step `now` running. */
  const at = (now: number) => sprint(...[0, 1, 2, 3, 4, 5].map((i): StepState => (i < now ? 'done' : i === now ? 'live' : 'wait')))

  /** The width of the canvas, when it isn't as wide as the page's column. */
  let canvasWidth: number | undefined
  /** A page `px` wide that lays the list out as the browser does: 188 by 84 cards, 32 px apart, under a 16 px heading. */
  function laidOut(px: number) {
    canvasWidth = undefined
    const page = measuredPage(px, undefined, (el) => {
      if (canvasWidth !== undefined && el.parentElement?.dataset['slot'] === 'flow-canvas') return new DOMRect(0, 0, canvasWidth, 398)
      const column = el.closest('[data-slot="flow-grid"] > ol > li')
      if (!column || el === column) return undefined
      const x = 220 * [...column.parentElement!.children].indexOf(column)
      return el.matches('li') ? new DOMRect(x, 32 + 116 * [...el.parentElement!.children].indexOf(el), 188, 84) : new DOMRect(x, 0, 188, 16)
    })
    // Reduced motion: the view is there at once.
    const media = window.matchMedia
    vi.spyOn(window, 'matchMedia').mockImplementation((query) => Object.assign(media(query), { matches: query.includes('reduced-motion') }))
    return page
  }

  /** The middle of a step's card in the canvas, and the zoom, from every transform above it. */
  function middleOf(dom: Dom, label: string) {
    const card = [...dom.container.querySelectorAll('[data-slot="canvas-step"]')].find((e) => e.textContent!.startsWith(label))
    expect(card, `${label} in the canvas`).toBeDefined()
    let [x, y, zoom] = [94, 42, 1]
    for (let el = card!.parentElement; el; el = el.parentElement) {
      const [, dx, dy, k] = /translate\((-?[\d.]+)px, ?(-?[\d.]+)px\)(?: scale\(([\d.]+)\))?/.exec(el.style.transform) ?? []
      if (dx === undefined) continue
      const by = Number(k ?? 1)
      ;[x, y, zoom] = [x * by + Number(dx), y * by + Number(dy), zoom * by]
    }
    return { x: Math.round(x), y: Math.round(y), zoom: Math.round(zoom * 100) }
  }
  const flowAt = (now: number) => createElement(Flow, { stages: at(now) })
  const CENTER = { x: 500, y: 199, zoom: 100 }
  const press = (dom: Dom, name: string) => dom.user.click(dom.getByRole('button', { name }))

  it('follows the current step until you move the view, and again after Go to the current step', async () => {
    const page = laidOut(1000)
    const dom = renderDom(flowAt(1))
    expect(middleOf(dom, 'Wave 1')).toEqual(CENTER)
    // A Board refresh that adds steps after the current one: the flow no longer fits, and the view still doesn't move.
    const short = renderDom(createElement(Flow, { stages: sprint('done', 'live') }))
    const before = middleOf(short, 'Wave 0')
    short.rerender(createElement(Flow, { stages: sprint('done', 'live', 'wait', 'wait', 'wait', 'wait') }))
    middleOf(short, 'Wave 5')
    expect(middleOf(short, 'Wave 0')).toEqual(before)
    short.unmount()
    // The next step starts, and the box gets narrower.
    dom.rerender(flowAt(2))
    expect(middleOf(dom, 'Wave 2')).toEqual(CENTER)
    page.to(800)
    expect(middleOf(dom, 'Wave 2')).toEqual({ ...CENTER, x: 400 })
    // Each way to move the view stops the following.
    const canvas = dom.getByRole('group', { name: 'Run flow canvas' })
    const moves = [
      () => { canvas.focus(); return dom.user.keyboard('{ArrowRight}') },
      () => press(dom, 'Zoom in'),
      () => press(dom, 'Fit the whole flow'),
      () => fireEvent.wheel(dom.container.querySelector('[data-slot="canvas-step"]')!, { deltaY: 100, ctrlKey: true, clientX: 10, clientY: 10 }),
    ]
    for (const [i, move] of moves.entries()) {
      const before = middleOf(dom, 'Wave 2')
      await move()
      const moved = middleOf(dom, 'Wave 2')
      expect(moved, `move ${i}`).not.toEqual(before)
      dom.rerender(flowAt(3))
      expect(middleOf(dom, 'Wave 2'), `move ${i}, next step`).toEqual(moved)
      await press(dom, 'Go to the current step')
      expect(middleOf(dom, 'Wave 3'), `move ${i}, back`).toEqual({ ...CENTER, x: 400 })
      dom.rerender(flowAt(2))
      expect(middleOf(dom, 'Wave 2'), `move ${i}, follows`).toEqual({ ...CENTER, x: 400 })
    }
    // The split makes the canvas 320 px wide, and Close gives its width back. Each time the step is in the middle, also
    // after the user moved the view, and the canvas follows again.
    const split = (open?: string): Split => ({ open, title: 'Live', panel: () => null, onOpen: () => {}, onClose: () => {}, onLeave: () => {} })
    const show = (now: number, open?: string) => {
      dom.rerender(createElement(Flow, { stages: at(now), split: split(open) }))
      canvasWidth = open === undefined ? undefined : 318
      page.tell()
    }
    for (const move of [moves[1]!, moves[2]!, async () => {}]) {
      await move()
      show(2, 'a session')
      expect(middleOf(dom, 'Wave 2')).toEqual({ ...CENTER, x: 159 })
      show(3, 'a session')
      expect(middleOf(dom, 'Wave 3')).toEqual({ ...CENTER, x: 159 })
      await move()
      show(2)
      expect(middleOf(dom, 'Wave 2')).toEqual({ ...CENTER, x: 400 })
    }
    // The section stays wide, so the split never folds the flow.
    show(2, 'a session')
    expect(shown(dom)).toMatchObject({ steps: 7, fold: undefined })
  })

  it('a short flow opens whole, and the zoom bar shows and changes the zoom', async () => {
    laidOut(1000)
    // Two columns, 408 px wide and centered.
    const dom = renderDom(createElement(Flow, { stages: sprint('done', 'live') }))
    expect(middleOf(dom, 'Wave 0')).toMatchObject({ x: 296 + 94, zoom: 100 })
    const bar = dom.getByRole('group', { name: 'Zoom' })
    expect(bar.textContent).toBe('100%')
    await press(dom, 'Zoom out')
    expect(bar.textContent).toBe('83%')
    await press(dom, 'Fit the whole flow')
    expect(bar.textContent).toBe('100%')
    expect(middleOf(dom, 'Wave 0')).toMatchObject({ x: 296 + 94, zoom: 100 })
  })

  it('the handle resizes the canvas, and the view keeps what it shows', async () => {
    const page = laidOut(1000)
    pointers()
    let dom = renderDom(flowAt(1))
    const handle = () => handleOf(dom)
    const height = () => handle().getAttribute('aria-valuenow')
    const drag = (by: number, end: 'pointerUp' | 'pointerCancel' = 'pointerUp') => {
      fireEvent.pointerDown(handle(), { button: 0, clientY: 500 })
      fireEvent.pointerMove(handle(), { clientY: 500 + by })
      expect(localStorage.getItem(HEIGHT_KEY), 'saved only at the end').not.toBe(height())
      fireEvent[end](handle(), { clientY: 500 + by })
      expect(localStorage.getItem(HEIGHT_KEY)).toBe(height())
      // The drag is over.
      fireEvent.pointerMove(handle(), { clientY: 0 })
    }
    // Every run starts at 400 px. The current step stays in the middle.
    expect([height(), middleOf(dom, 'Wave 1')]).toEqual(['400', CENTER])
    drag(100)
    expect([height(), middleOf(dom, 'Wave 1')]).toEqual(['500', { ...CENTER, y: 249 }])
    // So tall that the whole flow would fit at more than 75%: the view doesn't jump to it.
    drag(5000, 'pointerCancel')
    expect([height(), middleOf(dom, 'Wave 1')]).toEqual(['600', { ...CENTER, y: 299 }])
    // The taller page gets a scroll bar, which takes 16 px of the width.
    page.to(984)
    expect(middleOf(dom, 'Wave 1')).toEqual({ x: 492, y: 299, zoom: 100 })
    page.to(1000)
    fireEvent.doubleClick(handle())
    expect([height(), localStorage.getItem(HEIGHT_KEY)]).toEqual(['400', '400'])
    handle().focus()
    await dom.user.keyboard('{ArrowUp}')
    expect([height(), localStorage.getItem(HEIGHT_KEY)]).toEqual(['384', '384'])
    // A view that you moved stays.
    await press(dom, 'Zoom in')
    const moved = middleOf(dom, 'Wave 1')
    drag(100)
    expect([height(), middleOf(dom, 'Wave 1')]).toEqual(['484', moved])
    // The next load has the same height.
    dom.unmount()
    dom = renderDom(flowAt(1))
    expect([height(), middleOf(dom, 'Wave 1')]).toEqual(['484', { ...CENTER, y: 241 }])
    dom.unmount()
    // A whole flow stays fitted, also when that makes it smaller than 75%.
    localStorage.clear()
    dom = renderDom(createElement(Flow, { stages: sprint('done', 'done', 'live') }))
    expect(middleOf(dom, 'Wave 2').zoom).toBe(100)
    drag(-200)
    expect(middleOf(dom, 'Wave 2').zoom).toBeLessThan(75)
    // A much narrower window: the canvas chooses again, so the text is readable.
    page.to(600)
    expect(middleOf(dom, 'Wave 2')).toEqual({ x: 300, y: 149, zoom: 100 })
  })

  it('the plain wheel is the page\'s, Ctrl and the wheel is the canvas\'s, and a click does nothing', async () => {
    laidOut(1000)
    const dom = renderDom(flowAt(1))
    expect(middleOf(dom, 'Wave 1')).toEqual(CENTER)
    const card = dom.container.querySelector('[data-slot="canvas-step"]')!
    // `fireEvent` gives false when the page's own answer (scroll, or zoom with Ctrl) was stopped.
    expect(fireEvent.wheel(card, { deltaY: 100 })).toBe(true)
    fireEvent.click(card)
    fireEvent.dblClick(card)
    // A zoom by double-click would take 250 ms.
    await new Promise((done) => setTimeout(done, 300))
    expect(middleOf(dom, 'Wave 1')).toEqual(CENTER)
    expect(fireEvent.wheel(card, { deltaY: 100, ctrlKey: true })).toBe(false)
    expect(middleOf(dom, 'Wave 1').zoom).toBeLessThan(100)
    expect(fireEvent.wheel(dom.getByRole('button', { name: 'Zoom in' }), { deltaY: 100, ctrlKey: true })).toBe(false)
  })
})
