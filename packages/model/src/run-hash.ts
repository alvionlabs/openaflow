// A run's place in the page's URL hash, and the hash read back: `#/<repoId>`, `#/<repoId>/<plan>`, then
// `/board`, `/board/<code>`, or (a one-off run only) `/agent/<id>`. The web page routes by it, and the desktop shell's
// toasts open a run by it, so both build the same hash.

import type { RunSummary } from './runs.ts'

export type View = 'pipeline' | 'board' | 'agent'
export type RouteKey = { repoId: string; plan?: string; view: View; slice?: string; agent?: string }

const enc = encodeURIComponent

/**
 * The hash for a run's view. A plan-less run only has its pipeline; a slice (`id`) only
 * opens on a plan's board; an agent (`id`) only opens on a fix run.
 */
export function hashFor(r: Pick<RunSummary, 'repoId' | 'plan' | 'fix'>, view: View = 'pipeline', id?: string): string {
  const base = `#/${enc(r.repoId)}`
  if (r.plan === undefined) return base
  const run = `${base}/${enc(r.plan)}`
  if (view === 'agent') return r.fix !== undefined && id !== undefined ? `${run}/agent/${enc(id)}` : run
  if (view !== 'board' || r.fix !== undefined) return run
  return id === undefined ? `${run}/board` : `${run}/board/${enc(id)}`
}

export function parseHash(hash: string): RouteKey | undefined {
  const m = /^#\/([^/]+)(?:\/([^/]+)(?:\/(board)(?:\/([^/]+))?|\/(agent)\/([^/]+))?)?$/.exec(hash)
  if (!m) return undefined
  try {
    const view: View = m[3] !== undefined ? 'board' : m[5] !== undefined ? 'agent' : 'pipeline'
    const key: RouteKey = { repoId: decodeURIComponent(m[1]!), view }
    if (m[2] !== undefined) key.plan = decodeURIComponent(m[2])
    if (m[4] !== undefined) key.slice = decodeURIComponent(m[4])
    if (m[6] !== undefined) key.agent = decodeURIComponent(m[6])
    return key
  } catch {
    return undefined
  }
}
