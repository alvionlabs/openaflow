// @vitest-environment jsdom
// The Archive on the whole page. Only the Board's stream and the server's answers are made up.
import { act, fireEvent, within } from '@testing-library/react'
import { createElement } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { buildRepoModel, type ArchivedPage, type ArchivedRun, type Board, type CardFlow, type FlowCard } from '@openaflow/model'
import { withAppRuns } from '@openaflow/model/testing'
import { renderDom, type Dom } from '../../../test/dom.ts'
import { App } from '../../App.tsx'

const stream = vi.hoisted(() => ({ onBoard: (_: unknown) => {} }))
vi.mock('../../board-client.ts', () => ({
  openBoardStream: (onBoard: (b: unknown) => void) => {
    stream.onBoard = onBoard
    return { stop: () => {} }
  },
}))

/** Noon today, by the machine's clock, so that the days are the same in every time zone. */
const NOON = new Date().setHours(12, 0, 0, 0)
const DAY = 24 * 60 * 60_000
const HOUR = 60 * 60_000
const row = (id: string, over: Partial<ArchivedRun> = {}): ArchivedRun => ({ id, repo: 'notes', name: id, about: 'Task', endedAt: NOON, by: 'finish', pr: { number: 7 }, ...over })

type Post = { path: string; body: unknown }
let posts: Post[] = []
/** What the server answers, by path. Anything else is `404 not found`. */
let answers: Record<string, () => { status: number; body: unknown } | Promise<{ status: number; body: unknown }>> = {}

const repo = { id: 'notes', name: 'notes', path: '/work/notes', source: 'registered' as const, model: buildRepoModel({ 'pod-docs/README.md': '# pod docs\n\npod docs: 2\n' }), agents: [], prs: [], claims: [] }
const send = (archive: ArchivedRun[] | undefined, over: Partial<Board> = {}) =>
  act(() => stream.onBoard({ generatedAt: Date.now(), gh: 'ok', repos: [repo], ...(archive ? { archive } : {}), ...over } satisfies Board))
const settle = () => act(async () => void (await new Promise((r) => setTimeout(r, 0))))
const go = async (hash: string) => {
  act(() => void (window.location.hash = hash))
  await settle()
  await settle()
}

beforeEach(() => {
  posts = []
  answers = { '/api/actions/archive-seen': () => ({ status: 200, body: { outcome: 'seen' } }) }
  Object.assign(window, {
    openaflow: {
      events: () => () => {},
      request: async (req: { method: string; path: string; body?: string }) => {
        if (req.method === 'POST') posts.push({ path: req.path, body: JSON.parse(req.body ?? 'null') })
        const answer = await (answers[req.path]?.() ?? { status: 404, body: { error: 'not found' } })
        return { status: answer.status, body: JSON.stringify(answer.body) }
      },
    },
  })
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
})
afterEach(() => {
  delete (window as { openaflow?: unknown }).openaflow
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

const main = (dom: Dom) => within(dom.getByRole('main'))
const archiveLink = (dom: Dom) => within(dom.getByRole('complementary')).queryByRole('link', { name: /^Archive/ })
const seen = () => posts.filter((p) => p.path === '/api/actions/archive-seen').map((p) => p.body)

describe('the list by day', () => {
  it('shows the runs of all repos by day, newest first, with the PR or that the user archived it', async () => {
    const dom = renderDom(createElement(App))
    send([
      row('older', { endedAt: NOON - 9 * DAY, by: 'user', pr: undefined }),
      row('early', { endedAt: NOON - HOUR, repo: 'meals', about: 'Plan' }),
      row('late', { pr: { number: 312 }, prs: [{ number: 312 }, { number: 314 }] }),
      row('between', { endedAt: NOON - DAY }),
    ])
    await go('#archive')
    expect(main(dom).getAllByRole('heading').map((h) => h.textContent).slice(0, 3)).toEqual(['Archive', 'Today', 'Yesterday'])
    expect(main(dom).getAllByRole('heading')).toHaveLength(4)
    const links = main(dom).getAllByRole('link')
    expect(links.map((a) => a.getAttribute('href'))).toEqual(['#archive/late', '#archive/early', '#archive/between', '#archive/older'])
    expect(links[0]!.textContent).toMatch(/late.*notes · Task.*PR #312, #314/)
    expect(links[1]!.textContent).toMatch(/early.*meals · Plan/)
    expect(links[3]!.textContent).toMatch(/Archived by you/)
    // Not by the sign's color alone.
    expect(links[0]!.textContent).toMatch(/Finished/)
    expect(window.location.hash).toBe('#archive')
  })

  it('says when it is empty, and has no link and claims nothing with no run store', async () => {
    const dom = renderDom(createElement(App))
    send([])
    await go('#archive')
    expect(main(dom).getByText(/Nothing is in the Archive/)).toBeTruthy()
    expect(archiveLink(dom)?.getAttribute('aria-current')).toBe('page')
    send(undefined)
    expect(archiveLink(dom)).toBeNull()
    expect(main(dom).queryByText(/Nothing is in the Archive/)).toBeNull()
    expect(main(dom).getByText(/can't be read/)).toBeTruthy()
  })
})

describe('new runs', () => {
  const two = [row('a', { isNew: true }), row('b', { isNew: true }), row('c', { by: 'user' })]
  const old = two.map(({ isNew: _, ...r }) => r)
  const tags = (dom: Dom) => main(dom).queryAllByText('new').map((e) => e.closest('a')!.getAttribute('href'))

  it('are counted on the link, marked seen once when the page shows them, and keep their tags until the user leaves', async () => {
    const dom = renderDom(createElement(App))
    send(two)
    await go('#/notes')
    expect([archiveLink(dom)!.textContent, archiveLink(dom)!.getAttribute('aria-label')]).toEqual(['Archive2', 'Archive, 2 new runs'])
    expect(seen()).toEqual([])
    await dom.user.click(archiveLink(dom)!)
    await settle()
    // Each Board is a new list.
    send([...two])
    await settle()
    expect(seen()).toEqual([{ ids: ['a', 'b'] }])
    // The server has them as seen now: the count is gone, and the tags stay.
    send(old)
    expect([archiveLink(dom)!.textContent, archiveLink(dom)!.getAttribute('aria-label')]).toEqual(['Archive', 'Archive'])
    expect(tags(dom)).toEqual(['#archive/a', '#archive/b'])
    // One that comes while the page is open.
    send([row('d', { isNew: true, endedAt: NOON + 1 }), ...old])
    await settle()
    expect(seen()).toEqual([{ ids: ['a', 'b'] }, { ids: ['d'] }])
    // One run and back is still the Archive.
    await go('#archive/a')
    send(old)
    await go('#archive')
    expect(tags(dom)).toEqual(['#archive/a', '#archive/b'])
    await go('#/notes')
    await go('#archive')
    expect(tags(dom)).toEqual([])
    expect(seen()).toHaveLength(2)
  })

  it('posts again at the next visit after a failure, and says nothing', async () => {
    answers['/api/actions/archive-seen'] = () => ({ status: 500, body: { error: 'disk full' } })
    const dom = renderDom(createElement(App))
    send(two)
    await go('#archive')
    send([...two])
    await settle()
    expect(seen()).toHaveLength(1)
    expect(dom.queryByRole('alert')).toBeNull()
    expect(main(dom).queryByText(/disk full/)).toBeNull()
    await go('#/notes')
    await go('#archive')
    expect(seen()).toEqual([{ ids: ['a', 'b'] }, { ids: ['a', 'b'] }])
  })
})

const card = (key: string, detail: string, over: Partial<FlowCard> = {}): FlowCard => ({ key, label: key, who: { icon: 'claude', name: 'Claude' }, state: 'done', detail, ...over })
const flow: CardFlow = {
  slots: [
    { key: 'first', cards: [card('Writer', 'wrote it', { log: { agent: 'w' }, terminal: 'm' })] },
    { key: 'second', cards: [card('A', 'made the clock', { log: { agent: 'a', time: '3 min' } }), card('B', 'made the sound')] },
  ],
}
const MARKER = '3c1f0e52-8f1d-4a55-9b0e-1d2c3b4a5f60'
const pageOf = (id: string, over: Partial<ArchivedPage> = {}): ArchivedPage => ({ ...row(id), startedAt: NOON - HOUR, left: [], ...over })
const ok = (body: unknown) => () => ({ status: 200, body })
const heading = (dom: Dom) => main(dom).getByRole('heading', { level: 1 }).textContent
/** An answer that the test gives when it wants to. */
function held() {
  let give = (_: { status: number; body: unknown }) => {}
  const answer = new Promise<{ status: number; body: unknown }>((r) => (give = r))
  return { answer: () => answer, give: async (body: unknown, status = 200) => (give({ status, body }), await settle(), await settle()) }
}

describe('one archived run', () => {
  it('shows its steps, PR, what was left, and the last screen, with nothing to type in or send', async () => {
    answers['/api/archive/a'] = ok(pageOf('a', { name: 'Add a clock', flow, session: MARKER, left: ['the branch add-clock'], pr: { number: 312, url: 'https://github.com/o/r/pull/312' }, prs: [312, 314].map((number) => ({ number, url: `https://github.com/o/r/pull/${number}` })) }))
    answers[`/api/sessions/${MARKER}/screen`] = ok({ text: 'All done. Bye.' })
    // The canvas draws its cards only once the browser has placed them, so the page gets sizes.
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(() => new DOMRect(0, 0, 900, 400))
    const dom = renderDom(createElement(App))
    send([row('a', { name: 'Add a clock' })])
    await go('#archive/a')
    expect(heading(dom)).toBe('Add a clock')
    const text = dom.getByRole('main').textContent
    expect(text).toMatch(/notes · Task/)
    expect(text).toMatch(/Started .*11:00.*Ended .*12:00/)
    for (const n of [312, 314]) expect(main(dom).getByRole('link', { name: `PR #${n}` }).getAttribute('href')).toBe(`https://github.com/o/r/pull/${n}`)
    expect(main(dom).getByText('the branch add-clock')).toBeTruthy()
    expect(main(dom).getByRole('region', { name: 'Run flow' }).textContent).toContain('wrote it')
    expect(main(dom).getByText('All done. Bye.')).toBeTruthy()
    // Only the stack is a button, beside the flow's own zoom and size controls: no log, terminal, or action opens.
    expect(dom.getByRole('main').querySelectorAll('button[data-slot="canvas-card"]')).toHaveLength(1)
    expect(main(dom).queryByRole('textbox')).toBeNull()
    expect(main(dom).queryByRole('tab')).toBeNull()
    expect(main(dom).queryByRole('button', { name: /Resume|Restore|Rename|More/ })).toBeNull()
    // A stack still lists its cards.
    // A click only: the canvas's drag handler can't take a made-up mouse press.
    act(() => void fireEvent.click(main(dom).getByRole('button', { name: /opens the list/ })))
    const list = within(main(dom).getByRole('list', { name: 'Steps in this stack' }))
    expect(list.getAllByRole('listitem').map((li) => li.textContent)).toEqual(['made the sound', 'made the clock3 min'])
    expect(list.queryByRole('button')).toBeNull()
    await dom.user.click(main(dom).getByRole('button', { name: 'Close the list' }))
    await dom.user.click(main(dom).getByRole('link', { name: 'Back to the Archive' }))
    await settle()
    expect(heading(dom)).toBe('Archive')
  })

  it('says what is missing, and drops a late answer for another run', async () => {
    const slow = held()
    answers['/api/archive/slow'] = slow.answer
    answers['/api/archive/bare'] = ok(pageOf('bare', { by: 'user', pr: undefined }))
    let broken = true
    answers['/api/archive/broken'] = () => (broken ? { status: 500, body: { error: 'x' } } : { status: 200, body: pageOf('broken') })
    const dom = renderDom(createElement(App))
    send([])
    await go('#archive/slow')
    await go('#archive/bare')
    await slow.give(pageOf('slow'))
    expect(heading(dom)).toBe('bare')
    expect(main(dom).getByText(/No steps were saved/)).toBeTruthy()
    expect(main(dom).getByText(/no saved screen/)).toBeTruthy()
    expect(main(dom).getByText('Archived by you')).toBeTruthy()
    await go('#archive/nothing')
    expect(main(dom).getByText(/isn't in the Archive/)).toBeTruthy()
    expect(main(dom).getByRole('link', { name: 'Back to the Archive' })).toBeTruthy()
    // A failed read isn't a missing run.
    await go('#archive/broken')
    expect(main(dom).queryByText(/isn't in the Archive/)).toBeNull()
    broken = false
    await dom.user.click(main(dom).getByRole('button', { name: 'Try again' }))
    await settle()
    expect(heading(dom)).toBe('broken')
  })
})
describe('restore', () => {
  const ID = '9d8e7f60-1a2b-4c3d-8e4f-5a6b7c8d9e0f'
  const gone = row(ID, { name: 'Add tags', by: 'user', canRestore: true, pr: undefined })
  const live = withAppRuns({
    ...repo,
    model: buildRepoModel({ 'pod-docs/README.md': '# pod docs\n\npod docs: 2\n', 'pod-docs/plans/x.md': '# Plan: x\n\n_Generated: 2026-12-20 · Status: active_\n' }),
    saved: [{ id: ID, kind: 'work' as const, ref: 'x', name: 'Add tags', startedAt: NOON, sessions: [] }],
    refs: ['x'],
  })
  const restores = () => posts.filter((p) => p.path === '/api/actions/restore-run').map((p) => p.body)
  const button = (dom: Dom) => main(dom).queryByRole('button', { name: 'Restore' })
  async function open(): Promise<Dom> {
    answers[`/api/archive/${ID}`] = ok(pageOf(ID, gone))
    answers['/api/archive/done'] = ok(pageOf('done', { by: 'user' }))
    const dom = renderDom(createElement(App))
    send([gone])
    await go(`#archive/${ID}`)
    return dom
  }

  it('shows only for a run that can come back, posts once, and opens the run when the Board has it', async () => {
    const reply = held()
    answers['/api/actions/restore-run'] = reply.answer
    const dom = await open()
    await dom.user.click(button(dom)!)
    await dom.user.click(button(dom)!)
    expect(restores()).toEqual([{ id: ID }])
    await reply.give({ outcome: 'restored', logged: true })
    await dom.user.click(button(dom)!)
    expect(restores()).toHaveLength(1)
    // The Board still has it as archived: its own link would lead back here.
    expect(window.location.hash).toBe(`#archive/${ID}`)
    send([], { repos: [live] })
    await settle()
    expect(window.location.hash).toBe('#/notes/x')
    await go('#archive/done')
    expect(button(dom)).toBeNull()
  })

  it('stays on the page that the user went to meanwhile', async () => {
    const reply = held()
    answers['/api/actions/restore-run'] = reply.answer
    const dom = await open()
    await dom.user.click(button(dom)!)
    await go('#archive')
    await reply.give({ outcome: 'restored', logged: true })
    send([], { repos: [live] })
    await settle()
    expect(window.location.hash).toBe('#archive')
  })

  it('says why it was refused, or to try again', async () => {
    let answer = { status: 409, body: { error: 'newer run' } as unknown }
    answers['/api/actions/restore-run'] = () => answer
    const dom = await open()
    const said = async (status: number, error: string) => {
      answer = { status, body: { error } }
      await dom.user.click(button(dom)!)
      await settle()
      return main(dom).getByRole('alert').textContent
    }
    expect(await said(409, 'newer run')).toMatch(/newer run .* in the sidebar/)
    expect(await said(409, 'finished')).toMatch(/finished/)
    expect(await said(409, 'nothing to restore')).toMatch(/Nothing is left to restore/)
    expect(await said(404, 'not a run')).toMatch(/Nothing is left to restore/)
    expect(await said(500, 'disk full')).toMatch(/try again/)
    expect(restores()).toHaveLength(5)
    expect(window.location.hash).toBe(`#archive/${ID}`)
  })
})
