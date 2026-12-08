// The page's way to the API in the desktop app. The server sends its session token to main over their private link
// (the ready message). Main gives it only to the app window's main frame on the server's origin. The preload asks for it
// at each request and adds it itself, so the page's own script never holds it. The ipcMain glue is api-bridge-main.ts;
// the preload's is preload-main.ts. The rules are in pod-docs/feature-details/desktop.md (Token flow).

import { sseParser, TOKEN_HEADER } from './board-stream.ts'
import { senderAllowed, type BridgeCaller } from './folder-bridge.ts'

/** Preload → main: the current session token. */
export const API_TOKEN_CHANNEL = 'openaflow:api-token'

export type TokenReply = { token: string } | { error: 'forbidden' | 'not ready' }

/** Main's side: the token, for the app window's main frame on the server's origin only. */
export function createTokenGate<W>(o: {
  /** The current server's token, or undefined before its ready and between servers. */
  token(): string | undefined
  /** The server's origin, or undefined before the server is ready. */
  origin(): string | undefined
  /** The app window, or undefined when it is closed. */
  appWindow(): W | undefined
}): { answer(caller: BridgeCaller<W>): TokenReply } {
  return {
    answer(caller) {
      if (!senderAllowed(caller, o.origin(), o.appWindow())) return { error: 'forbidden' }
      const token = o.token()
      return token === undefined ? { error: 'not ready' } : { token }
    },
  }
}

/** The preload's side: the token, or a rejection with `forbidden` or `not ready`. */
export function readTokenReply(reply: unknown): string {
  if (typeof reply === 'object' && reply !== null) {
    const { token, error } = reply as { token?: unknown; error?: unknown }
    if (typeof token === 'string' && token !== '') return token
    if (error === 'forbidden') throw new Error('forbidden')
  }
  throw new Error('not ready')
}

/** One request, as the page asks for it. `body` only with POST; it is sent as JSON. */
export type PageRequest = { method?: 'GET' | 'POST'; path: string; body?: string }
export type PageReply = { status: number; body: string }

/** What `window.openaflow` gives the page: a request and the event stream, never the token. */
export type PageApi = {
  /** Rejects with `bad request`, `forbidden`, `not ready`, or `unreachable`. */
  request(req: unknown): Promise<PageReply>
  /** Calls `onEvent` for each server-sent event, and `onEnd` once when the stream ends by itself. Returns the stop. */
  events(onEvent: (type: string, data: string) => void, onEnd: () => void): () => void
}

/**
 * The URL for a page path, or undefined. Only a path under `/api/` on the page's own origin, with no `..` part and no
 * backslash: the token goes nowhere else.
 */
function apiUrl(origin: string, path: unknown): string | undefined {
  if (typeof path !== 'string' || !path.startsWith('/api/') || path.includes('\\')) return undefined
  let url: URL
  try {
    url = new URL(path, origin)
  } catch {
    return undefined
  }
  if (url.origin !== origin || !url.pathname.startsWith('/api/')) return undefined
  if (url.pathname.split('/').some((part) => part === '..' || part === '.' || /^%2e%2e$/i.test(part) || /^%2e$/i.test(part))) return undefined
  // A path the URL parser changed (dot parts, for one) isn't the path the page asked for.
  if (`${url.pathname}${url.search}` !== path) return undefined
  return url.href
}

function readRequest(origin: string, req: unknown): { url: string; method: 'GET' | 'POST'; body: string | undefined } {
  if (typeof req !== 'object' || req === null) throw new Error('bad request')
  const { method = 'GET', path, body } = req as { method?: unknown; path?: unknown; body?: unknown }
  const url = apiUrl(origin, path)
  if (url === undefined || (method !== 'GET' && method !== 'POST')) throw new Error('bad request')
  if (body !== undefined && (method !== 'POST' || typeof body !== 'string')) throw new Error('bad request')
  return { url, method, body }
}

/**
 * The preload's calls. `origin`: the page's own (`location.origin`). `token`: main's answer for this frame, asked at
 * each request and each stream, so a server restart never leaves a stale token here.
 */
export function createPageApi(o: { origin: string; token(): Promise<unknown>; fetch: typeof fetch }): PageApi {
  const tokenNow = async (): Promise<string> => {
    let reply: unknown
    try {
      reply = await o.token()
    } catch {
      // No handler yet, or a closed window.
      throw new Error('not ready')
    }
    return readTokenReply(reply)
  }

  return {
    async request(req) {
      const { url, method, body } = readRequest(o.origin, req)
      const token = await tokenNow()
      const headers: Record<string, string> = { [TOKEN_HEADER]: token }
      if (body !== undefined) headers['Content-Type'] = 'application/json'
      try {
        const res = await o.fetch(url, { method, headers, ...(body === undefined ? {} : { body }), cache: 'no-store', redirect: 'error' })
        return { status: res.status, body: await res.text() }
      } catch {
        // Never the fetch's own words: they could name the request.
        throw new Error('unreachable')
      }
    },

    events(onEvent, onEnd) {
      const controller = new AbortController()
      let stopped = false
      const read = async () => {
        const token = await tokenNow()
        const res = await o.fetch(`${o.origin}/api/events`, { headers: { [TOKEN_HEADER]: token }, signal: controller.signal, cache: 'no-store', redirect: 'error' })
        if (!res.ok || !res.body) return
        const reader = res.body.getReader()
        const decoder = new TextDecoder()
        const feed = sseParser((type, data) => {
          if (!stopped) onEvent(type, data)
        })
        for (;;) {
          const { done, value } = await reader.read()
          if (done || stopped) return
          feed(decoder.decode(value, { stream: true }))
        }
      }
      // Any end the page didn't ask for: once, so the page's own retry takes over.
      const ended = () => {
        if (stopped) return
        stopped = true
        controller.abort()
        onEnd()
      }
      read().then(ended, ended)
      return () => {
        stopped = true
        controller.abort()
      }
    },
  }
}
