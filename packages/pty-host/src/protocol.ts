// The pty host's messages with the main process and with each window's port. The rules are in
// .openaflow/workflows/claude-pod/state/sprints/archive/host-core.md (§4). No `electron` import: the host runs under Node in tests.

export const PROTOCOL_VERSION = 1

export type StartSpec = {
  id: string
  program: string
  args: string[]
  cwd: string
  env: Record<string, string>
  cols: number
  rows: number
  /** Absolute. The host saves the session's snapshot text there (session-life §2). */
  screenFile?: string
  /** Lines kept above the screen: a whole number from 100 to 100,000. Absent: the host's own value. */
  scrollback?: number
}

export type SessionInfo = { id: string; pid: number; live: boolean; startedAt: number }

/** One user key, as the host remembers it: when and what kind, never the text (card-actions §5). */
export type KeyKind = 'enter' | 'esc' | 'digit' | 'text'
export type Key = { at: number; kind: KeyKind }

/** The only texts the app types into a session. The host checks them itself: it doesn't trust the server. */
export const SEND_TEXT = /^(?:continue|go|\/pod:autopilot [A-Za-z0-9_][\w-]{0,99})$/

/** Why the host did not do what an input request asked. */
export type InputError = 'no session' | 'bad text' | 'typed' | 'busy' | 'not held'

/** From the main process, on `process.parentPort`. `connect` carries a window's MessagePort in `ports[0]`. */
export type MainToHost =
  | { type: 'start'; spec: StartSpec }
  | { type: 'kill'; id: string }
  | { type: 'dispose'; id: string }
  | { type: 'list' }
  | { type: 'snapshot'; id: string }
  | { type: 'connect' }
  /** Save every session's screen file now. The host answers `flushed` once, within `FLUSH_WAIT_MS`. */
  | { type: 'flush' }
  | { type: 'shutdown' }
  | InputRequest

/** Each gets one answer with its `req`: `keys`, `input-done`, or `input-failed` (card-actions §6). */
export type InputRequest =
  | { type: 'keys'; req: number; id: string }
  /** Writes the text and holds the user's input. `seq`: from the `keys` answer the sender decided on. */
  | { type: 'type'; req: number; id: string; text: string; seq: number }
  /** Writes one Enter, then, after `ENTER_GAP_MS`, the held input. */
  | { type: 'enter'; req: number; id: string }
  /** No Enter: writes the held input. */
  | { type: 'release'; req: number; id: string }

export type HostToMain =
  | { type: 'ready'; version: typeof PROTOCOL_VERSION }
  | { type: 'load-failed'; error: string }
  | { type: 'beat' }
  | { type: 'started'; id: string; pid: number }
  | { type: 'start-failed'; id: string; error: string }
  | { type: 'exit'; id: string; exitCode: number; signal?: number }
  | { type: 'list'; sessions: SessionInfo[] }
  | { type: 'snapshot'; id: string; text: string | null }
  | { type: 'flushed' }
  | { type: 'keys'; req: number; id: string; keys: Key[]; seq: number }
  | { type: 'input-done'; req: number; id: string }
  | { type: 'input-failed'; req: number; id: string; error: string }

/** From a window, on the MessagePort that `connect` gave the host. */
export type WindowToHost =
  | { type: 'attach'; id: string }
  | { type: 'detach'; id: string }
  | { type: 'input'; id: string; data: string }
  | { type: 'resize'; id: string; cols: number; rows: number }
  /** `chars`: how many characters of `data` the window has written since its last ack. `replay` does not count. */
  | { type: 'ack'; id: string; chars: number }
  /** Sent every `PAGE_BEAT_MS` while the port is open, with or without a session: it tells a slow page from a dead one. */
  | { type: 'beat' }

/**
 * On Windows, a `replay` has the size of the host's terminal, and a `size` comes when that changes, in its place in the
 * output. The window's terminal takes these sizes, and asks for its own with `resize`. `row`: where the cursor goes first.
 */
export type HostToWindow =
  | { type: 'replay'; id: string; data: string; cols?: number; rows?: number; windowsPty?: { backend: 'conpty'; buildNumber: number } }
  | { type: 'size'; id: string; cols: number; rows: number; row: number }
  | { type: 'data'; id: string; data: string }
  | { type: 'exit'; id: string; exitCode: number }
  | { type: 'error'; id?: string; error: string }

/** Main's message types. A window port that sends one gets `not allowed`. */
export const MAIN_ONLY: ReadonlySet<string> = new Set(['start', 'kill', 'dispose', 'list', 'snapshot', 'connect', 'flush', 'shutdown', 'keys', 'type', 'enter', 'release'])

/** How often the host tells main it is alive. Not the page's beat: that is `PAGE_BEAT_MS`. */
export const BEAT_MS = 5_000
/**
 * A port over `pauseAbove` unacked characters pauses the pty; it resumes once every port is under `resumeBelow`.
 * A dead port (see `DEAD_PORT_MS`) counts toward neither rule.
 */
export const FLOW = { pauseAbove: 100_000, resumeBelow: 5_000 }
/**
 * How often a page sends `beat` on its port, while the port is open and the window shows. Model's intervals.ts holds
 * the one value, which the page reads too; the root test/one-page-beat.test.ts fails on a second one in any package.
 */
export { PAGE_BEAT_MS } from '@openaflow/model'
/**
 * The longest gap between a live page's beats when its window is hidden to the tray. Chromium then runs the page's
 * timers once a minute, from about 1 minute hidden on. Measured in the desktop app on Windows, Electron 45: 59,990 to
 * 60,012 ms between beats from 79 s to 10 minutes hidden.
 */
export const HIDDEN_BEAT_GAP_MS = 60_000
/**
 * A port that has sent nothing, beats included, for this long is dead: at any unacked count it no longer pauses the
 * pty or holds a resume. Its next message counts it again, from 0. Two hidden-window gaps and 30 s more, so a live
 * hidden page that misses one wake-up still counts.
 */
export const DEAD_PORT_MS = 150_000
/** How often a session's screen file is saved, when its text changed. */
export const SCREEN_SAVE_MS = 10_000
/** `flush` answers `flushed` within this, even when a write hangs. */
export const FLUSH_WAIT_MS = 2_000

/** The longest a `type` holds the user's input. Then it ends as `release` does, so a dead server never locks a terminal. */
export const HOLD_MS = 3_000
/**
 * How long the held input waits after the app's Enter. Written at once, the two reach the program in one read (seen on
 * Windows), and a program can take that as a paste, not as an Enter.
 */
export const ENTER_GAP_MS = 100

/** A session ID: a run marker. */
export const SESSION_ID = /^[a-z0-9-]{1,64}$/
export const COLS = { min: 2, max: 500 }
export const ROWS = { min: 1, max: 200 }
export const SCROLLBACK = { min: 100, max: 100_000 }

const inRange = (n: unknown, r: { min: number; max: number }) => Number.isInteger(n) && (n as number) >= r.min && (n as number) <= r.max

/** Whether a terminal may have this size: integers, 2–500 columns by 1–200 rows. */
export const sizeOk = (cols: unknown, rows: unknown) => inRange(cols, COLS) && inRange(rows, ROWS)

/** Answers the first rule a spec breaks, or `undefined`. `id in use` and `spawn failed` need the host's state. */
export function specError(spec: unknown, o: { isAbsolute(path: string): boolean; isDir(path: string): boolean }): string | undefined {
  if (typeof spec !== 'object' || spec === null) return 'bad message'
  const s = spec as Record<string, unknown>
  if (typeof s.id !== 'string' || !SESSION_ID.test(s.id)) return 'bad id'
  if (typeof s.program !== 'string' || !o.isAbsolute(s.program)) return 'program not absolute'
  if (!Array.isArray(s.args) || !s.args.every((a) => typeof a === 'string')) return 'bad message'
  if (typeof s.env !== 'object' || s.env === null || Array.isArray(s.env) || !Object.values(s.env).every((v) => typeof v === 'string')) return 'bad message'
  if (typeof s.cwd !== 'string' || !o.isAbsolute(s.cwd) || !o.isDir(s.cwd)) return 'no folder'
  if (!sizeOk(s.cols, s.rows)) return 'bad size'
  if (s.screenFile !== undefined && (typeof s.screenFile !== 'string' || !o.isAbsolute(s.screenFile))) return 'bad screen file'
  if (s.scrollback !== undefined && !inRange(s.scrollback, SCROLLBACK)) return 'bad scrollback'
  return undefined
}
