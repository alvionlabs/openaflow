/** The shared dialog's two focus rules that the stock dialog lacks. AppDialog.tsx wires them. */

/**
 * Runs once the dialog has left and the page has settled. Focus that something else took stays there. Else focus
 * fell to the body with the dialog, so it goes to `#id`, when that is still on the page.
 */
export function returnFocus(id: string, doc: Pick<Document, 'getElementById' | 'activeElement' | 'body'>): void {
  if (doc.activeElement !== null && doc.activeElement !== doc.body) return
  doc.getElementById(id)?.focus()
}

/**
 * A focused button that turns off drops focus to the body; take it to the dialog instead, so the keyboard stays in it.
 * Chromium drops the focus only at its next frame, after React's effects, and fires no event, so a disabled control that
 * still holds focus counts as lost too. Focus that is anywhere else stays: an open Select's list is outside the dialog.
 */
export function keepFocusInside(dialog: HTMLElement | null, doc: Pick<Document, 'activeElement' | 'body'>): void {
  const active = doc.activeElement
  if (active === null || active === doc.body || (active as { disabled?: unknown }).disabled === true) dialog?.focus()
}
