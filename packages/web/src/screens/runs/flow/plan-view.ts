// The run flow (stages of step cards), its flow summary for a narrow main column, and the run header (title, meta
// line, progress strip, `Wave N of M`), from the model's flow. Pure; RunFlow and RunHeader only render these.

import { buildFlow, fixRunAgents, isPlanAgent, isRepoRow, oneOffKind, rowSessions, runName, savedRun, sessionName, shownSession, type BoardRepo, type OneOffKind, type RunState, type RunSummary, type Stage, type Step, type StepState } from '@openaflow/model'

// The type is the canvas's: the box that takes the color.
import type { FlowTone } from './canvas/canvas-view.ts'

// The name lives in the model, so the desktop shell's toasts name a run as the page does.
export { runName, sessionName }

export type Segment = 'done' | 'current' | 'rest'
/**
 * `meta`: `<repo> · <Plan|Task|Fix> · started <when>`, unknown parts left out; a repo's own page, whose title is the repo,
 * names its session. `quiet`: the title is the user's own text, until Claude's title or a rename takes its place.
 * `rename`: on each saved run, what the rename needs; `name` is the title that shows.
 */
export type RunHeader = { title: string; quiet?: true; meta: string; segments: Segment[]; wave?: string; rename?: { repoId: string; id: string; name: string } }

/** The SVG mark of each state (RunFlow.tsx maps each to a Lucide icon). */
export type FlowMark = 'check' | 'dot' | 'alert' | 'blocked' | 'circle' | 'skipped' | 'unknown'
/** `optional`: a step that only runs if an earlier one fails (Fix pass); the edges into and out of it are dashed. */
export type FlowStep = { key: string; label: string; detail: string; state: StepState; word: string; mark: FlowMark; highlight: boolean; dim: boolean; optional: boolean }
export type FlowStage = { key: string; caption: string; steps: FlowStep[] }
/** `key`: the step it names. */
export type FlowSummary = { key: string; label: string; detail: string; mark: FlowMark; word: string; state: StepState }

const WORDS: Record<StepState, string> = {
  done: 'done',
  live: 'running',
  wait: 'waiting',
  you: 'needs you',
  blocked: 'blocked',
  unknown: 'unknown',
  skipped: 'skipped',
}

const MARKS: Record<StepState, FlowMark> = { done: 'check', live: 'dot', you: 'alert', blocked: 'blocked', wait: 'circle', unknown: 'unknown', skipped: 'skipped' }

/** Steps that ask for an eye: the highlighted border. */
const HIGHLIGHT = new Set<StepState>(['live', 'you', 'blocked'])
/** Steps not recorded or not taken: dim. A step that waits isn't, so it differs from a skipped one. */
const DIM = new Set<StepState>(['unknown', 'skipped'])
/**
 * Optional steps (only run if a review fails), by full flow key (`<column>:<step>`), and the review
 * step each branches off: a plan's Fix pass after the Final review, a fix run's after Round 1. Full
 * keys, so a sprint slugged `fix` or `review` in the Sprint column is never taken for one.
 */
const DETOURS: Record<string, string> = { 'check:fix': 'check:review', 'build:fix-pass': 'review:round-1' }
/** Steps the strip counts as done once a later step started: the board can't see them happen. */
const UNSEEN = new Set<StepState>(['unknown', 'skipped'])

/**
 * The border of the flow box for each state: none while the run runs or is idle, so a colored border always means
 * something. `finished`: nothing gives it yet. A run that the app can't show asks something of you, as its sign does.
 */
const TONES: Record<RunState | 'finished', FlowTone | undefined> = {
  blocked: 'blocked',
  error: 'blocked',
  'needs-you': 'needs-you',
  unsupported: 'needs-you',
  finished: 'finished',
  running: undefined,
  idle: undefined,
}
export const flowTone = (state: RunState | undefined): FlowTone | undefined => (state === undefined ? undefined : TONES[state])

/** One column per stage that has steps, in flow order; each step with its mark, word, and look. */
export function flowStages(stages: Stage[]): FlowStage[] {
  return stages
    .filter((stage) => stage.steps.length > 0)
    .map((stage) => ({
      key: stage.key,
      caption: stage.caption,
      steps: stage.steps.map((step) => ({
        key: `${stage.key}:${step.key}`,
        label: step.label,
        // The model gives the reason alone, or nothing when it isn't known.
        detail: step.state !== 'skipped' ? step.detail : step.detail ? `Skipped · ${step.detail}` : 'Skipped',
        state: step.state,
        word: WORDS[step.state],
        mark: MARKS[step.state],
        highlight: HIGHLIGHT.has(step.state),
        dim: DIM.has(step.state),
        optional: `${stage.key}:${step.key}` in DETOURS,
      })),
    }))
}

/** The current step's index: the first blocked, you or live step; else the first wait; else none (-1). */
function currentIndex(states: StepState[]): number {
  const active = states.findIndex((s) => HIGHLIGHT.has(s))
  return active >= 0 ? active : states.indexOf('wait')
}

/** The flow summary: the current step, else the last step (everything done). */
export function flowSummary(columns: FlowStage[]): FlowSummary | undefined {
  const steps = columns.flatMap((c) => c.steps)
  const step = steps[currentIndex(steps.map((s) => s.state))] ?? steps.at(-1)
  return step && { key: step.key, label: step.label, detail: step.detail, mark: step.mark, word: step.word, state: step.state }
}

/**
 * The progress strip: done, current, or rest per flow step. An `unknown` or `skipped` step counts as
 * done once any later step is neither waiting nor itself unseen.
 */
function segments(steps: Step[]): Segment[] {
  const states = steps.map((s) => s.state)
  const current = currentIndex(states)
  return steps.map((s, i): Segment => {
    if (i === current) return 'current'
    if (s.state === 'done') return 'done'
    if (UNSEEN.has(s.state) && states.slice(i + 1).some((x) => x !== 'wait' && !UNSEEN.has(x))) return 'done'
    return 'rest'
  })
}

/** `Wave N of M`, by runs.ts's rule (N is the current wave, else the last), for a current sprint with a doc and waves. */
function waveText(run: RunSummary, repo: BoardRepo): string | undefined {
  const plan = repo.model.plans.find((p) => p.slug === run.plan)
  const sprint = plan?.sprints.find((s) => s.slug === plan.currentSprint)
  const last = sprint?.waves.at(-1)
  if (!sprint?.hasDoc || !last) return undefined
  return `Wave ${sprint.currentWave ?? last.wave} of ${last.wave}`
}

/** OPENAFLOW_TRANSCRIPT_DAYS when the Board doesn't say. */
export const TRANSCRIPT_DAYS = 30

/**
 * The header above the flow; undefined with no run or repo, or a run of another repo. `transcriptDays`:
 * the Board's transcript window, which decides whether the earliest agent start can be trusted.
 */
export function runHeader(run: RunSummary | undefined, repo: BoardRepo | undefined, now: number, transcriptDays = TRANSCRIPT_DAYS): RunHeader | undefined {
  if (!run || !repo || run.repoId !== repo.id) return undefined
  // A fix run's claim name and a repo row name no plan, so they have no flow and no strip.
  const flow = run.fix === undefined && run.plan !== undefined ? buildFlow(repo, run.plan, now) : undefined
  const title = runName(run, repo)
  const header: RunHeader = { title, meta: runMeta(run, repo, now, transcriptDays), segments: flow ? segments(flow.flatMap((s) => s.steps)) : [] }
  const wave = run.fix === undefined && run.plan !== undefined ? waveText(run, repo) : undefined
  if (wave !== undefined) header.wave = wave
  if (run.name && run.nameFrom === 'text') header.quiet = true
  if (run.id !== undefined) header.rename = { repoId: run.repoId, id: run.id, name: title }
  return header
}

/** A one-off run's tag: `task` for a /pod:task run (`task-<slug>`), `fix` for an older /pod:fix run; undefined for any other run. */
export const runTag = (run: Pick<RunSummary, 'plan' | 'fix'>): OneOffKind | undefined =>
  run.fix === undefined || run.plan === undefined ? undefined : (oneOffKind(run.plan) ?? 'fix')

const TAG_WORD: Record<OneOffKind, string> = { task: 'Task', fix: 'Fix' }

/**
 * `<repo> · <Plan|Task|Fix> · started <when>`; a part that isn't known is left out. A plan with another name adds its own
 * title after `Plan`. A run with no plan yet has its kind of work there, unless that is its name.
 */
function runMeta(run: RunSummary, repo: BoardRepo, now: number, transcriptDays: number): string {
  if (isRepoRow(run)) {
    // Beside the sidebar's own name for the session, so the two agree.
    const session = shownSession(rowSessions(repo, undefined, now))
    return session ? sessionName(session) : ''
  }
  const started = startedText(run, repo, now, transcriptDays)
  return [run.repo, ...kindParts(run, repo), started === undefined ? undefined : `started ${started}`].filter((x) => x !== undefined).join(' · ')
}

function kindParts(run: RunSummary, repo: BoardRepo): string[] {
  const { name, ...unnamed } = run
  const own = runName(unnamed, repo)
  if (run.plan === undefined) return name && name !== own ? [own] : []
  const tag = runTag(run)
  if (tag !== undefined) return [TAG_WORD[tag]]
  return name && name !== own ? ['Plan', own] : ['Plan']
}

const MIN = 60_000
const HOUR = 60 * MIN
const DAY = 24 * HOUR

/**
 * An agent start this close to the window's far edge isn't trusted: the plan's earlier agents may have
 * aged out of the window, so the earliest one left would read later than the plan really started.
 */
const EDGE = DAY

/**
 * When the run started, as words: the earlier of its saved start and what the board knows. A run with no plan yet has only the
 * first. A fix run: its earliest agent (engineers and reviewers), else nothing.
 * A plan: the earliest of these candidates: the autopilot stamp (if any) and every read agent's start;
 * with no stamp and no agent clearly inside the window (none at all, or the earliest near or past its
 * edge, so older agents may be unread), the `Generated:` day too. A time more than a day inside the
 * transcript window reads `N ago`; any other reads as a date (a time's local day, the `Generated:` day as written).
 */
function startedText(run: RunSummary, repo: BoardRepo, now: number, transcriptDays: number): string | undefined {
  const savedAt = savedRun(repo, run)?.startedAt
  if (run.fix !== undefined || run.plan === undefined) {
    const at = earliest([...(run.plan === undefined ? [] : fixRunAgents(repo, run.plan)), { startedAt: savedAt }])
    return at === undefined ? undefined : startedAgo(at, now)
  }
  const plan = repo.model.plans.find((p) => p.slug === run.plan)
  if (!plan) return undefined
  const inside = (at: number) => now - at < transcriptDays * DAY - EDGE
  const agent = earliest(repo.agents.filter((a) => isPlanAgent(a, plan)))
  const times = [plan.autopilotStartedAt, agent, savedAt].filter((x) => x !== undefined)
  const time = times.length > 0 ? Math.min(...times) : undefined
  const generated = plan.autopilotStartedAt === undefined && (agent === undefined || !inside(agent)) ? plan.generated : undefined
  const day = generated === undefined ? undefined : localDay(generated)
  // On the plan's own day, the saved time says more than the day does.
  const isSavedDay = savedAt !== undefined && day !== undefined && new Date(savedAt).setHours(0, 0, 0, 0) <= day
  if (generated !== undefined && day !== undefined && !isSavedDay && (time === undefined || day <= time)) return dayText(generated, now)
  if (time === undefined) return undefined
  return inside(time) ? startedAgo(time, now) : dateText(time, now)
}

/** A `YYYY-MM-DD` day's local midnight, to compare with a time. */
function localDay(day: string): number | undefined {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day)
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])).getTime() : undefined
}

const earliest = (agents: { startedAt?: number | undefined }[]): number | undefined => {
  const starts = agents.flatMap((a) => (a.startedAt === undefined ? [] : [a.startedAt]))
  return starts.length > 0 ? Math.min(...starts) : undefined
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/** A time as its local day: `Oct 2`, with `, 2025` when it isn't now's year. */
function dateText(at: number, now: number): string {
  const d = new Date(at)
  const text = `${MONTHS[d.getMonth()]} ${d.getDate()}`
  return d.getFullYear() === new Date(now).getFullYear() ? text : `${text}, ${d.getFullYear()}`
}

/**
 * A `YYYY-MM-DD` day as `Oct 12`, with `, 2025` when it isn't now's year. Read from the text, not through
 * `Date`, so the day never shifts with the time zone.
 */
function dayText(day: string, now: number): string | undefined {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day)
  const month = m && MONTHS[Number(m[2]) - 1]
  if (!m || !month) return undefined
  const text = `${month} ${Number(m[3])}`
  return Number(m[1]) === new Date(now).getFullYear() ? text : `${text}, ${m[1]}`
}

/** `just now` (under a minute, or ahead of now), `N min ago`, `N h ago`, or `N day(s) ago`, rounded down. */
export function startedAgo(at: number, now: number): string {
  const ago = now - at
  if (ago < MIN) return 'just now'
  if (ago < HOUR) return `${Math.floor(ago / MIN)} min ago`
  if (ago < DAY) return `${Math.floor(ago / HOUR)} h ago`
  const days = Math.floor(ago / DAY)
  return `${days} ${days === 1 ? 'day' : 'days'} ago`
}

/** One edge of the flow's path, between two steps by key. `back` runs to an earlier column. `optional`: into or out of an optional step. */
export type FlowEdge = { from: string; to: string; kind: 'down' | 'across' | 'back'; walked: boolean; optional: boolean }

/** States that show a step actually ran. */
const RAN = new Set<StepState>(['done', 'live', 'you', 'blocked'])

/**
 * The flow's path. The main path runs through every step but the optional ones, in order (a fix run's
 * Engineer → Round 1 → Round 2 → PR, the real order of events): down inside a column, across to a later
 * one. An optional step is a detour of optional edges from its review step into it and on to the next main step.
 * Walked (drawn in the text color): the main path up to and into the current step (all of it when none is
 * current; only up to the review step while the fix pass runs); a detour only once its step ran.
 */
export function flowEdges(columns: FlowStage[]): FlowEdge[] {
  const all = columns.flatMap((c, col) => c.steps.map((s) => ({ s, col })))
  type At = (typeof all)[number]
  const kind = (a: At, b: At): FlowEdge['kind'] => (a.col === b.col ? 'down' : a.col < b.col ? 'across' : 'back')
  const main = all.filter((x) => !x.s.optional)
  const branchOf = (o: At) => main.findIndex((m) => m.s.key === DETOURS[o.s.key])

  let reached = currentIndex(main.map((x) => x.s.state))
  if (reached < 0) reached = main.length
  for (const o of all.filter((x) => x.s.optional && HIGHLIGHT.has(x.s.state))) {
    const at = branchOf(o)
    if (at >= 0) reached = Math.min(reached, at)
  }

  const edges: FlowEdge[] = main.slice(1).map((b, i) => ({ from: main[i]!.s.key, to: b.s.key, kind: kind(main[i]!, b), walked: i + 1 <= reached, optional: false }))
  for (const o of all.filter((x) => x.s.optional)) {
    const at = branchOf(o)
    const from = main[at]
    const next = main[at + 1]
    if (!from || !next) continue
    edges.push({ from: from.s.key, to: o.s.key, kind: kind(from, o), walked: RAN.has(o.s.state), optional: true })
    edges.push({ from: o.s.key, to: next.s.key, kind: kind(o, next), walked: o.s.state === 'done' && at + 1 <= reached, optional: true })
  }
  return edges
}
