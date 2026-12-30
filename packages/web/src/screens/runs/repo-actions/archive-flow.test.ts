// @vitest-environment jsdom
import { act, fireEvent, within } from '@testing-library/react'
import { createElement } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { buildRepoModel, type ArchivedRun, type Board, type BoardRepo, type HostedSession } from '@openaflow/model'
import { renderDom, type Dom } from '../../../../test/dom.ts'
import { App } from '../../../App.tsx'

// Archive by hand on the whole page: the ⋯ menu, the stop bar, the dialog, and the message after it. Only the Board's stream
// and the server's answers are faked.

const stream = vi.hoisted(() => ({ onBoard: (_: unknown) => {} }))
vi.mock('../../../board-client.ts', () => ({
  openBoardStream: (onBoard: (b: unknown) => void) => {
    stream.onBoard = onBoard
    return { stop: () => {} }
  },
}))
vi.mock('../terminal/TerminalView.tsx', () => ({ TerminalView: () => null }))

const NAMES = { a: 'Add a clock', b: 'Fix the scroll', c: 'Why is it slow' } as const
type Id = keyof typeof NAMES
/** The saved run's own id: a run's hash takes only a UUID. */
const uuid = (id: Id) => `${id.repeat(8)}-0000-4000-8000-000000000000`
/** One end for all runs: with a clock read for each, a millisecond could change their order. */
const ENDED_AT = Date.now()
const session = (marker: string): HostedSession => ({ marker, sessionId: marker, liveSession: marker, sessions: [marker], skill: 'task', startedAt: 1, state: 'ended', endedAt: ENDED_AT, hooked: true, prompted: true, resume: 'ok' })
/** The Board with these runs, newest first; every other one is in the Archive. */
const send = (...ids: Id[]) => {
  const repo: BoardRepo = {
    id: 'notes',
    name: 'notes',
    path: '/work/notes',
    source: 'registered',
    model: buildRepoModel({ 'pod-docs/README.md': '# pod docs\n\npod docs: 2\n', 'pod-docs/handoff-queue.md': '# Handoff Queue\n' }),
    agents: [],
    prs: [],
    claims: [],
    refs: [],
    hosted: ids.map((id) => session(`s-${id}`)),
    saved: ids.map((id, i) => ({ id: uuid(id), kind: 'work', name: NAMES[id], nameFrom: 'user', startedAt: 100 - i, sessions: [`s-${id}`] })),
  }
  const archive = (Object.keys(NAMES) as Id[]).filter((id) => !ids.includes(id)).map((id): ArchivedRun => ({ id: uuid(id), repo: 'notes', name: NAMES[id], about: 'Task', endedAt: 5, by: 'user', canRestore: true }))
  act(() => stream.onBoard({ generatedAt: Date.now(), gh: 'ok', repos: [repo], archive } satisfies Board))
}
type Post = { path: string; body: unknown; answer(status: number, body: object): Promise<void> }
let posts: Post[]
const archived = { outcome: 'archived', logged: true }
const atWork = (why: string) => ({ error: 'session at work', why })

beforeEach(() => {
  posts = []
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
  Object.assign(window, {
    openaflow: {
      connectTerminals: () => new Promise(() => {}),
      events: () => () => {},
      request: ({ path, body }: { path: string; body?: string }) =>
        new Promise((resolve) => {
          if (path.startsWith('/api/actions/')) posts.push({ path, body: JSON.parse(body!), answer: (status, reply) => act(async () => resolve({ status, body: JSON.stringify(reply) })) })
        }),
    },
  })
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  delete (window as { openaflow?: unknown }).openaflow
})

const go = (hash: string) =>
  act(async () => {
    window.location.hash = hash
    await new Promise((r) => setTimeout(r, 5))
  })
/** The page of run `id`. */
async function open(id: Id): Promise<Dom> {
  const dom = renderDom(createElement(App))
  send('a', 'b', 'c')
  await go(`#/notes/run/${uuid(id)}`)
  expect(title(dom)).toBe(NAMES[id])
  return dom
}
const title = (dom: Dom) => dom.getByRole('heading', { level: 1, hidden: true }).textContent
const settled = () => act(() => new Promise((r) => setTimeout(r, 20)))
async function fromMenu(dom: Dom): Promise<void> {
  await dom.user.click(dom.getByRole('button', { name: 'Menu' }))
  await dom.user.click(await dom.findByRole('menuitem', { name: 'Archive this run' }))
}
async function fromBar(dom: Dom): Promise<void> {
  if (dom.queryByRole('tab', { name: 'Terminal', selected: true }) === null) await dom.user.click(dom.getByRole('tab', { name: 'Terminal' }))
  await dom.user.click(dom.getByRole('button', { name: 'Archive' }))
}
const message = (dom: Dom) => dom.container.querySelector<HTMLElement>('[data-slot="archive-message"]')!

describe('archive by hand', () => {
  it('archives at one press when nothing is at work, and goes to the next run, also when the Board comes first', async () => {
    const dom = await open('b')
    await fromMenu(dom)
    expect(posts.map(({ path, body }) => ({ path, body }))).toEqual([{ path: '/api/actions/archive-run', body: { repoId: 'notes', id: uuid('b'), by: 'user' } }])
    expect(dom.queryByRole('dialog')).toBeNull()
    // The page never shows the Archive in between.
    send('a', 'c')
    expect([title(dom), window.location.hash]).toEqual([NAMES.c, `#/notes/run/${uuid('c')}`])
    await posts[0]!.answer(200, archived)
    await settled()
    expect([title(dom), document.activeElement]).toEqual([NAMES.c, dom.getByRole('heading', { level: 1 })])

    // The last one goes to the page of its repo. A second press while the first runs does nothing.
    send('c')
    await fromBar(dom)
    fireEvent.click(dom.getByRole('button', { name: 'Archiving…' }))
    await fromMenu(dom)
    expect(posts).toHaveLength(2)
    send()
    await posts[1]!.answer(200, archived)
    await settled()
    expect([title(dom), window.location.hash]).toEqual(['notes', '#/notes'])
  })

  it.each([['works', /Claude still works/], ['command', /background command/], ['asks', /Claude asks/], ['text', /text that you didn't send/], ['unknown', /can't tell/]])('asks first when the session is at work: %s', async (why, words) => {
    const dom = await open('a')
    await fromBar(dom)
    await posts[0]!.answer(409, atWork(why))
    const dialog = await dom.findByRole('dialog', { name: `Archive "${NAMES.a}"?` })
    expect(dialog.textContent).toMatch(words)
    expect(dialog.textContent).toMatch(/session ends.*nothing is deleted/)
    await dom.waitFor(() => expect(document.activeElement?.textContent).toBe('Cancel'))
    // Cancel changes nothing, and gives the focus back.
    await dom.user.keyboard('{Enter}')
    await dom.waitFor(() => expect(dom.queryByRole('dialog')).toBeNull())
    await dom.waitFor(() => expect(document.activeElement).toBe(dom.getByRole('button', { name: 'Archive' })))
    expect([title(dom), posts.length, message(dom).textContent]).toEqual([NAMES.a, 1, ''])
  })

  it('a confirm ends the session, and a failed one can be tried again', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const dom = await open('a')
    await fromMenu(dom)
    await posts[0]!.answer(409, atWork('works'))
    const confirm = () => within(dom.getByRole('dialog')).getByRole('button', { name: 'End the session and archive' })
    await dom.user.click(confirm())
    expect(posts[1]!.body).toEqual({ repoId: 'notes', id: uuid('a'), by: 'user', end: true })
    await posts[1]!.answer(500, { error: 'not saved' })
    expect(within(dom.getByRole('dialog')).getByRole('alert').textContent).toMatch(/try again/)
    expect(message(dom).textContent).toBe('')
    await dom.user.click(confirm())
    send('b', 'c')
    await posts[2]!.answer(200, archived)
    await dom.waitFor(() => expect(dom.queryByRole('dialog')).toBeNull())
    expect(title(dom)).toBe(NAMES.b)
  })

  it('stays on another run that the user opened meanwhile, and on a page with no run', async () => {
    const dom = await open('a')
    await fromMenu(dom)
    await go(`#/notes/run/${uuid('c')}`)
    send('b', 'c')
    await posts[0]!.answer(200, archived)
    expect(title(dom)).toBe(NAMES.c)
    await fromMenu(dom)
    await go('#settings')
    send('b')
    await posts[1]!.answer(200, archived)
    expect(window.location.hash).toBe('#settings')
  })
})

describe('the message after archive', () => {
  const link = (dom: Dom) => within(message(dom)).queryByRole('link')?.getAttribute('href')

  it('names the run and links to it, takes no focus, and a second one replaces it', async () => {
    const dom = await open('a')
    expect(message(dom).getAttribute('role')).toBe('status')
    await fromBar(dom)
    send('b', 'c')
    await posts[0]!.answer(200, archived)
    await settled()
    expect(message(dom).textContent).toContain(`"${NAMES.a}" moved to the Archive`)
    expect(link(dom)).toBe(`#archive/${uuid('a')}`)
    expect(document.activeElement).toBe(dom.getByRole('heading', { level: 1 }))
    await fromMenu(dom)
    send('c')
    await posts[1]!.answer(200, archived)
    expect([link(dom), dom.container.querySelectorAll('[data-slot="archive-message"]').length]).toEqual([`#archive/${uuid('b')}`, 1])
    // A press on its link opens the run there and ends it.
    await dom.user.click(within(message(dom)).getByRole('link'))
    await dom.waitFor(() => expect(window.location.hash).toBe(`#archive/${uuid('b')}`))
    expect(message(dom).textContent).toBe('')
  })

  it('stays about 8 s, and longer while the pointer or the focus is on it', async () => {
    const dom = await open('a')
    await fromMenu(dom)
    vi.useFakeTimers()
    send('b', 'c')
    await posts[0]!.answer(200, archived)
    const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms))
    const box = () => message(dom).parentElement!
    await wait(7_900)
    expect(link(dom)).toBe(`#archive/${uuid('a')}`)
    fireEvent.pointerEnter(box())
    await wait(60_000)
    expect(link(dom)).toBe(`#archive/${uuid('a')}`)
    act(() => within(box()).getByRole('button', { name: 'Close' }).focus())
    await wait(60_000)
    fireEvent.pointerLeave(box())
    await wait(60_000)
    expect(link(dom)).toBe(`#archive/${uuid('a')}`)
    act(() => (document.activeElement as HTMLElement).blur())
    await wait(7_900)
    expect(link(dom)).toBe(`#archive/${uuid('a')}`)
    await wait(200)
    expect(message(dom).textContent).toBe('')
  })

  it('a failure shows its error in place of a message, where it was pressed', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const dom = await open('a')
    await fromMenu(dom)
    await posts[0]!.answer(500, { error: 'not saved' })
    expect(dom.getAllByRole('alert').map((a) => a.textContent)).toEqual([expect.stringMatching(/try again/)])
    await fromBar(dom)
    expect(dom.queryByRole('alert')).toBeNull()
    await posts[1]!.answer(409, { error: 'no run store' })
    expect(dom.getAllByRole('alert').map((a) => a.closest('[data-slot="terminal-panel"]') !== null)).toEqual([true])
    expect([title(dom), message(dom).textContent]).toEqual([NAMES.a, ''])
  })
})
