// Add repo: a path field in the shared modal, with Browse… (the desktop shell's folder dialog) beside it in the
// desktop app. The rules are in add-repo-flow.ts; this file only wires them. The opener (screen 1's sidebar)
// puts focus back on its button after `onClose`, so `onClose` runs only once the modal has left the page and the
// page is no longer inert.
import { Fragment, useEffect, useId, useRef, useState } from 'react'
import { CircleAlert, Folder } from 'lucide-react'
import { postAction } from '../../../actions-client.ts'
import { PODDOCS_WARNING } from '../../../add-repo.ts'
import { postRepo } from '../../../add-repo-client.ts'
import { Modal } from '../../../components/Modal.tsx'
import { DialogAlert } from '../../../components/DialogAlert.tsx'
import { Button } from '../../../components/ui/Button.tsx'
import { DialogFooter } from '../../../components/ui/Dialog.tsx'
import { Input } from '../../../components/ui/Input.tsx'
import { Label } from '../../../components/ui/Label.tsx'
import { folderBridge } from '../../../desktop-bridge.ts'
import { canAdd, createAddRepoFlow, pathHint, type AddRepoFlow, type AddRepoState } from './add-repo-flow.ts'
import './add-repo-dialog.css'

/** `repoPaths` is kept for the opener; the modal doesn't use it. */
type Props = { repoPaths: string[]; onClose: () => void }

export function AddRepoDialog({ onClose }: Props) {
  const [state, setState] = useState<AddRepoState | undefined>(undefined)
  // Closing is read from the state, so the parent hears of it after the modal is gone.
  const [flow] = useState(() => createAddRepoFlow({ pick: folderBridge(), post: (p) => postRepo(p), setupRepo: (path) => postAction('setup-workflow', { path }), onClose: () => {} }, setState))
  const close = useRef(onClose)
  close.current = onClose
  const view = state ?? flow.state()

  useEffect(() => {
    if (view.kind === 'closed') close.current()
  }, [view.kind])

  if (view.kind === 'form') return <AddRepoForm state={view} flow={flow} />
  if (view.kind === 'added') return <AddRepoAdded state={view} flow={flow} />
  return view.kind === 'confirm' ? <AddRepoConfirm state={view} flow={flow} /> : null
}

type FormProps = { state: Extract<AddRepoState, { kind: 'form' }>; flow: AddRepoFlow }

/**
 * The modal, top to bottom: the heading; the field group (the label, a row with the path field and Browse…
 * (desktop only), and a path error inline under the row); a system error in the shared alert box; then Cancel and
 * Add. A path error marks the field invalid and turns Add off (`canAdd`). The field's row is in add-repo-dialog.css.
 */
export function AddRepoForm({ state, flow }: FormProps) {
  const fieldId = useId()
  const errorId = useId()
  const field = useRef<HTMLInputElement>(null)
  const browse = useRef<HTMLButtonElement>(null)
  const add = useRef<HTMLButtonElement>(null)
  // The field is the dialog's first control, so it takes the first focus. This moves it after a pick's answer or a refused Add, once the controls are on again. Any other change carries no `focus`.
  useEffect(() => {
    const target = { add, browse, path: field, none: undefined }[state.focus ?? 'none']
    target?.current?.focus()
  }, [state])
  const pathError = state.error !== undefined && state.pathError === true

  return (
    <Modal title="Add repo" busy={state.busy} onClose={flow.cancel}>
      <div className="add-repo-field">
        <Label htmlFor={fieldId}>The repo folder's full path</Label>
        <div className="add-repo-row">
          <Input
            ref={field}
            id={fieldId}
            className="flex-1 basis-40 font-mono"
            type="text"
            autoComplete="off"
            spellCheck={false}
            placeholder={pathHint(typeof navigator === 'undefined' ? '' : navigator.userAgent)}
            value={state.path}
            readOnly={state.busy}
            aria-invalid={pathError ? 'true' : undefined}
            aria-describedby={state.error ? errorId : undefined}
            onChange={(e) => flow.type(e.target.value)}
            onKeyDown={(e) => {
              if (e.key !== 'Enter') return
              e.preventDefault()
              void flow.add()
            }}
          />
          {state.canChoose && (
            <Button ref={browse} variant="outline" disabled={state.busy} onClick={() => void flow.choose()}>
              <Folder data-icon="inline-start" />
              Browse…
            </Button>
          )}
        </div>
        {pathError && (
          <p id={errorId} className="modal-field-error" role="alert">
            <CircleAlert className="size-4" />
            <span>{state.error}</span>
          </p>
        )}
      </div>
      {state.error && !pathError && <DialogAlert id={errorId} message={state.error} />}
      <DialogFooter>
        <Button variant="outline" disabled={state.busy} onClick={flow.cancel}>
          Cancel
        </Button>
        <Button ref={add} disabled={!canAdd(state)} onClick={() => void flow.add()}>
          Add
        </Button>
      </DialogFooter>
    </Modal>
  )
}

type ConfirmProps = { state: Extract<AddRepoState, { kind: 'confirm' }>; flow: AddRepoFlow }

/**
 * The setup question after a repo with no `.openaflow/` and with `pod-docs/` was added: the heading, the facts (a
 * labelled list under an open Details, DESIGN.md "Forms and errors"), the muted pod-docs warning, a system error in the shared alert box, then Not now and
 * Create (primary). Create takes focus, and takes it back after a refusal. Both buttons are off while busy.
 */
export function AddRepoConfirm({ state, flow }: ConfirmProps) {
  const create = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (state.error && !state.busy) create.current?.focus()
  }, [state.busy, state.error])
  const facts = [
    { label: 'Folder', value: state.path },
    { label: 'Creates', value: '.openaflow/workflows/claude-pod/' },
  ]
  return (
    <Modal
      title={
        <>
          Create <span className="font-mono">.openaflow/</span> in this repo?
        </>
      }
      busy={state.busy}
      onClose={flow.cancel}
      initialFocus={create}
    >
      <details className="modal-details" open>
        <summary>Details</summary>
        <dl>
          {facts.map((f) => (
            <Fragment key={f.label}>
              <dt>{f.label}</dt>
              <dd>{f.value}</dd>
            </Fragment>
          ))}
        </dl>
      </details>
      {state.warn && <p className="text-muted-foreground">{PODDOCS_WARNING}</p>}
      {state.error && <DialogAlert message={state.error} />}
      <DialogFooter>
        <Button variant="outline" disabled={state.busy} onClick={flow.notNow}>
          Not now
        </Button>
        <Button ref={create} disabled={state.busy} onClick={() => void flow.create()}>
          Create
        </Button>
      </DialogFooter>
    </Modal>
  )
}

type AddedProps = { state: Extract<AddRepoState, { kind: 'added' }>; flow: AddRepoFlow }

/**
 * After a repo with no `.openaflow/` and no `pod-docs/` was added and set up with no question: the heading, then the
 * created line (muted, a live status; the flow closes the modal by itself after ADDED_CLOSE_MS), or the failed setup's
 * words in the shared alert box (the repo stays added; the modal waits). One Close button, with focus.
 */
export function AddRepoAdded({ state, flow }: AddedProps) {
  const closeButton = useRef<HTMLButtonElement>(null)
  return (
    <Modal title="Repo added" busy={false} onClose={flow.cancel} initialFocus={closeButton}>
      {state.error ? (
        <DialogAlert message={state.error} />
      ) : (
        <p className="text-muted-foreground" role="status">
          Created <span className="font-mono">.openaflow/workflows/claude-pod/</span>
        </p>
      )}
      <DialogFooter>
        <Button ref={closeButton} onClick={flow.cancel}>
          Close
        </Button>
      </DialogFooter>
    </Modal>
  )
}
