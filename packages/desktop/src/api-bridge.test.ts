import { describe, expect, test, vi } from 'vitest'
import { createPageApi, createTokenGate, readTokenReply, type TokenReply } from './api-bridge.ts'
import type { BridgeCaller } from './folder-bridge.ts'
import { originOf } from './window-rules.ts'

type Win = { id: number }
const WIN: Win = { id: 1 }
const ORIGIN = originOf(3130)
const caller = (o: Partial<BridgeCaller<Win>> = {}): BridgeCaller<Win> => ({ window: WIN, isMainFrame: true, url: `${ORIGIN}/#/r`, ...o })

const gate = (o: { token?: string | undefined; origin?: string | undefined; win?: Win | undefined } = {}) => {
  const state = { token: 'token' in o ? o.token : 'tok-1', origin: 'origin' in o ? o.origin : ORIGIN, win: 'win' in o ? o.win : WIN }
  return { state, gate: createTokenGate<Win>({ token: () => state.token, origin: () => state.origin, appWindow: () => state.win }) }
}

describe('the token gate in main', () => {
  test("the app window's main frame on the server's origin gets the current token", () => {
    const { gate: g, state } = gate()
    expect(g.answer(caller())).toEqual({ token: 'tok-1' })
    // A server restart: the next ask gets the new one, never the old.
    state.token = 'tok-2'
    expect(g.answer(caller())).toEqual({ token: 'tok-2' })
  })

  test('every other frame gets nothing', () => {
    const { gate: g } = gate()
    const refused: Array<[string, BridgeCaller<Win>]> = [
      ['a subframe', caller({ isMainFrame: false })],
      ['another window', caller({ window: { id: 2 } })],
      ['no window', caller({ window: undefined })],
      ['another port', caller({ url: `${originOf(3131)}/` })],
      ['localhost for 127.0.0.1', caller({ url: 'http://localhost:3130/' })],
      ['about:blank', caller({ url: 'about:blank' })],
      ['a file page', caller({ url: 'file:///C:/x/index.html' })],
      ['an empty url', caller({ url: '' })],
    ]
    for (const [name, c] of refused) {
      const reply = g.answer(c)
      expect(reply, name).toEqual({ error: 'forbidden' })
      expect(JSON.stringify(reply), name).not.toContain('tok-1')
    }
  })

  test('before the server is ready, and between servers, nobody gets a token', () => {
    // No origin yet: the sender check refuses first.
    expect(gate({ origin: undefined }).gate.answer(caller())).toEqual({ error: 'forbidden' })
    expect(gate({ win: undefined }).gate.answer(caller())).toEqual({ error: 'forbidden' })
    // An origin but no token (a server without a parent link, or a restart in flight).
    expect(gate({ token: undefined }).gate.answer(caller())).toEqual({ error: 'not ready' })
  })
})

describe("the preload's side of the token reply", () => {
  test('a token, or a rejection with a short word', () => {
    expect(readTokenReply({ token: 'abc' })).toBe('abc')
    for (const bad of [undefined, null, {}, { token: '' }, { token: 7 }, 'abc', { error: 'forbidden' }, { error: 'not ready' }]) {
      expect(() => readTokenReply(bad)).toThrow(/^(forbidden|not ready)$/)
    }
    expect(() => readTokenReply({ error: 'forbidden' })).toThrow('forbidden')
  })
})

type Call = { url: string; init: RequestInit }

/** A stand-in fetch that records each call and answers with `reply`. */
const fakeFetch = (reply: () => Response | Promise<Response> = () => new Response('{"ok":true}', { status: 200 })) => {
  const calls: Call[] = []
  const fetch = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init: init ?? {} })
    return reply()
  })
  return { fetch: fetch as unknown as typeof globalThis.fetch, calls }
}

const pageApi = (o: { token?: () => Promise<unknown>; fetch?: typeof globalThis.fetch } = {}) =>
  createPageApi({ origin: ORIGIN, token: o.token ?? (async () => ({ token: 'tok-1' } satisfies TokenReply)), fetch: o.fetch ?? fakeFetch().fetch })

describe("the preload's request", () => {
  test('adds the token, on the page origin, and answers the status and text', async () => {
    const f = fakeFetch(() => new Response('{"error":"not waiting on you"}', { status: 404 }))
    const api = pageApi({ fetch: f.fetch })
    expect(await api.request({ method: 'POST', path: '/api/actions/merge-preview', body: '{"repoId":"r","number":1}' })).toEqual({
      status: 404,
      body: '{"error":"not waiting on you"}',
    })
    expect(f.calls).toHaveLength(1)
    const { url, init } = f.calls[0]!
    expect(url).toBe(`${ORIGIN}/api/actions/merge-preview`)
    expect(init.method).toBe('POST')
    expect(init.headers).toEqual({ 'X-OpenAFlow-Token': 'tok-1', 'Content-Type': 'application/json' })
    expect(init.body).toBe('{"repoId":"r","number":1}')
    // A redirect would carry the header on: none is followed.
    expect(init.redirect).toBe('error')
  })

  test('a GET is a read with the token and no body', async () => {
    const f = fakeFetch()
    await pageApi({ fetch: f.fetch }).request({ path: '/api/agents/r/a1/timeline' })
    expect(f.calls[0]!.url).toBe(`${ORIGIN}/api/agents/r/a1/timeline`)
    expect(f.calls[0]!.init.method).toBe('GET')
    expect(f.calls[0]!.init.headers).toEqual({ 'X-OpenAFlow-Token': 'tok-1' })
    expect(f.calls[0]!.init.body).toBeUndefined()
  })

  test('asks main for the token at each request, so a restart never leaves a stale one', async () => {
    const tokens = ['tok-1', 'tok-2']
    const token = vi.fn(async () => ({ token: tokens.shift() }))
    const f = fakeFetch()
    const api = pageApi({ token, fetch: f.fetch })
    await api.request({ path: '/api/board' })
    await api.request({ path: '/api/board' })
    expect(token).toHaveBeenCalledTimes(2)
    expect(f.calls.map((c) => (c.init.headers as Record<string, string>)['X-OpenAFlow-Token'])).toEqual(['tok-1', 'tok-2'])
  })

  test('sends the token nowhere but the API on the page origin', async () => {
    const f = fakeFetch()
    const api = pageApi({ fetch: f.fetch })
    const bad: unknown[] = [
      undefined,
      null,
      'GET /api/board',
      {},
      { path: 7 },
      { path: '' },
      { path: '/' },
      { path: '/index.html' },
      { path: '/apix/board' },
      { path: 'api/board' },
      { path: '//evil.example/api/board' },
      { path: 'http://evil.example/api/board' },
      { path: `${ORIGIN}/api/board` },
      { path: '/api/../x' },
      { path: '/api/%2e%2e/x' },
      { path: '/api\\board' },
      { path: '/api/board', method: 'DELETE' },
      { path: '/api/board', method: 'PUT' },
      { path: '/api/board', body: '{}' },
      { path: '/api/actions/x', method: 'POST', body: 7 },
    ]
    for (const req of bad) await expect(api.request(req), JSON.stringify(req)).rejects.toThrow('bad request')
    expect(f.calls).toEqual([])
  })

  test('an action before the token is ready, or from a refused frame, sends nothing and rejects', async () => {
    const f = fakeFetch()
    await expect(pageApi({ fetch: f.fetch, token: async () => ({ error: 'not ready' }) }).request({ path: '/api/board' })).rejects.toThrow('not ready')
    await expect(pageApi({ fetch: f.fetch, token: async () => ({ error: 'forbidden' }) }).request({ path: '/api/board' })).rejects.toThrow('forbidden')
    // No handler in main yet, or a closed window: the invoke rejects.
    await expect(pageApi({ fetch: f.fetch, token: () => Promise.reject(new Error('No handler registered')) }).request({ path: '/api/board' })).rejects.toThrow('not ready')
    expect(f.calls).toEqual([])
  })

  test('a network failure rejects with one word, never the token', async () => {
    const api = pageApi({ fetch: fakeFetch(() => Promise.reject(new TypeError('Failed to fetch tok-1'))).fetch })
    const err = await api.request({ path: '/api/board' }).catch((e: unknown) => e as Error)
    expect((err as Error).message).toBe('unreachable')
  })
})

const enc = new TextEncoder()

/** A fetch whose one answer is a stream the test drives. */
const streamFetch = (status = 200) => {
  let ctrl!: ReadableStreamDefaultController<Uint8Array>
  let signal: AbortSignal | undefined
  const calls: Call[] = []
  const fetch = (async (url: string, init: RequestInit) => {
    calls.push({ url, init })
    signal = init.signal ?? undefined
    const body = new ReadableStream<Uint8Array>({
      start(c) {
        ctrl = c
      },
    })
    signal?.addEventListener('abort', () => {
      try {
        ctrl.error(new Error('aborted'))
      } catch {
        // Already closed.
      }
    })
    return new Response(body, { status })
  }) as unknown as typeof globalThis.fetch
  return { fetch, calls, push: (text: string) => ctrl.enqueue(enc.encode(text)), end: () => ctrl.close(), aborted: () => signal?.aborted === true }
}

const tick = () => new Promise((r) => setTimeout(r, 0))

describe("the preload's event stream", () => {
  test('reads /api/events with the token and hands each event on', async () => {
    const s = streamFetch()
    const api = pageApi({ fetch: s.fetch })
    const events: [string, string][] = []
    const ended = vi.fn()
    const stop = api.events((type, data) => events.push([type, data]), ended)
    await tick()
    expect(s.calls[0]!.url).toBe(`${ORIGIN}/api/events`)
    expect(s.calls[0]!.init.headers).toEqual({ 'X-OpenAFlow-Token': 'tok-1' })
    expect(s.calls[0]!.init.redirect).toBe('error')
    s.push('event: board\ndata: {"generatedAt":1,')
    s.push('"repos":[]}\n\n: ping\n\n')
    await tick()
    expect(events).toEqual([['board', '{"generatedAt":1,"repos":[]}']])
    expect(ended).not.toHaveBeenCalled()

    // The page's stop aborts the fetch and calls nothing more.
    stop()
    await tick()
    expect(s.aborted()).toBe(true)
    expect(ended).not.toHaveBeenCalled()
  })

  test('a stream that ends, a 403, or no token calls the end once, so the page retries', async () => {
    const s = streamFetch()
    const ended = vi.fn()
    pageApi({ fetch: s.fetch }).events(() => {}, ended)
    await tick()
    s.end()
    await tick()
    expect(ended).toHaveBeenCalledOnce()

    const refused = vi.fn()
    pageApi({ fetch: streamFetch(403).fetch }).events(() => {}, refused)
    await tick()
    await tick()
    expect(refused).toHaveBeenCalledOnce()

    const early = vi.fn()
    const none = streamFetch()
    pageApi({ fetch: none.fetch, token: async () => ({ error: 'not ready' }) }).events(() => {}, early)
    await tick()
    expect(early).toHaveBeenCalledOnce()
    expect(none.calls).toEqual([])
  })
})
