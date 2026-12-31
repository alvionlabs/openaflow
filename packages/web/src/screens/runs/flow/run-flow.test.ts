// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { buildRepoModel, listRuns, runCards, type Board, type BoardRepo, type CardFlow, type CardState, type Claim, type HostedSession, type PrStatus, type RunSummary } from '@openaflow/model'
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
import { cardEdges } from './card-view.ts'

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
const gh = (number: number, state: PrStatus['state'], over: Partial<PrStatus> = {}): PrStatus => ({ number, state, checks: 'pass', checkedAt: NOW, ...over })

function chess(edits: Edit[] = [], extra: Partial<BoardRepo> = {}): BoardRepo {
  const files = loadFixture('chess-web')
  for (const e of edits) e(files)
  return withAppRuns({ id: 'chess', name: 'chess-web', path: '/c', source: 'registered', model: buildRepoModel(files), agents: [], prs: [], claims: [], ...extra })
}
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

/** The flow as a screen reader meets it: the cards of each place on the path. */
function flowOf(html: string) {
  const flow = elementsIn(html, 'section').find((e) => e.attrs['aria-label'] === 'Run flow')
  if (!flow) throw new Error('no flow')
  return { markup: flow.html, slots: partsIn(flow.html, 'flow-slot').map((slot) => partsIn(slot.html, 'flow-card').map((c) => [c.attrs['data-state'], c.text])) }
}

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
const Flow = ({ flow, split }: { flow: CardFlow; split?: Split }) => createElement(RunFlow, { flow, split, canvas: useCanvasHeight(window.localStorage) })

/** The canvas's handle, and what a drag of it needs: jsdom has no pointer capture. */
const handleOf = (dom: Dom) => dom.getByRole('separator', { name: 'Resize the run flow canvas' })
function pointers() {
  vi.stubGlobal('PointerEvent', MouseEvent)
  Object.assign(HTMLElement.prototype, { setPointerCapture: () => {}, hasPointerCapture: () => false })
}

/** What the flow shows: how many cards, how many paths, and its flow summary's button. */
function shown(dom: Dom) {
  const flow = dom.getByRole('region', { name: 'Run flow' })
  return {
    cards: flow.querySelectorAll('[data-slot="flow-card"]').length,
    paths: flow.querySelectorAll('[data-slot="flow-edge"] path').length,
    fold: flow.querySelector('button[aria-expanded]:not([data-slot="canvas-card"])')?.getAttribute('aria-expanded'),
  }
}

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('run flow', () => {
  it("shows the cards of the run's plan in the order of the path, and no action of its own", () => {
    // /pod:code run, T1 pushed and PR #78 open: wave 3 is handed back to you.
    const { html, run } = render({ repo: chess([onlyQueue(), manual, t1Pushed], { prs: [gh(78, 'open')] }) })
    const flow = flowOf(html)
    expect(flow.slots.map((cards) => cards.map(([state]) => state))).toEqual([['skipped'], ['done'], ['done', 'you'], ['wait'], ['wait']])
    // Each card has its label, its state in a word, who does it, and what it says. The engineers are one stack, with their number.
    expect(flow.slots[2]).toEqual([
      ['done', expect.stringMatching(/^Engineer \(done\)\s*, 6\s*Claude /)],
      ['you', 'Merge (needs you) you PR #78 · you merge'],
    ])
    // No Merge button in the flow: the Next step card holds the one Merge for this PR.
    expect(flow.markup).not.toMatch(/<button[^>]*>Merge<|merge-pr-/)
    expect(count(html, /id="merge-pr-78"/)).toBe(1)
    // The wave board link sits in the header's progress row (see its own tests); not in the flow.
    expect(flow.markup).not.toMatch(/Open the wave board/)
    expect(headerOf(html)).toContain(`href="${hashFor(run, 'board')}"`)
  })

  // Wave 3 waits on you: PR #78 is open.
  const handed = chess([onlyQueue(), manual, t1Pushed], { prs: [gh(78, 'open')] })
  const flow = runCards(handed, listRuns(boardOf(handed), NOW).find((r) => r.plan === PLAN)!, NOW)
  /** Research, Plan, the stack of engineers, the wave's Merge, the review, and the final Merge. */
  const CARDS = 6

  it('wide: the whole flow, with no flow summary', () => {
    const whole = { cards: CARDS, fold: undefined }
    // No ResizeObserver, so no measure.
    vi.stubGlobal('ResizeObserver', undefined)
    const none = renderDom(createElement(Flow, { flow }))
    expect(shown(none)).toMatchObject(whole)
    none.unmount()
    // Measured: the whole flow starts at 384 px. A box with no width (not laid out yet) is no measure.
    for (const px of [384, 1120, 0]) {
      const page = measuredPage(px)
      const dom = renderDom(createElement(Flow, { flow }))
      expect(shown(dom), `${px} px`).toMatchObject(whole)
      page.tell()
      expect(shown(dom), `${px} px, told`).toMatchObject(whole)
      dom.unmount()
    }
    // A narrow flow whose box goes away for a moment stays narrow.
    const page = measuredPage(383)
    const dom = renderDom(createElement(Flow, { flow }))
    page.to(0)
    expect(shown(dom).fold).toBe('false')
  })

  it('narrow: the flow summary opens and closes the panel', async () => {
    measuredPage(383)
    const dom = renderDom(createElement(Flow, { flow }))
    const fold = dom.getByRole('button')
    // Folded to its current card, with its sign and its state in words.
    expect(shown(dom)).toMatchObject({ cards: 0, fold: 'false' })
    expect(fold.textContent).toBe('Merge · PR #78 · you merge (needs you), all steps')
    expect(fold.querySelector('svg')).not.toBeNull()
    const press = [() => dom.user.click(fold), () => dom.user.keyboard('{Enter}'), () => dom.user.keyboard(' ')]
    for (const [i, go] of press.entries()) {
      await go()
      expect(shown(dom), `press ${i} opens`).toMatchObject({ cards: CARDS, fold: 'true' })
      // The button names the stock panel, which holds the cards.
      const panel = document.getElementById(fold.getAttribute('aria-controls')!)
      expect(panel?.dataset['slot']).toBe('collapsible-content')
      expect(panel!.querySelectorAll('[data-slot="flow-card"]')).toHaveLength(CARDS)
      expect(document.activeElement).toBe(fold)
      await go()
      expect(shown(dom), `press ${i} closes`).toMatchObject({ cards: 0, fold: 'false' })
      expect(document.activeElement).toBe(fold)
    }
  })

  it('the color of the folded flow, which the flow box never has', async () => {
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
    const line = () => flow().querySelector<HTMLElement>('button[aria-expanded]:not([data-slot="canvas-card"])')
    const toned = [['blocked', 'blocked'], ['needs-you', 'needs-you'], ['running', undefined], ['idle', undefined]] as const
    const look = () => [box()!.className, box()!.dataset['tone']]
    const plain = look()
    for (const [state] of toned) {
      dom.rerender(screen(state))
      expect(look(), state).toEqual(plain)
    }
    // Narrow and folded, no card shows, so the flow summary line has the tone. Opened, neither has it.
    page.to(383)
    for (const [state, tone] of toned) {
      dom.rerender(screen(state))
      expect(line()!.dataset['tone'], state).toBe(tone)
    }
    dom.rerender(screen('needs-you'))
    await dom.user.click(line()!)
    expect([line()!.dataset['tone'], box()!.dataset['tone']]).toEqual([undefined, undefined])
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
    expect(shown(dom)).toMatchObject({ cards: 6, fold: undefined })
    page.to(383)
    expect(shown(dom)).toMatchObject({ cards: 0, fold: 'false' })
    // Opened: narrow again is open, after a wide time too.
    await dom.user.click(foldButton())
    page.to(900)
    page.to(300)
    expect(shown(dom)).toMatchObject({ cards: 6, fold: 'true' })
    // Another run starts folded, and so does this one when you come back.
    dom.rerender(screen('other'))
    expect(fold()).toBe('false')
    dom.rerender(screen('chess'))
    expect(fold()).toBe('false')
    // The canvas's height is one for all runs, and it is saved.
    pointers()
    page.to(900)
    const heights = () => [handleOf(dom).getAttribute('aria-valuenow'), document.getElementById(handleOf(dom).getAttribute('aria-controls')!)!.style.height]
    expect(heights()).toEqual(['500', '500px'])
    fireEvent.pointerDown(handleOf(dom), { button: 0, clientY: 0 })
    fireEvent.pointerMove(handleOf(dom), { clientY: 20 })
    fireEvent.pointerUp(handleOf(dom))
    expect(heights()).toEqual(['520', '520px'])
    dom.rerender(screen('other'))
    expect(heights()).toEqual(['520', '520px'])
    expect(localStorage.getItem(HEIGHT_KEY)).toBe('520')
  })

  it('a resize keeps the flow open when the taller canvas brings a scroll bar that makes the column narrow', () => {
    pointers()
    // 394 px. A canvas over 510 px makes the page scroll, and the bar takes 15 px.
    const bar = () => (Number(document.querySelector('[role="separator"]')?.getAttribute('aria-valuenow')) > 510 ? 15 : 0)
    const page = measuredPage(394, bar)
    const layOut = () => page.to(394 - bar())
    const resizes: [name: string, resize: (dom: Dom) => void, height: string][] = [
      [
        'a drag',
        (dom) => {
          fireEvent.pointerDown(handleOf(dom), { button: 0, clientY: 0 })
          fireEvent.pointerMove(handleOf(dom), { clientY: 20 })
          layOut()
          fireEvent.pointerMove(handleOf(dom), { clientY: 60 })
          fireEvent.pointerUp(handleOf(dom))
        },
        '560',
      ],
      ['a key', (dom) => void fireEvent.keyDown(handleOf(dom), { key: 'ArrowDown' }), '516'],
    ]
    for (const [name, resize, height] of resizes) {
      localStorage.clear()
      const dom = renderDom(createElement(Flow, { flow }))
      expect(shown(dom), name).toMatchObject({ cards: CARDS, fold: undefined })
      resize(dom)
      layOut()
      expect(shown(dom), name).toMatchObject({ cards: CARDS, fold: 'true' })
      expect([handleOf(dom).getAttribute('aria-valuenow'), localStorage.getItem(HEIGHT_KEY)], name).toEqual([height, height])
      // Back to 500 px: the bar goes, and the flow is still open.
      fireEvent.doubleClick(handleOf(dom))
      layOut()
      expect(shown(dom).cards, `${name}, reset`).toBe(CARDS)
      dom.unmount()
      layOut()
    }
  })

  it('the scroll bar that the open flow brings does not make it open and fold in a loop', () => {
    // 390 px with no scroll bar. The whole flow makes the page scroll, and the bar takes 15 px of the flow.
    let dom: Dom | undefined
    const bar = () => (dom && shown(dom).cards > 0 ? 15 : 0)
    const page = measuredPage(390, bar)
    dom = renderDom(createElement(Flow, { flow }))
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
    dom = renderDom(createElement(Flow, { flow }))
    expect(shown(dom).fold).toBe('false')
    long.to(384)
    expect(shown(dom).fold).toBeUndefined()
  })

  it('the canvas is there once the flow is open', async () => {
    const page = measuredPage(300)
    // What React Flow reads when it measures a card, and jsdom lacks.
    for (const side of ['offsetWidth', 'offsetHeight'] as const) vi.spyOn(HTMLElement.prototype, side, 'get').mockReturnValue(188)
    vi.stubGlobal('DOMMatrixReadOnly', class { m22 = 1 })
    const dom = renderDom(createElement(Flow, { flow }))
    expect(shown(dom).paths).toBe(0)
    await dom.user.click(dom.getByRole('button'))
    const paths = 2 * cardEdges(flow).length
    expect(shown(dom).paths).toBe(paths)
    // It then measures them. The edges stay.
    page.tell()
    expect(shown(dom).paths).toBe(paths)
  })

  it('a one-off run shows its own path above the Next step card, with no wave board link', () => {
    const name = 'fix-scroll'
    const claim: Claim = { portBase: 3100, repoPath: '/c', plan: name }
    const engineer = { id: 'e1', session: 's', type: 'pod:engineer', tokens: 0, ended: false, branch: name, startedAt: NOW - 10 * 60_000, lastAt: NOW - 60_000 }
    const { html } = render({ repo: chess([], { claims: [claim], agents: [engineer] }), plan: name })
    const flow = flowOf(html)
    expect(flow.slots.map((cards) => cards.map(([state]) => state))).toEqual([['live'], ['wait'], ['wait']])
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
    expect(desk.text).toMatch(/Claude may wait for you in the terminal/)
    expect(desk.text).toMatch(/It may ask you to trust this folder or to sign in\. The app never answers for you\./)
    expect(desk.text).toMatch(/Needs you/)
    expect(primaryIn(desk.html)).toEqual(['Open terminal'])

    const web = cardOf(render({ repo, run: rowOf(repo) }).html)
    expect(web.text).toMatch(/Open the desktop app to use the terminal\./)
    expect(web.html).not.toMatch(/<button/)
  })

  it('the running card: Open terminal in the desktop app, the desktop note in the browser', () => {
    for (const state of ['starting', 'live'] as const) {
      const repo = bare({ hosted: [session({ state, startedAt: NOW, prompted: false })] })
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
  /** One slot with a card for each state, then a Ship slot. Seven cards are too high to read whole, so the canvas opens on the current one. */
  const tall = (...states: CardState[]): CardFlow => {
    const card = (label: string, state: CardState) => ({ key: label, label, who: { icon: 'claude' as const, name: 'Claude' }, state, detail: 'one line' })
    return { slots: [{ key: 'build', cards: states.map((state, i) => card(`Card ${i}`, state)) }, { key: 'ship', cards: [card('Ship', 'wait')] }] }
  }
  /** Seven cards with card `now` running. An unknown one never goes on a stack. */
  const at = (now: number) => tall(...[0, 1, 2, 3, 4, 5, 6].map((i): CardState => (i < now ? 'unknown' : i === now ? 'live' : 'wait')))

  /** The width of the canvas, when it isn't as wide as the page's column. */
  let canvasWidth: number | undefined
  /** A page `px` wide that lays the list out as the browser does: 188 by 84 cards, 10 px apart, and each slot centered on one line. */
  function laidOut(px: number) {
    canvasWidth = undefined
    const page = measuredPage(px, undefined, (el) => {
      if (canvasWidth !== undefined && el.parentElement?.dataset['slot'] === 'flow-canvas') return new DOMRect(0, 0, canvasWidth, 498)
      const heightOf = (slot: Element) => 94 * slot.querySelectorAll('[data-slot="flow-card"]').length - 10
      const highest = (path: Element) => Math.max(...[...path.children].map(heightOf))
      // The list is as high as its highest slot.
      const path = el.querySelector(':scope > ol > [data-slot="flow-slot"]')?.parentElement
      if (path) return new DOMRect(0, 0, 232 * path.children.length - 44, highest(path))
      if (el.getAttribute('data-slot') !== 'flow-card') return undefined
      const slot = el.closest('[data-slot="flow-slot"]')!
      const top = (highest(slot.parentElement!) - heightOf(slot)) / 2
      return new DOMRect(232 * [...slot.parentElement!.children].indexOf(slot), top + 94 * [...slot.querySelectorAll('[data-slot="flow-card"]')].indexOf(el), 188, 84)
    })
    // Reduced motion: the view is there at once.
    const media = window.matchMedia
    vi.spyOn(window, 'matchMedia').mockImplementation((query) => Object.assign(media(query), { matches: query.includes('reduced-motion') }))
    return page
  }

  /** The middle of a card in the canvas, and the zoom, from every transform above it. */
  function middleOf(dom: Dom, label: string) {
    const card = [...dom.container.querySelectorAll('[data-slot="canvas-card"]')].find((e) => e.textContent!.startsWith(label))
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
  const flowAt = (now: number) => createElement(Flow, { flow: at(now) })
  const CENTER = { x: 500, y: 249, zoom: 100 }
  const press = (dom: Dom, name: string) => dom.user.click(dom.getByRole('button', { name }))

  it('follows the current step until you move the view, and again after Go to the current step', async () => {
    const page = laidOut(1000)
    const dom = renderDom(flowAt(1))
    expect(middleOf(dom, 'Card 1')).toEqual(CENTER)
    // A Board refresh that adds a card: the ones on the line stay where they are, and the view doesn't move.
    const withBack = (flow: CardFlow) => createElement(Flow, { flow: { ...flow, back: { from: 'ship', to: 'build', rest: 'again' } } })
    const short = renderDom(withBack(tall('live')))
    const before = middleOf(short, 'Ship')
    short.rerender(withBack(tall('live', 'live')))
    middleOf(short, 'Card 1')
    expect(middleOf(short, 'Ship')).toEqual(before)
    // With more than the box holds, the whole flow is in view again, or the current card once the text would be too small.
    short.rerender(withBack(tall('live', 'live', 'live', 'live', 'live')))
    for (const name of ['Card 0', 'Card 4']) {
      const { y, zoom } = middleOf(short, name)
      expect([y - 0.42 * zoom >= 0, y + 0.42 * zoom <= 498, zoom < 100], name).toEqual([true, true, true])
    }
    short.rerender(withBack(at(0)))
    expect(middleOf(short, 'Card 0')).toEqual(CENTER)
    // A view that you moved stays.
    fireEvent.wheel(short.container.querySelector('[data-slot="canvas-card"]')!, { deltaY: -100, ctrlKey: true, clientX: 10, clientY: 10 })
    const own = middleOf(short, 'Ship')
    short.rerender(withBack(tall('live')))
    short.rerender(withBack(at(0)))
    expect(middleOf(short, 'Ship')).toEqual(own)
    short.unmount()
    // The next step starts, and the box gets narrower.
    dom.rerender(flowAt(2))
    expect(middleOf(dom, 'Card 2')).toEqual(CENTER)
    page.to(800)
    expect(middleOf(dom, 'Card 2')).toEqual({ ...CENTER, x: 400 })
    // Each way to move the view stops the following.
    const canvas = dom.getByRole('group', { name: 'Run flow canvas' })
    const moves = [
      () => { canvas.focus(); return dom.user.keyboard('{ArrowRight}') },
      () => press(dom, 'Zoom in'),
      () => press(dom, 'Fit the whole flow'),
      () => fireEvent.wheel(dom.container.querySelector('[data-slot="canvas-card"]')!, { deltaY: 100, ctrlKey: true, clientX: 10, clientY: 10 }),
    ]
    for (const [i, move] of moves.entries()) {
      const before = middleOf(dom, 'Card 2')
      await move()
      const moved = middleOf(dom, 'Card 2')
      expect(moved, `move ${i}`).not.toEqual(before)
      dom.rerender(flowAt(3))
      expect(middleOf(dom, 'Card 2'), `move ${i}, next step`).toEqual(moved)
      await press(dom, 'Go to the current step')
      expect(middleOf(dom, 'Card 3'), `move ${i}, back`).toEqual({ ...CENTER, x: 400 })
      dom.rerender(flowAt(2))
      expect(middleOf(dom, 'Card 2'), `move ${i}, follows`).toEqual({ ...CENTER, x: 400 })
    }
    // The split makes the canvas 320 px wide, and Close gives its width back. Each time the step is in the middle, also
    // after the user moved the view, and the canvas follows again.
    const split = (open: boolean): Split => ({ open, sessions: new Map(), card: undefined, title: 'Live', closeLabel: 'Close', panel: () => null, closes: () => false, onOpen: () => {}, onClose: () => {}, onLeave: () => {} })
    const show = (now: number, open = false) => {
      dom.rerender(createElement(Flow, { flow: at(now), split: split(open) }))
      canvasWidth = open ? 318 : undefined
      page.tell()
    }
    for (const move of [moves[1]!, moves[2]!, async () => {}]) {
      await move()
      show(2, true)
      expect(middleOf(dom, 'Card 2')).toEqual({ ...CENTER, x: 159 })
      show(3, true)
      expect(middleOf(dom, 'Card 3')).toEqual({ ...CENTER, x: 159 })
      await move()
      show(2)
      expect(middleOf(dom, 'Card 2')).toEqual({ ...CENTER, x: 400 })
    }
    // The section stays wide, so the split never folds the flow.
    show(2, true)
    expect(shown(dom)).toMatchObject({ cards: 8, fold: undefined })
  })

  it('a short flow opens whole, and the zoom bar shows and changes the zoom', async () => {
    laidOut(1000)
    // Two slots, 420 px wide and centered, and 12 px of background at the left.
    const dom = renderDom(createElement(Flow, { flow: tall('unknown', 'live') }))
    expect(middleOf(dom, 'Card 0')).toMatchObject({ x: 296 + 94, zoom: 100 })
    const bar = dom.getByRole('group', { name: 'Zoom' })
    expect(bar.textContent).toBe('100%')
    await press(dom, 'Zoom out')
    expect(bar.textContent).toBe('83%')
    await press(dom, 'Fit the whole flow')
    expect(bar.textContent).toBe('100%')
    expect(middleOf(dom, 'Card 0')).toMatchObject({ x: 296 + 94, zoom: 100 })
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
    // Every run starts at 500 px. The current step stays in the middle.
    expect([height(), middleOf(dom, 'Card 1')]).toEqual(['500', CENTER])
    drag(-100)
    expect([height(), middleOf(dom, 'Card 1')]).toEqual(['400', { ...CENTER, y: 199 }])
    // So tall that the whole flow would fit at more than 75%: the view doesn't jump to it.
    drag(5000, 'pointerCancel')
    expect([height(), middleOf(dom, 'Card 1')]).toEqual(['600', { ...CENTER, y: 299 }])
    // The taller page gets a scroll bar, which takes 16 px of the width.
    page.to(984)
    expect(middleOf(dom, 'Card 1')).toEqual({ x: 492, y: 299, zoom: 100 })
    page.to(1000)
    fireEvent.doubleClick(handle())
    expect([height(), localStorage.getItem(HEIGHT_KEY)]).toEqual(['500', '500'])
    handle().focus()
    await dom.user.keyboard('{ArrowUp}')
    expect([height(), localStorage.getItem(HEIGHT_KEY)]).toEqual(['484', '484'])
    // A view that you moved stays.
    await press(dom, 'Zoom in')
    const moved = middleOf(dom, 'Card 1')
    drag(-100)
    expect([height(), middleOf(dom, 'Card 1')]).toEqual(['384', moved])
    // The next load has the same height.
    dom.unmount()
    dom = renderDom(flowAt(1))
    expect([height(), middleOf(dom, 'Card 1')]).toEqual(['384', { ...CENTER, y: 191 }])
    dom.unmount()
    // A whole flow stays fitted, also when that makes it smaller than 75%.
    localStorage.clear()
    dom = renderDom(createElement(Flow, { flow: tall('unknown', 'unknown', 'live', 'wait') }))
    expect(middleOf(dom, 'Card 2').zoom).toBeGreaterThan(75)
    drag(-200)
    expect(middleOf(dom, 'Card 2').zoom).toBeLessThan(75)
    // A much narrower window: the canvas chooses again, so the text is readable.
    page.to(600)
    expect(middleOf(dom, 'Card 2')).toEqual({ x: 300, y: 149, zoom: 100 })
  })

  it('the plain wheel is the page\'s, Ctrl and the wheel is the canvas\'s, and a click does nothing', async () => {
    laidOut(1000)
    const dom = renderDom(flowAt(1))
    expect(middleOf(dom, 'Card 1')).toEqual(CENTER)
    const card = dom.container.querySelector('[data-slot="canvas-card"]')!
    // `fireEvent` gives false when the page's own answer (scroll, or zoom with Ctrl) was stopped.
    expect(fireEvent.wheel(card, { deltaY: 100 })).toBe(true)
    fireEvent.click(card)
    fireEvent.dblClick(card)
    // A zoom by double-click would take 250 ms.
    await new Promise((done) => setTimeout(done, 300))
    expect(middleOf(dom, 'Card 1')).toEqual(CENTER)
    expect(fireEvent.wheel(card, { deltaY: 100, ctrlKey: true })).toBe(false)
    expect(middleOf(dom, 'Card 1').zoom).toBeLessThan(100)
    expect(fireEvent.wheel(dom.getByRole('button', { name: 'Zoom in' }), { deltaY: 100, ctrlKey: true })).toBe(false)
  })
})
