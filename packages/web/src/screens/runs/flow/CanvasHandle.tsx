import { useRef, type KeyboardEvent, type PointerEvent } from 'react'
import { HEIGHT_DEFAULT, HEIGHT_MAX, HEIGHT_MIN, dragHeight, keyHeight, type CanvasHeight } from './canvas-height.ts'

/**
 * The drag handle on the bottom edge of the canvas that `controls` names: a horizontal separator. Drag it, press Up or
 * Down, or Home or a double-click to reset. The height rules are in canvas-height.ts; this only wires the events, as
 * the sidebar's handle does.
 *
 * An 8 px strip on the canvas's border and below it, so it covers no part of the canvas. Its 2 px line shows on hover,
 * on focus, and during a drag. The handle captures the pointer, so a drag goes on outside the window.
 */
export function CanvasHandle({ height, onResize, onCommit, controls }: Omit<CanvasHeight, 'moving'> & { controls: string }) {
  const drag = useRef<{ from: number; start: number; height: number } | undefined>(undefined)

  const end = (e: PointerEvent<HTMLDivElement>) => {
    const d = drag.current
    if (!d) return
    drag.current = undefined
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId)
    onCommit(d.height)
  }

  return (
    <div
      className="absolute inset-x-0 top-full -mt-px h-2 cursor-row-resize touch-none select-none after:absolute after:inset-x-2 after:top-0 after:h-0.5 after:transition-colors after:content-[''] hover:after:bg-ring focus-visible:outline-offset-0 focus-visible:after:bg-ring active:after:bg-ring"
      role="separator"
      aria-orientation="horizontal"
      aria-label="Resize the run flow canvas"
      aria-controls={controls}
      aria-valuenow={height}
      aria-valuemin={HEIGHT_MIN}
      aria-valuemax={HEIGHT_MAX}
      tabIndex={0}
      onPointerDown={(e) => {
        if (e.button !== 0) return
        e.preventDefault()
        e.currentTarget.setPointerCapture(e.pointerId)
        drag.current = { from: e.clientY, start: height, height }
      }}
      onPointerMove={(e) => {
        const d = drag.current
        if (!d) return
        d.height = dragHeight(d.start, e.clientY - d.from)
        onResize(d.height)
      }}
      onPointerUp={end}
      onPointerCancel={end}
      onLostPointerCapture={end}
      onDoubleClick={() => onCommit(HEIGHT_DEFAULT)}
      onKeyDown={(e: KeyboardEvent<HTMLDivElement>) => {
        const next = keyHeight(height, e.key)
        if (next === undefined) return
        e.preventDefault()
        onCommit(next)
      }}
    />
  )
}
