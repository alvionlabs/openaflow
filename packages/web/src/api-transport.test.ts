import { afterEach, describe, expect, it, vi } from 'vitest'
import { postAction, savedScreen } from './actions-client.ts'
import { postRepo } from './add-repo-client.ts'
import { apiFetch, desktopApi, eventSource, readFetch } from './api-transport.ts'
import { createBoardStream } from './board-stream.ts'
import { readSettings, saveSettings } from './screens/settings/settings-client.ts'
import { readTools } from './screens/setup/setup-client.ts'
import { fetchJsonVia } from './timeline-client.ts'

type Req = { method?: string; path: string; body?: string }

/** A desktop window: `window.openaflow` with the preload's `request` and `events`, and a page with no token meta. */
function desktopWindow(reply: (req: Req) => { status: number; body: string } | Promise<{ status: number; body: string }> = () => ({ status: 200, body: '{}' })) {
  const requests: Req[] = []
  const streams: { onEvent: (type: string, data: string) => void; onEnd: () => void; stopped: boolean }[] = []
  const win = {
    openaflow: {
      request: vi.fn(async (req: Req) => {
        requests.push(req)
        return reply(req)
      }),
      events: vi.fn((onEvent: (type: string, data: string) => void, onEnd: () => void) => {
        const s = { onEvent, onEnd, stopped: false }
        streams.push(s)
        return () => {
          s.stopped = true
        }
      }),
      pickFolder: async () => null,
    },
  }
  return { win, requests, streams }
}

/** A page document whose every meta lookup is counted. */
function spyDocument(token: string | null) {
  const querySelector = vi.fn((selector: string) => (selector === 'meta[name="openaflow-token"]' && token !== null ? { getAttribute: () => token } : null))
  vi.stubGlobal('document', { querySelector })
  return querySelector
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('the desktop transport', () => {
  it('finds the preload calls, and nothing in the browser build', () => {
    expect(desktopApi(desktopWindow().win)).toBeDefined()
    for (const win of [undefined, null, {}, { openaflow: {} }, { openaflow: { request: () => {} } }, { openaflow: { events: () => {} } }]) {
      expect(desktopApi(win)).toBeUndefined()
    }
  })

  it('sends each request through the preload with no token, and the page reads no token meta', async () => {
    const meta = spyDocument('page-token')
    const d = desktopWindow((req) => (req.method === 'POST' ? { status: 404, body: '{"error":"not waiting on you"}' } : { status: 200, body: '{"text":"screen"}' }))
    const send = apiFetch({ page: d.win })
    expect(send).toBeDefined()
    const res = await send!('/api/actions/merge-preview', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"n":1}' })
    expect(res.status).toBe(404)
    expect(await res.json()).toEqual({ error: 'not waiting on you' })
    expect(d.requests).toEqual([{ method: 'POST', path: '/api/actions/merge-preview', body: '{"n":1}' }])
    expect(JSON.stringify(d.requests)).not.toContain('page-token')
    expect(meta).not.toHaveBeenCalled()
  })

  it('every request the page makes goes through the preload, and no meta lookup happens', async () => {
    const meta = spyDocument(null)
    const d = desktopWindow((req) => {
      if (req.path === '/api/settings') return { status: 200, body: JSON.stringify({ scrollback: 5000 }) }
      if (req.path === '/api/tools') return { status: 200, body: JSON.stringify({ tools: ['git', 'gh', 'claude'].map((tool) => ({ tool, state: 'missing' })) }) }
      if (req.path === '/api/repos') return { status: 201, body: JSON.stringify({ path: 'C:\\r', openaflow: false, podDocs: true }) }
      if (req.path === '/api/actions/settings') return { status: 200, body: JSON.stringify({ scrollback: 300 }) }
      if (req.path.startsWith('/api/sessions/')) return { status: 200, body: JSON.stringify({ text: 'screen' }) }
      return { status: 200, body: JSON.stringify({ number: 7 }) }
    })
    vi.stubGlobal('window', d.win)
    expect(await postAction('merge-preview', { repoId: 'r', number: 7 })).toEqual({ ok: true, data: { number: 7 } })
    expect(await postRepo('C:\\r')).toEqual({ status: 201, openaflow: false, podDocs: true })
    expect(await savedScreen('0f8fad5b-d9cb-469f-a165-70867728950e')).toBe('screen')
    expect((await readSettings()).ok).toBe(true)
    expect((await saveSettings({ scrollback: 300 })).ok).toBe(true)
    expect((await readTools()).ok).toBe(true)
    expect(await fetchJsonVia(readFetch())('/api/agents/r/a1/timeline')).toEqual({ status: 200, body: { number: 7 } })
    expect(d.requests.map((r) => `${r.method} ${r.path}`)).toEqual([
      'POST /api/actions/merge-preview',
      'POST /api/repos',
      'GET /api/sessions/0f8fad5b-d9cb-469f-a165-70867728950e/screen',
      'GET /api/settings',
      'POST /api/actions/settings',
      'GET /api/tools',
      'GET /api/agents/r/a1/timeline',
    ])
    expect(meta).not.toHaveBeenCalled()
  })

  it('a refused or early request reads as the board unreachable, never as a missing token', async () => {
    spyDocument(null)
    const d = desktopWindow(() => Promise.reject(new Error('not ready')))
    vi.stubGlobal('window', d.win)
    expect(await postAction('merge-preview', {})).toEqual({ ok: false, status: 0, message: "Can't reach the board." })
  })

  it('an abort ends the wait at once', async () => {
    const d = desktopWindow(() => new Promise(() => {}))
    const controller = new AbortController()
    const pending = apiFetch({ page: d.win })!('/api/settings', { signal: controller.signal })
    controller.abort()
    await expect(pending).rejects.toThrow()
    await expect(apiFetch({ page: d.win })!('/api/settings', { signal: controller.signal })).rejects.toThrow()
  })

  it('the live board comes through the preload stream, and a stream end makes the page retry', async () => {
    vi.useFakeTimers()
    try {
      const d = desktopWindow()
      const boards: number[] = []
      const states: string[] = []
      const s = createBoardStream(eventSource(d.win), (b) => boards.push(b.generatedAt), (st) => states.push(st))
      expect(d.streams).toHaveLength(1)
      d.streams[0]!.onEvent('board', JSON.stringify({ generatedAt: 5, gh: 'ok', repos: [] }))
      d.streams[0]!.onEvent('other', JSON.stringify({ generatedAt: 6, gh: 'ok', repos: [] }))
      expect(boards).toEqual([5])
      expect(states).toEqual(['connecting', 'live'])

      d.streams[0]!.onEnd()
      expect(states.at(-1)).toBe('lost')
      expect(d.streams[0]!.stopped).toBe(true)
      await vi.advanceTimersByTimeAsync(1000)
      expect(d.streams).toHaveLength(2)
      d.streams[1]!.onEvent('board', JSON.stringify({ generatedAt: 7, gh: 'ok', repos: [] }))
      expect(boards).toEqual([5, 7])
      s.stop()
      expect(d.streams[1]!.stopped).toBe(true)
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('the browser transport (pnpm dev)', () => {
  it('adds the meta token, read on each call', async () => {
    let token = 'first'
    vi.stubGlobal('document', { querySelector: () => ({ getAttribute: () => token }) })
    const calls: RequestInit[] = []
    vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
      calls.push(init)
      return new Response('{}', { status: 200 })
    })
    const send = apiFetch({ page: {} })!
    await send('/api/actions/x', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })
    token = 'second'
    await send('/api/actions/x', { method: 'POST', body: '{}' })
    expect(calls.map((c) => new Headers(c.headers).get('x-openaflow-token'))).toEqual(['first', 'second'])
    expect(new Headers(calls[0]!.headers).get('content-type')).toBe('application/json')
  })

  it('no token on the page: no request, and reads go out plain', async () => {
    vi.stubGlobal('document', { querySelector: () => null })
    expect(apiFetch({ page: {} })).toBeUndefined()
    const urls: string[] = []
    vi.stubGlobal('fetch', async (url: string) => {
      urls.push(url)
      return new Response('{}', { status: 200 })
    })
    vi.stubGlobal('window', {})
    await readFetch()('/api/agents/r/a1/timeline')
    expect(urls).toEqual(['/api/agents/r/a1/timeline'])
  })

  it('the event stream is an EventSource on /api/events', () => {
    const made: string[] = []
    vi.stubGlobal(
      'EventSource',
      class {
        constructor(url: string) {
          made.push(url)
        }
        addEventListener() {}
        close() {}
      },
    )
    eventSource({})()
    expect(made).toEqual(['/api/events'])
  })
})
