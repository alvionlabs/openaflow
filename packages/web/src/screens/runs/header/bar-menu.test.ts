// @vitest-environment jsdom
import { within } from '@testing-library/react'
import { createElement } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { BoardRepo } from '@openaflow/model'
import { renderDom, type Dom } from '../../../../test/dom.ts'
import { THEME_KEY } from '../../../theme/theme.ts'
import { menuRepo } from '../sessions/new-session-flow.ts'
import { BarMenu } from './BarMenu.tsx'

type Props = Parameters<typeof BarMenu>[0]
const noop = { onPick: () => {} }
const repo = (over: Partial<BoardRepo> = {}): BoardRepo =>
  ({ id: 'notes', name: 'notes', path: '/n', source: 'registered', model: { docs: { supported: true } }, agents: [], prs: [], claims: [], ...over }) as unknown as BoardRepo

/** The desktop app's preload, as far as the menu reads it. */
const onDesktop = () => ((window as { openaflow?: unknown }).openaflow = { connectTerminals: async () => {} })
afterEach(() => {
  delete (window as { openaflow?: unknown }).openaflow
  document.documentElement.removeAttribute('data-theme')
  vi.restoreAllMocks()
})

const trigger = (dom: Dom) => dom.getByRole('button', { name: 'Menu' })
async function open(props: Props = {}): Promise<Dom> {
  const dom = renderDom(createElement(BarMenu, props))
  await dom.user.click(trigger(dom))
  await dom.findByRole('menu')
  return dom
}
const focused = () => document.activeElement
const onItem = (dom: Dom, name: string) => dom.waitFor(() => expect(focused()?.textContent).toBe(name))
const closed = (dom: Dom) => dom.waitFor(() => expect(dom.queryByRole('menu')).toBeNull())
/** The menu's parts from top to bottom, in words; a separator reads `---`. */
const parts = (dom: Dom) =>
  [...dom.getByRole('menu').querySelectorAll('[role^="menuitem"], [role="separator"], [data-slot="dropdown-menu-label"]')].map((el) =>
    el.getAttribute('role') === 'separator' ? '---' : el.textContent,
  )

describe('menu contents', () => {
  it('is an icon button named Menu, with a stable id, that opens a menu', async () => {
    const dom = renderDom(createElement(BarMenu))
    expect(trigger(dom).id).toBe('run-menu-trigger')
    expect(trigger(dom).getAttribute('aria-expanded')).toBe('false')
    expect(trigger(dom).textContent).toBe('')
    expect(dom.queryByRole('menu')).toBeNull()
    await dom.user.click(trigger(dom))
    await dom.findByRole('menu')
    expect(trigger(dom).getAttribute('aria-expanded')).toBe('true')
  })

  it('shows every part in order', async () => {
    onDesktop()
    const dom = await open({ portBase: 3400, newSession: repo(), forget: noop, remove: noop })
    expect(parts(dom)).toEqual(['Theme', 'System', 'Dark', 'Light', 'Ports 3400', 'New session', '---', 'Forget this run', 'Remove repo'])
    expect(dom.getByRole('group', { name: 'Theme' })).toBeTruthy()
  })

  it('icons on the segments and the actions', async () => {
    onDesktop()
    const dom = await open({ portBase: 3400, newSession: repo(), forget: noop, remove: noop })
    // Each one: a single icon, then its word.
    for (const [role, name] of [
      ['menuitemradio', 'System'],
      ['menuitemradio', 'Dark'],
      ['menuitemradio', 'Light'],
      ['menuitem', 'New session'],
      ['menuitem', 'Forget this run'],
      ['menuitem', 'Remove repo'],
    ] as const) {
      const item = dom.getByRole(role, { name })
      expect(item.querySelectorAll('svg').length, name).toBe(1)
      expect(item.firstElementChild?.tagName.toLowerCase(), name).toBe('svg')
      expect(item.textContent, name).toBe(name)
    }
    // Ports: no icon, and the number is its own part at the right end.
    const ports = dom.getByText('Ports', { exact: false })
    expect(ports.textContent).toBe('Ports 3400')
    expect(ports.querySelector('svg')).toBeNull()
    expect(ports.lastElementChild?.textContent).toBe('3400')
  })

  it('shows each part only when its rule allows it', async () => {
    const THEME = ['Theme', 'System', 'Dark', 'Light']
    const shown = async (props: Props) => {
      const dom = await open(props)
      const list = parts(dom)
      dom.unmount()
      return list
    }
    expect(await shown({})).toEqual(THEME)
    expect(await shown({ portBase: 3100 })).toEqual([...THEME, 'Ports 3100'])
    expect(await shown({ forget: noop })).toEqual([...THEME, '---', 'Forget this run'])
    expect(await shown({ remove: noop })).toEqual([...THEME, '---', 'Remove repo'])
    // New session: never in the browser build, and in the desktop app only with a repo.
    expect(await shown({ newSession: repo() })).toEqual(THEME)
    onDesktop()
    expect(await shown({ newSession: repo() })).toEqual([...THEME, 'New session'])
    expect(await shown({ newSession: undefined })).toEqual(THEME)
    expect(await shown({ newSession: repo({ error: 'folder not found' }) })).toEqual(THEME)
  })

  it('New session needs the bridge and a repo the app can read', () => {
    const bridge = { connect: async () => {}, onHostState: () => () => {} }
    expect(menuRepo(repo(), bridge)?.id).toBe('notes')
    expect(menuRepo(repo(), undefined)).toBeUndefined()
    expect(menuRepo(undefined, bridge)).toBeUndefined()
    expect(menuRepo(repo({ error: 'folder not found' }), bridge)).toBeUndefined()
    // A set-up repo whose docs the app can't read: the item, so init can write them.
    expect(menuRepo(repo({ model: { docs: { supported: false }, openaflow: true } } as never), bridge)?.id).toBe('notes')
    expect(menuRepo(repo({ model: { docs: { supported: false }, openaflow: true } } as never), undefined)).toBeUndefined()
    // A repo without .openaflow/, with or without docs: the item (sprint default-workflow §9).
    expect(menuRepo(repo({ model: { docs: { supported: false } } } as never), bridge)?.id).toBe('notes')
    expect(menuRepo(repo({ model: { docs: { supported: false } } } as never), undefined)).toBeUndefined()
  })
})

describe('theme', () => {
  const root = document.documentElement
  const checked = (dom: Dom) => dom.getAllByRole('menuitemradio', { checked: true }).map((el) => el.textContent)

  it('a pick saves, sets data-theme at once, and leaves the menu open', async () => {
    // The stored theme is checked, and Dark when nothing usable is stored.
    for (const [stored, name] of [['light', 'Light'], ['system', 'System'], ['dark', 'Dark'], ['bogus', 'Dark'], [null, 'Dark']] as const) {
      if (stored === null) localStorage.removeItem(THEME_KEY)
      else localStorage.setItem(THEME_KEY, stored)
      const dom = await open()
      expect(checked(dom), `stored: ${stored}`).toEqual([name])
      dom.unmount()
    }
    localStorage.removeItem(THEME_KEY)
    const dom = await open()
    const stillOpen = async () => {
      await new Promise((r) => setTimeout(r, 50))
      expect(trigger(dom).getAttribute('aria-expanded')).toBe('true')
    }
    // By click.
    await dom.user.click(dom.getByRole('menuitemradio', { name: 'Light' }))
    expect(checked(dom)).toEqual(['Light'])
    expect(root.getAttribute('data-theme')).toBe('light')
    expect(localStorage.getItem(THEME_KEY)).toBe('light')
    await stillOpen()
    // By Enter. System takes data-theme off, so the OS decides.
    dom.getByRole('menuitemradio', { name: 'System' }).focus()
    await dom.user.keyboard('{Enter}')
    expect(checked(dom)).toEqual(['System'])
    expect(root.hasAttribute('data-theme')).toBe(false)
    expect(localStorage.getItem(THEME_KEY)).toBe('system')
    await stillOpen()
    // By Space.
    dom.getByRole('menuitemradio', { name: 'Dark' }).focus()
    await dom.user.keyboard(' ')
    expect(checked(dom)).toEqual(['Dark'])
    expect(root.getAttribute('data-theme')).toBe('dark')
    expect(localStorage.getItem(THEME_KEY)).toBe('dark')
    await stillOpen()
    // A pick of the checked segment changes nothing: no save, and the page keeps its theme.
    const save = vi.spyOn(Storage.prototype, 'setItem')
    root.setAttribute('data-theme', 'marker')
    await dom.user.click(dom.getByRole('menuitemradio', { name: 'Dark' }))
    dom.getByRole('menuitemradio', { name: 'Dark' }).focus()
    await dom.user.keyboard('{Enter}')
    await dom.user.keyboard(' ')
    expect(save).not.toHaveBeenCalled()
    expect(root.getAttribute('data-theme')).toBe('marker')
    expect(checked(dom)).toEqual(['Dark'])
    await stillOpen()
    // Opened again, it shows the pick.
    await dom.user.keyboard('{Escape}')
    await closed(dom)
    await dom.user.click(trigger(dom))
    await dom.findByRole('menu')
    expect(checked(dom)).toEqual(['Dark'])
  })

  it('a storage that throws still applies the pick', async () => {
    const refuse = () => {
      throw new Error('blocked')
    }
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(refuse)
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(refuse)
    const dom = await open()
    expect(checked(dom)).toEqual(['Dark'])
    await dom.user.click(dom.getByRole('menuitemradio', { name: 'Light' }))
    expect(checked(dom)).toEqual(['Light'])
    expect(root.getAttribute('data-theme')).toBe('light')
  })
})

describe('keys and picks', () => {
  const root = document.documentElement
  it('arrow keys move through the items, wrap, and skip Ports', async () => {
    onDesktop()
    const dom = renderDom(createElement(BarMenu, { portBase: 3400, newSession: repo(), forget: noop, remove: noop }))
    await dom.user.tab()
    expect(focused()).toBe(trigger(dom))
    await dom.user.keyboard('{Enter}')
    await onItem(dom, 'System')
    for (const name of ['Dark', 'Light', 'New session', 'Forget this run', 'Remove repo', 'System']) {
      await dom.user.keyboard('{ArrowDown}')
      await onItem(dom, name)
    }
    for (const name of ['Remove repo', 'Forget this run', 'New session', 'Light']) {
      await dom.user.keyboard('{ArrowUp}')
      await onItem(dom, name)
    }
    // Left and Right, on a segment and on an action: the menu stays open, and the theme stays.
    for (const at of ['Light', 'System', 'New session']) {
      dom.getByRole('menuitem' + (at === 'New session' ? '' : 'radio'), { name: at }).focus()
      for (const key of ['{ArrowLeft}', '{ArrowRight}', '{ArrowRight}', '{ArrowLeft}']) {
        await dom.user.keyboard(key)
        await new Promise((r) => setTimeout(r, 20))
        expect(dom.queryByRole('menu'), `${key} on ${at}`).not.toBeNull()
      }
    }
    expect(dom.getAllByRole('menuitemradio', { checked: true }).map((el) => el.textContent)).toEqual(['Dark'])
    expect(root.hasAttribute('data-theme')).toBe(false)
    expect(localStorage.getItem(THEME_KEY)).toBeNull()
  })

  it('Escape closes the menu, with focus on ⋯ and nothing picked', async () => {
    const onPick = vi.fn()
    const dom = await open({ remove: { onPick }, forget: { onPick } })
    await dom.user.keyboard('{Escape}')
    await closed(dom)
    await dom.waitFor(() => expect(focused()).toBe(trigger(dom)))
    expect(onPick).not.toHaveBeenCalled()
    expect(root.hasAttribute('data-theme')).toBe(false)
    expect(localStorage.getItem(THEME_KEY)).toBeNull()
  })

  it.each(['Remove repo', 'Forget this run'])('%s closes the menu and asks once, by click and by key', async (name) => {
    const picks = { 'Remove repo': vi.fn(), 'Forget this run': vi.fn() }
    const dom = await open({ remove: { onPick: picks['Remove repo'] }, forget: { onPick: picks['Forget this run'] } })
    const asked = () => Object.entries(picks).filter(([, fn]) => fn.mock.calls.length > 0).map(([n, fn]) => [n, fn.mock.calls.length])
    await dom.user.click(dom.getByRole('menuitem', { name }))
    await closed(dom)
    expect(asked()).toEqual([[name, 1]])
    await dom.waitFor(() => expect(focused()).toBe(trigger(dom)))
    await dom.user.keyboard('{Enter}')
    await onItem(dom, 'System')
    await dom.user.keyboard(name === 'Remove repo' ? '{ArrowUp}' : '{ArrowUp}{ArrowUp}')
    await onItem(dom, name)
    await dom.user.keyboard('{Enter}')
    await closed(dom)
    expect(asked()).toEqual([[name, 2]])
  })

  it('New session opens its dialog with focus in the text field, and Escape gives focus back to ⋯', async () => {
    onDesktop()
    const dom = await open({ newSession: repo() })
    dom.getByRole('menuitem', { name: 'New session' }).focus()
    await dom.user.keyboard('{Enter}')
    const dialog = await dom.findByRole('dialog', { name: 'New session in notes' })
    await closed(dom)
    const field = within(dialog).getByRole('textbox')
    await dom.waitFor(() => expect(focused()).toBe(field))
    // The closing menu doesn't take the focus back later.
    await new Promise((r) => setTimeout(r, 50))
    expect(focused()).toBe(field)
    await dom.user.keyboard('{Escape}')
    await dom.waitFor(() => expect(dom.queryByRole('dialog')).toBeNull())
    await dom.waitFor(() => expect(focused()).toBe(trigger(dom)))
  })
})
