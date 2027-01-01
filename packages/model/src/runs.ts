// The runs list: one row per live plan of a session started in OpenAFlow, across every repo on the board, with
// where it is and what state it's in, newest activity first.
// Pure. The rules and why are in .openaflow/workflows/claude-pod/state/feature-details/runs-and-pipeline.md.

import type { RunPr } from './archive.ts'
import type { Board, BoardRepo, HostedSession, PrStatus, SavedRun } from './board.ts'
import { branchPrs, fixRunAgents, fixRuns, goneRefs, hasBranchesLeft, mergedPr } from './fix-runs.ts'
import { planlessState, rowSessions, savedRun, sessionState, sessionView, shownSession, type SessionView } from './hosted.ts'
import { finalMerged, finalPr, handBackPr, hasRow, isDrafting, isRunning, pendingHandBack, planState, prByBranch } from './pipeline.ts'
import { SUPPORTED_DOCS_VERSION } from './formats.ts'
import type { PlanModel } from './run-model.ts'
import { planAgents, runAgents } from './run-agents.ts'
import { namesOf } from './run-parts.ts'
import { isRunStopped, runTurn } from './run-turn.ts'

export type RunState = 'blocked' | 'needs-you' | 'running' | 'idle' | 'unsupported' | 'error'

export type RunSummary = {
  repoId: string
  repo: string
  /** The plan slug; for a one-off run, its claim name `task-<slug>` or `fix-<slug>`, which names no plan. */
  plan?: string
  /** Set on a one-off run (/pod:task, or /pod:fix on older pod): its slug. `oneOffKind(plan)` gives which. */
  fix?: string
  title?: string
  /** Set on a saved run (`BoardRepo.saved`): its id. With no `plan`, the run has no plan yet. With neither, the row is the repo's own page. */
  id?: string
  /** The saved name, when the run has one. `runName` gives the name to show. */
  name?: string
  /** Who gave `name`. `text`: the user's text, until Claude's title or a rename takes its place. */
  nameFrom?: SavedRun['nameFrom']
  /** The ids of the runs that were folded into this one. Never empty. */
  was?: string[]
  /** Set on a saved run that finished: when. Its `state` is then always `idle`. */
  finishedAt?: number
  /** On a finished run: what was left behind, in plain words. */
  left?: string[]
  /** On a finished run: its PR. */
  pr?: RunPr
  /** On a finished run with more than one PR: all of them. */
  prs?: RunPr[]
  where: string
  state: RunState
  /** The run's own PR (a plan's final one, or the newest of several) merged, as gh says it, and no branch of the run has work left: its number. Whoever merged it, and whatever the session does. */
  merged?: number
  portBase?: number
  /** Set on an unsupported repo's row: why its docs can't be read (`unsupportedCase`), so its chip names the fix. */
  unsupported?: Unsupported
}

/**
 * Why a repo's docs can't be read, and so what fixes them. A set-up repo (`.openaflow/`) loads the app's own
 * workflow, so updating pod can't help it: `no-state` and `old-state` need `init`, and `newer-state` a newer app.
 * A repo without `.openaflow/` has pod-docs of another version (`old-pod`: update pod) or no workflow yet (`no-workflow`).
 */
export type Unsupported = 'no-state' | 'old-state' | 'newer-state' | 'old-pod' | 'no-workflow'

export function unsupportedCase(repo: Pick<BoardRepo, 'model'>): Unsupported {
  const { version } = repo.model.docs
  if (repo.model.openaflow) {
    if (version === undefined) return 'no-state'
    return version > SUPPORTED_DOCS_VERSION ? 'newer-state' : 'old-state'
  }
  return version === undefined ? 'no-workflow' : 'old-pod'
}

/** The row is the repo's own page, and no run. */
export const isRepoRow = (r: Pick<RunSummary, 'plan' | 'id'>): boolean => r.plan === undefined && r.id === undefined

const ACTIVE = new Set<RunState>(['blocked', 'needs-you', 'running'])

/**
 * Every run on the board, newest activity first (`runActivity`), then repo name, then plan slug. A saved run
 * with no plan yet is a run too. A row with no activity comes last. State doesn't order it, and `now` never does: one Board gives one order.
 */
export function listRuns(board: Board, now: number): RunSummary[] {
  const rows = board.repos.flatMap((repo) => repoRuns(repo, now).map((run) => ({ run, at: runActivity(repo, run) })))
  return rows.sort(byOrder).map((r) => r.run)
}

/**
 * Every row the page can open: the runs in `listRuns`' order, then each repo that has no row of its own there yet. So a
 * repo's own page (`isRepoRow`) is there once, whether the repo has runs or not. It holds the notes for the whole repo.
 */
export function listRows(board: Board, now: number): RunSummary[] {
  const runs = listRuns(board, now)
  const own = new Set(runs.filter(isRepoRow).map((r) => r.repoId))
  return [...runs, ...board.repos.filter((repo) => !own.has(repo.id)).map((repo) => repoRow(repo, now))]
}

/** How many runs are blocked, need you, or are running. */
export const activeRuns = (runs: RunSummary[]) => runs.filter((r) => ACTIVE.has(r.state)).length

/** The repo's own row, with no plan: why it can't be read, else its session that joins no run, else nothing to show. */
function repoRow(repo: BoardRepo, now: number): RunSummary {
  const base = { repoId: repo.id, repo: repo.name }
  if (repo.error !== undefined) return { ...base, where: repo.error || 'cannot read repo', state: 'error' }
  if (!repo.model.docs.supported) return { ...base, where: 'update pod', state: 'unsupported', unsupported: unsupportedCase(repo) }
  const unjoined = shownSession(rowSessions(repo, undefined, now))
  return unjoined ? { ...base, ...sessionRow(unjoined, now) } : { ...base, where: 'no active plan', state: 'idle' }
}

function repoRuns(repo: BoardRepo, now: number): RunSummary[] {
  const planless = planlessRuns(repo, now)
  const isUnreadable = repo.error !== undefined || !repo.model.docs.supported
  if (isUnreadable && !repo.refs) return [repoRow(repo, now), ...planless]
  const base = { repoId: repo.id, repo: repo.name }
  const runs = repo.model.plans.filter((p) => hasRow(repo, p, now)).map((p) => planRun(repo, p, now))
  runs.push(...fixRuns(repo, now).map((f) => ({ ...base, ...f })), ...goneRefs(repo).map((ref) => goneRun(repo, ref, now)))
  const raised = [...runs.map((run) => withSaved(repo, withMerged(repo, raiseForWaiting(repo, run, now)))), ...planless]
  if (isUnreadable || raised.length === 0 || rowSessions(repo, undefined, now).length > 0) raised.push(repoRow(repo, now))
  return raised
}

const SESSION_WHERE: Record<SessionView, string> = {
  starting: 'session · no plan yet',
  live: 'session · no plan yet',
  waiting: 'session · waiting for you',
  ended: 'session ended',
  stopped: 'session stopped',
}

/** What the repo's own row says of its shown session (terminal-tab §4). */
const sessionRow = (s: HostedSession, now: number): Pick<RunSummary, 'where' | 'state'> => ({ where: SESSION_WHERE[sessionView(s, now)], state: sessionState(s, now) })

const savedFields = ({ id, name, nameFrom, was }: SavedRun): Pick<RunSummary, 'id' | 'name' | 'nameFrom' | 'was'> => ({
  id,
  ...(name ? { name } : {}),
  ...(name && nameFrom ? { nameFrom } : {}),
  ...(was && was.length > 0 ? { was } : {}),
})

/** What only a finished run has. It stands still for good, whatever its session does. */
const finishedFields = ({ finishedAt, left, pr, prs }: SavedRun): Partial<RunSummary> =>
  finishedAt === undefined ? {} : { state: 'idle', where: 'finished', finishedAt, ...(left && left.length > 0 ? { left } : {}), ...(pr ? { pr } : {}), ...(prs ? { prs } : {}) }

/** A listed run with the fields of the saved run that has it as its `ref`. */
function withSaved(repo: BoardRepo, run: RunSummary): RunSummary {
  const saved = repo.saved?.find((r) => r.ref === run.plan)
  return saved ? { ...run, ...savedFields(saved), ...finishedFields(saved) } : run
}

/** The saved runs with no plan yet, also when no record of their sessions is left, or the repo's docs can't be read. */
function planlessRuns(repo: BoardRepo, now: number): RunSummary[] {
  return (repo.saved ?? []).filter((r) => r.ref === undefined).map((saved) => {
    const { session, state } = planlessState(repo, saved, now)
    // None of its own: another run has it now, and the state with it, or no record of it is left.
    return { repoId: repo.id, repo: repo.name, ...savedFields(saved), where: session ? SESSION_WHERE[sessionView(session, now)] : 'no plan yet', state }
  })
}

/** A run whose shown hosted session waits for you needs you, unless it is already blocked or needs you, or another of its sessions works. */
function raiseForWaiting(repo: BoardRepo, run: RunSummary, now: number): RunSummary {
  if (run.state !== 'idle' && run.state !== 'running') return run
  if (run.plan !== undefined && runTurn(repo, run.plan, now)?.state === 'working') return run
  const shown = shownSession(rowSessions(repo, run.plan, now))
  return shown && sessionView(shown, now) === 'waiting' ? { ...run, state: 'needs-you' } : run
}

/** The sidebar, the flow's status word, and the Next step card all read `merged` from here. */
function withMerged(repo: BoardRepo, run: RunSummary): RunSummary {
  const plan = repo.model.plans.find((p) => p.slug === run.plan)
  const pr = run.plan === undefined ? undefined : plan ? finalPr(repo, plan) : mergedPr(repo, run.plan)
  const isMerged = plan ? finalMerged(repo, plan) && !hasBranchesLeft(repo, plan.slug) : pr !== undefined
  const number = pr?.number ?? (plan && handBackPr(plan))
  return isMerged && number !== undefined ? { ...run, merged: number } : run
}

function planRun(repo: BoardRepo, plan: PlanModel, now: number): RunSummary {
  const run: RunSummary = { repoId: repo.id, repo: repo.name, plan: plan.slug, title: plan.title, where: where(repo, plan, now), state: planState(repo, plan, now) }
  const names = namesOf(repo, plan.slug)
  const portBase = repo.claims.find((c) => names.includes(c.plan))?.portBase ?? plan.portBase
  if (portBase !== undefined) run.portBase = portBase
  return run
}

/** A run whose plan file is gone. Only its session and the PR on its branch still say how it stands. */
function goneRun(repo: BoardRepo, ref: string, now: number): RunSummary {
  const turn = runTurn(repo, ref, now)?.state
  const isStopped = turn === 'stopped' && prByBranch(repo, ref)?.state !== 'merged'
  const run: RunSummary = { repoId: repo.id, repo: repo.name, plan: ref, where: 'no plan file', state: turn === 'working' ? 'running' : turn === 'asks' || isStopped ? 'needs-you' : 'idle' }
  const portBase = repo.claims.find((c) => c.plan === ref)?.portBase
  return portBase === undefined ? run : { ...run, portBase }
}

function where(repo: BoardRepo, plan: PlanModel, now: number): string {
  const current = plan.sprints.find((s) => s.slug === plan.currentSprint)
  if (current) {
    const last = current.waves.at(-1)
    if (current.hasDoc && last) return `${current.slug} · wave ${current.currentWave ?? last.wave}/${last.wave}`
    return `${current.slug} · ${isDrafting(repo, plan, now) ? 'drafting' : 'not drafted'}`
  }
  if (!isRunStopped(repo, plan.slug, now) && planAgents(repo, plan).some((x) => x.role.kind === 'review' && isRunning(x.a, now))) return 'final review'
  if (pendingHandBack(repo, plan) !== undefined) return 'final PR'
  // A listed archived plan is closing out: the report comes before the final merge.
  if (plan.status === 'archived') return 'closing out'
  return 'all sprints done'
}

const text = (a: string, b: string) => a.localeCompare(b, 'en', { sensitivity: 'base' }) || (a < b ? -1 : a > b ? 1 : 0)

type Row = { run: RunSummary; at: number | undefined }

function byOrder(a: Row, b: Row): number {
  if (a.at !== b.at) return a.at === undefined ? 1 : b.at === undefined ? -1 : b.at - a.at
  return text(a.run.repo, b.run.repo) || text(a.run.plan ?? '', b.run.plan ?? '')
}

/**
 * When the run last did anything, from the Board's data only: the newest of its agents' `lastAt`, the date
 * of each queue entry tagged with the plan, and the `openedAt` and `mergedAt` of its PRs. A saved run with no plan yet
 * gives its start, so its sessions' turns never move it, and so does one with none of these. `undefined` for any other
 * row with none, and for an error, `update pod`, or `no active plan` row.
 */
export function runActivity(repo: BoardRepo, run: RunSummary): number | undefined {
  if (run.plan === undefined) return savedRun(repo, run)?.startedAt
  const times = run.fix !== undefined ? oneOffTimes(repo, run.plan) : planTimes(repo, run.plan)
  const known = times.filter((t): t is number => t !== undefined && Number.isFinite(t))
  return known.length > 0 ? Math.max(...known) : savedRun(repo, run)?.startedAt
}

const prTimes = (pr: PrStatus | undefined) => [pr?.openedAt, pr?.mergedAt]

function oneOffTimes(repo: BoardRepo, name: string): (number | undefined)[] {
  return [...fixRunAgents(repo, name).map((a) => a.lastAt), ...branchPrs(repo, name).flatMap(prTimes)]
}

function planTimes(repo: BoardRepo, slug: string): (number | undefined)[] {
  const plan = repo.model.plans.find((p) => p.slug === slug)
  const agents = runAgents(repo, slug).map((a) => a.lastAt)
  const dates = repo.model.queue.filter((e) => e.plan === slug && e.date !== undefined).map((e) => Date.parse(`${e.date}T00:00:00Z`))
  const numbers = new Set<number>()
  for (const s of plan?.sprints ?? []) for (const w of s.waves) for (const x of w.slices) if (x.pr.number !== undefined) numbers.add(x.pr.number)
  const hand = plan ? handBackPr(plan) : undefined
  if (hand !== undefined) numbers.add(hand)
  const prs = [...repo.prs.filter((p) => numbers.has(p.number)), prByBranch(repo, slug), ...branchPrs(repo, slug)]
  return [...agents, ...dates, ...prs.flatMap(prTimes)]
}
