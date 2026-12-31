// The cards of a run as the page shows them: what a press on one opens, what the canvas draws and joins, the flow summary
// for a narrow main column, and the segments of the progress strip. Pure; CardDiagram and ProgressStrip only render these.

import { currentCard, isReached, slotParts, type CardFlow, type CardState, type FlowCard, type FlowSlot, type RunState } from '@openaflow/model'
import type { CanvasNode } from './canvas/canvas-view.ts'
import type { CanvasEdge } from './canvas/FlowCanvas.tsx'

/** What a press opens: the terminal of a session, or the list of a slot's stack. */
export type Press = { kind: 'terminal'; card: string; session: string } | { kind: 'list'; slot: string }
/** The flow summary. `key`: the card it names. */
export type FlowSummary = Pick<FlowCard, 'key' | 'label' | 'detail' | 'state'> & { word: string }
export type Segment = 'done' | 'current' | 'rest'
/** One box of a slot: a card, or the stack with the card that shows on top. */
export type SlotBox = { id: string; card: FlowCard; stack?: { slot: string; count: number } }

/** The state in a word, for a screen reader. */
export const WORDS: Record<CardState, string> = {
  done: 'done',
  live: 'running',
  wait: 'waiting',
  held: 'on hold',
  idle: 'idle',
  you: 'needs you',
  blocked: 'blocked',
  unknown: 'unknown',
  skipped: 'skipped',
}

/** The color of the folded flow's line, from the run's state. */
export type FlowTone = 'blocked' | 'needs-you' | 'finished'
type ShownState = RunState | 'merged' | 'finished'
/** None while the run runs or is idle. A run that the app can't show asks something of you, as its sign does. */
const TONES: Record<ShownState, FlowTone | undefined> = {
  blocked: 'blocked',
  error: 'blocked',
  'needs-you': 'needs-you',
  unsupported: 'needs-you',
  merged: 'finished',
  finished: 'finished',
  running: undefined,
  idle: undefined,
}
export const flowTone = (state: ShownState | undefined): FlowTone | undefined => (state === undefined ? undefined : TONES[state])

// The ids of what isn't a card on the canvas.
export const stackId = (slot: string): string => `stack ${slot}`
const backgroundId = (slot: string) => `background ${slot}`

/** The detail line. The model gives a skipped card its reason alone, or nothing when it isn't known. */
export const detailOf = ({ state, detail }: FlowCard): string => (state !== 'skipped' ? detail : detail ? `Skipped · ${detail}` : 'Skipped')

/** The session whose terminal each card opens, by the card's key. */
export type CardSessions = ReadonlyMap<string, string>

/**
 * The session of each card, in any state: the one that it waits in, else the one that started its agent, else the run's own.
 * `shows`: the session that the page shows when it is asked for this one, or its own when it is asked for none.
 */
export function cardSessions(flow: CardFlow, shows: (asked?: string) => string | undefined): CardSessions {
  const own = shows()
  const shown = (asked: string | undefined) => (asked !== undefined && shows(asked) === asked ? asked : undefined)
  return new Map(
    flow.slots.flatMap((s) => s.cards).flatMap((c) => {
      const session = shown(c.terminal) ?? shown(c.log?.terminal) ?? own
      return session === undefined ? [] : [[c.key, session] as const]
    }),
  )
}

/** What a press on a box opens: a stack its list, and a card its terminal. A card with no session is no button. */
export function pressOf({ card, stack }: SlotBox, sessions: CardSessions): Press | undefined {
  if (stack) return { kind: 'list', slot: stack.slot }
  const session = sessions.get(card.key)
  return session === undefined ? undefined : { kind: 'terminal', card: card.key, session }
}

/** The first card that needs the user in the terminal of `session`. */
export const cardFor = (flow: CardFlow, session: string): FlowCard | undefined => flow.slots.flatMap((s) => s.cards).find((c) => c.state === 'you' && c.terminal === session)

/**
 * The card that the open terminal of `session` belongs to: the pressed one, also once it needs nothing any more, else the
 * first that needs the user there. A pressed one that now waits in another session is not it.
 */
export function cardOf(flow: CardFlow, session: string, pressed: string | undefined): FlowCard | undefined {
  const card = flow.slots.flatMap((s) => s.cards).find((c) => c.key === pressed)
  return card && (card.terminal ?? session) === session ? card : cardFor(flow, session)
}

/** A slot with no cards has no place on the page. */
export const slotsOf = (flow: CardFlow): FlowSlot[] => flow.slots.filter((s) => s.cards.length > 0)

/** The boxes of a slot, from top to bottom: its stack, then its other cards. */
export function boxesOf(slot: FlowSlot): SlotBox[] {
  const { stack, cards } = slotParts(slot)
  const [top] = stack
  const still = stack.find((c) => c.still !== undefined)?.still
  const shown = top && { ...top, detail: slot.stackSays ?? top.detail, ...(still === undefined ? {} : { still }) }
  return [...(shown ? [{ id: stackId(slot.key), card: shown, stack: { slot: slot.key, count: stack.length } }] : []), ...cards.map((card) => ({ id: card.key, card }))]
}

/** The box that shows `id`, a card or a stack: a card on a stack is where its stack is. Nothing when it is gone. */
export function boxIdOf(flow: CardFlow, id: string | undefined): string | undefined {
  if (id === undefined) return undefined
  for (const slot of flow.slots) {
    const boxes = boxesOf(slot)
    if (boxes.some((b) => b.id === id)) return id
    if (slot.cards.some((c) => c.key === id)) return boxes.find((b) => b.stack)?.id
  }
  return undefined
}

/** The finished cards of a slot, as on its stack, also when only one is left. */
export function listOf(flow: CardFlow, slot: string): FlowCard[] {
  const found = flow.slots.find((s) => s.key === slot)
  if (!found) return []
  const { stack, cards } = slotParts(found)
  return stack.length > 0 ? stack : cards.filter((c) => c.state === 'done')
}

/** What a card says and how long its agent worked. Some cards say the time themselves, so it isn't there twice. */
export function workOf(card: FlowCard): { text: string; time?: string } {
  const text = detailOf(card)
  const time = card.log?.time
  return time === undefined || text.includes(time.replace(' so far', '')) ? { text } : { text, time }
}

/** Around the boxes of a slot. */
const BACKGROUND_PAD = 12

/** The shared background of each slot with two boxes or more, from where the browser put the boxes. */
export function backgrounds(flow: CardFlow, nodes: readonly CanvasNode[]): CanvasNode[] {
  return flow.slots.flatMap((slot) => {
    const ids = new Set(boxesOf(slot).map((b) => b.id))
    const own = nodes.filter((n) => ids.has(n.id))
    if (own.length < 2) return []
    const x = Math.min(...own.map((n) => n.x)) - BACKGROUND_PAD
    const y = Math.min(...own.map((n) => n.y)) - BACKGROUND_PAD
    const right = Math.max(...own.map((n) => n.x + n.width)) + BACKGROUND_PAD
    const bottom = Math.max(...own.map((n) => n.y + n.height)) + BACKGROUND_PAD
    return [{ id: backgroundId(slot.key), x, y, width: right - x, height: bottom - y, isBackground: true }]
  })
}

/** What an arrow meets at a slot: its background, or its only box. */
function endOf(slot: FlowSlot): string {
  const [first, second] = boxesOf(slot)
  return second || !first ? backgroundId(slot.key) : first.id
}

/** The arrow of the work that goes back, when both its slots are on the page. `active`: work goes back now. */
export function backOf(flow: CardFlow): { from: FlowSlot; to: FlowSlot; words: string; active: boolean } | undefined {
  const { back } = flow
  const [from, to] = [back?.from, back?.to].map((key) => slotsOf(flow).find((s) => s.key === key))
  return back && from && to ? { from, to, words: back.active ?? back.rest, active: back.active !== undefined } : undefined
}

/** One arrow between two slots, bright where the run got to, and the one that goes back. */
export function cardEdges(flow: CardFlow): CanvasEdge[] {
  const slots = slotsOf(flow)
  const path = slots.slice(1).map((to, i): CanvasEdge => ({ id: `into ${to.key}`, from: endOf(slots[i]!), to: endOf(to), kind: 'path', bright: isReached({ slots }, i + 1) }))
  const back = backOf(flow)
  return back ? [...path, { id: 'back', from: endOf(back.from), to: endOf(back.to), kind: 'under', words: back.words, active: back.active }] : path
}

/** The flow summary: the current card. */
export function cardSummary(flow: CardFlow): FlowSummary | undefined {
  const card = currentCard(flow)
  return card && { key: card.key, label: card.label, detail: detailOf(card), state: card.state, word: WORDS[card.state] }
}

/**
 * The progress strip: done, current, or rest for each slot, and nothing for a run with fewer than two. A skipped card counts
 * as done once a later slot began. An unknown one never does.
 */
export function cardSegments(flow: CardFlow): Segment[] {
  const slots = slotsOf(flow)
  if (slots.length < 2) return []
  const current = currentCard(flow)
  return slots.map((slot, i): Segment => {
    if (slot.cards.every((c) => c.state === 'done' || (c.state === 'skipped' && isReached({ slots }, i + 1)))) return 'done'
    return slot.cards.some((c) => c === current) ? 'current' : 'rest'
  })
}
