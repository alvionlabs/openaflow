// The general cards of a run: what the run page draws, whatever kind of work the run does. A translator reads the files
// and agents of one way of working and gives these. `settleCards` then makes them agree with the state of the run.
// Pure and plain data, so cards can be saved. Nothing here knows any way of working: test/general-steps.test.ts checks it.

/**
 * `wait`: nothing of it has begun, and it means only that. `live`: Claude works on it, or prepares it. `you`: it
 * needs the user. `done`: data proves it. `skipped`: it will not run. `unknown`: it began or should have ended, and the
 * result can't be read.
 */
export type StepState = 'done' | 'live' | 'wait' | 'you' | 'blocked' | 'unknown' | 'skipped'

/** The state of a run that has cards. */
export type StepsState = 'blocked' | 'needs-you' | 'running' | 'idle'
/**
 * The session that waits for the user: it asks, or its turn stopped. `says`: why, in a few words on the card. `agents`: the
 * ids of the agents that ask, when known.
 */
export type WaitingSession = { marker: string; is: 'asking' | 'stopped'; says: string; agents?: string[] }

/** What a live card says when no more is known. */
export const PREPARES = 'Claude prepares this step'
export const WORKS = 'Claude works on it'
export const FINISHES = 'Claude finishes up'
const HELD = "can't go on"
const NEEDS_YOU = 'waits for you'

/**
 * `held`: its work is done for now, and it waits for something. `idle`: it is open and nothing works on it now, so it isn't
 * done. Never in a saved flow: a run that ended has nothing open.
 */
export type CardState = StepState | 'held' | 'idle'
export type Who = { icon: 'claude' | 'person'; name: string }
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
  /** What still runs in the background, in a few words. It is no state: the card can be done. */
  still?: string
  log?: CardLog
  /** Orders the stack. */
  endedAt?: number
  /** `you` because a PR waits on the user's merge. */
  waitsOnPr?: true
  /** `you` for what `detail` says, so the words of a stopped session don't take its place. */
  ownReason?: true
  /** The marker of the session that needs the user. Only `settleCards` sets it. */
  terminal?: string
}
/**
 * One place on the path, from left to right. `stackSays`: what is true of all its finished cards together, such as a check
 * that they passed. Its stack shows it in place of the detail of the card on top. Only on proof.
 */
export type FlowSlot = { key: string; cards: FlowCard[]; stackSays?: string }
/** Work that goes back between two slots. `rest`: its words at rest. `active`: its words while work goes back now. */
export type FlowBack = { from: string; to: string; rest: string; active?: string }
export type CardFlow = { slots: FlowSlot[]; back?: FlowBack }

/**
 * What went back between two steps so far. `times`: how many times, the current one too. `is`, of the last time: the fixes
 * are `needed` and work goes back now, they are `made`, or it is `dropped`: nothing goes back now, and nothing shows that
 * they were made. `fixes`: how many, when known.
 */
export type SentBack = { times: number; is?: 'needed' | 'made' | 'dropped'; fixes?: number | undefined }

const ORDINALS = new Intl.PluralRules('en', { type: 'ordinal' })
const nth = (n: number) => `${n}${{ zero: 'th', one: 'st', two: 'nd', few: 'rd', many: 'th', other: 'th' }[ORDINALS.select(n)]}`

/** The one arrow between two steps, however often work goes back. It counts from the second time on. */
export function sentBack(from: string, to: string, { times, is, fixes = 0 }: SentBack): FlowBack {
  if (times === 0) return { from, to, rest: 'fixes, if needed' }
  const count = fixes === 0 ? 'fixes' : fixes === 1 ? '1 fix' : `${fixes} fixes`
  const words = `${count} ${is === 'made' ? 'made' : 'needed'}${times > 1 ? ` · ${nth(times)} time` : ''}`
  return { from, to, rest: words, ...(is === 'needed' ? { active: words } : {}) }
}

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

/** Puts what still runs on the card where the run is. For cards that are settled, since that can move the run. */
export function withStill(flow: CardFlow, still: string | undefined): CardFlow {
  const current = still === undefined ? undefined : currentCard(flow)
  if (still === undefined || !current) return flow
  return { ...flow, slots: flow.slots.map((slot) => ({ ...slot, cards: slot.cards.map((c) => (c === current ? { ...c, still } : c)) })) }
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
    // What the user did stays on its card, such as a merge: Claude's work after it doesn't take that back.
    if (cards.some((c) => c.state === 'live')) return () => undefined
    return onCurrent((c) => cardAs(c, 'live', c.state === 'wait' || c.state === 'held' ? PREPARES : c.state !== 'done' ? WORKS : c.who.icon === 'person' ? c.detail : FINISHES))
  }
  if (session?.is === 'asking') {
    const you = (c: FlowCard) => cardAs(c, 'you', session.says, session.marker)
    const asking = askingAgents(cards, session)
    return asking.length > 0 ? (c) => (asking.includes(c) ? you(c) : undefined) : onCurrent(you)
  }
  if (!cards.some(stopsAt)) return onCurrent((c) => (state === 'blocked' ? cardAs(c, 'blocked', HELD) : cardAs(c, 'you', session?.says ?? NEEDS_YOU, session?.marker)))
  // The card that the stop left waiting for the user, and not one whose PR waits.
  return onCurrent((c) => (session && c.state === 'you' && !c.waitsOnPr ? cardAs(c, 'you', c.ownReason ? c.detail : session.says, session.marker) : c))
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
