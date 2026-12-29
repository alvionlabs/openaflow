// @vitest-environment jsdom
import { createElement, type ReactElement } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { renderDom } from '../../test/dom.ts'
import { postAction, RELOAD } from '../actions-client.ts'
import { TRY_AGAIN } from '../add-repo.ts'
import { createReloadFlag, type ReloadFlag } from '../reload-flag.ts'
import { AddRepoAdded, AddRepoForm } from '../screens/runs/repo-actions/AddRepoDialog.tsx'
import type { AddRepoFlow } from '../screens/runs/repo-actions/add-repo-flow.ts'
import { ConfirmDialog } from './ConfirmDialog.tsx'
import { DialogAlert } from './DialogAlert.tsx'
import { AlertMessage } from './AlertMessage.tsx'

// A dialog covers the Reload banner, so a dialog that says "Reload, then try again" has its own Reload beside the line,
// for the stale-token case only.

const on = (): ReloadFlag => {
  const flag = createReloadFlag()
  flag.set()
  return flag
}
const noop = () => {}
/** Renders `element` on a page of its own: its error line, and its Reload buttons. */
function drawn(element: ReactElement) {
  const dom = renderDom(element)
  const out = { alert: dom.queryByRole('alert')?.querySelector('p')?.textContent, reloads: dom.queryAllByRole('button', { name: 'Reload' }).length }
  dom.unmount()
  return out
}
const confirm = (error: string) => createElement(ConfirmDialog, { heading: 'Remove x?', detail: 'd', confirmLabel: 'Remove', busy: false, error, returnFocusTo: 'x', onConfirm: noop, onCancel: noop })
const add = (error: string) => createElement(AddRepoForm, { state: { kind: 'form', path: '/x', busy: false, canChoose: false, error }, flow: { cancel: noop, type: noop, add: noop, choose: noop } as unknown as AddRepoFlow })
const staleReply = { fetch: async () => new Response(JSON.stringify({ error: 'bad token' }), { status: 403 }), token: () => 'k' }

describe('one Reload', () => {
  it('shows beside the line on a stale token, and calls the reload function once', async () => {
    const reload = vi.fn()
    const dom = renderDom(createElement(DialogAlert, { message: RELOAD, flag: on(), reload }))
    expect(dom.getByRole('alert').textContent).toContain('Reload, then try again')
    // The icon and the words center on the button beside them.
    expect(dom.getByRole('button', { name: 'Reload' }).parentElement).toBe(dom.getByRole('alert'))
    expect(dom.getByRole('alert').classList.contains('has-[>button]:items-center')).toBe(true)
    expect(dom.getByRole('alert').querySelector('svg')?.classList.contains('group-has-[>button]/alert-box:mt-0')).toBe(true)
    expect(reload).not.toHaveBeenCalled()
    await dom.user.click(dom.getByRole('button', { name: 'Reload' }))
    expect(reload).toHaveBeenCalledOnce()
  })

  it('never shows for other errors, or while no request found the token stale', () => {
    for (const message of [TRY_AGAIN, "Can't reach the board.", 'This repo is already gone']) {
      expect(drawn(createElement(DialogAlert, { message, flag: on() })), message).toEqual({ alert: message, reloads: 0 })
    }
    expect(drawn(createElement(DialogAlert, { message: RELOAD, flag: createReloadFlag() })).reloads).toBe(0)
    // The shared alert box alone has no button: the Settings load error keeps none (the banner is in view there).
    expect(drawn(createElement(AlertMessage, { message: RELOAD })).reloads).toBe(0)
  })

  it('Remove repo, Archive, and Add repo show it on the page flag after a bad-token reply', async () => {
    // Before any stale reply: the line alone.
    expect(drawn(confirm(RELOAD))).toEqual({ alert: RELOAD, reloads: 0 })
    await postAction('remove-repo', {}, staleReply)
    for (const dialog of [confirm, add]) {
      expect(drawn(dialog(RELOAD))).toEqual({ alert: RELOAD, reloads: 1 })
      expect(drawn(dialog(TRY_AGAIN))).toEqual({ alert: TRY_AGAIN, reloads: 0 })
    }
  })

  it('the added step keeps its first focus on Close, after Reload', async () => {
    await postAction('setup-workflow', {}, staleReply)
    const dom = renderDom(createElement(AddRepoAdded, { state: { kind: 'added', path: '/x', error: RELOAD }, flow: { cancel: noop } as unknown as AddRepoFlow }))
    expect((await dom.findAllByRole('button')).map((b) => b.textContent)).toEqual(['Reload', 'Close'])
    await dom.waitFor(() => expect(document.activeElement).toBe(dom.getByRole('button', { name: 'Close' })))
  })
})
