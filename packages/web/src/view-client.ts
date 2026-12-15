// The viewer's view links (file-viewer §2): POST /api/view with the page's token gives a 32-hex id that the frame's
// `/view/<id>/…` address uses. One ask per repo and state folder for the page's life; a failure is not kept, so
// Try again asks again. Every failure comes back as words, never as a throw; the exact cause goes to the console.

import { RELOAD, type ActionDeps } from './actions-client.ts'
import { apiFetch } from './api-transport.ts'
import { noToken, staleToken } from './reload-flag.ts'

/** Any failure a retry can fix (§11). Short and warm, with no period at the end (DESIGN.md). */
export const OPEN_FAILED = "Couldn't open this file. Please try again"
/** The ask's limit: with no answer by then, Try again. */
export const LINK_LIMIT_MS = 15_000

/** A view id as the server makes it: 16 random bytes in lowercase hex. Nothing else goes into a frame's address. */
export const VIEW_ID = /^[0-9a-f]{32}$/

/** `reload`: the page's token is stale or missing, so only a page reload helps. */
export type ViewLink = { ok: true; id: string } | { ok: false; message: string; reload?: true }

const failed = (cause: string): ViewLink => {
  console.warn(`openaflow: no view link: ${cause}`)
  return { ok: false, message: OPEN_FAILED }
}

const errorWord = (text: string): unknown => {
  try {
    return (JSON.parse(text) as { error?: unknown } | null)?.error
  } catch {
    return undefined
  }
}

async function ask(repoId: string, stateDir: string, deps: ActionDeps): Promise<ViewLink> {
  const send = apiFetch(deps)
  if (!send) {
    noToken(deps.flag)
    return { ok: false, message: RELOAD, reload: true }
  }
  const stop = new AbortController()
  const timer = setTimeout(() => stop.abort(), LINK_LIMIT_MS)
  let res: Response
  let text: string
  try {
    res = await send('/api/view', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      // Exactly these two keys: the route answers 400 to any other.
      body: JSON.stringify({ repoId, stateDir }),
      signal: stop.signal,
    })
    text = await res.text()
  } catch (e) {
    return failed(stop.signal.aborted ? `no answer in ${LINK_LIMIT_MS} ms` : String(e))
  } finally {
    clearTimeout(timer)
  }
  if (staleToken(res.status, errorWord(text), deps.flag)) {
    console.warn('openaflow: no view link: HTTP 403 bad token')
    return { ok: false, message: RELOAD, reload: true }
  }
  if (res.status !== 200) return failed(`HTTP ${res.status} ${text.slice(0, 200)}`)
  let id: unknown
  try {
    id = (JSON.parse(text) as { id?: unknown } | null)?.id
  } catch {
    return failed('the answer is not JSON')
  }
  return typeof id === 'string' && VIEW_ID.test(id) ? { ok: true, id } : failed('the answer has no view id')
}

/** The page's link asker. Asks for the same repo and folder share one request and its id; a failure is dropped. */
export function createViewLinks(deps: ActionDeps = {}): (repoId: string, stateDir: string) => Promise<ViewLink> {
  const kept = new Map<string, Promise<ViewLink>>()
  return (repoId, stateDir) => {
    const key = JSON.stringify([repoId, stateDir])
    const known = kept.get(key)
    if (known) return known
    const asked = ask(repoId, stateDir, deps).then((link) => {
      if (!link.ok) kept.delete(key)
      return link
    })
    kept.set(key, asked)
    return asked
  }
}

/** The page's own asker, kept for the page's life. */
export const viewLink = createViewLinks()
