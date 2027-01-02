// Fix runs: a one-off run, read from its agents or the session that named it. pod 0.10.0+ names it
// `/pod:task` (`<repo> task-<slug>`, a `kind: task` reviewer); older pod names it `/pod:fix`
// (`<repo> fix-<slug>`, a `kind: fix` reviewer). Both forms are read.
// Its pipeline (Build → Review → Ship), its agent log, and the repo's other activity:
// agents tied to no run. Pure. The rules and why are in
// .openaflow/workflows/claude-pod/state/feature-details/runs-and-pipeline.md.

import type { AgentRun, AgentState, BoardRepo, PrStatus } from './board.ts'
import { appSessionIds, checksWords, CUT_OFF, cutOffState, isAnsweredBlocked, isOneOffReviewKind, isPlanAgent, isType, NO_REVIEW, NOT_OPEN, REVIEW_PASSED, spend, stopsRun, waitsForChecks, type PlanState, type Stage, type Step } from './pipeline.ts'
import { formatTokens } from './pod-flow/model.ts'
import { AT_WORK, ELSEWHERE, NOT_READY, engineerWorks, namesRun, runAgents, worksElsewhere } from './run-agents.ts'
import { isLeft, namesOf, runParts, runWith, type RunPart } from './run-parts.ts'
import type { QueueItem } from './run-model.ts'
import { foundBy, MAX_ROUNDS, roundsOf, turnsOf, type Turn } from './review-rounds.ts'
import { isRunStopped, runTurn, type RunTurn } from './run-turn.ts'
import type { StepState } from './steps.ts'
import { agentState } from './transcript.ts'
import { appSessionsOf, canStay } from './found-runs.ts'

/** How far back the Other activity strip looks, and how many agents it shows at most. */
export const OTHER_WINDOW_MS = 2 * 60 * 60 * 1000
export const OTHER_CAP = 8

/** What started a one-off run: `/pod:task` (pod 0.10.0+) or `/pod:fix` (older pod). */
export type OneOffKind = 'task' | 'fix'

/** The claim and branch prefix of each one-off kind. Its reviewer's `kind` field is the same word. */
const ONE_OFF: readonly { prefix: string; kind: OneOffKind }[] = [
  { prefix: 'task-', kind: 'task' },
  { prefix: 'fix-', kind: 'fix' },
]

const oneOff = (name: string) => ONE_OFF.find((o) => name.startsWith(o.prefix) && name.length > o.prefix.length)

/** The kind of a one-off run's claim name (`task-<slug>` or `fix-<slug>`); undefined for any other name. */
export const oneOffKind = (name: string): OneOffKind | undefined => oneOff(name)?.kind

/** What a queue entry names: its `plan:`, or a `slice:` with no plan or sprint. */
export const workOf = (e: Pick<QueueItem, 'plan' | 'sprint' | 'slice'>): string | undefined => e.plan ?? (e.sprint === undefined ? e.slice : undefined)

/** The one-off run a queue entry names. */
export function oneOffOf(e: Pick<QueueItem, 'plan' | 'sprint' | 'slice'>): string | undefined {
  const name = workOf(e)
  return name !== undefined && oneOffKind(name) !== undefined ? name : undefined
}

/** The slug after the claim name's one-off prefix. */
const slugOf = (name: string) => name.slice(oneOff(name)?.prefix.length ?? 0)

export type FixRole = 'engineer' | 'fix pass' | 'reviewer'
export type FixLogRow = { agentId: string; role: FixRole; turn?: number; round?: number; startedAt?: number; endedAt?: number; state: AgentState; engineer: boolean }
export type FixPipeline = { slug: string; stages: Stage[]; log: FixLogRow[] }
export type OtherAgent = { id: string; role: string; detail?: string; startedAt?: number; lastAt?: number; state: AgentState }

/** One turn of an agent of a one-off run. */
export type FixAgent = { a: AgentRun; turn?: number; role: FixRole; round?: number; state: AgentState }

const byStart = (x: { a: AgentRun }, y: { a: AgentRun }) => (x.a.startedAt ?? 0) - (y.a.startedAt ?? 0)

export const isOneOffReviewer = (a: AgentRun) => isType(a, 'reviewer') && isOneOffReviewKind(a.kind)

/** Branches that work goes into. A PR from one of them is no work of a run. */
const TARGETS = new Set(['main', 'master', 'trunk', 'develop', 'dev', 'HEAD'])
/** The branch of a plan's fixes: `<plan>-fix`, and `<sprint>-w<N>-fix`. */
const PLAN_FIX = /-fix$/

/**
 * The branch of a one-off run's own agent. A slice's engineer has none: a sprint's name can start with `task-` too. A name
 * that isn't pod's counts only when nothing says that it is work of a plan, or a branch that work goes into.
 */
function oneOffBranch(repo: Pick<BoardRepo, 'model'>, a: AgentRun): string | undefined {
  if (!isOneOffReviewer(a) && !(isType(a, 'engineer') && a.slice === undefined && !repo.model.plans.some((p) => isPlanAgent(a, p)))) return undefined
  const { branch } = a
  if (branch === undefined || oneOffKind(branch) !== undefined) return branch
  const isOfPlan = isType(a, 'engineer') && (a.sprint !== undefined || PLAN_FIX.test(branch))
  return isOfPlan || TARGETS.has(branch) || branch === repo.model.staging ? undefined : branch
}

/** A branch of a one-off run that has a name of its own, by the saved runs, or by an agent of the app. */
export const isOneOffName = (repo: Pick<BoardRepo, 'model' | 'agents' | 'hosted' | 'refs' | 'saved'>, name: string): boolean => fixRunNames(repo).includes(name)

/**
 * Every branch of a one-off run of the app's sessions, listed or not, once each: those that an agent of theirs works on, then
 * those that a session named, then those that the server names. One that names a plan is that plan's run.
 */
export function fixRunNames(repo: Pick<BoardRepo, 'model' | 'agents' | 'hosted' | 'refs' | 'saved'>): string[] {
  const plans = new Set(repo.model.plans.map((p) => p.slug))
  const app = appSessionIds(repo)
  const branches = repo.agents.filter((a) => app.has(a.session)).map((a) => oneOffBranch(repo, a) ?? '')
  const named = [...(repo.hosted ?? []).flatMap((s) => s.plans ?? []).map((p) => p.slug), ...(repo.refs ?? [])].filter((n) => oneOffKind(n) !== undefined)
  const saved = (repo.saved ?? []).flatMap((r) => (r.ref !== undefined && r.isBranch ? [r.ref] : []))
  return [...new Set([...branches, ...named, ...saved].filter((n) => n !== '' && !plans.has(n)))]
}

/** The one-off run is a run of a session started in OpenAFlow. A finished one too, so its queue entries keep their answer. */
export const isAppFixRun = (repo: BoardRepo, name: string): boolean => runWith(repo, name) !== undefined || appSessionsOf(repo, name, (a) => namesRun(repo, a, name)).length > 0

/** An agent of the run runs, by its transcript alone: the join must never read the run's turn (run-turn.ts). */
const isFixRunWorking = (repo: BoardRepo, name: string, now: number) => fixRunAgents(repo, name).some((a) => agentState(a, now) === 'running')

/** The runs that the server names and that are no plan and no one-off run of the repo: the plan's file is gone. */
export const goneRefs = (repo: Pick<BoardRepo, 'refs' | 'model' | 'agents' | 'hosted' | 'saved'>): string[] =>
  (repo.refs ?? []).filter((ref) => oneOffKind(ref) === undefined && !repo.model.plans.some((p) => p.slug === ref) && !isOneOffName(repo, ref))

/** The one-off runs that are there: those that pod didn't clean up (`canStay`). */
export const foundFixRuns = (repo: BoardRepo, now: number): string[] =>
  fixRunNames(repo).filter((name) => canStay(repo, { branch: name, working: isFixRunWorking(repo, name, now) }))

/** The one-off runs in the list: those that the server names (`BoardRepo.refs`). With no such list, those that are found. */
export const listedFixRuns = (repo: BoardRepo, now: number): string[] =>
  repo.refs ? fixRunNames(repo).filter((name) => repo.refs!.includes(name)) : foundFixRuns(repo, now)

export const RANK: Record<PrStatus['state'], number> = { merged: 0, open: 1, closed: 2 }

/** The PRs on the branches of the run that are no plan: the merged ones first, then the open ones, each in the order of the branches. */
export const branchPrs = (repo: BoardRepo, ref: string): PrStatus[] => runParts(repo, ref).flatMap((p) => p.pr ?? []).sort((x, y) => RANK[x.state] - RANK[y.state])

/**
 * The PR of a one-off run that merged, the newest one, once no other branch of the run has work left (`isLeft`). Nothing of
 * the run is to do then but the cleanup.
 */
export function mergedPr(repo: BoardRepo, ref: string): PrStatus | undefined {
  if (hasBranchesLeft(repo, ref)) return undefined
  return branchPrs(repo, ref).filter((p) => p.state === 'merged').reduce<PrStatus | undefined>((x, y) => (x && (x.mergedAt ?? 0) >= (y.mergedAt ?? 0) ? x : y), undefined)
}

/** A branch of the run has work left: a PR that is open, or none yet. */
export const hasBranchesLeft = (repo: BoardRepo, ref: string): boolean => runParts(repo, ref).some((p) => isLeft(repo, p))

/**
 * A part of the run with the turns of its agents (`fixTurns`). `all`: also those of the agents that can have worked on it
 * (`RunPart.unsure`), for what its PR waits on.
 */
export type FixPart = Omit<RunPart, 'agents' | 'unsure'> & { agents: FixAgent[]; all: FixAgent[] }

/** Once the run's session stopped (`runTurn`), no agent is running: one with no end record is stale. */
export function fixPartsOf(repo: BoardRepo, ref: string, now: number): FixPart[] {
  const isStopped = isRunStopped(repo, ref, now)
  return runParts(repo, ref).map(({ agents, unsure, ...part }) => {
    const own = fixTurns(agents, now, isStopped)
    return { ...part, agents: own, all: unsure.length > 0 ? fixTurns([...agents, ...unsure], now, isStopped) : own }
  })
}

/** The agents of the run's branches, oldest first. */
export const fixAgents = (repo: BoardRepo, ref: string, now: number): FixAgent[] => fixPartsOf(repo, ref, now).flatMap((p) => p.agents).sort(byStart)

/**
 * What the agents of a one-off run do, one entry per turn, oldest first. An engineer turn that started after
 * the first review is a fix pass, whether a new agent or the same one resumed. `roundsOf` gives a reviewer's round.
 * `stopped`: none is running, so one with no end record is stale.
 */
export function fixTurns(agents: readonly AgentRun[], now: number, stopped: boolean): FixAgent[] {
  const { engineers: eng, reviewers: rev } = rolesOf(agents)
  const turns = (a: AgentRun) => turnsOf(a, now).map((x): Turn => (stopped && x.state === 'running' ? { ...x, state: 'stale' } : x))
  const reviewers = rev.flatMap(turns).sort(byStart)
  const engineers = eng.flatMap(turns)
  const firstReview = Math.min(...reviewers.map((x) => x.a.startedAt ?? Number.POSITIVE_INFINITY))
  const builds = engineers.map((x): FixAgent => ({ ...x, role: (x.a.startedAt ?? 0) > firstReview ? 'fix pass' : 'engineer' }))
  const rounds = roundsOf(reviewers, builds.filter((x) => x.role === 'fix pass'))
  const reviews = reviewers.map((x, i): FixAgent => ({ ...x, role: 'reviewer', round: rounds[i]! }))
  return [...builds, ...reviews].sort(byStart)
}

/** The run's agents, once each, oldest first: the engineers and reviewers its pipeline is built from. */
export function fixRunAgents(repo: BoardRepo, name: string): AgentRun[] {
  if (!isOneOffName(repo, name)) return []
  const { engineers, reviewers } = rolesOf(runAgents(repo, name))
  return [...engineers, ...reviewers].sort((x, y) => (x.startedAt ?? 0) - (y.startedAt ?? 0))
}

/** The engineers and reviewers. A reviewer of a plan's final PR is none of a one-off run. */
const rolesOf = (agents: readonly AgentRun[]) => ({
  engineers: agents.filter((a) => isType(a, 'engineer')),
  reviewers: agents.filter((a) => isType(a, 'reviewer') && a.kind !== 'plan'),
})

type Stand = 'yours' | 'draft' | 'checking' | 'busy' | 'elsewhere'

/**
 * How the PR of a part stands. `yours`: open, and reviewed or done with no review, with no fix on its way (`isWaiting`). It
 * would be, or its review passed, but `busy`: an engineer of the run works, on any branch; `elsewhere`: an agent of another run works on its branch;
 * `draft`: GitHub doesn't merge it yet; `checking`: pod waits for its checks (`waitsForChecks`).
 */
function standOf(repo: BoardRepo, ref: string, part: FixPart, now: number): Stand | undefined {
  const isYours = isWaiting(part, runTurn(repo, ref, now))
  if (engineerWorks(repo, ref, now)) {
    const { pr, agents } = part
    // It passed, whatever the engineer changes now.
    const last = lastWriter(agents.filter((x) => x.role === 'reviewer'))
    const isPassed = last?.state === 'ended' && foundBy(last) === 0
    return pr?.state === 'open' && (isYours || isPassed || (isDone(pr, agents) && !needsFixes(agents))) ? 'busy' : undefined
  }
  // A change that you asked for after the review passed: pod waits for the checks of that too, with no new review.
  if (!isYours && !(waitsForChecks(repo, ref, part.pr, now) && changesAfterPass(part.all).length > 0)) return undefined
  if (worksElsewhere(repo, ref, now, (a) => a.branch === part.name || (a.pr !== undefined && a.pr === part.pr?.number))) return 'elsewhere'
  if (part.pr?.isDraft) return 'draft'
  return waitsForChecks(repo, ref, part.pr, now) ? 'checking' : 'yours'
}

const prsThatStand = (repo: BoardRepo, ref: string, now: number, stand: Stand) => fixPartsOf(repo, ref, now).filter((p) => standOf(repo, ref, p, now) === stand)

/** The PRs on the run's branches that wait on you. The Ship step of each reads `you merge` exactly then. `isUnreviewed`: no reviewer joined. */
export const fixWaitingPrs = (repo: BoardRepo, ref: string, now: number): FixHandedPr[] => fixHandedPrs(repo, ref, now, 'yours')

/** Those that would wait on you, but that are drafts. */
export const fixDraftPrs = (repo: BoardRepo, ref: string, now: number): FixHandedPr[] => fixHandedPrs(repo, ref, now, 'draft')

/** Those that would wait on you, but that pod waits for the checks of. */
export const fixCheckingPrs = (repo: BoardRepo, ref: string, now: number): FixHandedPr[] => fixHandedPrs(repo, ref, now, 'checking')

type FixHandedPr = { pr: PrStatus; isUnreviewed: boolean }
const fixHandedPrs = (repo: BoardRepo, ref: string, now: number, stand: Stand): FixHandedPr[] =>
  prsThatStand(repo, ref, now, stand).map((p) => ({ pr: p.pr!, isUnreviewed: !p.all.some((x) => x.role === 'reviewer') }))

/** The first PR on the run's branches that would wait on you, but for an agent of another run on its branch. */
export const fixPrElsewhere = (repo: BoardRepo, ref: string, now: number): number | undefined => prsThatStand(repo, ref, now, 'elsewhere')[0]?.pr?.number

/** The first PR on the run's branches that would wait on you, but for an engineer of the run that works. */
export const fixPrBusy = (repo: BoardRepo, ref: string, now: number): number | undefined => prsThatStand(repo, ref, now, 'busy')[0]?.pr?.number

/**
 * The engineer's turns after a review that passed: you asked for more, and pod makes that with no review. One that began
 * before the review and wrote after it counts too: the review can't have checked all of it.
 */
const changesAfterPass = (agents: FixAgent[]): FixAgent[] => {
  const last = agents.findLastIndex((x) => x.role === 'reviewer')
  const review = agents[last]
  if (review?.state !== 'ended' || foundBy(review) !== 0) return []
  return agents.filter((x, i) => i > last || (x.role !== 'reviewer' && (x.a.lastAt ?? 0) > (review.a.lastAt ?? 0)))
}

/**
 * What the last review leaves open on a PR that waits on you. `unchecked`: a change came after the review that passed.
 * `failing`: it found `found` problems. `unread`: it ended, and its report gives no number, so the app can't say that it passed.
 */
export type ReviewDoubt = { is: 'unchecked' } | { is: 'unread' } | { is: 'failing'; found: number }

export function reviewDoubt(repo: BoardRepo, ref: string, pr: number, now: number): ReviewDoubt | undefined {
  const agents = fixPartsOf(repo, ref, now).find((p) => p.pr?.number === pr)?.all ?? []
  if (changesAfterPass(agents).length > 0) return { is: 'unchecked' }
  const last = agents.findLast((x) => x.role === 'reviewer')
  if (!last) return undefined
  const found = foundBy(last)
  if (found === undefined) return { is: 'unread' }
  return found > 0 ? { is: 'failing', found } : undefined
}

/**
 * The open PR is yours to merge: reviewed, or a no-review PR whose engineer handed back. While the run's session works,
 * a review that asked for fixes (`needsFixes`) holds it, and so does work with no name that no review checked. Once the
 * session stops, asks, or is gone, it is yours again. A change after a review that passed gives it back to you once the
 * session stopped. An engineer at work holds it too: `standOf` says so.
 */
function isWaiting({ pr, agents, all }: FixPart, turn: RunTurn | undefined): boolean {
  if (pr?.state !== 'open') return false
  if (turn?.state === 'working') return isDone(pr, all) && !needsFixes(all)
  return isDone(pr, agents) || (turn?.state === 'stopped' && changesAfterPass(all).length > 0)
}

/**
 * A `/pod:task --no-review` PR (`reviewSkipped`, from its body) that no reviewer joined, and whose
 * newest engineer turn (by start) ended: pod hands it back with no review. Any reviewer brings back
 * the reviewed rule. An older engineer that died doesn't hold back a newer one that handed back, once it reads stale.
 */
const isNoReviewDone = (pr: PrStatus, agents: FixAgent[]): boolean => {
  if (pr.reviewSkipped !== true || agents.some((x) => x.role === 'reviewer')) return false
  return agents.filter((x) => x.role !== 'reviewer').at(-1)?.state === 'ended'
}

const isDone = (pr: PrStatus, agents: FixAgent[]): boolean => isReviewed(agents) || isNoReviewDone(pr, agents)

/** Round 1 never ran on purpose: a no-review PR with no reviewer, waiting on you or merged. */
const isReviewSkipped = (pr: PrStatus | undefined, agents: FixAgent[]): boolean =>
  pr?.reviewSkipped === true && !agents.some((x) => x.role === 'reviewer') && (pr.state === 'merged' || (pr.state === 'open' && isNoReviewDone(pr, agents)))

const phase = (x: FixAgent): string => (x.role === 'reviewer' ? (x.round !== undefined && x.round >= 2 ? `review round ${x.round}` : 'review') : x.role === 'engineer' ? 'build' : 'fix pass')

export type FixRunSummary = { plan: string; fix: string; where: string; state: 'blocked' | 'running' | 'needs-you' | 'idle'; portBase?: number }

/**
 * The review is done: the agent that wrote last is a reviewer that ended. Last write, not start: an
 * engineer continued for the fix pass keeps its first start but writes after the review. Until then
 * an open PR isn't the human's to merge (pod hands it back only after the review), like a plan's final PR.
 */
const isReviewed = (agents: FixAgent[]) => {
  const last = lastWriter(agents)
  return last !== undefined && last.role === 'reviewer' && last.state === 'ended'
}

const lastWriter = (agents: FixAgent[]) =>
  agents.reduce<FixAgent | undefined>((x, y) => (x === undefined || (y.a.lastAt ?? 0) >= (x.a.lastAt ?? 0) ? y : x), undefined)

/**
 * The review that wrote last found problems, and it isn't the last one that pod runs (`MAX_ROUNDS`), so pod sends the PR
 * back. No number, or 0: the app can't say that it found any.
 */
const needsFixes = (agents: FixAgent[]): boolean => {
  const last = lastWriter(agents)
  return last?.role === 'reviewer' && (last.round ?? 1) < MAX_ROUNDS && (foundBy(last) ?? 0) > 0
}

/**
 * Where: the newest running agent's step; else `review` for an open PR that doesn't wait on you
 * (its review hasn't run since the last build, or it asked for fixes, and it isn't a finished no-review PR); else `PR` once
 * there is one; else the newest agent's step; else `build` (pod claims the ports before it
 * dispatches the engineer).
 * State, first match: a stop with no answer that names the run (`stopsRun`) → `blocked`, as its card says; the session asks (`runTurn`) → `needs-you`; an agent running → `running`; the PR waits on you
 * (`isWaiting`) → `needs-you`; the session works → `running`; the PR would wait, and another run's agent works on it, or an engineer of this one in a normal terminal → `idle`; it stopped, also on a PR that is a draft, before the PR merged → `needs-you`; else `idle`.
 */
function summary(repo: BoardRepo, name: string, now: number): FixRunSummary {
  const turn = runTurn(repo, name, now)
  const parts = fixPartsOf(repo, name, now)
  const agents = parts.flatMap((p) => p.agents).sort(byStart)
  const running = agents.filter((x) => x.state === 'running')
  const stands = parts.map((p) => standOf(repo, name, p, now))
  const [waiting, isDraft, isReady] = [stands.includes('yours'), stands.includes('draft'), stands.some((s) => s !== undefined)]
  const isHanded = waiting || isDraft || stands.includes('checking')
  const isBusy = running.length > 0 || (turn?.state !== 'stopped' && stands.includes('busy'))
  const where =
    running.length > 0
      ? phase(running.at(-1)!)
      : !isHanded && parts.some((p) => p.pr?.state === 'open' && p.agents.length > 0)
        ? 'review'
        : parts.some((p) => p.pr)
          ? 'PR'
          : agents.length > 0
            ? phase(agents.at(-1)!)
            : 'build'
  const stopped = turn?.state === 'stopped' && !mergedPr(repo, name)
  const state =
    turn?.state === 'asks' ? 'needs-you' : isBusy ? 'running' : waiting ? 'needs-you' : turn?.state === 'working' ? 'running' : isReady && !(isDraft && stopped) ? 'idle' : stopped ? 'needs-you' : 'idle'
  const names = namesOf(repo, name)
  const blocked = repo.model.queue.some((e) => names.includes(workOf(e) ?? '') && stopsRun(e) && !isAnsweredBlocked(e))
  const run: FixRunSummary = { plan: name, fix: slugOf(name), where, state: blocked ? 'blocked' : state }
  const portBase = repo.claims.find((c) => names.includes(c.plan))?.portBase
  if (portBase !== undefined) run.portBase = portBase
  return run
}

/** The repo's listed fix runs, in `fixRunNames` order. */
export function fixRuns(repo: BoardRepo, now: number): FixRunSummary[] {
  return listedFixRuns(repo, now).map((name) => summary(repo, name, now))
}

const plural = (n: number, word: string) => `${n} ${n === 1 ? word : word.endsWith('s') ? `${word}es` : `${word}s`}`

/** What several turns of one step are called: engineers, fix passes, or review runs. */
const COUNT_WORD: Record<string, string> = { Engineer: 'engineer', 'Fix pass': 'pass' }

/** One step from the agents that did it: live while one runs, done once the newest handed back, else waiting. `run`: all the run's agents, and its state. */
export function agentStep(key: string, label: string, xs: FixAgent[], waiting: string, now: number, run: { agents: FixAgent[]; state: PlanState }): Step {
  if (xs.length === 0) return { key, label, state: 'wait', detail: waiting }
  const live = xs.some((x) => x.state === 'running')
  const last = xs.at(-1)!
  if (!live && last.state !== 'ended') {
    const state = cutOffState(run.state, last.a, run.agents.map((x) => ({ startedAt: x.a.startedAt, ended: x.state === 'ended' })))
    return { key, label, state, detail: CUT_OFF[state] ?? '' }
  }
  // Each turn's active time: a fix pass resumed hours later doesn't count the hours between, nor an idle gap.
  const { minutes, tokens } = spend(xs.map((x) => ({ a: x.a, live: x.state === 'running' })), now)
  const parts: string[] = []
  if (xs.length > 1) parts.push(plural(xs.length, COUNT_WORD[label] ?? 'run'))
  if (minutes !== undefined) parts.push(live ? `${minutes} min so far` : `${minutes} min`)
  if (!live && tokens !== undefined) parts.push(`${formatTokens(tokens)} tok`)
  return { key, label, state: live ? 'live' : 'done', detail: parts.join(' · ') || (live ? 'running' : 'done') }
}

const PR_STEP: Record<PrStatus['state'], { state: StepState; text: string }> = {
  open: { state: 'you', text: 'you merge' },
  merged: { state: 'done', text: 'merged' },
  closed: { state: 'blocked', text: 'closed' },
}

/** The stages of one part of a run: Build, Review, Ship. `state`: that of the run `ref`. */
export function partStages(repo: BoardRepo, ref: string, part: FixPart, now: number, state: PlanState): Stage[] {
  const { agents, pr } = part
  const of = (pred: (x: FixAgent) => boolean) => agents.filter(pred)
  const turn = runTurn(repo, ref, now)
  const stand = standOf(repo, ref, part, now)
  const [isReady, waiting] = [stand !== undefined, stand === 'yours']
  const run = { agents, state }
  const ship: Step = !pr
    ? { key: 'pr', label: 'PR', state: 'wait', detail: NOT_OPEN }
    : stand === 'draft'
      ? { key: 'pr', label: 'PR', state: turn?.state === 'stopped' ? 'you' : 'wait', detail: `PR #${pr.number} · ${NOT_READY}` }
      : stand === 'checking'
      ? { key: 'pr', label: 'PR', state: 'live', detail: checksWords(repo, pr.number) }
      : pr.state === 'open' && !waiting
      ? { key: 'pr', label: 'PR', state: 'wait', detail: `PR #${pr.number} · ${stand === 'busy' ? AT_WORK : isReady ? ELSEWHERE : 'after review'}` }
      : { key: 'pr', label: 'PR', state: PR_STEP[pr.state].state, detail: `PR #${pr.number} · ${PR_STEP[pr.state].text}` }
  if (waiting && pr) Object.assign(ship, { waitsOnPr: true, merge: { number: pr.number } })
  /** A merged PR was built and reviewed. With no agent at all, its session is past the transcript window, so no figures. */
  const ran = (step: Step): Step => (pr?.state === 'merged' && agents.length === 0 ? { ...step, state: 'done', detail: 'no transcript' } : step)
  /** A no-review PR's Round 1 says why no review ran, also with no transcript left. */
  const isUnreviewed = isReviewSkipped(pr, part.all)
  const round1: Step = isUnreviewed
    ? { key: 'round-1', label: 'Round 1', state: 'skipped', detail: NO_REVIEW }
    : ran(agentStep('round-1', 'Round 1', of((x) => x.role === 'reviewer' && x.round === 1), 'not started', now, run))
  const passes = of((x) => x.role === 'fix pass')
  // pod handed the PR over, or it merged. A session that is still at work can send the run to a fix pass.
  const isHandedOver = pr?.state === 'merged' || (isReady && turn?.state !== 'working' && turn?.state !== 'asks')
  const lastReview = agents.findLast((x) => x.role === 'reviewer' && x.state === 'ended')
  // With no number, a review that nothing followed passed.
  const isPassed = lastReview !== undefined && (foundBy(lastReview) ?? passes.length) === 0
  /** A step that runs only after a failed review: skipped once it can't run any more, and unknown with no transcript. */
  const ifFailed = (key: string, label: string, xs: FixAgent[], waitsFor: string): Step => {
    if (xs.length === 0 && isUnreviewed) return { key, label, state: 'skipped', detail: 'no review' }
    if (xs.length > 0 || !isHandedOver) return agentStep(key, label, xs, waitsFor, now, run)
    if (agents.length === 0) return { key, label, state: 'unknown', detail: 'no transcript' }
    return { key, label, state: 'skipped', detail: isPassed ? REVIEW_PASSED : '' }
  }
  return [
    {
      key: 'build',
      caption: 'Build',
      steps: [
        ran(agentStep('engineer', 'Engineer', of((x) => x.role === 'engineer'), 'not started', now, run)),
        ifFailed('fix-pass', 'Fix pass', passes, 'only if review fails'),
      ],
    },
    {
      key: 'review',
      caption: 'Review',
      steps: [
        round1,
        ifFailed('round-2', 'Round 2', of((x) => x.role === 'reviewer' && x.round === 2), 'only after a fix pass'),
        ifFailed('round-3', 'Round 3', of((x) => x.role === 'reviewer' && (x.round ?? 1) >= MAX_ROUNDS), 'only after a second fix pass'),
      ],
    },
    { key: 'ship', caption: 'Ship', steps: [ship] },
  ]
}

/**
 * The fix run's pipeline (that of its first branch) and the log of all its agents; undefined when `name` is no fix run of the
 * repo. `state`: the one that the runs list shows, when the caller has it.
 */
export function buildFixPipeline(repo: BoardRepo, name: string, now: number, state?: PlanState): FixPipeline | undefined {
  if (!isOneOffName(repo, name)) return undefined
  const [first] = fixPartsOf(repo, name, now)
  const stages = first ? partStages(repo, name, first, now, state ?? summary(repo, name, now).state) : []
  const log = fixAgents(repo, name, now).map((x): FixLogRow => {
    const row: FixLogRow = { agentId: x.a.id, role: x.role, state: x.state, engineer: x.role !== 'reviewer' }
    if (x.turn !== undefined) row.turn = x.turn
    if (x.round !== undefined) row.round = x.round
    if (x.a.startedAt !== undefined) row.startedAt = x.a.startedAt
    if (x.state !== 'running' && x.a.lastAt !== undefined) row.endedAt = x.a.lastAt
    return row
  })
  return { slug: slugOf(name), stages, log }
}

/** A view of one of the agent's runs lists it: its cards, or its log. Only for an agent with `runs`. */
function isListed(repo: BoardRepo, a: AgentRun): boolean {
  return (a.runs ?? []).some((id) => {
    const run = repo.saved?.find((r) => r.id === id)
    // An archived run isn't on the Board. Its cards have what they had.
    if (!run) return isType(a, 'engineer') || isType(a, 'reviewer')
    // A branch of a plan's run has the cards of a task.
    if (run.ref === undefined || (run.others && isOneOffReviewer(a))) return isType(a, 'engineer') || isOneOffReviewer(a) || isType(a, 'researcher')
    const plan = repo.model.plans.find((p) => p.slug === run.ref)
    if (plan) return isType(a, 'engineer') || (isType(a, 'reviewer') && !isOneOffReviewer(a)) || isType(a, 'researcher') || (!isType(a, 'scout') && isPlanAgent(a, plan))
    // A plan whose file is gone has no cards.
    return isOneOffName(repo, run.ref) && (isType(a, 'engineer') || (isType(a, 'reviewer') && a.kind !== 'plan'))
  })
}

/**
 * The repo's agents that no run lists, newest first: not an agent of any plan in the repo, and not
 * one of a fix run's (a finished one too, so its agents don't come back here when it leaves the list), but one that no view of its run shows, such as a scout. And from a session started in OpenAFlow. Only those that wrote in the last OTHER_WINDOW_MS, OTHER_CAP at most.
 * Each has its role (the type without `pod:`) and one dispatch field (branch, else plan, else sprint), never text.
 */
export function otherActivity(repo: BoardRepo, now: number): OtherAgent[] {
  const app = appSessionIds(repo)
  // With no word from the saved runs, a branch with a name of its own is a run only in the list.
  const names = fixRunNames(repo).filter((name) => oneOffKind(name) !== undefined || repo.refs?.includes(name))
  const isOfRun = (a: AgentRun) => (a.runs ? isListed(repo, a) : names.some((n) => namesRun(repo, a, n)) || repo.model.plans.some((p) => isPlanAgent(a, p)))
  return repo.agents
    .filter((a) => a.lastAt !== undefined && now - a.lastAt < OTHER_WINDOW_MS)
    .filter((a) => app.has(a.session))
    .filter((a) => !isOfRun(a))
    .sort((x, y) => (y.lastAt ?? 0) - (x.lastAt ?? 0))
    .slice(0, OTHER_CAP)
    .map((a) => {
      const out: OtherAgent = { id: a.id, role: a.type.replace(/^pod:/, ''), state: agentState(a, now) }
      const detail = a.branch ?? a.plan ?? a.sprint
      if (detail !== undefined) out.detail = detail
      if (a.startedAt !== undefined) out.startedAt = a.startedAt
      if (a.lastAt !== undefined) out.lastAt = a.lastAt
      return out
    })
}
