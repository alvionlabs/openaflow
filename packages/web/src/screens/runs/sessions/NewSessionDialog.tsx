// The ⋯ menu's New session: the card's form in the shared dialog, with Cancel. It opens with focus in the text field
// (the form's field first, as DESIGN.md asks), and closes once the flow has moved to the repo row's Terminal tab.
import { useEffect, useRef } from 'react'
import type { BoardRepo } from '@openaflow/model'
import { AppDialog } from '../../../components/AppDialog.tsx'
import { Button } from '../../../components/ui/Button.tsx'
import { DialogDescription } from '../../../components/ui/Dialog.tsx'
import { NewSessionForm, useNewSession } from './NewSessionForm.tsx'
import { START_DETAIL } from '../flow/next-step.ts'
import { isBusy } from './new-session-flow.ts'

/** The header ⋯ trigger's id (HeaderMenu's MENU_TRIGGER_ID), named here so the two files don't import each other. */
const RETURN_TO = 'run-menu-trigger'

/** `repo`: each Board's copy of the repo the session starts in. */
export function NewSessionDialog({ repo, onClose }: { repo: BoardRepo; onClose: () => void }) {
  const textField = useRef<HTMLInputElement>(null)
  const [state, flow] = useNewSession(repo)
  const busy = isBusy(state)
  const close = useRef(onClose)
  close.current = onClose
  // Moved to the Terminal tab: the dialog's work is done. With a note (the Board was slow), it stays to show it.
  useEffect(() => {
    if (state.kind === 'idle' && state.done && state.note === undefined) close.current()
  }, [state])

  return (
    <AppDialog title={`New session in ${repo.name}`} busy={busy} onClose={onClose} initialFocus={textField} returnFocusTo={RETURN_TO}>
      <DialogDescription>{START_DETAIL}</DialogDescription>
      <NewSessionForm
        repoId={repo.id}
        state={state}
        flow={flow}
        textField={textField}
        inDialog
        cancel={
          <Button variant="outline" disabled={busy} onClick={onClose}>
            Cancel
          </Button>
        }
      />
    </AppDialog>
  )
}
