// The auto-continue switch in the run bar, and the button that moves a stopped run on: Continue, Go, Resume autopilot, or
// Resume. Each request is sent only on a press, and a reply for an older press is dropped. The switch only ever posts
// auto-continue; a step's button only ever posts its own step.

import { sendText, TROUBLE_TITLE, type Board, type ResumeSessionResult, type RunState, type RunStep, type RunSummary, type SendBlock, type SendResult, type SendWord } from '@openaflow/model'
import { postAction, UNREACHABLE, type ActionReply } from '../../../actions-client.ts'
import { START_ERRORS, type WrapperError } from '../sessions/new-session-flow.ts'
import { resumeRefusal } from '../sessions/resume-session-flow.ts'
import { refusalText, warnUnknown } from './remove-flow.ts'

/** The run a request is for: its repo and its run (a plan slug, or a one-off run's `task-<slug>` or `fix-<slug>`). */
export type RunTarget = { repoId: string; run: string }
export type Post = <T>(path: string, body: object) => Promise<ActionReply<T>>

const defaultPost: Post = (path, body) => postAction(path, body)

// The switch

/** The switch for a plan or fix run: on when the Board lists it in autoContinue. None for a repo row. */
export function switchView(run: RunSummary | undefined, board: Board | undefined): { on: boolean } | undefined {
  if (!run || run.plan === undefined) return undefined
  const on = (board?.autoContinue ?? []).some((t) => t.repoId === run.repoId && t.run === run.plan)
  return { on }
}

/**
 * `saving` shows the value asked for; `saved` the value the server confirmed, until the Board
 * agrees; `error` the Board's value (the one before the press) with the message.
 */
export type ToggleState =
  | { kind: 'idle'; seq: number }
  | { kind: 'saving'; seq: number; on: boolean }
  | { kind: 'saved'; seq: number; on: boolean }
  | { kind: 'error'; seq: number; on: boolean; message: string }

export type ToggleEvent =
  | { type: 'press'; boardOn: boolean }
  | { type: 'reply'; seq: number; reply: ActionReply<{ on: boolean }>; boardOn: boolean }
  | { type: 'board'; on: boolean }

export const TOGGLE_INITIAL: ToggleState = { kind: 'idle', seq: 0 }

export type ToggleView = { on: boolean; disabled: boolean; error?: string }

/**
 * What the switch shows, given the Board's value for its run. `text` turns a refusal's word into the words on screen
 * (`toggleText` in AutoContinueSwitch.tsx); it lives there because this file must not import the confirm dialog's
 * modules (the desktop app type-checks it through next-step.ts, with no JSX).
 */
export function toggleView(boardOn: boolean, s: ToggleState, text: (word: string) => string): ToggleView {
  switch (s.kind) {
    case 'idle':
      return { on: boardOn, disabled: false }
    case 'saving':
      return { on: s.on, disabled: true }
    case 'saved':
      return { on: s.on, disabled: false }
    case 'error':
      return { on: boardOn, disabled: false, error: text(s.message) }
  }
}

export function reduceToggle(s: ToggleState, e: ToggleEvent): ToggleState {
  switch (e.type) {
    case 'press':
      if (s.kind === 'saving') return s
      return { kind: 'saving', seq: s.seq + 1, on: !toggleView(e.boardOn, s, String).on }
    case 'reply': {
      if (s.kind !== 'saving' || e.seq !== s.seq) return s
      if (!e.reply.ok) return { kind: 'error', seq: s.seq, on: e.boardOn, message: e.reply.message }
      const on = typeof e.reply.data?.on === 'boolean' ? e.reply.data.on : s.on
      return on === e.boardOn ? { kind: 'idle', seq: s.seq } : { kind: 'saved', seq: s.seq, on }
    }
    case 'board':
      // The Board caught up with the saved value: it's the source again.
      return s.kind === 'saved' && e.on === s.on ? { kind: 'idle', seq: s.seq } : s
  }
}

export type ToggleFlow = {
  state(): ToggleState
  /** Flip the switch: posts the opposite of what it shows. Nothing while saving. */
  press(): void
  /** The Board's value for this run, on every Board. */
  board(on: boolean): void
}

/** `onRefused`: called once per refused reply, so the owner can send the exact cause to the console. */
export type ToggleHooks = { onRefused?: (reply: { status: number; message: string }) => void }

/** Runs the toggle reducer and posts auto-continue as it moves to saving. */
export function createToggleFlow(target: RunTarget, onChange: (s: ToggleState) => void, post: Post = defaultPost, { onRefused }: ToggleHooks = {}): ToggleFlow {
  let state = TOGGLE_INITIAL
  let boardOn = false
  const dispatch = (e: ToggleEvent) => {
    const prev = state
    state = reduceToggle(state, e)
    if (state === prev) return
    onChange(state)
    if (onRefused && state.kind === 'error' && e.type === 'reply' && !e.reply.ok) onRefused(e.reply)
    const s = state
    if (s.kind === 'saving' && prev.kind !== 'saving') {
      void post<{ on: boolean }>('auto-continue', { repoId: target.repoId, run: target.run, on: s.on }).then((reply) =>
        dispatch({ type: 'reply', seq: s.seq, reply, boardOn }),
      )
    }
  }
  return {
    state: () => state,
    press: () => dispatch({ type: 'press', boardOn }),
    board: (on) => {
      boardOn = on
      dispatch({ type: 'board', on })
    },
  }
}

// The step's button

/** The button's words for each word the app sends. */
export const SEND_LABEL: Record<SendWord, string> = { continue: 'Continue', go: 'Go', autopilot: 'Resume autopilot' }

/** How long the button stays off after a press that worked, when the Board never shows the run move on. */
export const SEND_HOLD_MS = 60_000

const MOVED_ON = 'The run has moved on. Check what it needs now'
/**
 * Why nothing was typed, and what to do. Short and warm, with no period at the end (DESIGN.md). `draft`: the app can't see
 * the text go when you delete it, so it says to go on in the terminal, which always works.
 */
export const BLOCK_WORDS: Readonly<Record<SendBlock, string>> = {
  unavailable: "The terminals didn't answer. Please try again",
  closed: 'This session has ended. Resume it first',
  asks: 'Claude asks you something. Answer it in the terminal first',
  busy: 'Claude may still be working. Try again in a minute',
  changed: MOVED_ON,
  draft: "There may be text in the terminal's input box. Send your reply there",
  typing: 'You just typed in the terminal. Try again in a moment',
}

/** The send route's refusals. Any other word shows the try-again text, and its exact cause goes to the console. */
export const SEND_ERRORS: ReadonlyMap<string, string> = new Map([
  ['bad request', START_ERRORS.get('bad request')!],
  ['no terminal host', START_ERRORS.get('no terminal host')!],
  ['not waiting on you', MOVED_ON],
  ['send in progress', 'A send is already on its way. Please wait'],
  [UNREACHABLE, START_ERRORS.get(UNREACHABLE)!],
])

export const NOT_LOGGED = 'Not saved to the action log.'

/** What the last press came to, under the buttons: `needs-you` when nothing failed but the word didn't go, `blocked` for an error. */
export type StepMessage = { tone: 'needs-you' | 'blocked'; text: string; wrapper?: WrapperError }

/** `held`: the press worked, and the Board doesn't show it yet. `step`: the one pressed. */
export type StepState = { kind: 'idle'; message?: StepMessage } | { kind: 'posting'; step: RunStep } | { kind: 'held'; step: RunStep; message?: StepMessage }
export const STEP_IDLE: StepState = { kind: 'idle' }

/** One step of one stop: a new stop, or the session coming back, gives another. */
export const stepId = (step: RunStep | undefined): string =>
  step === undefined ? '' : step.kind === 'send' ? ['send', step.send.word, step.send.key, step.send.marker].join('\n') : ['resume', step.marker, step.word].join('\n')

/** A word Claude received: the text as it was typed, for the card's list. */
export type Sent = { text: string; at: number; logged: boolean }

export type StepFlow = {
  state(): StepState
  /** Posts the step once. Nothing while one is out, or held. */
  press(step: RunStep): void
  /** Each Board's step and run state: a change ends the hold, and drops the last message. */
  board(step: RunStep | undefined, runState: RunState): void
  /** The user went to another run: drops the answer and the wait. */
  dispose(): void
}
export type StepDeps = { post?: Post; onSent?: (sent: Sent) => void; now?: () => number }

function sendMessage(reply: ActionReply<SendResult>): StepMessage | undefined {
  if (!reply.ok) {
    warnUnknown('send', SEND_ERRORS, reply)
    return { tone: 'blocked', text: refusalText(SEND_ERRORS, reply.message) }
  }
  const { outcome, reason } = reply.data
  if (outcome === 'sent') return undefined
  if (outcome !== 'blocked') return { tone: 'needs-you', text: TROUBLE_TITLE[outcome] }
  return { tone: 'needs-you', text: (reason && BLOCK_WORDS[reason]) ?? 'Nothing was sent. Please try again' }
}

/** Runs one run's step button: at most one request at a time, and one per stop until the Board moves on. */
export function createStepFlow(target: RunTarget, onChange: (s: StepState) => void, { post = defaultPost, onSent, now = Date.now }: StepDeps = {}): StepFlow {
  let state = STEP_IDLE
  let seen: string | undefined
  let seq = 0
  let timer: ReturnType<typeof setTimeout> | undefined

  const set = (s: StepState) => {
    if (timer !== undefined) clearTimeout(timer)
    timer = undefined
    state = s
    onChange(s)
  }
  /** `hold`: the press did something, so the button waits for the Board, unless that Board already came. */
  const answered = (step: RunStep, from: string | undefined, hold: boolean, message: StepMessage | undefined) => {
    const said = message ? { message } : {}
    if (!hold || from !== seen) return set({ kind: 'idle', ...said })
    set({ kind: 'held', step, ...said })
    timer = setTimeout(() => set({ kind: 'idle', ...said }), SEND_HOLD_MS)
  }
  const { repoId, run } = target
  const send = async (step: Extract<RunStep, { kind: 'send' }>, mine: number, from: string | undefined) => {
    const { word, key } = step.send
    const reply = await post<SendResult>('send', { repoId, run, word, key })
    if (mine !== seq) return
    if (reply.ok && reply.data.outcome === 'sent') onSent?.({ text: sendText(word, run) ?? word, at: now(), logged: reply.data.logged })
    answered(step, from, reply.ok && reply.data.outcome !== 'blocked', sendMessage(reply))
  }
  const resume = async (step: Extract<RunStep, { kind: 'resume' }>, mine: number, from: string | undefined) => {
    const reply = await post<ResumeSessionResult>('resume-session', { repoId, marker: step.marker })
    if (mine === seq) answered(step, from, reply.ok, reply.ok ? undefined : { tone: 'blocked', ...resumeRefusal(reply) })
  }

  return {
    state: () => state,
    press(step) {
      if (state.kind !== 'idle') return
      const mine = ++seq
      set({ kind: 'posting', step })
      void (step.kind === 'send' ? send(step, mine, seen) : resume(step, mine, seen))
    },
    board(step, runState) {
      const next = `${runState}\n${stepId(step)}`
      if (next === seen) return
      seen = next
      if (state.kind === 'held' || (state.kind === 'idle' && state.message)) set(STEP_IDLE)
    },
    dispose() {
      seq++
      if (timer !== undefined) clearTimeout(timer)
      timer = undefined
      state = STEP_IDLE
    },
  }
}

export type StepView = { label: string; disabled: boolean; message?: StepMessage }

/** What the button of `step` shows. A resume reads Resuming… until the session is back; a sent word is off, and the list names it. */
export function stepView(s: StepState, step: RunStep): StepView {
  const label = step.kind === 'send' ? SEND_LABEL[step.send.word] : 'Resume'
  const message = s.kind !== 'posting' && s.message ? { message: s.message } : {}
  if (s.kind === 'idle' || (s.kind === 'held' && stepId(s.step) !== stepId(step))) return { label, disabled: false, ...message }
  const isIt = s.step.kind === step.kind
  if (step.kind === 'resume') return { label: isIt ? 'Resuming…' : label, disabled: true, ...message }
  return { label: isIt && s.kind === 'posting' ? 'Sending…' : label, disabled: true, ...message }
}
