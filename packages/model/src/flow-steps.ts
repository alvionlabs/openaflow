// The translator from pod's files, agents, and PRs to the general steps of a run (steps.ts). `runSteps` gives them for any
// run: a plan, a one-off run (fix-runs.ts), or one with no plan yet, which has only its Start step.
// A plan's flow: Think → You → Sprint → Check → Ship. Every step but the sprint
// waves is one entry in FLOW_STEPS: its id, column, label, and a reader that takes its state and
// detail from the repo model (and the pipeline already built from it). To add a step, add one entry
// and its reader's test; to remove one, delete its entry. A reader that returns nothing leaves its
// step out (Replied go on an autopilot run, Staging → main with no staging branch); a column with no
// steps is left out. The Sprint column stacks every sprint in plan order: a done sprint as one card,
// the current one as its waves, a later one as one waiting card. These come from the sprint docs, as
// `buildPipeline` reads them.
// Rule: a step is `done` only on data that proves it; with nothing to read it is `unknown` ("not recorded").
// Pure. The rules and why are in .openaflow/workflows/claude-pod/state/feature-details/runs-and-pipeline.md.

import type { AgentRun, BoardRepo, HostedSession } from './board.ts'
import { buildFixPipeline } from './fix-runs.ts'
import { endedTurn, planlessState, rowSessions, runSessions, savedRun, sessionView, shownSession } from './hosted.ts'
import {
  buildPipeline,
  CUT_OFF,
  cutOffState,
  finalPr,
  handBackPr,
  isPlanAgent,
  isRunning,
  prByBranch,
  spend,
  stagingOf,
  planState,
  type Pipeline,
  type PlanState,
} from './pipeline.ts'
import type { PlanModel } from './run-model.ts'
import { isRunStopped, runTurn, type StopWhy } from './run-turn.ts'
import type { RunSummary } from './runs.ts'
import { askWords } from './session-turn.ts'
import { settleSteps, type Stage, type Step, type StepState, type WaitingSession } from './steps.ts'

export type FlowColumnKey = 'think' | 'you' | 'check' | 'ship'
/** What a reader finds. `merge` is never set here: the Next step card owns Merge. */
export type FlowReading = Pick<Step, 'detail' | 'waitsOnPr'> & { state: StepState }
export type FlowCtx = { repo: BoardRepo; plan: PlanModel; now: number; state: PlanState; pipeline: Pipeline }
/** `detourOf`: as in `Step`. */
export type FlowStepDef = { id: string; column: FlowColumnKey; label: string; detourOf?: string; read: (ctx: FlowCtx) => FlowReading | undefined }

/** The columns in order; `sprints` stands for the one Sprint column, which holds every sprint. */
const COLUMNS: ({ key: FlowColumnKey; caption: string } | 'sprints')[] = [
  { key: 'think', caption: 'Think' },
  { key: 'you', caption: 'You' },
  'sprints',
  { key: 'check', caption: 'Check' },
  { key: 'ship', caption: 'Ship' },
]

const NOT_RECORDED: FlowReading = { state: 'unknown', detail: 'not recorded' }

const plural = (n: number, word: string) => `${n} ${n === 1 ? word : `${word}s`}`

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

/** The plan's researchers: `pod:researcher` agents dispatched with this plan. */
export const researchersOf = (ctx: FlowCtx): AgentRun[] => ctx.repo.agents.filter((a) => a.type === 'pod:researcher' && a.plan === ctx.plan.slug)

/**
 * Done with a report: `pod-docs/research/<plan>.md`, or one the plan doc links that exists. Detail: the
 * plan's researchers and their active minutes, else "report". No report: running while a researcher
 * runs, `not recorded` for a link to a missing report or a researcher that left none, else skipped.
 */
export function readResearch(ctx: FlowCtx): FlowReading {
  const reports = new Set(ctx.repo.model.research ?? [])
  const links = ctx.plan.researchLinks ?? []
  const stopped = isRunStopped(ctx.repo, ctx.plan.slug, ctx.now)
  const agents = researchersOf(ctx).map((a) => ({ a, live: !stopped && isRunning(a, ctx.now) }))
  const { minutes } = spend(agents, ctx.now)
  const who = (soFar: boolean) => `${plural(agents.length, 'researcher')}${minutes === undefined ? '' : ` · ${minutes} min${soFar ? ' so far' : ''}`}`
  if (reports.has(ctx.plan.slug) || links.some((l) => reports.has(l))) return { state: 'done', detail: agents.length > 0 ? who(false) : 'report' }
  if (agents.some((x) => x.live)) return { state: 'live', detail: who(true) }
  const last = agents.map((x) => x.a).sort((x, y) => (x.startedAt ?? 0) - (y.startedAt ?? 0)).at(-1)
  if (last && !last.ended) {
    const state = cutOffState(ctx.state, last, ctx.repo.agents.filter((a) => isPlanAgent(a, ctx.plan)))
    return { state, detail: CUT_OFF[state] ?? '' }
  }
  if (last || links.length > 0) return NOT_RECORDED
  return { state: 'skipped', detail: 'no research' }
}

/** Always done: pod writes the plan doc only after the interview. */
const readInterview = (): FlowReading => ({ state: 'done', detail: 'plan written' })

/** Done with a `## Look` that says something; skipped with no Look or one that says no UI; an empty Look proves nothing. */
function readLook({ plan }: FlowCtx): FlowReading {
  const look = plan.look
  if (!look || look.kind === 'none') return { state: 'skipped', detail: 'no UI' }
  if (look.kind === 'empty') return NOT_RECORDED
  return { state: 'done', detail: look.direction ?? 'look set' }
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
  if (pr?.state === 'open') return { state: 'you', detail: `PR #${pr.number} · you merge`, waitsOnPr: true }
  const after = pr?.state === 'merged' && pr.mergedAt !== undefined && final?.mergedAt !== undefined && pr.mergedAt > final.mergedAt
  if (pr && after) return { state: 'done', detail: `merged PR #${pr.number}` }
  return { state: 'wait', detail: 'not open yet' }
}

/** The flow's steps, in order within each column. */
export const FLOW_STEPS: FlowStepDef[] = [
  { id: 'research', column: 'think', label: 'Research', read: readResearch },
  { id: 'interview', column: 'think', label: 'Plan interview', read: readInterview },
  { id: 'look', column: 'you', label: 'Look picked', read: readLook },
  // Autopilot records no Go: the pipeline has no Go step, so this reads nothing and drops out.
  { id: 'go', column: 'you', label: 'Replied go', read: fromPipeline('plan', 'go') },
  { id: 'review', column: 'check', label: 'Final review', read: fromPipeline('check', 'review') },
  { id: 'fix', column: 'check', label: 'Fix pass', detourOf: 'check:review', read: fromPipeline('check', 'fix') },
  { id: 'final-pr', column: 'ship', label: 'Final PR', read: fromPipeline('ship', 'final-pr') },
  { id: 'staging', column: 'ship', label: 'Staging → main', read: readStaging },
]

/**
 * Every sprint's steps in one column, in plan order, captioned `Sprint N of M`: N is the current sprint,
 * or M once none is current (all done, or the plan archived). Left out with no sprints.
 */
function sprintColumn(plan: PlanModel, pipeline: Pipeline): Stage[] {
  const steps = pipeline.stages.filter((s) => s.key.startsWith('sprint:')).flatMap((s) => s.steps)
  if (steps.length === 0) return []
  const m = plan.sprints.length
  const at = plan.sprints.findIndex((s) => s.slug === plan.currentSprint)
  return [{ key: 'sprint', caption: `Sprint ${at >= 0 ? at + 1 : m} of ${m}`, steps }]
}

/**
 * The plan's own steps as stages, before they are settled (`runSteps`); undefined for a plan the repo doesn't have. `steps`
 * is the registry (tests pass their own). `state`: the one that the runs list shows, when the caller has it.
 */
export function buildFlow(repo: BoardRepo, planSlug: string, now: number, steps: FlowStepDef[] = FLOW_STEPS, state?: PlanState): Stage[] | undefined {
  const plan = repo.model.plans.find((p) => p.slug === planSlug)
  if (!plan) return undefined
  const shown = state ?? planState(repo, plan, now)
  const pipeline = buildPipeline(repo, planSlug, now, shown)
  if (!pipeline) return undefined
  const ctx: FlowCtx = { repo, plan, now, state: shown, pipeline }
  return COLUMNS.flatMap((col): Stage[] => {
    if (col === 'sprints') return sprintColumn(plan, pipeline)
    const found = steps
      .filter((d) => d.column === col.key)
      .flatMap((d): Step[] => {
        const r = d.read(ctx)
        return r ? [{ key: d.id, label: d.label, ...r, ...(d.detourOf === undefined ? {} : { detourOf: d.detourOf }) }] : []
      })
    return found.length > 0 ? [{ key: col.key, caption: col.caption, steps: found }] : []
  })
}

const start = (state: StepState, detail: string): Step => ({ key: 'start', label: 'Start', state, detail })

/** Why a session that stopped waits for you. */
const STOPPED: Record<StopWhy, string> = {
  done: 'waits for your reply',
  error: 'stopped on an error',
  interrupted: 'was interrupted',
  'session-ended': 'the session ended',
}
const asking = (s: HostedSession): WaitingSession => ({
  marker: s.marker,
  is: 'asking',
  says: askWords(s) ?? (s.hooked ? 'waits for your answer' : 'asks before it starts'),
  ...(s.turn?.state === 'asks' && s.turn.agents ? { agents: s.turn.agents } : {}),
})
const stopped = (s: HostedSession, why: StopWhy): WaitingSession => ({
  marker: s.marker,
  is: 'stopped',
  says: why === 'done' && s.turn?.state === 'ended' && s.turn.atStart ? 'waits for your message' : STOPPED[why],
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

/** The Start step of a run with no plan yet: it follows the state that its session gives it (`planlessState`). `waits`: that session, while it waits for you. */
export function planlessStart(repo: BoardRepo, run: RunSummary, state: PlanState, now: number): { step: Step; waits?: WaitingSession } {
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
          ? start('done', turn?.atStart ? 'ready for your message' : 'Claude answered')
          : isPrompted
            ? start('done', 'the session ended')
            : start('unknown', session ? 'ended with no message' : 'not recorded')
  const waits = session && (sessionView(session, now) === 'waiting' ? asking(session) : turn && stopped(session, turn.why))
  return { step, ...(waits ? { waits } : {}) }
}

function planlessSteps(repo: BoardRepo, run: RunSummary, state: PlanState, now: number): Stage[] {
  const { step, waits } = planlessStart(repo, run, state, now)
  return settleSteps([{ key: 'start', caption: 'Run', steps: [step] }], state, waits)
}

export const isStepsState = (state: RunSummary['state']): state is PlanState => state !== 'unsupported' && state !== 'error'

/**
 * The steps of any run on the runs list, settled with its state (`settleSteps`). The first one is Start, in the first stage.
 * None for a repo's own page, and for a run that the repo doesn't have.
 */
export function runSteps(repo: BoardRepo, run: RunSummary, now: number): Stage[] {
  const { plan, state } = run
  if (!isStepsState(state)) return []
  if (plan === undefined) return run.id === undefined ? [] : planlessSteps(repo, run, state, now)
  const stages = run.fix === undefined ? buildFlow(repo, plan, now, FLOW_STEPS, state) : buildFixPipeline(repo, plan, now, state)?.stages
  const [first, ...rest] = stages ?? []
  if (!first) return []
  return settleSteps([{ ...first, steps: [start('done', 'started'), ...first.steps] }, ...rest], state, waitingSession(repo, plan, now))
}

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
