// Fix runs: a one-off run, read from its port claim or its agents. pod 0.10.0+ names it
// `/pod:task` (`<repo> task-<slug>`, a `kind: task` reviewer); older pod names it `/pod:fix`
// (`<repo> fix-<slug>`, a `kind: fix` reviewer). Both forms are read.
// Its pipeline (Build → Review → Ship), its agent log, and the repo's other activity:
// agents tied to no run. Pure. The rules and why are in
// .openaflow/workflows/claude-pod/state/feature-details/runs-and-pipeline.md.

import type { AgentRun, AgentState, BoardRepo, PrStatus } from './board.ts'
import { appSessionIds, CUT_OFF, cutOffState, isAnsweredBlocked, isOneOffReviewKind, isPlanAgent, isType, NO_REVIEW, NOT_OPEN, prByBranch, REVIEW_PASSED, spend, stopsRun, type PlanState, type Stage, type Step } from './pipeline.ts'
import { formatTokens } from './pod-flow/model.ts'
import type { QueueItem } from './run-model.ts'
import { isRunStopped, runTurn, type RunTurn } from './run-turn.ts'
import type { StepState } from './steps.ts'
import { agentState } from './transcript.ts'
import { appSessionsOf, canStay, staysUnclaimed } from './unclaimed-runs.ts'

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

/** The slug after the claim name's one-off prefix. */
const slugOf = (name: string) => name.slice(oneOff(name)?.prefix.length ?? 0)

export type FixRole = 'engineer' | 'fix pass' | 'reviewer'
export type FixLogRow = { agentId: string; role: FixRole; turn?: number; round?: number; startedAt?: number; endedAt?: number; state: AgentState; engineer: boolean }
export type FixPipeline = { slug: string; stages: Stage[]; log: FixLogRow[] }
export type OtherAgent = { id: string; role: string; detail?: string; startedAt?: number; lastAt?: number; state: AgentState }

/** One turn of an agent of a one-off run. */
export type FixAgent = { a: AgentRun; turn?: number; role: FixRole; round?: number; state: AgentState }

const byStart = (x: { a: AgentRun }, y: { a: AgentRun }) => (x.a.startedAt ?? 0) - (y.a.startedAt ?? 0)

const isOneOffReviewer = (a: AgentRun) => isType(a, 'reviewer') && isOneOffReviewKind(a.kind)

/** The branch of a one-off run's own agent. A slice's engineer has none: a sprint's name can start with `task-` too. */
function oneOffBranch(repo: Pick<BoardRepo, 'model'>, a: AgentRun): string | undefined {
  if (!isOneOffReviewer(a) && !(isType(a, 'engineer') && a.slice === undefined && !repo.model.plans.some((p) => isPlanAgent(a, p)))) return undefined
  return a.branch
}

/**
 * Every one-off run the repo knows, listed or not, once each: the claims named `task-<slug>` or `fix-<slug>`, in claim order,
 * then the branches of that form that an agent of the app's sessions works on, then those that the server names. One that
 * names a plan is that plan's run.
 */
export function fixRunNames(repo: Pick<BoardRepo, 'model' | 'claims' | 'agents' | 'hosted' | 'refs'>): string[] {
  const plans = new Set(repo.model.plans.map((p) => p.slug))
  const app = appSessionIds(repo)
  const names = [...repo.claims.map((c) => c.plan), ...repo.agents.filter((a) => app.has(a.session)).map((a) => oneOffBranch(repo, a) ?? ''), ...(repo.refs ?? [])]
  return [...new Set(names.filter((n) => oneOffKind(n) !== undefined && !plans.has(n)))]
}

/**
 * The one-off run is a run of a session started in OpenAFlow. It needs no claim, so a finished run's queue entries keep
 * their answer.
 */
export function isAppFixRun(repo: BoardRepo, name: string): boolean {
  const { engineers, reviewers } = matchFixAgents(repo, name)
  const own = new Set([...engineers, ...reviewers])
  return appSessionsOf(repo, name, (a) => own.has(a)).length > 0
}

const isClaimedFixRun = (repo: BoardRepo, name: string) => repo.claims.some((c) => c.plan === name)

/** An agent of the run runs, by its transcript alone: the join must never read the run's turn (run-turn.ts). */
const isFixRunWorking = (repo: BoardRepo, name: string, now: number) => fixRunAgents(repo, name).some((a) => agentState(a, now) === 'running')

/** The runs that the server names and that are no plan and no one-off run of the repo: the plan's file is gone. */
export const goneRefs = (repo: Pick<BoardRepo, 'refs' | 'model'>): string[] =>
  (repo.refs ?? []).filter((ref) => oneOffKind(ref) === undefined && !repo.model.plans.some((p) => p.slug === ref))

/**
 * The one-off runs that the board can list, whatever gh says of their PRs: those that the server names. With no such list:
 * a claimed one, or one that pod hasn't cleaned up (`canStay`).
 */
export const possibleFixRuns = (repo: BoardRepo, now: number): string[] =>
  fixRunNames(repo).filter((name) => repo.refs ? repo.refs.includes(name) : isClaimedFixRun(repo, name) || canStay(repo, { branch: name, working: isFixRunWorking(repo, name, now) }))

/** The one-off runs the board lists: those that the server names. With no such list, from a session started in OpenAFlow: claimed, or unclaimed until its PR merged and pod cleaned up (`staysUnclaimed`). */
export const listedFixRuns = (repo: BoardRepo, now: number): string[] =>
  possibleFixRuns(repo, now).filter((name) => {
    if (repo.refs) return true
    if (!isAppFixRun(repo, name)) return false
    if (isClaimedFixRun(repo, name)) return true
    const agents = fixRunAgents(repo, name)
    const sessions = appSessionsOf(repo, name, (a) => agents.includes(a))
    return staysUnclaimed(repo, { branch: name, pr: fixPr(repo, name), working: isFixRunWorking(repo, name, now), agents, sessions }, now)
  })

/** The PR gh found by the run's head branch. */
export const fixPr = (repo: BoardRepo, name: string): PrStatus | undefined => prByBranch(repo, name)

export type Turn = { a: AgentRun; turn?: number; state: AgentState }

/**
 * An agent's turns, each as the agent with that turn's start, last write, and tokens. An agent
 * resumed after a hand-back (SendMessage) has several; earlier turns ended at their hand-back.
 */
export function turnsOf(a: AgentRun, now: number): Turn[] {
  const turns = a.turns
  if (!turns || turns.length < 2) return [{ a, state: agentState(a, now) }]
  return turns.map((t, i) => ({
    a: { ...a, startedAt: t.startedAt, lastAt: t.lastAt, tokens: t.tokens, ...clipActive(a, t.startedAt, t.lastAt) },
    turn: i,
    state: i === turns.length - 1 ? agentState(a, now) : 'ended',
  }))
}

/** The agent's active spans cut to one turn, so the time between turns never counts. */
function clipActive(a: AgentRun, from: number, to: number): Pick<AgentRun, 'active'> {
  if (!a.active) return {}
  const active = a.active.filter(([x, y]) => y >= from && x <= to).map(([x, y]): [number, number] => [Math.max(x, from), Math.min(y, to)])
  return { active }
}

/**
 * The run's agents, one entry per turn, oldest first. Engineers by their dispatch branch;
 * reviewers by `kind: task` or `kind: fix` plus the branch or the PR number. An engineer turn that started after
 * the first review is a fix pass, whether a new agent or the same one resumed. A reviewer's first
 * turn takes its `round` field; else, and for a resumed turn, 2 when it started after a fix pass, else 1.
 * Once the run's session stopped (`runTurn`), none is running: one with no end record is stale.
 */
export function fixAgents(repo: BoardRepo, name: string, now: number): FixAgent[] {
  const { engineers: eng, reviewers: rev } = matchFixAgents(repo, name)
  const stopped = isRunStopped(repo, name, now)
  const turns = (a: AgentRun) => turnsOf(a, now).map((x): Turn => (stopped && x.state === 'running' ? { ...x, state: 'stale' } : x))
  const reviewers = rev.flatMap(turns)
  const engineers = eng.flatMap(turns)
  const start = (x: Turn) => x.a.startedAt ?? 0
  const firstReview = Math.min(...reviewers.map((x) => x.a.startedAt ?? Number.POSITIVE_INFINITY))
  const builds = engineers.map((x): FixAgent => ({ ...x, role: start(x) > firstReview ? 'fix pass' : 'engineer' }))
  const firstPass = Math.min(...builds.filter((x) => x.role === 'fix pass').map((x) => x.a.startedAt ?? Number.POSITIVE_INFINITY))
  const reviews = reviewers.map((x): FixAgent => {
    const field = x.turn === undefined || x.turn === 0 ? x.a.round : undefined
    return { ...x, role: 'reviewer', round: field ?? (start(x) > firstPass ? 2 : 1) }
  })
  return [...builds, ...reviews].sort(byStart)
}

/** The run's agents, once each, oldest first: the engineers and reviewers its pipeline is built from. */
export function fixRunAgents(repo: BoardRepo, name: string): AgentRun[] {
  if (!fixRunNames(repo).includes(name)) return []
  const { engineers, reviewers } = matchFixAgents(repo, name)
  return [...engineers, ...reviewers].sort((x, y) => (x.startedAt ?? 0) - (y.startedAt ?? 0))
}

/**
 * Engineers by their dispatch branch; reviewers by a one-off kind (`task` or `fix`, either one on either
 * run, as the branch or PR already names the run) plus the branch or the PR number.
 */
function matchFixAgents(repo: BoardRepo, name: string): { engineers: AgentRun[]; reviewers: AgentRun[] } {
  const pr = fixPr(repo, name)?.number
  const isReviewer = (a: AgentRun) => isOneOffReviewer(a) && (a.branch === name || (a.pr !== undefined && a.pr === pr))
  return {
    engineers: repo.agents.filter((a) => isType(a, 'engineer') && a.branch === name),
    reviewers: repo.agents.filter(isReviewer),
  }
}

/**
 * The run's PR while it waits on you: open, and reviewed or done with no review, with no fix on its way (`isWaiting`). The
 * Ship step reads `you merge` exactly then.
 */
export function fixWaitingPr(repo: BoardRepo, name: string, now: number): PrStatus | undefined {
  const pr = fixPr(repo, name)
  return isWaiting(pr, fixAgents(repo, name, now), runTurn(repo, name, now)) ? pr : undefined
}

/**
 * The open PR is yours to merge: reviewed, or a no-review PR whose engineer handed back. While the run's session works,
 * a review that asked for fixes (`needsFixes`) holds it. Once the session stops, asks, or is gone, it is yours again.
 */
const isWaiting = (pr: PrStatus | undefined, agents: FixAgent[], turn: RunTurn | undefined): boolean =>
  pr?.state === 'open' && ((isReviewed(agents) && !(turn?.state === 'working' && needsFixes(agents))) || isNoReviewDone(pr, agents))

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

const phase = (x: FixAgent): string => (x.role === 'reviewer' ? (x.round !== undefined && x.round >= 2 ? 'review round 2' : 'review') : x.role === 'engineer' ? 'build' : 'fix pass')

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
 * The review that wrote last found problems in round 1, so pod sends the PR back. pod reviews twice at most, so nothing
 * goes back after round 2. A review with no `round` field after one that ended is round 2 too, also with no fix pass between
 * them. No number, or 0: the app can't say that it found any.
 */
const needsFixes = (agents: FixAgent[]): boolean => {
  const last = lastWriter(agents)
  // A continued reviewer handed back before, so its next turn is round 2.
  if (last?.role !== 'reviewer' || last.round !== 1 || (last.turn ?? 0) > 0) return false
  const isAgain = last.a.round === undefined && agents.slice(0, agents.indexOf(last)).some((x) => x.role === 'reviewer' && x.state === 'ended')
  return !isAgain && (last.a.fixes ?? 0) > 0
}

/**
 * Where: the newest running agent's step; else `review` for an open PR that doesn't wait on you
 * (its review hasn't run since the last build, or it asked for fixes, and it isn't a finished no-review PR); else `PR` once
 * there is one; else the newest agent's step; else `build` (pod claims the ports before it
 * dispatches the engineer).
 * State, first match: a stop with no answer that names the run (`stopsRun`) → `blocked`, as its card says; the session asks (`runTurn`) → `needs-you`; an agent running → `running`; the PR waits on you
 * (`isWaiting`) → `needs-you`; the session works → `running`; it stopped before the PR merged → `needs-you`; else `idle`.
 */
function summary(repo: BoardRepo, name: string, agents: FixAgent[], turn: RunTurn | undefined): FixRunSummary {
  const pr = fixPr(repo, name)
  const running = agents.filter((x) => x.state === 'running')
  const waiting = isWaiting(pr, agents, turn)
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
    turn?.state === 'asks' ? 'needs-you' : running.length > 0 ? 'running' : waiting ? 'needs-you' : turn?.state === 'working' ? 'running' : stopped ? 'needs-you' : 'idle'
  const blocked = repo.model.queue.some((e) => oneOffOf(e) === name && stopsRun(e) && !isAnsweredBlocked(e))
  const run: FixRunSummary = { plan: name, fix: slugOf(name), where, state: blocked ? 'blocked' : state }
  const portBase = repo.claims.find((c) => c.plan === name)?.portBase
  if (portBase !== undefined) run.portBase = portBase
  return run
}

/** The repo's listed fix runs, in `fixRunNames` order. A claimed run is listed while its claim exists, also long after its PR merged: only cleanup frees the claim. */
export function fixRuns(repo: BoardRepo, now: number): FixRunSummary[] {
  return listedFixRuns(repo, now).map((name) => summary(repo, name, fixAgents(repo, name, now), runTurn(repo, name, now)))
}

const plural = (n: number, word: string) => `${n} ${n === 1 ? word : word.endsWith('s') ? `${word}es` : `${word}s`}`

/** What several turns of one step are called: engineers, fix passes, or review runs. */
const COUNT_WORD: Record<string, string> = { Engineer: 'engineer', 'Fix pass': 'pass' }

/** One step from the agents that did it: live while one runs, done once the newest handed back, else waiting. `run`: all the run's agents, and its state. */
function agentStep(key: string, label: string, xs: FixAgent[], waiting: string, now: number, run: { agents: FixAgent[]; state: PlanState }): Step {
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
  const waiting = isWaiting(pr, agents, turn)
  const run = { agents, state: state ?? summary(repo, name, agents, turn).state }
  const ship: Step = !pr
    ? { key: 'pr', label: 'PR', state: 'wait', detail: NOT_OPEN }
    : pr.state === 'open' && !waiting
      ? { key: 'pr', label: 'PR', state: 'wait', detail: `PR #${pr.number} · after review` }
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
  const isHandedOver = pr?.state === 'merged' || (waiting && turn?.state !== 'working' && turn?.state !== 'asks')
  const isPassed = passes.length === 0 && agents.some((x) => x.role === 'reviewer' && x.state === 'ended')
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
      steps: [round1, ifFailed('round-2', 'Round 2', of((x) => x.role === 'reviewer' && x.round !== 1), 'only after a fix pass')],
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

/**
 * The repo's agents tied to no run, newest first: not an agent of any plan in the repo, and not
 * one of a fix run's (a finished one too, so its agents don't come back here when it leaves the list), and from a session started in OpenAFlow. Only those that wrote in the last OTHER_WINDOW_MS, OTHER_CAP at most.
 * Each has its role (the type without `pod:`) and one dispatch field (branch, else plan, else sprint), never text.
 */
export function otherActivity(repo: BoardRepo, now: number): OtherAgent[] {
  const app = appSessionIds(repo)
  const fixIds = new Set(fixRunNames(repo).flatMap((n) => fixAgents(repo, n, now).map((x) => x.a.id)))
  return repo.agents
    .filter((a) => a.lastAt !== undefined && now - a.lastAt < OTHER_WINDOW_MS)
    .filter((a) => app.has(a.session))
    .filter((a) => !fixIds.has(a.id) && !repo.model.plans.some((p) => isPlanAgent(a, p)))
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
