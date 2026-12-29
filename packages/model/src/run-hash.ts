// A run's place in the page's URL hash, and the hash read back: `#/<repoId>`, `#/<repoId>/<plan>`, then
// `/board`, `/board/<code>`, (a one-off run only) `/agent/<id>`, or (a plan run only) `/file/<path>` for the viewer. The web page routes by it, and the desktop shell's
// toasts open a run by it, so both build the same hash.
// A saved run with no plan yet is `#/<repoId>/run/<id>`. That form also names the run after it got a plan, or was folded into another.

import type { RunSummary } from './runs.ts'

export type View = 'pipeline' | 'board' | 'agent' | 'file'
/** `file`: a state file's path inside the plan's state folder (`reports/x.html`), for the viewer. */
/** `id`: a saved run's, from the `run/<id>` form; then there is no `plan`, and `RunSummary.id` or `was` has it. */
export type RouteKey = { repoId: string; plan?: string; id?: string; view: View; slice?: string; agent?: string; file?: string }

const enc = encodeURIComponent

/** Only a UUID counts after `run/`, so a plan named `run` keeps its own hashes. */
const SAVED_RUN = /^#\/([^/]+)\/run\/([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/

/**
 * The hash for a run's view. A run with no plan yet goes by its `id`. It and a repo row only have the pipeline; a slice (`id`) only
 * opens on a plan's board; an agent (`id`) only opens on a fix run; a file (`id`, its path) only on a plan run.
 * The file's whole path is one encoded segment.
 */
export function hashFor(r: Pick<RunSummary, 'repoId' | 'plan' | 'fix' | 'id'>, view: View = 'pipeline', id?: string): string {
  const base = `#/${enc(r.repoId)}`
  if (r.plan === undefined) return r.id === undefined ? base : `${base}/run/${enc(r.id)}`
  const run = `${base}/${enc(r.plan)}`
  if (view === 'agent') return r.fix !== undefined && id !== undefined ? `${run}/agent/${enc(id)}` : run
  if (view === 'file') return r.fix === undefined && id ? `${run}/file/${enc(id)}` : run
  if (view !== 'board' || r.fix !== undefined) return run
  return id === undefined ? `${run}/board` : `${run}/board/${enc(id)}`
}

export function parseHash(hash: string): RouteKey | undefined {
  const saved = SAVED_RUN.exec(hash)
  const m = saved ?? /^#\/([^/]+)(?:\/([^/]+)(?:\/(board)(?:\/([^/]+))?|\/(agent)\/([^/]+)|\/(file)\/([^/]+))?)?$/.exec(hash)
  if (!m) return undefined
  try {
    if (saved) return { repoId: decodeURIComponent(m[1]!), id: m[2]!, view: 'pipeline' }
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
