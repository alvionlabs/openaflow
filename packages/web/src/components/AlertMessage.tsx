// The shared dialog's error: the alert box with the message in it.
// Every dialog error uses it (Add repo, Remove repo, Archive), so they all look the same.
import { AlertBox } from './AlertBox.tsx'
import { Button } from './ui/Button.tsx'

export type AlertMessageProps = { message: string; id?: string | undefined; className?: string | undefined; onReload?: (() => void) | undefined }

/**
 * `id` lets a field point at the message with `aria-describedby`. `onReload` adds a small Reload after the message:
 * only a dialog passes it, for a stale token (DialogAlert.tsx).
 */
export function AlertMessage({ message, id, className, onReload }: AlertMessageProps) {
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
