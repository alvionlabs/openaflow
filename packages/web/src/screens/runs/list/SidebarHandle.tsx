import { useRef, type KeyboardEvent, type PointerEvent } from 'react'
import { SIDE_DEFAULT, SIDE_MAX, SIDE_MIN, dragWidth, keyWidth } from './sidebar-width.ts'

type Props = {
  width: number
  /** Each new width while dragging or on a key press. */
  onResize: (width: number) => void
  /** The width to remember: at the end of a drag, after a key press, or on a reset. */
  onCommit: (width: number) => void
}

/**
 * The drag handle on the sidebar's right edge: a vertical separator. Drag it, press Left or Right, or
 * Home or a double-click to reset. The width rules are in sidebar-width.ts; this only wires the events.
 *
 * An 8 px strip over the sidebar's right border, in the sidebar's own cell, so it stays in view as the page scrolls.
 * Its 2 px line shows on hover, on focus, and during a drag. The handle captures the pointer, so a drag keeps the
 * handle's cursor and selects no text anywhere on the page. Where the sidebar stacks, there is no edge to drag.
 */
export function SidebarHandle({ width, onResize, onCommit }: Props) {
  const drag = useRef<{ left: number; width: number } | undefined>(undefined)

  const end = (e: PointerEvent<HTMLDivElement>) => {
    const d = drag.current
    if (!d) return
    drag.current = undefined
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId)
    onCommit(d.width)
  }

  return (
    <div
      className="sticky top-0 z-1 col-start-1 row-start-1 -mr-1 h-dvh w-2 cursor-col-resize touch-none justify-self-end select-none after:absolute after:inset-y-0 after:left-0.75 after:w-0.5 after:transition-colors after:content-[''] hover:after:bg-ring focus-visible:outline-offset-0 focus-visible:after:bg-ring active:after:bg-ring @max-3xl/app:hidden"
      role="separator"
      aria-orientation="vertical"
      aria-label="Resize the sidebar"
      aria-controls="side"
      aria-valuenow={width}
      aria-valuemin={SIDE_MIN}
      aria-valuemax={SIDE_MAX}
      tabIndex={0}
      onPointerDown={(e) => {
        if (e.button !== 0) return
        e.preventDefault()
        e.currentTarget.setPointerCapture(e.pointerId)
        const left = e.currentTarget.parentElement?.getBoundingClientRect().left ?? 0
        drag.current = { left, width }
      }}
      onPointerMove={(e) => {
        const d = drag.current
        if (!d) return
        d.width = dragWidth(e.clientX, d.left)
        onResize(d.width)
      }}
      onPointerUp={end}
      onPointerCancel={end}
      onLostPointerCapture={end}
      onDoubleClick={() => onCommit(SIDE_DEFAULT)}
      onKeyDown={(e: KeyboardEvent<HTMLDivElement>) => {
        const next = keyWidth(width, e.key)
        if (next === undefined) return
        e.preventDefault()
        onCommit(next)
      }}
    />
  )
}
