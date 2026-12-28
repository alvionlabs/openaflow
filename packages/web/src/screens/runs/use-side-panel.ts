import { useCallback, useEffect, useState } from 'react'
import type { CardFlow, CardLog, FlowCard } from '@openaflow/model'
import { onTabRequest } from '../../open-tab.ts'
import { isOnStack, listOf, stackId, type Press } from './flow/card-view.ts'

/** `from`: the slot whose list has the row that opened this log. `row`: the row of the log that the user comes back from. */
type Ask = { runKey: string } & ({ kind: 'log'; card: string; from?: string } | { kind: 'list'; slot: string; row?: string })

/** The log or the list in the side panel. `ask`: a new object each time one opens. `opened`: the card or the stack it belongs to. */
export type SideShown = { ask: object; opened: string } & (
  | { kind: 'log'; card: FlowCard; log: CardLog; back?: string }
  | { kind: 'list'; slot: string; cards: FlowCard[]; row?: string }
)

export type SidePanel = {
  shown: SideShown | undefined
  openLog: (card: string, from?: string) => void
  openList: (slot: string, row?: string) => void
  close: () => void
}

/**
 * The log or the list beside the flow, until the user leaves the run (`runKey`). It follows its card or its stack through each
 * Board, and closes for good once that is gone. The terminal in the same place is the page's own (`useAskedSession`).
 */
export function useSidePanel(runKey: string, flow: CardFlow): SidePanel {
  const [ask, setAsk] = useState<Ask | undefined>()
  const shown = ask?.runKey === runKey ? find(flow, ask) : undefined
  const isGone = ask !== undefined && shown === undefined
  useEffect(() => {
    if (isGone) setAsk(undefined)
  }, [isGone])
  // A started New session shows its terminal there.
  useEffect(() => onTabRequest(() => setAsk(undefined)), [])
  const openLog = useCallback((card: string, from?: string) => setAsk({ runKey, kind: 'log', card, ...(from === undefined ? {} : { from }) }), [runKey])
  const openList = useCallback((slot: string, row?: string) => setAsk({ runKey, kind: 'list', slot, ...(row === undefined ? {} : { row }) }), [runKey])
  const close = useCallback(() => setAsk(undefined), [])
  return { shown, openLog, openList, close }
}

function find(flow: CardFlow, ask: Ask): SideShown | undefined {
  if (ask.kind === 'list') {
    const cards = listOf(flow, ask.slot)
    const [first] = cards
    // One card left is no stack, so it is the card itself.
    return first && { ask, opened: cards.length > 1 ? stackId(ask.slot) : first.key, kind: 'list', slot: ask.slot, cards, ...(ask.row === undefined ? {} : { row: ask.row }) }
  }
  const card = flow.slots.flatMap((s) => s.cards).find((c) => c.key === ask.card)
  if (!card?.log) return undefined
  return { ask, opened: card.key, kind: 'log', card, log: card.log, ...(ask.from !== undefined && listOf(flow, ask.from).length > 0 ? { back: ask.from } : {}) }
}

/**
 * Whether a press closes the panel, since it is on the card or the stack that opened it. A card that asks by now opens its
 * terminal, and the stack that a card joined by itself opens its list.
 */
export function closesSide(flow: CardFlow, shown: SideShown, press: Press): boolean {
  if (shown.kind === 'list') return press.kind === 'list' && press.slot === shown.slot
  if (press.kind === 'log') return press.card === shown.card.key
  return press.kind === 'list' && press.slot === shown.back && isOnStack(flow, shown.card.key)
}
