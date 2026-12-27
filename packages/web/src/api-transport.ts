// How the page reaches the API, picked in one place. The desktop app's preload gives `window.openaflow.request` and
// `events`, which add the session token in the preload's own world: the page's script never holds the token and reads
// no meta. The browser build (`pnpm dev`, a plain `pnpm start`) adds the token from the page's
// `<meta name="openaflow-token">` and uses an EventSource. The rules are in .openaflow/workflows/claude-pod/state/feature-details/desktop.md
// (Token flow).

import type { StreamSource } from './board-stream.ts'

export type ApiFetch = (url: string, init?: RequestInit) => Promise<Response>

type DesktopReply = { status: number; body: string }
/** The preload's two calls, as `window.openaflow` holds them. */
export type DesktopApi = {
  request(req: { method: string; path: string; body?: string }): Promise<DesktopReply>
  events(onEvent: (type: string, data: string) => void, onEnd: () => void): () => void
}

/** The page's session token, from the `openaflow-token` meta tag. The browser build only. */
export const pageToken = () => document.querySelector('meta[name="openaflow-token"]')?.getAttribute('content')

/** The preload's calls, or undefined in the browser build. */
export function desktopApi(win: unknown = globalThis.window): DesktopApi | undefined {
  if (typeof win !== 'object' || win === null) return undefined
  const bridge = (win as { openaflow?: unknown }).openaflow
  if (typeof bridge !== 'object' || bridge === null) return undefined
  const { request, events } = bridge as { request?: unknown; events?: unknown }
  if (typeof request !== 'function' || typeof events !== 'function') return undefined
  return {
    request: (req) => (request as DesktopApi['request']).call(bridge, req),
    events: (onEvent, onEnd) => (events as DesktopApi['events']).call(bridge, onEvent, onEnd),
  }
}

/** A status that can't have a body in a `Response`. */
const NO_BODY = new Set([101, 103, 204, 205, 304])

const aborted = () => new DOMException('The request was aborted', 'AbortError')

/** A fetch over the preload's request. Only the method, the path, and a string body cross; the preload adds the rest. */
function viaPreload(api: DesktopApi): ApiFetch {
  return async (url, init = {}) => {
    const signal = init.signal ?? undefined
    if (signal?.aborted) throw aborted()
    const body = typeof init.body === 'string' ? init.body : undefined
    const reply = api.request({ method: (init.method ?? 'GET').toUpperCase(), path: url, ...(body === undefined ? {} : { body }) })
    // An AbortSignal can't cross to the preload: an abort ends the page's wait, and the answer is dropped.
    const answer = signal
      ? await Promise.race([reply, new Promise<never>((_, reject) => signal.addEventListener('abort', () => reject(aborted()), { once: true }))])
      : await reply
    return new Response(NO_BODY.has(answer.status) ? null : answer.body, { status: answer.status })
  }
}

/** A fetch that adds `token` to each request's headers. The page's own callers pass headers as a plain object. */
function withToken(fetchFn: typeof fetch, token: () => string | null | undefined): ApiFetch {
  return (url, init = {}) => fetchFn(url, { ...init, headers: { ...(init.headers as Record<string, string> | undefined), 'X-OpenAFlow-Token': token() ?? '' } })
}

export type TransportDeps = {
  /** Tests: the fetch to send with. With it, or with `token`, the browser path runs. */
  fetch?: typeof fetch
  /** Tests: the session token; by default the page's token meta, read on each call. */
  token?: () => string | null | undefined
  /** Where `window.openaflow` is looked for; by default the page's window. */
  page?: unknown
}

/**
 * The fetch for an action or a guarded read. Desktop: through the preload, with no token here. Browser: with the meta
 * token, read on each call. Undefined: a browser page with no token, so nothing is sent.
 */
export function apiFetch(deps: TransportDeps = {}): ApiFetch | undefined {
  if (deps.fetch === undefined && deps.token === undefined) {
    const api = desktopApi(deps.page)
    if (api) return viaPreload(api)
  }
  const token = deps.token ?? pageToken
  const first = token()
  if (!first) return undefined
  // The first read decides; each call reads again, so a reloaded token is used.
  return withToken(deps.fetch ?? ((url, init) => fetch(url, init)), () => token() ?? first)
}

/** The fetch for a read that dev leaves open (the timeline): the API fetch, else a plain one. */
export function readFetch(page: unknown = globalThis.window): ApiFetch {
  return apiFetch({ page }) ?? ((url, init) => fetch(url, init))
}

/** The live event stream: the preload's in the desktop app, else an EventSource. */
export function eventSource(page: unknown = globalThis.window): () => StreamSource {
  const api = desktopApi(page)
  if (!api) return () => new EventSource('/api/events')
  return () => {
    const listeners = new Map<string, ((ev: { data?: unknown }) => void)[]>()
    const emit = (type: string, ev: { data?: unknown }) => {
      for (const fn of listeners.get(type) ?? []) fn(ev)
    }
    let closed = false
    const stop = api.events(
      (type, data) => {
        if (!closed) emit(type, { data })
      },
      () => {
        if (!closed) emit('error', {})
      },
    )
    return {
      addEventListener(type, fn) {
        listeners.set(type, [...(listeners.get(type) ?? []), fn])
      },
      close() {
        closed = true
        stop()
      },
    }
  }
}
