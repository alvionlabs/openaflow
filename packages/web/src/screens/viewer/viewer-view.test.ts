// @vitest-environment jsdom
import { act } from '@testing-library/react'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { buildRepoModel, hashFor, type Board, type BoardRepo, type RepoFiles, type RunSummary } from '@openaflow/model'
import { RELOAD } from '../../actions-client.ts'
import { renderDom, type Dom } from '../../../test/dom.ts'
import { OPEN_FAILED, viewLink } from '../../view-client.ts'
import { ViewerScreen, ViewerScreenView } from './ViewerScreen.tsx'
import {
  FRAME_REFERRER,
  FRAME_SANDBOX,
  framePath,
  GONE,
  linkState,
  LOADING,
  NOT_IN_RUN,
  openUrl,
  shownLink,
  viewerView,
  type LinkAnswer,
  type LinkState,
  type Viewer,
} from './viewer-view.ts'

const ID = '0123456789abcdef0123456789abcdef'
const README = '# pod docs\n\npod docs: 2\n'
const planDoc = (title: string, sprints: string[]) =>
  [
    `# Plan: ${title}`,
    '',
    '_Generated: 2026-12-15 · Status: active_',
    '',
    '## Sprint sequence',
    '',
    '| Sprint | Goal | Status | Depends on |',
    '|--------|------|--------|------------|',
    ...sprints.map((s) => `| ${s} | g | active | — |`),
    '',
  ].join('\n')
const sprintDoc = (slug: string) =>
  [
    `# Sprint: ${slug}`,
    '',
    `_Slug: ${slug} · Status: active · Generated: 2026-12-15_`,
    '',
    '## Status board',
    '',
    '| Wave | Slice | Title | Branch | PR | Status | Confidence | Depends on |',
    '|------|-------|-------|--------|----|--------|------------|------------|',
    `| 1 | A1 | Title | ${slug}-A1 | — | pending | — | — |`,
    '',
  ].join('\n')

const under = (dir: string, files: RepoFiles): RepoFiles => Object.fromEntries(Object.entries(files).map(([rel, text]) => [`${dir}/${rel}`, text]))

const POD_FILES: RepoFiles = {
  'README.md': README,
  'plans/alpha.md': planDoc('Alpha plan', ['alpha-s1']),
  'plans/empty.md': planDoc('Empty plan', []),
  'plans/a b.md': planDoc('Spaced plan', []),
  // A plan whose slug is also a one-off run's claim name.
  'plans/task-x.md': planDoc('Task-named plan', []),
  'sprints/alpha-s1.md': sprintDoc('alpha-s1'),
  'reports/a b.html': '',
  'reports/alpha.html': '',
  'design-drafts/alpha-look.html': '',
  'research/alpha.md': '',
}

const repoOf = (id: string, files: RepoFiles): BoardRepo => ({
  id,
  name: id,
  path: `/r/${id}`,
  source: 'registered',
  model: buildRepoModel(files),
  agents: [],
  prs: [],
  claims: [],
})

const legacy = repoOf('e--a', under('pod-docs', POD_FILES))
const setUp = repoOf('e--w', { '.openaflow/': '', '.openaflow/workflows/pod/': '', ...under('.openaflow/workflows/pod/state', POD_FILES) })
const board: Board = { generatedAt: 1, gh: 'ok', repos: [legacy, setUp] } as unknown as Board

const run = (repoId: string, plan?: string, extra: Partial<RunSummary> = {}): RunSummary => ({
  repoId,
  repo: repoId,
  where: 'x',
  state: 'running',
  ...(plan === undefined ? {} : { plan }),
  ...extra,
})
const alpha = run('e--a', 'alpha')
const spaced = run('e--a', 'a b')
const key = (r: RunSummary, file: string) => ({ repoId: r.repoId, plan: r.plan, file })
const ok: LinkState = { status: 'ok', id: ID }

/** The view's state, narrowed to one kind. */
function as<K extends Viewer['kind']>(v: Viewer, kind: K): Extract<Viewer, { kind: K }> {
  expect(v.kind).toBe(kind)
  return v as Extract<Viewer, { kind: K }>
}

const html = (v: Viewer) => renderToStaticMarkup(createElement(ViewerScreenView, { viewer: v, onRetry: () => {}, onOpen: () => {} }))
const text = (s: string) => s.replace(/<[^>]*>/g, ' ').replace(/&#x27;/g, "'").replace(/\s+/g, ' ').trim()

/**
 * A page that measures: the screen is `px` wide until `to` changes it. jsdom lays nothing out, so the width of every box
 * is given here.
 */
function measuredPage(px: number) {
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
  return {
    /** How many elements are watched. */
    watched: () => [...watching.values()].reduce((n, w) => n + w.on.size, 0),
    /** A resize: every observer still watching hears the new width. */
    to(next: number) {
      width = next
      act(() => {
        for (const [o, w] of watching) {
          const entries = [...w.on].map((target) => ({ target, contentRect: new DOMRect(0, 0, width, 40) }) as unknown as ResizeObserverEntry)
          w.tell(entries, o as ResizeObserver)
        }
      })
    },
  }
}

/** Which form the files take: the list has a button for each group, and the dropdown has one button, `Files: <name>`. */
function formOf(dom: Dom): 'list' | 'dropdown' {
  const list = dom.queryAllByRole('button', { name: /^Report/ }).length
  const dropdown = dom.queryAllByRole('button', { name: /^Files/ }).length
  expect(list + dropdown).toBe(1)
  return list === 1 ? 'list' : 'dropdown'
}

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('states', () => {
  it('loading: no Board yet', () => {
    expect(viewerView(undefined, undefined, key(alpha, 'reports/alpha.html'))).toEqual({ kind: 'loading' })
    expect(text(html({ kind: 'loading' }))).toBe(LOADING)
  })

  it('gone: the Board has no such run; the back link goes to its hash', () => {
    const v = as(viewerView(board, undefined, { repoId: 'e--a', plan: 'gamma', file: 'reports/x.html' }), 'gone')
    expect(v.back).toEqual({ href: '#/e--a/gamma', label: 'gamma' })
    const page = html(v)
    expect(text(page)).toContain(GONE)
    expect(page).not.toContain('<iframe')
    expect(page).toContain('href="#/e--a/gamma"')
  })

  it('not in run: a path runFiles does not list, on a plan with files, a plan with none, and a one-off run', () => {
    for (const file of ['reports/nope.html', 'reports/../../package.json', 'README.md', 'reports', '']) {
      const v = as(viewerView(board, alpha, key(alpha, file), ok), 'not-in-run')
      expect(v.back).toEqual({ href: hashFor(alpha), label: 'Alpha plan' })
      expect(v.rail.map((g) => g.heading)).toEqual(['Report', 'Design', 'Research', 'Plan'])
      expect(v.rail.flatMap((g) => g.rows).some((r) => r.current)).toBe(false)
      const page = html(v)
      expect(text(page)).toContain(NOT_IN_RUN)
      expect(page).not.toContain('<iframe')
    }
    const empty = run('e--a', 'empty')
    const none = as(viewerView(board, empty, key(empty, 'reports/alpha.html'), ok), 'not-in-run')
    expect(none.rail.map((g) => g.heading)).toEqual(['Plan'])
    const oneOff = run('e--a', 'task-x', { fix: 'x' })
    expect(as(viewerView(board, oneOff, key(oneOff, 'reports/alpha.html'), ok), 'not-in-run').rail).toEqual([])
    // A run whose repo is not on the Board has no files either.
    const lost = run('e--gone', 'alpha')
    expect(viewerView(board, lost, key(lost, 'reports/alpha.html'), ok).kind).toBe('not-in-run')
  })

  it('ready: the frame path is /view/<id>/ and each segment of the path encoded', () => {
    const v = as(viewerView(board, spaced, key(spaced, 'reports/a b.html'), ok), 'ready')
    expect(v.frame).toBe(`/view/${ID}/reports/a%20b.html`)
    expect(v.title).toBe('a b.html')
    expect(v.ask).toEqual({ repoId: 'e--a', stateDir: 'pod-docs' })
    expect(v.back).toEqual({ href: hashFor(spaced), label: 'Spaced plan' })
  })

  it('ready on a set-up repo asks for its workflow state folder', () => {
    const r = run('e--w', 'alpha')
    const v = as(viewerView(board, r, key(r, 'research/alpha.md'), ok), 'ready')
    expect(v.ask).toEqual({ repoId: 'e--w', stateDir: '.openaflow/workflows/pod/state' })
    expect(v.frame).toBe(`/view/${ID}/research/alpha.md`)
  })

  it('ready before the id, or with a failed ask: no frame, and the words for the failure', () => {
    expect(as(viewerView(board, alpha, key(alpha, 'reports/alpha.html')), 'ready').frame).toBeUndefined()
    expect(as(viewerView(board, alpha, key(alpha, 'reports/alpha.html'), { status: 'asking' }), 'ready').frame).toBeUndefined()
    const retry = as(viewerView(board, alpha, key(alpha, 'reports/alpha.html'), { status: 'failed', message: OPEN_FAILED }), 'ready')
    expect(retry.frame).toBeUndefined()
    expect(retry.error).toEqual({ message: OPEN_FAILED, retry: true })
    const reload = as(viewerView(board, alpha, key(alpha, 'reports/alpha.html'), { status: 'failed', message: RELOAD, reload: true }), 'ready')
    expect(reload.error).toEqual({ message: RELOAD, retry: false })
    // A failure never leaves an old frame behind.
    expect(reload.frame).toBeUndefined()
  })
})

describe('link state', () => {
  it('keeps the id, or the words and whether only a reload helps', () => {
    expect(linkState({ ok: true, id: ID })).toEqual({ status: 'ok', id: ID })
    expect(linkState({ ok: false, message: OPEN_FAILED })).toEqual({ status: 'failed', message: OPEN_FAILED })
    expect(linkState({ ok: false, message: RELOAD, reload: true })).toEqual({ status: 'failed', message: RELOAD, reload: true })
  })
})

describe('frame path', () => {
  it('encodes each segment, never the slashes, and keeps names with #, ?, and %', () => {
    expect(framePath(ID, 'reports/a b.html')).toBe(`/view/${ID}/reports/a%20b.html`)
    expect(framePath(ID, 'research/a#b?c%d.md')).toBe(`/view/${ID}/research/a%23b%3Fc%25d.md`)
    expect(framePath(ID, 'design-drafts/ünï.png')).toBe(`/view/${ID}/design-drafts/%C3%BCn%C3%AF.png`)
  })

  it('takes only a 32 lowercase hex id', () => {
    for (const id of ['', ID.slice(1), ID.toUpperCase(), `${ID}0`, '../../api/board/0123456789abcdef', `${ID.slice(2)}/x`]) {
      expect(framePath(id, 'reports/a.html')).toBeUndefined()
      expect(as(viewerView(board, alpha, key(alpha, 'reports/alpha.html'), { status: 'ok', id }), 'ready').frame).toBeUndefined()
    }
  })

  it('Open in browser opens the frame address on the page origin', () => {
    expect(openUrl(`/view/${ID}/reports/a%20b.html`, 'http://127.0.0.1:3371')).toBe(`http://127.0.0.1:3371/view/${ID}/reports/a%20b.html`)
  })
})

describe('rail', () => {
  it('lists runFiles under the §11 headings in order, each row a link to its viewer hash; the open one is current', () => {
    const v = as(viewerView(board, alpha, key(alpha, 'design-drafts/alpha-look.html'), ok), 'ready')
    expect(v.rail).toEqual([
      { kind: 'report', heading: 'Report', rows: [{ name: 'alpha.html', path: 'reports/alpha.html', href: hashFor(alpha, 'file', 'reports/alpha.html'), current: false }] },
      { kind: 'design', heading: 'Design', rows: [{ name: 'alpha-look.html', path: 'design-drafts/alpha-look.html', href: hashFor(alpha, 'file', 'design-drafts/alpha-look.html'), current: true }] },
      { kind: 'research', heading: 'Research', rows: [{ name: 'alpha.md', path: 'research/alpha.md', href: hashFor(alpha, 'file', 'research/alpha.md'), current: false }] },
      {
        kind: 'plan',
        heading: 'Plan',
        rows: [
          { name: 'alpha.md', path: 'plans/alpha.md', href: hashFor(alpha, 'file', 'plans/alpha.md'), current: false },
          { name: 'alpha-s1.md', path: 'sprints/alpha-s1.md', href: hashFor(alpha, 'file', 'sprints/alpha-s1.md'), current: false },
        ],
      },
    ])
  })
})

describe('the page', () => {
  const ready = () => as(viewerView(board, alpha, key(alpha, 'reports/alpha.html'), ok), 'ready')

  it('frames the file sandboxed, with no referrer, titled with the file name', () => {
    expect(FRAME_SANDBOX).toBe('allow-scripts allow-popups allow-popups-to-escape-sandbox')
    expect(FRAME_REFERRER).toBe('no-referrer')
    const page = html(as(viewerView(board, spaced, key(spaced, 'reports/a b.html'), ok), 'ready'))
    const frame = /<iframe[^>]*>/.exec(page)?.[0] ?? ''
    expect(frame).toContain(`src="/view/${ID}/reports/a%20b.html"`)
    expect(frame).toContain(`sandbox="${FRAME_SANDBOX}"`)
    expect(frame).toContain('referrerPolicy="no-referrer"')
    expect(frame).toContain('title="a b.html"')
  })

  const dom = (viewer: Viewer) => renderDom(createElement(ViewerScreenView, { viewer, onRetry: () => {}, onOpen: () => {} }))

  it('the width picks the form', () => {
    // A string render measures nothing.
    const page = html(ready())
    expect(page).toContain(`href="${hashFor(alpha, 'file', 'research/alpha.md')}"`)
    expect(page).not.toContain('aria-haspopup')
    // No ResizeObserver, so no measure, also on a page that lays out narrow.
    measuredPage(500)
    vi.stubGlobal('ResizeObserver', undefined)
    const none = dom(ready())
    expect(formOf(none)).toBe('list')
    none.unmount()
    // From the first paint, and with a width of 0 (not laid out yet) as no measure.
    for (const [px, form] of [[768, 'list'], [767, 'dropdown'], [767.5, 'dropdown'], [0, 'list'], [1280, 'list']] as const) {
      const size = measuredPage(px)
      const view = dom(ready())
      expect(formOf(view), `${px} px`).toBe(form)
      size.to(px)
      expect(formOf(view), `${px} px, told`).toBe(form)
      view.unmount()
      expect(size.watched()).toBe(0)
    }
    // It follows a resize both ways, again and again. A page that goes away for a moment keeps its form.
    const size = measuredPage(1280)
    const view = dom(ready())
    for (const [px, form] of [[767, 'dropdown'], [0, 'dropdown'], [768, 'list'], [0, 'list'], [767, 'dropdown'], [768, 'list']] as const) {
      size.to(px)
      expect(formOf(view), `to ${px} px`).toBe(form)
    }
  })

  it('the width still picks the form after the loading line', () => {
    const size = measuredPage(767)
    const props = { onRetry: () => {}, onOpen: () => {} }
    const view = renderDom(createElement(ViewerScreenView, { ...props, viewer: { kind: 'loading' } }))
    expect(view.getByText(LOADING)).toBeTruthy()
    view.rerender(createElement(ViewerScreenView, { ...props, viewer: ready() }))
    expect(formOf(view)).toBe('dropdown')
    size.to(768)
    expect(formOf(view)).toBe('list')
  })

  it('a width change keeps the frame', () => {
    const size = measuredPage(1280)
    const view = dom(ready())
    const frame = view.getByTitle('alpha.html')
    expect(frame.tagName).toBe('IFRAME')
    // A frame that leaves the page, even to come back at once, loads its file again.
    const watch = new MutationObserver(() => {})
    watch.observe(view.container, { childList: true, subtree: true })
    for (const [px, form] of [[700, 'dropdown'], [1280, 'list'], [767, 'dropdown'], [768, 'list']] as const) {
      size.to(px)
      expect(formOf(view)).toBe(form)
      expect(view.getByTitle('alpha.html')).toBe(frame)
      const moved = watch.takeRecords().flatMap((r) => [...r.removedNodes, ...r.addedNodes])
      expect(moved.length).toBeGreaterThan(0)
      expect(moved.some((n) => n.contains(frame))).toBe(false)
    }
    watch.disconnect()
  })

  it('a width change keeps the group of the open file closed', async () => {
    // Only this group is not read back from storage as closed: it opens by itself on a fresh start.
    const size = measuredPage(1280)
    const view = dom(ready())
    const report = () => view.getByRole('button', { name: /^Report/ }).getAttribute('aria-expanded')
    expect(report()).toBe('true')
    await view.user.click(view.getByRole('button', { name: /^Report/ }))
    expect(report()).toBe('false')
    size.to(700)
    expect(formOf(view)).toBe('dropdown')
    size.to(1280)
    expect(report()).toBe('false')
  })

  it('top bar', async () => {
    const view = (v: Viewer, onOpen = () => {}, onRetry = () => {}) => renderDom(createElement(ViewerScreenView, { viewer: v, onRetry, onOpen }))
    const open = vi.fn()
    const ready = view(as(viewerView(board, alpha, key(alpha, 'reports/alpha.html'), ok), 'ready'), open)
    // The back control stays a link to the run, named by the run's name alone.
    const back = ready.getByRole('link', { name: 'Alpha plan' })
    expect(back.getAttribute('href')).toBe(hashFor(alpha))
    expect(back.getAttribute('aria-label')).toBeNull()
    // Lucide icons in the new parts: the chevron before the name, the arrow inside the button.
    expect(back.querySelector('svg[data-icon="inline-start"]')).not.toBeNull()
    const button = ready.getByRole('button', { name: 'Open in browser' })
    expect((button as HTMLButtonElement).disabled).toBe(false)
    expect(button.getAttribute('data-slot')).toBe('button')
    expect(button.querySelector('svg[data-icon="inline-start"]')).not.toBeNull()
    await ready.user.click(button)
    expect(open).toHaveBeenCalledTimes(1)
    ready.unmount()
    // Off until the frame has an address.
    const asking = view(as(viewerView(board, alpha, key(alpha, 'reports/alpha.html'), { status: 'asking' }), 'ready'))
    expect((asking.getByRole('button', { name: 'Open in browser' }) as HTMLButtonElement).disabled).toBe(true)
    expect(asking.getByText(LOADING)).toBeTruthy()
    expect(asking.container.querySelector('iframe')).toBeNull()
    asking.unmount()
    // Try again: for an error a retry can help, never for the Reload words.
    const retry = vi.fn()
    const failed = view(as(viewerView(board, alpha, key(alpha, 'reports/alpha.html'), { status: 'failed', message: OPEN_FAILED }), 'ready'), () => {}, retry)
    await failed.user.click(failed.getByRole('button', { name: 'Try again' }))
    expect(retry).toHaveBeenCalledTimes(1)
    failed.unmount()
    const reload = view(as(viewerView(board, alpha, key(alpha, 'reports/alpha.html'), { status: 'failed', message: RELOAD, reload: true }), 'ready'))
    expect(reload.getByText(RELOAD)).toBeTruthy()
    expect(reload.queryByRole('button', { name: 'Try again' })).toBeNull()
  })

  it('the rail rows are links; only the open file is aria-current="page"', () => {
    const page = html(ready())
    const current = [...page.matchAll(/<a[^>]*aria-current="page"[^>]*>/g)].map((m) => m[0])
    expect(current).toHaveLength(1)
    expect(current[0]).toContain(`href="${hashFor(alpha, 'file', 'reports/alpha.html')}"`)
    expect(page).toContain(`href="${hashFor(alpha, 'file', 'research/alpha.md')}"`)
    for (const h of ['Report', 'Design', 'Research', 'Plan']) expect(text(page)).toContain(h)
  })

  it('a failed ask shows its words; Try again only when a retry can help', () => {
    const retry = html(as(viewerView(board, alpha, key(alpha, 'reports/alpha.html'), { status: 'failed', message: OPEN_FAILED }), 'ready'))
    expect(text(retry)).toContain(OPEN_FAILED)
    expect(retry).toMatch(/<button[^>]*>Try again<\/button>/)
    const reload = html(as(viewerView(board, alpha, key(alpha, 'reports/alpha.html'), { status: 'failed', message: RELOAD, reload: true }), 'ready'))
    expect(text(reload)).toContain(RELOAD)
    expect(reload).not.toContain('Try again')
  })
})

describe('after an API restart', () => {
  const askKey = JSON.stringify(['e--a', 'pod-docs'])
  const okAt = (epoch: number): LinkAnswer => ({ key: askKey, epoch, state: { status: 'ok', id: ID } })

  it('shows the answer only for the same repo, folder, and restart epoch', () => {
    expect(shownLink(okAt(0), askKey, 0)).toEqual({ status: 'ok', id: ID })
    expect(shownLink(okAt(0), askKey, 1)).toEqual({ status: 'asking' })
    expect(shownLink(okAt(2), askKey, 1)).toEqual({ status: 'asking' })
    expect(shownLink(okAt(0), JSON.stringify(['e--a', 'other']), 0)).toEqual({ status: 'asking' })
    expect(shownLink(undefined, askKey, 0)).toEqual({ status: 'asking' })
  })

  it('never frames an id from before the restart, for the open file or the next one; Open in browser is off', () => {
    for (const file of ['reports/alpha.html', 'research/alpha.md']) {
      const v = as(viewerView(board, alpha, key(alpha, file), shownLink(okAt(0), askKey, 1)), 'ready')
      expect(v.frame).toBeUndefined()
      const page = html(v)
      expect(page).not.toContain('<iframe')
      expect(page).not.toContain(`/view/${ID}`)
      expect(/<button[^>]*>.*?Open in browser<\/button>/.exec(page)?.[0]).toContain('disabled')
    }
  })

  it("the new epoch's answer: Reload words with no Try again, Try again for an outage, or the new id's frame", () => {
    const ID2 = 'fedcba9876543210fedcba9876543210'
    const at = (state: LinkState) => html(as(viewerView(board, alpha, key(alpha, 'research/alpha.md'), shownLink({ key: askKey, epoch: 1, state }, askKey, 1)), 'ready'))
    const reload = at({ status: 'failed', message: RELOAD, reload: true })
    expect(text(reload)).toContain(RELOAD)
    expect(reload).not.toContain('Try again')
    expect(reload).not.toContain('<iframe')
    const outage = at({ status: 'failed', message: OPEN_FAILED })
    expect(outage).toMatch(/<button[^>]*>Try again<\/button>/)
    expect(at({ status: 'ok', id: ID2 })).toContain(`src="/view/${ID2}/research/alpha.md"`)
  })
})

describe('Open in browser', () => {
  const file = 'reports/alpha.html'
  const address = () => `${window.location.origin}/view/${ID}/${file}`
  const answer = () => new Response(JSON.stringify({ id: ID }), { status: 200 })
  /** The whole screen on a page with a token, as the browser build has it. */
  async function press() {
    const dom = renderDom(createElement(ViewerScreen, { board, run: alpha, repoId: alpha.repoId, plan: alpha.plan, file, linkEpoch: 0 }))
    await vi.waitFor(() => expect(dom.container.querySelector('iframe')).not.toBeNull())
    await dom.user.click(dom.getByRole('button', { name: 'Open in browser' }))
    dom.unmount()
  }
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
    viewLink.forget()
    document.head.innerHTML = ''
    delete (window as { openaflow?: unknown }).openaflow
  })

  it('opens a new window in the browser build', async () => {
    document.head.innerHTML = '<meta name="openaflow-token" content="t">'
    vi.stubGlobal('fetch', vi.fn(async () => answer()))
    const open = vi.spyOn(window, 'open').mockReturnValue(null)
    await press()
    expect(open.mock.calls).toEqual([[address(), '_blank', 'noopener,noreferrer']])
  })

  it('asks the shell in the desktop app', async () => {
    const openViewFile = vi.fn(async () => {})
    const request = vi.fn(async () => ({ status: 200, body: JSON.stringify({ id: ID }) }))
    Object.assign(window, { openaflow: { request, events: () => () => {}, openViewFile } })
    const open = vi.spyOn(window, 'open').mockReturnValue(null)
    await press()
    expect(openViewFile.mock.calls).toEqual([[address()]])
    expect(open).not.toHaveBeenCalled()
  })
})
