// @vitest-environment jsdom
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { act, cleanup, fireEvent, renderHook, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { buildRepoModel, listRows, listRuns, type AgentRun, type Board, type BoardRepo, type Claim, type HostedSession, type PrStatus, type RunSummary, type SavedRun } from '@openaflow/model'
import { createElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { loadFixture, withAppRuns, withAppSession } from '@openaflow/model/testing'
import { renderDom, type Dom } from '../../../test/dom.ts'
import { buttonsIn, elementsIn, partIn, partsIn, primaryIn, statusesIn, tabsIn, type Element as Part } from '../../../test/markup.ts'
import { Button, buttonVariants } from '../../components/ui/Button.tsx'
import { Tabs, TabsList, TabsTrigger } from '../../components/ui/Tabs.tsx'
import type { StreamState } from '../../board-stream.ts'
import { requestTab } from '../../open-tab.ts'
import { hashFor, type View } from '../../selection.ts'
import { MENU_TRIGGER_ID } from './header/HeaderMenu.tsx'
import { overlayView } from './header/host-banner.ts'
import { QuitOverlay } from './header/QuitOverlay.tsx'
import { confirmView, moreButtonId, removeTarget } from './repo-actions/remove-flow.ts'
import { RunsScreen } from './RunsScreen.tsx'
import { TYPED } from './sessions/new-session-flow.ts'
import type { TabStorage } from './tab-memory.ts'
import { useOpenTab } from './use-open-tab.ts'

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
const gh = (number: number, state: PrStatus['state'], over: Partial<PrStatus> = {}): PrStatus => ({ number, state, checks: 'pass', checkedAt: NOW, ...over })

function chess(edits: Edit[] = [], extra: Partial<BoardRepo> = {}): BoardRepo {
  const files = loadFixture('chess-web')
  for (const e of edits) e(files)
  return withAppRuns({ id: 'chess', name: 'chess-web', path: '/c', source: 'registered', model: buildRepoModel(files), agents: [], prs: [], claims: [], ...extra })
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

/** The main column's own markup. */
const mainOf = (html: string) => tagIn(html, 'main').html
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

describe('runs screen', () => {
  it('card then closed tabs', () => {
    // Its session ended, so the terminal's own line under the card doesn't say `Live`.
    const { html } = render({ repo: withAppSession(chess([onlyQueue(), manual, t1Pushed], { prs: [gh(78, 'open')], hosted: [] }), PLAN, { state: 'ended' }) })
    const card = cardOf(html)
    // The card: Merge as its one primary button, the only one in the main column.
    expect(primaryIn(mainOf(html))).toEqual(['Merge'])
    expect(primaryIn(card.html)).toEqual(['Merge'])
    expect(buttonsIn(card.html).map((b) => b.attrs['id'])).toEqual(['merge-pr-78'])
    expect(card.text).toMatch(/Merge PR #78/)
    expect(statusesIn(card.html)).toEqual([{ word: 'Needs you', tone: 's-you' }])
    // The header (with its progress strip and wave), then the flow, then the card.
    expect(html.indexOf('<header')).toBeGreaterThan(-1)
    expect(html.indexOf('<header')).toBeLessThan(html.indexOf('aria-label="Run flow"'))
    expect(html.indexOf('aria-label="Run flow"')).toBeLessThan(html.indexOf('data-slot="next-step"'))
    expect(elementsIn(headerOf(html), 'span').filter((e) => e.attrs['role'] === 'img').map((e) => e.attrs['aria-label'])).toEqual([expect.stringMatching(/^\d+ of \d+ steps done$/)])
    expect(text(headerOf(html))).toMatch(/Wave 3 of 3/)
    // Tabs follow the card, all closed, with no panel. The flow replaced the Plan tab.
    expect(html.indexOf('role="tablist"')).toBeGreaterThan(html.indexOf('data-slot="next-step"'))
    const tabs = tabsIn(html)
    expect(tabs.map((t) => t.label.replace(/ \d+$/, ''))).toEqual(['Waiting', 'Log', 'Files'])
    expect(tabs.every((t) => !t.open)).toBe(true)
    expect(html).not.toMatch(/role="tabpanel"/)
    // What still runs in the background has a line of its own on the card.
    const left = render({ repo: withAppSession(chess([onlyQueue(), manual, t1Pushed], { prs: [gh(78, 'open')], hosted: [] }), PLAN, { turn: { state: 'ended', why: 'done', at: 1, shells: 1 } }) })
    expect(cardOf(left.html).text).toMatch(/Still running: 1 background command/)
    // No `live` chip anywhere.
    expect(text(html)).not.toMatch(/\blive\b/i)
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
    expect(primaryIn(card.html)).toEqual(['Answer'])
    expect(card.html).not.toMatch(/>Merge</)
    expect(statusesIn(card.html)).toEqual([{ word: 'Blocked', tone: 's-bad' }])
    // The PR is the one other item.
    expect(tabsIn(html)[0]!.label).toBe('Waiting 1')
  })

  it('nothing to do', () => {
    const { html } = render({ repo: chess([onlyQueue()]) })
    const card = cardOf(html)
    expect(card.attrs).toHaveProperty('data-calm')
    expect(card.text).toMatch(/Nothing to do/)
    expect(card.html).not.toMatch(/<button/)
    expect(tabsIn(html)[0]!.label).toBe('Waiting 0')
  })

  it('remembered tab', () => {
    // A `plan` stored before the Plan tab went away opens nothing.
    const plan = render({ repo: chess([onlyQueue()]), tab: 'plan' })
    expect(tabsIn(plan.html).map((t) => t.label.replace(/ \d+$/, ''))).toEqual(['Waiting', 'Log', 'Files'])
    expect(tabsIn(plan.html).every((t) => !t.open)).toBe(true)
    expect(plan.html).not.toMatch(/role="tabpanel"/)
    // A stored waiting tab opens the Waiting panel.
    expect(render({ repo: chess([onlyQueue()]), tab: 'waiting' }).html).toMatch(/Nothing else waits on you\./)

    // A plan-less row: the same two tabs, no flow, and the stored plan shows nothing.
    const row: RunSummary = { repoId: 'chess', repo: 'chess-web', where: 'no active plan', state: 'idle' }
    const bare = render({ repo: chess(), run: row, tab: 'plan' })
    expect(tabsIn(bare.html).map((t) => t.label.replace(/ \d+$/, ''))).toEqual(['Waiting', 'Log'])
    expect(bare.html).not.toMatch(/role="tabpanel"/)
    expect(bare.html).not.toMatch(/aria-label="Run flow"/)

    // The agent view shows Log, whatever is stored.
    const name = 'fix-scroll'
    const claim: Claim = { portBase: 3100, repoPath: '/c', plan: name }
    const fix = render({ repo: chess([], { claims: [claim] }), plan: name, view: 'agent', agent: 'f1', tab: 'plan' })
    expect(tabsIn(fix.html).find((t) => t.label === 'Log')?.open).toBe(true)
    expect(fix.html).toMatch(/aria-label="Action log"/)
    expect(tabsIn(fix.html).map((t) => t.label.replace(/ \d+$/, ''))).toEqual(['Waiting', 'Log'])

    // A stored Files tab opens the Files panel on a plan run: the plan doc is always a file. On a plan-less
    // row or a one-off run it reads closed.
    const files = render({ repo: chess([onlyQueue()]), tab: 'files' })
    expect(tabsIn(files.html).find((t) => t.label === 'Files')?.open).toBe(true)
    expect(elementsIn(files.html, 'a').filter((a) => a.attrs['href'] === '#/chess/sparring-ladder/file/plans%2Fsparring-ladder.md')).toHaveLength(1)
    const noFiles = render({ repo: chess(), run: row, tab: 'files' }).html
    expect(tabsIn(noFiles).every((t) => !t.open)).toBe(true)
    expect(noFiles).not.toMatch(/role="tabpanel"/)
    expect(tabsIn(render({ repo: chess([], { claims: [claim] }), plan: name, tab: 'files' }).html).some((t) => t.label === 'Files')).toBe(false)
  })

  it('the quit overlay names what ends, as one running status', () => {
    const html = renderToStaticMarkup(createElement(QuitOverlay, { count: 2 }))
    expect(statusesIn(html)).toEqual([{ word: overlayView(2)!.text, tone: 's-run' }])
  })

  it('wave board view', () => {
    const { html, run } = render({ repo: chess(), view: 'board', tab: 'log' })
    expect(html).toMatch(/aria-label="Wave board/)
    expect(elementsIn(html, 'a').find((a) => a.text === 'Back to the run')!.attrs['href']).toBe(hashFor(run))
    expect(headerOf(html)).not.toBe('')
    expect(partsIn(html, 'next-step')).toEqual([])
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
/** What a new Board changes on the page. */
const pick = ({ board, runs, selected }: ScreenProps) => ({ board, runs, selected })
const screenOf = (props: ScreenProps) => createElement(RunsScreen, props)
const focused = () => document.activeElement
/** Whether `a` comes before `b` in the page. */
const before = (a: Element, b: Element) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0
/** The open tab's name without its count, or undefined with all tabs closed. */
const openTab = (dom: Dom) => dom.queryByRole('tab', { selected: true })?.textContent?.replace(/\s*\d+$/, '')
const tabNamed = (dom: Dom, name: string) => dom.getByRole('tab', { name: new RegExp(`^${name}`) })

describe('the step button on the page', () => {
  const at = NOW - 5 * 60_000
  const other = 'task-scroll'
  /** The plan stopped at a merged wave, a task run beside it, and more of the plan's queue. */
  const stopped = (...queue: string[]) =>
    withAppSession(
      withAppSession({ ...chess([onlyQueue(...queue), manual, t1Pushed], { prs: [gh(78, 'merged')], claims: [{ portBase: 3100, repoPath: '/c', plan: other }] }), hosted: undefined }, PLAN, {
        turn: { state: 'ended', why: 'done', at },
      }),
      other,
    )

  it('one press posts once, its answer stays on its own run, and a sent word joins the list', async () => {
    const calls: { path: string; body: unknown; answer(body: object): void }[] = []
    ;(window as { openaflow?: unknown }).openaflow = {
      connectTerminals: async () => {},
      request: ({ path, body }: { path: string; body?: string }) => new Promise((resolve) => calls.push({ path, body: body && JSON.parse(body), answer: (b) => resolve({ status: 200, body: JSON.stringify(b) }) })),
      events: () => () => {},
    }
    try {
      const props = propsOf([stopped()])
      const elsewhere = { ...props, selected: props.runs.find((r) => r.plan === other)! }
      const dom = renderDom(screenOf(props))
      const card = () => within(dom.container.querySelector<HTMLElement>('[data-slot="next-step"]')!)
      await dom.user.dblClick(card().getByRole('button', { name: 'Continue' }))
      expect(calls.map(({ path, body }) => ({ path, body }))).toEqual([{ path: '/api/actions/send', body: { repoId: 'chess', run: PLAN, word: 'continue', key: 'wave-merged:78' } }])
      expect((card().getByRole('button', { name: 'Sending…' }) as HTMLButtonElement).disabled).toBe(true)
      // Away before the answer: it shows on neither run.
      dom.rerender(screenOf(elsewhere))
      await act(async () => calls[0]!.answer({ outcome: 'blocked', reason: 'draft', logged: true }))
      expect(dom.container.textContent).not.toContain('input box')
      dom.rerender(screenOf(props))
      expect(dom.container.textContent).not.toContain('input box')
      // The next press: blocked says why, then a sent word joins the list and keeps the button off.
      await dom.user.click(card().getByRole('button', { name: 'Continue' }))
      await act(async () => calls[1]!.answer({ outcome: 'blocked', reason: 'draft', logged: true }))
      expect(card().getByRole('alert').textContent).toContain('input box')
      await dom.user.click(card().getByRole('button', { name: 'Continue' }))
      expect(card().queryByRole('alert')).toBeNull()
      await act(async () => calls[2]!.answer({ outcome: 'sent', logged: true }))
      expect(within(card().getByRole('list', { name: 'What happened' })).getByText(/^Sent continue/)).toBeTruthy()
      expect((card().getByRole('button', { name: 'Continue' }) as HTMLButtonElement).disabled).toBe(true)
      expect(calls).toHaveLength(3)
      // Away and back: the list started anew.
      dom.rerender(screenOf(elsewhere))
      dom.rerender(screenOf(props))
      expect(card().queryByRole('list', { name: 'What happened' })).toBeNull()
    } finally {
      delete (window as { openaflow?: unknown }).openaflow
    }
  })

  it('half-typed text that holds Auto-continue shows on the card', () => {
    const props = propsOf([stopped()])
    const at = (blocked: object) => cardOf(renderToStaticMarkup(screenOf({ ...props, board: { ...props.board!, autoContinue: [{ repoId: 'chess', run: PLAN, ...blocked }] } }))).text
    expect(at({ blocked: 'draft' })).toContain('Auto-continue waits')
    expect(at({})).not.toContain('Auto-continue waits')
  })
})

const OLD = '1a1a1a1a-1a1a-4a1a-8a1a-1a1a1a1a1a1a'
const NEWER = '2b2b2b2b-2b2b-4b2b-8b2b-2b2b2b2b2b2b'
const STOPPED_AT = NOW - 5 * 60_000
const done = (t: number) => ({ state: 'ended' as const, why: 'done' as const, at: t })
/** Two open sessions on the run. The older one touched the run last, so the card talks about it. */
const twoSessions = (edits: Edit[], over: Partial<HostedSession>, extra: Partial<BoardRepo> = {}) => {
  const session = (marker: string, startedAt: number, touched: number) => ({ marker, sessionId: marker, sessions: [marker], startedAt, plans: [{ slug: PLAN, at: touched }], turn: done(touched) })
  const first = withAppSession({ ...chess([onlyQueue(), ...edits], extra), hosted: undefined }, PLAN, { ...session(OLD, STOPPED_AT - 9000, STOPPED_AT), ...over })
  return withAppSession(first, PLAN, session(NEWER, STOPPED_AT - 6000, STOPPED_AT - 5000))
}
/** The sessions that a terminal attached, in order: the host's side of the page's one link, which lasts for the page's life. */
const attached: string[] = []
const port = { onmessage: null, postMessage: (m: { type: string; id: string; data?: string }) => {
  if (m.type === 'attach') attached.push(m.id)
  if (m.type === 'input') typed.push(m.data!)
} }
/** The keys that reached a session, in order. */
const typed: string[] = []
/** What the page scrolled to, in order, as `data-slot`s. */
const scrolled: (string | null)[] = []
/** The server's answer for an agent's log: one tool call, which names the agent. */
const timelineOf = (path: string) => {
  const agentId = path.split('/').at(-2)!
  return JSON.stringify({ agentId, events: [{ at: 0, tool: 'Read', summary: `Read ${agentId}.ts` }], total: 1, tests: { testFiles: 0, runs: 0, failedRuns: 0 } })
}
/** The desktop app's bridge on a page `px` wide, or with no layout. Answers the requests that the page posts. */
function desktopApp(px?: number) {
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
  if (px !== undefined) vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(() => new DOMRect(0, 0, px, 40))
  attached.length = 0
  typed.length = 0
  scrolled.length = 0
  // jsdom has no layout, and no scrollIntoView.
  Element.prototype.scrollIntoView = function (this: Element) { scrolled.push(this.getAttribute('data-slot')) }
  const posts: { path: string; body: unknown }[] = []
  ;(window as { openaflow?: unknown }).openaflow = {
    connectTerminals: async () => void window.dispatchEvent(Object.assign(new Event('message'), { source: window, data: { type: 'openaflow:terminal-port' }, ports: [port] })),
    request: ({ path, body }: { path: string; body?: string }) => {
      if (path.endsWith('/timeline')) return Promise.resolve({ status: 200, body: timelineOf(path) })
      posts.push({ path, body: body && JSON.parse(body) })
      return new Promise(() => {})
    },
    events: () => () => {},
  }
  return posts
}
function leaveDesktopApp() {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  delete (window as { openaflow?: unknown }).openaflow
  delete (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView
}
/** The page of `repo` in the desktop app, and the page of another run beside it. */
function openRun(repo: BoardRepo, px?: number) {
  const posts = desktopApp(px)
  const task = { portBase: 3100, repoPath: '/c', plan: 'task-scroll' }
  const props = propsOf([withAppSession({ ...repo, claims: [task] }, task.plan)])
  const dom = renderDom(screenOf(props))
  const press = async (name: string) => dom.user.click(dom.getAllByRole('button', { name }).at(-1)!)
  const shows = (marker: string) => dom.waitFor(() => expect(attached.at(-1)).toBe(marker))
  return { dom, props, posts, press, shows, other: { ...props, selected: props.runs.find((r) => r.plan === task.plan)! } }
}

describe('Open terminal opens the session that the card talks about', () => {
  const trouble = { sendTrouble: [{ run: PLAN, marker: OLD, at: STOPPED_AT, word: 'continue' as const, outcome: 'left' as const }] }
  const cases: [string, string, BoardRepo, 'terminal-panel'?][] = [
    ['send', 'Autopilot stopped at its limit', twoSessions([], {})],
    ['send of a reply', 'Send continue', twoSessions([manual, t1Pushed], {}, { prs: [gh(78, 'merged')] })],
    ['resume', "This run's Claude session has ended", twoSessions([], { state: 'ended', resume: 'ok' }), 'terminal-panel'],
    ['trouble', "The reply isn't sent yet", twoSessions([], {}, trouble)],
    ['stop', 'Claude waits for you in the terminal', twoSessions([manual], {})],
    ['question', 'Claude waits for you in the terminal', twoSessions([], { turn: { state: 'asks', at: STOPPED_AT } })],
  ]
  const BLOCKED = entry('BLOCKED', 'engineer → human', 'sprint: ladder · slice: T1', 'Pick a rates file.')
  afterEach(leaveDesktopApp)

  // Beside the flow when an orange step has the session, else in its tab.
  it.each(cases)('%s', async (_name, title, repo, tab?: 'terminal-panel') => {
    const place = tab ?? 'flow-split'
    const { dom, props, press, shows, other } = openRun(repo)
    expect(dom.getByRole('heading', { level: 2, name: title })).toBeTruthy()
    await press('Open terminal')
    await shows(OLD)
    // It can be out of the window: the press brings it into view, an ended session's too. Only the press does.
    await dom.waitFor(() => expect(scrolled).toEqual([place]))
    expect(openTab(dom)).toBe(place === 'terminal-panel' ? 'Terminal' : undefined)
    // It stays on the next Board, until the user leaves the run.
    dom.rerender(screenOf({ ...props, now: NOW + 1000 }))
    dom.rerender(screenOf(other))
    // Leaving the run closes the terminal beside the flow. The open tab stays open, on the other run's own session.
    if (place === 'terminal-panel') await shows('mark-task-scroll')
    else expect(dom.container.querySelector('[data-slot="term"]')).toBeNull()
    expect(scrolled).toEqual([place])
    dom.rerender(screenOf(props))
    if (openTab(dom) === undefined) await dom.user.click(tabNamed(dom, 'Terminal'))
    await shows(NEWER)
  })

  it("a session on a repo's page stays there when it gets a run, also stopped and resumed, until the user leaves", async () => {
    const { dom, props, shows, other } = openRun(chess([], { hosted: undefined }))
    const s = { ...props.board!.repos[0]!.hosted![0]!, marker: OLD, sessionId: OLD, liveSession: OLD, sessions: [OLD], plans: [], skill: 'plain' as const, state: 'live' as const }
    const talk = { id: 'r1', kind: 'talk' as const, name: 'why is it slow', startedAt: NOW, sessions: [OLD] }
    const at = (hosted: HostedSession[], saved: SavedRun[] = []) => {
      const p = propsOf([{ ...props.board!.repos[0]!, claims: [], refs: [], hosted, saved }])
      return { ...p, selected: listRows(p.board!, NOW).find((r) => r.plan === undefined && r.id === undefined)! }
    }
    dom.rerender(screenOf(at([s])))
    await dom.user.click(tabNamed(dom, 'Terminal'))
    await shows(OLD)
    const term = dom.container.querySelector('[data-slot="term"]')
    attached.length = 0
    const above = () => [dom.container.querySelector('[data-slot="next-step"]')!.textContent, dom.container.querySelector('main header')?.textContent]
    const before = above()
    dom.rerender(screenOf(at([s], [talk])))
    // Nothing above the terminal changes either, so it stays in its place.
    expect(above()).toEqual(before)
    expect(dom.container.querySelector('[data-slot="term"]')).toBe(term)
    expect(attached).toEqual([])
    // It stops: the bar names its run, and not `In no run`.
    dom.rerender(screenOf(at([{ ...s, state: 'ended', resume: 'ok' }], [talk])))
    expect(dom.container.querySelector('[data-slot="stop-bar"]')!.textContent).toContain('why is it slow')
    // Resumed, it goes on here in its new terminal.
    dom.rerender(screenOf(at([{ ...s, marker: NEWER, sessions: [OLD] }], [{ ...talk, sessions: [NEWER] }])))
    await shows(NEWER)
    dom.rerender(screenOf(other))
    dom.rerender(screenOf(at([{ ...s, marker: NEWER }], [{ ...talk, sessions: [NEWER] }])))
    expect(dom.queryByRole('tab', { name: 'Terminal' })).toBeNull()
  })

  it('a row of the Waiting tab opens its own session too', async () => {
    const { dom, press, shows } = openRun(twoSessions([onlyQueue(BLOCKED)], {}, trouble))
    await dom.user.click(tabNamed(dom, 'Waiting'))
    await press('Open terminal')
    await shows(OLD)
  })

  it('the tab acts on the session it shows, and moves on once that one is gone', async () => {
    const repo = cases[2]![2]
    const { dom, posts, press, shows } = openRun(repo)
    await press('Open terminal')
    await shows(OLD)
    await press('Resume')
    expect(posts).toEqual([{ path: '/api/actions/resume-session', body: { repoId: 'chess', marker: OLD } }])
    dom.rerender(screenOf(propsOf([{ ...repo, hosted: repo.hosted!.filter((s) => s.marker !== OLD) }])))
    await shows(NEWER)
  })

  // Whether an ended session has its stop bar first in the panel is TerminalTab's: the panel is what scrolls.
  it.each([
    ['a live session', twoSessions([], {})],
    ['a stopped one', withAppSession({ ...chess([onlyQueue()]), hosted: undefined }, PLAN, { state: 'ended', resume: 'ok' })],
  ])('a press that opens the Terminal tab scrolls to it, and nothing else does: %s', async (name, repo) => {
    const { dom, props, other } = openRun(repo)
    const press = () => dom.user.keyboard('{Enter}')
    act(() => tabNamed(dom, 'Terminal').focus())
    await press()
    expect([openTab(dom), scrolled]).toEqual(['Terminal', ['terminal-panel']])
    expect(dom.container.querySelector('[data-slot="stop-bar"]') !== null).toBe(name === 'a stopped one')
    // The focus stays on the tab, so the next key never goes to Claude.
    expect(focused()).toBe(tabNamed(dom, 'Terminal'))
    // A new Board, another run with the same open tab, the press that closes it, and another tab.
    dom.rerender(screenOf({ ...props, now: NOW + 1000 }))
    dom.rerender(screenOf(other))
    dom.rerender(screenOf(props))
    act(() => tabNamed(dom, 'Terminal').focus())
    await press()
    expect(openTab(dom)).toBeUndefined()
    await dom.user.click(tabNamed(dom, 'Log'))
    expect(scrolled).toEqual(['terminal-panel'])
    dom.unmount()
    // A reload opens the stored tab.
    const again = renderDom(screenOf({ ...props, storage: storage('terminal') }))
    expect(openTab(again)).toBe('Terminal')
    expect(scrolled).toEqual(['terminal-panel'])
  })

  it('a new session on the same row takes the place of the one that shows', async () => {
    const { press, shows } = openRun(cases[0]![2])
    await press('Open terminal')
    await shows(OLD)
    act(() => requestTab('terminal'))
    await shows(NEWER)
  })
})

describe('the terminal beside the flow', () => {
  const at = STOPPED_AT
  const asks = { state: 'asks' as const, at }
  const works = { state: 'working' as const, at }
  const split = (dom: Dom) => dom.container.querySelector<HTMLElement>('[data-slot="flow-split"]')
  const terms = (dom: Dom) => dom.container.querySelectorAll('[data-slot="term"]')
  const orange = (dom: Dom) => dom.queryAllByRole('button', { name: /opens its terminal$/ })
  /** Which orange cards are marked as open. */
  const marks = (dom: Dom) => orange(dom).map((s) => s.getAttribute('aria-expanded'))
  /** A click alone: the canvas reads the window of a mouse press, which the test's events leave out. The real app has the whole press. */
  const pressCard = (dom: Dom) => void fireEvent.click(orange(dom)[0]!)
  /** Where the page's one terminal is: beside the flow, in its tab, or nowhere. */
  const place = (dom: Dom) => {
    expect(terms(dom).length).toBeLessThanOrEqual(1)
    return split(dom)?.contains(terms(dom)[0] ?? null) ? 'beside' : terms(dom).length > 0 ? 'tab' : openTab(dom) === 'Terminal' || split(dom) ? 'empty' : 'none'
  }
  afterEach(leaveDesktopApp)

  it('a press on the orange card, or Open terminal on the card, opens its own session, and each way closes it', async () => {
    const { dom, props, press, shows, other } = openRun(twoSessions([], { turn: asks }), 1000)
    // One button, which a screen reader meets once, in its place in the list.
    const [step, ...more] = orange(dom)
    expect(more).toEqual([])
    const items = [...dom.container.querySelectorAll('[data-slot="flow-card"]')].filter((li) => li.getAttribute('aria-owns') === step!.id)
    expect(items.map((li) => [li.getAttribute('aria-owns'), li.querySelector(':scope > :not([aria-hidden="true"])')])).toEqual([[step!.id, null]])
    expect(step!.closest('[aria-hidden="true"]')).toBeNull()
    expect([place(dom), step!.getAttribute('aria-expanded')]).toEqual(['none', 'false'])

    const opens: [string, () => Promise<unknown>][] = [
      ['a click', async () => pressCard(dom)],
      ['Enter', () => (orange(dom)[0]!.focus(), dom.user.keyboard('{Enter}'))],
      ['Open terminal', () => press('Open terminal')],
    ]
    const closes: [string, () => Promise<unknown>][] = [
      ['the card', async () => pressCard(dom)],
      ['Close', () => press('Close the terminal')],
      ['Close by key', () => (dom.getByRole('button', { name: 'Close the terminal' }).focus(), dom.user.keyboard('{Enter}'))],
    ]
    for (const [i, [how, go]] of opens.entries()) {
      attached.length = 0
      await go()
      await shows(OLD)
      expect([place(dom), orange(dom)[0]!.getAttribute('aria-expanded')], how).toEqual(['beside', 'true'])
      // Escape is Claude's.
      await dom.user.keyboard('{Escape}')
      expect(place(dom), how).toBe('beside')
      const [name, close] = closes[i]!
      await close()
      expect([place(dom), orange(dom)[0]!.getAttribute('aria-expanded')], name).toEqual(['none', 'false'])
      expect(focused(), name).toBe(orange(dom)[0])
    }
    // Open terminal never closes it.
    await press('Open terminal')
    await press('Open terminal')
    expect(place(dom)).toBe('beside')
    // One terminal of a session: the tab and the split take turns.
    await dom.user.click(tabNamed(dom, 'Terminal'))
    expect([place(dom), openTab(dom)]).toEqual(['tab', 'Terminal'])
    // The tab closes too, and the split doesn't come back.
    await dom.user.click(tabNamed(dom, 'Terminal'))
    expect(place(dom)).toBe('none')
    await dom.user.click(tabNamed(dom, 'Terminal'))
    pressCard(dom)
    expect([place(dom), openTab(dom)]).toEqual(['beside', undefined])
    // Another tab leaves it open.
    await dom.user.click(tabNamed(dom, 'Log'))
    expect([place(dom), openTab(dom)]).toEqual(['beside', 'Log'])
    dom.rerender(screenOf(other))
    expect(place(dom)).toBe('none')
    dom.rerender(screenOf(props))
    expect(place(dom)).toBe('none')
  })

  it('two orange cards that share a session move the mark, and the terminal stays', async () => {
    const at = (id: string, over: object) => ({ id, session: OLD, type: 'pod:engineer', tokens: 0, ended: false, startedAt: NOW - 600_000, lastAt: NOW - 60_000, ...over })
    const agents = [at('e1', { plan: PLAN, sprint: 'ladder', slice: 'T1' }), at('e2', { branch: 'ladder-w3-fix' })]
    const { dom, press, shows } = openRun(twoSessions([], { turn: asks }, { agents }), 1000)
    const click = (i: number) => fireEvent.click(orange(dom)[i]!)
    expect(marks(dom)).toEqual(['false', 'false'])
    click(1)
    await shows(OLD)
    expect(marks(dom)).toEqual(['false', 'true'])
    const [term] = terms(dom)
    attached.length = 0
    orange(dom)[0]!.focus()
    click(0)
    expect([marks(dom), terms(dom)[0] === term, attached]).toEqual([['true', 'false'], true, []])
    await dom.waitFor(() => expect(term!.contains(focused())).toBe(true))
    click(0)
    expect([place(dom), marks(dom), focused()]).toEqual(['none', ['false', 'false'], orange(dom)[0]])
    click(1)
    await press('Close the terminal')
    expect([place(dom), focused()]).toEqual(['none', orange(dom)[1]])
    // Open terminal names no card, so the first one has the mark.
    await press('Open terminal')
    expect(marks(dom)).toEqual(['true', 'false'])

    // The marked card now waits in another session: a press shows that one, and doesn't close.
    const other = { state: 'asks' as const, at: NOW, agents: ['e1'] }
    const moved = twoSessions([], {}, { agents })
    click(0)
    click(0)
    dom.rerender(screenOf(propsOf([{ ...moved, hosted: moved.hosted!.map((s) => (s.marker === NEWER ? { ...s, turn: other, plans: [{ slug: PLAN, at: NOW }] } : s)) }])))
    expect([place(dom), marks(dom)]).toEqual(['beside', ['false']])
    click(0)
    await shows(NEWER)
    expect([place(dom), marks(dom)]).toEqual(['beside', ['true']])
  })

  it('a press just after the terminal took the focus gives it the focus again', async () => {
    const { dom } = openRun(twoSessions([], { turn: asks }), 1000)
    // Before the page has drawn that the terminal took it: the press asks again for what the page still thinks is asked.
    const pressed = new Promise<void>((resolve) => {
      const onFocus = (e: FocusEvent) => {
        if (!(e.target as Element).closest('[data-slot="term"]')) return
        document.removeEventListener('focusin', onFocus)
        queueMicrotask(() => {
          orange(dom)[0]!.focus()
          dom.getAllByRole('button', { name: 'Open terminal' }).at(-1)!.click()
          resolve()
        })
      }
      document.addEventListener('focusin', onFocus)
    })
    pressCard(dom)
    await dom.waitFor(async () => pressed)
    expect(place(dom)).toBe('beside')
    await dom.waitFor(() => expect(terms(dom)[0]!.contains(focused())).toBe(true))
  })

  it('a key that is held down on the way in never reaches Claude, and one pressed in the terminal still repeats', async () => {
    const { dom } = openRun(twoSessions([], { turn: asks }), 1000)
    const enter = { key: 'Enter', code: 'Enter', keyCode: 13 }
    const back = { key: 'Backspace', code: 'Backspace', keyCode: 8 }
    const reached = () => typed.splice(0)
    const card = orange(dom)[0]!
    card.focus()
    fireEvent.keyDown(card, enter)
    fireEvent.click(card)
    // Its repeats on the card don't close what the press opened.
    expect(fireEvent.keyDown(card, { ...enter, repeat: true })).toBe(false)
    await dom.waitFor(() => expect(focused()?.closest('[data-slot="term"]')).toBeTruthy())
    const terminal = focused()!
    // The rest of that press lands in the terminal, and the browser adds nothing of it either.
    expect(fireEvent.keyDown(terminal, { ...enter, repeat: true })).toBe(false)
    expect(fireEvent.keyPress(terminal, { ...enter, charCode: 13 })).toBe(false)
    fireEvent.keyUp(terminal, enter)
    expect(reached()).toEqual([])
    // A key that went down where the page didn't see it.
    fireEvent.keyDown(terminal, { ...enter, repeat: true })
    fireEvent.keyDown(terminal, { ...enter, repeat: true })
    fireEvent.keyUp(terminal, enter)
    expect(reached()).toEqual([])
    // A new press works at once, and a key held from the terminal repeats.
    fireEvent.keyDown(terminal, enter)
    fireEvent.keyUp(terminal, enter)
    fireEvent.keyDown(terminal, back)
    fireEvent.keyDown(terminal, { ...back, repeat: true })
    fireEvent.keyDown(terminal, { ...back, repeat: true })
    fireEvent.keyUp(terminal, back)
    expect(reached()).toEqual(['\r', '\x7f', '\x7f', '\x7f'])
    // A key that came up while another window had the focus isn't held any more. An input method's keys pass, for xterm to read.
    fireEvent.keyDown(document.body, enter)
    fireEvent.blur(window)
    fireEvent.keyDown(terminal, enter)
    expect(reached()).toEqual(['\r'])
    expect(fireEvent.keyDown(terminal, { key: 'Process', code: 'KeyA', keyCode: 229, isComposing: true, repeat: true })).toBe(true)
  })

  it('a PR to merge opens no terminal, and in the browser no card does', () => {
    const waits = openRun(withAppSession({ ...chess([onlyQueue(), manual, t1Pushed], { prs: [gh(78, 'open')] }), hosted: undefined }, PLAN, { state: 'ended' }), 1000).dom
    const card = [...waits.container.querySelectorAll<HTMLElement>('[data-slot="canvas-card"]')].find((e) => e.textContent!.includes('you merge'))!
    expect([card.dataset['state'], card.tagName, orange(waits).length]).toEqual(['you', 'DIV', 0])
    waits.unmount()
    const { dom, props } = openRun(twoSessions([], { turn: asks }), 1000)
    expect(orange(dom)).toHaveLength(1)
    dom.unmount()
    delete (window as { openaflow?: unknown }).openaflow
    const browser = renderDom(screenOf(props))
    expect(browser.container.querySelector('[data-slot="canvas-card"][data-state="you"]')).not.toBeNull()
    expect(orange(browser)).toEqual([])
  })

  const id = '3c1f0e52-8f1d-4a55-9b0e-1d2c3b4a5f60'
  const session = (marker: string, over: Partial<HostedSession> = {}): HostedSession => ({ marker, sessionId: marker, liveSession: marker, sessions: [marker], skill: 'plan', startedAt: NOW - 9000, state: 'live', hooked: true, prompted: true, ...over })
  /** The page of one run, with these sessions, and a plan once it has one. */
  const pageOf = (hosted: HostedSession[], ref?: string, over: Partial<ScreenProps> = {}) => {
    const saved = { id, kind: 'work' as const, name: 'add a clock', nameFrom: 'text' as const, startedAt: NOW - 9000, sessions: hosted.map((s) => s.marker), ...(ref ? { ref } : {}) }
    const props = propsOf([{ ...chess([onlyQueue()]), hosted: hosted.map((s, i) => ({ ...s, ...(ref ? { plans: [{ slug: ref, at: NOW - 100 + i }] } : {}) })), saved: [saved] }])
    return screenOf({ ...props, selected: props.runs.find((r) => r.id === id)!, ...over })
  }

  it('keeps its terminal when Claude goes on, when the plan comes, and when another session asks', async () => {
    desktopApp(1000)
    const dom = renderDom(pageOf([session('s1', { turn: asks })]))
    pressCard(dom)
    await dom.waitFor(() => expect(attached.at(-1)).toBe('s1'))
    const [term] = terms(dom)
    const other = session('s2', { startedAt: NOW - 1000, turn: asks })
    for (const [what, next] of [
      ['Claude goes on', pageOf([session('s1', { turn: works })])],
      ['the plan comes', pageOf([session('s1', { turn: works })], PLAN)],
      ['another session asks', pageOf([session('s1', { turn: { state: 'ended', why: 'done', at } }), other], PLAN)],
    ] as const) {
      dom.rerender(next)
      expect([split(dom)!.contains(term!), terms(dom)[0] === term], what).toEqual([true, true])
    }
    // A press on the card of the other session shows that one. Once no card is orange, Close gives the focus to the title.
    pressCard(dom)
    await dom.waitFor(() => expect(attached.at(-1)).toBe('s2'))
    expect(place(dom)).toBe('beside')
    dom.rerender(pageOf([session('s1', { turn: works }), { ...other, turn: works }], PLAN))
    await dom.user.click(dom.getByRole('button', { name: 'Close the terminal' }))
    expect([place(dom), focused()]).toEqual(['none', dom.getByRole('heading', { level: 1 })])
  })

  it('goes on with the resumed session, and closes with one that is gone, also beside a newer one', async () => {
    desktopApp(1000)
    const ended = session('s1', { state: 'ended', endedAt: NOW, resume: 'ok', turn: { state: 'ended', why: 'error', at } })
    const newer = session('s2', { startedAt: NOW - 100 })
    const show = async () => {
      const dom = renderDom(pageOf([ended], PLAN))
      pressCard(dom)
      await dom.waitFor(() => expect(attached.at(-1)).toBe('s1'))
      expect(within(split(dom)!).getAllByRole('button').map((b) => b.textContent)).toEqual(['', 'Resume', 'Archive'])
      return dom
    }
    const resumed = await show()
    resumed.rerender(pageOf([session('s3', { startedAt: NOW, sessions: ['s1'] }), newer], PLAN))
    await resumed.waitFor(() => expect(attached.at(-1)).toBe('s3'))
    expect(place(resumed)).toBe('beside')
    resumed.unmount()
    const left = await show()
    left.rerender(pageOf([newer], PLAN))
    expect(place(left)).toBe('none')
    // For good: it doesn't come back with the next Board.
    left.rerender(pageOf([newer], PLAN, { now: NOW + 1000 }))
    expect(place(left)).toBe('none')
  })

  it('a start opens it at once, though no card needs you, and a page with no flow has the tab', async () => {
    desktopApp(1000)
    const fresh = [session('s1', { state: 'live', turn: works })]
    const store = storage('terminal')
    const start = (hash: string) => act(() => {
      window.location.hash = hash
      requestTab('terminal')
    })
    const dom = renderDom(pageOf(fresh, undefined, { selected: undefined, newSession: { repoId: 'chess' }, storage: store }))
    start(`#/chess/run/${id}`)
    dom.rerender(pageOf(fresh, undefined, { storage: store }))
    expect([place(dom), openTab(dom), orange(dom).length]).toEqual(['beside', undefined, 0])
    await dom.waitFor(() => expect(attached.at(-1)).toBe('s1'))
    // A newer session of the run doesn't take its place.
    const [term] = terms(dom)
    dom.rerender(pageOf([...fresh, session('s2', { startedAt: NOW, turn: works })], undefined, { storage: store }))
    expect(terms(dom)[0]).toBe(term)
    dom.rerender(pageOf(fresh, undefined, { storage: store }))
    // Open terminal on the card stays with it.
    await dom.user.click(dom.getByRole('button', { name: 'Open terminal' }))
    expect(place(dom)).toBe('beside')
    await dom.user.click(dom.getByRole('button', { name: 'Close the terminal' }))
    expect(place(dom)).toBe('none')
    dom.unmount()

    const props = propsOf([{ ...chess([onlyQueue()]), hosted: fresh, saved: [] }])
    const runs = listRows(props.board!, NOW)
    const repoPage = renderDom(screenOf({ ...props, runs, selected: undefined, newSession: { repoId: 'chess' } }))
    start('#/chess')
    repoPage.rerender(screenOf({ ...props, runs, selected: runs.find((r) => r.plan === undefined)! }))
    expect([place(repoPage), openTab(repoPage)]).toEqual(['tab', 'Terminal'])
  })
})

/** Three finished engineers with a log and two with none, and one at work, `t1`, all of the session OLD. */
function teamRepo({ t1 = {}, turn = { state: 'working', at: STOPPED_AT }, agents = (all: AgentRun[]) => all, edits = [] }: { t1?: Partial<AgentRun>; turn?: HostedSession['turn']; agents?: (all: AgentRun[]) => AgentRun[]; edits?: Edit[] } = {}): BoardRepo {
  const engineer = (slice: string, ago: number, over: Partial<AgentRun> = {}): AgentRun => ({ id: slice.toLowerCase(), session: OLD, type: 'pod:engineer', tokens: 0, ended: true, plan: PLAN, sprint: 'ladder', slice, startedAt: NOW - (ago + 6) * 60_000, lastAt: NOW - ago * 60_000, ...over })
  const all = agents([engineer('L1', 90), engineer('H1', 70), engineer('C1', 80), engineer('T1', 1, { ended: false, ...t1 })])
  return withAppSession({ ...chess([onlyQueue(), ...edits], { agents: all }), hosted: undefined }, PLAN, { marker: OLD, sessionId: OLD, sessions: [OLD], startedAt: NOW - 9_000_000, turn: turn! })
}
/** What the side panel shows, and the ways in and out of it. */
function sidePanel(dom: Dom) {
  const box = () => dom.container.querySelector<HTMLElement>('[data-slot="flow-split"]')
  const cards = () => [...dom.container.querySelectorAll<HTMLElement>('button[data-slot="canvas-card"]')]
  return {
    box,
    /** The card or the stack whose text has this. */
    card: (text: string | RegExp) => {
      const found = cards().find((c) => c.textContent!.match(text))
      expect(found, `a card to press with ${text}`).toBeDefined()
      return found!
    },
    marked: () => cards().filter((c) => c.getAttribute('aria-expanded') === 'true'),
    title: () => within(box()!).getByRole('heading', { level: 2 }),
    /** The rows of the open list, or the lines of the open log. */
    rows: () => within(box()!).queryAllByRole('listitem').map((li) => li.textContent!),
    terminal: () => box()?.querySelector('[data-slot="term"]') ?? null,
    button: (name: string | RegExp) => within(box()!).queryByRole('button', { name }),
    logOf: (id: string) => dom.waitFor(() => expect(within(box()!).getByText(`Read ${id}.ts`)).toBeTruthy()),
  }
}
const T1 = /Tune the step table/
const STACK = /opens the list$/
const TO_TERMINAL = "open Claude's terminal"
const BACK = 'Back to the list'

describe('the side panel', () => {
  afterEach(leaveDesktopApp)

  it('shows the log of a working agent, then its terminal in the same place, and the terminal at once for one that asks', async () => {
    const { dom, props, shows, press } = openRun(teamRepo(), 1000)
    const panel = sidePanel(dom)
    fireEvent.click(panel.card(T1))
    expect(panel.box()).not.toBeNull()
    await panel.logOf('t1')
    expect([panel.terminal(), panel.marked(), focused()]).toEqual([null, [panel.card(T1)], panel.title()])
    expect(panel.box()!.textContent).toContain('7 min so far')
    expect(scrolled).toContain('flow-split')
    // It leaves the open tab alone, the Terminal tab too.
    await dom.user.click(tabNamed(dom, 'Terminal'))
    await shows(OLD)
    expect([openTab(dom), panel.terminal()]).toEqual(['Terminal', null])

    // The link: the same panel, with the terminal ready to type.
    const box = panel.box()
    attached.length = 0
    await dom.user.click(panel.button(TO_TERMINAL)!)
    await shows(OLD)
    expect([panel.box() === box, openTab(dom), panel.rows(), panel.marked()]).toEqual([true, undefined, [], [panel.card(T1)]])
    await dom.waitFor(() => expect(panel.terminal()!.contains(focused())).toBe(true))
    // What opens last takes the place, and a second press on it closes.
    fireEvent.click(panel.card(STACK))
    expect([panel.box() === box, panel.terminal(), panel.rows().length]).toEqual([true, null, 5])
    fireEvent.click(panel.card(STACK))
    expect([panel.box(), focused()]).toEqual([null, panel.card(STACK)])
    fireEvent.click(panel.card(STACK))

    // The agent asks: the open list stays, and a press on the orange card opens the terminal at once. So does Open terminal.
    dom.rerender(screenOf({ ...props, ...pick(propsOf([teamRepo({ turn: { state: 'asks', at: STOPPED_AT, agents: ['t1'] } })])) }))
    expect(panel.terminal()).toBeNull()
    for (const open of [async () => void fireEvent.click(panel.card(/opens its terminal$/)), () => press('Open terminal')]) {
      await open()
      expect([panel.terminal() !== null, panel.rows()]).toEqual([true, []])
      fireEvent.click(panel.card(STACK))
    }
  })

  it('links only to a terminal that this page can show, and to the stop bar of one that ended', async () => {
    const live = teamRepo()
    const { dom: ended } = openRun({ ...live, hosted: live.hosted!.map((s) => ({ ...s, state: 'ended' as const, endedAt: NOW, resume: 'ok' as const })) }, 1000)
    const stopped = sidePanel(ended)
    fireEvent.click(stopped.card(STACK))
    await ended.user.click(stopped.button(/^Chooser/)!)
    await ended.waitFor(() => expect(stopped.button(TO_TERMINAL)).not.toBeNull())
    await ended.user.click(stopped.button(TO_TERMINAL)!)
    expect([stopped.button('Resume') !== null, stopped.box()!.contains(focused())]).toEqual([true, true])
    ended.unmount()
    // The session took another plan since, so it is on the page of that run.
    const repo = teamRepo()
    const moved = { ...repo, hosted: repo.hosted!.map((s) => ({ ...s, plans: [...(s.plans ?? []), { slug: 'task-scroll', at: NOW }] })) }
    const { dom } = openRun(moved, 1000)
    const panel = sidePanel(dom)
    fireEvent.click(panel.card(T1))
    await panel.logOf('t1')
    expect(panel.button(TO_TERMINAL)).toBeNull()
  })

  it.each(['desktop app', 'browser'])('lists the finished agents, opens one, and goes back to its row, in the %s', async (where) => {
    const { dom: app, props } = openRun(teamRepo(), 1000)
    let dom = app
    if (where === 'browser') {
      app.unmount()
      delete (window as { openaflow?: unknown }).openaflow
      vi.stubGlobal('fetch', async (url: string) => new Response(timelineOf(url)))
      dom = renderDom(screenOf(props))
    }
    const panel = sidePanel(dom)
    fireEvent.click(panel.card(STACK))
    expect(panel.title().textContent).toMatch(/Engineer.*5/)
    expect(focused()).toBe(panel.title())
    // Newest first. The ones with no transcript come last, and open nothing.
    const list = panel.rows()
    expect(list.slice(0, 3)).toEqual([expect.stringMatching(/^Human baselines.*6 min$/), expect.stringMatching(/^Chooser.*6 min$/), expect.stringMatching(/^Look.*6 min$/)])
    expect(within(panel.box()!).getAllByRole('button')).toHaveLength(3 + 1)
    await dom.user.click(panel.button(/^Chooser/)!)
    await panel.logOf('c1')
    expect([panel.marked(), focused()]).toEqual([[panel.card(STACK)], panel.title()])
    expect(panel.button(TO_TERMINAL) !== null).toBe(where === 'desktop app')
    await dom.user.click(panel.button(BACK)!)
    expect([panel.rows(), focused()]).toEqual([list, panel.button(/^Chooser/)])
    // Enter, still down from Back, must not open the row again.
    expect(fireEvent.keyDown(focused()!, { key: 'Enter', repeat: true })).toBe(false)
    if (where === 'desktop app') return
    // A card that asks has no terminal here, so it opens its log.
    dom.rerender(screenOf({ ...props, ...pick(propsOf([teamRepo({ turn: { state: 'asks', at: STOPPED_AT, agents: ['t1'] } })])) }))
    const asks = panel.card(/needs you/)
    fireEvent.click(asks)
    await panel.logOf('t1')
    expect([asks.textContent, panel.button(BACK)]).toEqual([expect.stringMatching(/opens its log$/), null])
  })
})

describe('the side panel stays with its agent', () => {
  afterEach(leaveDesktopApp)
  const open = () => {
    const { dom, props } = openRun(teamRepo(), 1000)
    const to = (of: Parameters<typeof teamRepo>[0]) => dom.rerender(screenOf({ ...props, ...pick(propsOf([teamRepo(of)])) }))
    return { dom, to, panel: sidePanel(dom), h1: () => dom.getByRole('heading', { level: 1 }) }
  }

  it('keeps the log while its agent asks, starts again, and joins the stack, and closes it when the agent is gone', async () => {
    const { dom, panel, to, h1 } = open()
    fireEvent.click(panel.card(T1))
    await panel.logOf('t1')
    // It asks: the log never turns into a terminal by itself. A press on the marked card does it.
    to({ turn: { state: 'asks', at: STOPPED_AT, agents: ['t1'] } })
    expect([panel.terminal(), panel.rows().length]).toEqual([null, 1])
    fireEvent.click(panel.card(/needs you/))
    expect(panel.terminal()).not.toBeNull()
    fireEvent.click(panel.card(STACK))
    to({})
    fireEvent.click(panel.card(T1))
    // Dispatched again: the log of the newest agent.
    to({ agents: (all) => [...all.map((a) => ({ ...a, ended: true })), { ...all[3]!, id: 't1b', startedAt: NOW - 30_000, lastAt: NOW }] })
    await panel.logOf('t1b')
    // Done, so on the stack: Close gives the focus to the stack.
    to({ t1: { ended: true } })
    await panel.logOf('t1')
    expect(panel.marked()).toEqual([panel.card(STACK)])
    expect(panel.button(BACK)).toBeNull()
    await dom.user.click(panel.button(/^Close/)!)
    expect([panel.box(), focused()]).toEqual([null, panel.card(STACK)])

    // The stack that it joined by itself still opens its list.
    to({})
    fireEvent.click(panel.card(T1))
    to({ t1: { ended: true } })
    fireEvent.click(panel.card(STACK))
    expect(panel.rows()).toHaveLength(6)

    // Its transcript is gone, so it closes for good, and no terminal from before comes back. The focus was in it, so it
    // goes to the title of the run.
    to({ turn: { state: 'asks', at: STOPPED_AT, agents: ['t1'] } })
    fireEvent.click(panel.card(/needs you/))
    to({})
    fireEvent.click(panel.card(STACK))
    fireEvent.click(panel.card(T1))
    to({ agents: (all) => all.slice(0, 3) })
    expect([panel.box(), focused()]).toEqual([null, h1()])
    to({})
    expect(panel.box()).toBeNull()
    // A focus elsewhere stays there.
    fireEvent.click(panel.card(T1))
    tabNamed(dom, 'Log').focus()
    to({ agents: (all) => all.slice(0, 3) })
    expect([panel.box(), focused()]).toEqual([null, tabNamed(dom, 'Log')])
  })

  it('follows the stack while the list is open', () => {
    const { panel, to } = open()
    fireEvent.click(panel.card(STACK))
    to({ t1: { ended: true } })
    expect(panel.rows()[0]).toMatch(T1)
    expect(panel.rows()).toHaveLength(6)
  })

  it('closes with Escape and Close, never a terminal with Escape, and when you leave the run', async () => {
    // The other run has a finished engineer in the same place.
    const agents = (all: AgentRun[]) => [...all, { id: 'x', session: 'sx', type: 'pod:engineer', tokens: 0, ended: true, branch: 'task-scroll', startedAt: NOW - 60_000, lastAt: NOW - 30_000 }]
    const { dom, props, other } = openRun(teamRepo({ agents }), 1000)
    const panel = sidePanel(dom)
    for (const [name, inside] of [[T1, TO_TERMINAL], [STACK, /^Chooser/]] as const) {
      fireEvent.click(panel.card(name))
      await dom.waitFor(() => expect(panel.button(inside)).not.toBeNull())
      panel.button(inside)!.focus()
      await dom.user.keyboard('{Escape}')
      expect([panel.box(), focused()], String(name)).toEqual([null, panel.card(name)])
    }
    // From a row, the log goes back to the stack.
    fireEvent.click(panel.card(STACK))
    await dom.user.click(panel.button(/^Chooser/)!)
    await dom.user.keyboard('{Escape}')
    expect([panel.box(), focused()]).toEqual([null, panel.card(STACK)])

    fireEvent.click(panel.card(STACK))
    dom.rerender(screenOf(other))
    expect(panel.box()).toBeNull()
    dom.rerender(screenOf(props))
    expect(panel.box()).toBeNull()
    // A started session takes its place.
    fireEvent.click(panel.card(T1))
    act(() => {
      window.location.hash = hashFor(props.selected!)
      requestTab('terminal')
    })
    expect([panel.terminal() !== null, panel.rows()]).toEqual([true, []])
  })
})

describe('the page stays when the run gets its plan', () => {
  const id = '3c1f0e52-8f1d-4a55-9b0e-1d2c3b4a5f60'
  const planId = '9d8e7f60-1a2b-4c3d-8e4f-5a6b7c8d9e0f'
  const live = (marker: string, startedAt: number, plans?: HostedSession['plans']): HostedSession => ({ marker, sessionId: marker, liveSession: marker, sessions: [marker], skill: 'plan', startedAt, state: 'live', hooked: true, prompted: true, ...(plans ? { plans } : {}) })
  const saved = { id, kind: 'work' as const, name: 'add a clock', nameFrom: 'text' as const, startedAt: NOW - 9000, sessions: ['s1'] }
  const at = (over: Partial<BoardRepo>) => propsOf([{ ...chess([onlyQueue()]), ...over }])
  const planless = () => at({ hosted: [{ ...live('s1', NOW - 9000), prompted: false, typeYourself: true }], saved: [saved] })
  const named = [{ slug: PLAN, at: NOW }]
  const cases: [string, () => ReturnType<typeof propsOf>][] = [
    ['gets its plan', () => at({ hosted: [live('s1', NOW - 9000, named)], saved: [{ ...saved, ref: PLAN }] })],
    // The other run has a newer open terminal of its own, which must not take the place of the one on the page.
    ['is folded into another run', () => at({ hosted: [live('s1', NOW - 9000, named), live('s2', NOW - 5000, named)], saved: [{ ...saved, id: planId, name: 'Clock', ref: PLAN, sessions: ['s2', 's1'], was: [id] }] })],
  ]
  afterEach(() => {
    vi.unstubAllGlobals()
    delete (window as { openaflow?: unknown }).openaflow
  })

  it.each(cases)('when it %s', async (_name, after) => {
    vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
    ;(window as { openaflow?: unknown }).openaflow = { connectTerminals: () => new Promise(() => {}), events: () => () => {} }
    const store = storage('terminal')
    TYPED.remember('s1', '/pod:plan add a clock')
    const first = planless()
    const dom = renderDom(screenOf({ ...first, storage: store, selected: first.runs.find((r) => r.id === id)! }))
    // A run with no plan yet: its name, its card, three tabs, and a flow with only Start. No strip and no Auto-continue.
    expect(dom.getByRole('heading', { level: 1 }).textContent).toBe('add a clock')
    expect(dom.getAllByRole('tab').map((t) => t.textContent!.replace(/\d/g, '').trim())).toEqual(['Waiting', 'Log', 'Terminal'])
    const cards = () => [...dom.container.querySelectorAll('[data-slot="flow-card"]')].map((e) => e.textContent)
    const canvas = dom.container.querySelector<HTMLElement>('[data-slot="flow-canvas"]')!
    const { height } = canvas.style
    expect(cards()).toEqual([expect.stringMatching(/^Start \(running\)/)])
    expect(dom.queryByRole('group', { name: 'Run progress' })).toBeNull()
    expect(dom.queryByRole('switch', { name: 'Auto-continue' })).toBeNull()
    expect(dom.container.querySelector('[data-slot="next-step"]')!.textContent).toContain('Type /pod:plan add a clock in the terminal.')
    const terminal = dom.container.querySelector('[data-slot="term"]')
    expect(terminal).toBeTruthy()
    // The user types a name meanwhile.
    fireEvent.click(dom.getByRole('button', { name: 'Rename run' }))
    const field = dom.getByRole('textbox', { name: 'Run name' }) as HTMLTextAreaElement
    fireEvent.change(field, { target: { value: 'My clo' } })

    const next = after()
    dom.rerender(screenOf({ ...next, storage: store, selected: next.runs.find((r) => r.plan === PLAN)! }))
    // The cards take the place of Start, in the same box.
    expect(cards().length).toBeGreaterThan(3)
    expect(cards().some((text) => text?.startsWith('Start'))).toBe(false)
    expect(dom.container.querySelector('[data-slot="flow-canvas"]')).toBe(canvas)
    expect(canvas.style.height).toBe(height)
    expect(dom.container.querySelector('[data-slot="term"]')).toBe(terminal)
    expect(dom.getByRole('tab', { name: 'Terminal' }).getAttribute('aria-selected')).toBe('true')
    expect(dom.getByRole('textbox', { name: 'Run name' })).toBe(field)
    expect(field.value).toBe('My clo')
    dom.unmount()
  })
})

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

  it('Open terminal opens the tab, a start closes it, and each asks for the focus until taken, a press, or another run', () => {
    const repo = chess([], { claims: [claim] })
    const runs = listRuns(boardOf(repo), NOW)
    const run = runs.find((r) => r.plan === name)!
    const page = { storage: storage(), selected: run, runKey: name, view: 'agent' as View, agent: 'f1', terminal: true, files: false }
    const hook = renderHook(useOpenTab, { initialProps: page })
    window.location.hash = hashFor(run, 'agent', 'f1')
    const ask = () => act(() => hook.result.current.askTerminal('tab'))
    ask()
    // An engineer's view always shows Log, so the page goes to its run.
    expect(window.location.hash).toBe(hashFor(run))
    // Stored too, for the next mount.
    expect(page.storage.getItem('')).toBe('terminal')
    const onRun = { ...page, view: 'pipeline' as View }
    hook.rerender(onRun)
    const now = () => [hook.result.current.shown, hook.result.current.focusTerminal]
    expect(now()).toEqual(['terminal', true])
    act(() => hook.result.current.focusDone())
    expect(now()).toEqual(['terminal', false])
    ask()
    expect(now()).toEqual(['terminal', true])
    act(() => hook.result.current.press('log'))
    expect(now()).toEqual(['log', false])
    ask()
    hook.rerender({ ...onRun, runKey: PLAN, selected: runs.find((r) => r.plan === PLAN)! })
    hook.rerender(onRun)
    expect(now()).toEqual(['terminal', false])
    // A start: its terminal shows beside the flow, not in the tab.
    act(() => requestTab('terminal'))
    expect([...now(), page.storage.getItem('')]).toEqual([undefined, true, null])
  })
})

describe('reads the markup', () => {
  const tab = (value: string, ...children: ReactNode[]) => createElement(TabsTrigger, { key: value, value }, ...children)
  const stock = (value: string | null) =>
    renderToStaticMarkup(createElement(Tabs, { value }, createElement(TabsList, { variant: 'line' }, tab('waiting', 'Waiting', createElement('span', { className: 'n' }, 2)), tab('log', 'Log'), tab('terminal', createElement('i', { 'data-tone': 's-run' }), 'Terminal'))))

  it('tabsIn: the label, whether it is open, and what is in it', () => {
    expect(tabsIn(stock('log')).map((t) => [t.label, t.open])).toEqual([['Waiting 2', false], ['Log', true], ['Terminal', false]])
    expect(tabsIn(stock('log')).map((t) => t.html.includes('data-tone'))).toEqual([false, false, true])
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

const tagIn = (html: string, tag: string): Part => {
  const [first, ...more] = elementsIn(html, tag)
  if (!first || more.length > 0) throw new Error(`expected one <${tag}>, found ${more.length + (first ? 1 : 0)}`)
  return first
}
/** The sidebar's own markup. */
const sideOf = (html: string): string => tagIn(html, 'aside').html
/** The run header's own markup, or nothing where the screen has none. */
const headerOf = (html: string): string => elementsIn(html, 'header')[0]?.html ?? ''
/** The run in the sidebar that links to `href`. */
const runCardOf = (side: string, href: string): Part => {
  const card = elementsIn(side, 'a').find((a) => a.attrs['href'] === href)
  if (!card) throw new Error(`no card for ${href}`)
  return card
}

describe('sidebar', () => {
  /** Add repo in a piece of markup: its place, or -1. */
  const addAt = (html: string) => html.search(/>Add repo<\/button>/)

  it('runs top to bottom: title, New session, the repos with their runs, Add repo', () => {
    const { html } = render({ repo: chess([onlyQueue()]) })
    const side = sideOf(html)
    const at = (needle: string) => side.indexOf(needle)
    expect(at('OpenAFlow')).toBeGreaterThan(-1)
    expect(primaryIn(side)).toEqual(['New session'])
    expect(at('href="#new/chess"')).toBeGreaterThan(at('OpenAFlow'))
    expect(at('<nav')).toBeGreaterThan(at('href="#new/chess"'))
    expect(addAt(side)).toBeGreaterThan(at('</ul>'))
    // The button opens a dialog, and nothing is open at start.
    const add = buttonsIn(side).find((b) => b.name === 'Add repo')!
    expect(add.attrs['aria-haspopup']).toBe('dialog')
    expect(add.html).toMatch(/lucide-plus/)
    expect(html).not.toMatch(/role="dialog"/)
  })

  it('names each run as its run header does; no sprint or wave', () => {
    const { html, run } = render({ repo: chess([onlyQueue()]) })
    const side = sideOf(html)
    expect(runCardOf(side, hashFor(run)).text).toBe('Sparring ladder to Liem')
    expect(tagIn(headerOf(html), 'h1').text).toBe('Sparring ladder to Liem')
    expect(text(side)).not.toMatch(/sparring-ladder|wave/i)
  })

  it('names a one-off run by its PR title, with no tag', () => {
    const name = 'task-sprint-column'
    const claim: Claim = { portBase: 3100, repoPath: '/c', plan: name }
    const pr = gh(58, 'open', { branch: name, title: 'fix(server): gh pr list times out' })
    const { html } = render({ repo: chess([onlyQueue()], { claims: [claim], prs: [pr] }), plan: name })
    const side = sideOf(html)
    const card = runCardOf(side, '#/chess/task-sprint-column')
    expect(card.text).toBe('gh pr list times out')
    expect(tagIn(headerOf(html), 'h1').text).toBe('gh pr list times out')
    // No wave board link on a one-off run, and the /board view falls back to the run.
    expect(headerOf(html)).not.toMatch(/wave board/i)
  })

  it('shows retrying beside the logo only while lost', () => {
    const repo = chess([onlyQueue()])
    const lost = sideOf(render({ repo, stream: 'lost' }).html)
    expect(lost).toMatch(/<svg[^>]*aria-label="OpenAFlow"/)
    expect(text(lost)).toMatch(/^\s*retrying\s+New session/)
    expect(statusesIn(lost)[0]).toEqual({ word: 'retrying', tone: 's-bad' })
    expect(sideOf(render({ repo, stream: 'live' }).html)).not.toMatch(/retrying/)
  })

  it('puts the status and the menu at the right end of the title row', () => {
    const { html } = render({ repo: chess([onlyQueue()]) })
    expect(sideOf(html)).not.toMatch(/aria-label="Menu"/)
    expect(count(html, /aria-label="Menu"/)).toBe(1)
    const props = propsOf([chess([onlyQueue()])], {})
    const runs = props.runs.map((r) => (r === props.selected ? { ...r, state: 'blocked' as const } : r))
    const board = { ...props.board!, autoContinue: [{ repoId: 'chess', run: PLAN }] }
    // The wave board has no flow, so its title row holds the status.
    const dom = renderDom(screenOf({ ...props, board, runs, selected: runs.find((r) => r.plan === PLAN), view: 'board' }))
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
    ['blocked', 'blocked', 's-bad'],
    ['needs-you', 'needs you', 's-you'],
    ['running', 'running', 's-run'],
    ['idle', 'idle', 's-idle'],
  ] as const)('the flow box says in words what the sign in the sidebar shows (%s)', (state, word, tone) => {
    const at = (s: RunSummary['state']) => {
      const props = propsOf([chess([onlyQueue()])])
      const runs = props.runs.map((r) => (r === props.selected ? { ...r, state: s } : r))
      return { ...props, runs, selected: runs.find((r) => r.plan === PLAN) }
    }
    const shown = (dom: Dom, s: string, w: string, t: string) => {
      const flow = dom.getByRole('region', { name: 'Run flow' })
      const link = dom.getByRole('link', { current: true })
      expect(statusesIn(flow.innerHTML)).toEqual([{ word: w, tone: t }])
      expect(link.querySelector('[data-sign]')!.getAttribute('data-sign')).toBe(s)
      expect(link.getAttribute('aria-label')).toBe(`Sparring ladder to Liem, ${w}`)
    }
    const dom = renderDom(screenOf(at(state)))
    shown(dom, state, word, tone)
    // The run's state changes: both change with it.
    const next = state === 'running' ? 'idle' : 'running'
    dom.rerender(screenOf(at(next)))
    shown(dom, next, next, next === 'idle' ? 's-idle' : 's-run')
    expect(within(dom.getByRole('region', { name: 'Run flow' })).queryByText(word)).toBeNull()
  })

  it('heads the run with a plain title and one muted meta line, no crumb', () => {
    const header = headerOf(render({ repo: chess([onlyQueue()]) }).html)
    expect(tagIn(header, 'h1')).toMatchObject({ text: 'Sparring ladder to Liem', attrs: { tabindex: '-1' } })
    expect(tagIn(header, 'p').text).toBe('chess-web · Plan · started 2 days ago')
    // No slash crumb, and nothing above the title.
    expect(text(header)).toMatch(/^\s*Sparring ladder to Liem\s+chess-web · Plan/)
    expect(text(header)).not.toMatch(/\//)
    // Auto-continue and the wave board link sit in the progress row.
    expect(header.indexOf('Auto-continue')).toBeGreaterThan(header.indexOf('aria-label="Run progress"'))
    expect(header.indexOf('Open the wave board')).toBeGreaterThan(header.indexOf('aria-label="Run progress"'))
  })

  it('heads a fix run with its readable slug while it has no PR', () => {
    const name = 'fix-sprint-column'
    const claim: Claim = { portBase: 3100, repoPath: '/c', plan: name }
    const header = headerOf(render({ repo: chess([], { claims: [claim] }), plan: name }).html)
    expect([tagIn(header, 'h1').text, tagIn(header, 'p').text]).toEqual(['Sprint column', 'chess-web · Fix'])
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

describe('sidebar handle', () => {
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
  const handleOf = (html: string): Part => elementsIn(html, 'div').find((e) => e.attrs['role'] === 'separator')!

  it('is a focusable vertical separator with its value, min, and max', () => {
    expect(handleOf(renderWith(keyed())).attrs).toMatchObject({
      'aria-orientation': 'vertical',
      'aria-valuenow': '260',
      'aria-valuemin': '200',
      'aria-valuemax': '400',
      tabindex: '0',
      'aria-label': 'Resize the sidebar',
      'aria-controls': 'side',
    })
  })

  it('sizes the sidebar column from the stored width, clamped', () => {
    const at = (stored: Record<string, string>) => {
      const html = renderWith(keyed(stored))
      return { value: handleOf(html).attrs['aria-valuenow'], style: partIn(html, 'screen-body').attrs['style'] }
    }
    expect(at({})).toEqual({ value: '260', style: '--side-width:260px' })
    expect(at({ 'openaflow-sidebar-width': '320' })).toEqual({ value: '320', style: '--side-width:320px' })
    expect(at({ 'openaflow-sidebar-width': '9000' })).toEqual({ value: '400', style: '--side-width:400px' })
    expect(at({ 'openaflow-sidebar-width': 'wide' })).toEqual({ value: '260', style: '--side-width:260px' })
  })

  it('sits between the sidebar and the main column', () => {
    const html = renderWith(keyed())
    // The handle names the sidebar as what it sizes.
    expect(tagIn(html, 'aside').attrs['id']).toBe('side')
    expect(html.indexOf('role="separator"')).toBeGreaterThan(html.indexOf('</aside>'))
    expect(html.indexOf('role="separator"')).toBeLessThan(html.indexOf('<main'))
  })
})

describe('sibling keys', () => {
  // React keeps a stale child when two siblings share a key: switching runs left the last run's flow on screen.
  it('the flow and the Next step card never share a key', () => {
    const src = readFileSync(join(import.meta.dirname, 'RunsScreen.tsx'), 'utf8')
    const keyOf = (tag: string) => new RegExp(`<${tag}\\s+key={([^}]+}?)}`).exec(src)?.[1]
    expect(keyOf('RunFlow')).toBeDefined()
    expect(keyOf('NextStepCard')).toBeDefined()
    expect(keyOf('RunFlow')).not.toBe(keyOf('NextStepCard'))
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
  /** The live region: the first part of the main column. */
  const slotOf = (main: string): Part => {
    const [first] = elementsIn(main, 'div')
    expect(main.startsWith('<div')).toBe(true)
    expect(first!.attrs['role']).toBe('status')
    return first!
  }
  /** The first error notice's place: a line of its own that names what is wrong. */
  const noticeAt = (main: string) => main.search(/<p [^>]*role="status"/)

  it('urgent banner shows another run\'s halt above the header', () => {
    const { html } = render({ repo: x(), others: [other(HALT)], stream: 'lost' })
    const main = mainOf(html)
    // The live region is the first child of main; the banner sits in it, before the error notices and the header.
    const slot = slotOf(main)
    expect(partsIn(slot.html, 'urgent')).toHaveLength(1)
    expect(main.indexOf('data-slot="urgent"')).toBeLessThan(noticeAt(main))
    expect(noticeAt(main)).toBeLessThan(main.indexOf('<header'))
    expect(slot.text).toBe('Blocked Gate 1: T1 is blocked, the rates file is missing. · other-web · Sparring ladder to Liem Open run')
    expect(tagIn(slot.html, 'a').attrs).toMatchObject({ href: '#/other/sparring-ladder', 'aria-label': 'Open run Sparring ladder to Liem' })
    // X's own card is still the decision, with the main column's one primary button.
    expect(cardOf(html).text).toMatch(/pick the port/)
    expect(primaryIn(main)).toHaveLength(1)
  })

  it('no banner when nothing outranks', () => {
    const { html } = render({ repo: x(), others: [other(someday)], stream: 'lost' })
    const main = mainOf(html)
    // The region stays, empty, so a later item is announced; then today's order.
    expect(slotOf(main).html).toBe('')
    expect(partsIn(main, 'urgent')).toEqual([])
    expect(noticeAt(main)).toBeGreaterThan(-1)
    expect(noticeAt(main)).toBeLessThan(main.indexOf('<header'))
    // With no error notice, the header follows the empty region.
    expect(mainOf(render({ repo: x(), others: [other(someday)] }).html)).toMatch(/^<div [^>]*role="status"><\/div><header/)
  })

  it('banner only on screen 1 views', () => {
    const board = render({ repo: x(), others: [other(HALT)], view: 'board' }).html
    expect(board).toMatch(/aria-label="Wave board/)
    expect(partsIn(board, 'urgent')).toEqual([])
    expect(text(board)).not.toMatch(/Autopilot stopped/)
    // A fix run's Log on screen 1 (the agent view) has it.
    const name = 'fix-scroll'
    const claim: Claim = { portBase: 3100, repoPath: '/c', plan: name }
    const agent = render({ repo: chess([onlyQueue(), manual], { claims: [claim] }), others: [other(HALT)], plan: name, view: 'agent', agent: 'f1' }).html
    expect(partIn(slotOf(mainOf(agent)).html, 'urgent').text).toMatch(/other-web/)
  })
})

describe('one remove dialog', () => {
  const repo = chess([onlyQueue()])
  const runs = listRuns(boardOf(repo), NOW)

  it('the header and sidebar ⋯ open the same dialog, which differs only in where focus goes back', () => {
    const open = (returnTo: string) => confirmView({ kind: 'confirm', seq: 1, target: removeTarget(repo, { repos: [repo], runs, returnTo })! })!
    const header = open(MENU_TRIGGER_ID)
    const side = open(moreButtonId(repo))
    expect(header.returnFocusTo).toBe(MENU_TRIGGER_ID)
    expect(side.returnFocusTo).toBe(moreButtonId(repo))
    expect({ ...side, returnFocusTo: '' }).toEqual({ ...header, returnFocusTo: '' })
    expect(header.details).toEqual([{ label: 'Folder', value: '/c' }])
  })

})

/** The header's top row (title, Auto-continue, ⋯) and its progress row (strip, wave, wave board link). */
function partsOf(html: string): { top: string; meta: string } {
  const header = headerOf(html)
  const progress = elementsIn(header, 'div').find((e) => e.attrs['aria-label'] === 'Run progress')?.html ?? ''
  return { top: progress ? header.slice(0, header.indexOf(progress)) : header, meta: progress }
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
    const engineer = { id: 'e1', session: 's', type: 'pod:engineer', tokens: 0, ended: true, branch: 'fix-scroll', startedAt: NOW - 600_000, lastAt: NOW - 60_000 }
    const repo = chess([], { claims: [FIX], agents: [engineer] })
    const fix = listRuns(boardOf(repo), NOW).find((r) => r.plan === 'fix-scroll')!
    const row: RunSummary = { repoId: 'chess', repo: 'chess-web', where: 'no active plan', state: 'idle' }
    // A fix run has the strip too, and no wave.
    const dom = renderDom(screenOf(propsOf([repo], { selected: fix })))
    expect(within(progressOf(dom)!).getByRole('switch', { name: 'Auto-continue' })).toBe(autoOf(dom))
    expect(within(progressOf(dom)!).getByRole('img', { name: '1 of 3 steps done' })).toBeTruthy()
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
    // A reason line: a dot in the blocked color, then the words.
    expect([alert.dataset['slot'], alert.dataset['tone']]).toEqual(['dot-line', 'blocked'])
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
  // Two repos: the open run's, and one whose row holds the ⋯ that opens the confirm.
  const other = (): BoardRepo => ({ ...chess([onlyQueue(), manual]), id: 'other', name: 'other-web', path: '/o' })
  const MORE = 'More for other-web'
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

  it.each(['{Enter}', '{Escape}'])('a cancelled removal gives focus back to the ⋯ that opened it (%s)', async (key) => {
    const dom = renderDom(screenOf(propsOf([chess([onlyQueue()]), other()])))
    await confirmFrom(dom, dom.getByRole('button', { name: MORE }), 'Remove repo', /Remove other-web/)
    await dom.user.keyboard(key)
    await gone(dom)
    await settled()
    expect(focused()).toBe(dom.getByRole('button', { name: MORE }))
  })

  it("goes to the header's ⋯ when that repo is gone", async () => {
    const dom = renderDom(screenOf(propsOf([chess([onlyQueue()]), other()])))
    await confirmFrom(dom, dom.getByRole('button', { name: MORE }), 'Remove repo', /Remove other-web/)
    dom.rerender(screenOf(propsOf([chess([onlyQueue()])])))
    expect(dom.queryByRole('button', { name: MORE, hidden: true })).toBeNull()
    await dom.user.keyboard('{Enter}')
    await gone(dom)
    await settled()
    expect(focused()).toBe(headerMore(dom))
  })

  it("gives focus back to the header's ⋯ after its own confirm", async () => {
    const dom = renderDom(screenOf(propsOf([chess([onlyQueue()])])))
    await confirmFrom(dom, headerMore(dom), 'Remove repo', /Remove chess-web/)
    await dom.user.keyboard('{Enter}')
    await gone(dom)
    await settled()
    expect(focused()).toBe(headerMore(dom))
  })

  // What the screen does around a confirmed removal: where the page falls back to while it runs, and where it goes.
  /** The screen on one run of two repos, with the confirm of Remove repo open from the header's ⋯. */
  async function confirming(over: Partial<ScreenProps> = {}) {
    const shown = propsOf([chess([onlyQueue()]), other()], { planFallback: vi.fn(), navigate: vi.fn() })
    const dom = renderDom(screenOf(shown))
    await confirmFrom(dom, headerMore(dom), 'Remove repo', /^Remove /)
    dom.rerender(screenOf({ ...shown, ...over }))
    return { dom, shown: { ...shown, ...over }, next: shown.runs.find((r) => r.repoId === 'other')! }
  }

  it('Remove repo: the page has a fallback while it runs, then goes to the next run', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const sent = server()
    const { dom, shown } = await confirming()
    const { planFallback, navigate } = shown
    const press = () => dom.user.click(within(dom.getByRole('dialog')).getByRole('button', { name: 'Remove' }))
    // Refused: no fallback stays, and the page doesn't move.
    await press()
    expect(sent.map((s) => s.path)).toEqual(['/api/actions/remove-repo'])
    const planned = vi.mocked(planFallback!).mock.lastCall![0]
    expect(shown.runs.map((r) => hashFor(r))).toContain(planned)
    expect(planned).not.toBe(hashFor(shown.selected!))
    sent[0]!.answer(409, { error: 'nope' })
    await dom.findByRole('alert')
    expect(planFallback).toHaveBeenLastCalledWith(undefined)
    expect(navigate).not.toHaveBeenCalled()
    // Done: the page goes to the planned run.
    await press()
    expect(planFallback).toHaveBeenLastCalledWith(planned)
    sent[1]!.answer(200, { outcome: 'removed' })
    await gone(dom)
    expect(vi.mocked(navigate!).mock.calls).toEqual([[planned]])
    expect(planFallback).toHaveBeenLastCalledWith(undefined)
  })

  it('Remove repo: another run showing closes the confirm, and the settings page stays put after it', async () => {
    const sent = server()
    const { dom, shown, next } = await confirming()
    dom.rerender(screenOf({ ...shown, selected: next }))
    await gone(dom)
    expect(sent).toEqual([])
    dom.unmount()

    const settings = await confirming({ settings: { back: '' } })
    await settings.dom.user.click(within(settings.dom.getByRole('dialog')).getByRole('button', { name: 'Remove' }))
    sent[0]!.answer(200, { outcome: 'removed' })
    await gone(settings.dom)
    expect(settings.shown.navigate).not.toHaveBeenCalled()
  })
})

describe('where the status is', () => {
  /** Every status of the header and of the flow, by where it sits. */
  const places = (dom: Dom) =>
    [...dom.container.querySelectorAll<HTMLElement>('main :is(header, [aria-label="Run flow"]) [data-slot="status"]')].map((s) => [
      s.closest('header') ? 'header' : s.closest('[data-slot="flow-canvas"]') ? 'box' : s.closest('button[aria-expanded]') ? 'line' : 'elsewhere',
      s.textContent,
    ])
  const measure = (px: number) => {
    vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(() => new DOMRect(0, 0, px, 40))
  }
  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it('is in the flow box of a wide page, and in the title row of the wave board and of a repo page', () => {
    measure(1000)
    const props = propsOf([chess([onlyQueue()])])
    const dom = renderDom(screenOf(props))
    expect(places(dom)).toEqual([['box', props.selected!.state]])
    // It is read, and it takes no press.
    const word = dom.container.querySelector('[data-slot="flow-canvas"] [data-slot="status"]')!
    expect(word.closest('[aria-hidden="true"]')).toBeNull()
    dom.rerender(screenOf({ ...props, view: 'board' }))
    expect(places(dom)).toEqual([['header', props.selected!.state]])
    const row: RunSummary = { repoId: 'chess', repo: 'chess-web', where: 'no active plan', state: 'needs-you' }
    dom.rerender(screenOf({ ...props, selected: row }))
    expect(places(dom)).toEqual([['header', 'needs you']])
  })

  it('is in the flow summary line of a narrow column, also once the flow is open', async () => {
    measure(383)
    const props = propsOf([chess([onlyQueue()])])
    const dom = renderDom(screenOf(props))
    expect(places(dom)).toEqual([['line', props.selected!.state]])
    await dom.user.click(dom.getByRole('button', { name: /all steps/ }))
    expect(dom.container.querySelector('[data-slot="flow-canvas"]')).not.toBeNull()
    expect(places(dom)).toEqual([['line', props.selected!.state]])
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
    expect(meta.search(/>Wave \d+ of \d+</)).toBeGreaterThan(-1)
    expect(meta.search(/>Wave \d+ of \d+</)).toBeLessThan(meta.indexOf('<a '))
  })
})


// Settings (settings §8): the sidebar foot's button, and the page in the main column on #settings.
describe('sidebar settings button', () => {
  const inDesktop = <T>(fn: () => T): T => onPage({ connectTerminals: () => Promise.resolve(), openAtLogin: async () => false, setOpenAtLogin: async (on: boolean) => on }, fn)
  const screen = (over: Partial<Parameters<typeof RunsScreen>[0]> = {}) => {
    const board = boardOf(chess([onlyQueue()], { branches: [] }))
    const runs = listRuns(board, NOW)
    return renderToStaticMarkup(
      createElement(RunsScreen, { board, stream: 'live', runs, selected: runs[0], view: 'pipeline', slice: undefined, now: NOW, storage: storage(), ...over }),
    )
  }

  it('the sidebar foot holds Settings after Add repo, in both builds', () => {
    for (const html of [screen(), inDesktop(() => screen())]) {
      // The sidebar's foot: what follows the runs.
      const foot = sideOf(html).split('</nav>')[1]!
      expect(buttonsIn(foot).map((b) => b.name)).toEqual(['Add repo', 'Settings'])
      // Not open: no current page, and the run screen in the main column.
      expect(foot).not.toMatch(/aria-current/)
      expect(elementsIn(tagIn(html, 'main').html, 'h1').map((h) => h.text)).toEqual(['Sparring ladder to Liem'])
    }
  })

  it('on #settings the main column is the settings page, beside the sidebar, with no run selected', () => {
    for (const html of [screen({ selected: undefined, settings: { back: '#/chess/sparring-ladder' } }), inDesktop(() => screen({ selected: undefined, settings: { back: '' } }))]) {
      expect(buttonsIn(sideOf(html)).find((b) => b.name === 'Settings')!.attrs['aria-current']).toBe('page')
      expect(sideOf(html)).not.toMatch(/aria-current="true"/)
      const main = tagIn(html, 'main').html
      // Back, then the title.
      expect(buttonsIn(main)[0]!.name).toBe('Back')
      expect(main.indexOf('>Back<')).toBeLessThan(main.search(/<h1[^>]*>Settings<\/h1>/))
      expect(main).toMatch(/Loading settings…/)
      // No run, no "No repos yet", no tabs.
      expect(main).not.toMatch(/No repos yet|<header|role="tab/)
    }
    // Before the first Board too: the page needs none.
    const early = screen({ board: undefined, runs: [], selected: undefined, settings: { back: '' } })
    expect(tagIn(tagIn(early, 'main').html, 'h1').text).toBe('Settings')
    expect(early).not.toMatch(/Connecting to the server/)
  })
})
