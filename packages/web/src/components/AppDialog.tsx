// The shared dialog: our closing and focus rules on the stock Dialog. It is open while it is mounted, so the parent owns
// the close: Escape and a press outside only ask for it through `onClose`. It has no X button; each dialog has its own
// Cancel or Close. An open Select in it takes Escape first.
import { useEffect, useLayoutEffect, useRef, type ReactNode, type RefObject } from 'react'
import { keepFocusInside, returnFocus } from './dialog-focus.ts'
import { Dialog, DialogContent, DialogTitle } from './ui/Dialog.tsx'

export type AppDialogProps = {
  /** Names the dialog, in its heading. */
  title: ReactNode
  /** While true, Escape and a press outside don't call onClose. */
  busy: boolean
  onClose: () => void
  /** What takes the first focus; without it, the dialog's first control. */
  initialFocus?: RefObject<HTMLElement | null>
  /** The id that takes focus back when the dialog leaves, unless something else took it. */
  returnFocusTo?: string
  children?: ReactNode
}

export function AppDialog({ title, busy, onClose, initialFocus, returnFocusTo, children }: AppDialogProps) {
  const popup = useRef<HTMLDivElement>(null)

  useLayoutEffect(
    () => () => {
      // The page settles first (a menu remounts, a card leaves), so look the element up then.
      if (returnFocusTo) setTimeout(() => returnFocus(returnFocusTo, document), 0)
    },
    [],
  )

  // The buttons turn off in the same render as `busy` turns on.
  useEffect(() => {
    if (busy) keepFocusInside(popup.current, document)
  }, [busy])

  return (
    <Dialog
      open
      onOpenChange={(_open, details) => {
        details.cancel()
        if (!busy) onClose()
      }}
    >
      {/* finalFocus off: Base UI looks its target up before the dialog leaves, and returnFocus after. */}
      <DialogContent
        ref={popup}
        showCloseButton={false}
        initialFocus={initialFocus}
        finalFocus={false}
        // The stock dialog has no height limit, so a short window would cut its buttons off: 1rem stays free above and below.
        className="max-h-[calc(100dvh-2rem)] overflow-y-auto"
      >
        {/* A repo's name can be one long word. */}
        <DialogTitle className="wrap-anywhere">{title}</DialogTitle>
        {children}
      </DialogContent>
    </Dialog>
  )
}
