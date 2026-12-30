// The translator from pod's files, agents, and PRs to the general agent cards of a run (steps.ts). `runCards` gives them for
// any run: a plan, a one-off run, or one with no plan yet. Only this file turns pod's words into cards.
// A slot is one place on the path: Researcher, Plan, Engineer, the review, Merge, and Merge to main with a staging branch.
// What a review, a PR, the go, and the research say comes from the readings in pipeline.ts, fix-runs.ts, and flow-steps.ts.
// Rule: a card is `done` only on data that proves it. Pure. The design is `Agent cards` in the plan real-runs.

import type { AgentRun, AgentState, BoardRepo } from './board.ts'
import { buildFixPipeline, fixAgents, fixPr, turnsOf, type FixAgent } from './fix-runs.ts'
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
  roleOf,
  sliceAsks,
  spend,
  waveHandedPr,
  waveMergedPrs,
  waveWaitingPr,
  type AgentRole,
  type PlanState,
  type Step,
} from './pipeline.ts'
import type { SliceModel, SprintModel } from './run-model.ts'
import { isRunStopped, runTurn } from './run-turn.ts'
import type { RunSummary } from './runs.ts'
import { sentBack, settleCards, withStill, type CardFlow, type CardLog, type CardState, type FlowBack, type FlowCard, type FlowSlot, type SentBack, type Who } from './steps.ts'

const CLAUDE: Who = { icon: 'claude', name: 'Claude' }
const WITH_YOU: Who = { icon: 'claude', name: 'Claude, with you' }
const YOU: Who = { icon: 'person', name: 'you' }

const NOT_STARTED = 'not started'
const WAITS_FOR_FIXES = 'waits for the fixes'
const CHECKS_FIXES = 'checks the fixes'
/** By itself, pod reviews at most this many times, so after the last one only the user sends work back. */
const MAX_ROUNDS = 2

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

/** How many problems this turn of a reviewer found. 0 only when it passed. Missing: no number that the app can say. */
const foundBy = (x: Work | undefined): number | undefined => (x?.turn === undefined ? x?.a.fixes : x.a.turns?.[x.turn]?.fixes)
const fixesOf = (x: Work | undefined): number => foundBy(x) ?? 0

/** The round of each review: the reviewer's own field, else one more than the last review that ended or got a fix. */
function roundsOf(reviews: readonly Work[], fixes: readonly Work[]): number[] {
  const rounds: number[] = []
  reviews.forEach((x, i) => {
    const last = reviews[i - 1]
    const field = x.turn === undefined || x.turn === 0 ? x.a.round : undefined
    const isNext = last !== undefined && (last.state === 'ended' || fixes.some((f) => startOf(f) > startOf(last) && startOf(f) < startOf(x)))
    rounds.push(field ?? (rounds.at(-1) ?? 1) + (isNext ? 1 : 0))
  })
  return rounds
}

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
  const sent = [...new Set(fixes.map(askedBy))].map((asked) => ({ found: fixesOf(reviews[asked]), works: fixes.filter((f) => askedBy(f) === asked) }))
  const fixCards = sent.map(({ found, works }, i) =>
    agentCard(ctx, `fix:${i + 1}`, 'Engineer', stateOf(ctx, works.at(-1)!), found > 0 ? `fixes ${problems(found)}` : 'fixes the problems', works))

  const last = reviews.at(-1)
  const found = fixesOf(last)
  const fix = fixes.findLast((f) => last === undefined || startOf(f) > startOf(last))
  const round = roundsOf(reviews, fixes).at(-1) ?? 1
  const card = (state: CardState, detail: string, over: Partial<FlowCard> = {}): FlowCard => ({ ...agentCard(ctx, 'reviewer', names.label, state, detail, reviews), ...over })
  const cardNow = (): FlowCard => {
    if (last?.state === 'running') return card('live', sent.length > 0 ? CHECKS_FIXES : (names.starts ?? timeOf([last], ctx.now) ?? 'checks the change'))
    // A fix at work always holds the review. Else only until pod hands the PR over.
    if (fix ? fix.state === 'running' || (fix.state !== 'ended' && !isHandedOver) : last?.state === 'ended' && found > 0 && round < MAX_ROUNDS && !isHandedOver) return card('held', WAITS_FOR_FIXES)
    if (fix && ((round < MAX_ROUNDS && !isHandedOver) || (isFailing && ctx.state === 'running'))) return card('held', `${CHECKS_FIXES} next`)
    if (isFailing) return card(ctx.state === 'running' ? 'held' : 'you', fix ? 'fixes not checked' : `${problems(found)} left`, { ownReason: true })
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

/** The card of a PR that the user merges, from what the pipeline reads of it. */
const mergeCard = ({ state, detail, waitsOnPr }: Pick<Step, 'state' | 'detail' | 'waitsOnPr'>, pr: number | undefined): FlowCard => ({
  key: 'merge',
  label: 'Merge',
  who: YOU,
  state,
  detail: state === 'you' && pr !== undefined ? `PR #${pr} is ready` : detail === NOT_OPEN ? NOT_STARTED : detail,
  ...(waitsOnPr ? { waitsOnPr } : {}),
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
  const roles = new Map(repo.agents.map((a) => [a.id, roleOf(a, plan)]))
  const own = repo.agents.filter((a) => isPlanAgent(a, plan))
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
      ...(staging ? [{ key: 'main', cards: [{ key: 'main', label: 'Merge to main', who: YOU, ...staging }] }] : []),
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
    worksOf(repo.agents.filter((a) => isType(a, 'engineer') && isOne(roles.get(a.id)!)), now, (a) => !stopped && isAtWork(a, now))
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
  return { engineers, continued }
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
function waveMerges({ repo, plan, now }: PlanCtx): FlowCard[] {
  return plan.sprints.flatMap((s) =>
    s.waves.flatMap((w): FlowCard[] => {
      const card = (n: number, rest: Pick<FlowCard, 'who' | 'state' | 'detail' | 'waitsOnPr' | 'endedAt'>): FlowCard => ({ key: `merge:${s.slug}/${w.wave}/${n}`, label: 'Merge', ...rest })
      const merged = (s.slug === plan.currentSprint ? waveMergedPrs(repo, w) : []).map((pr) =>
        card(pr.number, { who: isAutopilot(plan) ? CLAUDE : YOU, state: 'done', detail: `merged PR #${pr.number}`, ...(pr.mergedAt === undefined ? {} : { endedAt: pr.mergedAt }) }))
      const yours = waveWaitingPr(repo, plan, s, w, now)
      if (yours !== undefined) return [...merged, card(yours, { who: YOU, state: 'you', detail: `PR #${yours} · you merge`, waitsOnPr: true })]
      const auto = isAutopilot(plan) ? waveHandedPr(repo, plan, s, w, now) : undefined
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

function taskFlow(repo: BoardRepo, name: string, now: number, state: PlanState): CardFlow | undefined {
  const pipeline = buildFixPipeline(repo, name, now, state)
  if (!pipeline) return undefined
  const agents = fixAgents(repo, name, now)
  const pr = fixPr(repo, name)
  if (agents.length === 0 && !pr) return { slots: [startSlot(state === 'idle' ? { state: 'unknown', detail: 'not recorded' } : { state: 'wait', detail: '' })] }

  const ctx: Ctx = { repo, now, state, all: agents }
  const read = (key: string) => pipeline.stages.flatMap((s) => s.steps).find((s) => s.key === key)!
  const builds = agents.filter((x) => x.role === 'engineer')
  const reviews = agents.filter((x) => x.role === 'reviewer')
  const newest = builds.at(-1)
  // Before the engineer handed back, there is no PR to know of.
  const known = mergeCard(read('pr'), pr?.number)
  const merge = !pr && newest?.state === 'ended' && isUnknownPr(repo, name) ? notChecked(known) : known
  const reading = read((reviews.at(-1)?.round ?? 1) === 1 ? 'round-1' : 'round-2')
  const isMerged = pr?.state === 'merged'
  const turn = runTurn(repo, name, now)?.state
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
      { key: 'build', cards: [agentCard(ctx, 'engineer', 'Engineer', newest ? stateOf(ctx, newest) : 'done', 'builds the change', builds), ...fixCards] },
      { key: 'review', cards: [review] },
      { key: 'merge', cards: [mergeAfter(isLeft, () => merge)] },
    ],
    ...(back ? { back } : {}),
  }
}

// ---- A run with no plan yet ----

const startSlot = ({ state, detail }: StartReading): FlowSlot => ({ key: 'start', cards: [{ key: 'start', label: 'Start', who: CLAUDE, state, detail }] })

/** Start, until a researcher of the run's sessions began. Work that leads to a plan then shows the plan's whole path. */
function planlessFlow(repo: BoardRepo, run: RunSummary, now: number, state: PlanState): CardFlow {
  const { step, waits: session } = planlessStart(repo, run, state, now)
  const sessions = runSessions(repo, run, now)
  const held = new Set(sessions.flatMap((s) => s.sessions))
  // One that names a plan of the repo did its work for that plan's own run.
  const researchers = repo.agents.filter((a) => isType(a, 'researcher') && a.session !== '' && held.has(a.session) && !repo.model.plans.some((p) => isPlanAgent(a, p)))
  if (researchers.length === 0) return settleCards({ slots: [startSlot(step)] }, state, session)

  const isStill = state === 'idle' || session?.is === 'stopped'
  const works = worksOf(researchers, now, (a) => !isStill && isRunning(a, now))
  const research: FlowSlot = { key: 'research', cards: researcherCards({ repo, now, state, all: works }, works) }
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
  const flow = run.fix === undefined ? planFlow(repo, plan, now, state) : taskFlow(repo, plan, now, state)
  return flow ? withStill(settleCards(flow, state, waitingSession(repo, plan, now)), still) : { slots: [] }
}
