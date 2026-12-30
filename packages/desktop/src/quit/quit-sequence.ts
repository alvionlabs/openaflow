// `app.quit()` is the one way to quit. The first `before-quit` holds the quit until the server and the terminal host
// have both stopped; their stops run together. With a live hosted session, the quit first asks the server what each one
// does. All done: no question. Else the user is asked about the ones that aren't. Then every session ends (the roster's
// `endAll`) before the stops. In doubt it asks: a needless question costs a click, a missing one costs work. Nothing
// here ends a `claude` from another terminal: the roster holds hosted sessions only. The rules are in
// .openaflow/workflows/claude-pod/state/sprints/archive/session-life.md (§8) and sprint run-end (Q1). No `electron`
// import: quit-main.ts shows the dialog.

import type { RosterSession } from '../terminal/session-roster.ts'
import type { QuitState } from '../terminal/terminal-relay.ts'

/** Main → every window: `{ count }`, the sessions a confirmed quit ends. */
export const QUITTING_CHANNEL = 'openaflow:quitting'
/** The most labels the dialog lists; the rest read `and N more`. */
export const DETAIL_MAX = 10

export type QuitAnswer = 'end' | 'cancel'
export type QuitQuestion = { message: string; detail: string; buttons: string[]; defaultId: number; cancelId: number }

/** A session that a quit has to end. `ended`: its end already runs, so the quit only waits for it. */
export type LiveSession = Pick<RosterSession, 'id' | 'label' | 'state'>
/** A session that the dialog names. */
export type UndoneSession = { label?: string | undefined; state: Exclude<QuitState['state'], 'done'> }

const WHY: Record<UndoneSession['state'], string> = {
  works: 'Claude works',
  command: 'a background command still runs',
  asks: 'waits for you',
  waits: 'waits for you',
  text: 'text may not be sent yet',
  unknown: "the app can't tell what it does",
}

/** The dialog's words. Cancel is the default and the cancel button, so Enter and Escape both keep the sessions. */
export function quitQuestion(undone: UndoneSession[]): QuitQuestion {
  const n = undone.length
  const lines = undone.slice(0, DETAIL_MAX).map((s) => `${s.label || 'a session'}: ${WHY[s.state]}`)
  if (n > DETAIL_MAX) lines.push(`and ${n - DETAIL_MAX} more`)
  return {
    message: n === 1 ? '1 session may not be finished. Quit ends it.' : `${n} sessions may not be finished. Quit ends them.`,
    detail: lines.join('\n'),
    buttons: ['Quit and end sessions', 'Cancel'],
    defaultId: 1,
    cancelId: 1,
  }
}

/**
 * The sessions to ask about. A session is left out only when the server says `done`, or when it already ends. One that
 * the answer misses, or that wasn't there when the server was asked (`before`), is `unknown`.
 */
function undoneOf(live: LiveSession[], before: ReadonlySet<string>, states: QuitState[] | undefined): (UndoneSession & { id: string })[] {
  const said = new Map(states?.filter((s) => before.has(s.id)).map((s) => [s.id, s]))
  return live.flatMap(({ id, label, state: roster }) => {
    if (roster === 'ended') return []
    const s = said.get(id)
    const state = s?.state ?? 'unknown'
    return state === 'done' ? [] : [{ id, label: s?.label || label, state }]
  })
}

/** The page's side: the count from a `QUITTING_CHANNEL` message, or undefined for anything else. */
export const quittingCount = (payload: unknown): number | undefined => {
  const count = typeof payload === 'object' && payload !== null ? (payload as { count?: unknown }).count : undefined
  return typeof count === 'number' && Number.isSafeInteger(count) && count > 0 ? count : undefined
}

export type QuitSessions = {
  /** The sessions a quit has to end or wait for. */
  live(): LiveSession[]
  /** What the server says each open session does; `undefined`: no answer in time. A rejection reads the same. */
  states(): Promise<QuitState[] | undefined>
  /** Shows the question. A throw reads as Cancel. */
  ask(q: QuitQuestion): Promise<QuitAnswer>
  /** The sessions end now: the windows hear the count, and the relay sends the server no more `exit` or `lost`. */
  confirmed(count: number): void
  /** A Windows shutdown: the relay goes quiet, with no word to the windows. */
  silence(): void
  /** The roster's `endAll`: flush, then end every session. */
  endAll(): Promise<void>
  /** The server failed for good: its error box came first, so no question. */
  serverFailed(): boolean
  log(line: string): void
}

export type QuitFlow = {
  beforeQuit(e: { preventDefault(): void }): void
  /** A Windows shutdown: no question; the ends start, and nothing waits. */
  sessionEnd(): void
  /**
   * For a Restart now. No live session → true with no question. Else as a quit does: all done → the ends, then true;
   * else the question: Cancel → false; confirm → the ends, then true. The quit after it asks nothing.
   */
  endSessions(): Promise<boolean>
  /**
   * The quit goes through: a quit with no live session or with all done, a confirm, a quit after the server failed, or
   * a Windows shutdown. Once, before the ends and the stops; never on Cancel or for `endSessions()` alone. A listener added
   * after it runs at once. The window, notifier, and updater listen here, not on `before-quit`, which also fires for
   * a quit that Cancel keeps from happening.
   */
  onThrough(fn: () => void): void
}

/** Runs a stop; a throw counts as a stop that ended. */
const settled = async (stop: () => Promise<unknown>) => {
  try {
    await stop()
  } catch {
    // Quit anyway: the stop's own timeout has run, or there's nothing to wait for.
  }
}

const reason = (err: unknown) => (err instanceof Error ? err.message : String(err))

export function createQuitFlow(o: { stops: Array<() => Promise<unknown>>; hide(): void; quit(): void; sessions?: QuitSessions }): QuitFlow {
  const sessions = o.sessions
  /** `asking`: a quit waits on the server, the question, or the ends. */
  let state: 'running' | 'asking' | 'stopping' | 'through' = 'running'
  /** The questions or the ends under way, from a quit or from endSessions. Every caller shares it. */
  let pending: Promise<boolean> | undefined
  const listeners: Array<() => void> = []
  let wentThrough = false

  const hear = (fn: () => void) => {
    try {
      fn()
    } catch (err) {
      sessions?.log(`openaflow desktop: a quit listener failed: ${reason(err)}`)
    }
  }
  /** Fires the signal once. Every path to 'stopping' or 'through' comes here first. */
  const through = () => {
    if (wentThrough) return
    wentThrough = true
    for (const fn of listeners.splice(0)) hear(fn)
  }

  const stopThenQuit = async () => {
    through()
    state = 'stopping'
    try {
      o.hide()
    } catch {
      // A window that's gone needs no hiding.
    }
    await Promise.all(o.stops.map(settled))
    // A session end during the stop already let the quit through.
    if (state !== 'stopping') return
    state = 'through'
    o.quit()
  }

  /** A Windows shutdown came: its own ends are under way. */
  const isShutdown = () => state === 'through'

  /**
   * Whether the sessions may end: true with no question when all are done. A session that starts, or starts to work,
   * while the box is open wasn't in it, so a confirm asks again until the user has seen each one that isn't done.
   */
  const mayEnd = async (s: QuitSessions): Promise<boolean> => {
    const told = new Set<string>()
    while (!s.serverFailed()) {
      const before = s.live()
      if (before.every((x) => x.state === 'ended' || told.has(x.id))) return true
      const states = await s.states().catch(() => undefined)
      if (isShutdown()) return false
      // Its error box came meanwhile.
      if (s.serverFailed()) return true
      const undone = undoneOf(s.live(), new Set(before.map((x) => x.id)), states)
      if (undone.every((x) => told.has(x.id))) return true
      let answer: QuitAnswer
      try {
        answer = await s.ask(quitQuestion(undone))
      } catch (err) {
        s.log(`openaflow desktop: quit question failed, so nothing ends: ${reason(err)}`)
        return false
      }
      s.log(`openaflow desktop: quit asked about ${undone.length} sessions: ${answer}`)
      if (answer !== 'end' || isShutdown()) return false
      for (const x of undone) told.add(x.id)
    }
    return true
  }

  /**
   * Asks when needed, then ends every session. True when they ended, false on Cancel. `byQuit`: a quit asked, so a yes
   * lets it through.
   */
  const askThenEnd = async (s: QuitSessions, byQuit: boolean): Promise<boolean> => {
    if (!(await mayEnd(s))) return false
    const count = s.live().length
    // They all ended meanwhile.
    if (count === 0) return true
    // A quit goes through now, before the ends. A Restart now's `endSessions` waits for its own quit.
    if (byQuit) through()
    s.confirmed(count)
    try {
      await s.endAll()
    } catch (err) {
      s.log(`openaflow desktop: ending sessions failed: ${reason(err)}`)
    }
    return true
  }

  /** The shared question and ends, or undefined when no session is live. */
  const endLive = (byQuit: boolean): Promise<boolean> | undefined => {
    if (pending) return pending
    if (!sessions || sessions.live().length === 0) return undefined
    const p = askThenEnd(sessions, byQuit).finally(() => {
      if (pending === p) pending = undefined
    })
    pending = p
    return p
  }

  return {
    beforeQuit(e) {
      if (state === 'through') return
      e.preventDefault()
      // A quit while the server or the user is asked, or while the ends run, is ignored.
      if (state !== 'running' || pending) return
      const asking = endLive(true)
      if (!asking) {
        void stopThenQuit()
        return
      }
      state = 'asking'
      void asking.then((ended) => {
        if (state !== 'asking') return
        if (ended) void stopThenQuit()
        else state = 'running'
      })
    },
    sessionEnd() {
      through()
      state = 'through'
      if (!sessions) return
      sessions.silence()
      void sessions.endAll().catch(() => {})
    },
    onThrough(fn) {
      if (wentThrough) hear(fn)
      else listeners.push(fn)
    },
    async endSessions() {
      // A quit already under way decides; it ends the sessions or there are none.
      if (state === 'stopping' || state === 'through') return true
      return (await endLive(false)) ?? true
    },
  }
}
