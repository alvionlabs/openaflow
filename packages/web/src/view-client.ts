// The viewer's view links (file-viewer §2): POST /api/view with the page's token gives a 32-hex id that the frame's
// `/view/<id>/…` address uses. One ask per repo and state folder until the API restarts; a failure is not kept, so
// Try again asks again. A restart ends every id, so the page forgets them when the Board stream is lost and again
// when it comes back (`dropsLinks`). The stream also reports a loss when a health check names another server start
// (board-stream.ts). Every failure comes back as words, never as a throw; the exact cause goes to the console.

import { RELOAD, type ActionDeps } from './actions-client.ts'
import { apiFetch } from './api-transport.ts'
import type { StreamState } from './board-stream.ts'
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

/** The link asker; `forget` drops every kept id, so the next ask for each pair goes to the server again. */
export type ViewLinks = ((repoId: string, stateDir: string) => Promise<ViewLink>) & { forget(): void }

/**
 * Whether a Board stream change can mean the API restarted, so the kept ids may be dead: the stream is lost (the
 * server can be back before the stream is), or it is live again after a loss. The first connect is not a restart.
 */
export const dropsLinks = (prev: StreamState, next: StreamState): boolean => prev !== next && (next === 'lost' || prev === 'lost')

/** A Board stream state handler: on `dropsLinks` it forgets the kept ids, then calls `onDrop`. Starts at `connecting`. */
export function linkDropper(links: Pick<ViewLinks, 'forget'>, onDrop: () => void): (next: StreamState) => void {
  let last: StreamState = 'connecting'
  return (next) => {
    const drop = dropsLinks(last, next)
    last = next
    if (!drop) return
    links.forget()
    onDrop()
  }
}

/** The page's link asker. Asks for the same repo and folder share one request and its id; a failure is dropped. */
export function createViewLinks(deps: ActionDeps = {}): ViewLinks {
  const kept = new Map<string, Promise<ViewLink>>()
  const asker = (repoId: string, stateDir: string) => {
    const key = JSON.stringify([repoId, stateDir])
    const known = kept.get(key)
    if (known) return known
    const asked: Promise<ViewLink> = ask(repoId, stateDir, deps).then((link) => {
      // Only this ask's own entry: after a forget, the key can hold a newer ask.
      if (!link.ok && kept.get(key) === asked) kept.delete(key)
      return link
    })
    kept.set(key, asked)
    return asked
  }
  return Object.assign(asker, { forget: () => kept.clear() })
}

/** The page's own asker, kept for the page's life; App forgets its ids on `dropsLinks`. */
export const viewLink = createViewLinks()
