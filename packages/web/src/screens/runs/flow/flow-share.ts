// How much of the split the run flow takes beside the side panel: one share for all runs, set by dragging the handle
// between them or with the keys, and remembered per browser. A share, so it fits every window.

import { useState } from 'react'

/** The narrowest flow, in px: a card, and a bit of its neighbors. */
const FLOW_MIN = 320
/** The narrowest side panel, in px. With the flow's and the gap, it is the 768 px from which the two are side by side. */
const PANEL_MIN = 432
const GAP = 16
/** Gives a terminal about 80 columns in the widest page, which Claude's screens are made for. */
export const SHARE_DEFAULT = 40
/** One Left or Right key press, in px. */
const STEP = 16
export const SHARE_KEY = 'openaflow-flow-share'

type Storage = Pick<globalThis.Storage, 'getItem' | 'setItem' | 'removeItem'> | null | undefined

/** The flow's width in a split of `split` px. The classes in FlowSplit.tsx say the same. */
export const flowWidth = (split: number, share: number): number => Math.max(FLOW_MIN, Math.min(split - GAP - PANEL_MIN, (split * share) / 100))

/** The share that gives the flow `width` px, or the nearest width that leaves both sides readable. */
export const shareOf = (split: number, width: number): number => (split > 0 ? (flowWidth(split, (width / split) * 100) / split) * 100 : SHARE_DEFAULT)

/** The share after a key press on the handle: Left and Right step from what shows, Home resets; undefined for any other key. */
export function keyShare(split: number, share: number, key: string): number | undefined {
  if (key === 'ArrowLeft') return shareOf(split, flowWidth(split, share) - STEP)
  if (key === 'ArrowRight') return shareOf(split, flowWidth(split, share) + STEP)
  if (key === 'Home') return SHARE_DEFAULT
  return undefined
}

/** The stored share. Nothing stored, a value that is no share, or a storage that throws: the default. */
export function readShare(storage: Storage): number {
  try {
    const value = storage?.getItem(SHARE_KEY)?.trim()
    const share = value && /^\d+(\.\d+)?$/.test(value) ? Number(value) : SHARE_DEFAULT
    return share > 0 && share < 100 ? share : SHARE_DEFAULT
  } catch {
    return SHARE_DEFAULT
  }
}

/** A storage that refuses is ignored: the share still holds for this page view. */
export function saveShare(storage: Storage, share: number): void {
  try {
    storage?.setItem(SHARE_KEY, String(Math.round(share * 100) / 100))
  } catch {
    // Not remembered, nothing more.
  }
}

export type FlowShare = {
  share: number
  /** A drag of the handle is on. */
  moving: boolean
  /** Each new share while dragging. */
  onResize: (share: number) => void
  /** The share to remember: at the end of a drag, after a key press, or on a reset. */
  onCommit: (share: number) => void
}

/** The share for this page view. */
export function useFlowShare(storage: Storage): FlowShare {
  const [share, setShare] = useState(() => readShare(storage))
  const [moving, setMoving] = useState(false)
  const onResize = (next: number) => {
    setShare(next)
    setMoving(true)
  }
  const onCommit = (next: number) => {
    setShare(next)
    setMoving(false)
    saveShare(storage, next)
  }
  return { share, moving, onResize, onCommit }
}
