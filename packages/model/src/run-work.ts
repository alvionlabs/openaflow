// How the server's run keeper reads a way of working: which runs there are, when one is finished, and what the app keeps of
// it. The keeper knows only `RunWork`; `podWork` answers for pod, from its plans, agents, PRs, and branches.
// Pure. The rules are sprint run-end's shared contract §1 to §3 (.openaflow/workflows/claude-pod/state/sprints/run-end.md).

import type { RunPr, RunRecord } from './archive.ts'
import type { AgentRun, BoardRepo, HostedSession, PrStatus } from './board.ts'
import { fixPr, foundFixRuns, isEntryOf, oneOffKind } from './fix-runs.ts'
import { planComplete } from './formats.ts'
import { isCleanedUp, rowSessions, runSessions, savedRun } from './hosted.ts'
import { finalMerged, finalPr, handBackPr, isFinishedPlan, isFinishedRun, isFoundPlan, isHalted, isType, stagingOf, stagingPr, stopsRun } from './pipeline.ts'
import { movedBranches, ownAgents, runAgents, sessionJob, type MovedBranch, type OwnedRun } from './run-agents.ts'
import { branchesOf } from './run-branches.ts'
import { runCards } from './run-cards.ts'
import type { PlanModel, QueueItem } from './run-model.ts'
import { runName } from './run-name.ts'
import { runTurn } from './run-turn.ts'
import type { RunSummary } from './runs.ts'
import { turnNow } from './session-turn.ts'
import { SKILLS } from './skills.ts'
import { agentState } from './transcript.ts'

/** One name of a saved run that ended (finished or archived) at `at`: its `ref`, or a branch of it. `sessions`: the markers of its sessions. `pr`: the number of its PR. */
export type EndedRef = { ref: string; at: number; sessions: string[]; pr?: number }

/**
 * An app session named the run or worked on it, first at `at`. `by`: only an agent of the session named it, a plan in its
 * dispatch or a branch. Missing: the session itself did, by a command or a plan file. `job`: the session's job then, when known.
 */
export type RunTouch = { marker: string; at: number; by?: 'plan' | 'branch'; job?: number }

/** A run that an app session named or worked on. `startedAt`: when its first agent or session began on it, when known. */
export type FoundRun = { ref: string; startedAt?: number; touches: RunTouch[] }

export type RunWork = {
  /** The runs that there are now. A run that was cleaned up isn't there any more. */
  found(repo: BoardRepo, now: number): FoundRun[]
  /** The run is over: its PR merged, the cleanup turn ended, and nothing of it works or waits. */
  isFinished(repo: BoardRepo, ref: string, now: number): boolean
  /** What the app keeps of the run once it ended. No card of it says that something still works. */
  record(repo: BoardRepo, run: RunSummary, now: number): RunRecord
  /**
   * The repo without the agents and the closed PRs of ended runs, so a run that takes an old name again starts clean. Give
   * it the ended runs' sessions too (`hosted`): they say which later agents are still the old run's.
   */
  without(repo: BoardRepo, ended: readonly EndedRef[]): BoardRepo
  /** The repo with each agent put on its run, by the session that started it. `runs`: every saved run of the repo, also the archived ones. */
  own(repo: BoardRepo, runs: readonly OwnedRun[]): BoardRepo
  /**
   * The branches with no run yet that the work of a run moved to, the first one first. `answeredAt`: when gh last said
   * which PR a branch has. `runs`: as for `own`.
   */
  moved(repo: BoardRepo, runs: readonly OwnedRun[], now: number, answeredAt: (branch: string) => number | undefined): MovedBranch[]
  /** The repo, whose runs are named (`refs`, `saved`), without each PR that merged before the run with its name began. */
  withoutOldPrs(repo: BoardRepo): BoardRepo
}

const planOf = (repo: Pick<BoardRepo, 'model'>, ref: string): PlanModel | undefined => repo.model.plans.find((p) => p.slug === ref)
const isOpen = (s: HostedSession) => s.state === 'starting' || s.state === 'live'

// ---- Which runs there are ----

function found(repo: BoardRepo, now: number): FoundRun[] {
  if (repo.error !== undefined || !repo.model.docs.supported) return []
  const plans = repo.model.plans.filter((p) => isFoundPlan(repo, p, now)).map((p) => p.slug)
  return [...plans, ...foundFixRuns(repo, now)].map((ref) => foundRun(repo, ref, now))
}

function foundRun(repo: BoardRepo, ref: string, now: number): FoundRun {
  const agents = runAgents(repo, ref)
  const touches = (repo.hosted ?? []).flatMap((s): RunTouch[] => {
    const worked = agents.filter((a) => a.session !== '' && s.sessions.includes(a.session)).map((a) => a.startedAt ?? a.lastAt ?? now)
    const named = (s.plans ?? []).filter((p) => p.slug === ref).map((p) => p.at)
    if (named.length > 0) return [{ marker: s.marker, at: Math.min(...worked, ...named) }]
    // Once for each job: a session can go on with the plan in a later one.
    const by = oneOffKind(ref) === undefined || planOf(repo, ref) ? 'plan' : 'branch'
    const first = new Map<number | undefined, number>()
    for (const at of worked) {
      const job = sessionJob(repo, s, at)
      first.set(job, Math.min(at, first.get(job) ?? at))
    }
    return [...first].map(([job, at]) => ({ marker: s.marker, at, by, ...(job === undefined ? {} : { job }) }))
  })
  const startedAt = Math.min(...agents.flatMap((a) => a.startedAt ?? []), ...touches.map((t) => t.at))
  return { ref, ...(Number.isFinite(startedAt) ? { startedAt } : {}), touches }
}

// ---- When a run is finished ----

/** The queue entries of the run: a plan's own, or those that name the run. */
const entriesOf = (repo: BoardRepo, ref: string): QueueItem[] =>
  planOf(repo, ref)?.queue ?? repo.model.queue.filter((e) => (oneOffKind(ref) === undefined ? e.plan === ref : isEntryOf(repo, e, ref)))

/** The run's PR, as gh knows it: a plan's final one, or the one on a branch of the run. */
function prOf(repo: BoardRepo, ref: string): PrStatus | undefined {
  const plan = planOf(repo, ref)
  return plan ? finalPr(repo, plan) : fixPr(repo, ref)
}

/** A BLOCKED that nobody answered, and that waits for you or halts the run. */
const waitsForAnswer = (e: QueueItem) => e.type.trim().toUpperCase() === 'BLOCKED' && e.answer === undefined && (stopsRun(e) || isHalted({ queue: [e] }))

/** The staging branch's PR to main waits on you, or gh wasn't asked about it yet. */
function stagingWaits(repo: BoardRepo, plan: PlanModel): boolean {
  const branch = stagingOf(repo, plan)
  return stagingPr(repo, plan) !== undefined || (repo.ghReads ?? []).some((ask) => 'branch' in ask && ask.branch === branch && !ask.read)
}

/** An open session of the run works, asks, or says nothing yet; or an agent runs and no session says that it stopped. */
function isAtWork(repo: BoardRepo, ref: string, now: number): boolean {
  if (rowSessions(repo, ref, now).some((s) => isOpen(s) && turnNow(repo, s, now) !== 'stopped')) return true
  return runTurn(repo, ref, now)?.state !== 'stopped' && runAgents(repo, ref).some((a) => agentState(a, now) === 'running')
}

function isFinished(board: BoardRepo, ref: string, now: number): boolean {
  // `runTurn` keeps its answers per repo object, and the keeper sets `refs` on one that was read before.
  const repo = { ...withoutOldPr(board, ref) }
  const plan = planOf(repo, ref)
  const pr = prOf(repo, ref)
  if (!isCleanedUp(repo, ref, pr, now)) return false
  if (plan) {
    if (!finalMerged(repo, plan) || stagingWaits(repo, plan)) return false
    // A plan can get more sprints after a merge. Its `continue` then started one, and only the branch says that it is over.
    if (!isFinishedPlan(plan) && repo.branches?.includes(ref) !== false) return false
  }
  return !entriesOf(repo, ref).some(waitsForAnswer) && !isAtWork(repo, ref, now)
}

// ---- What the app keeps ----

/** What kind of work the run was. With no plan yet: what its first session started with. */
function aboutOf(repo: BoardRepo, run: RunSummary): string {
  if (run.plan !== undefined) return oneOffKind(run.plan) !== undefined && !planOf(repo, run.plan) ? 'Task' : 'Plan'
  const saved = savedRun(repo, run)
  const first = saved?.sessions.map((marker) => repo.hosted?.find((s) => s.marker === marker)).find((s) => s !== undefined)
  const skill = saved?.kind === 'talk' ? 'plain' : first?.skill
  return SKILLS.find((s) => s.id === skill)?.label ?? 'Session'
}

function recordPr(repo: BoardRepo, ref: string): RunPr | undefined {
  const plan = planOf(repo, ref)
  const pr = prOf(repo, ref)
  // gh can be silent about a PR that the hand-back names.
  const number = pr?.number ?? (plan && handBackPr(plan))
  return number === undefined ? undefined : { number, ...(pr?.url === undefined ? {} : { url: pr.url }) }
}

function leftOf(repo: BoardRepo, ref: string): string[] {
  const names = branchesOf(repo, ref)
  const claims = repo.claims.filter((c) => names.includes(c.plan)).map((c) => `the port claim ${c.portBase}`)
  const notes = entriesOf(repo, ref).filter((e) => e.needsYou).length
  return [...names.filter((name) => repo.branches?.includes(name)).map((name) => `the local branch ${name}`), ...claims, ...(notes > 0 ? [`${notes} open ${notes === 1 ? 'note' : 'notes'}`] : [])]
}

function record(repo: BoardRepo, run: RunSummary, now: number): RunRecord {
  const pr = run.plan === undefined ? undefined : recordPr(repo, run.plan)
  // The cards read as after the end: its sessions are closed, so an agent of theirs that never handed back has stopped.
  const own = new Set(runSessions(repo, run, now).map((s) => s.marker))
  const isOwn = (s: HostedSession) => own.has(s.marker) && isOpen(s)
  const over: BoardRepo = { ...repo, ...(repo.hosted ? { hosted: repo.hosted.map((s) => (isOwn(s) ? { ...s, state: 'stopped' as const } : s)) } : {}) }
  return {
    name: runName(run, repo),
    about: aboutOf(repo, run),
    flow: runCards(over, { ...run, state: 'idle' }, now),
    ...(pr ? { pr } : {}),
    left: run.plan === undefined ? [] : leftOf(repo, run.plan),
  }
}

// ---- An old name again ----

/** The run's PR closed before the run ended. gh gives no time for a PR closed without a merge: then its number, or its start, says it. */
function isOldPr(pr: PrStatus, end: EndedRef): boolean {
  if (pr.state === 'open') return false
  if (pr.mergedAt !== undefined) return pr.mergedAt <= end.at
  if (pr.number === end.pr) return true
  return pr.openedAt === undefined ? end.pr === undefined || pr.number < end.pr : pr.openedAt <= end.at
}

function withoutRun(repo: BoardRepo, end: EndedRef): BoardRepo {
  const isOwn = (s: HostedSession) => end.sessions.includes(s.marker)
  const held = new Set((repo.hosted ?? []).filter(isOwn).flatMap((s) => s.sessions))
  const isOldAgent = (a: AgentRun) => held.has(a.session) || (a.startedAt ?? a.lastAt ?? Number.NEGATIVE_INFINITY) <= end.at
  const agents = new Set(runAgents(repo, end.ref).filter(isOldAgent))
  // A session named the plan for the new run only when it isn't one of the old run, and named it after the end.
  const hosted = repo.hosted?.map((s) => {
    const plans = s.plans?.filter((p) => p.slug !== end.ref || (!isOwn(s) && p.at > end.at))
    return plans === undefined || plans.length === s.plans?.length ? s : { ...s, plans }
  })
  const old = prsOf(repo, end.ref, end.pr).filter((p) => isOldPr(p, end))
  return { ...withoutPrs(repo, end.ref, old), agents: repo.agents.filter((a) => !agents.has(a)), ...(hosted ? { hosted } : {}) }
}

/** The PRs on the branches of the run. gh can know a plan's final PR only by its number. */
function prsOf(repo: BoardRepo, ref: string, number?: number): PrStatus[] {
  const plan = planOf(repo, ref)
  const final = plan && finalPr(repo, plan)?.number
  const names = branchesOf(repo, ref)
  return repo.prs.filter((p) => (p.branch !== undefined && names.includes(p.branch)) || p.number === number || p.number === final)
}

function withoutPrs(repo: BoardRepo, ref: string, prs: readonly PrStatus[]): BoardRepo {
  const old = new Set(prs.map((p) => p.number))
  // A hand-back of the old PR would ask for its merge again. It stays in the repo's queue, so the repo's page has it.
  const isOldNote = (e: QueueItem) => old.has(planComplete(e)?.pr ?? Number.NaN)
  const plans = repo.model.plans.map((p) => (p.slug === ref && p.queue.some(isOldNote) ? { ...p, queue: p.queue.filter((e) => !isOldNote(e)) } : p))
  return { ...repo, prs: repo.prs.filter((p) => !old.has(p.number)), model: { ...repo.model, plans } }
}

/** The agents that begin new work. After a merge, pod sends none for the work that merged. */
const isBuilder = (a: AgentRun) => isType(a, 'engineer') || isType(a, 'sprint-planner')

/**
 * A plan whose sprints are all done, where only agents that close it out started since the merge. Its new session is there
 * to clean up. An archived plan can hold no sprint; an active one with none is still being planned.
 */
const isOnlyClosedOut = (plan: PlanModel, since: readonly AgentRun[]) =>
  isFinishedPlan(plan) && plan.sprints.every((s) => s.status === 'done') && since.every((a) => isType(a, 'reviewer') || isType(a, 'reporter'))

/**
 * The work of the run began after the PR merged, so the PR is that of an older run with the same name. A builder that
 * started since says so. Else each start that is known must be later: the run's record can be newer than the run, and so can
 * a session that only came to clean up. An agent with no time leaves it open, and the PR then counts. So does the PR of a
 * plan that is only closed out: the app has nothing from before the merge when the plan was built elsewhere, or long ago.
 */
function isBeforeRun(repo: BoardRepo, ref: string, { state, mergedAt }: PrStatus): boolean {
  if (state !== 'merged' || mergedAt === undefined) return false
  const agents = runAgents(repo, ref)
  if (agents.some((a) => isBuilder(a) && a.startedAt !== undefined && a.startedAt > mergedAt)) return true
  const names = branchesOf(repo, ref)
  const starts = [
    ...agents.map((a) => a.startedAt ?? a.lastAt ?? Number.NEGATIVE_INFINITY),
    ...(repo.hosted ?? []).flatMap((s) => s.plans ?? []).filter((p) => names.includes(p.slug)).map((p) => p.at),
    ...(repo.saved ?? []).filter((r) => r.ref === ref).map((r) => r.startedAt),
  ]
  if (starts.length === 0 || !starts.every((at) => at > mergedAt)) return false
  const plan = planOf(repo, ref)
  return plan === undefined || !isOnlyClosedOut(plan, agents)
}

/** A run that finished keeps its PR: its session can go on with the name. */
function withoutOldPr(repo: BoardRepo, ref: string): BoardRepo {
  if (isFinishedRun(repo, ref)) return repo
  const old = prsOf(repo, ref).filter((p) => isBeforeRun(repo, ref, p))
  return old.length > 0 ? withoutPrs(repo, ref, old) : repo
}

/** pod's way of working: a plan with sprints, or a one-off run on a branch of its own. */
export const podWork: RunWork = { found, isFinished, record, own: ownAgents, moved: movedBranches, without: (repo, ended) => ended.reduce(withoutRun, repo), withoutOldPrs: (repo) => (repo.refs ?? []).reduce(withoutOldPr, repo) }
