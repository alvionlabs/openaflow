// @vitest-environment jsdom
import { within } from '@testing-library/react'
import { createElement } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { buildRepoModel, listRows, type AgentRun, type ArchivedRun, type Board, type BoardRepo, type HostedSession, type RunSummary } from '@openaflow/model'
import { withAppRuns, withAppSession } from '@openaflow/model/testing'
import { renderDom, type Dom } from '../../../../test/dom.ts'
import { RunsScreen } from '../RunsScreen.tsx'
import type { TabStorage } from '../tab-memory.ts'
import { hashAfterRemove, removeTarget } from '../repo-actions/remove-flow.ts'
import { FOLDED_KEY } from './folded-repos.ts'
import { repoGroups, sidebarOrder } from './sidebar-view.ts'

vi.mock('../terminal/TerminalView.tsx', () => ({ TerminalView: ({ id }: { id: string }) => `terminal ${id}` }))

const NOW = Date.UTC(2026, 11, 26, 12)
const MIN = 60_000

const planDoc = (title: string) =>
  [`# Plan: ${title}`, '', '_Generated: 2026-12-20 · Status: active_', '', '## Sprint sequence', '', '| Sprint | Goal | Status | Depends on |', '|---|---|---|---|', '| one | One | active | — |', ''].join('\n')
type Plan = { title?: string; at?: number }
/** A repo whose plans the app runs; `at` is when an engineer of the plan last wrote. */
function repoOf(name: string, plans: Record<string, Plan> = {}, over: Partial<BoardRepo> = {}, queue: string[] = []): BoardRepo {
  const files: Record<string, string> = { 'pod-docs/README.md': '# pod docs\n\npod docs: 2\n', 'pod-docs/handoff-queue.md': ['# Handoff Queue', '', ...queue, ''].join('\n') }
  for (const [slug, p] of Object.entries(plans)) files[`pod-docs/plans/${slug}.md`] = planDoc(p.title ?? slug)
  const agents = Object.entries(plans).flatMap(([plan, p]): AgentRun[] => (p.at === undefined ? [] : [{ id: plan, session: 's', type: 'pod:sprint-planner', plan, tokens: 0, ended: true, lastAt: p.at }]))
  return withAppRuns({ id: name, name, path: `/work/${name}`, source: 'registered', model: buildRepoModel(files), agents, prs: [], claims: [], ...over })
}
const blocked = (plan: string) => `- \`[2026-12-26 · BLOCKED · orchestrator → human${plan && ` · plan: ${plan}`}]\` Stuck. **Resolution:** pending`
const talk = (over: Partial<HostedSession> = {}): HostedSession => ({ marker: 'm', sessionId: 't', liveSession: 't', sessions: ['t'], skill: 'plain', startedAt: NOW - MIN, state: 'live', hooked: true, prompted: true, ...over })
const boardOf = (repos: BoardRepo[], over: Partial<Board> = {}): Board => ({ generatedAt: NOW, gh: 'ok', repos, ...over })
const groupsOf = (...repos: BoardRepo[]) => repoGroups(repos, listRows(boardOf(repos), NOW), NOW)

function storage(value: string | null = null): TabStorage & { value: () => string | null } {
  const kept = new Map<string, string>(value === null ? [] : [[FOLDED_KEY, value]])
  return { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => void kept.set(k, v), removeItem: (k) => void kept.delete(k), value: () => kept.get(FOLDED_KEY) ?? null }
}
/** The whole screen, on the row that `pick` finds, else with none selected (a page that shows no run). */
function show(board: Board, pick?: (r: RunSummary) => boolean, store: TabStorage = storage()): Dom {
  const rows = listRows(board, NOW)
  const selected = pick && rows.find(pick)
  const page = selected ? {} : { settings: { back: '' } }
  return renderDom(createElement(RunsScreen, { board, stream: 'live', runs: rows, selected, view: 'pipeline', slice: undefined, now: NOW, storage: store, navigate: () => {}, ...page }))
}
const side = (dom: Dom) => within(dom.getByRole('navigation', { name: 'Runs' }))
const signs = (dom: Dom) => [...dom.getByRole('navigation', { name: 'Runs' }).querySelectorAll('a [data-sign]')].map((e) => e.getAttribute('data-sign'))

describe('runs grouped by repo', () => {
  it('keeps the order of the repos whatever their runs do, with the newest activity first inside each', () => {
    const at = (alpha: Record<string, Plan>, beta: Record<string, Plan>) => groupsOf(repoOf('alpha', alpha), repoOf('beta', beta)).map((g) => [g.repo.name, g.runs.map((r) => r.name)])
    expect(at({ old: { at: NOW - 60 * MIN }, never: {}, fresh: { at: NOW - MIN } }, { b: { at: NOW } })).toEqual([
      ['alpha', ['fresh', 'old', 'never']],
      ['beta', ['b']],
    ])
    expect(at({ old: { at: NOW }, never: {}, fresh: { at: NOW - MIN } }, {})).toEqual([
      ['alpha', ['old', 'fresh', 'never']],
      ['beta', []],
    ])
  })

  it("counts a run's session as activity, but not each step of a turn at work", () => {
    const plans = (slug: string) => ({ plans: [{ slug, at: 1 }] })
    const order = (turn: HostedSession['turn']) => {
      const repo = repoOf('alpha', { a: {}, b: { at: NOW - 30 * MIN } }, { hosted: [] })
      const busy = withAppSession(repo, 'a', { startedAt: NOW - 60 * MIN, ...(turn ? { turn } : {}), ...plans('a') })
      return groupsOf(withAppSession(busy, 'b', plans('b')))[0]!.runs.map((r) => r.name)
    }
    expect(order({ state: 'working', at: NOW })).toEqual(['b', 'a'])
    expect(order({ state: 'asks', at: NOW })).toEqual(['a', 'b'])
  })

  it('names a session with no plan by its kind of work, never by the repo, also where the docs cannot be read', () => {
    const bare = { model: buildRepoModel({}) }
    const [notes, planning, waits, unread] = groupsOf(
      withAppSession(repoOf('notes', { old: { at: NOW - 5 * MIN }, x: { at: NOW } }, { hosted: [talk()] }), 'x', { plans: ['x', 'old'].map((slug) => ({ slug, at: 1 })) }),
      repoOf('planning', {}, { hosted: [talk({ skill: 'plan' })] }),
      repoOf('waits', {}, { hosted: [talk({ turn: { state: 'asks', at: NOW } })] }),
      repoOf('unread', {}, { ...bare, hosted: [talk()] }),
    )
    // It sits among the runs by its own newest activity.
    expect(notes!.runs.map((r) => r.name)).toEqual(['x', 'Just talk', 'old'])
    expect(planning!.runs).toMatchObject([{ name: 'Plan session', sign: 'running', href: '#/planning' }])
    expect(waits).toMatchObject({ needsYou: true, runs: [{ name: 'Just talk', sign: 'needs-you', word: 'needs you' }] })
    expect(unread).toMatchObject({ trouble: 'Not set up yet', runs: [{ name: 'Just talk', sign: 'running' }] })
  })

  it('counts the notes for the whole repo on its row, and says why a repo shows no runs', () => {
    const groups = groupsOf(
      repoOf('alpha', { x: {} }, {}, [blocked(''), blocked('x'), blocked('')]),
      repoOf('gone', {}, { error: 'repo folder not found' }),
      repoOf('old', {}, { model: buildRepoModel({ 'pod-docs/README.md': '# pod docs\n\npod docs: 1\n' }) }),
    )
    expect(groups.map((g) => [g.notes, g.trouble])).toEqual([
      [2, undefined],
      [0, 'Repo folder not found'],
      [0, 'Update pod to see its runs'],
    ])
    // Where the page goes when a run leaves: down the sidebar, a repo with no run by its own page.
    expect(sidebarOrder(groups, undefined).map((r) => [r.repoId, r.plan])).toEqual([['alpha', 'x'], ['gone', undefined], ['old', undefined]])
  })
})

describe('saved runs in the sidebar', () => {
  const talkId = '3c1f0e52-8f1d-4a55-9b0e-1d2c3b4a5f60'
  const planId = '9d8e7f60-1a2b-4c3d-8e4f-5a6b7c8d9e0f'
  const board = (nameFrom: 'text' | 'claude' | 'user' = 'text', name = 'why is the build slow') => {
    const repo = repoOf('notes', { x: { at: NOW - 60 * MIN } })
    const saved: BoardRepo['saved'] = [
      { id: planId, kind: 'work', ref: 'x', name: 'Add tags', nameFrom: 'claude', startedAt: NOW - 90 * MIN, sessions: [] },
      { id: talkId, kind: 'talk', name, nameFrom, startedAt: NOW - MIN, sessions: ['m'] },
    ]
    return boardOf([{ ...repo, saved, hosted: [...(repo.hosted ?? []), talk()] }])
  }
  const links = (dom: Dom) => side(dom).getAllByRole('link', { name: /, (running|idle)/ }).map((l) => [l.getAttribute('aria-label'), l.getAttribute('href')])

  it("lists a run with no plan by its name, beside the plan runs, and the repo's page doesn't repeat its session", () => {
    const dom = show(board(), (r) => r.id === talkId)
    expect(links(dom)).toEqual([['why is the build slow, running', `#/notes/run/${talkId}`], ['Add tags, idle', '#/notes/x']])
    expect(side(dom).getAllByRole('link', { current: true }).map((l) => l.getAttribute('href'))).toEqual([`#/notes/run/${talkId}`])
    expect(dom.getByRole('heading', { level: 1 }).textContent).toBe('why is the build slow')
    dom.unmount()
    // The page of the repo: its own row is the marked one, and it shows no session.
    const page = show(board(), (r) => r.plan === undefined && r.id === undefined)
    expect(side(page).getAllByRole('link', { current: true }).map((l) => l.getAttribute('href'))).toEqual(['#/notes'])
    expect(within(page.getByRole('main')).queryByText('Just talk')).toBeNull()
  })

  it("marks a name from the user's text as temporary, until Claude's title or a rename replaces it", () => {
    const temporary = (b: Board) => {
      const dom = show(b, (r) => r.id === talkId)
      const names = [...dom.container.querySelectorAll('nav [data-slot="run-name"][data-temporary]')].map((e) => e.textContent)
      dom.unmount()
      return names
    }
    expect(temporary(board('text'))).toEqual(['why is the build slow'])
    expect(temporary(board('claude', 'Slow build'))).toEqual([])
    expect(temporary(board('user', 'Build time'))).toEqual([])
  })
})

describe('a finished run', () => {
  it('says so in the sidebar and on its flow, and not by color alone', () => {
    const repo = repoOf('notes', { x: { at: NOW - MIN } })
    const saved: BoardRepo['saved'] = [{ id: '9d8e7f60-1a2b-4c3d-8e4f-5a6b7c8d9e0f', kind: 'work', ref: 'x', name: 'Add tags', nameFrom: 'claude', startedAt: NOW - 90 * MIN, finishedAt: NOW - MIN, sessions: [] }]
    const dom = show(boardOf([{ ...repo, saved }]), (r) => r.plan === 'x')
    // A check and the word, each apart from the color.
    expect(side(dom).getByRole('link', { current: true }).getAttribute('aria-label')).toBe('Add tags, finished')
    expect(signs(dom)).toEqual(['finished'])
    expect(side(dom).getByTitle('Finished').parentElement!.querySelector('[data-sign] svg')).toBeTruthy()
    const flow = within(dom.getByRole('region', { name: 'Run flow' }))
    expect(flow.getByText('finished')).toBeTruthy()
    expect(dom.container.querySelector('[data-slot="flow-canvas"]')!.getAttribute('data-tone')).toBe('finished')
  })
})

describe('the sidebar on the page', () => {
  it('a run is a sign and its full name, and its link says the status that hover shows', () => {
    const long = `${'a'.repeat(80)} keep_the_ports off-the-server`
    const repo = repoOf('alpha', { x: { title: long, at: NOW } }, {}, [blocked('x')])
    const dom = show(boardOf([repo], { autoContinue: [{ repoId: 'alpha', run: 'x' }] }), (r) => r.plan === 'x')
    const link = side(dom).getByRole('link', { current: true })
    expect(link.getAttribute('aria-label')).toBe(`${long}, blocked, auto-continue on`)
    expect(link.textContent).toBe(long)
    expect(side(dom).getByTitle('Blocked').textContent).toBe(long)
    expect(signs(dom)).toEqual(['blocked'])
    expect(link.querySelector('[title="Auto-continue on"] svg')).toBeTruthy()
    expect(side(dom).queryByText('blocked')).toBeNull()
  })

  it('folds a repo by keys, for the next load too, and then shows a dot while a run there needs you', async () => {
    const board = boardOf([repoOf('alpha', { x: { at: NOW }, y: {} }, {}, [blocked('x')]), repoOf('beta', { z: {} }), repoOf('empty')])
    const store = storage()
    const dom = show(board, (r) => r.plan === 'x', store)
    const chevron = (name: string) => side(dom).getByRole('button', { name: `Runs in ${name}` })
    const dot = () => side(dom).queryAllByRole('img', { name: 'A run here needs you' })
    expect(side(dom).getAllByText('No runs yet')).toHaveLength(1)
    expect(dot()).toHaveLength(0)
    for (const name of ['alpha', 'beta', 'empty']) {
      chevron(name).focus()
      await dom.user.keyboard('{Enter}')
      expect(chevron(name).getAttribute('aria-expanded')).toBe('false')
    }
    await dom.waitFor(() => expect(side(dom).queryByRole('link', { name: /^x, / })).toBeNull())
    // Only alpha has a run that needs you. Its row says that it holds the open run.
    expect(dot()).toHaveLength(1)
    expect(side(dom).getByRole('link', { name: 'alpha, holds the open run' }).closest('[data-slot="repo-group"]')!.contains(dot()[0]!)).toBe(true)
    dom.unmount()
    const again = show(board, (r) => r.plan === 'x', store)
    expect(side(again).queryByRole('link', { name: /^x, / })).toBeNull()
    await again.user.click(side(again).getByRole('button', { name: 'Runs in alpha' }))
    expect(side(again).getByRole('link', { name: /^x, / })).toBeTruthy()
    expect(JSON.parse(store.getItem(FOLDED_KEY)!)).toEqual(['/work/beta', '/work/empty'])
    // Junk in the storage folds nothing.
    again.unmount()
    expect(side(show(board, undefined, storage('{"a":1}'))).getAllByRole('link', { name: /, (idle|blocked)/ })).toHaveLength(3)
  })

  it("the + starts work in its own repo, and the name opens the repo's page", () => {
    const twin = (id: string, path: string) => repoOf('notes', {}, { id, path }, id === 'a' ? [blocked('')] : [])
    const dom = show(boardOf([twin('a', '/home/me/notes'), twin('b', '/work/notes')]), (r) => r.repoId === 'a')
    const hrefs = (name: string) => side(dom).getByRole('link', { name }).getAttribute('href')
    expect([hrefs('New session in notes (me)'), hrefs('New session in notes (work)')]).toEqual(['#new/a', '#new/b'])
    expect([hrefs('notes (me), 1 note for the whole repo'), hrefs('notes (work)')]).toEqual(['#/a', '#/b'])
    // The repo's page is open, so its row is the one that is marked.
    expect(side(dom).getAllByRole('link', { current: true }).map((l) => l.getAttribute('href'))).toEqual(['#/a'])
  })

  it('a session that joins no run is the marked one on the page of its repo, whose header names it too', () => {
    const dom = show(boardOf([repoOf('notes', {}, { hosted: [talk()] })]), (r) => r.plan === undefined)
    expect(side(dom).getAllByRole('link', { current: true }).map((l) => l.getAttribute('aria-label'))).toEqual(['Just talk, running'])
    expect(within(dom.getByRole('heading', { level: 1, name: 'notes' }).closest('header')!).getByText('Just talk')).toBeTruthy()
  })
})

describe('sessions that archived runs left open', () => {
  const at = (marker: string, startedAt: number, over: Partial<HostedSession> = {}) => talk({ marker, sessionId: marker, liveSession: marker, sessions: [marker], startedAt, ...over })
  const row = (name: string, openSessions?: string[]): ArchivedRun => ({ id: name, repo: 'notes', name, about: 'Task', endedAt: NOW, by: 'user', ...(openSessions ? { openSessions } : {}) })
  const archive = [row('Fix the login', ['old']), row('Add tags', ['new']), row('Long gone')]
  const page = (...hosted: HostedSession[]) => {
    vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
    ;(window as { openaflow?: unknown }).openaflow = { connectTerminals: () => new Promise(() => {}) }
    const dom = show(boardOf([repoOf('notes', {}, { hosted })], { archive }), (r) => r.plan === undefined)
    return { dom, picker: () => dom.queryByRole('combobox', { name: 'Session' }), open: () => dom.user.click(dom.getByRole('tab', { name: 'Terminal' })) }
  }
  afterEach(() => {
    vi.unstubAllGlobals()
    delete (window as { openaflow?: unknown }).openaflow
  })

  it('are each reachable on the page of the repo, by the name of its run', async () => {
    const { dom, picker, open } = page(at('old', NOW - 9 * MIN), at('gone', NOW - 5 * MIN, { state: 'ended' }), at('new', NOW - MIN), at('lone', NOW - 8 * MIN, { skill: 'research' }))
    await open()
    expect(dom.getByRole('tabpanel').textContent).toContain('terminal new')
    expect(picker()).not.toBeNull()
    expect(picker()!.textContent).toContain('Add tags')
    await dom.user.click(picker()!)
    expect((await dom.findAllByRole('option')).map((o) => o.textContent)).toEqual([expect.stringMatching(/^Add tags/), expect.stringMatching(/^Research/), expect.stringMatching(/^Fix the login/)])
    await dom.user.click(dom.getByRole('option', { name: /Fix the login/ }))
    await dom.waitFor(() => expect(dom.getByRole('tabpanel').textContent).toContain('terminal old'))
    expect(dom.getByRole('tabpanel').textContent).not.toContain('terminal new')
    expect(picker()!.textContent).toContain('Fix the login')
  })

  it('one alone needs no list, and neither does a run', async () => {
    const { dom, picker, open } = page(at('old', NOW - 9 * MIN), at('gone', NOW - MIN, { state: 'ended' }))
    await open()
    expect(dom.getByRole('tabpanel').textContent).toContain('terminal old')
    expect(picker()).toBeNull()
  })
})

describe('a session where the docs cannot be read', () => {
  it('reads the same in the header as in the sidebar', () => {
    const files = { '.openaflow/': '', '.openaflow/workflows/claude-pod/': '' }
    const mapping = (over: Partial<HostedSession> = {}) => boardOf([repoOf('notes', {}, { model: buildRepoModel(files), hosted: [talk({ skill: 'init', ...over })] })])
    const header = (dom: Dom) => dom.getByRole('heading', { level: 1, name: 'notes' }).closest('header')!.querySelector('[data-slot="status"]')?.textContent
    for (const [over, word] of [[{}, 'running'], [{ turn: { state: 'asks', at: NOW } }, 'needs you'], [{ state: 'ended', endedAt: NOW }, 'idle']] as [Partial<HostedSession>, string][]) {
      const dom = show(mapping(over), (r) => r.plan === undefined)
      expect(side(dom).getByRole('link', { current: true }).getAttribute('aria-label')).toBe(`Map session, ${word}`)
      expect(header(dom)).toBe(word)
      dom.unmount()
    }
    // With no session, the header says what the repo needs.
    expect(header(show(boardOf([repoOf('notes', {}, { model: buildRepoModel(files) })]), (r) => r.plan === undefined))).toBe('needs map')
  })
})

describe("the ⋯ on a repo's row", () => {
  const board = boardOf([repoOf('alpha', { x: {}, y: {} }), repoOf('claimed', {}, { source: 'claim' })])

  it('is there on each repo, starts work in that repo, and removes it, or says why a port claim keeps it', async () => {
    const dom = show(board, (r) => r.plan === 'x')
    expect(side(dom).getAllByRole('button', { name: /^More for/ }).map((b) => b.getAttribute('aria-label'))).toEqual(['More for alpha', 'More for claimed'])
    await dom.user.click(side(dom).getByRole('button', { name: 'More for alpha' }))
    await dom.findByRole('menu')
    expect(dom.getAllByRole('menuitem').map((i) => [i.textContent, i.getAttribute('href')])).toEqual([
      ['New session', side(dom).getByRole('link', { name: 'New session in alpha' }).getAttribute('href')],
      ['Remove repo', null],
    ])
    await dom.user.click(dom.getByRole('menuitem', { name: 'Remove repo' }))
    expect(await dom.findByRole('dialog', { name: 'Remove alpha?' })).toBeTruthy()
    // It is here only because of a claim that a run may still hold: nothing to confirm.
    await dom.user.click(dom.getByRole('button', { name: 'Cancel' }))
    await dom.user.click(await dom.findByRole('button', { name: 'More for claimed' }))
    await dom.user.click(await dom.findByRole('menuitem', { name: 'Remove repo' }))
    expect(within(await dom.findByRole('dialog', { name: "claimed can't be removed yet" })).getAllByRole('button').map((b) => b.textContent)).toEqual(['Close'])
  })

  it('after a removal the page goes to the next repo, from a run of it and from its own page', () => {
    const repos = ['alpha', 'beta', 'gamma'].map((name) => repoOf(name, { x: {} }))
    const rows = listRows(boardOf(repos), NOW)
    const after = (id: string, plan: string | undefined) => {
      const selected = rows.find((r) => r.repoId === id && r.plan === plan)!
      const target = removeTarget(repos.find((r) => r.id === id), { repos, runs: rows, returnTo: '' })!
      return hashAfterRemove(sidebarOrder(repoGroups(repos, rows, NOW), selected), selected, target)
    }
    for (const plan of ['x', undefined]) {
      expect([after('alpha', plan), after('beta', plan), after('gamma', plan)], `from ${plan ?? 'its page'}`).toEqual(['#/beta/x', '#/gamma/x', '#/beta/x'])
    }
  })

  it('works by keys, and Escape closes it with focus on its own ⋯', async () => {
    const dom = show(board, (r) => r.plan === 'x')
    const more = side(dom).getByRole('button', { name: 'More for alpha' })
    more.focus()
    await dom.user.keyboard('{Enter}')
    await dom.waitFor(() => expect(document.activeElement?.textContent).toBe('New session'))
    await dom.user.keyboard('{Escape}')
    await dom.waitFor(() => expect(dom.queryByRole('menu')).toBeNull())
    await dom.waitFor(() => expect(document.activeElement).toBe(more))
  })
})
