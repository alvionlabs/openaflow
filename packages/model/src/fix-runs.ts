// Fix runs: a one-off run, read from its agents or the session that named it. pod 0.10.0+ names it
// `/pod:task` (`<repo> task-<slug>`, a `kind: task` reviewer); older pod names it `/pod:fix`
// (`<repo> fix-<slug>`, a `kind: fix` reviewer). Both forms are read.
// Its pipeline (Build → Review → Ship), its agent log, and the repo's other activity:
// agents tied to no run. Pure. The rules and why are in
// .openaflow/workflows/claude-pod/state/feature-details/runs-and-pipeline.md.

import type { AgentRun, AgentState, BoardRepo, PrStatus } from './board.ts'
import { appSessionIds, CUT_OFF, cutOffState, isAnsweredBlocked, isOneOffReviewKind, isPlanAgent, isType, NO_REVIEW, NOT_OPEN, REVIEW_PASSED, spend, stopsRun, type PlanState, type Stage, type Step } from './pipeline.ts'
import { formatTokens } from './pod-flow/model.ts'
import { ELSEWHERE, namesRun, runAgents, worksElsewhere } from './run-agents.ts'
import { branchesOf, branchPr, refOf } from './run-branches.ts'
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

/** The one-off run a queue entry names (its `plan:`, or a `slice:` with no plan or sprint). */
export function oneOffOf(e: Pick<QueueItem, 'plan' | 'sprint' | 'slice'>): string | undefined {
  const name = e.plan ?? (e.sprint === undefined ? e.slice : undefined)
  return name !== undefined && oneOffKind(name) !== undefined ? name : undefined
}

/** The queue entry names the one-off run, by any of its branches. */
export function isEntryOf(repo: Pick<BoardRepo, 'saved'>, e: Pick<QueueItem, 'plan' | 'sprint' | 'slice'>, ref: string): boolean {
  const name = oneOffOf(e)
  return name !== undefined && refOf(repo, name) === ref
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

/** The branch of a one-off run's own agent. A slice's engineer has none: a sprint's name can start with `task-` too. */
function oneOffBranch(repo: Pick<BoardRepo, 'model'>, a: AgentRun): string | undefined {
  if (!isOneOffReviewer(a) && !(isType(a, 'engineer') && a.slice === undefined && !repo.model.plans.some((p) => isPlanAgent(a, p)))) return undefined
  return a.branch
}

/**
 * Every one-off run of the app's sessions, listed or not, once each: the branches named `task-<slug>` or `fix-<slug>` that an
 * agent of theirs works on, then those that a session named, then those that the server names. One that names a plan is
 * that plan's run, and a branch that a saved run moved to is that run.
 */
export function fixRunNames(repo: Pick<BoardRepo, 'model' | 'agents' | 'hosted' | 'refs' | 'saved'>): string[] {
  const plans = new Set(repo.model.plans.map((p) => p.slug))
  const app = appSessionIds(repo)
  const branches = repo.agents.filter((a) => app.has(a.session)).map((a) => oneOffBranch(repo, a) ?? '')
  const names = [...branches, ...(repo.hosted ?? []).flatMap((s) => s.plans ?? []).map((p) => p.slug), ...(repo.refs ?? [])]
  return [...new Set(names.map((n) => refOf(repo, n)).filter((n) => oneOffKind(n) !== undefined && !plans.has(n)))]
}

/** The one-off run is a run of a session started in OpenAFlow. A finished one too, so its queue entries keep their answer. */
export const isAppFixRun = (repo: BoardRepo, name: string): boolean => appSessionsOf(repo, name, (a) => namesRun(repo, a, name)).length > 0

/** An agent of the run runs, by its transcript alone: the join must never read the run's turn (run-turn.ts). */
const isFixRunWorking = (repo: BoardRepo, name: string, now: number) => fixRunAgents(repo, name).some((a) => agentState(a, now) === 'running')

/** The runs that the server names and that are no plan and no one-off run of the repo: the plan's file is gone. */
export const goneRefs = (repo: Pick<BoardRepo, 'refs' | 'model'>): string[] =>
  (repo.refs ?? []).filter((ref) => oneOffKind(ref) === undefined && !repo.model.plans.some((p) => p.slug === ref))

/** The one-off runs that are there: those that pod didn't clean up (`canStay`). */
export const foundFixRuns = (repo: BoardRepo, now: number): string[] =>
  fixRunNames(repo).filter((name) => canStay(repo, { branch: name, working: isFixRunWorking(repo, name, now) }))

/** The one-off runs in the list: those that the server names (`BoardRepo.refs`). With no such list, those that are found. */
export const listedFixRuns = (repo: BoardRepo, now: number): string[] =>
  repo.refs ? fixRunNames(repo).filter((name) => repo.refs!.includes(name)) : foundFixRuns(repo, now)

/** The PR gh found by the run's head branch, also after its work moved to another one. */
export const fixPr = branchPr

/** The run's agents (`fixTurns`). Once the run's session stopped (`runTurn`), none is running: one with no end record is stale. */
export const fixAgents = (repo: BoardRepo, name: string, now: number): FixAgent[] => fixTurns(runAgents(repo, name), now, isRunStopped(repo, name, now))

/**
 * What the agents of a one-off run do, one entry per turn, oldest first. An engineer turn that started after
 * the first review is a fix pass, whether a new agent or the same one resumed. `roundsOf` gives a reviewer's round.
 * `stopped`: none is running, so one with no end record is stale.
 */
export function fixTurns(agents: readonly AgentRun[], now: number, stopped: boolean): FixAgent[] {
  const { engineers: eng, reviewers: rev } = fixParts(agents)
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
  if (!fixRunNames(repo).includes(name)) return []
  const { engineers, reviewers } = fixParts(runAgents(repo, name))
  return [...engineers, ...reviewers].sort((x, y) => (x.startedAt ?? 0) - (y.startedAt ?? 0))
}

/** The engineers and reviewers. A reviewer of a plan's final PR is none of a one-off run. */
const fixParts = (agents: readonly AgentRun[]) => ({
  engineers: agents.filter((a) => isType(a, 'engineer')),
  reviewers: agents.filter((a) => isType(a, 'reviewer') && a.kind !== 'plan'),
})

/**
 * The run's PR while it waits on you: open, and reviewed or done with no review, with no fix on its way (`isWaiting`). The
 * Ship step reads `you merge` exactly then.
 */
export function fixWaitingPr(repo: BoardRepo, name: string, now: number): PrStatus | undefined {
  const pr = fixPr(repo, name)
  return isWaiting(pr, fixAgents(repo, name, now), runTurn(repo, name, now)) && !isHeldElsewhere(repo, name, now) ? pr : undefined
}

/** An agent of another run works on the branch of the run's PR. */
const isHeldElsewhere = (repo: BoardRepo, name: string, now: number): boolean => {
  const { number, branch = name } = fixPr(repo, name) ?? {}
  return worksElsewhere(repo, name, now, (a) => a.branch === branch || (a.pr !== undefined && a.pr === number))
}

/** The run's PR that would wait on you, but for an agent of another run on its branch. */
export function fixPrElsewhere(repo: BoardRepo, name: string, now: number): number | undefined {
  const pr = fixPr(repo, name)
  return isWaiting(pr, fixAgents(repo, name, now), runTurn(repo, name, now)) && isHeldElsewhere(repo, name, now) ? pr?.number : undefined
}

/** The engineer's turns after a review that passed: you asked for more, and pod makes that with no review. */
const changesAfterPass = (agents: FixAgent[]): FixAgent[] => {
  const last = agents.findLastIndex((x) => x.role === 'reviewer')
  return agents[last]?.state === 'ended' && foundBy(agents[last]) === 0 ? agents.slice(last + 1) : []
}
const isChanged = (agents: FixAgent[]): boolean => changesAfterPass(agents).at(-1)?.state === 'ended'

/**
 * What the last review leaves open on a PR that waits on you. `unchecked`: a change came after the review that passed.
 * `failing`: it found `found` problems. `unread`: it ended, and its report gives no number, so the app can't say that it passed.
 */
export type ReviewDoubt = { is: 'unchecked' } | { is: 'unread' } | { is: 'failing'; found: number }

export function reviewDoubt(repo: BoardRepo, name: string, now: number): ReviewDoubt | undefined {
  const agents = fixAgents(repo, name, now)
  if (changesAfterPass(agents).length > 0) return { is: 'unchecked' }
  const last = agents.findLast((x) => x.role === 'reviewer')
  if (!last) return undefined
  const found = foundBy(last)
  if (found === undefined) return { is: 'unread' }
  return found > 0 ? { is: 'failing', found } : undefined
}

/**
 * The open PR is yours to merge: reviewed, or a no-review PR whose engineer handed back. While the run's session works,
 * a review that asked for fixes (`needsFixes`) holds it. Once the session stops, asks, or is gone, it is yours again.
 * A change after a review that passed gives it back to you once the session stopped.
 */
const isWaiting = (pr: PrStatus | undefined, agents: FixAgent[], turn: RunTurn | undefined): boolean =>
  pr?.state === 'open' && ((isReviewed(agents) && !(turn?.state === 'working' && needsFixes(agents))) || isNoReviewDone(pr, agents) || (turn?.state === 'stopped' && isChanged(agents)))

/**
 * A `/pod:task --no-review` PR (`reviewSkipped`, from its body) that no reviewer joined, and whose
 * newest engineer turn (by start) ended: pod hands it back with no review. Any reviewer brings back
 * the reviewed rule. An older engineer that died doesn't hold back a newer one that handed back.
 */
const isNoReviewDone = (pr: PrStatus, agents: FixAgent[]): boolean => {
  if (pr.reviewSkipped !== true || agents.some((x) => x.role === 'reviewer')) return false
  return agents.filter((x) => x.role !== 'reviewer').at(-1)?.state === 'ended'
}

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
 * (`isWaiting`) → `needs-you`; the session works → `running`; the PR would wait, and another run's agent works on it → `idle`; it stopped before the PR merged → `needs-you`; else `idle`.
 */
function summary(repo: BoardRepo, name: string, agents: FixAgent[], turn: RunTurn | undefined, now: number): FixRunSummary {
  const pr = fixPr(repo, name)
  const running = agents.filter((x) => x.state === 'running')
  const isReady = isWaiting(pr, agents, turn)
  const waiting = isReady && !isHeldElsewhere(repo, name, now)
  const where =
    running.length > 0
      ? phase(running.at(-1)!)
      : pr?.state === 'open' && !waiting && agents.length > 0
        ? 'review'
        : pr
          ? 'PR'
          : agents.length > 0
            ? phase(agents.at(-1)!)
            : 'build'
  const stopped = turn?.state === 'stopped' && pr?.state !== 'merged'
  const state =
    turn?.state === 'asks' ? 'needs-you' : running.length > 0 ? 'running' : waiting ? 'needs-you' : turn?.state === 'working' ? 'running' : isReady ? 'idle' : stopped ? 'needs-you' : 'idle'
  const blocked = repo.model.queue.some((e) => isEntryOf(repo, e, name) && stopsRun(e) && !isAnsweredBlocked(e))
  const run: FixRunSummary = { plan: name, fix: slugOf(name), where, state: blocked ? 'blocked' : state }
  const portBase = repo.claims.find((c) => branchesOf(repo, name).includes(c.plan))?.portBase
  if (portBase !== undefined) run.portBase = portBase
  return run
}

/** The repo's listed fix runs, in `fixRunNames` order. */
export function fixRuns(repo: BoardRepo, now: number): FixRunSummary[] {
  return listedFixRuns(repo, now).map((name) => summary(repo, name, fixAgents(repo, name, now), runTurn(repo, name, now), now))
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

/** The fix run's pipeline (Build, Review, Ship) and agent log; undefined when `name` is no fix run of the repo. `state`: the one that the runs list shows, when the caller has it. */
export function buildFixPipeline(repo: BoardRepo, name: string, now: number, state?: PlanState): FixPipeline | undefined {
  if (!fixRunNames(repo).includes(name)) return undefined
  const agents = fixAgents(repo, name, now)
  const of = (pred: (x: FixAgent) => boolean) => agents.filter(pred)
  const pr = fixPr(repo, name)
  const turn = runTurn(repo, name, now)
  const isReady = isWaiting(pr, agents, turn)
  const waiting = isReady && !isHeldElsewhere(repo, name, now)
  const run = { agents, state: state ?? summary(repo, name, agents, turn, now).state }
  const ship: Step = !pr
    ? { key: 'pr', label: 'PR', state: 'wait', detail: NOT_OPEN }
    : pr.state === 'open' && !waiting
      ? { key: 'pr', label: 'PR', state: 'wait', detail: `PR #${pr.number} · ${isReady ? ELSEWHERE : 'after review'}` }
      : { key: 'pr', label: 'PR', state: PR_STEP[pr.state].state, detail: `PR #${pr.number} · ${PR_STEP[pr.state].text}` }
  if (waiting && pr) Object.assign(ship, { waitsOnPr: true, merge: { number: pr.number } })
  /** A merged PR was built and reviewed. With no agent at all, its session is past the transcript window, so no figures. */
  const ran = (step: Step): Step => (pr?.state === 'merged' && agents.length === 0 ? { ...step, state: 'done', detail: 'no transcript' } : step)
  /** A no-review PR's Round 1 says why no review ran, also with no transcript left. */
  const isUnreviewed = isReviewSkipped(pr, agents)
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
  const stages: Stage[] = [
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
  const log = agents.map((x): FixLogRow => {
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
    if (run.ref === undefined) return isType(a, 'engineer') || isOneOffReviewer(a) || isType(a, 'researcher')
    const plan = repo.model.plans.find((p) => p.slug === run.ref)
    if (plan) return isType(a, 'engineer') || (isType(a, 'reviewer') && !isOneOffReviewer(a)) || isType(a, 'researcher') || (!isType(a, 'scout') && isPlanAgent(a, plan))
    // A plan whose file is gone has no cards.
    return oneOffKind(run.ref) !== undefined && (isType(a, 'engineer') || (isType(a, 'reviewer') && a.kind !== 'plan'))
  })
}

/**
 * The repo's agents that no run lists, newest first: not an agent of any plan in the repo, and not
 * one of a fix run's (a finished one too, so its agents don't come back here when it leaves the list), but one that no view of its run shows, such as a scout. And from a session started in OpenAFlow. Only those that wrote in the last OTHER_WINDOW_MS, OTHER_CAP at most.
 * Each has its role (the type without `pod:`) and one dispatch field (branch, else plan, else sprint), never text.
 */
export function otherActivity(repo: BoardRepo, now: number): OtherAgent[] {
  const app = appSessionIds(repo)
  const names = fixRunNames(repo)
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
