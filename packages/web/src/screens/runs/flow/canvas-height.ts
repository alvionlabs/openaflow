// The run flow canvas's height: one for all runs, set by dragging its handle or with the keys, and remembered per
// browser. It works as the sidebar's width does (list/sidebar-width.ts).

import { useState } from 'react'
import { useFlowShare, type FlowShare } from './flow-share.ts'

export const HEIGHT_MIN = 300
export const HEIGHT_MAX = 600
export const HEIGHT_DEFAULT = 500
/** One Up or Down key press. */
const HEIGHT_STEP = 16
export const HEIGHT_KEY = 'openaflow-canvas-height'

type Storage = Pick<globalThis.Storage, 'getItem' | 'setItem' | 'removeItem'> | null | undefined

const clampHeight = (n: number): number => Math.min(HEIGHT_MAX, Math.max(HEIGHT_MIN, Math.round(n)))

/** The stored height, clamped. Nothing stored, a value that isn't a plain number, or a storage that throws: the default. */
export function readHeight(storage: Storage): number {
  try {
    const value = storage?.getItem(HEIGHT_KEY)?.trim()
    return value && /^-?\d+(\.\d+)?$/.test(value) ? clampHeight(Number(value)) : HEIGHT_DEFAULT
  } catch {
    return HEIGHT_DEFAULT
  }
}

/** Stores the clamped height. A storage that refuses is ignored: the height still holds for this page view. */
export function saveHeight(storage: Storage, height: number): void {
  try {
    storage?.setItem(HEIGHT_KEY, String(clampHeight(height)))
  } catch {
    // Not remembered, nothing more.
  }
}

/** The height after a key press on the handle: Up and Down step, Home resets; undefined for any other key. */
export function keyHeight(height: number, key: string): number | undefined {
  if (key === 'ArrowUp') return clampHeight(height - HEIGHT_STEP)
  if (key === 'ArrowDown') return clampHeight(height + HEIGHT_STEP)
  if (key === 'Home') return HEIGHT_DEFAULT
  return undefined
}

/**
 * The height while dragging: the one at the start, and how far the pointer went. Not the pointer's distance from the
 * canvas's top: near the end of a page, a smaller canvas makes the page scroll, and that would move the top too.
 */
export const dragHeight = (start: number, distance: number): number => clampHeight(start + distance)

export type CanvasHeight = {
  height: number
  /** A drag of the handle is on. */
  moving: boolean
  /** Each new height while dragging. */
  onResize: (height: number) => void
  /** The height to remember: at the end of a drag, after a key press, or on a reset. */
  onCommit: (height: number) => void
  /** How much of the width the canvas takes beside the side panel. */
  beside: FlowShare
}

/** The height for this page view. The run screen holds it, so it stays when the run changes. */
export function useCanvasHeight(storage: Storage): CanvasHeight {
  const [height, setHeight] = useState(() => readHeight(storage))
  const [moving, setMoving] = useState(false)
  const beside = useFlowShare(storage)
  const onResize = (next: number) => {
    setHeight(next)
    setMoving(true)
  }
  const onCommit = (next: number) => {
    setHeight(next)
    setMoving(false)
    saveHeight(storage, next)
  }
  return { height, moving, onResize, onCommit, beside }
}
