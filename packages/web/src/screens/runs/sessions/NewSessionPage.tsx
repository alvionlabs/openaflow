// The New session page (`#new/<repoId>`): what to do, in which repo, and which kind of work. The rules are in
// new-session-flow.ts; this file only wires them. App keeps the draft, so a look at another page loses no text.
import { useEffect, useId, useRef, useState, type FormEvent, type KeyboardEvent, type RefObject } from 'react'
import type { BoardRepo } from '@openaflow/model'
import { AlertMessage } from '../../../components/AlertMessage.tsx'
import { FieldError } from '../../../components/FieldError.tsx'
import { InlinePanelActions } from '../../../components/InlinePanelActions.tsx'
import { Button } from '../../../components/ui/Button.tsx'
import { RadioGroup, RadioGroupButton } from '../../../components/ui/RadioGroup.tsx'
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from '../../../components/ui/Select.tsx'
import { Textarea } from '../../../components/ui/Textarea.tsx'
import { terminalBridge } from '../../../desktop-bridge.ts'
import { DESKTOP_START } from '../flow/next-step.ts'
import { repoHints } from '../repo-hints.ts'
import { EMPTY_DRAFT, type Draft } from './draft.ts'
import {
  REPO_GONE,
  TEXT_MAX,
  cannotStart,
  createNewSessionFlow,
  isBusy,
  kindFor,
  kindsFor,
  oneLine,
  setupOffer,
  setupWarning,
  versionLine,
  workflowNotice,
  type BundledWorkflow,
  type NewSessionFlow,
  type NewSessionState,
} from './new-session-flow.ts'
import { WrapperErrorBox } from './WrapperErrorBox.tsx'

/** The flow, fed each Board's repos, and dropped when the page leaves. */
export function useNewSession(repos: readonly BoardRepo[]): [NewSessionState, NewSessionFlow] {
  const [state, setState] = useState<NewSessionState>({ kind: 'idle' })
  const [flow] = useState(() => createNewSessionFlow(setState))
  useEffect(() => repos.forEach((repo) => flow.board(repo)), [repos, flow])
  useEffect(() => () => flow.dispose(), [flow])
  return [state, flow]
}

type Props = {
  repos: readonly BoardRepo[]
  /** The repo the hash names, or the one to start with when it names none. It can be off the board. */
  repoId: string | undefined
  /** Another repo picked in the list: it goes in the hash. */
  onPick: (repoId: string) => void
  workflow?: BundledWorkflow
  draft: RefObject<Draft>
  /** Counts the presses of New session and + in the sidebar: each one puts the focus in the text field. */
  focusAsk?: number
}

const mutedClass = 'min-w-0 text-sm wrap-anywhere text-muted-foreground'

/** The page. The browser version has no terminal host, so there it only says where a session starts. */
export function NewSessionPage(props: Props) {
  const headingId = useId()
  // The desktop app's terminal bridge is there or not for the page's life.
  const [terminals] = useState(() => terminalBridge() !== undefined)
  return (
    // The room above is for the repo list, which opens upward so that it never covers the text.
    <div className="grid min-w-0 gap-3 pt-[8vh]">
      <h1 id={headingId} className="text-2xl leading-tight font-semibold tracking-tight">
        What do you want to do?
      </h1>
      {!terminals ? (
        <p className="text-muted-foreground">{DESKTOP_START}</p>
      ) : props.repos.length === 0 ? (
        <p className="text-muted-foreground">There are no repos yet. Press Add repo in the sidebar first.</p>
      ) : (
        <NewSessionForm {...props} headingId={headingId} />
      )}
    </div>
  )
}

function NewSessionForm({ repos, repoId, onPick, workflow, draft, focusAsk, headingId }: Props & { headingId: string }) {
  const errorId = useId()
  const helpId = useId()
  const [state, flow] = useNewSession(repos)
  const [{ text, pick }, setLocal] = useState<Draft>(draft.current)
  const field = useRef<HTMLTextAreaElement>(null)
  const startButton = useRef<HTMLButtonElement>(null)
  const setDraft = (next: Draft) => {
    draft.current = next
    setLocal(next)
  }

  const repo = repos.find((r) => r.id === repoId)
  const hints = repoHints(repos)
  const kind = kindFor(repo, pick)
  const busy = isBusy(state)
  const idle = state.kind === 'idle' ? state : undefined
  const posting = state.kind === 'posting' ? state.action : undefined
  const blocked = repo ? cannotStart(repo) : REPO_GONE
  const canStart = !busy && blocked === undefined && idle?.fieldError === undefined
  const notice = workflowNotice(repo, workflow)
  const warning = setupWarning(repo)
  const version = versionLine(repo, workflow)

  // The text comes first: on open, and on each press of New session or + in the sidebar.
  useEffect(() => field.current?.focus(), [focusAsk])
  // The session started: its text is used, also when the user leaves before the Board lists it.
  useEffect(() => {
    if (state.kind === 'waiting') setDraft(EMPTY_DRAFT)
  }, [state.kind])
  useEffect(() => {
    // A refused text, or a Use or Set up whose button leaves with the next Board: on to the text field.
    if (idle?.fieldError !== undefined || idle?.focusText) field.current?.focus()
    // Any other refusal: Start was off while the request ran, which drops its focus. A retry is one key away again.
    else if (idle?.error !== undefined && (document.activeElement === null || document.activeElement === document.body)) startButton.current?.focus()
  }, [state])

  // The repo the last request was for: a + can pick another one while it is out, and the answer must not read as that one's.
  const asked = useRef<BoardRepo | undefined>(undefined)
  const shownPath = useRef(repo?.path)
  useEffect(() => {
    if (shownPath.current !== repo?.path) flow.repoChanged()
    shownPath.current = repo?.path
  }, [repo?.path, flow])
  const errorText = idle?.error !== undefined && asked.current && asked.current.path !== repo?.path ? `${asked.current.name}: ${idle.error}` : idle?.error

  const start = () => {
    if (!canStart || !repo) return
    asked.current = repo
    flow.start({ repoId: repo.id, skill: kind.id, text })
  }
  const submit = (e: FormEvent) => {
    e.preventDefault()
    start()
  }
  // Enter starts, as in the one-line field before. Shift+Enter does nothing: the text is one line, and a start would surprise.
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key !== 'Enter' || e.nativeEvent.isComposing) return
    e.preventDefault()
    if (!e.shiftKey) start()
  }
  const type = (el: HTMLTextAreaElement) => {
    const line = oneLine(el.value)
    if (line !== el.value) {
      // Pasted lines become one line here, where the user sees it. The cursor stays after the pasted text.
      const at = oneLine(el.value.slice(0, el.selectionStart)).length
      el.value = line
      el.setSelectionRange(at, at)
    }
    setDraft({ ...draft.current, text: line })
    flow.edit()
  }

  return (
    <form className="grid min-w-0 gap-3" noValidate aria-busy={busy} aria-labelledby={headingId} onSubmit={submit}>
      <Select
        value={repo?.id ?? null}
        disabled={busy}
        onValueChange={(id) => {
          if (id === null || id === repo?.id) return
          onPick(id)
        }}
      >
        <SelectTrigger aria-label="Repo" className="max-w-full min-w-0">
          <SelectValue>{repo ? <RepoName name={repo.name} hint={hints.get(repo.path)} /> : 'Pick a repo'}</SelectValue>
        </SelectTrigger>
        {/* Up, never down over the text field. It scrolls when the room above is less than the list. */}
        <SelectContent side="top" align="start" alignItemWithTrigger={false} collisionAvoidance={{ side: 'none' }} className="w-auto max-w-[min(24rem,90vw)]">
          <SelectGroup>
            {repos.map((r) => (
              <SelectItem key={r.path} value={r.id} label={r.name}>
                <RepoName name={r.name} hint={hints.get(r.path)} />
              </SelectItem>
            ))}
          </SelectGroup>
        </SelectContent>
      </Select>
      {blocked !== undefined && <p className={mutedClass}>{blocked}</p>}
      <Textarea
        ref={field}
        className="max-h-60 min-h-19 resize-none"
        aria-labelledby={headingId}
        autoComplete="off"
        enterKeyHint="go"
        maxLength={TEXT_MAX}
        value={text}
        readOnly={busy}
        aria-invalid={idle?.fieldError ? 'true' : undefined}
        aria-describedby={idle?.fieldError || idle?.error ? errorId : undefined}
        onChange={(e) => type(e.target)}
        onKeyDown={onKeyDown}
      />
      {idle?.fieldError && <FieldError id={errorId}>{idle.fieldError}</FieldError>}
      <RadioGroup
        aria-label="Kind of work"
        aria-describedby={helpId}
        value={kind.id}
        disabled={busy}
        onValueChange={(id) => {
          setDraft({ ...draft.current, pick: id })
          flow.edit()
        }}
      >
        {kindsFor(repo).map((k) => (
          <RadioGroupButton key={k.id} value={k.id}>
            {k.label}
          </RadioGroupButton>
        ))}
      </RadioGroup>
      <p id={helpId} className="text-[0.8125rem] text-muted-foreground" aria-live="polite">
        {kind.line}
      </p>
      {idle?.error &&
        (idle.wrapper ? (
          <WrapperErrorBox id={errorId} title={errorText!} wrapper={idle.wrapper} onOpenSettings={flow.openSettings} />
        ) : (
          <AlertMessage id={errorId} message={errorText!} />
        ))}
      {/* The live region stays in the page for its first status; while empty it leaves the grid, so it adds no gap. */}
      <p className="text-[0.8125rem] text-muted-foreground empty:absolute" role="status">
        {idle?.note ?? ''}
      </p>
      <InlinePanelActions className="justify-end">
        <Button ref={startButton} type="submit" disabled={!canStart}>
          {state.kind === 'starting' || state.kind === 'waiting' ? 'Starting…' : 'Start'}
        </Button>
      </InlinePanelActions>
      {repo && (notice || setupOffer(repo) || version) && (
        <div className="mt-6 grid min-w-0 gap-3 border-t pt-4">
          {notice && (
            <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2">
              <p className={mutedClass}>{notice.text}</p>
              <Button variant="outline" disabled={busy} onClick={() => {
                asked.current = repo
                flow.useVersion(repo, workflow)
              }}>
                {posting === 'use' ? 'Updating…' : notice.use}
              </Button>
            </div>
          )}
          {setupOffer(repo) && (
            <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2">
              <p className={mutedClass}>
                Create <code className="font-mono text-[0.8125rem]">.openaflow/</code> in this repo?{warning && ` ${warning}`}
              </p>
              <Button variant="outline" disabled={busy} onClick={() => {
                asked.current = repo
                flow.setUp(repo)
              }}>
                {posting === 'setup' ? 'Setting up…' : 'Set up'}
              </Button>
            </div>
          )}
          {version && <p className="min-w-0 text-[0.8125rem] wrap-anywhere text-muted-foreground">{version}</p>}
        </div>
      )}
    </form>
  )
}

/** A repo's name, and what tells it from another repo of the same name. */
function RepoName({ name, hint }: { name: string; hint: string | undefined }) {
  return (
    <>
      <span className="truncate">{name}</span>
      {hint !== undefined && <span className="truncate text-muted-foreground">{hint}</span>}
    </>
  )
}
