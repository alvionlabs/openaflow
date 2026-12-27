// The general steps of a run: what the run page draws, whatever kind of work the run does. A translator reads the files
// and agents of one way of working and gives these. `settleSteps` then makes them agree with the state of the run.
// Pure and plain data, so steps can be saved. Nothing here knows any way of working: test/general-steps.test.ts checks it.

/**
 * `wait`: nothing of the step has begun, and it means only that. `live`: Claude works on it, or prepares it. `you`: it
 * needs the user. `done`: data proves it. `skipped`: it will not run. `unknown`: it began or should have ended, and the
 * result can't be read.
 */
export type StepState = 'done' | 'live' | 'wait' | 'you' | 'blocked' | 'unknown' | 'skipped'

export type Step = {
  key: string
  label: string
  state: StepState
  /** A few plain words for the user. For `skipped`: only the reason, or '' when it isn't known. */
  detail: string
  /** `<stage key>:<step key>`: this step runs only if that one sends the run here. */
  detourOf?: string
  /** `you` because a PR waits on the user's merge. */
  waitsOnPr?: true
  /** The session's marker, when the step needs the user in that terminal. */
  terminal?: string
  /** The PR that waits on the user, on a step that shows its merge. */
  merge?: { number: number }
}
export type Stage = { key: string; caption: string; steps: Step[] }

/** The state of a run that has steps. */
export type StepsState = 'blocked' | 'needs-you' | 'running' | 'idle'
/** The session that waits for the user: it asks, or its turn stopped. `says`: why, in a few words on the step. */
export type WaitingSession = { marker: string; is: 'asking' | 'stopped'; says: string }

/** What a live step says when no more is known. */
export const PREPARES = 'Claude prepares this step'
export const WORKS = 'Claude works on it'
const FINISHES = 'Claude finishes up'
const HELD = "can't go on"
const NEEDS_YOU = 'waits for you'

type Place = Pick<Step, 'state' | 'detourOf' | 'waitsOnPr'>

/** States that show that a step began. */
const RAN = new Set<StepState>(['done', 'live', 'you', 'blocked', 'unknown'])

/**
 * The index of the step where the run is, and -1 with no steps. First match: a step that needs the user or is blocked (one
 * with a PR to merge comes after the others), a live one, the first waiting one after the last that ran, and the last one.
 * The last two leave out detours.
 */
export function currentStep(steps: readonly Place[]): number {
  const stops = (s: Place) => s.state === 'you' || s.state === 'blocked'
  const active = [(s: Place) => stops(s) && !s.waitsOnPr, stops, (s: Place) => s.state === 'live']
  for (const is of active) {
    const at = steps.findIndex(is)
    if (at >= 0) return at
  }
  const last = steps.findLastIndex((s) => RAN.has(s.state))
  const next = steps.findIndex((s, i) => i > last && s.state === 'wait' && s.detourOf === undefined)
  return next >= 0 ? next : steps.findLastIndex((s) => s.detourOf === undefined)
}

/**
 * Makes the steps of a translator agree with the state of the run, so a run that works always has a live step, also between
 * two agents, and one that needs the user always shows where. `session`: the one that waits for the user, if any.
 */
export function settleSteps(stages: readonly Stage[], state: StepsState, session?: WaitingSession): Stage[] {
  const steps = stages.flatMap((s) => s.steps)
  // A PR waits on its own step. Whatever else the run needs has another one, so such a step counts as one that ran.
  const at = currentStep(steps.map((s) => (s.waitsOnPr ? { ...s, state: 'done', waitsOnPr: undefined } : s)))
  const current = steps[at]
  if (!current) return stages.map((s) => ({ ...s }))
  const settled = settle(steps, current, state, session)
  return stages.map((stage) => ({ ...stage, steps: stage.steps.map((s) => (s === current && settled ? settled : idled(s, state))) }))
}

/** Nothing works in an idle run: a step that still says so can't be read. */
const idled = (s: Step, state: StepsState): Step => (state === 'idle' && s.state === 'live' ? { ...s, state: 'unknown' } : s)

/** The step in its new state. What a PR put on it goes. */
const as = ({ key, label, detourOf }: Step, state: StepState, detail: string, terminal?: string): Step => ({
  key,
  label,
  state,
  detail,
  ...(detourOf === undefined ? {} : { detourOf }),
  ...(terminal === undefined ? {} : { terminal }),
})

/** The current step as the state of the run has it, and nothing when it stays as it is. */
function settle(steps: readonly Step[], current: Step, state: StepsState, session: WaitingSession | undefined): Step | undefined {
  const has = (...states: StepState[]) => steps.some((s) => states.includes(s.state))
  if (state === 'idle') return undefined
  if (state === 'running') {
    if (has('live')) return undefined
    return as(current, 'live', current.state === 'wait' ? PREPARES : current.state === 'done' ? FINISHES : WORKS)
  }
  if (session?.is === 'asking') return as(current, 'you', session.says, session.marker)
  if (!has('you', 'blocked')) return state === 'blocked' ? as(current, 'blocked', HELD) : as(current, 'you', session?.says ?? NEEDS_YOU, session?.marker)
  // The step that the stop left waiting for the user, and not one whose PR waits.
  return session && current.state === 'you' && !current.waitsOnPr ? as(current, 'you', session.says, session.marker) : undefined
}
