// The run flow (stages of step cards), its flow summary for a narrow main column, its edges, and the segments of the
// progress strip, from the general steps of a run. Pure; RunFlow and ProgressStrip only render these.

import { currentStep, type RunState, type Stage, type Step, type StepState } from '@openaflow/model'
// The type is the canvas's: the box that takes the color.
import type { FlowTone } from './canvas/canvas-view.ts'

/** The SVG mark of each state (RunFlow.tsx maps each to a Lucide icon). */
export type FlowMark = 'check' | 'dot' | 'alert' | 'blocked' | 'circle' | 'skipped' | 'unknown'
/**
 * `key`: `<stage key>:<step key>`. `optional`: drawn as a detour, off the main path, with dashed edges into and out of it. It
 * branches off the step that `detourOf` names. `terminal`: a press on the step opens the terminal of that session.
 */
export type FlowStep = Pick<Step, 'key' | 'label' | 'detail' | 'state' | 'detourOf' | 'waitsOnPr' | 'terminal'> & { word: string; mark: FlowMark; highlight: boolean; dim: boolean; optional: boolean }
export type FlowStage = { key: string; caption: string; steps: FlowStep[] }
/** `key`: the step it names. */
export type FlowSummary = { key: string; label: string; detail: string; mark: FlowMark; word: string; state: StepState }
export type Segment = 'done' | 'current' | 'rest'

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

/** The session whose terminal a press on the step opens: only a step that needs the user there. A PR waits on the page, not in a terminal. */
const terminalOf = (step: Step): string | undefined => (step.state === 'you' && !step.waitsOnPr ? step.terminal : undefined)

/** Whether a step of the flow opens the terminal of `session`. */
export const hasStepFor = (stages: readonly Stage[], session: string): boolean => stages.some((stage) => stage.steps.some((step) => terminalOf(step) === session))

/** One column per stage that has steps, in flow order; each step with its mark, word, and look. */
export function flowStages(stages: Stage[]): FlowStage[] {
  const detours = new Map<string, string | undefined>(stages.flatMap((stage) => stage.steps.map((step) => [`${stage.key}:${step.key}`, step.detourOf] as const)))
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
        // A step after a detour is back on the main path, also when only the detour sends the run there.
        optional: step.detourOf !== undefined && detours.get(step.detourOf) === undefined,
        ...(step.detourOf === undefined ? {} : { detourOf: step.detourOf }),
        ...(step.waitsOnPr ? { waitsOnPr: true as const } : {}),
        ...(terminalOf(step) === undefined ? {} : { terminal: step.terminal }),
      })),
    }))
}

/** The flow summary: the current step, else the last step (everything done). */
export function flowSummary(columns: FlowStage[]): FlowSummary | undefined {
  const steps = columns.flatMap((c) => c.steps)
  const step = steps[currentStep(steps)]
  return step && { key: step.key, label: step.label, detail: step.detail, mark: step.mark, word: step.word, state: step.state }
}

/**
 * The progress strip: done, current, or rest for each step, and nothing for a run with fewer than two. A skipped step counts
 * as done once a later one began. An unknown one never does.
 */
export function segments(stages: Stage[]): Segment[] {
  const steps = stages.flatMap((s) => s.steps)
  if (steps.length < 2) return []
  const current = currentStep(steps)
  const last = steps.findLastIndex((s) => s.state === 'done' || HIGHLIGHT.has(s.state))
  return steps.map((s, i): Segment => {
    if (s.state === 'done' || (s.state === 'skipped' && i < last)) return 'done'
    return i === current ? 'current' : 'rest'
  })
}

/** One edge of the flow's path, between two steps by key. `back` runs to an earlier column. `optional`: into or out of an optional step. */
export type FlowEdge = { from: string; to: string; kind: 'down' | 'across' | 'back'; walked: boolean; optional: boolean }

/** States that show a step actually ran. */
const RAN = new Set<StepState>(['done', 'live', 'you', 'blocked'])

/**
 * The flow's path. The main path runs through every step but the optional ones, in order: down inside a column, across to a
 * later one. An optional step is a detour of optional edges from the step it branches off into it and on to the next main step.
 * Walked (drawn in the text color): the main path up to and into the current step (all of it when everything is done; only
 * up to the step that a detour branches off while the detour runs); a detour only once its step ran.
 */
export function flowEdges(columns: FlowStage[]): FlowEdge[] {
  const all = columns.flatMap((c, col) => c.steps.map((s) => ({ s, col })))
  type At = (typeof all)[number]
  const kind = (a: At, b: At): FlowEdge['kind'] => (a.col === b.col ? 'down' : a.col < b.col ? 'across' : 'back')
  const main = all.filter((x) => !x.s.optional)
  const branchOf = (o: At) => main.findIndex((m) => m.s.key === o.s.detourOf)

  let reached = currentStep(main.map((x) => x.s))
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
