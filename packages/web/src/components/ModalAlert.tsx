// The shared modal's error: the alert box with the message in it.
// Every modal error uses it (Add repo, Remove repo, Forget), so they all look the same.
import { AlertBox } from './AlertBox.tsx'
import { Button } from './ui/Button.tsx'

export type ModalAlertProps = { message: string; id?: string | undefined; className?: string | undefined; onReload?: (() => void) | undefined }

/**
 * `id` lets a field point at the message with `aria-describedby`. `onReload` adds a small Reload after the message:
 * only a dialog passes it, for a stale token (DialogAlert.tsx).
 */
export function ModalAlert({ message, id, className, onReload }: ModalAlertProps) {
  return (
    <AlertBox id={id} className={className}>
      <p className="min-w-0 text-sm wrap-anywhere text-foreground">{message}</p>
      {onReload && (
        <Button variant="outline" size="sm" className="ml-auto" onClick={onReload}>
          Reload
        </Button>
      )}
    </AlertBox>
  )
}
