// The shared modal's error: a box with a red border and a light red tint, the alert icon, and the message in --fg.
// Every modal error uses it (Add repo, Remove repo, Forget), so they all look the same. Styles are in modal.css.
import { CircleAlert } from 'lucide-react'
import { Button } from './ui/Button.tsx'
import './modal.css'

/**
 * `id` lets a field point at the message with `aria-describedby`. `onReload` adds a small Reload after the message:
 * only a dialog passes it, for a stale token (DialogAlert.tsx).
 */
export function ModalAlert({ message, id, onReload }: { message: string; id?: string | undefined; onReload?: (() => void) | undefined }) {
  return (
    <div id={id} className="modal-alert" role="alert">
      <CircleAlert className="size-4" />
      <p className="modal-alert-text">{message}</p>
      {onReload && (
        <Button variant="outline" size="sm" className="ml-auto" onClick={onReload}>
          Reload
        </Button>
      )}
    </div>
  )
}
