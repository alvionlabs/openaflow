// The translator from pod's files, agents, and PRs to the general agent cards of a run (steps.ts). `runCards` gives them for
// any run: a plan, a one-off run, or one with no plan yet. Only this file turns pod's words into cards.
// A slot is one place on the path: Researcher, Plan, Engineer, the review, Merge, and Merge to main with a staging branch.
// What a review, a PR, the go, and the research say comes from the readings in pipeline.ts, fix-runs.ts, and flow-steps.ts.
// Rule: a card is `done` only on data that proves it. Pure. The design is `Agent cards` in the plan real-runs.

import type { AgentRun, AgentState, BoardRepo } from './board.ts'
import { agentStep, fixPartsOf, fixTurns, isOneOffReviewer, partStages, type FixAgent, type FixPart } from './fix-runs.ts'
import { fromPipeline, isStepsState, planlessStart, readResearch, readStaging, researchersOf, waitingSession, type FlowCtx, type StartReading } from './flow-steps.ts'
import { runSessions, savedRun, shownSession, stillRunning } from './hosted.ts'
import {
  buildPipeline,
  CUT_OFF,
  cutOffPlanner,
  cutOffState,
  finalPr,
  handBackPr,
  handOver,
  isAtWork,
  isAutopilot,
  isBlockedSlice,
  isDraftPr,
  isDrafting,
  isFinishedPlan,
  isPlanAgent,
  isRunning,
  isSliceDone,
  isType,
  namesSlice,
  NOT_OPEN,
  plannersOf,
  reviewStillFails,
  sliceAsks,
  spend,
  waveDraftPr,
  waveHandedPr,
  waveMergedPrs,
  wavePrElsewhere,
  waveWaitingPr,
  type AgentRole,
  type PlanState,
  type Step,
} from './pipeline.ts'
import { foundBy, MAX_ROUNDS, roundsOf, turnsOf } from './review-rounds.ts'
import { ELSEWHERE, NOT_READY, planAgents } from './run-agents.ts'
import type { SliceModel, SprintModel } from './run-model.ts'
import { namesOf } from './run-parts.ts'
import { isRunStopped, runTurn } from './run-turn.ts'
import type { RunSummary } from './runs.ts'
import { sentBack, settleCards, withStill, type CardFlow, type CardLog, type CardState, type FlowBack, type FlowCard, type FlowSlot, type SentBack, type StepsState, type WaitingSession, type Who } from './steps.ts'
import { planDraftPrs, planWaitingPrs } from './waiting-prs.ts'

const CLAUDE: Who = { icon: 'claude', name: 'Claude' }
const WITH_YOU: Who = { icon: 'claude', name: 'Claude, with you' }
const YOU: Who = { icon: 'person', name: 'you' }

const NOT_STARTED = 'not started'
const WAITS_FOR_FIXES = 'waits for the fixes'
const CHECKS_FIXES = 'checks the fixes'
const NOT_CHECKED = 'fixes not checked'
const BUILDS = 'builds the change'

/** One turn of an agent. A continued agent has several. */
type Work = Pick<FixAgent, 'a' | 'state' | 'turn'>
/** `all`: every turn of the run's agents, which say whether pod went on past one that never handed back. */
type Ctx = { repo: BoardRepo; now: number; state: PlanState; all: readonly Work[] }

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`
/** `1 problem`, or `problems` when the app has no number. */
const problems = (n: number) => (n === 0 ? 'problems' : plural(n, 'problem', 'problems'))
const startOf = (x: Work) => x.a.startedAt ?? 0
const waits = (key: string, label: string, who: Who, detail = NOT_STARTED): FlowCard => ({ key, label, who, state: 'wait', detail })

/** The turns of these agents, oldest first. `isLive`: whether an agent that didn't hand back is at work. */
const worksOf = (agents: readonly AgentRun[], now: number, isLive: (a: AgentRun) => boolean): Work[] =>
  agents
    .flatMap((a) => {
      const last: AgentState = a.ended ? 'ended' : isLive(a) ? 'running' : 'stale'
      return turnsOf(a, now).map((t, i, turns): Work => (i === turns.length - 1 ? { ...t, state: last } : t))
    })
    .sort((x, y) => startOf(x) - startOf(y))

/** What a turn proves: at work, handed back, or cut off. */
function stateOf(ctx: Ctx, x: Work): CardState {
  if (x.state === 'running') return 'live'
  if (x.state === 'ended') return 'done'
  return cutOffState(ctx.state, x.a, ctx.all.map((y) => ({ startedAt: y.a.startedAt, ended: y.state === 'ended' })))
}

/** The active time of some turns: `6 min`, or `1 min so far` while the last one works. */
function timeOf(works: readonly Work[], now: number): string | undefined {
  const { minutes } = spend(works.map((x) => ({ a: x.a, live: x.state === 'running' })), now)
  return minutes === undefined ? undefined : `${minutes} min${works.at(-1)?.state === 'running' ? ' so far' : ''}`
}

/** The log of a card's newest agent. The terminal is of the session that holds the agent's own, also after a resume. */
function logOf(ctx: Pick<Ctx, 'repo' | 'now'>, works: readonly Work[]): CardLog | undefined {
  const a = works.at(-1)?.a
  if (!a) return undefined
  const time = timeOf(works.filter((x) => x.a.id === a.id), ctx.now)
  const terminal = a.session === '' ? undefined : shownSession((ctx.repo.hosted ?? []).filter((s) => s.sessions.includes(a.session)))?.marker
  return { agent: a.id, ...(time === undefined ? {} : { time }), ...(terminal === undefined ? {} : { terminal }) }
}

/** A card of Claude's agents. `works`: their turns, oldest first, or none when no transcript is left. */
function agentCard(ctx: Ctx, key: string, label: string, state: CardState, detail: string, works: readonly Work[]): FlowCard {
  const log = logOf(ctx, works)
  const endedAt = state === 'done' ? works.at(-1)?.a.lastAt : undefined
  return { key, label, who: CLAUDE, state, detail, ...(log ? { log } : {}), ...(endedAt === undefined ? {} : { endedAt }) }
}

const researcherCard = (ctx: Ctx, x: Work): FlowCard => {
  const state = stateOf(ctx, x)
  return agentCard(ctx, `researcher:${x.a.id}`, 'Researcher', state, CUT_OFF[state as Step['state']] ?? timeOf([x], ctx.now) ?? 'handed back', [x])
}

/** Researchers, one card each. A continued one stays one card, with its newest turn. */
const researcherCards = (ctx: Ctx, works: readonly Work[]): FlowCard[] =>
  works.filter((x, i) => !works.slice(i + 1).some((y) => y.a.id === x.a.id)).map((x) => researcherCard(ctx, x))

// ---- A review, and the work that it sends back ----

const fixesOf = (x: Work | undefined): number => foundBy(x) ?? 0

/** The card of the review. `starts`: its words before it runs, and during the first review. A one-off run shows the time. */
type ReviewCard = { label: string; starts?: string }
const FINAL_REVIEW = { label: 'Final review', starts: 'the whole plan' } satisfies ReviewCard
const REVIEWER: ReviewCard = { label: 'Reviewer' }

type ReviewOf = {
  names: ReviewCard
  reviews: readonly Work[]
  /** The engineers' turns that fix what a review found. */
  fixes: readonly Work[]
  /** What the pipeline reads of the review. */
  reading: Pick<Step, 'state' | 'detail'>
  /** pod handed the PR over, so nothing more goes back. */
  isHandedOver: boolean
  /** pod's own note says that the review passed. */
  isPassed: boolean
  /** The user has the PR, and the last review did not pass. */
  isFailing: boolean
}

/** The review's one card, a card for the fix of each time that work went back, and the arrow back. */
function reviewCards(ctx: Ctx, { names, reviews, fixes, reading, isHandedOver, isPassed, isFailing }: ReviewOf): { review: FlowCard; fixCards: FlowCard[]; back?: FlowBack } {
  /** The review that asked for a fix: the last one that began before it. */
  const askedBy = (f: Work) => reviews.findLastIndex((r) => startOf(r) < startOf(f))
  /** Each time that work went back: the review that asked, and the turns that fix what it found. */
  const groups = [...new Set(fixes.map(askedBy))].map((asked) => ({ found: foundBy(reviews[asked]), works: fixes.filter((f) => askedBy(f) === asked) }))
  // A review that passed sends nothing back: what follows it is a change that the user asked for.
  const sent = groups.filter((g) => g.found !== 0)
  const fixCards = groups.map(({ found, works }, i) =>
    agentCard(ctx, `fix:${i + 1}`, 'Engineer', stateOf(ctx, works.at(-1)!), found === 0 ? BUILDS : found ? `fixes ${problems(found)}` : 'fixes the problems', works))

  const last = reviews.at(-1)
  const found = fixesOf(last)
  const fix = fixes.findLast((f) => last === undefined || startOf(f) > startOf(last))
  const round = roundsOf(reviews, fixes).at(-1) ?? 1
  const card = (state: CardState, detail: string, over: Partial<FlowCard> = {}): FlowCard => ({ ...agentCard(ctx, 'reviewer', names.label, state, detail, reviews), ...over })
  const cardNow = (): FlowCard => {
    if (last?.state === 'running') return card('live', sent.length > 0 ? CHECKS_FIXES : (names.starts ?? timeOf([last], ctx.now) ?? 'checks the change'))
    if (fix && foundBy(last) === 0) return card('done', NOT_CHECKED)
    // A fix at work always holds the review. Else only until pod hands the PR over.
    if (fix ? fix.state === 'running' || (fix.state !== 'ended' && !isHandedOver) : last?.state === 'ended' && found > 0 && round < MAX_ROUNDS && !isHandedOver) return card('held', WAITS_FOR_FIXES)
    if (fix && (isFailing ? ctx.state === 'running' : round < MAX_ROUNDS && !isHandedOver)) return card('held', `${CHECKS_FIXES} next`)
    if (isFailing) return card(ctx.state === 'running' || ctx.state === 'idle' ? 'held' : 'you', fix ? NOT_CHECKED : `${problems(found)} left`, { ownReason: true })
    if (reading.state === 'done' && last) return card('done', isPassed || foundBy(last) === 0 ? 'passed' : found > 0 ? `found ${problems(found)}` : 'finished')
    return card(reading.state, reading.state === 'wait' ? (names.starts ?? reading.detail) : reading.detail)
  }
  const review = cardNow()

  const arrow = (work: SentBack) => ({ review, fixCards, back: sentBack('review', 'build', work) })
  if (review.detail === WAITS_FOR_FIXES) return arrow({ times: sent.length + (fix ? 0 : 1), is: 'needed', fixes: found })
  const newest = sent.at(-1)
  if (newest) return arrow({ times: sent.length, is: newest.works.at(-1)!.state === 'ended' ? 'made' : 'dropped', fixes: newest.found })
  // Nothing went back. Nothing will after the hand-over, a pass, or a skipped review. One that ended with no number is no pass.
  const isOver = isHandedOver || foundBy(last) === 0 || review.state === 'skipped'
  return isOver ? { review, fixCards } : arrow({ times: 0 })
}

/** A card that is the user's with no PR to merge, such as a draft, keeps its own words. */
const ownReason = ({ state, waitsOnPr }: Pick<Step, 'state' | 'waitsOnPr'>): Pick<FlowCard, 'ownReason'> => (state === 'you' && !waitsOnPr ? { ownReason: true } : {})

/** The card of a PR that the user merges, from what the pipeline reads of it. */
const mergeCard = ({ state, detail, waitsOnPr }: Pick<Step, 'state' | 'detail' | 'waitsOnPr'>, pr: number | undefined): FlowCard => ({
  key: 'merge',
  label: 'Merge',
  who: YOU,
  state,
  detail: waitsOnPr && pr !== undefined ? `PR #${pr} is ready` : detail === NOT_OPEN ? NOT_STARTED : detail,
  ...(waitsOnPr ? { waitsOnPr } : {}),
  ...ownReason({ state, ...(waitsOnPr ? { waitsOnPr } : {}) }),
})

/** gh has not answered yet about the PR on this branch, or it can't: the app doesn't know if there is one. */
const isUnknownPr = (repo: BoardRepo, branch: string): boolean => (repo.ghReads ?? []).some((ask) => 'branch' in ask && ask.branch === branch && !ask.read)
const notChecked = (card: FlowCard): FlowCard => (card.state === 'wait' ? { ...card, detail: 'PR not checked yet' } : card)

/** The Merge card of any run. While a problem is left, that comes first: the PR isn't the next thing yet, though it can be open. */
const mergeAfter = (isLeft: boolean, merge: () => FlowCard): FlowCard => (isLeft ? waits('merge', 'Merge', YOU) : merge())

// ---- A plan ----

type PlanCtx = FlowCtx & Ctx & { stopped: boolean; roles: ReadonlyMap<string, AgentRole> }

function planFlow(repo: BoardRepo, slug: string, now: number, state: PlanState): CardFlow | undefined {
  const plan = repo.model.plans.find((p) => p.slug === slug)
  const pipeline = plan && buildPipeline(repo, slug, now, state)
  if (!plan || !pipeline) return undefined
  const stopped = isRunStopped(repo, slug, now)
  const agents = planAgents(repo, plan)
  const roles = new Map(agents.map((x) => [x.a.id, x.role]))
  const own = agents.map((x) => x.a)
  const ctx: PlanCtx = { repo, plan, now, state, pipeline, stopped, roles, all: worksOf(own, now, (a) => !stopped && isRunning(a, now)) }
  const worksIn = (kind: AgentRole['kind']) => ctx.all.filter((x) => roles.get(x.a.id)?.kind === kind)

  const reviews = worksIn('review')
  const { engineers, continued } = engineerCards(ctx, reviews[0])
  const { isHandedOver, isPassed } = handOver(repo, plan)
  const reading = fromPipeline('check', 'review')(ctx) ?? { state: 'wait', detail: NOT_STARTED }
  const fixes = [...worksIn('fix-pass'), ...continued].sort((x, y) => startOf(x) - startOf(y))
  const isFailing = reviewStillFails(repo, plan)
  const { review, fixCards, back } = reviewCards(ctx, { names: FINAL_REVIEW, reviews, fixes, reading, isHandedOver, isPassed, isFailing })
  const isChecking = [...reviews, ...fixes].some((x) => x.state === 'running')
  const staging = readStaging(ctx)
  return {
    slots: [
      { key: 'research', cards: researchSlot(ctx) },
      { key: 'plan', cards: [planCard(ctx, isHandedOver)] },
      { key: 'build', cards: withNext(ctx, [...engineers, ...fixCards, ...waveMerges(ctx)], isHandedOver) },
      { key: 'review', cards: [review] },
      { key: 'merge', cards: [mergeAfter(isFailing, () => finalMerge(ctx, isChecking))] },
      ...(staging ? [{ key: 'main', cards: [{ key: 'main', label: 'Merge to main', who: YOU, ...staging, ...ownReason(staging) }] }] : []),
    ],
    ...(back ? { back } : {}),
  }
}

/** The plan's researchers, else what the research left: a report, or nothing. */
function researchSlot(ctx: PlanCtx): FlowCard[] {
  const works = worksOf(researchersOf(ctx), ctx.now, (a) => !ctx.stopped && isRunning(a, ctx.now))
  if (works.length > 0) return researcherCards(ctx, works)
  return [{ key: 'researcher', label: 'Researcher', who: CLAUDE, ...readResearch(ctx) }]
}

/** The plan is written. Its card also shows the picked look, the wait for the go, and the planner of the next sprint. */
function planCard(ctx: PlanCtx, isHandedOver: boolean): FlowCard {
  const { repo, plan, now } = ctx
  const card = (state: CardState, detail: string, log?: CardLog): FlowCard => ({ key: 'plan', label: 'Plan', who: WITH_YOU, state, detail, ...(log ? { log } : {}) })
  const planner = worksOf(plannersOf(repo, plan), now, (a) => !ctx.stopped && isRunning(a, now))
  const current = plan.sprints.find((s) => s.slug === plan.currentSprint)
  const isUndrafted = current !== undefined && current.waves.length === 0
  // Once an engineer began on the drafted sprint, a planner that never handed back is over.
  const isOver = () => !isUndrafted && ctx.all.some((x) => isType(x.a, 'engineer') && startOf(x) > startOf(planner.at(-1)!))
  const state = isDrafting(repo, plan, now) && !isOver() ? 'live' : isUndrafted ? cutOffPlanner(ctx) : undefined
  if (state) return card(state, state === 'live' ? 'plans the next part' : (CUT_OFF[state] ?? ''), logOf(ctx, planner))
  const go = fromPipeline('plan', 'go')(ctx)
  if (go && go.state !== 'done' && plan.status !== 'archived' && !isHandedOver) return card('held', 'waits for your go')
  return card('done', plan.look?.kind === 'set' && plan.look.direction ? `written · ${plan.look.direction}` : 'written')
}

/**
 * The engineers, in plan order: one card for each slice that began, and one for each wave's fix. `continued`: the turns of a
 * slice's engineer that came after the first review, so they fix what it found.
 */
function engineerCards(ctx: PlanCtx, firstReview: Work | undefined): { engineers: FlowCard[]; continued: Work[] } {
  const { repo, plan, now, stopped, roles } = ctx
  const continued: Work[] = []
  const worksIn = (isOne: (role: AgentRole) => boolean) =>
    worksOf(planAgents(repo, plan).flatMap(({ a }) => (isType(a, 'engineer') && isOne(roles.get(a.id)!) ? [a] : [])), now, (a) => !stopped && isAtWork(a, now))
  const engineers = plan.sprints.flatMap((s): FlowCard[] => {
    const cards = s.waves.flatMap((w) => {
      const slices = w.slices.flatMap((x) => {
        const works = worksIn((r) => r.kind === 'slice' && r.sprint === s.slug && r.code === x.code)
        const isFix = (y: Work) => y.turn !== undefined && y.turn > 0 && firstReview !== undefined && startOf(y) > startOf(firstReview)
        continued.push(...works.filter(isFix))
        const built = works.filter((y) => !isFix(y))
        const state = sliceState(ctx, s, x, built.at(-1))
        return state ? [agentCard(ctx, `engineer:${s.slug}/${w.wave}/${x.code}`, 'Engineer', state, state === 'skipped' ? '' : x.title || x.code, built)] : []
      })
      const fix = worksIn((r) => r.kind === 'wave-fix' && r.sprint === s.slug && r.wave === w.wave)
      return fix.length > 0 ? [...slices, agentCard(ctx, `wave-fix:${s.slug}/${w.wave}`, 'Engineer', s.status === 'done' ? 'done' : stateOf(ctx, fix.at(-1)!), 'fixes the merged work', fix)] : slices
    })
    // A done sprint that says nothing of its slices.
    return cards.length === 0 && s.status === 'done' ? [agentCard(ctx, `sprint:${s.slug}`, 'Engineer', 'done', s.slug, [])] : cards
  })
  // Its session says that they are the plan's, and nothing says which part they build.
  const others = worksIn((r) => r.kind === 'other')
  const extra = [...new Set(others.map((x) => x.a.id))].map((id) => {
    const works = others.filter((x) => x.a.id === id)
    return agentCard(ctx, `engineer:${id}`, 'Engineer', stateOf(ctx, works.at(-1)!), BUILDS, works)
  })
  return { engineers: [...engineers, ...extra], continued }
}

const isPushed = (x: SliceModel) => x.status.trim().toLowerCase() === 'pushed'

/**
 * The state of a slice's card, and nothing while the slice didn't begin. One that needs the user, or waits for pod to read
 * the user's answer, is never done, also when its engineer handed back.
 */
function sliceState(ctx: PlanCtx, s: SprintModel, x: SliceModel, newest: Work | undefined): CardState | undefined {
  // pod went on past a slice that a done sprint left out.
  if (isBlockedSlice(x)) return s.status === 'done' ? 'skipped' : 'blocked'
  if (isSliceDone(x)) return 'done'
  if (!newest && !isPushed(x)) return undefined
  if (s.status === 'done') return 'done'
  if (sliceAsks(ctx, s, x.code)) return 'you'
  if (newest?.state === 'running') return 'live'
  if (ctx.plan.queue.some((e) => e.isPending && e.type.trim().toUpperCase() === 'BLOCKED' && namesSlice(e, s, x.code))) return 'held'
  return isPushed(x) || !newest ? 'done' : stateOf(ctx, newest)
}

/**
 * The PRs of each wave, one card each. The open one, once the engineers are done: the user merges it, or autopilot does. Each
 * one that merged stays until pod wrote it down. A wave can have a PR for each slice, so one can be merged and the next open.
 */
function waveMerges({ repo, plan, now, state }: PlanCtx): FlowCard[] {
  return plan.sprints.flatMap((s) =>
    s.waves.flatMap((w): FlowCard[] => {
      const card = (n: number, rest: Pick<FlowCard, 'who' | 'state' | 'detail' | 'waitsOnPr' | 'ownReason' | 'endedAt'>): FlowCard => ({ key: `merge:${s.slug}/${w.wave}/${n}`, label: 'Merge', ...rest })
      const merged = (s.slug === plan.currentSprint ? waveMergedPrs(repo, w) : []).map((pr) =>
        card(pr.number, { who: isAutopilot(plan) ? CLAUDE : YOU, state: 'done', detail: `merged PR #${pr.number}`, ...(pr.mergedAt === undefined ? {} : { endedAt: pr.mergedAt }) }))
      const yours = waveWaitingPr(repo, plan, s, w, now)
      if (yours !== undefined) return [...merged, card(yours, { who: YOU, state: 'you', detail: `PR #${yours} · you merge`, waitsOnPr: true })]
      const elsewhere = wavePrElsewhere(repo, plan, s, w, now)
      if (elsewhere !== undefined) return [...merged, card(elsewhere, { who: YOU, state: 'held', detail: `PR #${elsewhere} · ${ELSEWHERE}` })]
      const handed = waveHandedPr(repo, plan, s, w, now)
      if (handed !== undefined && isDraftPr(repo, handed)) {
        const isYours = waveDraftPr(repo, plan, s, w, now) !== undefined
        const is = isYours && state === 'needs-you' ? 'you' : 'wait'
        return [...merged, card(handed, { who: isYours ? YOU : CLAUDE, state: is, detail: `PR #${handed} · ${NOT_READY}`, ...ownReason({ state: is }) })]
      }
      const auto = isAutopilot(plan) ? handed : undefined
      return auto === undefined ? merged : [...merged, card(auto, { who: CLAUDE, state: 'live', detail: `PR #${auto} · Claude merges` })]
    }),
  )
}

/** The cards, with one quiet card last when each of them is finished and the plan has work that didn't start. */
function withNext({ plan }: PlanCtx, cards: FlowCard[], isHandedOver: boolean): FlowCard[] {
  if (cards.some((c) => c.state !== 'done' && c.state !== 'skipped')) return cards
  const began = new Set(cards.map((c) => c.key))
  const isLeft = (s: SprintModel) => s.status !== 'done' && (s.waves.length === 0 || s.waves.some((w) => w.slices.some((x) => !began.has(`engineer:${s.slug}/${w.wave}/${x.code}`))))
  const isOver = plan.status === 'archived' || isHandedOver
  if (!isOver && plan.sprints.some(isLeft)) return [...cards, waits('next', 'Engineer', CLAUDE, cards.length > 0 ? 'more to come' : NOT_STARTED)]
  if (cards.length > 0) return cards
  return [isOver ? { ...waits('next', 'Engineer', CLAUDE, ''), state: 'skipped' } : waits('next', 'Engineer', CLAUDE)]
}

/** The final PR, with the report that Claude writes before it. */
function finalMerge(ctx: PlanCtx, isChecking: boolean): FlowCard {
  const known = mergeCard(fromPipeline('ship', 'final-pr')(ctx) ?? { state: 'wait', detail: NOT_STARTED }, handBackPr(ctx.plan))
  // Before every sprint is done, there is no final PR to know of.
  const merge = isFinishedPlan(ctx.plan) && finalPr(ctx.repo, ctx.plan) === undefined && isUnknownPr(ctx.repo, ctx.plan.slug) ? notChecked(known) : known
  const reporter = ctx.all.findLast((x) => isType(x.a, 'reporter'))
  if (reporter?.state !== 'running' || merge.state !== 'wait') return merge
  const log = logOf(ctx, [reporter])
  return { ...merge, ...(isChecking ? {} : { state: 'live', detail: 'Claude writes the report' }), ...(log ? { log } : {}) }
}

// ---- A one-off run ----

/** The path of one part of the run `ref`: a branch, with its agents and its PR. */
function partFlow(repo: BoardRepo, ref: string, part: FixPart, now: number, state: PlanState): CardFlow {
  const { agents, pr, name } = part
  const ctx: Ctx = { repo, now, state, all: agents }
  const stages = partStages(repo, ref, part, now, state)
  const read = (key: string) => stages.flatMap((s) => s.steps).find((s) => s.key === key)!
  const builds = agents.filter((x) => x.role === 'engineer')
  const reviews = agents.filter((x) => x.role === 'reviewer')
  const newest = builds.at(-1)
  // Before the engineer handed back, there is no PR to know of.
  const known = mergeCard(read('pr'), pr?.number)
  const merge = !pr && newest?.state === 'ended' && name !== undefined && isUnknownPr(repo, name) ? notChecked(known) : known
  const reading = read(`round-${Math.min(reviews.at(-1)?.round ?? 1, MAX_ROUNDS)}`)
  const isMerged = pr?.state === 'merged'
  const turn = runTurn(repo, ref, now)?.state
  const newestReview = reviews.at(-1)
  // A session that is still at work can send the PR back.
  const isHandedOver = isMerged || (merge.state === 'you' && turn !== 'working' && turn !== 'asks')
  // Also when pod stopped after a fix that no review checked: the PR then waits for a review, not for the merge.
  const isYours = isHandedOver || (pr?.state === 'open' && state === 'needs-you' && turn === 'stopped')
  const isFailing = isYours && !isMerged && newestReview?.state === 'ended' && fixesOf(newestReview) > 0
  // Before the hand-over, the last review that ended says whether a problem is left.
  const isLeft = isFailing || (!isHandedOver && pr?.state === 'open' && fixesOf(reviews.findLast((x) => x.state === 'ended')) > 0)
  const { review, fixCards, back } = reviewCards(ctx, {
    names: REVIEWER,
    reviews,
    fixes: agents.filter((x) => x.role === 'fix pass'),
    // It merged, so a review that nobody can find is not one that didn't start.
    reading: isMerged && reading.state === 'wait' ? { state: 'unknown', detail: 'not recorded' } : reading,
    isHandedOver,
    isPassed: false,
    isFailing,
  })
  return {
    slots: [
      // With no engineer left to read, the PR or the review proves that the change was built.
      { key: 'build', cards: [agentCard(ctx, 'engineer', 'Engineer', newest ? stateOf(ctx, newest) : 'done', BUILDS, builds), ...fixCards] },
      { key: 'review', cards: [review] },
      { key: 'merge', cards: [mergeAfter(isLeft, () => merge)] },
    ],
    ...(back ? { back } : {}),
  }
}

/** A flow of the run with its agents, for one of its plans or branches. */
type Piece = { flow: CardFlow; agents: readonly AgentRun[] }

/** The cards of another part of the run, each with a key of its own. */
const named = (flow: CardFlow, name: string): CardFlow => ({ ...flow, slots: flow.slots.map((s) => ({ ...s, cards: s.cards.map((c) => ({ ...c, key: `${c.key}:${name}` })) })) })

/** The PR of a plan that the row doesn't go by: it waits on the user, it merged, or it isn't ready. */
function otherPlanMerges(repo: BoardRepo, ref: string, now: number): FlowCard[] {
  return repo.model.plans.filter((p) => p.slug !== ref && namesOf(repo, ref).includes(p.slug)).flatMap((plan) => {
    const waiting = planWaitingPrs(repo, plan, now)
    const drafts = planDraftPrs(repo, plan, now)
    const final = finalPr(repo, plan)
    const card = (n: number, rest: Pick<FlowCard, 'state' | 'detail' | 'waitsOnPr'>): FlowCard => ({ key: `merge:${plan.slug}/${n}`, label: 'Merge', who: YOU, ...rest })
    const ready = waiting.map((pr) => card(pr.number, { state: 'you', detail: `PR #${pr.number} is ready`, waitsOnPr: true }))
    ready.push(...drafts.map((pr) => card(pr.number, { state: 'wait', detail: `PR #${pr.number} · ${NOT_READY}` })))
    if (!final || [...waiting, ...drafts].some((pr) => pr.number === final.number)) return ready
    return [card(final.number, final.state === 'merged' ? { state: 'done', detail: `merged PR #${final.number}` } : { state: 'wait', detail: `PR #${final.number} · ${final.state === 'open' ? 'after review' : 'closed'}` }), ...ready]
  })
}

/**
 * All cards of a run: those of the plan or branch that it goes by, and beside them those of its other work. The state of the
 * run settles only the work that began last, or the one whose agent asks: the rest stands as its own data says. No `state`:
 * nothing is settled.
 */
function together(repo: BoardRepo, ref: string, pieces: readonly Piece[], now: number, state: StepsState | undefined, session: WaitingSession | undefined): CardFlow {
  const beganAt = ({ agents }: Piece) => Math.max(...agents.map((a) => a.startedAt ?? 0))
  const asks = pieces.find((p) => p.agents.some((a) => session?.agents?.includes(a.id)))
  const active = asks ?? pieces.reduce((x, y) => (beganAt(y) > beganAt(x) ? y : x))
  const stops = ({ flow }: Piece) => flow.slots.some((s) => s.cards.some((c) => c.state === 'you' || c.state === 'blocked'))
  // Another card says what the run needs, so this one doesn't say it too.
  const isSaid = (state === 'needs-you' || state === 'blocked') && session?.is !== 'asking' && !stops(active) && pieces.some(stops)
  const settle = (p: Piece) => (state !== undefined && (state === 'idle' || (p === active && !isSaid)) ? settleCards(p.flow, state, session) : p.flow)
  const flows = pieces.map(settle)
  const keys = ['start', 'research', 'plan', 'build', 'review', 'merge', 'main']
  const slots = keys.flatMap((key): FlowSlot[] => {
    const mine = flows.flatMap((f) => f.slots.filter((s) => s.key === key))
    const cards = [...mine.flatMap((s) => s.cards), ...(key === 'merge' ? otherPlanMerges(repo, ref, now) : [])]
    return cards.length > 0 ? [{ ...mine[0], key, cards }] : []
  })
  const back = flows[pieces.indexOf(active)]!.back ?? flows[0]!.back
  return { slots, ...(back ? { back } : {}) }
}

/** The flow of each branch of the run. The first one of a task has the plain keys. */
function taskPieces(repo: BoardRepo, ref: string, isTask: boolean, now: number, state: PlanState): Piece[] {
  const begun = fixPartsOf(repo, ref, now).filter((p) => (p.agents.length > 0 || p.pr) && (isTask || p.name !== ref))
  return begun.map((part, i): Piece => {
    const flow = partFlow(repo, ref, part, now, state)
    return { flow: isTask && i === 0 ? flow : named(flow, part.name ?? 'new'), agents: part.agents.map((x) => x.a) }
  })
}

// ---- A run with no plan yet ----

const startSlot = ({ state, detail }: StartReading): FlowSlot => ({ key: 'start', cards: [{ key: 'start', label: 'Start', who: CLAUDE, state, detail }] })

/** The agents that the run's sessions started, while the run has no plan and no branch yet. */
function planlessAgents(repo: BoardRepo, run: RunSummary, now: number): AgentRun[] {
  const held = new Set(runSessions(repo, run, now).flatMap((s) => s.sessions))
  // With no word from the saved runs, one that names a plan of the repo did its work for that plan's own run.
  const isOwn = (a: AgentRun) => (a.runs ? run.id !== undefined && a.runs.includes(run.id) : a.session !== '' && held.has(a.session) && !repo.model.plans.some((p) => isPlanAgent(a, p)))
  return repo.agents.filter(isOwn)
}

/** The path of a task whose branch no agent named yet, so the app can't know its PR. */
function unnamedTask(ctx: Omit<Ctx, 'all'>, agents: readonly AgentRun[], isStill: boolean): CardFlow | undefined {
  const all = fixTurns(agents.filter((a) => isType(a, 'engineer') || isOneOffReviewer(a)), ctx.now, isStill)
  if (all.length === 0) return undefined
  const own: Ctx = { ...ctx, all }
  const of = (role: FixAgent['role']) => all.filter((x) => x.role === role)
  const [builds, reviews, fixes] = [of('engineer'), of('reviewer'), of('fix pass')]
  const reading = agentStep('review', REVIEWER.label, reviews, NOT_STARTED, ctx.now, { agents: all, state: ctx.state })
  const { review, fixCards, back } = reviewCards(own, { names: REVIEWER, reviews, fixes, reading, isHandedOver: false, isPassed: false, isFailing: false })
  const newest = builds.at(-1)
  return {
    slots: [
      { key: 'build', cards: [agentCard(own, 'engineer', 'Engineer', newest ? stateOf(own, newest) : 'done', BUILDS, builds), ...fixCards] },
      { key: 'review', cards: [review] },
      { key: 'merge', cards: [waits('merge', 'Merge', YOU)] },
    ],
    ...(back ? { back } : {}),
  }
}

/** Start, until an agent of the run's sessions began. Work that leads to a plan then shows the plan's whole path. */
function planlessFlow(repo: BoardRepo, run: RunSummary, now: number, state: PlanState): CardFlow {
  const { step, waits: session } = planlessStart(repo, run, state, now)
  const sessions = runSessions(repo, run, now)
  const agents = planlessAgents(repo, run, now)
  const researchers = agents.filter((a) => isType(a, 'researcher'))
  const isStill = state === 'idle' || session?.is === 'stopped'
  const task = unnamedTask({ repo, now, state }, agents, isStill)
  if (researchers.length === 0) return settleCards(task ?? { slots: [startSlot(step)] }, state, session)

  const works = worksOf(researchers, now, (a) => !isStill && isRunning(a, now))
  const research: FlowSlot = { key: 'research', cards: researcherCards({ repo, now, state, all: works }, works) }
  if (task) return settleCards({ ...task, slots: [research, ...task.slots] }, state, session)
  const first = repo.hosted?.find((s) => s.marker === savedRun(repo, run)?.sessions[0]) ?? sessions[0]
  if (first?.skill !== 'plan' && first?.skill !== 'ship') return settleCards({ slots: [research] }, state, session)
  const slots: FlowSlot[] = [
    research,
    { key: 'plan', cards: [waits('plan', 'Plan', WITH_YOU)] },
    { key: 'build', cards: [waits('next', 'Engineer', CLAUDE)] },
    { key: 'review', cards: [waits('reviewer', FINAL_REVIEW.label, CLAUDE, FINAL_REVIEW.starts)] },
    { key: 'merge', cards: [waits('merge', 'Merge', YOU)] },
    ...(repo.model.staging === undefined ? [] : [{ key: 'main', cards: [waits('main', 'Merge to main', YOU)] }]),
  ]
  return settleCards({ slots, back: sentBack('review', 'build', { times: 0 }) }, state, session)
}

/**
 * The agent cards of any run on the runs list, settled with its state (`settleCards`), and with what still runs. No slots for a repo's own page, and
 * for a run that the repo doesn't have.
 */
export function runCards(repo: BoardRepo, run: RunSummary, now: number): CardFlow {
  const { plan, state } = run
  if (!isStepsState(state) || (plan === undefined && run.id === undefined)) return { slots: [] }
  const still = stillRunning(repo, run, now)
  if (plan === undefined) return withStill(planlessFlow(repo, run, now, state), still)
  const own = run.fix === undefined ? planFlow(repo, plan, now, state) : undefined
  const ofPlan = repo.model.plans.find((p) => p.slug === plan)
  const pieces = [...(own && ofPlan ? [{ flow: own, agents: planAgents(repo, ofPlan).map((x) => x.a) }] : []), ...taskPieces(repo, plan, run.fix !== undefined, now, state)]
  // A plan whose file is gone has no cards of its own, only those of the run's other branches.
  if (run.fix === undefined && pieces.length === 0) return { slots: [] }
  if (pieces.length === 0) pieces.push({ flow: { slots: [startSlot(state === 'idle' ? { state: 'unknown', detail: 'not recorded' } : { state: 'wait', detail: '' })] }, agents: [] })
  // What works can be the plan's, which has no card here: then no card of a branch says that Claude works on it.
  const isGone = run.fix === undefined && !own
  return withStill(together(repo, plan, pieces, now, isGone && state === 'running' ? undefined : state, waitingSession(repo, plan, now)), still)
}
