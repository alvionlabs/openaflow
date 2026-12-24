// The New session form (sprint terminal-tab N1, draft section 2): "Start with" (the skill list), the text field, and
// New session. The Next step card's start card and the ⋯ menu's dialog both draw it. The rules are in
// new-session-flow.ts; this file only wires them. The workflow's lines (sprint default-workflow §9) read the repo and
// the Board's bundle from WorkflowContext, which RunsScreen provides.
import { createContext, useContext, useEffect, useId, useRef, useState, type FormEvent, type ReactNode, type RefObject } from 'react'
import type { BoardRepo, SkillId } from '@openaflow/model'
import { AlertBox } from '../../../components/AlertBox.tsx'
import { DialogAlert } from '../../../components/DialogAlert.tsx'
import { FieldError } from '../../../components/FieldError.tsx'
import { InlinePanelActions } from '../../../components/InlinePanelActions.tsx'
import { AlertMessage } from '../../../components/AlertMessage.tsx'
import { Button } from '../../../components/ui/Button.tsx'
import { DialogFooter } from '../../../components/ui/Dialog.tsx'
import { Input } from '../../../components/ui/Input.tsx'
import { Label } from '../../../components/ui/Label.tsx'
import { Select, SelectContent, SelectGroup, SelectItem, SelectSeparator, SelectTrigger, SelectValue } from '../../../components/ui/Select.tsx'
import {
  TEXT_MAX,
  createNewSessionFlow,
  isBusy,
  setupOffer,
  setupWarning,
  skillItems,
  textLabel,
  versionLine,
  workflowNotice,
  type BundledWorkflow,
  type ListboxItem,
  type NewSessionFlow,
  type NewSessionState,
  type WrapperError,
} from './new-session-flow.ts'

const ITEMS = skillItems()

/** The Board's bundle and repos, for the form's workflow lines. The form is drawn by NextStepCard and the ⋯ menu's dialog. */
export type WorkflowContextValue = { workflow?: BundledWorkflow; repos: readonly BoardRepo[] }
export const WorkflowContext = createContext<WorkflowContextValue>({ repos: [] })

/**
 * The flow, fed each Board's copy of `repo`, and dropped when the caller leaves. Held by the card (not the form), so the
 * flow still moves to the Terminal tab after the Board lists the session and the start card leaves.
 */
export function useNewSession(repo: BoardRepo): [NewSessionState, NewSessionFlow] {
  const [state, setState] = useState<NewSessionState>({ kind: 'idle' })
  const [flow] = useState(() => createNewSessionFlow(setState))
  useEffect(() => flow.board(repo), [repo, flow])
  useEffect(() => () => flow.dispose(), [flow])
  return [state, flow]
}

/**
 * The alert box for a run wrapper or stop command refusal (draft section 4): the title, the line, the reason as code
 * (it wraps, whatever its length), and Open settings. Used by the form and by the stop bar.
 */
export function WrapperErrorBox({ title, wrapper, onOpenSettings, id }: { title: string; wrapper: WrapperError; onOpenSettings(): void; id?: string }) {
  return (
    <AlertBox id={id}>
      <div className="grid min-w-0 gap-2 text-sm">
        <p className="font-bold wrap-anywhere text-foreground">{title}</p>
        <p className="text-muted-foreground">{wrapper.line}</p>
        <code className="min-w-0 font-mono text-[0.8125rem] wrap-anywhere whitespace-pre-wrap text-muted-foreground">{wrapper.code}</code>
        <div>
          <Button variant="outline" onClick={onOpenSettings}>
            Open settings
          </Button>
        </div>
      </div>
    </AlertBox>
  )
}

/** A skill's label and its bare command name, in the list and in the closed field. */
function SkillName({ item }: { item: Extract<ListboxItem, { kind: 'option' }> }) {
  return (
    <>
      <span>{item.label}</span>
      {item.command && <code className="font-mono text-xs">{item.command}</code>}
    </>
  )
}

type Props = {
  repoId: string
  state: NewSessionState
  flow: NewSessionFlow
  /** The text field, for the dialog's first focus. The card never takes focus by itself. */
  textField?: RefObject<HTMLInputElement | null>
  /** The dialog's Cancel, before New session. */
  cancel?: ReactNode
  /**
   * In the dialog, whose backdrop covers the Reload banner: a stale-token error gets its own Reload (DialogAlert). On
   * the Next step card the banner stays in view, so the error box has none.
   */
  inDialog?: boolean
}

/**
 * Top to bottom: the "Start with" group, the text group (its error under the field), a box for any other error, a
 * quiet note, then the actions. Busy: the button reads "Starting…" and every control is off. After a start the
 * text clears.
 */
export function NewSessionForm({ repoId, state, flow, textField, cancel, inDialog = false }: Props) {
  const skillId = useId()
  const textId = useId()
  const errorId = useId()
  const [skill, setSkill] = useState<SkillId>('plan')
  const [text, setText] = useState('')
  const ownField = useRef<HTMLInputElement>(null)
  const field = textField ?? ownField
  const busy = isBusy(state)
  const idle = state.kind === 'idle' ? state : undefined
  const posting = state.kind === 'posting' ? state.action : undefined
  const { workflow, repos } = useContext(WorkflowContext)
  const repo = repos.find((r) => r.id === repoId)
  const notice = workflowNotice(repo, workflow)
  const offer = setupOffer(repo)
  const warning = setupWarning(repo)
  const version = versionLine(repo, workflow)

  useEffect(() => {
    if (idle?.done) setText('')
  }, [state])
  // A refused text: back to the field, to fix it.
  useEffect(() => {
    if (idle?.fieldError) field.current?.focus()
  }, [idle?.fieldError])
  // Use or Set up is done: its button leaves with the next Board, so focus goes to the text field.
  useEffect(() => {
    if (idle?.focusText) field.current?.focus()
  }, [state])

  const picked = ITEMS.find((i) => i.kind === 'option' && i.value === skill)

  const submit = (e: FormEvent) => {
    e.preventDefault()
    flow.start({ repoId, skill, text })
  }

  const start = (
    <Button type="submit" disabled={busy || idle?.fieldError !== undefined}>
      {state.kind === 'starting' || state.kind === 'waiting' ? 'Starting…' : 'New session'}
    </Button>
  )
  const versionNote = version && <p className="min-w-0 text-[0.8125rem] wrap-anywhere text-muted-foreground">{version}</p>

  return (
    <form className="grid max-w-[72ch] min-w-0 gap-4" noValidate aria-busy={busy} onSubmit={submit}>
      <div className="grid min-w-0 gap-2">
        <Label htmlFor={skillId}>Start with</Label>
        <Select
          value={skill}
          disabled={busy}
          onValueChange={(v) => {
            if (v === null || v === skill) return
            setSkill(v)
            flow.edit()
          }}
        >
          <SelectTrigger id={skillId} className="w-full max-w-xs">
            <SelectValue>{picked?.kind === 'option' && <SkillName item={picked} />}</SelectValue>
          </SelectTrigger>
          <SelectContent>
            <SelectGroup>
              {ITEMS.map((item) =>
                item.kind === 'divider' ? (
                  <SelectSeparator key="divider" />
                ) : (
                  <SelectItem key={item.value} value={item.value} label={item.label}>
                    <span className="flex flex-col whitespace-normal">
                      <span className="flex flex-wrap items-center gap-x-1.5">
                        <SkillName item={item} />
                      </span>
                      {item.line && <span className="text-xs text-muted-foreground">{item.line}</span>}
                    </span>
                  </SelectItem>
                ),
              )}
            </SelectGroup>
          </SelectContent>
        </Select>
      </div>
      <div className="grid min-w-0 gap-2">
        <Label htmlFor={textId}>{textLabel(skill)}</Label>
        <Input
          ref={field}
          id={textId}
          className="font-mono"
          type="text"
          autoComplete="off"
          maxLength={TEXT_MAX}
          value={text}
          readOnly={busy}
          aria-invalid={idle?.fieldError ? 'true' : undefined}
          aria-describedby={idle?.fieldError || idle?.error ? errorId : undefined}
          onChange={(e) => {
            setText(e.target.value)
            flow.edit()
          }}
        />
        {idle?.fieldError && <FieldError id={errorId}>{idle.fieldError}</FieldError>}
      </div>
      {idle?.error &&
        (idle.wrapper ? (
          <WrapperErrorBox id={errorId} title={idle.error} wrapper={idle.wrapper} onOpenSettings={flow.openSettings} />
        ) : (
          inDialog ? (
            <DialogAlert id={errorId} message={idle.error} />
          ) : (
            <AlertMessage id={errorId} message={idle.error} />
          )
        ))}
      {/* The live region stays in the page for its first status; while empty it leaves the grid, so it adds no gap. */}
      <p className="text-[0.8125rem] text-muted-foreground empty:absolute" role="status">
        {idle?.note ?? ''}
      </p>
      {notice && (
        <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2">
          <p className="min-w-0 text-sm wrap-anywhere text-muted-foreground">{notice.text}</p>
          <Button variant="outline" disabled={busy} onClick={() => repo && flow.useVersion(repo, workflow)}>
            {posting === 'use' ? 'Updating…' : notice.use}
          </Button>
        </div>
      )}
      {offer && repo && (
        <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2">
          <p className="min-w-0 text-sm wrap-anywhere text-muted-foreground">
            Create <code className="font-mono text-[0.8125rem]">.openaflow/</code> in this repo?
          </p>
          <Button variant="outline" disabled={busy} onClick={() => flow.setUp(repo)}>
            {posting === 'setup' ? 'Setting up…' : 'Set up'}
          </Button>
          {warning && <p className="min-w-0 basis-full text-sm wrap-anywhere text-muted-foreground">{warning}</p>}
        </div>
      )}
      {/* The dialog's footer closes it at the bottom edge, so the version line sits above it there. */}
      {inDialog ? (
        <>
          {versionNote}
          <DialogFooter>
            {cancel}
            {start}
          </DialogFooter>
        </>
      ) : (
        <>
          <InlinePanelActions className="mt-2 @max-sm/main:mt-0">{start}</InlinePanelActions>
          {versionNote}
        </>
      )}
    </form>
  )
}
