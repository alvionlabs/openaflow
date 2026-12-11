// Which run and view the page shows, from the URL hash:
//   #/<repoId>                        a repo's plan-less run (idle, unsupported, or error)
//   #/<repoId>/<plan>                 a run's pipeline (screen 1)
//   #/<repoId>/<plan>/board           its wave board (screen 2)
//   #/<repoId>/<plan>/board/<code>    the board with slice <code> open (screen 3)
//   #/<repoId>/task-<slug>            a one-off run's pipeline and agent log (it has no wave board);
//                                     an older /pod:fix run's is #/<repoId>/fix-<slug>
//   #/<repoId>/task-<slug>/agent/<id> the same, with that engineer's view open
//   #settings                         the settings page beside the sidebar, with no run selected
// A hash that names no run falls back to the first run's pipeline; no runs means
// none, with an empty hash. `resolveSelection` also returns the hash that names what it picked, so the
// page can put it in the URL and a vanished run's hash doesn't come back to life.

import { LIVE_TICK_MS, type RunSummary } from '@openaflow/model'

// The tick lives in the model, so the desktop shell's toast check keeps the page's pace.
export { LIVE_TICK_MS }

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

export type Selection = {
  run: RunSummary | undefined
  view: View
  slice: string | undefined
  agent?: string | undefined
  hash: string | undefined
  /** `#settings`: the settings page in the main column, with no run selected. */
  settings?: true
}

/** The settings page's hash (settings §8). No slash, so `parseHash` never reads it as a repo. */
export const SETTINGS_HASH = '#settings'

/** Where Back on the settings page goes: the hash the page had before `#settings`, or none. */
export const backHash = (back: string | undefined): string => back ?? ''

/** Where a finished remove or forget moves the page: nowhere while the settings page is open, since it shows no run. */
export function moveAfterRemoval(go: string | undefined, onSettings: boolean): string | undefined {
  return onSettings ? undefined : go
}

/** The Back target after the hash moves `from` → `to`: kept while the page stays on `#settings`, dropped when it leaves. */
export function nextBack(back: string | undefined, from: string, to: string): string | undefined {
  if (to !== SETTINGS_HASH) return undefined
  return from === SETTINGS_HASH ? back : from
}

/**
 * The run, view, and open slice or agent a hash names, corrected: an unknown run → the
 * `fallback` hash's run when it names one, else the first run's pipeline; a plan-less run → its pipeline; a fix run never gets the board, and
 * a plan run never the agent view; a slice that `slicesOf(run)` doesn't list → the board
 * with none open; an agent that `agentsOf(run)` doesn't list → the pipeline. Without
 * `slicesOf` or `agentsOf`, a slice or agent is kept as named.
 */
export function resolveSelection(
  runs: RunSummary[],
  hash: string,
  slicesOf?: (run: RunSummary) => string[],
  agentsOf?: (run: RunSummary) => string[],
  fallback?: string,
): Selection {
  // The settings page selects no run and asks for no hash, so nothing rewrites `#settings`.
  if (hash === SETTINGS_HASH) return { run: undefined, view: 'pipeline', slice: undefined, hash: undefined, settings: true }
  const key = parseHash(hash)
  const named = key && runs.find((r) => r.repoId === key.repoId && r.plan === key.plan)
  // A run that vanished (its repo was just removed) goes to `fallback`, the run the remove planned, when it names one.
  const back = fallback === undefined ? undefined : parseHash(fallback)
  const run = named ?? (back && runs.find((r) => r.repoId === back.repoId && r.plan === back.plan)) ?? runs[0]
  // No runs: an empty hash, so a removed run's hash leaves the URL.
  if (!run) return { run: undefined, view: 'pipeline', slice: undefined, hash: '' }
  const fix = run.fix !== undefined
  const asked = named && key.view === 'agent' && fix ? key.agent : undefined
  const agent = asked !== undefined && (!agentsOf || agentsOf(run).includes(asked)) ? asked : undefined
  const board = named && key.view === 'board' && run.plan !== undefined && !fix
  const view: View = agent !== undefined ? 'agent' : board ? 'board' : 'pipeline'
  const wanted = view === 'board' ? key?.slice : undefined
  const slice = wanted !== undefined && (!slicesOf || slicesOf(run).includes(wanted)) ? wanted : undefined
  return { run, view, slice, agent, hash: hashFor(run, view, view === 'agent' ? agent : slice) }
}

type RepoRef = { id: string; path: string }

/** Adds each repo's id and path to `known`, which `followRepoId` reads. */
export function rememberRepoPaths(known: Map<string, string>, repos: readonly RepoRef[]): void {
  for (const r of repos) known.set(r.id, r.path)
}

/**
 * A repo's id changes when a clash with another repo forms or ends. A hash under an id no repo has now moves
 * to the id of the repo that last had it, found by path, so the page stays on that repo. Any other hash stays.
 */
export function followRepoId(hash: string, known: ReadonlyMap<string, string>, repos: readonly RepoRef[]): string {
  const key = parseHash(hash)
  if (!key || repos.some((r) => r.id === key.repoId)) return hash
  const moved = repos.find((r) => r.path === known.get(key.repoId))
  return moved ? hash.replace(/^#\/[^/]+/, () => `#/${enc(moved.id)}`) : hash
}

/** Calls `onNow` with the time every `every` ms until the returned stop is called. */
export function startClock(onNow: (now: number) => void, every = LIVE_TICK_MS): () => void {
  const id = setInterval(() => onNow(Date.now()), every)
  return () => clearInterval(id)
}
