// A yes-or-no question in the shared dialog: the heading, the detail, the facts an undo needs (a labelled list under
// an open Details disclosure, DESIGN.md "Forms and errors"), muted notes, the status and the error (the shared alert box), then Cancel and the confirm (destructive). Busy turns both buttons off; after a refusal, Cancel takes focus.
import { useEffect, useRef } from 'react'
import { DialogAlert } from './DialogAlert.tsx'
import { Facts, type Fact } from './Facts.tsx'
import { AppDialog } from './AppDialog.tsx'
import { Button } from './ui/Button.tsx'
import { DialogDescription, DialogFooter } from './ui/Dialog.tsx'

export type ConfirmDialogProps = {
  heading: string
  detail: string
  details?: Fact[]
  notes?: string[]
  /** Left out: there is nothing to confirm, and the one button is Close. */
  confirmLabel?: string
  busy: boolean
  status?: string
  error?: string
  onConfirm: () => void
  onCancel: () => void
  /** The id that takes focus back on close, unless focus moved elsewhere. */
  returnFocusTo: string
}

export function ConfirmDialog({ heading, detail, details, notes, confirmLabel, busy, status, error, onConfirm, onCancel, returnFocusTo }: ConfirmDialogProps) {
  const cancel = useRef<HTMLButtonElement>(null)
  // A refusal turns both buttons on again: the safe one takes focus. Only on that change, so a later render never pulls
  // focus off the confirm.
  useEffect(() => {
    if (!busy && error) cancel.current?.focus()
  }, [busy, error])
  return (
    <AppDialog title={heading} busy={busy} onClose={onCancel} initialFocus={cancel} returnFocusTo={returnFocusTo}>
      <DialogDescription>{detail}</DialogDescription>
      {/* Open on each mount: the dialog mounts anew each time it opens, so a fold lasts only while it is open. */}
      {details && <Facts facts={details} />}
      {notes?.map((line, i) => (
        <p key={`n${i}`} className="text-muted-foreground">
          {line}
        </p>
      ))}
      {/* The live region stays in the page for its first status; while empty it leaves the grid, so it adds no gap. */}
      <p className="text-muted-foreground empty:absolute" role="status">
        {status}
      </p>
      {error && <DialogAlert message={error} />}
      <DialogFooter>
        {/* The safe button takes the first focus, and focus again after a refusal, so Enter deletes nothing and keeps the Details list open. */}
        <Button ref={cancel} variant="outline" disabled={busy} onClick={onCancel}>
          {confirmLabel === undefined ? 'Close' : 'Cancel'}
        </Button>
        {confirmLabel !== undefined && (
          <Button variant="destructive-solid" disabled={busy} onClick={onConfirm}>
            {confirmLabel}
          </Button>
        )}
      </DialogFooter>
    </AppDialog>
  )
}
