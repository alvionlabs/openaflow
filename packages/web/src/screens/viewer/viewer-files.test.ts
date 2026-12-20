// @vitest-environment jsdom
import { act } from '@testing-library/react'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { RunFileKind } from '@openaflow/model'
import { renderDom, setNarrow, type Dom } from '../../../test/dom.ts'
import { CLOSED_KEY } from './group-memory.ts'
import { ViewerFiles } from './ViewerFiles.tsx'
import type { RailGroup } from './viewer-view.ts'

const FILES: [RunFileKind, string, string[]][] = [
  ['report', 'Report', ['reports/alpha.html']],
  ['design', 'Design', ['design-drafts/alpha-look.html', 'design-drafts/alpha-menu.html']],
  ['research', 'Research', ['research/alpha.md']],
  ['plan', 'Plan', ['plans/alpha.md', 'sprints/alpha-s1.md']],
]
const ALL = ['Report', 'Design', 'Research', 'Plan']
const nameOf = (path: string) => path.split('/').pop()!
const hrefOf = (path: string, run = 'alpha') => `#/repo/${run}/file/${encodeURIComponent(path)}`
const rail = (open: string | undefined, run = 'alpha'): RailGroup[] =>
  FILES.map(([kind, heading, paths]) => ({
    kind,
    heading,
    rows: paths.map((path) => ({ name: nameOf(path), path, href: hrefOf(path, run), current: path === open })),
  }))
const files = (open: string | undefined, run?: string) => createElement(ViewerFiles, { rail: rail(open, run) })

const heading = (dom: Dom, name: string) => dom.getByRole('button', { name: new RegExp(`^${name}`) })
const isOpen = (dom: Dom, name: string) => heading(dom, name).getAttribute('aria-expanded') === 'true'
const openGroups = (dom: Dom) => ALL.filter((name) => isOpen(dom, name))
const links = (dom: Dom) => dom.queryAllByRole('link').map((a) => a.textContent)
const stored = () => window.localStorage.getItem(CLOSED_KEY)
const store = (...kinds: RunFileKind[]) => window.localStorage.setItem(CLOSED_KEY, JSON.stringify(kinds))
const trigger = (dom: Dom) => dom.getByRole('button', { name: /^Files/ })
const gone = (dom: Dom) => dom.waitFor(() => expect(dom.queryByRole('menu')).toBeNull())

async function openMenu(dom: Dom): Promise<HTMLElement> {
  await dom.user.click(trigger(dom))
  return dom.findByRole('menu')
}

afterEach(() => vi.restoreAllMocks())

describe('the list', () => {
  it('a group opens and closes', async () => {
    const dom = renderDom(files('reports/alpha.html'))
    expect(openGroups(dom)).toEqual(ALL)
    expect(ALL.map((name) => /\d+$/.exec(heading(dom, name).textContent ?? '')?.[0])).toEqual(['1', '2', '1', '2'])
    expect(links(dom)).toEqual(FILES.flatMap(([, , paths]) => paths.map(nameOf)))

    await dom.user.click(heading(dom, 'Plan'))
    await dom.waitFor(() => expect(dom.queryByRole('link', { name: 'alpha-s1.md' })).toBeNull())
    expect(openGroups(dom)).toEqual(['Report', 'Design', 'Research'])
    // The count stays while the rows are hidden.
    expect(heading(dom, 'Plan').textContent).toContain('2')
    await dom.user.click(heading(dom, 'Plan'))
    expect(await dom.findByRole('link', { name: 'alpha-s1.md' })).toBeTruthy()

    // The click left focus on the heading.
    expect(document.activeElement).toBe(heading(dom, 'Plan'))
    await dom.user.keyboard('{Enter}')
    await dom.waitFor(() => expect(dom.queryByRole('link', { name: 'alpha-s1.md' })).toBeNull())
    await dom.user.keyboard('{Enter}')
    expect(await dom.findByRole('link', { name: 'alpha-s1.md' })).toBeTruthy()
    expect(openGroups(dom)).toEqual(ALL)
  })

  it('a row is a link to its file, with its path as the title; only the open one is current', () => {
    const dom = renderDom(files('design-drafts/alpha-look.html'))
    const rows = dom.getAllByRole('link')
    const paths = FILES.flatMap(([, , all]) => all)
    expect(rows.map((a) => a.getAttribute('href'))).toEqual(paths.map((path) => hrefOf(path)))
    expect(rows.map((a) => a.title)).toEqual(paths)
    expect(rows.filter((a) => a.hasAttribute('aria-current')).map((a) => [a.title, a.getAttribute('aria-current')])).toEqual([['design-drafts/alpha-look.html', 'page']])
  })

  it('closed groups are remembered', async () => {
    const first = renderDom(files('reports/alpha.html'))
    await first.user.click(heading(first, 'Research'))
    await first.user.click(heading(first, 'Plan'))
    expect(stored()).toBe('["research","plan"]')
    first.unmount()
    const again = renderDom(files('reports/alpha.html'))
    expect(openGroups(again)).toEqual(['Report', 'Design'])
    again.unmount()
    const other = renderDom(files('reports/alpha.html', 'beta'))
    expect(openGroups(other)).toEqual(['Report', 'Design'])
    await other.user.click(heading(other, 'Plan'))
    expect(stored()).toBe('["research"]')
    other.unmount()
    expect(openGroups(renderDom(files('reports/alpha.html')))).toEqual(['Report', 'Design', 'Plan'])
  })

  it("the open file's group starts open", async () => {
    store('design', 'plan')
    const dom = renderDom(files('design-drafts/alpha-look.html'))
    expect(openGroups(dom)).toEqual(['Report', 'Design', 'Research'])
    expect(stored()).toBe('["design","plan"]')
    // A toggle of another group leaves Design stored as closed, though it shows open.
    await dom.user.click(heading(dom, 'Plan'))
    expect(stored()).toBe('["design"]')
    await dom.user.click(heading(dom, 'Design'))
    expect(openGroups(dom)).toEqual(['Report', 'Research', 'Plan'])
    expect(stored()).toBe('["design"]')
    // Opened by hand, it is no longer stored.
    await dom.user.click(heading(dom, 'Design'))
    expect(isOpen(dom, 'Design')).toBe(true)
    expect(stored()).toBe('[]')
  })

  it('the open file changes', async () => {
    store('plan', 'research')
    const dom = renderDom(files('plans/alpha.md'))
    expect(openGroups(dom)).toEqual(['Report', 'Design', 'Plan'])
    // Plan opened only for the open file, and it stays open once the open file is elsewhere.
    dom.rerender(files('research/alpha.md'))
    expect(openGroups(dom)).toEqual(ALL)
    expect(stored()).toBe('["plan","research"]')
    // The same file again (a new Board) keeps a group you closed.
    await dom.user.click(heading(dom, 'Research'))
    dom.rerender(files('research/alpha.md'))
    expect(isOpen(dom, 'Research')).toBe(false)
    // Another file of a group you closed opens it.
    await dom.user.click(heading(dom, 'Plan'))
    expect(openGroups(dom)).toEqual(['Report', 'Design'])
    dom.rerender(files('sprints/alpha-s1.md'))
    expect(openGroups(dom)).toEqual(['Report', 'Design', 'Plan'])
    // A file that is not in the run changes no group.
    dom.rerender(files(undefined))
    expect(openGroups(dom)).toEqual(['Report', 'Design', 'Plan'])
  })

  it('a storage that throws: all open, and groups still open and close', async () => {
    store('plan')
    const refuse = () => {
      throw new Error('storage is blocked')
    }
    vi.spyOn(window, 'localStorage', 'get').mockImplementation(refuse)
    const dom = renderDom(files('reports/alpha.html'))
    expect(openGroups(dom)).toEqual(ALL)
    await dom.user.click(heading(dom, 'Design'))
    expect(openGroups(dom)).toEqual(['Report', 'Research', 'Plan'])
    await dom.user.click(heading(dom, 'Design'))
    expect(openGroups(dom)).toEqual(ALL)
  })
})

describe('narrow and wide', () => {
  it('narrow and wide', async () => {
    const dom = renderDom(files('reports/alpha.html'))
    const list = () => dom.queryAllByRole('link').length
    const dropdown = () => dom.queryAllByRole('button', { name: /^Files/ }).length
    expect([list(), dropdown()]).toEqual([6, 0])
    await dom.user.click(heading(dom, 'Design'))
    expect(list()).toBe(4)
    act(() => setNarrow(true))
    expect([list(), dropdown()]).toEqual([0, 1])
    expect(dom.queryByRole('button', { name: /^Report/ })).toBeNull()
    // The change to wide takes an open menu away with its trigger, and it does not come back by itself.
    await openMenu(dom)
    act(() => setNarrow(false))
    expect([list(), dropdown()]).toEqual([4, 0])
    expect(dom.queryByRole('menu')).toBeNull()
    act(() => setNarrow(true))
    expect([list(), dropdown()]).toEqual([0, 1])
    expect(dom.queryByRole('menu')).toBeNull()
  })

  it('starts narrow on a narrow page', () => {
    setNarrow(true)
    const dom = renderDom(files('reports/alpha.html'))
    expect(dom.queryAllByRole('link')).toEqual([])
    expect(trigger(dom)).toBeTruthy()
  })

  it('a string render reads as wide', () => {
    setNarrow(true)
    const html = renderToStaticMarkup(files('reports/alpha.html'))
    expect(html).toContain(`href="${hrefOf('research/alpha.md')}"`)
    expect(html).not.toContain('aria-haspopup')
  })
})

describe('the dropdown', () => {
  it("the dropdown's name", () => {
    setNarrow(true)
    const dom = renderDom(files('design-drafts/alpha-look.html'))
    expect(trigger(dom).textContent).toBe('alpha-look.html')
    expect(dom.getByRole('button', { name: 'Files: alpha-look.html' })).toBe(trigger(dom))
    dom.rerender(files(undefined))
    expect(trigger(dom).textContent).toBe('Choose a file')
    expect(dom.getByRole('button', { name: 'Files: Choose a file' })).toBe(trigger(dom))
    // A run with no files has neither, narrow or wide.
    dom.rerender(createElement(ViewerFiles, { rail: [] }))
    expect(dom.container.innerHTML).toBe('')
    act(() => setNarrow(false))
    expect(dom.container.innerHTML).toBe('')
  })

  it('picking a file', async () => {
    setNarrow(true)
    store('design', 'plan')
    window.location.hash = hrefOf('reports/alpha.html')
    const dom = renderDom(files('reports/alpha.html'))
    let menu = await openMenu(dom)
    expect([...menu.querySelectorAll('[role="group"]')].map((g) => document.getElementById(g.getAttribute('aria-labelledby') ?? '')?.textContent)).toEqual(ALL)
    const items = () => dom.getAllByRole('menuitem')
    const paths = FILES.flatMap(([, , all]) => all)
    expect(items().map((i) => [i.tagName, i.textContent, i.getAttribute('href')])).toEqual(paths.map((path) => ['A', nameOf(path), hrefOf(path)]))
    expect(items().filter((i) => i.getAttribute('aria-current') === 'page').map((i) => i.title)).toEqual(['reports/alpha.html'])

    await dom.user.click(dom.getByRole('menuitem', { name: 'alpha-menu.html' }))
    expect(window.location.hash).toBe(hrefOf('design-drafts/alpha-menu.html'))
    await gone(dom)
    await dom.waitFor(() => expect(document.activeElement).toBe(trigger(dom)))

    // By keys: Enter opens the menu on its first file, the arrow moves, and Enter picks.
    dom.rerender(files('design-drafts/alpha-menu.html'))
    await dom.user.keyboard('{Enter}')
    menu = await dom.findByRole('menu')
    await dom.waitFor(() => expect(document.activeElement).toBe(items()[0]))
    await dom.user.keyboard('{ArrowDown}')
    await dom.waitFor(() => expect(document.activeElement).toBe(items()[1]))
    await dom.user.keyboard('{Enter}')
    expect(window.location.hash).toBe(hrefOf('design-drafts/alpha-look.html'))
    await gone(dom)

    // The open file: the menu closes, and the address, its history, and the stored groups stay.
    dom.rerender(files('design-drafts/alpha-look.html'))
    await openMenu(dom)
    const steps = window.history.length
    await dom.user.click(dom.getByRole('menuitem', { name: 'alpha-look.html' }))
    await gone(dom)
    expect(window.location.hash).toBe(hrefOf('design-drafts/alpha-look.html'))
    expect(window.history.length).toBe(steps)
    expect(stored()).toBe('["design","plan"]')
  })

  it('closing the menu', async () => {
    setNarrow(true)
    const dom = renderDom(files('reports/alpha.html'))
    await openMenu(dom)
    await dom.user.keyboard('{Escape}')
    await gone(dom)
    await dom.waitFor(() => expect(document.activeElement).toBe(trigger(dom)))

    await openMenu(dom)
    // A part of the page that loses focus is not the window.
    act(() => void document.activeElement?.dispatchEvent(new FocusEvent('blur')))
    expect(trigger(dom).getAttribute('aria-expanded')).toBe('true')
    act(() => void window.dispatchEvent(new FocusEvent('blur')))
    expect(trigger(dom).getAttribute('aria-expanded')).toBe('false')
    await gone(dom)
    // It opens again after that.
    await openMenu(dom)
    expect(trigger(dom).getAttribute('aria-expanded')).toBe('true')
  })
})
