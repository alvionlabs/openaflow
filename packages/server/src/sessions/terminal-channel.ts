// The server side of the terminal link with the desktop's main process, over the parent channel parent-link.ts
// gives a server that main started with OPENAFLOW_TERMINALS=1. The server asks `start`, `list`, `dispose`, and the input
// requests `keys`, `type`, `enter`, and `release` (sprint card-actions §6), and `end` for one session; main answers, and
// sends each session's `exit` and each host crash's `lost`. Before a quit, main asks `quit-ask`, and the server answers
// what each open session does. The server also sends `sweep` after its reconcile and `labels` after a Board
// rebuild. The messages are sprint terminal-tab's shared contract §2 and
// session-life's §3; main's side is packages/desktop/src/terminal/terminal-relay.ts. The rules are in
// .openaflow/workflows/claude-pod/state/feature-details/hosted-sessions.md.

import type { ParentChannel } from '../lifecycle/parent-link.ts'

export const TERMINAL_MESSAGE = 'openaflow:terminal'

/** `@openaflow/pty-host/protocol`'s shapes, copied: the server doesn't depend on that package. */
export type StartSpec = {
  id: string
  program: string
  args: string[]
  cwd: string
  env: Record<string, string>
  cols: number
  rows: number
  /** Where the host saves the session's screen text: `<config dir>/screens/<id>.txt`. */
  screenFile?: string
  /** Scrollback lines, 100 to 100,000 (sprint settings §6). Absent: the host's own value. */
  scrollback?: number
}
/** A session the reconcile set to `stopped · app closed`, with the stop command its start had (session-life §6). */
export type SweepSession = { id: string; stop?: string[] }
/** An open session's name for the quit dialog (`sessionLabel`). */
export type SessionLabel = { id: string; label: string }
/**
 * What an open session does, for the quit. `waits`: Claude rests, but the session's run needs the user. `done`: an end
 * loses nothing. `label`: `<repo> · <the run's name>`, or the session's own name when it is in no run.
 */
export type QuitState = { id: string; label: string; state: 'works' | 'command' | 'asks' | 'text' | 'waits' | 'done' | 'unknown' }
export type SessionInfo = { id: string; pid: number; live: boolean; startedAt: number }

/** One user key: when and what kind, never the text (sprint card-actions §5). */
export type Key = { at: number; kind: 'enter' | 'esc' | 'digit' | 'text' }

/** What main tells the server about a session, also with no request waiting. */
export type TerminalEvent =
  | { op: 'started'; id: string; pid: number }
  | { op: 'start-failed'; id: string; error: string }
  | { op: 'exit'; id: string; exitCode: number }
  | { op: 'lost'; ids: string[] }

export type TerminalChannel = {
  /**
   * Resolves on `started`; rejects with main's word on `start-failed`, or `terminals unavailable` after the answer limit.
   * `stop` goes beside the spec, never in it: main runs it when it ends the session.
   */
  start(spec: StartSpec, stop?: string[]): Promise<{ pid: number }>
  /** Resolves with the host's sessions; rejects with main's word on `list-failed`, or `no answer` after the answer limit. */
  list(): Promise<SessionInfo[]>
  /**
   * The four input requests reject with the host's word (`no session`, `bad text`, `typed`, `busy`, `not held`), with
   * `terminals unavailable`, or with `no answer` (a `NoAnswer`) after `INPUT_ANSWER_MS`.
   *
   * The user's keys in a session, by time and kind. `seq` grows with each one.
   */
  keys(id: string): Promise<{ keys: Key[]; seq: number }>
  /** Types one of the app's texts, with no Enter, and holds the user's input for 3 s at most. `seq`: from `keys`. */
  type(id: string, text: string, seq: number): Promise<void>
  /** Presses Enter, then lets the held input through. */
  enter(id: string): Promise<void>
  /** Lets the held input through, with no Enter. */
  release(id: string): Promise<void>
  /**
   * Ends a session: resolves once its program and its whole tree ended. Its record closes with the `exit`, as always.
   * `seq`, from `keys`: main ends nothing when a key came since. Without it, the end comes in any case: only after the
   * user said so. Rejects with `typed` or `no session`, or with a `NoAnswer`: then nobody knows whether it ended.
   */
  end(id: string, seq?: number): Promise<void>
  dispose(id: string): void
  /** The sessions the last app life left: main ends whatever still runs under their markers. */
  sweep(sessions: SweepSession[]): void
  /** Every open session's label; main keeps the newest list for the quit dialog. */
  labels(labels: SessionLabel[]): void
  /** Answers main's question before a quit. With no answer, or when `fn` throws, main asks the user about every session. */
  onQuitAsk(fn: () => Promise<QuitState[]>): void
  /** Every well-formed `started`, `start-failed`, `exit`, and `lost`, before any request settles. Returns the unsubscribe. */
  onEvent(fn: (e: TerminalEvent) => void): () => void
  /** Stops: pending requests stay unsettled, and nothing more goes out or comes in. */
  close(): void
}

/** How long a `start` or `list` waits for main's answer. */
export const ANSWER_MS = 30_000
/** How long an input request waits. Short: what the sender checked before it goes old. */
export const INPUT_ANSWER_MS = 5_000
export const UNAVAILABLE = 'terminals unavailable'

/** A request main never answered in time. A `start`'s reads `terminals unavailable`, as main's own refusal does. */
export class NoAnswer extends Error {
  override name = 'NoAnswer'
}
const LOG = 'openaflow: terminal channel ignored a bad message'
/** Main's words for an end that it didn't start. */
const END_REFUSED = new Set(['typed', 'no session'])

type Pending = { resolve(v: unknown): void; reject(err: Error): void; timer: NodeJS.Timeout }
type Answer =
  | { op: 'answer'; req: number; ok: true; value: unknown }
  | { op: 'answer'; req: number; ok: false; error: string }

const isRecord = (m: unknown): m is Record<string, unknown> => typeof m === 'object' && m !== null && !Array.isArray(m)
const isReq = (n: unknown): n is number => Number.isSafeInteger(n) && (n as number) > 0
const isInfo = (s: unknown): s is SessionInfo =>
  isRecord(s) && typeof s.id === 'string' && Number.isSafeInteger(s.pid) && typeof s.live === 'boolean' && typeof s.startedAt === 'number'

const KINDS: ReadonlySet<unknown> = new Set<Key['kind']>(['enter', 'esc', 'digit', 'text'])
const isKey = (k: unknown): k is Key => isRecord(k) && Number.isFinite(k.at) && KINDS.has(k.kind)

/** The event and the answer a message carries, or why it is bad. Never the message itself: it may hold more than ids. */
function readMessage(m: Record<string, unknown>): { event?: TerminalEvent; answer?: Answer; quitAsk?: number } | { bad: string } {
  const { op } = m
  if (op === 'quit-ask') return isReq(m.req) ? { quitAsk: m.req } : { bad: 'quit-ask with no request number' }
  if (op === 'started') {
    if (!isReq(m.req) || typeof m.id !== 'string' || !Number.isSafeInteger(m.pid)) return { bad: 'started with a bad shape' }
    return { event: { op, id: m.id, pid: m.pid as number }, answer: { op: 'answer', req: m.req, ok: true, value: { pid: m.pid } } }
  }
  if (op === 'start-failed') {
    if (!isReq(m.req) || typeof m.id !== 'string' || typeof m.error !== 'string') return { bad: 'start-failed with a bad shape' }
    return { event: { op, id: m.id, error: m.error }, answer: { op: 'answer', req: m.req, ok: false, error: m.error } }
  }
  if (op === 'list') {
    if (!isReq(m.req) || !Array.isArray(m.sessions) || !m.sessions.every(isInfo)) return { bad: 'list with a bad shape' }
    return { answer: { op: 'answer', req: m.req, ok: true, value: m.sessions } }
  }
  if (op === 'list-failed') {
    if (!isReq(m.req) || typeof m.error !== 'string') return { bad: 'list-failed with a bad shape' }
    return { answer: { op: 'answer', req: m.req, ok: false, error: m.error } }
  }
  if (op === 'keys') {
    if (!isReq(m.req) || !Array.isArray(m.keys) || !m.keys.every(isKey) || !Number.isSafeInteger(m.seq)) return { bad: 'keys with a bad shape' }
    return { answer: { op: 'answer', req: m.req, ok: true, value: { keys: m.keys, seq: m.seq } } }
  }
  if (op === 'input-done' || op === 'ended') {
    if (!isReq(m.req)) return { bad: `${op} with a bad shape` }
    return { answer: { op: 'answer', req: m.req, ok: true, value: undefined } }
  }
  if (op === 'input-failed' || op === 'end-failed') {
    if (!isReq(m.req) || typeof m.error !== 'string') return { bad: `${op} with a bad shape` }
    return { answer: { op: 'answer', req: m.req, ok: false, error: m.error } }
  }
  if (op === 'exit') {
    if (typeof m.id !== 'string' || !Number.isInteger(m.exitCode)) return { bad: 'exit with a bad shape' }
    return { event: { op, id: m.id, exitCode: m.exitCode as number } }
  }
  if (op === 'lost') {
    if (!Array.isArray(m.ids) || !m.ids.every((id) => typeof id === 'string')) return { bad: 'lost with a bad shape' }
    return { event: { op, ids: m.ids as string[] } }
  }
  return { bad: typeof op === 'string' ? `unknown op ${JSON.stringify(op.slice(0, 40))}` : 'no op' }
}

export function createTerminalChannel(o: { link: ParentChannel; log(line: string): void; answerMs?: number }): TerminalChannel {
  const answerMs = o.answerMs ?? ANSWER_MS
  const pending = new Map<number, Pending>()
  const listeners = new Set<(e: TerminalEvent) => void>()
  let nextReq = 1
  let open = true
  let quitAsk: (() => Promise<QuitState[]>) | undefined

  const answerQuit = async (req: number) => {
    if (!quitAsk) return
    try {
      const states = await quitAsk()
      if (open) o.link.send({ type: TERMINAL_MESSAGE, op: 'quit-states', req, states })
    } catch (err) {
      // Only the error's kind: a message could hold a run's name.
      o.log(`openaflow: could not tell the quit what the sessions do (${err instanceof Error ? err.name : typeof err})`)
    }
  }

  o.link.onMessage((m) => {
    if (!open || !isRecord(m) || m.type !== TERMINAL_MESSAGE) return
    const read = readMessage(m)
    if ('bad' in read) return o.log(`${LOG}: ${read.bad}`)
    // The event first: the store is current before the route that waits on the answer goes on.
    // oxlint-disable-next-line unicorn/no-useless-spread -- a snapshot: a listener may add or remove listeners while this runs.
    if (read.event) for (const fn of [...listeners]) fn(read.event)
    if (read.quitAsk !== undefined) return void answerQuit(read.quitAsk)
    const answer = read.answer
    const p = answer && pending.get(answer.req)
    if (!answer || !p) return
    pending.delete(answer.req)
    clearTimeout(p.timer)
    if (answer.ok) p.resolve(answer.value)
    else p.reject(new Error(answer.error))
  })

  /** Sends a request and waits for its one answer. */
  const ask = <T>(op: 'start' | 'list' | 'end' | 'keys' | 'type' | 'enter' | 'release', body: Record<string, unknown>, timeoutWord: string, limitMs = answerMs): Promise<T> => {
    if (!open) return Promise.reject(new Error(UNAVAILABLE))
    const req = nextReq++
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(req)
        reject(new NoAnswer(timeoutWord))
      }, limitMs)
      timer.unref()
      pending.set(req, { resolve: resolve as (v: unknown) => void, reject, timer })
      o.link.send({ type: TERMINAL_MESSAGE, op, req, ...body })
    })
  }

  const askInput = <T>(op: 'keys' | 'type' | 'enter' | 'release', body: Record<string, unknown>) => ask<T>(op, body, 'no answer', INPUT_ANSWER_MS)

  return {
    start: (spec, stop) => ask<{ pid: number }>('start', stop === undefined ? { spec } : { spec, stop }, UNAVAILABLE),
    list: () => ask<SessionInfo[]>('list', {}, 'no answer'),
    keys: (id) => askInput('keys', { id }),
    type: (id, text, seq) => askInput('type', { id, text, seq }),
    enter: (id) => askInput('enter', { id }),
    release: (id) => askInput('release', { id }),
    end: (id, seq) =>
      ask<void>('end', seq === undefined ? { id } : { id, seq }, 'no answer').catch((err: Error) => {
        throw END_REFUSED.has(err.message) ? err : new NoAnswer(err.message)
      }),
    onQuitAsk(fn) {
      quitAsk = fn
    },
    dispose(id) {
      if (open) o.link.send({ type: TERMINAL_MESSAGE, op: 'dispose', id })
    },
    sweep(sessions) {
      if (open) o.link.send({ type: TERMINAL_MESSAGE, op: 'sweep', sessions })
    },
    labels(labels) {
      if (open) o.link.send({ type: TERMINAL_MESSAGE, op: 'labels', labels })
    },
    onEvent(fn) {
      listeners.add(fn)
      return () => void listeners.delete(fn)
    },
    close() {
      open = false
      for (const p of pending.values()) clearTimeout(p.timer)
      pending.clear()
      listeners.clear()
    },
  }
}
