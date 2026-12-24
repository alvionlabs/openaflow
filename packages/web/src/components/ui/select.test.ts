// @vitest-environment jsdom
import { createElement, useRef, useState } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { renderDom, type Dom } from '../../../test/dom.ts'
import { AppDialog } from '../AppDialog.tsx'
import { Label } from './Label.tsx'
import { Select, SelectContent, SelectItem, SelectSeparator, SelectTrigger, SelectValue } from './Select.tsx'

const NAMES = ['Map the project', 'Plan', 'One task', 'Park an idea', 'Plain session']

/** A labelled list that keeps its pick, with a rule before the last option. */
function Picker({ onPick, disabled }: { onPick?: ((v: string) => void) | undefined; disabled?: boolean }) {
  const [value, setValue] = useState<string | null>('Plan')
  return createElement(
    'div',
    {},
    createElement(Label, { htmlFor: 'start' }, 'Start with'),
    createElement(
      Select<string>,
      {
        value,
        ...(disabled ? { disabled } : {}),
        onValueChange: (v: string | null) => {
          setValue(v)
          if (v !== null) onPick?.(v)
        },
      },
      createElement(SelectTrigger, { id: 'start' }, createElement(SelectValue)),
      createElement(
        SelectContent,
        {},
        ...NAMES.flatMap((n, i) => [...(i === NAMES.length - 1 ? [createElement(SelectSeparator, { key: 'rule' })] : []), createElement(SelectItem, { key: n, value: n, label: n }, n)]),
      ),
    ),
  )
}
const trigger = (dom: Dom) => dom.getByRole('combobox', { name: 'Start with' })
/** The pick as the closed field shows it. Base UI's icon puts a ▼ in the SVG, which never draws it. */
const shown = (dom: Dom) => trigger(dom).textContent!.replace('▼', '')
const focusedOption = () => (document.activeElement?.getAttribute('role') === 'option' ? document.activeElement.textContent : undefined)
async function openByKey(dom: Dom) {
  trigger(dom).focus()
  await dom.user.keyboard('{ArrowDown}')
  await dom.findByRole('listbox')
  await dom.waitFor(() => expect(focusedOption()).toBe('Plan'))
}
const closed = (dom: Dom) => dom.waitFor(() => expect(dom.queryByRole('listbox')).toBeNull())

describe('keys and pick', () => {
  it('a click opens the list, and a click picks', async () => {
    const onPick = vi.fn()
    const dom = renderDom(createElement(Picker, { onPick }))
    expect(shown(dom)).toBe('Plan')
    await dom.user.click(trigger(dom))
    await dom.findByRole('listbox')
    expect(dom.getAllByRole('option').map((o) => o.textContent)).toEqual(NAMES)
    await dom.user.click(dom.getByRole('option', { name: 'One task' }))
    await closed(dom)
    expect(onPick.mock.calls).toEqual([['One task']])
    expect(shown(dom)).toBe('One task')
  })

  it('ArrowDown opens it on the pick, End and Enter pick the last option', async () => {
    const onPick = vi.fn()
    const dom = renderDom(createElement(Picker, { onPick }))
    await openByKey(dom)
    await dom.user.keyboard('{End}')
    await dom.waitFor(() => expect(focusedOption()).toBe('Plain session'))
    await dom.user.keyboard('{Enter}')
    await closed(dom)
    expect(onPick.mock.calls).toEqual([['Plain session']])
    expect(shown(dom)).toBe('Plain session')
    await dom.waitFor(() => expect(document.activeElement).toBe(trigger(dom)))
  })

  it('typing a letter finds an option, in the open list and on the closed field', async () => {
    const onPick = vi.fn()
    const dom = renderDom(createElement(Picker, { onPick }))
    await openByKey(dom)
    await dom.user.keyboard('o')
    await dom.waitFor(() => expect(focusedOption()).toBe('One task'))
    expect(onPick).not.toHaveBeenCalled()
    await dom.user.keyboard('{Escape}')
    await closed(dom)
    expect(shown(dom)).toBe('Plan')
    // On the closed field a letter picks at once, as a native select does. End does nothing there.
    await dom.waitFor(() => expect(document.activeElement).toBe(trigger(dom)))
    await dom.user.keyboard('{End}')
    expect(onPick).not.toHaveBeenCalled()
    await dom.user.keyboard('o')
    expect(onPick.mock.calls).toEqual([['One task']])
    expect(dom.queryByRole('listbox')).toBeNull()
  })

  it('a disabled list does not open', async () => {
    const dom = renderDom(createElement(Picker, { disabled: true }))
    expect((trigger(dom) as HTMLButtonElement).disabled).toBe(true)
    await dom.user.click(trigger(dom))
    trigger(dom).focus()
    await dom.user.keyboard('{ArrowDown}')
    await new Promise((r) => setTimeout(r, 50))
    expect(dom.queryByRole('listbox')).toBeNull()
  })
})

describe('escape inside a dialog', () => {
  function InDialog({ onClose, note }: { onClose: () => void; note?: string }) {
    const field = useRef<HTMLInputElement>(null)
    return createElement(AppDialog, { title: 'New session', busy: false, onClose, initialFocus: field }, createElement(Picker), createElement('input', { ref: field }), note)
  }

  it('the first Escape closes the list and the second the dialog', async () => {
    const onClose = vi.fn()
    const dom = renderDom(createElement(InDialog, { onClose }))
    await dom.findByRole('dialog')
    await dom.user.click(trigger(dom))
    await dom.findByRole('listbox')
    // A new Board renders the dialog again: the list stays open and keeps the keyboard.
    await dom.waitFor(() => expect(focusedOption()).toBe('Plan'))
    dom.rerender(createElement(InDialog, { onClose, note: 'again' }))
    expect(focusedOption()).toBe('Plan')

    await dom.user.keyboard('{Escape}')
    await closed(dom)
    expect(onClose).not.toHaveBeenCalled()
    expect(dom.getByRole('dialog')).toBeTruthy()
    await dom.waitFor(() => expect(document.activeElement).toBe(trigger(dom)))
    await dom.user.keyboard('{Escape}')
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('a press outside the open list closes the list, not the dialog', async () => {
    const onClose = vi.fn()
    const dom = renderDom(createElement(InDialog, { onClose }))
    await dom.findByRole('dialog')
    await dom.user.click(trigger(dom))
    await dom.findByRole('listbox')
    // The open list puts its own sheet over everything: that is what a press outside it hits.
    const sheets = [...document.querySelectorAll<HTMLElement>('[role="presentation"]')].filter((e) => e.style.position === 'fixed')
    await dom.user.click(sheets.at(-1)!)
    await closed(dom)
    expect(onClose).not.toHaveBeenCalled()
  })
})
