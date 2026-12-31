// Which run and view the page shows, from the URL hash:
//   #/<repoId>                        a repo's own page: its session that is in no saved run, and the notes for the whole repo
//   #/<repoId>/run/<id>               a saved run with no plan yet. It opens the run also once it has a plan or was folded into
//                                     another one, and the page then puts that run's own form in the URL
//   #/<repoId>/<plan>                 a run's pipeline (screen 1)
//   #/<repoId>/<plan>/board           its wave board (screen 2)
//   #/<repoId>/<plan>/board/<code>    the board with slice <code> open (screen 3)
//   #/<repoId>/task-<slug>            a one-off run's pipeline and agent log (it has no wave board);
//                                     an older /pod:fix run's is #/<repoId>/fix-<slug>
//   #/<repoId>/task-<slug>/agent/<id> the same, with that engineer's view open
//   #/<repoId>/<plan>/file/<path>     the viewer on one of the run's state files, full window. Never rewritten: the
//                                     viewer itself says when the run or the file is gone.
//   #settings                         the settings page beside the sidebar, with no run selected
//   #new/<repoId>                     the New session page for that repo, with no run selected; #new names none
//   #archive                          the Archive, with no run selected
//   #archive/<id>                     one archived run. The `run/<id>` form of an archived run goes here
// A hash that names no run falls back to the page of its repo, else to the first run's pipeline; no runs means
// none, with an empty hash. `resolveSelection` also returns the hash that names what it picked, so the
// page can put it in the URL and a vanished run's hash doesn't come back to life.

import { hashFor, isRepoRow, LIVE_TICK_MS, nextSilentAt, parseHash, type ArchivedRun, type Board, type RouteKey, type RunSummary, type View } from '@openaflow/model'
import { archiveHash, findArchived, parseArchive } from './screens/archive/archive-view.ts'

// The tick and the hash form live in the model, so the desktop shell keeps the page's pace and opens its runs.
export { hashFor, LIVE_TICK_MS, parseHash }
export type { RouteKey, View } from '@openaflow/model'

const enc = encodeURIComponent

export type Selection = {
  run: RunSummary | undefined
  view: View
  slice: string | undefined
  agent?: string | undefined
  hash: string | undefined
  /** `#settings`: the settings page in the main column, with no run selected. */
  settings?: true
  /** `#new` and `#new/<repoId>`: the New session page in the main column, with no run selected. The repo can be gone. */
  newSession?: { repoId?: string }
  /** `#archive` and `#archive/<id>`: the Archive in the main column, with no run selected. */
  archive?: { id?: string }
  /** The `file` view's path inside the plan's state folder (`reports/x.html`). */
  file?: string
}

/** Whether a hash's key names this run. An `id` names its run for good, also after the run got a plan or was folded into another one. */
export function namesRun(key: RouteKey | undefined, run: RunSummary | undefined): boolean {
  if (!key || !run || run.repoId !== key.repoId) return false
  if (key.id !== undefined) return run.id === key.id || run.was?.includes(key.id) === true
  return key.plan === undefined ? isRepoRow(run) : run.plan === key.plan
}

/** Whether `next` is the run that `prev` was on an earlier Board: it got a plan since, or was folded into another run. */
export const sameRun = (prev: RunSummary, next: RunSummary): boolean =>
  hashFor(prev) === hashFor(next) || (prev.id !== undefined && (prev.id === next.id || next.was?.includes(prev.id) === true))

/** The settings page's hash (settings §8). No slash, so `parseHash` never reads it as a repo. */
export const SETTINGS_HASH = '#settings'

/** The New session page's hash, for a repo or for none. No slash after the `#`, so `parseHash` never reads it as a repo. */
export const newSessionHash = (repoId?: string): string => (repoId === undefined ? '#new' : `#new/${enc(repoId)}`)

/** What a New session hash names; undefined for any other hash. A repo id that can't be read counts as none. */
export function parseNewSession(hash: string): { repoId?: string } | undefined {
  const m = /^#new(?:\/([^/]+))?$/.exec(hash)
  if (!m) return undefined
  try {
    return m[1] === undefined ? {} : { repoId: decodeURIComponent(m[1]) }
  } catch {
    return {}
  }
}

/** Where Back on the settings page goes: the hash the page had before `#settings`, or none. */
export const backHash = (back: string | undefined): string => back ?? ''

/** Where a finished remove or archive moves the page: nowhere while a page that shows no run is open (settings, New session, the Archive). */
export function moveAfterRemoval(go: string | undefined, showsNoRun: boolean): string | undefined {
  return showsNoRun ? undefined : go
}

/** The Back target after the hash moves `from` → `to`: kept while the page stays on `#settings`, dropped when it leaves. */
export function nextBack(back: string | undefined, from: string, to: string): string | undefined {
  if (to !== SETTINGS_HASH) return undefined
  return from === SETTINGS_HASH ? back : from
}

/**
 * The run, view, and open slice or agent a hash names, corrected: an unknown run → the
 * `fallback` hash's run when it names one, else its repo's own page, else the first run's pipeline; a plan-less run → its pipeline; a fix run never gets the board, and
 * a plan run never the agent view; a slice that `slicesOf(run)` doesn't list → the board
 * with none open; an agent that `agentsOf(run)` doesn't list → the pipeline. Without
 * `slicesOf` or `agentsOf`, a slice or agent is kept as named. A `run/<id>` hash of a run in `archived` goes to its
 * Archive page.
 */
export function resolveSelection(
  runs: RunSummary[],
  hash: string,
  slicesOf?: (run: RunSummary) => string[],
  agentsOf?: (run: RunSummary) => string[],
  fallback?: string,
  archived?: readonly ArchivedRun[],
): Selection {
  // The settings page selects no run and asks for no hash, so nothing rewrites `#settings`.
  if (hash === SETTINGS_HASH) return { run: undefined, view: 'pipeline', slice: undefined, hash: undefined, settings: true }
  // The New session page selects none either. It keeps its own hash, which `followRepoId` moved to the repo's id now.
  const newSession = parseNewSession(hash)
  if (newSession) return { run: undefined, view: 'pipeline', slice: undefined, hash, newSession }
  const archive = parseArchive(hash)
  if (archive) return { run: undefined, view: 'pipeline', slice: undefined, hash, archive }
  const key = parseHash(hash)
  const named = key && runs.find((r) => namesRun(key, r))
  // The viewer: the named run or none, never another, and no hash, so nothing rewrites a `file` hash.
  if (key?.view === 'file' && key.file !== undefined) return { run: named, view: 'file', slice: undefined, file: key.file, hash: undefined }
  // A run that vanished (its repo was just removed) goes to `fallback`, the run the remove planned, when it names one.
  const back = fallback === undefined ? undefined : parseHash(fallback)
  const planned = back && runs.find((r) => namesRun(back, r))
  const gone = !named && !planned && key?.id !== undefined ? findArchived(archived, key.id) : undefined
  if (gone) return { run: undefined, view: 'pipeline', slice: undefined, hash: archiveHash(gone.id), archive: { id: gone.id } }
  const run = named ?? planned ?? (key && runs.find((r) => r.repoId === key.repoId && isRepoRow(r))) ?? runs[0]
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
  const repoId = parseHash(hash)?.repoId ?? parseNewSession(hash)?.repoId
  if (repoId === undefined || repos.some((r) => r.id === repoId)) return hash
  const moved = repos.find((r) => r.path === known.get(repoId))
  return moved ? hash.replace(/^#(new)?\/[^/]+/, (_, page = '') => `#${page}/${enc(moved.id)}`) : hash
}

/**
 * Calls `onNow` with the time at the moment that the next session with no signal reads as waiting (`nextSilentAt`), so the
 * page doesn't say "running" until the clock's next tick. Call it again with each new time. Answers a stop.
 */
export function wakeAtSilence(board: Board | undefined, now: number, onNow: (now: number) => void): () => void {
  const at = board && nextSilentAt(board, now)
  if (at === undefined) return () => {}
  // At most one tick of the clock: a start time far in the future, after a change of the system's time, waits for that.
  const id = setTimeout(() => onNow(Date.now()), Math.min(Math.max(0, at - Date.now()), LIVE_TICK_MS))
  return () => clearTimeout(id)
}

/** Calls `onNow` with the time every `every` ms until the returned stop is called. */
export function startClock(onNow: (now: number) => void, every = LIVE_TICK_MS): () => void {
  const id = setInterval(() => onNow(Date.now()), every)
  return () => clearInterval(id)
}
