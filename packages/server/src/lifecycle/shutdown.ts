// What Ctrl+C does: stop taking new work, wait for actions and auto-continue
// checks already running (a merge can take up to a minute; a send into a session ends at once), then exit. A second
// signal quits at once. The rules and why are in .openaflow/workflows/claude-pod/state/feature-details/server.md.

import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Socket } from 'node:net'
import type { MiddlewareHandler } from 'hono'

/** The longest shutdown waits for running work: past a merge's 60 s gh timeout, so it can finish and log. */
export const DRAIN_CAP_MS = 70_000

/** How long the exit waits for answers still on their way out: a client that doesn't read must not hold the quit. */
export const RESPONSE_CAP_MS = 1000

export type WorkTracker = {
  /** Counts each request it sees from start to finish. */
  track: MiddlewareHandler
  /** Requests running now. */
  size(): number
  /** Resolves once no request is running. */
  settled(): Promise<void>
}

export function createWorkTracker(): WorkTracker {
  const running = new Set<Promise<void>>()
  return {
    track: async (_c, next) => {
      const done = next()
      running.add(done)
      try {
        await done
      } finally {
        running.delete(done)
      }
    },
    size: () => running.size,
    settled: async () => {
      while (running.size > 0) await Promise.allSettled(running)
    },
  }
}

export type ResponseTracker = {
  /** A listener for the server's `request` event. */
  track(req: IncomingMessage, res: ServerResponse): void
  /**
   * Resolves once every open response went out whole, or lost its client, and then ends each connection that had one. For
   * the quit only: it takes no more requests.
   */
  written(): Promise<void>
}

/**
 * The server's open responses. A handler that returned has only made its answer: the bytes can still be on their way.
 * An event stream never ends by itself, so it doesn't count: the exit closes it.
 *
 * On Windows, a process that exits with an open socket resets it, and the client loses the bytes it hasn't read yet. A
 * socket that was ended first keeps them for the client, also after the exit.
 */
export function createResponseTracker(): ResponseTracker {
  const open = new Set<Promise<void>>()
  /** The connections still there whose newest request was no event stream. */
  const sockets = new Set<Socket>()
  const known = new WeakSet<Socket>()
  return {
    track({ url, socket }, res) {
      if (!known.has(socket)) {
        known.add(socket)
        socket.once('close', () => sockets.delete(socket))
      }
      if (url?.startsWith('/api/events')) return void sockets.delete(socket)
      sockets.add(socket)
      // `close` follows `finish`, and comes alone when the client left.
      const done = new Promise<void>((resolve) => res.once('close', resolve))
      open.add(done)
      void done.then(() => open.delete(done))
    },
    written: async () => {
      while (open.size > 0) await Promise.all(open)
      // `end` calls back once its last bytes and the end itself went out. It doesn't wait for the client.
      await Promise.all([...sockets].map((s) => new Promise<void>((resolve) => void s.end(() => resolve()))))
    },
  }
}

export type ShutdownDeps = {
  auto: { stop(): void; settled(): Promise<void> }
  /** The send path: `stop` ends a running send, so the drain doesn't wait for its prompt line. */
  send?: { stop(): void } | undefined
  server: { close(): unknown }
  work: { size(): number; settled(): Promise<void> }
  responses?: Pick<ResponseTracker, 'written'>
  watcher: { close(): Promise<void> }
  /** The last step of a normal stop. A forced quit skips it. */
  release?: () => void
  exit: (code: number) => void
  log?: (msg: string) => void
  capMs?: number
}

/** Waits for the answers on their way out, for `RESPONSE_CAP_MS` at most. */
async function written(responses: ShutdownDeps['responses']): Promise<void> {
  if (!responses) return
  let timer: NodeJS.Timeout | undefined
  const cap = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, RESPONSE_CAP_MS)
  })
  await Promise.race([responses.written(), cap]).finally(() => clearTimeout(timer))
}

/** The SIGINT/SIGTERM handler. */
export function createShutdown(d: ShutdownDeps): () => void {
  const log = d.log ?? ((m: string) => console.log(m))
  const capMs = d.capMs ?? DRAIN_CAP_MS
  let stopping = false
  let exited = false
  // Only the first exit counts: in tests `exit` is a fake that returns.
  const exit = (code: number) => {
    if (exited) return
    exited = true
    d.exit(code)
  }
  return () => {
    if (stopping) {
      exit(1)
      return
    }
    stopping = true
    d.auto.stop()
    d.send?.stop()
    d.server.close()
    const n = d.work.size()
    if (n > 0) log(`openaflow: waiting for ${n} action${n === 1 ? '' : 's'} to finish; press Ctrl+C again to quit now`)
    let timer: NodeJS.Timeout | undefined
    const cap = new Promise<void>((resolve) => {
      timer = setTimeout(resolve, capMs)
    })
    void Promise.race([Promise.all([d.auto.settled(), d.work.settled()]), cap])
      .finally(() => clearTimeout(timer))
      .then(() => written(d.responses))
      .then(() => d.watcher.close())
      .catch(() => {})
      .then(() => {
        if (!exited) d.release?.()
      })
      .catch(() => {})
      .then(() => exit(0))
  }
}
