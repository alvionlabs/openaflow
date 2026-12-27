// Runs the server process: start, ready, one restart, stop. The only kill here is `kill()` on the
// server's own process. The sessions run in the terminal host, and nothing here reaches them. The rules are in
// .openaflow/workflows/claude-pod/state/feature-details/desktop.md.

import { STOP_MESSAGE } from '@openaflow/server/link'

export const READY_LIMIT_MS = 60_000
/** Above the server's DRAIN_CAP_MS (70 s). */
export const STOP_KILL_MS = 80_000
export const STABLE_MS = 60_000
const TAIL_CHARS = 2000

export type ServerProcess = {
  pid: number | undefined
  postMessage(m: unknown): void
  kill(): boolean // this process only
  onMessage(fn: (m: unknown) => void): void
  onExit(fn: (code: number) => void): void
  onOutput(fn: (text: string) => void): void
}

export type StopResult = 'stopped' | 'killed' | 'not running'

export type ServerHost = {
  start(): void
  stop(): Promise<StopResult>
  port(): number | undefined
  /** The current process's session token, from its ready message: undefined whenever `port()` is, and never logged. */
  token(): string | undefined
  /** Fires at each ready; at once when already ready. */
  onReady(fn: (port: number) => void): () => void
  /** Fires once, when no restart is left; at once when already failed. */
  onFailed(fn: (error: string) => void): () => void
  /** Posts to the current process. With none (between processes, or after the failure), the message is dropped. */
  send(m: unknown): void
  /**
   * Every message of the current process, `openaflow:ready` too. `reply` posts to that process only while it is
   * still current, so an answer never reaches a restarted server.
   */
  onMessage(fn: (m: unknown, reply: (m: unknown) => void) => void): () => void
}

/** The port and token of a `{ type: 'openaflow:ready', port, token? }` message, or `undefined` for anything else. */
function readyOf(m: unknown): { port: number; token: string | undefined } | undefined {
  if (typeof m !== 'object' || m === null) return undefined
  const { type, port, token } = m as { type?: unknown; port?: unknown; token?: unknown }
  if (type !== 'openaflow:ready' || typeof port !== 'number') return undefined
  if (!Number.isInteger(port) || port < 1 || port > 65535) return undefined
  return { port, token: typeof token === 'string' && token !== '' ? token : undefined }
}

function add<T>(set: Set<T>, fn: T): () => void {
  set.add(fn)
  return () => void set.delete(fn)
}

export function createServerHost(o: { fork(): ServerProcess }): ServerHost {
  const readyListeners = new Set<(port: number) => void>()
  const failedListeners = new Set<(error: string) => void>()
  const messageListeners = new Set<(m: unknown, reply: (m: unknown) => void) => void>()
  let current: ServerProcess | undefined
  let port: number | undefined
  let token: string | undefined
  let started = false
  let restartLeft = true
  let failure: string | undefined
  let tail = ''
  let stopping: Promise<StopResult> | undefined
  let readyTimer: ReturnType<typeof setTimeout> | undefined
  let stableTimer: ReturnType<typeof setTimeout> | undefined
  /** During a stop: ends it when the process exits. */
  let onStopExit: (() => void) | undefined

  const clearTimers = () => {
    clearTimeout(readyTimer)
    clearTimeout(stableTimer)
  }

  const addOutput = (text: string) => {
    tail = (tail + text).slice(-TAIL_CHARS)
  }

  const post = (p: ServerProcess, m: unknown) => {
    try {
      p.postMessage(m)
    } catch {
      // A closed channel: the exit follows.
    }
  }

  const killProcess = (p: ServerProcess) => {
    try {
      p.kill()
    } catch {
      // Already gone.
    }
  }

  /** The current process has failed, whatever the way: a restart if one is left, else the failed state. */
  const fail = () => {
    clearTimers()
    current = undefined
    port = undefined
    token = undefined
    if (restartLeft) {
      restartLeft = false
      launch()
      return
    }
    failure = tail
    // oxlint-disable-next-line unicorn/no-useless-spread -- a snapshot: a listener may add or remove listeners while this runs.
    for (const fn of [...failedListeners]) fn(failure)
  }

  function launch() {
    let p: ServerProcess
    try {
      p = o.fork()
    } catch (err) {
      addOutput(`${err instanceof Error ? err.message : String(err)}\n`)
      fail()
      return
    }
    current = p
    let sawReady = false
    p.onOutput((text) => {
      if (current === p) addOutput(text)
    })
    const reply = (m: unknown) => {
      if (current === p) post(p, m)
    }
    p.onMessage((m) => {
      // oxlint-disable-next-line unicorn/no-useless-spread -- a snapshot: a listener may add or remove listeners while this runs.
      if (current === p) for (const fn of [...messageListeners]) fn(m, reply)
      const ready = readyOf(m)
      if (ready === undefined || sawReady || current !== p || stopping) return
      sawReady = true
      port = ready.port
      token = ready.token
      clearTimeout(readyTimer)
      stableTimer = setTimeout(() => {
        restartLeft = true
      }, STABLE_MS)
      // oxlint-disable-next-line unicorn/no-useless-spread -- a snapshot: a listener may add or remove listeners while this runs.
      for (const fn of [...readyListeners]) fn(ready.port)
    })
    p.onExit(() => {
      if (current !== p) return
      if (stopping) onStopExit?.()
      else fail()
    })
    readyTimer = setTimeout(() => {
      killProcess(p)
      fail()
    }, READY_LIMIT_MS)
  }

  const runStop = (p: ServerProcess): Promise<StopResult> =>
    new Promise((resolve) => {
      const timer = setTimeout(() => {
        current = undefined
        killProcess(p)
        resolve('killed')
      }, STOP_KILL_MS)
      onStopExit = () => {
        clearTimeout(timer)
        current = undefined
        resolve('stopped')
      }
      try {
        p.postMessage(STOP_MESSAGE)
      } catch {
        // A closed channel: the exit or the timeout ends the stop.
      }
    })

  return {
    start() {
      if (started || stopping) return
      started = true
      launch()
    },
    stop() {
      if (stopping) return stopping
      clearTimers()
      port = undefined
      token = undefined
      stopping = current ? runStop(current) : Promise.resolve('not running')
      return stopping
    },
    port: () => port,
    token: () => token,
    send(m) {
      if (current) post(current, m)
    },
    onMessage: (fn) => add(messageListeners, fn),
    onReady(fn) {
      const off = add(readyListeners, fn)
      if (port !== undefined) fn(port)
      return off
    },
    onFailed(fn) {
      const off = add(failedListeners, fn)
      if (failure !== undefined) fn(failure)
      return off
    },
  }
}
