// Sends one action to the API with the session token. In the desktop app the preload adds it, and the page never
// holds it; in the browser build the page's <meta name="openaflow-token"> gives it (api-transport.ts). The API checks
// it on every /api/actions/ route. Every failure comes back as words a person can act on, never as a throw.

import type { ResumeSessionResult } from '@openaflow/model'
import { apiFetch, type TransportDeps } from './api-transport.ts'
import { noToken, staleToken, type ReloadFlag } from './reload-flag.ts'

export type ActionReply<T> = { ok: true; data: T } | { ok: false; status: number; message: string }

export type ActionDeps = TransportDeps & {
  /** The flag a stale or missing token sets; by default the page's (reload-flag.ts). */
  flag?: ReloadFlag
  /** Ends the request, for a time limit. */
  signal?: AbortSignal
}

/**
 * A stale or missing token: every failed action's short line, the words for both causes. Screens show the client's
 * message as it came, so these are the screen's words; the Reload banner (reload-flag.ts) says why and has the button.
 * Short and warm, with no period at the end (DESIGN.md, "Forms and errors").
 */
export const RELOAD = 'Reload, then try again'
/** No token on the page. */
export const NEED_RELOAD = RELOAD
/** A token from before an API restart (`403 bad token`). */
export const RESTARTED = RELOAD
export const UNREACHABLE = "Can't reach the board."

/**
 * POST `/api/actions/<path>` with `body` as JSON. `path` is the action's name
 * under /api/actions, such as `merge-preview` (no leading slash).
 */
export async function postAction<T>(path: string, body: object, deps: ActionDeps = {}): Promise<ActionReply<T>> {
  const send = apiFetch(deps)
  if (!send) {
    noToken(deps.flag)
    return { ok: false, status: 0, message: NEED_RELOAD }
  }
  let res: Response
  try {
    res = await send(`/api/actions/${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      ...(deps.signal ? { signal: deps.signal } : {}),
    })
  } catch {
    return { ok: false, status: 0, message: UNREACHABLE }
  }
  let text = ''
  try {
    text = await res.text()
  } catch {
    // An unreadable body reads like an empty one.
  }
  // The Vite proxy answers 502 with no body when the API isn't running.
  if (res.status === 502 && text.trim() === '') return { ok: false, status: 502, message: UNREACHABLE }
  let data: unknown
  let parsed = true
  try {
    data = JSON.parse(text)
  } catch {
    parsed = false
  }
  if (res.ok && parsed) return { ok: true, data: data as T }
  const error = parsed && typeof data === 'object' && data !== null ? (data as { error?: unknown }).error : undefined
  if (staleToken(res.status, error, deps.flag)) return { ok: false, status: 403, message: RESTARTED }
  const message = typeof error === 'string' && error.trim() !== '' ? error : `HTTP ${res.status}`
  return { ok: false, status: res.status, message }
}

/** Resume (session-life §5): starts a stopped hosted session's Claude session again, in a new terminal. */
export type ResumeSessionInput = { repoId: string; marker: string; cols?: number; rows?: number }

export const resumeSession = (input: ResumeSessionInput, deps: ActionDeps = {}): Promise<ActionReply<ResumeSessionResult>> =>
  postAction<ResumeSessionResult>('resume-session', input, deps)

/** A record's marker: a UUID. Nothing else goes into the screen route's path. */
const MARKER = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * A stopped session's saved screen (session-life §5): `GET /api/sessions/<marker>/screen` with the page's token. The
 * text, or undefined for anything else (no screen, no token, no such route, the network down): the bar then stands
 * alone, with no error. The text is never logged.
 */
export async function savedScreen(marker: string, deps: ActionDeps = {}): Promise<string | undefined> {
  const send = apiFetch(deps)
  if (!send || !MARKER.test(marker)) return undefined
  try {
    const res = await send(`/api/sessions/${marker}/screen`, { method: 'GET' })
    if (res.status === 403) staleToken(403, ((await res.json().catch(() => null)) as { error?: unknown } | null)?.error, deps.flag)
    if (res.status !== 200) return undefined
    const data = (await res.json()) as { text?: unknown } | null
    return typeof data?.text === 'string' ? data.text : undefined
  } catch {
    return undefined
  }
}
