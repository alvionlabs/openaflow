// @vitest-environment jsdom
import { createElement } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { renderDom, setNarrow } from '../../../test/dom.ts'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from './DropdownMenu.tsx'

const menu = (onPick: (name: string) => void = () => {}) =>
  createElement(
    DropdownMenu,
    {},
    createElement(DropdownMenuTrigger, {}, 'Files'),
    createElement(
      DropdownMenuContent,
      {},
      ...['Plan', 'Report', 'Draft'].map((name) => createElement(DropdownMenuItem, { key: name, onClick: () => onPick(name) }, name)),
    ),
  )

describe('dropdown menu', () => {
  it('keys and focus', async () => {
    const onPick = vi.fn()
    const dom = renderDom(menu(onPick))
    const trigger = dom.getByRole('button', { name: 'Files' })
    const focused = () => document.activeElement?.textContent
    expect(dom.queryByRole('menu')).toBeNull()

    // Enter opens it on the first item, and the arrow keys move and wrap.
    await dom.user.tab()
    expect(document.activeElement).toBe(trigger)
    await dom.user.keyboard('{Enter}')
    await dom.findByRole('menu')
    await dom.waitFor(() => expect(focused()).toBe('Plan'))
    await dom.user.keyboard('{ArrowDown}')
    await dom.waitFor(() => expect(focused()).toBe('Report'))
    await dom.user.keyboard('{ArrowUp}')
    await dom.waitFor(() => expect(focused()).toBe('Plan'))
    await dom.user.keyboard('{ArrowUp}')
    await dom.waitFor(() => expect(focused()).toBe('Draft'))

    // Escape closes it with nothing picked, and focus goes back to the trigger.
    await dom.user.keyboard('{Escape}')
    await dom.waitFor(() => expect(dom.queryByRole('menu')).toBeNull())
    await dom.waitFor(() => expect(document.activeElement).toBe(trigger))
    expect(onPick).not.toHaveBeenCalled()

    // Enter picks the item in focus, once, and closes the menu.
    await dom.user.keyboard('{Enter}')
    await dom.waitFor(() => expect(focused()).toBe('Plan'))
    await dom.user.keyboard('{ArrowDown}')
    await dom.waitFor(() => expect(focused()).toBe('Report'))
    await dom.user.keyboard('{Enter}')
    expect(onPick.mock.calls).toEqual([['Report']])
    await dom.waitFor(() => expect(dom.queryByRole('menu')).toBeNull())
  })

  it('opens with a click, and a click picks', async () => {
    const onPick = vi.fn()
    const dom = renderDom(menu(onPick))
    await dom.user.click(dom.getByRole('button', { name: 'Files' }))
    await dom.user.click(await dom.findByRole('menuitem', { name: 'Draft' }))
    expect(onPick.mock.calls).toEqual([['Draft']])
    await dom.waitFor(() => expect(dom.queryByRole('menu')).toBeNull())
  })
})

describe('the DOM test setup', () => {
  it('setNarrow answers the 820 px query and fires its change, once per change', () => {
    const list = window.matchMedia('(max-width: 820px)')
    const other = window.matchMedia('(prefers-color-scheme: dark)')
    const seen: boolean[] = []
    const onChange = (e: MediaQueryListEvent) => seen.push(e.matches)
    list.addEventListener('change', onChange)
    other.addEventListener('change', onChange)
    expect(list.matches).toBe(false)
    setNarrow(true)
    setNarrow(true)
    expect(list.matches).toBe(true)
    expect(other.matches).toBe(false)
    setNarrow(false)
    expect(seen).toEqual([true, false])
    list.removeEventListener('change', onChange)
    setNarrow(true)
    expect(seen).toEqual([true, false])
  })

  it('starts wide again, with the last test taken off the page', () => {
    expect(window.matchMedia('(max-width: 820px)').matches).toBe(false)
    expect(document.body.childElementCount).toBe(0)
  })
})
