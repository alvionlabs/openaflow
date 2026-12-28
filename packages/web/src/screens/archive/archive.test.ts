// @vitest-environment jsdom
// The Archive on the whole page. Only the Board's stream and the server's answers are made up.
import { act, within } from '@testing-library/react'
import { createElement } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { buildRepoModel, type ArchivedRun, type Board } from '@openaflow/model'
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
      row('late', { pr: { number: 312 } }),
      row('between', { endedAt: NOON - DAY }),
    ])
    await go('#archive')
    expect(main(dom).getAllByRole('heading').map((h) => h.textContent).slice(0, 3)).toEqual(['Archive', 'Today', 'Yesterday'])
    expect(main(dom).getAllByRole('heading')).toHaveLength(4)
    const links = main(dom).getAllByRole('link')
    expect(links.map((a) => a.getAttribute('href'))).toEqual(['#archive/late', '#archive/early', '#archive/between', '#archive/older'])
    expect(links[0]!.textContent).toMatch(/late.*notes · Task.*PR #312/)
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
