// A yes-or-no question in the shared modal: the heading, the detail, the facts an undo needs (a labelled list under
// an open Details disclosure, DESIGN.md "Forms and errors"), muted notes, the status and the error (the shared alert box), then Cancel and the confirm (destructive). Busy turns both buttons off; after a refusal, Cancel takes focus.
import { Fragment, useEffect, useRef } from 'react'
import { DialogAlert } from './DialogAlert.tsx'
import { Modal } from './Modal.tsx'
import { Button } from './ui/Button.tsx'
import { DialogDescription, DialogFooter } from './ui/Dialog.tsx'

/** One fact in the Details list: a muted label and its mono value, such as `Port base` and `3400`. */
export type ConfirmDetail = { label: string; value: string }

export type ConfirmModalProps = {
  heading: string
  detail: string
  details?: ConfirmDetail[]
  notes?: string[]
  confirmLabel: string
  busy: boolean
  status?: string
  error?: string
  onConfirm: () => void
  onCancel: () => void
  /** The id that takes focus back on close, unless focus moved elsewhere. */
  returnFocusTo: string
}

export function ConfirmModal({ heading, detail, details, notes, confirmLabel, busy, status, error, onConfirm, onCancel, returnFocusTo }: ConfirmModalProps) {
  const cancel = useRef<HTMLButtonElement>(null)
  // A refusal turns both buttons on again: the safe one takes focus. Only on that change, so a later render never pulls
  // focus off the confirm.
  useEffect(() => {
    if (!busy && error) cancel.current?.focus()
  }, [busy, error])
  return (
    <Modal title={heading} busy={busy} onClose={onCancel} initialFocus={cancel} returnFocusTo={returnFocusTo}>
      <DialogDescription>{detail}</DialogDescription>
      {details && details.length > 0 && (
        // Open on each mount: the modal mounts anew each time it opens, so a fold lasts only while it is open.
        <details className="modal-details" open>
          <summary>Details</summary>
          <dl>
            {details.map((d) => (
              <Fragment key={d.label}>
                <dt>{d.label}</dt>
                <dd>{d.value}</dd>
              </Fragment>
            ))}
          </dl>
        </details>
      )}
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
          Cancel
        </Button>
        <Button variant="destructive-solid" disabled={busy} onClick={onConfirm}>
          {confirmLabel}
        </Button>
      </DialogFooter>
    </Modal>
  )
}
