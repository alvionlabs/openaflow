// The main side of the terminal link with the server: the server's `start`, `list`, and `dispose` go to the pty
// host starter, and so do its input requests (`keys`, `type`, `enter`, `release`); the answers, each session's `exit`,
// and each host crash's `lost` go back. Its `end` goes to the roster, and before a quit main asks it `quit-ask`. Its `stop`, `sweep`, and `labels`, and what the starter reports, feed the
// session roster. No `electron` import: shell-main.ts wires it. The rules are in .openaflow/workflows/claude-pod/state/sprints/archive/terminal-tab.md (§2),
// .openaflow/workflows/claude-pod/state/sprints/archive/session-life.md (§3), .openaflow/workflows/claude-pod/state/sprints/archive/card-actions.md (§6), and .openaflow/workflows/claude-pod/state/feature-details/desktop.md
// (Server terminal link).

import { isAbsolute } from 'node:path'
import { SESSION_ID, type Key, type SessionInfo, type StartSpec } from '@openaflow/pty-host/protocol'
import type { InputAsk, PtyHostStarter } from './pty-host-starter.ts'
import type { ServerHost } from '../server/server-host.ts'
import type { SessionRoster } from './session-roster.ts'

export const TERMINAL_MESSAGE = 'openaflow:terminal'

export type TerminalRelay = {
  /** Ends the relay. */
  stop(): void
  /** From now on, no `exit` or `lost` goes to the server. Answers to its requests still go. */
  silence(): void
  /**
   * Asks the server what each open session does, before a quit. `undefined`: no answer in `QUIT_ASK_MS`, no server, or a
   * bad answer. A session that the list misses is one that the server doesn't know.
   */
  quitStates(): Promise<QuitState[] | undefined>
}

/** The server's `QuitState` (terminal-channel.ts), its label cleaned. `waits`: Claude rests, but its run needs the user. */
export type QuitState = { id: string; label: string; state: 'works' | 'command' | 'asks' | 'text' | 'waits' | 'done' | 'unknown' }

/** From the server. `req` is a positive integer, unique per server process. */
export type ServerToMain =
  | { type: typeof TERMINAL_MESSAGE; op: 'start'; req: number; spec: StartSpec; stop?: string[] }
  | { type: typeof TERMINAL_MESSAGE; op: 'sweep'; sessions: { id: string; stop?: string[] }[] }
  | { type: typeof TERMINAL_MESSAGE; op: 'labels'; labels: { id: string; label: string }[] }
  | { type: typeof TERMINAL_MESSAGE; op: 'list'; req: number }
  | { type: typeof TERMINAL_MESSAGE; op: 'dispose'; id: string }
  | { type: typeof TERMINAL_MESSAGE; op: 'keys' | 'enter' | 'release'; req: number; id: string }
  | { type: typeof TERMINAL_MESSAGE; op: 'type'; req: number; id: string; text: string; seq: number }
  /** `seq`: end it only when no key came since. None: end it in any case. */
  | { type: typeof TERMINAL_MESSAGE; op: 'end'; req: number; id: string; seq?: number }
  /** The answer to `quit-ask`. */
  | { type: typeof TERMINAL_MESSAGE; op: 'quit-states'; req: number; states: QuitState[] }

/** To the server. Each message with a `req` gets one answer; `exit` goes once per session; `lost` at each host crash. */
export type MainToServer =
  | { type: typeof TERMINAL_MESSAGE; op: 'started'; req: number; id: string; pid: number }
  | { type: typeof TERMINAL_MESSAGE; op: 'start-failed'; req: number; id: string; error: string }
  | { type: typeof TERMINAL_MESSAGE; op: 'list'; req: number; sessions: SessionInfo[] }
  | { type: typeof TERMINAL_MESSAGE; op: 'list-failed'; req: number; error: string }
  | { type: typeof TERMINAL_MESSAGE; op: 'keys'; req: number; id: string; keys: Key[]; seq: number }
  | { type: typeof TERMINAL_MESSAGE; op: 'input-done'; req: number; id: string }
  | { type: typeof TERMINAL_MESSAGE; op: 'input-failed'; req: number; id: string; error: string }
  | { type: typeof TERMINAL_MESSAGE; op: 'ended'; req: number; id: string }
  | { type: typeof TERMINAL_MESSAGE; op: 'end-failed'; req: number; id: string; error: string }
  | { type: typeof TERMINAL_MESSAGE; op: 'quit-ask'; req: number }
  | { type: typeof TERMINAL_MESSAGE; op: 'exit'; id: string; exitCode: number }
  | { type: typeof TERMINAL_MESSAGE; op: 'lost'; ids: string[] }

/** A message without its `type`, for each kind. */
type Body<M> = M extends unknown ? Omit<M, 'type'> : never
type Op = Body<ServerToMain>
type Answer = Body<MainToServer>

const LOG = 'openaflow desktop: terminal link ignored a bad message'
const STOP_LOG = 'openaflow desktop: terminal link dropped a bad stop, so the session starts with none'
export const STOP_MAX_ARGS = 32
export const STOP_MAX_CHARS = 1_024
/** The most a quit waits for the server. */
export const QUIT_ASK_MS = 2_000
/** The most an end waits for the host's keys. After that, what the server checked is too old. */
export const END_KEYS_MS = 5_000
export const LABELS_MAX = 100
export const LABEL_MAX_CHARS = 120
// C0, DEL, and C1: a label is plain text in a native dialog.
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/g
const isRecord = (m: unknown): m is Record<string, unknown> => typeof m === 'object' && m !== null && !Array.isArray(m)
const isReq = (n: unknown): n is number => Number.isSafeInteger(n) && (n as number) > 0
const errorText = (err: unknown) => (err instanceof Error ? err.message : String(err))

/** A stop argv as §3 allows it, or why not. The reason never holds the argv: it names the session's unit. */
function stopProblem(stop: unknown): string | undefined {
  if (!Array.isArray(stop)) return 'not a list'
  if (stop.length === 0 || stop.length > STOP_MAX_ARGS) return `${stop.length} strings`
  if (!stop.every((a) => typeof a === 'string' && a.length <= STOP_MAX_CHARS)) return 'not strings of at most 1,024 characters'
  if (!isAbsolute(stop[0] as string)) return 'program not absolute'
  return undefined
}

/** The sweep list, or why it is bad. Every id must be a session id: a sweep ends the processes that carry it. */
function readSweep(sessions: unknown): { id: string; stop?: string[] }[] | string {
  if (!Array.isArray(sessions)) return 'sweep with no session list'
  const out: { id: string; stop?: string[] }[] = []
  for (const s of sessions) {
    if (!isRecord(s) || typeof s.id !== 'string' || !SESSION_ID.test(s.id)) return 'sweep with a bad session id'
    if (s.stop !== undefined && stopProblem(s.stop) !== undefined) return 'sweep with a bad stop'
    out.push({ id: s.id, ...(s.stop !== undefined ? { stop: s.stop as string[] } : {}) })
  }
  return out
}

const cleanLabel = (label: string) => label.replace(CONTROL, '').slice(0, LABEL_MAX_CHARS)

const QUIT_STATES: ReadonlySet<unknown> = new Set<QuitState['state']>(['works', 'command', 'asks', 'text', 'waits', 'done', 'unknown'])
const isQuitState = (s: unknown): s is QuitState => isRecord(s) && typeof s.id === 'string' && typeof s.label === 'string' && QUIT_STATES.has(s.state)

/** The newest labels, cleaned: at most 100, control characters dropped, each cut to 120 characters. */
function readLabels(labels: unknown): { id: string; label: string }[] | string {
  if (!Array.isArray(labels)) return 'labels with no list'
  if (!labels.every((l) => isRecord(l) && typeof l.id === 'string' && typeof l.label === 'string')) return 'labels with a bad entry'
  return (labels as { id: string; label: string }[])
    .slice(0, LABELS_MAX)
    .map(({ id, label }) => ({ id, label: cleanLabel(label) }))
}

/**
 * The op a terminal message asks for, or why it is bad. Only the shape needed to answer is checked here: the host
 * checks the rest of a spec and answers `start-failed` with its word.
 */
function readOp(m: Record<string, unknown>): Op | { bad: string; quitReq?: number } {
  const { op } = m
  if (op === 'start') {
    if (!isReq(m.req)) return { bad: 'start with no request number' }
    if (!isRecord(m.spec) || typeof m.spec.id !== 'string') return { bad: 'start with no session id' }
    return { op, req: m.req, spec: m.spec as StartSpec, ...(m.stop !== undefined ? { stop: m.stop as string[] } : {}) }
  }
  if (op === 'sweep') {
    const sessions = readSweep(m.sessions)
    return typeof sessions === 'string' ? { bad: sessions } : { op, sessions }
  }
  if (op === 'labels') {
    const labels = readLabels(m.labels)
    return typeof labels === 'string' ? { bad: labels } : { op, labels }
  }
  if (op === 'list') return isReq(m.req) ? { op, req: m.req } : { bad: 'list with no request number' }
  if (op === 'dispose') return typeof m.id === 'string' ? { op, id: m.id } : { bad: 'dispose with no session id' }
  if (op === 'keys' || op === 'type' || op === 'enter' || op === 'release') {
    if (!isReq(m.req)) return { bad: `${op} with no request number` }
    if (typeof m.id !== 'string') return { bad: `${op} with no session id` }
    if (op !== 'type') return { op, req: m.req, id: m.id }
    if (typeof m.text !== 'string' || !Number.isSafeInteger(m.seq)) return { bad: 'type with a bad text or sequence' }
    return { op, req: m.req, id: m.id, text: m.text, seq: m.seq as number }
  }
  if (op === 'end') {
    if (!isReq(m.req)) return { bad: 'end with no request number' }
    if (typeof m.id !== 'string') return { bad: 'end with no session id' }
    if (m.seq !== undefined && !Number.isSafeInteger(m.seq)) return { bad: 'end with a bad sequence' }
    return { op, req: m.req, id: m.id, ...(m.seq === undefined ? {} : { seq: m.seq as number }) }
  }
  if (op === 'quit-states') {
    if (!isReq(m.req)) return { bad: 'quit-states with no request number' }
    if (!Array.isArray(m.states) || !m.states.every(isQuitState)) return { bad: 'quit-states with a bad shape', quitReq: m.req }
    return { op, req: m.req, states: m.states.map(({ id, label, state }) => ({ id, label: cleanLabel(label), state })) }
  }
  // Only the op's name, cut short: the message itself may carry the user's text.
  return { bad: typeof op === 'string' ? `unknown op ${JSON.stringify(op.slice(0, 40))}` : 'no op' }
}

/** Relays until the returned function is called. */
export function startTerminalRelay(o: {
  server: Pick<ServerHost, 'send' | 'onMessage'>
  starter: Pick<PtyHostStarter, 'startSession' | 'list' | 'dispose' | 'input' | 'onEvent' | 'state' | 'held'>
  roster: Pick<SessionRoster, 'starting' | 'started' | 'ended' | 'end' | 'setLabels' | 'lost' | 'sweep'>
  log(line: string): void
}): TerminalRelay {
  let on = true
  /** From a quit's confirm on: no `exit` or `lost` reaches the server, so its next start reads `app closed`. */
  let silent = false
  /** Ids with a start in flight here, and an exit that came before the start's answer went out. */
  const starting = new Map<string, { exitCode: number } | undefined>()

  /** The questions of `quitStates` with no answer yet, by request number. */
  const quitAsks = new Map<number, (states: QuitState[] | undefined) => void>()
  let quitReq = 0

  // Once the starter is stopped (the quit), the server is stopping too, and a refusal would read as a host failure.
  const open = () => on && o.starter.state() !== 'stopped'
  const answer = (to: (m: unknown) => void, m: Answer) => {
    if (open()) to({ type: TERMINAL_MESSAGE, ...m })
  }
  const send = (m: Answer) => answer(o.server.send, m)

  const start = (req: number, spec: StartSpec, stop: unknown, reply: (m: unknown) => void) => {
    const { id } = spec
    const problem = stop === undefined ? undefined : stopProblem(stop)
    if (problem !== undefined) o.log(`${STOP_LOG}: ${problem}`)
    // A start for an id main already holds is the host's `id in use`: the roster keeps the session it has.
    const fresh = !starting.has(id) && !o.starter.held().includes(id)
    if (fresh) o.roster.starting(id, problem === undefined ? (stop as string[] | undefined) : undefined)
    starting.set(id, undefined)
    const done = (m: Answer, sendHeldExit: boolean) => {
      const held = starting.get(id)
      starting.delete(id)
      answer(reply, m)
      if (sendHeldExit && held && !silent) send({ op: 'exit', id, exitCode: held.exitCode })
    }
    o.starter.startSession(spec).then(
      ({ pid }) => {
        o.roster.started(id, pid)
        // An exit that came before this answer: the roster hears it after the start, as the server does.
        if (starting.get(id)) o.roster.ended(id)
        done({ op: 'started', req, id, pid }, true)
      },
      (err: unknown) => {
        if (fresh) o.roster.ended(id)
        done({ op: 'start-failed', req, id, error: errorText(err) }, false)
      },
    )
  }

  const input = (req: number, ask: InputAsk, reply: (m: unknown) => void) => {
    const { id } = ask
    o.starter.input(ask).then(
      (keys) => answer(reply, keys === undefined ? { op: 'input-done', req, id } : { op: 'keys', req, id, ...keys }),
      (err: unknown) => answer(reply, { op: 'input-failed', req, id, error: errorText(err) }),
    )
  }

  /** Rejects with `typed` when a key came since `seq`, and when the host doesn't say in time. */
  const noKeySince = async (id: string, seq: number) => {
    let timer: ReturnType<typeof setTimeout> | undefined
    const late = new Promise<never>((_, reject) => (timer = setTimeout(() => reject(new Error('no answer')), END_KEYS_MS)))
    try {
      const keys = await Promise.race([o.starter.input({ type: 'keys', id }), late])
      if (keys?.seq !== seq) throw new Error('typed')
    } finally {
      clearTimeout(timer)
    }
  }

  const end = (req: number, id: string, seq: number | undefined, reply: (m: unknown) => void) => {
    o.roster.end(id, seq === undefined ? undefined : () => noKeySince(id, seq)).then(
      () => answer(reply, { op: 'ended', req, id }),
      (err: unknown) => answer(reply, { op: 'end-failed', req, id, error: errorText(err) }),
    )
  }

  /** The server's sweep, less every id main holds: live, waiting for its pid, or with a start in flight here. */
  const sweep = (sessions: { id: string; stop?: string[] }[]) => {
    const held = new Set([...o.starter.held(), ...starting.keys()])
    const rest = sessions.filter((s) => !held.has(s.id))
    if (rest.length > 0) void o.roster.sweep(rest)
  }

  const offServer = o.server.onMessage((m, reply) => {
    if (!on || !isRecord(m) || m.type !== TERMINAL_MESSAGE) return
    const op = readOp(m)
    if ('bad' in op) {
      o.log(`${LOG}: ${op.bad}`)
      if (op.quitReq !== undefined) quitAsks.get(op.quitReq)?.(undefined)
      return
    }
    if (!open()) return
    if (op.op === 'start') start(op.req, op.spec, op.stop, reply)
    else if (op.op === 'end') end(op.req, op.id, op.seq, reply)
    else if (op.op === 'quit-states') quitAsks.get(op.req)?.(op.states)
    else if (op.op === 'sweep') sweep(op.sessions)
    else if (op.op === 'labels') o.roster.setLabels(op.labels)
    else if (op.op === 'list') {
      o.starter.list().then(
        (sessions) => answer(reply, { op: 'list', req: op.req, sessions }),
        (err: unknown) => answer(reply, { op: 'list-failed', req: op.req, error: errorText(err) }),
      )
    } else if (op.op === 'type') input(op.req, { type: op.op, id: op.id, text: op.text, seq: op.seq }, reply)
    else if (op.op === 'keys' || op.op === 'enter' || op.op === 'release') input(op.req, { type: op.op, id: op.id }, reply)
    else {
      // The host ends a disposed session with no `exit`. From here the roster only sweeps its marker: its pid may
      // be another program's by the quit.
      o.starter.dispose(op.id)
      o.roster.ended(op.id)
    }
  })

  const offStarter = o.starter.onEvent((e) => {
    if (e.type === 'crashed') {
      void o.roster.lost(e.lost)
      if (!silent) send({ op: 'lost', ids: e.lost })
    } else if (e.type === 'exit') {
      // `started` goes out after its promise settles, so an exit in the same tick waits for it.
      if (starting.has(e.id)) starting.set(e.id, { exitCode: e.exitCode })
      else {
        o.roster.ended(e.id)
        if (!silent) send({ op: 'exit', id: e.id, exitCode: e.exitCode })
      }
    }
  })

  return {
    stop() {
      on = false
      offServer()
      offStarter()
      for (const settle of quitAsks.values()) settle(undefined)
    },
    silence() {
      silent = true
    },
    quitStates() {
      if (!open()) return Promise.resolve(undefined)
      const req = ++quitReq
      return new Promise((resolve) => {
        const settle = (states: QuitState[] | undefined) => {
          clearTimeout(timer)
          quitAsks.delete(req)
          resolve(states)
        }
        const timer = setTimeout(() => settle(undefined), QUIT_ASK_MS)
        quitAsks.set(req, settle)
        send({ op: 'quit-ask', req })
      })
    },
  }
}
