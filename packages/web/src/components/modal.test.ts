// @vitest-environment jsdom
import { createElement, useRef, useState, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { renderDom, type Dom } from '../../test/dom.ts'
import { ConfirmModal, type ConfirmModalProps } from './ConfirmModal.tsx'
import { DialogAlert } from './DialogAlert.tsx'
import { Modal, type ModalProps } from './Modal.tsx'
import { returnFocus } from './modal.ts'
import { ModalAlert } from './ModalAlert.tsx'
import { StopList, type StopItem } from './StopList.tsx'

/** A dialog with a Save button and a field, open at once. The parent keeps it open, whatever onClose asks. */
const dialog = (over: Partial<ModalProps> = {}) => createElement(Modal, { title: 'Pick a name', busy: false, onClose: () => {}, ...over }, createElement('input', { 'aria-label': 'Name' }), createElement('button', { disabled: over.busy }, 'Save'))

/** The dimmed page around the dialog. */
const backdrop = () => document.querySelector<HTMLElement>('[data-slot="dialog-overlay"]')!
const focused = () => document.activeElement

const confirm = (over: Partial<ConfirmModalProps> = {}) =>
  createElement(ConfirmModal, {
    heading: 'Remove chess-web?',
    detail: 'The board stops watching this folder. No files change.',
    details: [{ label: 'Folder', value: 'E:\\code\\chess-web' }],
    confirmLabel: 'Remove',
    busy: false,
    onConfirm: () => {},
    onCancel: () => {},
    returnFocusTo: 'opener',
    ...over,
  })

/** A page with the ⋯ that opens a dialog, and another button. `onClose` also runs as the dialog closes. */
function Page({ opener = true, returnFocusTo, onClose }: { opener?: boolean; returnFocusTo: string; onClose?: () => void }): ReactNode {
  const [open, setOpen] = useState(false)
  const name = useRef<HTMLInputElement>(null)
  const close = () => {
    setOpen(false)
    onClose?.()
  }
  return createElement(
    'div',
    {},
    (opener || !open) && createElement('button', { id: 'opener', onClick: () => setOpen(true) }, 'Open'),
    createElement('button', { id: 'other' }, 'Other'),
    open && createElement(Modal, { title: 'Pick a name', busy: false, onClose: close, initialFocus: name, returnFocusTo }, createElement('input', { ref: name, 'aria-label': 'Name' })),
  )
}
async function openPage(dom: Dom) {
  await dom.user.click(dom.getByRole('button', { name: 'Open' }))
  await dom.waitFor(() => expect(focused()).toBe(dom.getByLabelText('Name')))
}
/** Past the modal's own return of focus, which runs one tick after it leaves. */
const settled = () => new Promise((r) => setTimeout(r, 50))

describe('closing the dialog', () => {
  it('Escape asks to close, once', async () => {
    const onClose = vi.fn()
    const dom = renderDom(dialog({ onClose }))
    await dom.findByRole('dialog', { name: 'Pick a name' })
    await dom.user.keyboard('{Escape}')
    expect(onClose).toHaveBeenCalledTimes(1)
    // It is open while it is mounted: only the parent takes it away.
    expect(dom.getByRole('dialog')).toBeTruthy()
    await dom.user.keyboard('{Escape}')
    expect(onClose).toHaveBeenCalledTimes(2)
  })

  it('a press outside asks to close, once; a press inside does not', async () => {
    const onClose = vi.fn()
    const dom = renderDom(dialog({ onClose }))
    await dom.user.click(await dom.findByLabelText('Name'))
    expect(onClose).not.toHaveBeenCalled()
    await dom.user.click(backdrop())
    expect(onClose).toHaveBeenCalledTimes(1)
    expect(dom.getByRole('dialog')).toBeTruthy()
  })

  it('while busy, neither does anything', async () => {
    const onClose = vi.fn()
    const dom = renderDom(dialog({ onClose, busy: true }))
    await dom.findByRole('dialog')
    await dom.user.keyboard('{Escape}')
    await dom.user.click(backdrop())
    expect(onClose).not.toHaveBeenCalled()
    expect(dom.getByRole('dialog')).toBeTruthy()
    // Once the work ends, both close it again.
    dom.rerender(dialog({ onClose }))
    await dom.user.keyboard('{Escape}')
    await dom.user.click(backdrop())
    expect(onClose).toHaveBeenCalledTimes(2)
  })

  it('a press that starts inside and ends outside does nothing, and so does the other way round', async () => {
    const onClose = vi.fn()
    const dom = renderDom(dialog({ onClose }))
    const field = await dom.findByLabelText('Name')
    await dom.user.pointer([{ keys: '[MouseLeft>]', target: field }, { target: backdrop() }, { keys: '[/MouseLeft]', target: backdrop() }])
    await dom.user.pointer([{ keys: '[MouseLeft>]', target: backdrop() }, { target: field }, { keys: '[/MouseLeft]', target: field }])
    expect(onClose).not.toHaveBeenCalled()
    // Neither carries over into the next press.
    await dom.user.click(backdrop())
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('has no X button: each dialog has its own Cancel or Close', async () => {
    const dom = renderDom(dialog())
    await dom.findByRole('dialog')
    expect(dom.getAllByRole('button').map((b) => b.textContent)).toEqual(['Save'])
  })
})

describe('focus on Cancel', () => {
  it('a removal opens with focus on Cancel, with its facts in an open list', async () => {
    const dom = renderDom(confirm({ notes: ['Its 1 run leaves the sidebar.'] }))
    const box = await dom.findByRole('dialog', { name: 'Remove chess-web?', description: 'The board stops watching this folder. No files change.' })
    await dom.waitFor(() => expect(focused()).toBe(dom.getByRole('button', { name: 'Cancel' })))
    expect(dom.getAllByRole('button').map((b) => b.textContent)).toEqual(['Cancel', 'Remove'])
    expect(box.querySelector<HTMLDetailsElement>('[data-slot="modal-details"]')?.open).toBe(true)
    expect([...box.querySelectorAll('dt, dd')].map((e) => e.textContent)).toEqual(['Folder', 'E:\\code\\chess-web'])
    expect(dom.getByText('Its 1 run leaves the sidebar.')).toBeTruthy()
    // The live region is there before any status, so a screen reader hears the first one.
    expect(dom.getByRole('status').textContent).toBe('')
    expect(dom.queryByRole('alert')).toBeNull()
  })

  it('a confirm with no facts has no Details to open', async () => {
    const dom = renderDom(confirm({ details: [] }))
    await dom.findByRole('dialog')
    expect(dom.queryByText('Details')).toBeNull()
  })

  it('a busy delete that fails gives focus back to Cancel, and shows the error once', async () => {
    const onConfirm = vi.fn()
    const dom = renderDom(confirm({ onConfirm }))
    await dom.user.click(await dom.findByRole('button', { name: 'Remove' }))
    expect(onConfirm).toHaveBeenCalledTimes(1)
    dom.rerender(confirm({ busy: true, status: 'Removing…' }))
    expect(dom.getByRole('status').textContent).toBe('Removing…')
    for (const b of dom.getAllByRole('button')) expect((b as HTMLButtonElement).disabled, b.textContent!).toBe(true)
    const failed = confirm({ error: 'Something went wrong. Please try again' })
    dom.rerender(failed)
    expect(focused()).toBe(dom.getByRole('button', { name: 'Cancel' }))
    expect(dom.getAllByRole('alert').map((a) => a.textContent)).toEqual(['Something went wrong. Please try again'])
    // Only on that change: a later render never pulls focus off Remove.
    dom.getByRole('button', { name: 'Remove' }).focus()
    dom.rerender(confirm({ error: 'Something went wrong. Please try again', notes: ['A note.'] }))
    expect(focused()).toBe(dom.getByRole('button', { name: 'Remove' }))
  })
})

describe('focus while busy', () => {
  it('focus stays in the dialog though its focused button turned off', async () => {
    const onClose = vi.fn()
    const dom = renderDom(dialog({ onClose }))
    const box = await dom.findByRole('dialog')
    await dom.user.click(dom.getByRole('button', { name: 'Save' }))
    expect(focused()).toBe(dom.getByRole('button', { name: 'Save' }))
    dom.rerender(dialog({ onClose, busy: true }))
    // Not on the button that is off, and not on the page: on the dialog itself.
    expect(focused()).toBe(box)
  })

  it('a field that stays on keeps focus', async () => {
    const dom = renderDom(dialog())
    const field = await dom.findByLabelText('Name')
    await dom.user.click(field)
    dom.rerender(dialog({ busy: true }))
    expect(focused()).toBe(field)
  })
})

describe('focus returns', () => {
  it('to the opener, looked up after the dialog leaves', async () => {
    const dom = renderDom(createElement(Page, { returnFocusTo: 'opener', opener: false }))
    // The opener leaves while the dialog is open, and a new one takes its place.
    await openPage(dom)
    expect(document.getElementById('opener')).toBeNull()
    await dom.user.keyboard('{Escape}')
    await dom.waitFor(() => expect(focused()).toBe(dom.getByRole('button', { name: 'Open' })))
    expect(dom.queryByRole('dialog')).toBeNull()
  })

  it('stays where something else took it', async () => {
    const dom = renderDom(createElement(Page, { returnFocusTo: 'opener', onClose: () => setTimeout(() => document.getElementById('other')!.focus(), 0) }))
    await openPage(dom)
    await dom.user.keyboard('{Escape}')
    await settled()
    expect(focused()).toBe(dom.getByRole('button', { name: 'Other' }))
  })

  it('a missing opener throws nothing and leaves focus on the page', async () => {
    const dom = renderDom(createElement(Page, { returnFocusTo: 'gone' }))
    await openPage(dom)
    await dom.user.keyboard('{Escape}')
    await settled()
    expect(dom.queryByRole('dialog')).toBeNull()
    expect(focused()).toBe(document.body)
    // The modal calls this in a timer, where a throw would pass unseen.
    expect(() => returnFocus('gone', document)).not.toThrow()
  })
})

describe('shared parts', () => {
  it('modal alert: a box with role="alert", the alert icon, and the message', () => {
    const dom = renderDom(createElement(ModalAlert, { message: 'Already registered.', id: 'err-1' }))
    const box = dom.getByRole('alert')
    expect([box.id, box.dataset['slot'], box.textContent]).toEqual(['err-1', 'modal-alert', 'Already registered.'])
    // The shared alert icon (a ring with !), hidden from assistive tech, before the message.
    expect([...box.children].map((c) => [c.tagName.toLowerCase(), c.getAttribute('aria-hidden')])).toEqual([['svg', 'true'], ['p', null]])
    // No id given, no id attribute; and the caller may place it.
    dom.rerender(createElement(ModalAlert, { message: 'x', className: 'mt-0' }))
    expect(box.hasAttribute('id')).toBe(false)
    expect([box.classList.contains('mt-0'), box.classList.contains('mt-1')]).toEqual([true, false])
  })

  it('a dialog alert passes its id and its place on', () => {
    const dom = renderDom(createElement(DialogAlert, { message: 'No.', id: 'err-2', className: 'mt-0' }))
    const box = dom.getByRole('alert')
    expect([box.id, box.classList.contains('mt-0'), box.classList.contains('mt-1')]).toEqual(['err-2', true, false])
  })

  it('stop list items', () => {
    const items: StopItem[] = [
      { key: 'm', label: 'Merged PR #12', time: '12:03', state: 'done' },
      { key: 's', label: 'Sent continue', time: '12:05', state: 'done', note: 'pod goes on with wave 2.' },
      { key: 'c', label: 'pod runs', time: '12:05', state: 'current' },
    ]
    const dom = renderDom(createElement(StopList, { items }))
    const list = dom.getByRole('list', { name: 'What happened' })
    // Tests and plain CSS find the list by this hook; the caller places it with a class.
    expect([list.tagName, list.dataset['slot']]).toEqual(['OL', 'stop-list'])
    // The current item shows "— now", never its time.
    expect(dom.getAllByRole('listitem').map((li) => [li.dataset['state'], li.getAttribute('aria-current'), li.textContent])).toEqual([
      ['done', null, 'Merged PR #12 · 12:03'],
      ['done', null, 'Sent continue · 12:05pod goes on with wave 2.'],
      ['current', 'step', 'pod runs — now'],
    ])
    expect(dom.getByText('pod goes on with wave 2.').tagName).toBe('P')
    // A done item has a ring in the ready color; the current one a filled needs-you dot.
    const dots = dom.getAllByRole('listitem').map((li) => [...li.classList].filter((c) => /^before:(border|bg)-[a-z]/.test(c)))
    expect(dots).toEqual([['before:border-ready', 'before:bg-background'], ['before:border-ready', 'before:bg-background'], ['before:border-needs-you', 'before:bg-needs-you']])
    // Only done items, with no current one, is still a list.
    const noCurrent = renderToStaticMarkup(createElement(StopList, { items: items.slice(0, 1) }))
    expect(noCurrent).not.toContain('— now')
    expect(noCurrent).toContain('Merged PR #12')
    // Empty: nothing at all.
    expect(renderToStaticMarkup(createElement(StopList, { items: [] }))).toBe('')
  })
})

describe('Cancel first, the action last', () => {
  it('a confirm\'s footer holds Cancel first and the action last, and Enter on the first focus picks Cancel', async () => {
    const onConfirm = vi.fn()
    const onCancel = vi.fn()
    const dom = renderDom(confirm({ onConfirm, onCancel }))
    const box = await dom.findByRole('dialog')
    const footer = box.querySelector('[data-slot="dialog-footer"]')!
    expect([...footer.querySelectorAll('button')].map((b) => b.textContent)).toEqual(['Cancel', 'Remove'])
    await dom.waitFor(() => expect(focused()).toBe(dom.getByRole('button', { name: 'Cancel' })))
    await dom.user.keyboard('{Enter}')
    expect(onCancel).toHaveBeenCalledTimes(1)
    expect(onConfirm).not.toHaveBeenCalled()
  })

  it('the footer has no Close button of its own, and the dialog has no X', async () => {
    const dom = renderDom(confirm())
    await dom.findByRole('dialog')
    expect(dom.getAllByRole('button').map((b) => b.textContent)).toEqual(['Cancel', 'Remove'])
  })
})
