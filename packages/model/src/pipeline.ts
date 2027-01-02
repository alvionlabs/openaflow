// The pipeline view of one plan: where it is, step by step (Plan → each sprint's
// waves → Check → Ship), and the slice log with each slice's time and tokens.
// Also the join rules the runs list shares: which agents belong to a plan, to
// which slice, wave fix, review round, or fix pass, and the plan's hand-back
// and halt. Pure. The rules and why are in .openaflow/workflows/claude-pod/state/feature-details/runs-and-pipeline.md.

import type { AgentRun, BoardRepo, PrStatus } from './board.ts'
import { autopilotStop, planComplete, type AutopilotStop, type PlanComplete } from './formats.ts'
import { formatTokens, isDone } from './pod-flow/model.ts'
import { roundsOf, turnsOf } from './review-rounds.ts'
import { fixPrBusy, fixWaitingPrs, hasBranchesLeft } from './fix-runs.ts'
import { CHECKS_RUN, ELSEWHERE, NOT_HANDED, NOT_READY, planAgents, runAgents, worksElsewhere } from './run-agents.ts'
import { rowOf, runWith } from './run-parts.ts'
import type { PlanModel, QueueItem, SliceModel, SprintModel, WaveModel } from './run-model.ts'
import { isHolderStopped, isRunStopped, runTurn, worksSince } from './run-turn.ts'
import { PREPARES, WORKS, type StepState } from './steps.ts'
import { agentState, IDLE_GAP_MS } from './transcript.ts'
import { appSessionsOf, canStay } from './found-runs.ts'

/** One reading of the plan or the one-off run. The cards of the run page are made from these (run-cards.ts). */
export type Step = {
  key: string
  label: string
  state: StepState
  /** For `skipped`: only the reason, or '' when it isn't known. */
  detail: string
  /** `you` because a PR waits on the user's merge. */
  waitsOnPr?: true
  /** The PR that waits on the user, on a step that shows its merge. */
  merge?: { number: number }
}
export type Stage = { key: string; caption: string; steps: Step[] }
export type LogRow = { code: string; title: string; model?: string; confidence?: string; minutes?: number; tokens?: number; live: boolean }
export type LogGroup = { sprint: string; wave: number; label: string; status: string; rows: LogRow[] }
export type Pipeline = { stages: Stage[]; log: LogGroup[] }

// ---- Shared join rules (the sprint's shared contract) ----

const FROM_ORCHESTRATOR = /^orchestrator\b/i
const WAVE_FIX = /^(.+)-w(\d+)-fix$/

/** The plan's hand-back: its last pending plan-complete entry (`planComplete`) that names this plan. */
export const handBack = (plan: Pick<PlanModel, 'slug' | 'queue'>): PlanComplete | undefined =>
  plan.queue.map((e) => planComplete(e)).findLast((c) => c?.slug === plan.slug)

/** The plan's hand-back PR. */
export const handBackPr = (plan: Pick<PlanModel, 'slug' | 'queue'>): number | undefined => handBack(plan)?.pr

/** Archived, or every sprint is done. */
export const isFinishedPlan = (plan: Pick<PlanModel, 'status' | 'sprints'>) =>
  plan.status === 'archived' || (plan.sprints.length > 0 && plan.sprints.every((s) => s.status === 'done'))

/** A finished plan's final PR by its resolved plan-complete entry, when none is pending: you, or pod, closed it. */
const closedHandBackPr = (plan: PlanModel): number | undefined =>
  isFinishedPlan(plan) && handBack(plan) === undefined ? plan.queue.map((e) => planComplete({ ...e, isPending: true })).findLast((c) => c?.slug === plan.slug)?.pr : undefined

/** A hand-back still waiting on you: there is one, and `prs` doesn't say its PR merged. */
export function pendingHandBack(repo: Pick<BoardRepo, 'prs'>, plan: Pick<PlanModel, 'slug' | 'queue'>): number | undefined {
  const n = handBackPr(plan)
  return n !== undefined && repo.prs.find((p) => p.number === n)?.state !== 'merged' ? n : undefined
}

/** GitHub says that the PR is a draft, so nobody can merge it yet. With no word from gh, it is no draft. */
export const isDraftPr = (repo: Pick<BoardRepo, 'prs'>, n: number): boolean => repo.prs.find((p) => p.number === n)?.isDraft === true

/**
 * pod marks its PR ready as its last step, waits for the checks in the same turn, and puts the PR back to draft when one
 * fails. So until Claude stops, a PR that became ready in this turn isn't yours yet. A later turn, such as a question of
 * yours, doesn't take it back. The time of the change isn't known, only when the PR was last seen as a draft (`draftAt`): a
 * stop after that is taken as the end of the turn that made it ready. Nor is a PR yours whose checks still run while Claude
 * works: GitHub can refuse its merge, and the server may have started after the PR was a draft.
 */
export const waitsForChecks = (repo: BoardRepo, run: string, pr: PrStatus | undefined, now: number): boolean =>
  pr?.state === 'open' && !pr.isDraft && ((pr.checks === 'pending' && runTurn(repo, run, now)?.state === 'working') || (pr.draftAt !== undefined && worksSince(repo, run, pr.draftAt, now)))

/** What a card says of a PR that Claude didn't hand over yet (`waitsForChecks`). */
export const checksWords = (repo: Pick<BoardRepo, 'prs'>, n: number): string =>
  `PR #${n} · ${repo.prs.find((p) => p.number === n)?.checks === 'pending' ? CHECKS_RUN : NOT_HANDED}`

/** Of a PR handed to you: it waits on you only when it is no draft. `isDraft`: the PR only while it is one. */
const handedPr = (repo: BoardRepo, n: number | undefined, isDraft: boolean): number | undefined => (n !== undefined && isDraftPr(repo, n) === isDraft ? n : undefined)

/** The final review still fails, by pod's own words in the hand-back, while its PR waits on you. */
export const reviewStillFails = (repo: Pick<BoardRepo, 'prs'>, plan: Pick<PlanModel, 'slug' | 'queue'>): boolean =>
  pendingHandBack(repo, plan) !== undefined && handBack(plan)?.stillFailing === true

/**
 * A pending BLOCKED entry from the orchestrator halts the plan, answered or not: pod reads the answer when it resumes.
 * The listing, the replies, and the sends read this. What the run looks like reads `isHaltedNow`.
 */
export const isHalted = (plan: Pick<PlanModel, 'queue'>) =>
  plan.queue.some((e) => e.isPending && e.type === 'BLOCKED' && FROM_ORCHESTRATOR.test(e.route.trim()))

/** A BLOCKED that has your answer. It stays pending, and listed, until pod resolves it, but it makes no run red. */
export const isAnsweredBlocked = (e: Pick<QueueItem, 'type' | 'answer'>) => e.type.trim().toUpperCase() === 'BLOCKED' && e.answer !== undefined

/** The plan is halted, and a halt of it has no answer yet: what the run's state, its steps, and its words read. */
export const isHaltedNow = (plan: Pick<PlanModel, 'queue'>) => isHalted({ queue: plan.queue.filter((e) => !isAnsweredBlocked(e)) })

/** A `/pod:autopilot` run (see `PlanModel.autopilot`): pod merges its wave PRs itself unless it halts. */
export const isAutopilot = (plan: Pick<PlanModel, 'autopilot'>) => plan.autopilot === true

const TO_HUMAN = /(?:→|->)\s*human\s*$/i

/** The entry names a slice of the plan that isn't done, under its sprint or none. */
const namesOpenSlice = (e: Pick<QueueItem, 'slice' | 'sprint'>, plan: Pick<PlanModel, 'slug' | 'sprints'>) =>
  e.slice !== undefined &&
  plan.sprints.some((s) => (e.sprint === undefined || e.sprint === s.slug) && s.waves.some((w) => w.slices.some((x) => x.code === e.slice && !isSliceDone(x))))

/**
 * The one rule for what stops a run: a BLOCKED to you, the plan's own plan-complete entry (`planComplete`), or pod's note
 * that autopilot stopped on the plan (`autopilotStop`). Any
 * other PENDING stays listed and answerable, whatever its words are, and pod goes on with it.
 * An answer doesn't clear a stop for the replies and the sends: pod reads it when it resumes. What the run looks like
 * leaves an answered BLOCKED out (`holdsRun`). With no `plan` (an entry that joins none), only a BLOCKED stops.
 */
export function stopsRun(e: QueueItem, plan?: Pick<PlanModel, 'slug'>): boolean {
  if (!e.isPending || !TO_HUMAN.test(e.route.trim())) return false
  return e.type.trim().toUpperCase() === 'BLOCKED' || (plan !== undefined && (planComplete(e)?.slug === plan.slug || autopilotStop(e) !== undefined))
}

/**
 * Whether the entry holds the run right now. Any stop (`stopsRun`) does, except a plan-complete entry or an autopilot stop while the run's
 * session works (`runTurn`) or an engineer is at work (`engineerAtWork`): pod went on past it. An autopilot stop is over too once the plan is
 * no autopilot run any more, handed back, or merged. A plan-complete entry holds nothing either while another run's agent works on its PR. A plan-complete entry stays listed and answerable. A BLOCKED holds until you answer it. Run state, the flow, the Log, the wave board, and Next step read this.
 */
export const holdsRun = (repo: BoardRepo, plan: PlanModel, e: QueueItem, now: number) =>
  stopsRun(e, plan) && !isAnsweredBlocked(e) && !(isPodSentence(e) && (runTurn(repo, plan.slug, now)?.state === 'working' || engineerAtWork(repo, plan, now))) && !(planComplete(e) !== undefined && isFinalElsewhere(repo, plan, now)) && !(autopilotStop(e) !== undefined && isOldStop(repo, plan))

const isPodSentence = (e: QueueItem) => planComplete(e) !== undefined || autopilotStop(e) !== undefined
/** Only `/pod:autopilot` resolves its note. One stays when the user goes on with `/pod:code`, or when the plan is past its waves. */
const isOldStop = (repo: BoardRepo, plan: PlanModel) => !isAutopilot(plan) || handBackPr(plan) !== undefined || finalMerged(repo, plan)

/** What pod's note says of the autopilot stop that holds the plan now. */
export function heldAutopilotStop(repo: BoardRepo, plan: PlanModel, now: number): AutopilotStop | undefined {
  const e = plan.queue.findLast((x) => autopilotStop(x) !== undefined && holdsRun(repo, plan, x, now))
  return e && autopilotStop(e)
}

/**
 * A stop on the plan as a whole: halted with no answer (`isHaltedNow`), its session asks you, or an entry that holds the run and names no open slice.
 * It reads first on the wave in progress: pod has stopped, so nothing it holds reads running.
 */
export const isPlanHeld = (repo: BoardRepo, plan: PlanModel, now: number) =>
  isHaltedNow(plan) || runTurn(repo, plan.slug, now)?.state === 'asks' || plan.queue.some((e) => holdsRun(repo, plan, e, now) && !namesOpenSlice(e, plan))

/** What a step with a PR waiting on you says: under autopilot, only a stop hands the merge to you. */
export const waitingWords = (plan: Pick<PlanModel, 'autopilot'>) => (isAutopilot(plan) ? 'autopilot stopped' : 'you merge')

/** A blocked or skipped slice, by its status or its PR cell. */
export const isBlockedSlice = (s: SliceModel) =>
  s.status === 'blocked' || s.status === 'skipped' || s.pr.state === 'blocked' || s.pr.state === 'skipped'

/** The ported `isDone`, on a slice of the run model: a blocked or skipped status wins over a merged PR. */
export const isSliceDone = (s: SliceModel) =>
  isDone({ wave: 0, slice: s.code, title: s.title, branch: s.branch, status: s.status, confidence: s.confidence, pr: s.pr.state === 'merged' ? 'merged' : '—' })

/** The agent has this role, with or without its plugin's prefix. */
export const isType = (a: AgentRun, role: string) => new RegExp(`(^|:)${role}$`).test(a.type)

export type AgentRole =
  | { kind: 'review' }
  | { kind: 'fix-pass' }
  | { kind: 'wave-fix'; sprint: string; wave: number }
  | { kind: 'slice'; sprint: string; code: string }
  | { kind: 'other' }

const hasCode = (s: SprintModel, code: string) => s.waves.some((w) => w.slices.some((x) => x.code === code))

/**
 * What an agent does for a plan by the names in its dispatch (`planAgents` also reads its session): a review round, the fix pass, a wave's fix, a slice, or nothing of it.
 * A reviewer dispatched with `kind: task` (or the older `kind: fix`) reviews a one-off PR, never a plan's round.
 */
export function roleOf(a: AgentRun, plan: PlanModel): AgentRole {
  if (isType(a, 'reviewer')) return a.plan === plan.slug && !isOneOffReviewKind(a.kind) ? { kind: 'review' } : { kind: 'other' }
  const branch = a.branch ?? ''
  if (isType(a, 'engineer')) {
    if (branch === `${plan.slug}-fix`) return { kind: 'fix-pass' }
    const fix = WAVE_FIX.exec(branch)
    if (fix?.[1] && plan.sprints.some((s) => s.slug === fix[1])) return { kind: 'wave-fix', sprint: fix[1], wave: Number(fix[2]) }
  }
  if (a.slice) {
    const code = a.slice
    const sprint = a.sprint ? plan.sprints.find((s) => s.slug === a.sprint && hasCode(s, code)) : plan.sprints.find((s) => hasCode(s, code))
    if (sprint) return { kind: 'slice', sprint: sprint.slug, code }
  }
  return { kind: 'other' }
}

/** A reviewer's `kind` field names a one-off run (`task`, or `fix` from pod before 0.10.0), never a plan's review. */
export const isOneOffReviewKind = (kind: string | undefined): boolean => kind === 'task' || kind === 'fix'

/**
 * An agent belongs to a plan by its plan slug, one of its sprints, or a role in it. A one-off reviewer never does:
 * its task text can hold a `Plan: <slug> …` sentence, which reads as its plan field.
 */
export const isPlanAgent = (a: AgentRun, plan: PlanModel) =>
  !(isType(a, 'reviewer') && isOneOffReviewKind(a.kind)) &&
  (a.plan === plan.slug || plan.sprints.some((s) => s.slug === a.sprint) || roleOf(a, plan).kind !== 'other')

export const isRunning = (a: AgentRun, now: number) => agentState(a, now) === 'running'

/** A running sprint planner that names the plan, and the run's session didn't stop. */
export const isDrafting = (repo: BoardRepo, plan: PlanModel, now: number) =>
  !isRunStopped(repo, plan.slug, now) && plannersOf(repo, plan).some((a) => isRunning(a, now))

/**
 * How long an engineer that hasn't ended can stay quiet and still count as at work on its wave. Longer than
 * STALE_MS: a long test, a wait on a signature, or a nested agent can leave its transcript quiet past 30 minutes,
 * and it comes back. Bounded, since a closed laptop or a killed session never writes that it ended, and
 * `continue` waits for this window (`waitsOnWave`), so it stays short.
 */
export const ENGINEER_QUIET_MS = 60 * 60 * 1000

export const isAtWork = (a: AgentRun, now: number) => (a.ended || a.work !== undefined ? isRunning(a, now) : isQuietAtWork(a, now))
const isQuietAtWork = (a: AgentRun, now: number) => a.lastAt !== undefined && now - a.lastAt < ENGINEER_QUIET_MS

/** The slice's own engineer, or its wave's fix engineer, at work on it while it is unfinished. None is once the run's session stopped. */
function sliceAtWork(repo: BoardRepo, plan: PlanModel, s: SprintModel, w: WaveModel, x: SliceModel, now: number): boolean {
  if (isSliceDone(x) || isBlockedSlice(x) || isRunStopped(repo, plan.slug, now)) return false
  return runAgents(repo, plan.slug).some((a) => {
    if (!isAtWork(a, now)) return false
    const role = roleOf(a, plan)
    return (role.kind === 'slice' && role.sprint === s.slug && role.code === x.code) || (role.kind === 'wave-fix' && role.sprint === s.slug && role.wave === w.wave)
  })
}

/** An engineer at work on an unfinished slice of the current sprint. */
export function engineerAtWork(repo: BoardRepo, plan: PlanModel, now: number): boolean {
  const current = plan.sprints.find((s) => s.slug === plan.currentSprint)
  return current?.waves.some((w) => w.slices.some((x) => sliceAtWork(repo, plan, current, w, x, now))) ?? false
}

/**
 * pod holds a pushed slice: one of the plan's agents wrote within ENGINEER_QUIET_MS, ended or not (past that, or
 * with none read, pod has died, and nothing else would ever end the reading). Under autopilot pod merges the PR and
 * records it, so a merged PR is still pod's until then. On a manual run a merged PR is pod's no more: it waits for
 * your `continue`. Once the run's session stopped, pod holds nothing.
 */
function pushedHeld(repo: BoardRepo, plan: PlanModel, x: SliceModel, now: number): boolean {
  if (x.status !== 'pushed' || isRunStopped(repo, plan.slug, now) || isHolderStopped(repo, plan.slug, now)) return false
  if (!runAgents(repo, plan.slug).some((a) => a.lastAt !== undefined && now - a.lastAt < ENGINEER_QUIET_MS)) return false
  return isAutopilot(plan) || !repo.prs.some((p) => p.number === x.pr.number && p.state === 'merged')
}

/**
 * Under autopilot, pod holds a pushed slice of the current sprint: it merges the PR or waits on its checks, so no
 * `continue` goes into that session, whatever the run reads. When pod has died (`pushedHeld` ends), `continue` returns.
 * Unless pod halted (a BLOCKED), so `continue` is how it resumes.
 */
export function autopilotHoldsPushed(repo: BoardRepo, plan: PlanModel, now: number): boolean {
  if (!isAutopilot(plan) || isHalted(plan)) return false
  const current = plan.sprints.find((s) => s.slug === plan.currentSprint)
  return current?.waves.some((w) => w.slices.some((x) => !isSliceDone(x) && !isBlockedSlice(x) && pushedHeld(repo, plan, x, now))) ?? false
}

/**
 * The one rule for a running slice, and so a running wave: unfinished, and held by pod (`pushedHeld`), or its own
 * engineer or its wave's fix engineer at work. The flow, the Log, the wave board, the run state and the replies
 * all read this. A stop or a PR waiting on you reads first.
 */
export const isSliceRunning = (repo: BoardRepo, plan: PlanModel, s: SprintModel, w: WaveModel, x: SliceModel, now: number): boolean =>
  !isSliceDone(x) && !isBlockedSlice(x) && (pushedHeld(repo, plan, x, now) || sliceAtWork(repo, plan, s, w, x, now))

export const isWaveRunning = (repo: BoardRepo, plan: PlanModel, s: SprintModel, w: WaveModel, now: number) =>
  w.slices.some((x) => isSliceRunning(repo, plan, s, w, x, now))

// ---- Which plans are runs (the runs list's rule, shared with waitingPrs) ----

export const planAgentRunning = (repo: BoardRepo, plan: PlanModel, now: number) =>
  runAgents(repo, plan.slug).some((a) => isRunning(a, now))

/** Every session id the app's sessions held, in any state. An agent of any other session came from another terminal. */
export const appSessionIds = (repo: Pick<BoardRepo, 'hosted'>): Set<string> =>
  new Set((repo.hosted ?? []).flatMap((s) => s.sessions).filter((id) => id !== ''))

/** An app session, in any state, named `run` or holds the session of one of its agents (`isOwn`). The whole rule is `isAppRun`. */
export const hasAppSession = (repo: Pick<BoardRepo, 'hosted' | 'agents'>, run: string, isOwn: (a: AgentRun) => boolean): boolean =>
  appSessionsOf(repo, run, isOwn).length > 0

/** The plan is a run of a session started in OpenAFlow. */
export const isAppPlan = (repo: Pick<BoardRepo, 'hosted' | 'agents'>, plan: PlanModel): boolean =>
  hasAppSession(repo, plan.slug, (a) => isPlanAgent(a, plan))

/** A plan that isn't archived and has a sprint to do, a halt, or a final PR that waits. */
const hasWorkLeft = (repo: BoardRepo, plan: PlanModel): boolean =>
  !isFinishedPlan(plan) || (plan.status !== 'archived' && (isHalted(plan) || pendingHandBack(repo, plan) !== undefined))

/**
 * An app run's plan (`isAppPlan`) with work left, or a finished one that pod didn't clean up (`canStay`). One from another
 * terminal is never found. A port claim says nothing about a run: it only gives its port base.
 */
export const isFoundPlan = (repo: BoardRepo, plan: PlanModel, now: number): boolean =>
  repo.error === undefined &&
  repo.model.docs.supported &&
  isAppPlan(repo, plan) &&
  (hasWorkLeft(repo, plan) || canStay(repo, { branch: plan.slug, working: planAgentRunning(repo, plan, now) }))

/** The plan has a row in the list: the server names it (`BoardRepo.refs`). With no such list, it is found (`isFoundPlan`). */
export const hasRow = (repo: BoardRepo, plan: PlanModel, now: number): boolean => (repo.refs ? repo.refs.includes(plan.slug) : isFoundPlan(repo, plan, now))

/** The plan is one of a run in the list, with a row of its own or beside the one that the row goes by (`SavedRun.others`). */
export const isRun = (repo: BoardRepo, plan: PlanModel, now: number): boolean => hasRow(repo, plan, now) || (repo.refs?.includes(rowOf(repo, plan.slug)) ?? false)

/**
 * The final PRs that only a closed hand-back entry names, of the plans in the list. gh is asked about them too: it may not
 * find the PR by its branch.
 */
export const closedFinalPrs = (repo: BoardRepo, now: number): number[] =>
  repo.model.plans.flatMap((plan) => {
    const n = closedHandBackPr(plan)
    return n !== undefined && isRun(repo, plan, now) ? [n] : []
  })

/**
 * The PR of a wave handed back to you. Under autopilot, pod merges it itself, so only while it is halted
 * with no answer (`isHaltedNow`: the merge is then yours to override with) or its session stopped (`runTurn`) or pod noted the stop; else `waveHandedPr`.
 */
export const waveWaitingPr = (repo: BoardRepo, plan: PlanModel, s: SprintModel, w: WaveModel, now: number): number | undefined =>
  isWaveYours(repo, plan, now) ? handedPr(repo, waveHandedPr(repo, plan, s, w, now), false) : undefined

/** The same PR while it is a draft. */
export const waveDraftPr = (repo: BoardRepo, plan: PlanModel, s: SprintModel, w: WaveModel, now: number): number | undefined =>
  isWaveYours(repo, plan, now) ? handedPr(repo, waveHandedPr(repo, plan, s, w, now), true) : undefined

const isWaveYours = (repo: BoardRepo, plan: PlanModel, now: number): boolean =>
  !isAutopilot(plan) || isHaltedNow(plan) || isRunStopped(repo, plan.slug, now) || heldAutopilotStop(repo, plan, now) !== undefined

/** An agent of another run works on a branch of the wave. */
const isWaveElsewhere = (repo: BoardRepo, plan: PlanModel, s: SprintModel, w: WaveModel, now: number): boolean =>
  worksElsewhere(repo, plan.slug, now, (a) => {
    const role = roleOf(a, plan)
    return w.slices.some((x) => a.branch === x.branch || (role.kind === 'slice' && role.sprint === s.slug && role.code === x.code)) || (role.kind === 'wave-fix' && role.sprint === s.slug && role.wave === w.wave)
  })

/** The plan's final PR waits on you, but for an agent of another run on its branch, or on the fix or the review of the plan. */
function isFinalElsewhere(repo: BoardRepo, plan: PlanModel, now: number): boolean {
  if (pendingHandBack(repo, plan) === undefined) return false
  // gh can know the PR by its number alone. The plan's own branch still counts then, and an agent with no branch names none.
  const branches = [plan.slug, finalPr(repo, plan)?.branch]
  return worksElsewhere(repo, plan.slug, now, (a) => (a.branch !== undefined && branches.includes(a.branch)) || ['fix-pass', 'review'].includes(roleOf(a, plan).kind))
}

/** The PR of a wave that would wait on you, but for an agent of another run. */
export const wavePrElsewhere = (repo: BoardRepo, plan: PlanModel, s: SprintModel, w: WaveModel, now: number): number | undefined =>
  isWaveYours(repo, plan, now) && isWaveElsewhere(repo, plan, s, w, now) ? waveReadyPr(repo, plan, s, w, now) : undefined

/** The PR of the plan that would wait on you, but for an agent of another run: a wave's, or the final one. */
export function planPrElsewhere(repo: BoardRepo, plan: PlanModel, now: number): number | undefined {
  const current = plan.sprints.find((s) => s.slug === plan.currentSprint)
  const wave = current?.waves.map((w) => wavePrElsewhere(repo, plan, current, w, now)).find((n) => n !== undefined)
  return wave ?? (isRun(repo, plan, now) && isFinalElsewhere(repo, plan, now) ? pendingHandBack(repo, plan) : undefined)
}

/**
 * The PR of a wave whose engineers are done: the plan is listed, the sprint is current, the wave isn't
 * blocked or done, every unfinished slice is `pushed`, and none of the wave's engineers (slice or
 * `<sprint>-w<N>-fix`) runs, nor another run's agent on its branches. The first unfinished slice's open PR number that gh doesn't report
 * merged or closed (unknown counts as open). Undefined otherwise.
 */
export const waveHandedPr = (repo: BoardRepo, plan: PlanModel, s: SprintModel, w: WaveModel, now: number): number | undefined =>
  isWaveElsewhere(repo, plan, s, w, now) ? undefined : waveReadyPr(repo, plan, s, w, now)

function waveReadyPr(repo: BoardRepo, plan: PlanModel, s: SprintModel, w: WaveModel, now: number): number | undefined {
  if (s.slug !== plan.currentSprint || w.slices.some(isBlockedSlice) || w.slices.every(isSliceDone)) return undefined
  const open = w.slices.filter((x) => !isSliceDone(x))
  if (!open.every((x) => x.status.trim().toLowerCase() === 'pushed')) return undefined
  const codes = new Set(w.slices.map((x) => x.code))
  const agentRunning = !isRunStopped(repo, plan.slug, now) && runAgents(repo, plan.slug).some((a) => {
    if (!isRunning(a, now)) return false
    const role = roleOf(a, plan)
    return (role.kind === 'slice' && role.sprint === s.slug && codes.has(role.code)) || (role.kind === 'wave-fix' && role.sprint === s.slug && role.wave === w.wave)
  })
  if (agentRunning || !isRun(repo, plan, now)) return undefined
  const gone = (n: number) => {
    const state = repo.prs.find((p) => p.number === n)?.state
    return state === 'merged' || state === 'closed'
  }
  return open.find((x) => x.pr.state === 'open' && x.pr.number !== undefined && !gone(x.pr.number))?.pr.number
}

/** The PRs of a wave that merged on GitHub, while pod's docs don't say so yet. */
export function waveMergedPrs(repo: Pick<BoardRepo, 'prs'>, w: WaveModel): PrStatus[] {
  const numbers = w.slices.filter((x) => !isSliceDone(x)).map((x) => x.pr.number)
  return repo.prs.filter((p) => p.state === 'merged' && numbers.includes(p.number))
}

const finalHandedPr = (repo: BoardRepo, plan: PlanModel, now: number): number | undefined =>
  isRun(repo, plan, now) && !isFinalElsewhere(repo, plan, now) ? pendingHandBack(repo, plan) : undefined

const isFinalChecking = (repo: BoardRepo, plan: PlanModel, n: number, now: number) => waitsForChecks(repo, plan.slug, repo.prs.find((p) => p.number === n), now)

/** The plan's pending hand-back PR, while the plan is on the runs list. Not while pod waits for its checks. */
export function finalWaitingPr(repo: BoardRepo, plan: PlanModel, now: number): number | undefined {
  const n = handedPr(repo, finalHandedPr(repo, plan, now), false)
  return n === undefined || isFinalChecking(repo, plan, n, now) ? undefined : n
}

/** The same PR while pod waits for its checks. */
export function finalCheckingPr(repo: BoardRepo, plan: PlanModel, now: number): number | undefined {
  const n = handedPr(repo, finalHandedPr(repo, plan, now), false)
  return n !== undefined && isFinalChecking(repo, plan, n, now) ? n : undefined
}

/** The same PR while it is a draft. */
export const finalDraftPr = (repo: BoardRepo, plan: PlanModel, now: number): number | undefined => handedPr(repo, finalHandedPr(repo, plan, now), true)

const STAGING = /staging/i

/** The plan's final PR: the hand-back's PR when gh knows it, else the PR gh found on the plan's branch, else the one its closed hand-back named. */
export function finalPr(repo: Pick<BoardRepo, 'prs'>, plan: PlanModel): PrStatus | undefined {
  const byNumber = (n: number | undefined) => (n === undefined ? undefined : repo.prs.find((p) => p.number === n))
  return byNumber(handBackPr(plan)) ?? prByBranch(repo, plan.slug) ?? byNumber(closedHandBackPr(plan))
}

/** The plan's staging branch: its final PR's base when that is a staging branch, else the repo's decision. */
export function stagingOf(repo: Pick<BoardRepo, 'model' | 'prs'>, plan: PlanModel): string | undefined {
  const base = finalPr(repo, plan)?.base
  if (base !== undefined && STAGING.test(base)) return base
  return repo.model.staging
}

/**
 * The final PR merged, as the Ship step reads it: the hand-back's PR once gh says merged, else (no
 * pending hand-back) the plan's final PR (`finalPr`) merged.
 */
export function finalMerged(repo: Pick<BoardRepo, 'prs'>, plan: PlanModel): boolean {
  if (handBackPr(plan) !== undefined) return pendingHandBack(repo, plan) === undefined
  return finalPr(repo, plan)?.state === 'merged'
}

/**
 * The staging branch's open PR to main, once the plan's final PR merged; undefined with no staging
 * branch. An open one always counts and needs you: pod can reuse one an earlier plan
 * left open (so its number can be below the final PR's). Only `open` counts: a closed or merged one
 * can't be shown to be this plan's.
 */
export function stagingPr(repo: Pick<BoardRepo, 'model' | 'prs'>, plan: PlanModel): number | undefined {
  const branch = stagingOf(repo, plan)
  if (branch === undefined || !finalMerged(repo, plan)) return undefined
  const pr = prByBranch(repo, branch)
  return pr?.state === 'open' ? pr.number : undefined
}

/** The saved run of this plan or one-off run finished: nothing goes into its session any more, and nothing of it waits on you. */
export const isFinishedRun = (repo: Pick<BoardRepo, 'saved'>, run: string): boolean => runWith(repo, run)?.finishedAt !== undefined

/** The PR of the plan that pod waits for, while it is a draft: one of a wave of the current sprint, or the final one. */
export function planDraftPr(repo: BoardRepo, plan: PlanModel, now: number): number | undefined {
  const current = plan.sprints.find((s) => s.slug === plan.currentSprint)
  const wave = current?.waves.map((w) => waveDraftPr(repo, plan, current, w, now)).find((n) => n !== undefined)
  return wave ?? finalDraftPr(repo, plan, now)
}

const stagingHandedPr = (repo: BoardRepo, plan: PlanModel, now: number): number | undefined =>
  isRun(repo, plan, now) && !isFinishedRun(repo, plan.slug) ? stagingPr(repo, plan) : undefined

/** The staging PR waiting on you, while the plan is on the runs list and didn't finish. */
export const stagingWaitingPr = (repo: BoardRepo, plan: PlanModel, now: number): number | undefined => handedPr(repo, stagingHandedPr(repo, plan, now), false)

/** The same PR while it is a draft. */
export const stagingDraftPr = (repo: BoardRepo, plan: PlanModel, now: number): number | undefined => handedPr(repo, stagingHandedPr(repo, plan, now), true)

/** A plan run's state, as the runs list shows it. */
export type PlanState = 'blocked' | 'needs-you' | 'running' | 'idle'

/**
 * First match wins: blocked (`isHaltedNow`, or a slice that the docs call blocked) → needs-you (`holdsRun`, a wave PR, the staging PR, or the PR of another branch of the run waiting on you) → what the run's session
 * does (`runTurn`): asks needs you, works is running, and stopped needs you (always with a staging PR that is a draft), or is idle once the final PR merged or while another run's agent works on its PR → with no
 * turn data, running or idle by its agents.
 */
export function planState(repo: BoardRepo, plan: PlanModel, now: number): PlanState {
  const current = plan.sprints.find((s) => s.slug === plan.currentSprint)
  const slices = current?.waves.flatMap((w) => w.slices) ?? []
  if (isHaltedNow(plan) || slices.some(isBlockedSlice)) return 'blocked'
  const staging = stagingPr(repo, plan)
  if (
    plan.queue.some((e) => holdsRun(repo, plan, e, now)) ||
    current?.waves.some((w) => waveWaitingPr(repo, plan, current, w, now) !== undefined) ||
    (staging !== undefined && !isDraftPr(repo, staging)) ||
    (repo.saved && fixWaitingPrs(repo, plan.slug, now).length > 0)
  )
    return 'needs-you'
  const turn = runTurn(repo, plan.slug, now)
  if (turn?.state === 'asks') return 'needs-you'
  if (turn?.state === 'working') return 'running'
  // A session that works can still mark it ready. Once the run stands still, somebody has to.
  const isDraftLeft = staging !== undefined && isDraftPr(repo, staging)
  if (turn?.state === 'stopped' && isDraftLeft) return 'needs-you'
  if (turn?.state === 'stopped') return (finalMerged(repo, plan) && !hasBranchesLeft(repo, plan.slug)) || planPrElsewhere(repo, plan, now) !== undefined || fixPrBusy(repo, plan.slug, now) !== undefined ? 'idle' : 'needs-you'
  if (planAgentRunning(repo, plan, now) || current?.waves.some((w) => isWaveRunning(repo, plan, current, w, now))) return 'running'
  return isDraftLeft ? 'needs-you' : 'idle'
}

/**
 * The run reads running on a wave, so pod isn't waiting for a reply: `planReplies` reads this, so the card and
 * `runStep` agree with the running views. A stop or a PR waiting on you doesn't read running, so it doesn't wait. Nor does
 * a BLOCKED that you answered, though the run can read running then: pod needs the reply to go on.
 */
export function waitsOnWave(repo: BoardRepo, plan: PlanModel, now: number): boolean {
  const current = plan.sprints.find((s) => s.slug === plan.currentSprint)
  if (!current || isHalted(plan) || plan.queue.some((e) => stopsRun(e)) || planState(repo, plan, now) !== 'running') return false
  return current.waves.some((w) => isWaveRunning(repo, plan, current, w, now))
}

// ---- The pipeline ----

/** `stopped`: the run's session stands still, so none of its agents is live. */
type Ctx = { repo: BoardRepo; plan: PlanModel; now: number; stopped: boolean; agents: { a: AgentRun; role: AgentRole; live: boolean }[]; state: PlanState }

/**
 * The plan's pipeline stages and slice log; undefined for a plan the repo doesn't have. Never throws. `state`: the one that
 * the runs list shows, when the caller has it. The list can raise `planState` (a session that waits at a trust prompt).
 */
export function buildPipeline(repo: BoardRepo, planSlug: string, now: number, state?: PlanState): Pipeline | undefined {
  const plan = repo.model.plans.find((p) => p.slug === planSlug)
  if (!plan) return undefined
  const stopped = isRunStopped(repo, planSlug, now)
  const agents = planAgents(repo, plan).map((x) => ({ ...x, live: !stopped && isRunning(x.a, now) }))
  const ctx: Ctx = { repo, plan, now, stopped, agents, state: state ?? planState(repo, plan, now) }
  const n = plan.sprints.length
  const stages: Stage[] = [
    {
      key: 'plan',
      caption: 'Plan',
      // Autopilot records no Go: the run starts on its own command.
      steps: [
        { key: 'plan', label: 'Plan', state: 'done', detail: count(n, 'sprint') },
        ...(isAutopilot(plan) ? [] : [goStep(ctx)]),
      ],
    },
    ...plan.sprints.map((s, i) => ({ key: `sprint:${s.slug}`, caption: `Sprint ${i + 1} of ${n}`, steps: sprintSteps(ctx, s) })),
    { key: 'check', caption: 'Check', steps: checkSteps(ctx) },
    { key: 'ship', caption: 'Ship', steps: [shipStep(ctx)] },
  ]
  const log = plan.sprints.flatMap((s, i) => (s.hasDoc ? s.waves.map((w) => logGroup(ctx, s, i, w)) : []))
  return { stages, log }
}

const plural = (n: number, word: string) => (n === 1 ? word : word.endsWith('s') ? `${word}es` : `${word}s`)
const count = (n: number, word: string) => `${n} ${plural(n, word)}`

/** pod writes no go, but it drafts a sprint only after yours, so the first draft proves it. */
function goStep({ repo, plan }: Ctx): Step {
  const isProved = plan.sprints.some((s) => s.status === 'done' || s.hasDoc) || plannersOf(repo, plan).length > 0
  return { key: 'go', label: 'Go', state: isProved ? 'done' : 'wait', detail: isProved ? 'work started' : 'starts the first sprint' }
}

export const plannersOf = (repo: BoardRepo, plan: PlanModel) => runAgents(repo, plan.slug).filter((a) => isType(a, 'sprint-planner') && (a.runs !== undefined || a.plan === plan.slug))

const startOf = (a: Pick<AgentRun, 'startedAt'>) => a.startedAt ?? 0

/** What a step says whose agent never handed back. */
export const CUT_OFF: Partial<Record<StepState, string>> = { live: WORKS, you: 'stopped before it ended', unknown: 'stopped before it ended' }

/**
 * A step whose newest agent, `last`, never handed back. While the run works and nothing began after it, the agent is only
 * quiet, unless its session says that it is over. When the run needs you, the step does, unless a later agent handed back: pod went on past it. `agents`: all of the run's.
 */
export function cutOffState(state: PlanState, last: Pick<AgentRun, 'startedAt' | 'work'>, agents: readonly Pick<AgentRun, 'startedAt' | 'ended'>[]): StepState {
  const later = agents.filter((a) => startOf(a) > startOf(last))
  if (state === 'running' && later.length === 0 && last.work !== 'over') return 'live'
  return state === 'needs-you' && !later.some((a) => a.ended) ? 'you' : 'unknown'
}

/** The planner of the next sprint stopped before it wrote the sprint: nothing of the plan began after it. */
export function cutOffPlanner({ repo, plan, state }: Pick<Ctx, 'repo' | 'plan' | 'state'>): StepState | undefined {
  const last = plannersOf(repo, plan).sort((x, y) => startOf(x) - startOf(y)).at(-1)
  const agents = runAgents(repo, plan.slug)
  if (!last || last.ended || agents.some((a) => startOf(a) > startOf(last))) return undefined
  return cutOffState(state, last, agents)
}

function sprintSteps(ctx: Ctx, s: SprintModel): Step[] {
  const one = (state: StepState, detail: string): Step[] => [{ key: s.slug, label: s.slug, state, detail }]
  if (s.status === 'done') return one('done', s.hasDoc ? count(s.waves.length, 'wave') : 'done')
  if (s.slug === ctx.plan.currentSprint && s.waves.length > 0) {
    return s.waves.map((w) => {
      const state = waveState(ctx, s, w)
      const step: Step = { key: `${s.slug}/wave-${w.wave}`, label: `Wave ${w.wave}`, state, detail: waveDetail(ctx, s, w, state) }
      const n = state === 'you' ? waveWaitingPr(ctx.repo, ctx.plan, s, w, ctx.now) : undefined
      if (n !== undefined) return Object.assign(step, { detail: `PR #${n} · ${waitingWords(ctx.plan)}`, merge: { number: n }, ...(waveAsks(ctx, s, w) ? {} : { waitsOnPr: true as const }) })
      // Autopilot, not stopped at this wave: the PR is pod's to merge. No merge here; the card's state is
      // the wave's own (running while its engineer works, else the run's), and its detail says pod merges.
      const auto = state !== 'done' && isAutopilot(ctx.plan) && isWaveLive(ctx, s, w) ? waveHandedPr(ctx.repo, ctx.plan, s, w, ctx.now) : undefined
      if (auto !== undefined) step.detail = `PR #${auto} · autopilot merges`
      const handed = state === 'done' ? undefined : waveHandedPr(ctx.repo, ctx.plan, s, w, ctx.now)
      if (handed !== undefined && isDraftPr(ctx.repo, handed)) step.detail = `PR #${handed} · ${NOT_READY}`
      return step
    })
  }
  if (s.slug === ctx.plan.currentSprint && isDrafting(ctx.repo, ctx.plan, ctx.now)) return one('live', 'drafting')
  const cutOff = s.slug === ctx.plan.currentSprint ? cutOffPlanner(ctx) : undefined
  if (cutOff) return one(cutOff, CUT_OFF[cutOff] ?? '')
  const slices = s.waves.reduce((k, w) => k + w.slices.length, 0)
  return one('wait', slices > 0 ? `${count(slices, 'slice')} planned` : 'not drafted')
}

function waveAgents(ctx: Ctx, s: SprintModel, w: WaveModel) {
  const codes = new Set(w.slices.map((x) => x.code))
  return ctx.agents.filter(
    ({ role }) =>
      (role.kind === 'slice' && role.sprint === s.slug && codes.has(role.code)) ||
      (role.kind === 'wave-fix' && role.sprint === s.slug && role.wave === w.wave),
  )
}

function sliceAgents(ctx: Ctx, s: SprintModel, code: string) {
  return ctx.agents.filter(({ role }) => role.kind === 'slice' && role.sprint === s.slug && role.code === code)
}

/**
 * Wave step state, first match wins: blocked → done → you → live → unknown (it began, and nothing works on it) → wait.
 * A done wave reads done even with a pending ask for the human. Only a stop naming one
 * of its unfinished slices, or a PR waiting on you, makes a wave `you`, so it agrees with its cards.
 */
function waveState(ctx: Ctx, s: SprintModel, w: WaveModel): StepState {
  if (w.slices.some(isBlockedSlice)) return 'blocked'
  if (w.slices.every(isSliceDone)) return 'done'
  if (waveAsks(ctx, s, w) || waveWaitingPr(ctx.repo, ctx.plan, s, w, ctx.now) !== undefined) return 'you'
  const still = hasBegun(ctx, s, w) ? 'unknown' : 'wait'
  if (!isWaveLive(ctx, s, w)) return still
  // A stop on the whole plan reads first. Then a running wave is a fact about it; else the wave in progress
  // reads the run's state (running, as when another of the plan's agents works). In an idle run it stands still.
  if (!isPlanHeld(ctx.repo, ctx.plan, ctx.now) && isWaveRunning(ctx.repo, ctx.plan, s, w, ctx.now)) return 'live'
  return ctx.state === 'idle' ? still : IN_PROGRESS_STEP[ctx.state]
}

/** An agent worked on the wave, or one of its slices is pushed or done. */
const hasBegun = (ctx: Ctx, s: SprintModel, w: WaveModel): boolean =>
  waveAgents(ctx, s, w).length > 0 || w.slices.some((x) => isSliceDone(x) || x.status.trim().toLowerCase() === 'pushed')

/** A stop that names an unfinished slice of this wave. */
function waveAsks(ctx: Ctx, s: SprintModel, w: WaveModel): boolean {
  return w.slices.some((x) => !isSliceDone(x) && sliceAsks(ctx, s, x.code))
}

/** A stop that names this slice of the sprint. */
export const sliceAsks = ({ repo, plan, now }: Pick<Ctx, 'repo' | 'plan' | 'now'>, s: SprintModel, code: string): boolean =>
  plan.queue.some((e) => holdsRun(repo, plan, e, now) && namesSlice(e, s, code))

/** The entry names this slice, under this sprint or none. */
export const namesSlice = (e: Pick<QueueItem, 'slice' | 'sprint'>, s: Pick<SprintModel, 'slug'>, code: string): boolean =>
  e.slice === code && (e.sprint === undefined || e.sprint === s.slug)

/** The flow's wave in progress with no engineer of its own at work, by the run's state. */
const IN_PROGRESS_STEP: Record<Exclude<PlanState, 'idle'>, StepState> = { blocked: 'blocked', 'needs-you': 'you', running: 'live' }

/** The current wave of the current sprint, or a wave that runs (`isWaveRunning`). */
function isWaveLive(ctx: Ctx, s: SprintModel, w: WaveModel): boolean {
  const current = s.slug === ctx.plan.currentSprint && s.currentWave === w.wave
  return current || isWaveRunning(ctx.repo, ctx.plan, s, w, ctx.now)
}

/**
 * Active minutes and tokens of a group of agents. Minutes: the agents' active spans joined, so
 * parallel engineers count once and an idle gap (over IDLE_GAP_MS between records) not at all. A live
 * agent's last span runs on to now while its last record is within IDLE_GAP_MS. Nothing with no agents.
 */
export function spend(agents: { a: AgentRun; live: boolean }[], now: number): { minutes?: number; tokens?: number } {
  if (agents.length === 0) return {}
  const out: { minutes?: number; tokens?: number } = {}
  const spans = agents.flatMap(({ a, live }) => activeSpans(a, live, now))
  if (spans.length > 0) out.minutes = Math.round(joinedLength(spans) / 60_000)
  const tokens = agents.reduce((sum, { a }) => sum + (Number.isFinite(a.tokens) ? a.tokens : 0), 0)
  if (tokens > 0) out.tokens = tokens
  return out
}

const finite = (v: number | undefined): v is number => v !== undefined && Number.isFinite(v)

/** An agent's active spans; one with none (a Board from before spans) is one span from its start to its last record. */
function activeSpans(a: AgentRun, live: boolean, now: number): [number, number][] {
  const spans: [number, number][] = (a.active ?? (finite(a.startedAt) && finite(a.lastAt) ? [[a.startedAt, a.lastAt]] : []))
    .filter(([from, to]) => finite(from) && finite(to) && to >= from)
    .map(([from, to]) => [from, to])
  const last = spans.at(-1)
  if (live && last && now >= last[1] && now - last[1] <= IDLE_GAP_MS) last[1] = now
  return spans
}

/**
 * The spans' length once joined as one stream of records: overlaps count once, and a gap between
 * one agent's last record and the next one's first counts only when it is within IDLE_GAP_MS, the
 * same rule as inside one transcript (an orchestrator's minute between two engineers is work).
 */
function joinedLength(spans: [number, number][]): number {
  let total = 0
  let end = Number.NEGATIVE_INFINITY
  for (const [from, to] of [...spans].sort((x, y) => x[0] - y[0])) {
    if (to <= end) continue
    total += to - (from - end <= IDLE_GAP_MS ? end : from)
    end = to
  }
  return total
}

function waveDetail(ctx: Ctx, s: SprintModel, w: WaveModel, state: StepState): string {
  // A wave not reached yet; the wave in progress keeps its plain count while it waits.
  if (state === 'wait' && !isWaveLive(ctx, s, w)) return `${count(w.slices.length, 'slice')} planned`
  const agents = waveAgents(ctx, s, w)
  const live = state === 'live'
  if (agents.length === 0) return live && ctx.state === 'running' ? (hasBegun(ctx, s, w) ? WORKS : PREPARES) : count(w.slices.length, 'slice')
  const { minutes, tokens } = spend(agents, ctx.now)
  const parts = [count(agents.length, 'engineer')]
  if (minutes !== undefined) parts.push(live ? `${minutes} min so far` : `${minutes} min`)
  if (!live && tokens !== undefined) parts.push(`${formatTokens(tokens)} tok`)
  return parts.join(' · ')
}

/** Why a review, or what follows a failed one, will not run. */
export const NO_REVIEW = 'no review asked'
export const REVIEW_PASSED = 'the review passed'

/** How far pod is with the final PR. `note`: its last plan-complete entry, also a resolved one. `isPassed`: that note says so. */
export function handOver(repo: Pick<BoardRepo, 'prs'>, plan: PlanModel) {
  const isMerged = finalMerged(repo, plan)
  const isHandedOver = handBackPr(plan) !== undefined || isMerged
  const note = plan.queue.map((e) => planComplete({ ...e, isPending: true })).findLast((c) => c?.slug === plan.slug)
  return { isMerged, isHandedOver, note, isPassed: isHandedOver && note?.stillFailing === false }
}

function checkSteps(ctx: Ctx): Step[] {
  const of = (kind: AgentRole['kind']) =>
    ctx.agents.filter((x) => x.role.kind === kind).sort((x, y) => (x.a.startedAt ?? 0) - (y.a.startedAt ?? 0))
  const reviews = of('review')
  const passes = of('fix-pass')
  const isLive = (xs: Ctx['agents']) => xs.some((x) => x.live)
  const turnsIn = (xs: Ctx['agents']) => xs.flatMap((x) => turnsOf(x.a, ctx.now)).sort((x, y) => startOf(x.a) - startOf(y.a))
  const passTurns = turnsIn(passes)
  const round = roundsOf(turnsIn(reviews), passTurns).at(-1) ?? 1
  const own = runAgents(ctx.repo, ctx.plan.slug)
  // The newest agent never handed back: the step isn't done.
  const cutOff = (xs: Ctx['agents']): Pick<Step, 'state' | 'detail'> | undefined => {
    const last = xs.at(-1)?.a
    if (!last || last.ended) return undefined
    const state = cutOffState(ctx.state, last, own)
    return { state, detail: CUT_OFF[state] ?? '' }
  }
  // pod handed the final PR over, or it merged: what didn't run by then will not run. Its note says how the review ended.
  const { isMerged, isHandedOver, note, isPassed } = handOver(ctx.repo, ctx.plan)
  const isUnreviewed = isHandedOver && reviews.length === 0 && finalPr(ctx.repo, ctx.plan)?.reviewSkipped === true

  const review: Step = isLive(reviews)
    ? { key: 'review', label: 'Final review', state: 'live', detail: `round ${round}` }
    : reviewStillFails(ctx.repo, ctx.plan)
      ? { key: 'review', label: 'Final review', state: 'blocked', detail: 'still failing' }
      : {
          key: 'review',
          label: 'Final review',
          ...((isPassed ? undefined : cutOff(reviews)) ??
            (reviews.length > 0
              ? { state: 'done', detail: count(round, 'round') }
              : isUnreviewed
                ? { state: 'skipped', detail: NO_REVIEW }
                : isPassed
                  ? { state: 'done', detail: 'passed' }
                  : isHandedOver
                    ? { state: 'unknown', detail: 'not recorded' }
                    : { state: 'wait', detail: 'not started' })),
        }
  // No reason but one that the data gives.
  const isReviewed = isPassed || (note === undefined && reviews.at(-1)?.a.ended === true)
  const whySkipped = isUnreviewed ? 'no review' : isReviewed ? REVIEW_PASSED : ''
  const fix: Step =
    isLive(passes)
      ? { key: 'fix', label: 'Fix pass', state: 'live', detail: `pass ${passTurns.length}` }
      : {
          key: 'fix',
          label: 'Fix pass',
          ...(cutOff(passes) ??
            (passes.length > 0
              ? { state: 'done', detail: count(passTurns.length, 'pass') }
              : isMerged || (isHandedOver && note?.stillFailing !== true)
                ? { state: 'skipped', detail: whySkipped }
                : { state: 'wait', detail: 'only if review fails' })),
        }
  return [review, fix]
}

/** What a PR's step says before there is a PR. */
export const NOT_OPEN = 'not open yet'

/** A PR gh found by its head branch: a one-off run's `task-<slug>` or `fix-<slug>`, or a plan's final PR on `<plan-slug>`. */
export const prByBranch = (repo: Pick<BoardRepo, 'prs'>, branch: string): PrStatus | undefined => repo.prs.find((p) => p.branch === branch)

/**
 * The hand-back's PR wins once it exists. Before it, the PR gh found on the plan's branch: open
 * reads `after review` (pod hands it back only after the final review), merged done, closed blocked.
 */
function shipStep(ctx: Ctx): Step {
  const n = handBackPr(ctx.plan)
  if (n === undefined) {
    const pr = prByBranch(ctx.repo, ctx.plan.slug)
    if (!pr) return { key: 'final-pr', label: 'Final PR', state: 'wait', detail: NOT_OPEN }
    if (pr.state === 'merged') return { key: 'final-pr', label: 'Final PR', state: 'done', detail: `merged PR #${pr.number}` }
    if (pr.state === 'closed') return { key: 'final-pr', label: 'Final PR', state: 'blocked', detail: `PR #${pr.number} · closed` }
    return { key: 'final-pr', label: 'Final PR', state: 'wait', detail: `PR #${pr.number} · after review` }
  }
  if (pendingHandBack(ctx.repo, ctx.plan) === undefined) return { key: 'final-pr', label: 'Final PR', state: 'done', detail: `merged PR #${n}` }
  if (isFinalElsewhere(ctx.repo, ctx.plan, ctx.now)) return { key: 'final-pr', label: 'Final PR', state: 'wait', detail: `PR #${n} · ${ELSEWHERE}` }
  // No `waitsOnPr`: there is nothing to merge yet. It is still yours once the run stands still.
  if (isDraftPr(ctx.repo, n)) return { key: 'final-pr', label: 'Final PR', state: ctx.state === 'needs-you' ? 'you' : 'wait', detail: `PR #${n} · ${NOT_READY}` }
  if (isFinalChecking(ctx.repo, ctx.plan, n, ctx.now)) return { key: 'final-pr', label: 'Final PR', state: 'live', detail: checksWords(ctx.repo, n) }
  // The run works past its hand-back, so nothing waits on you now.
  if (ctx.state === 'running') return { key: 'final-pr', label: 'Final PR', state: 'wait', detail: `PR #${n} · open` }
  const step: Step = { key: 'final-pr', label: 'Final PR', state: 'you', detail: `PR #${n} · you merge`, waitsOnPr: true }
  if (finalWaitingPr(ctx.repo, ctx.plan, ctx.now) !== undefined) step.merge = { number: n }
  return step
}

/** Status, first match wins: blocked → merged (PR #N) → PR #N open (while it waits on you) → needs you (a stop naming it) → planned → the plan's stop → running → the run's. */
function logStatus(ctx: Ctx, s: SprintModel, w: WaveModel): string {
  if (w.slices.some(isBlockedSlice)) return 'blocked'
  const numbered = w.slices.find((x) => x.pr.number !== undefined)?.pr.number
  if (w.slices.every(isSliceDone)) return numbered === undefined ? 'merged' : `merged PR #${numbered}`
  // An amber `PR #N open` only while the PR waits on you: one pod is merging reads as the wave does.
  const waiting = waveWaitingPr(ctx.repo, ctx.plan, s, w, ctx.now)
  if (waiting !== undefined) return `PR #${waiting} open`
  if (waveAsks(ctx, s, w)) return 'needs you'
  if (!isWaveLive(ctx, s, w)) return 'planned'
  // As the flow's wave card: a stop on the whole plan first, then a running wave, else what the run does.
  if (!isPlanHeld(ctx.repo, ctx.plan, ctx.now) && isWaveRunning(ctx.repo, ctx.plan, s, w, ctx.now)) return 'running'
  return IN_PROGRESS[ctx.state]
}

const IN_PROGRESS: Record<PlanState, string> = { blocked: 'blocked', 'needs-you': 'needs you', running: 'running', idle: 'waiting' }

const NO_CONFIDENCE = new Set(['', '—', '-'])

function logGroup(ctx: Ctx, s: SprintModel, i: number, w: WaveModel): LogGroup {
  const rows = w.slices.map((x): LogRow => {
    const agents = sliceAgents(ctx, s, x.code)
    const live = !ctx.stopped && agents.some((y) => isAtWork(y.a, ctx.now))
    const row: LogRow = { code: x.code, title: x.title, live }
    if (x.model) row.model = x.model
    if (!NO_CONFIDENCE.has(x.confidence.trim())) row.confidence = x.confidence.trim()
    Object.assign(row, spend(agents, ctx.now))
    return row
  })
  return { sprint: s.slug, wave: w.wave, label: `Sprint ${i + 1} · wave ${w.wave}`, status: logStatus(ctx, s, w), rows }
}
