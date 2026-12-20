// A run's place in the page's URL hash, and the hash read back: `#/<repoId>`, `#/<repoId>/<plan>`, then
// `/board`, `/board/<code>`, (a one-off run only) `/agent/<id>`, or (a plan run only) `/file/<path>` for the viewer. The web page routes by it, and the desktop shell's
// toasts open a run by it, so both build the same hash.

import type { RunSummary } from './runs.ts'

export type View = 'pipeline' | 'board' | 'agent' | 'file'
/** `file`: a state file's path inside the plan's state folder (`reports/x.html`), for the viewer. */
export type RouteKey = { repoId: string; plan?: string; view: View; slice?: string; agent?: string; file?: string }

const enc = encodeURIComponent

/**
 * The hash for a run's view. A plan-less run only has its pipeline; a slice (`id`) only
 * opens on a plan's board; an agent (`id`) only opens on a fix run; a file (`id`, its path) only on a plan run.
 * The file's whole path is one encoded segment.
 */
export function hashFor(r: Pick<RunSummary, 'repoId' | 'plan' | 'fix'>, view: View = 'pipeline', id?: string): string {
  const base = `#/${enc(r.repoId)}`
  if (r.plan === undefined) return base
  const run = `${base}/${enc(r.plan)}`
  if (view === 'agent') return r.fix !== undefined && id !== undefined ? `${run}/agent/${enc(id)}` : run
  if (view === 'file') return r.fix === undefined && id ? `${run}/file/${enc(id)}` : run
  if (view !== 'board' || r.fix !== undefined) return run
  return id === undefined ? `${run}/board` : `${run}/board/${enc(id)}`
}

export function parseHash(hash: string): RouteKey | undefined {
  const m = /^#\/([^/]+)(?:\/([^/]+)(?:\/(board)(?:\/([^/]+))?|\/(agent)\/([^/]+)|\/(file)\/([^/]+))?)?$/.exec(hash)
  if (!m) return undefined
  try {
    const view: View = m[3] !== undefined ? 'board' : m[5] !== undefined ? 'agent' : m[7] !== undefined ? 'file' : 'pipeline'
    const key: RouteKey = { repoId: decodeURIComponent(m[1]!), view }
    if (m[2] !== undefined) key.plan = decodeURIComponent(m[2])
    if (m[4] !== undefined) key.slice = decodeURIComponent(m[4])
    if (m[6] !== undefined) key.agent = decodeURIComponent(m[6])
    if (m[8] !== undefined) key.file = decodeURIComponent(m[8])
    return key
  } catch {
    return undefined
  }
}
