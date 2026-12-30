// The New session page (`#new/<repoId>`): what to do, in which repo, and with which skill, if any. The rules are in
// new-session-flow.ts; this file only wires them. App keeps the draft, so a look at another page loses no text.
import { useEffect, useId, useRef, useState, useSyncExternalStore, type FormEvent, type KeyboardEvent } from 'react'
import type { BoardRepo, SkillId } from '@openaflow/model'
import { AlertMessage } from '../../../components/AlertMessage.tsx'
import { FieldError } from '../../../components/FieldError.tsx'
import { InlinePanelActions } from '../../../components/InlinePanelActions.tsx'
import { Button } from '../../../components/ui/Button.tsx'
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from '../../../components/ui/Select.tsx'
import { Textarea } from '../../../components/ui/Textarea.tsx'
import { ToggleGroup, ToggleGroupButton } from '../../../components/ui/ToggleGroup.tsx'
import { terminalBridge } from '../../../desktop-bridge.ts'
import { DESKTOP_START } from '../flow/next-step.ts'
import { repoHints } from '../repo-hints.ts'
import { EMPTY_DRAFT, type DraftStore } from './draft.ts'
import {
  REPO_GONE,
  cannotStart,
  createNewSessionFlow,
  isBusy,
  oneLine,
  pickedSkill,
  setupOffer,
  setupWarning,
  skillsFor,
  tooLong,
  versionLine,
  workflowNotice,
  type BundledWorkflow,
  type NewSessionFlow,
  type NewSessionState,
} from './new-session-flow.ts'
import { WrapperErrorBox } from './WrapperErrorBox.tsx'

/** The flow, fed each Board's repos, and dropped when the page leaves. A start uses up its text, unless the user typed another one since. */
export function useNewSession(repos: readonly BoardRepo[], draft: DraftStore): [NewSessionState, NewSessionFlow] {
  const [state, setState] = useState<NewSessionState>({ kind: 'idle' })
  const [flow] = useState(() => createNewSessionFlow(setState, { started: ({ text }) => draft.get().text === text && draft.set(EMPTY_DRAFT) }))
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
  draft: DraftStore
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
  const skillsId = useId()
  const helpId = useId()
  const problemId = useId()
  const [state, flow] = useNewSession(repos, draft)
  const { text, pick } = useSyncExternalStore(draft.subscribe, draft.get)
  const field = useRef<HTMLTextAreaElement>(null)
  const startButton = useRef<HTMLButtonElement>(null)

  const repo = repos.find((r) => r.id === repoId)
  const hints = repoHints(repos)
  const skill = pickedSkill(repo, pick)
  const busy = isBusy(state)
  const idle = state.kind === 'idle' ? state : undefined
  const posting = state.kind === 'posting' ? state.action : undefined
  const blocked = repo ? cannotStart(repo) : REPO_GONE
  const problem = tooLong(text)
  const canStart = !busy && blocked === undefined && problem === undefined && idle?.fieldError === undefined
  const notice = workflowNotice(repo, workflow)
  const warning = setupWarning(repo)
  const version = versionLine(repo, workflow)

  // The text comes first: on open, and on each press of New session or + in the sidebar.
  useEffect(() => field.current?.focus(), [focusAsk])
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
    flow.start({ repoId: repo.id, skill: skill?.id ?? 'plain', text })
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
    draft.set({ ...draft.get(), text: line })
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
        value={text}
        readOnly={busy}
        aria-invalid={idle?.fieldError || problem ? 'true' : undefined}
        aria-describedby={[...(idle?.fieldError || idle?.error ? [errorId] : []), ...(problem ? [problemId] : [])].join(' ') || undefined}
        onChange={(e) => type(e.target)}
        onKeyDown={onKeyDown}
      />
      {idle?.fieldError && <FieldError id={errorId}>{idle.fieldError}</FieldError>}
      {/* The skill's line shares the label's row, so nothing moves when it comes or goes. The longest one fits at 320 px. */}
      <p className="text-[0.8125rem] text-muted-foreground">
        <span id={skillsId}>Use a skill</span>
        {skill && <span aria-hidden="true"> · </span>}
        <span id={helpId} aria-live="polite">
          {skill?.line}
        </span>
      </p>
      <ToggleGroup
        aria-labelledby={skillsId}
        aria-describedby={helpId}
        value={skill ? [skill.id] : []}
        disabled={busy}
        onValueChange={([id]) => {
          draft.set(id === undefined ? { text } : { text, pick: id as SkillId })
          flow.edit()
        }}
      >
        {skillsFor(repo).map((s) => (
          <ToggleGroupButton key={s.id} value={s.id}>
            {s.label}
          </ToggleGroupButton>
        ))}
      </ToggleGroup>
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
        {/* Beside Start, or over it in a narrow column, where its line is always kept: nothing moves when it comes or goes.
            The field points at it. It is no alert: its count changes with each key. */}
        <div className="min-h-5">
          {problem && (
            <FieldError id={problemId} role={undefined}>
              {problem}
            </FieldError>
          )}
        </div>
        <span className="sr-only" role="status">
          {problem ? 'The text is too long' : ''}
        </span>
        <Button ref={startButton} type="submit" disabled={!canStart} aria-describedby={problem ? problemId : undefined}>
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
