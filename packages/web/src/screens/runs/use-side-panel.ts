import { useCallback, useEffect, useState } from 'react'
import type { CardFlow, FlowCard } from '@openaflow/model'
import { onTabRequest } from '../../open-tab.ts'
import { listOf, stackId } from './flow/card-view.ts'

type Ask = { runKey: string; slot: string }

/** The list in the side panel. `ask`: a new object each time one opens. `opened`: the stack it belongs to, or the last card of it. */
export type ListShown = { ask: object; opened: string; slot: string; cards: FlowCard[] }

export type SidePanel = {
  shown: ListShown | undefined
  openList: (slot: string) => void
  close: () => void
}

/**
 * The list of a stack beside the flow, until the user leaves the run (`runKey`). It follows its stack through each Board, and
 * closes for good once that is gone. The terminal in the same place is the page's own (`useAskedSession`).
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
  const openList = useCallback((slot: string) => setAsk({ runKey, slot }), [runKey])
  const close = useCallback(() => setAsk(undefined), [])
  return { shown, openList, close }
}

function find(flow: CardFlow, ask: Ask): ListShown | undefined {
  const { slot } = ask
  const cards = listOf(flow, slot)
  const [first] = cards
  // One card left is no stack, so it is the card itself.
  return first && { ask, opened: cards.length > 1 ? stackId(slot) : first.key, slot, cards }
}
