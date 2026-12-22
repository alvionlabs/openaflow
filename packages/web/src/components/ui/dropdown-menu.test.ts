// @vitest-environment jsdom
import { createElement } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { renderDom } from '../../../test/dom.ts'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLinkItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from './DropdownMenu.tsx'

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

  it('which picks close the menu', async () => {
    const onValueChange = vi.fn()
    const dom = renderDom(
      createElement(
        DropdownMenu,
        {},
        createElement(DropdownMenuTrigger, {}, 'Files'),
        createElement(
          DropdownMenuContent,
          {},
          createElement(DropdownMenuItem, {}, 'Plan'),
          createElement(DropdownMenuLinkItem, { href: '#report' }, 'Report'),
          createElement(
            DropdownMenuRadioGroup,
            { value: 'a', onValueChange },
            createElement(DropdownMenuRadioItem, { value: 'a' }, 'Wide'),
            createElement(DropdownMenuRadioItem, { value: 'b' }, 'Narrow'),
          ),
        ),
      ),
    )
    const trigger = dom.getByRole('button', { name: 'Files' })
    const pick = async (role: 'menuitem' | 'menuitemradio', name: string, how: 'click' | 'key') => {
      await dom.user.click(trigger)
      const item = await dom.findByRole(role, { name })
      if (how === 'click') await dom.user.click(item)
      else {
        item.focus()
        await dom.user.keyboard('{Enter}')
      }
    }
    const open = () => dom.queryByRole('menu') !== null
    for (const how of ['click', 'key'] as const) {
      // A radio item picks and stays open.
      await pick('menuitemradio', 'Narrow', how)
      expect(onValueChange).toHaveBeenLastCalledWith('b', expect.anything())
      await new Promise((r) => setTimeout(r, 50))
      expect(open(), `radio by ${how}`).toBe(true)
      await dom.user.keyboard('{Escape}')
      await dom.waitFor(() => expect(open()).toBe(false))
      // A plain item and a link item close it.
      await pick('menuitem', 'Plan', how)
      await dom.waitFor(() => expect(open(), `item by ${how}`).toBe(false))
      await pick('menuitem', 'Report', how)
      await dom.waitFor(() => expect(open(), `link by ${how}`).toBe(false))
    }
  })
})

describe('the DOM test setup', () => {
  it('no media query matches, and the last test is off the page', () => {
    for (const media of ['(prefers-color-scheme: dark)', '(prefers-reduced-motion: reduce)']) expect(window.matchMedia(media)).toMatchObject({ media, matches: false })
    expect(document.body.childElementCount).toBe(0)
  })
})
