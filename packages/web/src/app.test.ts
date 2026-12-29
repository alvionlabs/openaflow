// @vitest-environment jsdom
import { act, within } from '@testing-library/react'
import { createElement } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { buildRepoModel, type Board, type BoardRepo } from '@openaflow/model'
import { withAppRuns } from '@openaflow/model/testing'
import { renderDom, type Dom } from '../test/dom.ts'
import { App } from './App.tsx'

// The whole page: the hash picks what `App` draws. Only the Board's stream and the server's answers are faked.

const stream = vi.hoisted(() => ({ onBoard: (_: unknown) => {} }))
vi.mock('./board-client.ts', () => ({
  openBoardStream: (onBoard: (b: unknown) => void) => {
    stream.onBoard = onBoard
    return { stop: () => {} }
  },
}))
vi.mock('./screens/runs/terminal/TerminalView.tsx', () => ({ TerminalView: () => null }))

const PLAN = ['# Plan: Side by side', '', '_Generated: 2026-12-20 · Status: active_', '', '## Sprint sequence', '', '| Sprint | Goal | Status | Depends on |', '|---|---|---|---|', '| one | One | active | — |', ''].join('\n')
const NOTE = '- `[2026-12-26 · PENDING · orchestrator → human]` Pick the font. **Resolution:** pending'
/** A repo with one run, and one note for the whole repo. */
const repoOf = (id: string): BoardRepo =>
  withAppRuns({
    id,
    name: id,
    path: `/work/${id}`,
    source: 'registered',
    model: buildRepoModel({ 'pod-docs/README.md': '# pod docs\n\npod docs: 2\n', 'pod-docs/plans/side.md': PLAN, 'pod-docs/handoff-queue.md': `# Handoff Queue\n\n${NOTE}\n` }),
    agents: [],
    prs: [],
    claims: [],
  })
const send = (...repos: BoardRepo[]) => act(() => stream.onBoard({ generatedAt: Date.now(), gh: 'ok', repos } satisfies Board))
/** Goes to a hash, as a link does. */
const go = async (dom: Dom, hash: string) => {
  act(() => void (window.location.hash = hash))
  await dom.waitFor(() => expect(window.location.hash).toBe(hash))
  await act(async () => void (await new Promise((r) => setTimeout(r, 0))))
}

beforeEach(() => {
  Object.assign(window, { openaflow: { connectTerminals: () => Promise.resolve() } })
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
  vi.stubGlobal('fetch', async () => new Response('{"error":"not found"}', { status: 404 }))
})
afterEach(() => {
  delete (window as { openaflow?: unknown }).openaflow
  vi.unstubAllGlobals()
})

describe('the page by its hash', () => {
  it("a repo with a run has its own page too, with the note for the whole repo", async () => {
    const dom = renderDom(createElement(App))
    send(repoOf('notes'))
    await go(dom, '#/notes')
    expect(dom.getByRole('heading', { level: 1 }).textContent).toBe('notes')
    await dom.user.click(dom.getByRole('tab', { name: 'Waiting 1' }))
    expect(within(dom.getByRole('tabpanel')).getByText('Pick the font.')).toBeTruthy()
  })

  it('New session with no repo in its hash stays on the repo it first shows, and Back leaves the page', async () => {
    const bare: BoardRepo = { ...repoOf('bare'), hosted: [], model: buildRepoModel({ '.openaflow/': '', '.openaflow/workflows/claude-pod/': '' }) }
    const dom = renderDom(createElement(App))
    send()
    await go(dom, '#settings')
    const steps = window.history.length
    await dom.user.click(dom.getByRole('link', { name: 'New session' }))
    await dom.waitFor(() => expect(dom.getByText(/no repos yet/)).toBeTruthy())
    const repo = () => dom.getByRole('combobox', { name: 'Repo' }).querySelector('[data-slot="select-value"]')!.textContent
    send(repoOf('ytb-feed'))
    await dom.user.type(dom.getByRole('textbox'), 'add a clock')
    expect(repo()).toBe('ytb-feed')
    // `bare` sorts first on the Board.
    send(bare, repoOf('ytb-feed'))
    expect([repo(), dom.getByRole('radio', { checked: true }).textContent]).toEqual(['ytb-feed', 'Plan'])
    expect(window.location.hash).toBe('#new/ytb-feed')
    // One step in the history, whatever repo it took.
    expect(window.history.length).toBe(steps + 1)
    act(() => window.history.back())
    await dom.waitFor(() => expect(window.location.hash).toBe('#settings'))
  })

  it('New session keeps the text and the pick after a look at a file, and through a reload there', async () => {
    let dom = renderDom(createElement(App))
    send(repoOf('notes'))
    await go(dom, '#new/notes')
    await dom.user.type(dom.getByRole('textbox'), 'add a clock')
    await dom.user.click(dom.getByRole('radio', { name: 'Task' }))
    const kept = () => [(dom.getByRole('textbox') as HTMLTextAreaElement).value, dom.getByRole('radio', { checked: true }).textContent]
    await go(dom, '#/notes/side/file/plans%2Fside.md')
    // The viewer has the whole window.
    expect(dom.queryByRole('navigation', { name: 'Runs' })).toBeNull()
    await go(dom, '#new/notes')
    expect(kept()).toEqual(['add a clock', 'Task'])
    await go(dom, '#/notes/side/file/plans%2Fside.md')
    window.dispatchEvent(new Event('pagehide'))
    dom.unmount()
    dom = renderDom(createElement(App))
    send(repoOf('notes'))
    await go(dom, '#new/notes')
    expect(kept()).toEqual(['add a clock', 'Task'])
  })
})

describe('a finished run leaves with its page', () => {
  const PATH = '/api/actions/archive-run'
  const SIDE = '3c1f0e52-8f1d-4a55-9b0e-1d2c3b4a5f60'
  const TASK = '9d8e7f60-1a2b-4c3d-8e4f-5a6b7c8d9e0f'
  type Post = { id: string; by: string; answer(status: number, body: object): Promise<void> }
  let posts: Post[]
  /** The run `side`, finished or not, a task with its engineer, and a second repo with a run. */
  const board = (over: { side?: boolean; task?: boolean } = {}) => {
    const repo = repoOf('notes')
    const engineer = { id: 'e1', session: 's-task', type: 'pod:engineer', tokens: 0, ended: true, branch: 'task-clock', startedAt: 1000, lastAt: 2000 }
    const at = (on: boolean | undefined) => (on ? { finishedAt: 5000 } : {})
    const saved = [
      { id: SIDE, kind: 'work' as const, ref: 'side', startedAt: 1000, sessions: [], ...at(over.side) },
      { id: TASK, kind: 'work' as const, ref: 'task-clock', startedAt: 1000, sessions: [], ...at(over.task) },
    ]
    return [{ ...repo, agents: [...repo.agents, engineer], refs: ['side', 'task-clock'], saved }, repoOf('other')]
  }
  const ids = () => posts.map((p) => p.id)
  const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms))
  const show = (hash: string) =>
    act(async () => {
      window.history.replaceState(null, '', hash)
      window.dispatchEvent(new Event('hashchange'))
    })
  beforeEach(() => {
    posts = []
    vi.useFakeTimers()
    const request = ({ path, body }: { path: string; body?: string }) =>
      new Promise((resolve) => {
        if (path === PATH) posts.push({ ...(JSON.parse(body!) as { id: string; by: string }), answer: (status, reply) => act(async () => resolve({ status, body: JSON.stringify(reply) })) })
      })
    Object.assign(window, { openaflow: { connectTerminals: () => new Promise(() => {}), events: () => () => {}, request } })
  })
  afterEach(() => vi.useRealTimers())

  it('stays in every view of its page, moves once the user leaves, and says nothing', async () => {
    window.location.hash = '#/notes/side'
    const dom = renderDom(createElement(App))
    send(...board())
    // It finishes while its page is open, in the wave board and the file viewer too.
    send(...board({ side: true }))
    for (const hash of ['#/notes/side/board', '#/notes/side/file/plans%2Fside.md', `#/notes/run/${SIDE}`, '#/notes/side']) {
      await show(hash)
      await wait(60_000)
      expect(ids(), hash).toEqual([])
    }
    await show('#settings')
    expect(posts).toMatchObject([{ id: SIDE, by: 'leave' }])
    await posts[0]!.answer(200, { outcome: 'archived', logged: true })
    expect(dom.container.querySelector('[data-slot="archive-message"]')!.textContent).toBe('')
    dom.unmount()

    // The view of an engineer is the run's page too. Another run, New session, and the Archive aren't.
    for (const away of ['#/other/side', '#new/notes', '#archive']) {
      posts = []
      window.location.hash = '#/notes/task-clock/agent/e1'
      const again = renderDom(createElement(App))
      send(...board({ task: true }))
      expect(window.location.hash).toBe('#/notes/task-clock/agent/e1')
      await wait(1000)
      expect(ids()).toEqual([])
      await show(away)
      expect(ids(), away).toEqual([TASK])
      again.unmount()
    }
  })

  it('goes at once when its page is not open, one try at a time, and again 30 s after a failed one', async () => {
    window.location.hash = '#/other/side'
    renderDom(createElement(App))
    send(...board({ side: true }))
    expect(ids()).toEqual([SIDE])
    // The answer is still on its way: no Board and no wait sends another.
    send(...board({ side: true }))
    await wait(60_000)
    expect(ids()).toEqual([SIDE])
    await posts[0]!.answer(500, { error: 'not saved' })
    await wait(29_000)
    expect(ids()).toEqual([SIDE])
    await wait(2000)
    expect(ids()).toEqual([SIDE, SIDE])
    // The user opened it before the next try, so it stays.
    await posts[1]!.answer(500, { error: 'not saved' })
    await show('#/notes/side')
    await wait(60_000)
    expect(ids()).toHaveLength(2)
    // A store that is locked for a moment answers the same as none, so the tries go on until the run moved.
    await show('#/other/side')
    expect(ids()).toHaveLength(3)
    await posts[2]!.answer(409, { error: 'no run store' })
    await wait(31_000)
    expect(ids()).toHaveLength(4)
    await posts[3]!.answer(200, { outcome: 'archived', logged: true })
    const [notes, other] = board()
    send({ ...notes!, refs: ['task-clock'], saved: notes!.saved!.slice(1) }, other!)
    await wait(120_000)
    expect(ids()).toHaveLength(4)
  })
})
