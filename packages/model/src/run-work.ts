// How the server's run keeper reads a way of working: which runs there are, when one is finished, and what the app keeps of
// it. The keeper knows only `RunWork`; `podWork` answers for pod, from its plans, agents, PRs, and branches.
// Pure. The rules are sprint run-end's shared contract §1 to §3 (.openaflow/workflows/claude-pod/state/sprints/run-end.md).

import type { RunPr, RunRecord } from './archive.ts'
import type { AgentRun, BoardRepo, HostedSession, PrStatus } from './board.ts'
import { branchPrs, fixRunNames, foundFixRuns, goneRefs, isOneOffName, isOneOffReviewer, oneOffKind, RANK, workOf } from './fix-runs.ts'
import { planComplete } from './formats.ts'
import { isCleanedUp, rowSessions, runSessions, savedRun } from './hosted.ts'
import { finalMerged, finalPr, handBackPr, isFinishedPlan, isFinishedRun, isFoundPlan, isHalted, isPlanAgent, isType, stagingOf, stagingPr, stopsRun } from './pipeline.ts'
import { namesRun, ownAgents, runAgents, type OwnedRun } from './run-agents.ts'
import { runCards } from './run-cards.ts'
import type { PlanModel, QueueItem } from './run-model.ts'
import { isAskDue, isLeft, namesOf, rowOf, runParts, runWith } from './run-parts.ts'
import { runName } from './run-name.ts'
import { runTurn } from './run-turn.ts'
import type { RunSummary } from './runs.ts'
import { turnNow } from './session-turn.ts'
import { SKILLS } from './skills.ts'
import { agentState } from './transcript.ts'

/** One plan or branch of a saved run that ended (finished or archived) at `at`. `sessions`: the markers of its sessions. `prs`: the numbers of its PRs. */
export type EndedRef = { ref: string; at: number; sessions: string[]; prs?: number[] }

/**
 * An app session named the plan or branch or worked on it, first at `at`. `by`: only an agent of the session named it, a plan
 * in its dispatch or a branch. Missing: the session itself did, by a command or a plan file. `hasOwnWork`: the session had
 * built or reviewed something else before.
 */
export type RunTouch = { marker: string; at: number; by?: 'plan' | 'branch'; hasOwnWork?: true }

/**
 * A plan or branch that an app session named or worked on. `startedAt`: when its first agent or session began on it, when
 * known. `isBranch`: it is a branch, and its name doesn't say so.
 */
export type FoundRun = { ref: string; isBranch?: true; startedAt?: number; touches: RunTouch[] }

export type RunWork = {
  /** The runs that there are now. A run that was cleaned up isn't there any more. */
  found(repo: BoardRepo, now: number): FoundRun[]
  /** Each branch that the sessions of the app worked on, also one that was cleaned up. */
  branches(repo: BoardRepo, now: number): FoundRun[]
  /** Which of its plans and branches (`names`, the one it goes by first) the run goes by now. */
  main(repo: BoardRepo, names: readonly string[]): string
  /** The run is over: none of its PRs is open, one merged, the cleanup turn ended, and nothing of it works or waits. */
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
  /** The repo, whose runs are named (`refs`, `saved`), without each PR that merged before the run with its name began. */
  withoutOldPrs(repo: BoardRepo): BoardRepo
}

const planOf = (repo: Pick<BoardRepo, 'model'>, ref: string): PlanModel | undefined => repo.model.plans.find((p) => p.slug === ref)
const startOf = (a: AgentRun) => a.startedAt ?? a.lastAt ?? Number.NEGATIVE_INFINITY
/**
 * When the sessions of the run with this plan or branch named it. What another run's session did says nothing of this one.
 * With no saved run, each session counts.
 */
function namedAt(repo: BoardRepo, name: string): number[] {
  const run = runWith(repo, name)
  const sessions = (repo.hosted ?? []).filter((s) => !run || run.sessions.includes(s.marker))
  return sessions.flatMap((s) => s.plans ?? []).filter((p) => p.slug === name).map((p) => p.at)
}
/** `false`: its transcript is still empty, so nothing says when it began. */
const hasTime = (a: AgentRun) => a.startedAt !== undefined || a.lastAt !== undefined
const isOpen = (s: HostedSession) => s.state === 'starting' || s.state === 'live'

// ---- Which runs there are ----

function found(repo: BoardRepo, now: number): FoundRun[] {
  if (repo.error !== undefined || !repo.model.docs.supported) return []
  const plans = repo.model.plans.filter((p) => isFoundPlan(repo, p, now)).map((p) => p.slug)
  return [...plans.map((ref) => foundRun(repo, ref, now)), ...foundFixRuns(repo, now).map((ref) => foundBranch(repo, ref, now))]
}

const foundBranch = (repo: BoardRepo, ref: string, now: number): FoundRun => ({ ...foundRun(repo, ref, now), ...(oneOffKind(ref) === undefined ? { isBranch: true as const } : {}) })

const branches = (repo: BoardRepo, now: number): FoundRun[] =>
  repo.error !== undefined || !repo.model.docs.supported ? [] : fixRunNames(repo).map((ref) => foundBranch(repo, ref, now))

function foundRun(repo: BoardRepo, ref: string, now: number): FoundRun {
  const agents = runAgents(repo, ref)
  const touches = (repo.hosted ?? []).flatMap((s): RunTouch[] => {
    const worked = agents.filter((a) => a.session !== '' && s.sessions.includes(a.session)).map((a) => a.startedAt ?? a.lastAt ?? now)
    const named = (s.plans ?? []).filter((p) => p.slug === ref).map((p) => p.at)
    if (named.length === 0 && worked.length === 0) return []
    const at = Math.min(...worked, ...named)
    const isOwn = (a: AgentRun) => a.session !== '' && s.sessions.includes(a.session) && (isType(a, 'engineer') || isOneOffReviewer(a)) && startOf(a) < at && !namesRun(repo, a, ref)
    const by = named.length > 0 ? undefined : planOf(repo, ref) ? 'plan' : 'branch'
    return [{ marker: s.marker, at, ...(by ? { by } : {}), ...(repo.agents.some(isOwn) ? { hasOwnWork: true as const } : {}) }]
  })
  const startedAt = Math.min(...agents.flatMap((a) => a.startedAt ?? []), ...touches.map((t) => t.at))
  return { ref, ...(Number.isFinite(startedAt) ? { startedAt } : {}), touches }
}

// ---- When a run is finished ----

/** The queue entries of a plan or a branch: a plan's own, or those that name the branch. */
const entriesOf = (repo: BoardRepo, name: string): QueueItem[] => planOf(repo, name)?.queue ?? repo.model.queue.filter((e) => workOf(e) === name)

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

/** A plan of the run is over: its final PR merged, pod cleaned up, and no PR from staging waits. Or it is done with no PR, and its branch is gone. */
function isPlanOver(repo: BoardRepo, ref: string, plan: PlanModel, now: number): boolean {
  if (!finalPr(repo, plan) && handBackPr(plan) === undefined) return isFinishedPlan(plan) && repo.branches?.includes(plan.slug) === false
  if (!isCleanedUp(repo, ref, finalPr(repo, plan), now, plan.slug) || !finalMerged(repo, plan) || stagingWaits(repo, plan)) return false
  // A plan can get more sprints after a merge. Its `continue` then started one, and only the branch says that it is over.
  return isFinishedPlan(plan) || repo.branches?.includes(plan.slug) === false
}

function isFinished(board: BoardRepo, ref: string, now: number): boolean {
  // `runTurn` keeps its answers per repo object, and the keeper sets `refs` on one that was read before.
  const repo = { ...withoutOldPr(board, ref) }
  const plans = namesOf(repo, ref).flatMap((name) => planOf(repo, name) ?? [])
  if (!plans.every((plan) => isPlanOver(repo, ref, plan, now))) return false
  const parts = runParts(repo, ref)
  // The plan's file is gone, as on another branch of the repo: only the merge of its own PR says that it is over.
  if (goneRefs(repo).includes(ref) && parts.find((part) => part.name === ref)?.pr?.state !== 'merged') return false
  if (parts.some((part) => isLeft(repo, part) || isAskDue(part) || (part.pr?.state === 'merged' && !isCleanedUp(repo, ref, part.pr, now, part.name)))) return false
  if (!plans.some((plan) => finalMerged(repo, plan)) && !parts.some((part) => part.pr?.state === 'merged')) return false
  return !namesOf(repo, ref).some((name) => entriesOf(repo, name).some(waitsForAnswer)) && !isAtWork(repo, ref, now)
}

// ---- Which one a run goes by ----

/**
 * A plan comes before a branch, because a plan shows sprints. Of several plans: one whose final PR didn't merge, and of those
 * the one that an agent began to build last. It stays the same when nothing says so.
 */
function main(repo: BoardRepo, names: readonly string[]): string {
  const plans = names.flatMap((name) => planOf(repo, name) ?? [])
  const open = plans.filter((plan) => !finalMerged(repo, plan))
  const builtAt = (plan: PlanModel) => Math.max(...runAgents(repo, names[0]!).filter((a) => isBuilder(a) && isPlanAgent(a, plan)).map(startOf))
  const best = (open.length > 0 ? open : plans).reduce<PlanModel | undefined>((x, y) => (x && builtAt(x) >= builtAt(y) ? x : y), undefined)
  return best?.slug ?? names[0]!
}

// ---- What the app keeps ----

/** What kind of work the run was. With no plan yet: what its first session started with. */
function aboutOf(repo: BoardRepo, run: RunSummary): string {
  if (run.plan !== undefined) return isOneOffName(repo, run.plan) ? 'Task' : 'Plan'
  const saved = savedRun(repo, run)
  const first = saved?.sessions.map((marker) => repo.hosted?.find((s) => s.marker === marker)).find((s) => s !== undefined)
  const skill = saved?.kind === 'talk' ? 'plain' : first?.skill
  return SKILLS.find((s) => s.id === skill)?.label ?? 'Session'
}

/**
 * The other PRs on a branch of the run, oldest first, that are the run's: an agent of the branch or a session's command was
 * there before the PR merged, or before it opened when it closed without a merge.
 */
function earlierPrs(repo: BoardRepo, ref: string): PrStatus[] {
  return namesOf(repo, ref).flatMap((name) => {
    const agents = new Set([...runAgents(repo, ref).filter((a) => namesRun(repo, a, name)), ...(runParts(repo, ref).find((p) => p.name === name)?.agents ?? [])])
    const named = namedAt(repo, name)
    const began = Math.min(...[...agents].filter(hasTime).map(startOf), ...named)
    // gh can know a plan's PR only by the number that its hand-back names.
    const handed = planOf(repo, name)?.queue.map((e) => planComplete(e)).flatMap((c) => (c?.slug === name ? [c.pr] : [])) ?? []
    const all = [...(repo.earlierPrs ?? []).filter((p) => p.branch === name), ...repo.prs.filter((p) => handed.includes(p.number))]
    return all.filter((p) => began <= (p.mergedAt ?? p.openedAt ?? Number.NEGATIVE_INFINITY)).sort((x, y) => x.number - y.number)
  })
}

/** The PRs of the run, a merged one first: the final ones of its plans, and those on its branches, also the earlier ones. */
function prsOfRun(repo: BoardRepo, ref: string): RunPr[] {
  const finals = namesOf(repo, ref).flatMap((name): RunPr[] => {
    const plan = planOf(repo, name)
    const pr = plan && finalPr(repo, plan)
    // gh can be silent about a PR that the hand-back names.
    const number = pr?.number ?? (plan && handBackPr(plan))
    return number === undefined ? [] : [{ number, ...(pr?.url === undefined ? {} : { url: pr.url }) }]
  })
  const others = [...earlierPrs(repo, ref), ...branchPrs(repo, ref)].sort((x, y) => RANK[x.state] - RANK[y.state]).map(({ number, url }) => ({ number, ...(url === undefined ? {} : { url }) }))
  const all = [...finals, ...others]
  return all.filter((pr, i) => all.findIndex((p) => p.number === pr.number) === i)
}

/** What is left of each plan and branch of the run. */
function leftOf(repo: BoardRepo, ref: string): string[] {
  const names = namesOf(repo, ref)
  const branches = names.filter((name) => repo.branches?.includes(name)).map((name) => `the local branch ${name}`)
  const claims = repo.claims.filter((c) => names.includes(c.plan)).map((c) => `the port claim ${c.portBase}`)
  const notes = names.flatMap((name) => entriesOf(repo, name)).filter((e) => e.needsYou).length
  return [...branches, ...claims, ...(notes > 0 ? [`${notes} open ${notes === 1 ? 'note' : 'notes'}`] : [])]
}

function record(repo: BoardRepo, run: RunSummary, now: number): RunRecord {
  const prs = run.plan === undefined ? [] : prsOfRun(repo, run.plan)
  // The cards read as after the end: its sessions are closed, so an agent of theirs that never handed back has stopped.
  const own = new Set(runSessions(repo, run, now).map((s) => s.marker))
  const isOwn = (s: HostedSession) => own.has(s.marker) && isOpen(s)
  const over: BoardRepo = { ...repo, ...(repo.hosted ? { hosted: repo.hosted.map((s) => (isOwn(s) ? { ...s, state: 'stopped' as const } : s)) } : {}) }
  return {
    name: runName(run, repo),
    about: aboutOf(repo, run),
    flow: runCards(over, { ...run, state: 'idle' }, now),
    ...(prs[0] ? { pr: prs[0] } : {}),
    ...(prs.length > 1 ? { prs } : {}),
    left: run.plan === undefined ? [] : leftOf(repo, run.plan),
  }
}

// ---- An old name again ----

/** The run's PR closed before the run ended. gh gives no time for a PR closed without a merge: then its number, or its start, says it. */
function isOldPr(pr: PrStatus, end: EndedRef): boolean {
  if (pr.state === 'open') return false
  if (pr.mergedAt !== undefined) return pr.mergedAt <= end.at
  if (end.prs?.includes(pr.number)) return true
  return pr.openedAt === undefined ? end.prs === undefined || pr.number < Math.max(...end.prs) : pr.openedAt <= end.at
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
  const old = prsOf(repo, end.ref, end.prs).filter((p) => isOldPr(p, end))
  return { ...withoutPrs(repo, end.ref, old), agents: repo.agents.filter((a) => !agents.has(a)), ...(hosted ? { hosted } : {}) }
}

/** The PRs with the name of the run. gh can know a plan's final PR only by its number. */
function prsOf(repo: BoardRepo, ref: string, numbers: readonly number[] = []): PrStatus[] {
  const plan = planOf(repo, ref)
  const final = plan && finalPr(repo, plan)?.number
  return repo.prs.filter((p) => p.branch === ref || numbers.includes(p.number) || p.number === final)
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
 * a session that only came to clean up. An agent that names it and has no time leaves it open,
 * and the PR then counts. So does the PR of a plan that is only closed out: the app has nothing from before the merge when
 * the plan was built elsewhere, or long ago.
 */
function isBeforeRun(repo: BoardRepo, ref: string, { state, mergedAt }: PrStatus): boolean {
  if (state !== 'merged' || mergedAt === undefined) return false
  const plan = planOf(repo, ref)
  const own = runAgents(repo, ref)
  const agents = plan ? own.filter((a) => isOnlyOf(repo, ref) || isPlanAgent(a, plan)) : (runParts(repo, rowOf(repo, ref)).find((p) => p.name === ref)?.agents ?? [])
  // The run's other work that began after the merge says nothing of this PR. Nor does work on a branch that is gone: with no
  // newer PR it was given up.
  const isGone = !plan && repo.branches?.includes(ref) === false
  if (!isGone && agents.some((a) => isBuilder(a) && namesRun(repo, a, ref) && a.startedAt !== undefined && a.startedAt > mergedAt)) return true
  const starts = [
    ...agents.filter((a) => hasTime(a) || namesRun(repo, a, ref)).map(startOf),
    ...namedAt(repo, ref),
    // A branch came to the run later than the run began, so only the one that it goes by has that start.
    ...(repo.saved ?? []).filter((r) => r.ref === ref).map((r) => r.startedAt),
  ]
  if (starts.length === 0 || !starts.every((at) => at > mergedAt)) return false
  return plan === undefined || !isOnlyClosedOut(plan, agents)
}

/** The run has no other plan or branch. */
const isOnlyOf = (repo: BoardRepo, ref: string) => namesOf(repo, rowOf(repo, ref)).length === 1

/** The repo without the old PRs of a plan or branch. A run that finished keeps its PR: its session can go on with the name. */
function withoutOldPr(repo: BoardRepo, ref: string): BoardRepo {
  if (isFinishedRun(repo, ref)) return repo
  return namesOf(repo, ref).reduce((rest, name) => {
    const old = prsOf(rest, name).filter((p) => isBeforeRun(rest, name, p))
    if (old.length === 0) return rest
    // The run can have built it, with more work on the branch since: its record then needs it.
    return { ...withoutPrs(rest, name, old), earlierPrs: [...(rest.earlierPrs ?? []), ...old.map((p) => ({ ...p, branch: name }))] }
  }, repo)
}

/** pod's way of working: a plan with sprints, or a one-off run on a branch of its own. */
export const podWork: RunWork = { found, branches, main, isFinished, record, own: ownAgents, without: (repo, ended) => ended.reduce(withoutRun, repo), withoutOldPrs: (repo) => (repo.refs ?? []).reduce(withoutOldPr, repo) }
