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
/**
 * The session that waits for the user: it asks, or its turn stopped. `says`: why, in a few words on the step. `agents`: the
 * ids of the agents that ask, when known.
 */
export type WaitingSession = { marker: string; is: 'asking' | 'stopped'; says: string; agents?: string[] }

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

/** `held`: its work is done for now, and it waits for something. */
export type CardState = StepState | 'held'
export type Who = { icon: 'ai' | 'person'; name: string }
export type CardLog = {
  /** The id of the agent whose log opens. */
  agent: string
  /** `1 min so far`, or `6 min` once it ended. */
  time?: string
  /** The marker of the session that started it, while the board has that session. */
  terminal?: string
}
/** One agent or one act on the path. */
export type FlowCard = {
  /** Unique in the flow. It stays when the state changes and when the card joins the stack. */
  key: string
  label: string
  who: Who
  state: CardState
  /** A few plain words for the user. For `skipped`: only the reason, or '' when it isn't known. */
  detail: string
  log?: CardLog
  /** Orders the stack. */
  endedAt?: number
  /** `you` because a PR waits on the user's merge. */
  waitsOnPr?: true
  /** The marker of the session that needs the user. Only `settleCards` sets it. */
  terminal?: string
}
/** One place on the path, from left to right. */
export type FlowSlot = { key: string; cards: FlowCard[] }
/** Work that goes back between two slots. `rest`: its words at rest. `active`: its words while work goes back now. */
export type FlowBack = { from: string; to: string; rest: string; active?: string }
export type CardFlow = { slots: FlowSlot[]; back?: FlowBack }

const began = (c: FlowCard) => c.state !== 'wait' && c.state !== 'held' && c.state !== 'skipped'
const stopsAt = (c: FlowCard) => c.state === 'you' || c.state === 'blocked'

/** The done cards of a slot as a stack, the last to finish first, when there are two or more. `cards`: all others. */
export function slotParts(slot: FlowSlot): { stack: FlowCard[]; cards: FlowCard[] } {
  const done = slot.cards.filter((c) => c.state === 'done')
  if (done.length < 2) return { stack: [], cards: slot.cards }
  // The sort keeps the order of equal cards, so the reverse puts the later one above.
  const stack = done.reverse().sort((a, b) => (b.endedAt ?? 0) - (a.endedAt ?? 0))
  return { stack, cards: slot.cards.filter((c) => c.state !== 'done') }
}

/** Whether the run got to a slot, so the arrow into it is bright: a card of it, or of a later one, began or is held. */
export const isReached = (flow: CardFlow, slot: number): boolean => flow.slots.slice(slot).some((s) => s.cards.some((c) => began(c) || c.state === 'held'))

/**
 * The card where the run is. First match: a card that needs the user or is blocked (one with a PR to merge comes after the
 * others), a live one, the first waiting or held one after the last that began, and the last one that isn't skipped.
 */
export function currentCard(flow: CardFlow): FlowCard | undefined {
  const cards = flow.slots.flatMap((s) => s.cards)
  const last = cards.findLastIndex(began)
  return (
    cards.find((c) => stopsAt(c) && !c.waitsOnPr) ??
    cards.find(stopsAt) ??
    cards.find((c) => c.state === 'live') ??
    cards.find((c, i) => i > last && (c.state === 'wait' || c.state === 'held')) ??
    cards.findLast((c) => c.state !== 'skipped')
  )
}

/**
 * Makes the cards of a translator agree with the state of the run, so a run that works always has a live card, also between
 * two agents, and one that needs the user always shows where. `session`: the one that waits for the user, if any.
 */
export function settleCards(flow: CardFlow, state: StepsState, session?: WaitingSession): CardFlow {
  const change = cardChange(flow, state, session)
  const settled: CardFlow = { ...flow, slots: flow.slots.map((slot) => ({ ...slot, cards: slot.cards.map((c) => change(c) ?? c) })) }
  if (state === 'idle' && flow.back) settled.back = { from: flow.back.from, to: flow.back.to, rest: flow.back.rest }
  return settled
}

/** The card in its new state. What a PR put on it goes. */
const cardAs = ({ key, label, who, log }: FlowCard, state: CardState, detail: string, terminal?: string): FlowCard => ({
  key,
  label,
  who,
  state,
  detail,
  ...(log === undefined ? {} : { log }),
  ...(terminal === undefined ? {} : { terminal }),
})

type CardChange = (c: FlowCard) => FlowCard | undefined

/** What the state of the run changes on each card, and nothing for a card that stays as it is. */
function cardChange(flow: CardFlow, state: StepsState, session: WaitingSession | undefined): CardChange {
  // Nothing works in an idle run: a card that still says so can't be read.
  if (state === 'idle') return (c) => (c.state === 'live' ? cardAs(c, 'unknown', c.detail) : undefined)
  const cards = flow.slots.flatMap((s) => s.cards)
  const current = cardToSettle(flow)
  const onCurrent = (to: (c: FlowCard) => FlowCard): CardChange => (c) => (c.key === current?.key ? to(c) : undefined)
  if (state === 'running') {
    if (cards.some((c) => c.state === 'live')) return () => undefined
    return onCurrent((c) => cardAs(c, 'live', c.state === 'wait' || c.state === 'held' ? PREPARES : c.state === 'done' ? FINISHES : WORKS))
  }
  if (session?.is === 'asking') {
    const you = (c: FlowCard) => cardAs(c, 'you', session.says, session.marker)
    const asking = askingAgents(cards, session)
    return asking.length > 0 ? (c) => (asking.includes(c) ? you(c) : undefined) : onCurrent(you)
  }
  if (!cards.some(stopsAt)) return onCurrent((c) => (state === 'blocked' ? cardAs(c, 'blocked', HELD) : cardAs(c, 'you', session?.says ?? NEEDS_YOU, session?.marker)))
  // The card that the stop left waiting for the user, and not one whose PR waits.
  return onCurrent((c) => (session && c.state === 'you' && !c.waitsOnPr ? cardAs(c, 'you', session.says, session.marker) : c))
}

/** The current card, where one whose PR waits counts as done: whatever else the run needs has another card. */
const cardToSettle = (flow: CardFlow): FlowCard | undefined =>
  currentCard({ slots: flow.slots.map((s) => ({ ...s, cards: s.cards.map((c) => (c.waitsOnPr ? { ...c, state: 'done' as const, waitsOnPr: undefined } : c)) })) })

/** The cards of the agents that ask. When the session doesn't say which, or no card has it: all that work for that session. */
function askingAgents(cards: readonly FlowCard[], session: WaitingSession): FlowCard[] {
  const named = cards.filter((c) => c.log && session.agents?.includes(c.log.agent) && c.state !== 'done' && c.state !== 'skipped')
  if (named.length > 0) return named
  return cards.filter((c) => c.state === 'live' && c.log && (c.log.terminal ?? session.marker) === session.marker)
}
