// The readings of pod's files, agents, and sessions that the cards of a run (run-cards.ts) take beside those of
// pipeline.ts and fix-runs.ts: the research, the staging PR, the session that waits for you, and the Start of a run with
// no plan yet. And the staging branches that gh is asked about.
// Rule: a step is `done` only on data that proves it; with nothing to read it is `unknown` ("not recorded").
// Pure. The rules and why are in .openaflow/workflows/claude-pod/state/feature-details/runs-and-pipeline.md.

import type { AgentRun, BoardRepo, HostedSession } from './board.ts'
import { endedTurn, planlessState, rowSessions, runSessions, savedRun, sessionView, shownSession } from './hosted.ts'
import { finalPr, handBackPr, prByBranch, stagingOf, type Pipeline, type PlanState, type Step } from './pipeline.ts'
import { NOT_READY, runAgents } from './run-agents.ts'
import type { PlanModel } from './run-model.ts'
import { runTurn, type StopWhy } from './run-turn.ts'
import type { RunSummary } from './runs.ts'
import { askWords, hasStartText, promptDueAt } from './session-turn.ts'
import type { FlowCard, WaitingSession } from './steps.ts'

export type FlowReading = Pick<Step, 'state' | 'detail' | 'waitsOnPr'>
export type FlowCtx = { repo: BoardRepo; plan: PlanModel; now: number; state: PlanState; pipeline: Pipeline }

/**
 * A step `buildPipeline` already reads, found by its stage and its key, as a reading; undefined when
 * the pipeline has none. Only in its own stage: a sprint slugged `review` or `fix` has a step with the
 * same key in its sprint stage.
 */
export const fromPipeline =
  (stage: 'plan' | 'check' | 'ship', key: string) =>
  ({ pipeline }: FlowCtx): FlowReading | undefined => {
    const step = pipeline.stages.find((s) => s.key === stage)?.steps.find((s) => s.key === key)
    return step && { state: step.state, detail: step.detail, ...(step.waitsOnPr ? { waitsOnPr: true } : {}) }
  }

/** The plan's researchers: those of its sessions, and those that were dispatched with this plan. */
export const researchersOf = (ctx: FlowCtx): AgentRun[] => runAgents(ctx.repo, ctx.plan.slug).filter((a) => a.type === 'pod:researcher' && (a.runs !== undefined || a.plan === ctx.plan.slug))

/**
 * The research of a plan with no researcher to read. Done with a report: `pod-docs/research/<plan>.md`, or one the plan doc
 * links that exists. A link to a missing report proves nothing. With neither there was none: skipped, with no reason.
 */
export function readResearch({ repo, plan }: Pick<FlowCtx, 'repo' | 'plan'>): FlowReading {
  const reports = new Set(repo.model.research ?? [])
  const links = plan.researchLinks ?? []
  if (reports.has(plan.slug) || links.some((l) => reports.has(l))) return { state: 'done', detail: 'report' }
  return links.length > 0 ? { state: 'unknown', detail: 'not recorded' } : { state: 'skipped', detail: '' }
}

/**
 * Left out with no staging branch. Waits until the final PR merges; then the staging branch's PR to
 * main (found by its head). An open one always counts and needs you: pod can reuse
 * one an earlier plan left open (so its number can be below the final PR's); `stagingPr` reads the same
 * rule for `waitingPrs`, so the Next step card offers its Merge. pod-staging is reused by every plan, so a
 * merged one counts as done only when gh's merge times show it merged after the final PR; a merged PR
 * with no times, or a closed one, can't be shown to be this plan's and reads `not open yet`.
 */
export function readStaging(ctx: FlowCtx): FlowReading | undefined {
  const branch = stagingOf(ctx.repo, ctx.plan)
  if (branch === undefined) return undefined
  const final = finalPr(ctx.repo, ctx.plan)
  const shipped = fromPipeline('ship', 'final-pr')(ctx)?.state === 'done'
  if (!shipped) return { state: 'wait', detail: 'after the final PR' }
  const pr = prByBranch(ctx.repo, branch)
  if (pr?.state === 'open' && pr.isDraft) return { state: ctx.state === 'needs-you' ? 'you' : 'wait', detail: `PR #${pr.number} · ${NOT_READY}` }
  if (pr?.state === 'open') return { state: 'you', detail: `PR #${pr.number} · you merge`, waitsOnPr: true }
  const after = pr?.state === 'merged' && pr.mergedAt !== undefined && final?.mergedAt !== undefined && pr.mergedAt > final.mergedAt
  if (pr && after) return { state: 'done', detail: `merged PR #${pr.number}` }
  return { state: 'wait', detail: 'not open yet' }
}

export type StartReading = Pick<FlowCard, 'state' | 'detail'>
const start = (state: StartReading['state'], detail: string): StartReading => ({ state, detail })

/** Why a session that stopped waits for you. */
const STOPPED: Record<StopWhy, string> = {
  done: 'waits for your reply',
  error: 'stopped on an error',
  interrupted: 'was interrupted',
  'session-ended': 'the session ended',
}
/** `NO_ANSWER` on the card. */
const NO_ANSWER_SAYS = "the terminal didn't answer"
/** `HAS_TEXT_TITLE` on the card. */
const HAS_TEXT_SAYS = 'has your text'
/** `LATE_PROMPT` on the card. */
const LATE_PROMPT_SAYS = "hasn't taken your message yet"
/** A session that reads `waiting`. One that is still `starting` got no answer from the terminal. */
const asking = (s: HostedSession): WaitingSession => ({
  marker: s.marker,
  is: 'asking',
  says: s.state === 'starting' ? NO_ANSWER_SAYS : (askWords(s) ?? (!s.hooked ? 'may ask before it starts' : promptDueAt(s) !== undefined ? LATE_PROMPT_SAYS : 'waits for your answer')),
  ...(s.turn?.state === 'asks' && s.turn.agents ? { agents: s.turn.agents } : {}),
})
const stopped = (s: HostedSession, why: StopWhy): WaitingSession => ({
  marker: s.marker,
  is: 'stopped',
  says: why === 'done' && s.turn?.state === 'ended' && s.turn.atStart ? (hasStartText(s) ? HAS_TEXT_SAYS : 'waits for your message') : STOPPED[why],
})

/** The session of the run that waits for you, as the run's state reads it: one that asks, else one that stopped. */
export function waitingSession(repo: BoardRepo, run: string, now: number): WaitingSession | undefined {
  const turn = runTurn(repo, run, now)
  if (turn?.state === 'working') return undefined
  if (turn?.state === 'asks') return asking(turn.session)
  // At a trust or sign-in prompt a session has no turn yet.
  const shown = shownSession(rowSessions(repo, run, now))
  if (shown && sessionView(shown, now) === 'waiting') return asking(shown)
  return turn && stopped(turn.session, turn.why)
}

/**
 * The Start step of a run with no plan yet: it follows the state that its session gives it (`planlessState`). It is done only
 * once the session ended: while it is open, you can go on. `waits`: that session, while it waits for you.
 */
export function planlessStart(repo: BoardRepo, run: RunSummary, state: PlanState, now: number): { step: StartReading; waits?: WaitingSession } {
  const saved = savedRun(repo, run)
  const session = saved && planlessState(repo, saved, now).session
  const turn = session && endedTurn(repo, session, now)
  const isOpen = session?.state === 'starting' || session?.state === 'live'
  const isPrompted = runSessions(repo, run, now).some((s) => s.prompted)
  const step =
    state === 'running'
      ? start('live', isPrompted ? 'Claude is at work' : 'Claude starts')
      : state !== 'idle'
        ? start('wait', '')
        : isOpen
          ? start('idle', !turn?.atStart ? 'Claude answered' : hasStartText(session) ? HAS_TEXT_SAYS : 'ready for your message')
          : isPrompted
            ? start('done', 'the session ended')
            : start('unknown', !session ? 'not recorded' : session.startText ? 'the session ended' : 'ended with no message')
  const waits = session && (sessionView(session, now) === 'waiting' ? asking(session) : turn && stopped(session, turn.why))
  return { step, ...(waits ? { waits } : {}) }
}

export const isStepsState = (state: RunSummary['state']): state is PlanState => state !== 'unsupported' && state !== 'error'

/**
 * The staging branches gh is asked about, by head: per plan that has reached its final PR (a hand-back,
 * every sprint done, or a final PR found), its staging branch. Each once.
 */
export function stagingBranches(repo: Pick<BoardRepo, 'model' | 'prs' | 'claims'>): string[] {
  const out = new Set<string>()
  for (const plan of repo.model.plans) {
    const atFinal =
      handBackPr(plan) !== undefined ||
      finalPr(repo, plan) !== undefined ||
      (plan.status !== 'archived' && plan.status !== 'done' && plan.sprints.length > 0 && plan.sprints.every((s) => s.status === 'done'))
    const branch = atFinal ? stagingOf(repo, plan) : undefined
    if (branch !== undefined) out.add(branch)
  }
  return [...out]
}
