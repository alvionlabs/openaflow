import { get, type IncomingMessage, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { serve } from '@hono/node-server'
import { Hono } from 'hono'
import { streamSSE } from 'hono/streaming'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { createResponseTracker, createShutdown, createWorkTracker, DRAIN_CAP_MS, RESPONSE_CAP_MS } from './shutdown.ts'

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
})

/** Fakes for everything shutdown touches; `calls` records the order. */
function fakes(o: { work?: Promise<void>; workSize?: number; auto?: Promise<void> } = {}) {
  const calls: string[] = []
  const logs: string[] = []
  const deps = {
    auto: { stop: () => calls.push('auto.stop'), settled: () => o.auto ?? Promise.resolve() },
    server: { close: () => calls.push('server.close') },
    work: { size: () => o.workSize ?? 0, settled: () => o.work ?? Promise.resolve() },
    watcher: { close: async () => void calls.push('watcher.close') },
    exit: (code: number) => void calls.push(`exit ${code}`),
    log: (m: string) => void logs.push(m),
  }
  return { calls, logs, deps }
}

describe('createShutdown', () => {
  test('with nothing running, stops intake, closes the watcher, and exits 0 at once', async () => {
    const f = fakes()
    const stop = createShutdown(f.deps)
    stop()
    await vi.advanceTimersByTimeAsync(0)
    expect(f.calls).toEqual(['auto.stop', 'server.close', 'watcher.close', 'exit 0'])
    expect(f.logs).toEqual([])
  })

  test('waits for an action in flight, and says so', async () => {
    let release!: () => void
    const work = new Promise<void>((r) => (release = r))
    const f = fakes({ work, workSize: 1 })
    const stop = createShutdown(f.deps)
    stop()
    await vi.advanceTimersByTimeAsync(1000)
    expect(f.calls).toEqual(['auto.stop', 'server.close'])
    expect(f.logs).toHaveLength(1)
    expect(f.logs[0]).toContain('1 action')
    expect(f.logs[0]).toContain('Ctrl+C again')
    release()
    await vi.advanceTimersByTimeAsync(0)
    expect(f.calls.slice(-2)).toEqual(['watcher.close', 'exit 0'])
  })

  test('waits for an auto-continue check in flight, and ends a running send', async () => {
    let release!: () => void
    const auto = new Promise<void>((r) => (release = r))
    const f = fakes({ auto, workSize: 0 })
    let ended = 0
    const stop = createShutdown({ ...f.deps, send: { stop: () => void ended++ } })
    stop()
    expect(ended).toBe(1)
    await vi.advanceTimersByTimeAsync(1000)
    expect(f.calls).toEqual(['auto.stop', 'server.close'])
    release()
    await vi.advanceTimersByTimeAsync(0)
    expect(f.calls.slice(-2)).toEqual(['watcher.close', 'exit 0'])
  })

  test('gives up waiting after DRAIN_CAP_MS', async () => {
    const f = fakes({ work: new Promise<void>(() => {}), workSize: 1 })
    const stop = createShutdown(f.deps)
    stop()
    await vi.advanceTimersByTimeAsync(DRAIN_CAP_MS - 1)
    expect(f.calls).not.toContain('exit 0')
    await vi.advanceTimersByTimeAsync(1)
    expect(f.calls.slice(-2)).toEqual(['watcher.close', 'exit 0'])
  })

  test('releases after the drain', async () => {
    let finish!: () => void
    const work = new Promise<void>((r) => (finish = r))
    const f = fakes({ work, workSize: 1 })
    const stop = createShutdown({ ...f.deps, release: () => void f.calls.push('release') })
    stop()
    await vi.advanceTimersByTimeAsync(1000)
    expect(f.calls).not.toContain('release')
    finish()
    await vi.advanceTimersByTimeAsync(0)
    expect(f.calls.slice(-3)).toEqual(['watcher.close', 'release', 'exit 0'])

    // A throwing release still exits.
    const g = fakes()
    const stopG = createShutdown({
      ...g.deps,
      release: () => {
        g.calls.push('release')
        throw new Error('x')
      },
    })
    stopG()
    await vi.advanceTimersByTimeAsync(0)
    expect(g.calls.slice(-2)).toEqual(['release', 'exit 0'])

    // A drain that hits its cap is still a normal stop.
    const h = fakes({ work: new Promise<void>(() => {}), workSize: 1 })
    const stopH = createShutdown({ ...h.deps, release: () => void h.calls.push('release') })
    stopH()
    await vi.advanceTimersByTimeAsync(DRAIN_CAP_MS)
    expect(h.calls.slice(-2)).toEqual(['release', 'exit 0'])
  })

  test('a forced quit does not release', async () => {
    const f = fakes({ work: new Promise<void>(() => {}), workSize: 1 })
    const stop = createShutdown({ ...f.deps, release: () => void f.calls.push('release') })
    stop()
    await vi.advanceTimersByTimeAsync(0)
    stop()
    expect(f.calls.at(-1)).toBe('exit 1')
    await vi.advanceTimersByTimeAsync(DRAIN_CAP_MS)
    expect(f.calls).not.toContain('release')
    expect(f.calls).not.toContain('exit 0')
  })

  test('a watcher that fails to close still exits 0', async () => {
    const f = fakes()
    f.deps.watcher.close = async () => {
      throw new Error('x')
    }
    const stop = createShutdown(f.deps)
    stop()
    await vi.advanceTimersByTimeAsync(0)
    expect(f.calls.at(-1)).toBe('exit 0')
  })
})

describe('the open responses, over real sockets', () => {
  /** More than the socket buffers hold, in parts, so a client that doesn't read leaves the response half written. */
  const PART = 1024 * 1024
  const PARTS = 64
  const big = () => {
    let n = 0
    return new ReadableStream({ pull: (c) => (n++ < PARTS ? c.enqueue(new Uint8Array(PART)) : c.close()) })
  }
  let server: Server
  beforeEach(() => void vi.useRealTimers())
  afterEach(() => new Promise<void>((r) => {
    server.close(() => r())
    server.closeAllConnections()
  }))

  /** A server with its shutdown. Its exit drops every connection, as the end of the process does. */
  const setup = async () => {
    const work = createWorkTracker()
    const responses = createResponseTracker()
    const app = new Hono()
      .get('/api/actions/x', work.track, (c) => c.body(big()))
      .get('/api/events', (c) => streamSSE(c, async (s) => {
        await s.writeSSE({ data: 'board' })
        await new Promise<void>((r) => s.onAbort(r))
      }))
    server = serve({ fetch: app.fetch, hostname: '127.0.0.1', port: 0 }) as Server
    server.on('request', responses.track)
    if (!server.listening) await new Promise((r) => server.once('listening', r))
    const f = fakes()
    const exited = new Promise<number>((r) => {
      const stop = createShutdown({ ...f.deps, server, work, responses, exit: (code) => {
        server.closeAllConnections()
        r(code)
      } })
      stopNow = stop
    })
    /** The response's head came; its body waits until something reads it. */
    const ask = (path: string) => new Promise<IncomingMessage>((resolve, reject) => {
      get({ host: '127.0.0.1', port: (server.address() as AddressInfo).port, path, agent: false }, resolve).once('error', reject)
    })
    return { exited, ask }
  }
  let stopNow: () => void

  test('an answer still on its way out reaches the client before the exit', async () => {
    const { exited, ask } = await setup()
    const res = await ask('/api/actions/x')
    stopNow()
    await new Promise((r) => setTimeout(r, 100))
    let got = 0
    const end = new Promise<string>((resolve) => {
      res.on('data', (d: Buffer) => (got += d.length)).on('end', () => resolve('whole')).on('error', (err: NodeJS.ErrnoException) => resolve(err.code ?? 'error'))
    })
    expect(await end).toBe('whole')
    expect(got).toBe(PART * PARTS)
    expect(await exited).toBe(0)
  })

  test('a client that never reads holds the exit for the cap only, and not for a second signal', async () => {
    const { exited, ask } = await setup()
    ;(await ask('/api/actions/x')).on('error', () => {})
    const from = performance.now()
    stopNow()
    expect(await exited).toBe(0)
    expect(performance.now() - from).toBeGreaterThan(RESPONSE_CAP_MS - 50)

    server.close()
    const again = await setup()
    ;(await again.ask('/api/actions/x')).on('error', () => {})
    const start = performance.now()
    stopNow()
    stopNow()
    expect(await again.exited).toBe(1)
    expect(performance.now() - start).toBeLessThan(RESPONSE_CAP_MS / 2)
  })

  test('an event stream never holds the exit', async () => {
    const { exited, ask } = await setup()
    ;(await ask('/api/events')).on('error', () => {}).resume()
    const from = performance.now()
    stopNow()
    expect(await exited).toBe(0)
    expect(performance.now() - from).toBeLessThan(RESPONSE_CAP_MS / 2)
  })
})

describe('createWorkTracker', () => {
  test('counts a request until its handler finishes', async () => {
    const work = createWorkTracker()
    let release!: () => void
    const gate = new Promise<void>((r) => (release = r))
    const app = new Hono().use('*', work.track).post('/x', async (c) => {
      await gate
      return c.text('ok')
    })
    const res = app.request('http://127.0.0.1/x', { method: 'POST' })
    await vi.advanceTimersByTimeAsync(0)
    expect(work.size()).toBe(1)
    let settled = false
    void work.settled().then(() => (settled = true))
    await vi.advanceTimersByTimeAsync(0)
    expect(settled).toBe(false)
    release()
    expect((await res).status).toBe(200)
    await vi.advanceTimersByTimeAsync(0)
    expect(work.size()).toBe(0)
    expect(settled).toBe(true)
  })

  test('a handler that throws is still uncounted', async () => {
    const work = createWorkTracker()
    const app = new Hono().use('*', work.track).post('/x', () => {
      throw new Error('boom')
    })
    const res = await app.request('http://127.0.0.1/x', { method: 'POST' })
    expect(res.status).toBe(500)
    expect(work.size()).toBe(0)
  })

  test('settled resolves at once with nothing running', async () => {
    const work = createWorkTracker()
    await work.settled()
  })
})
