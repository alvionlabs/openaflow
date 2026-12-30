import { useRef, type KeyboardEvent, type PointerEvent } from 'react'
import { SHARE_DEFAULT, flowWidth, keyShare, shareOf, type FlowShare } from './flow-share.ts'

type Props = Omit<FlowShare, 'moving'> & {
  /** The width of the whole split now, in px. */
  splitWidth: () => number
}

/**
 * The drag handle in the gap between the flow and the side panel: a vertical separator. Drag it, press Left or Right, or
 * Home or a double-click to reset. The width rules are in flow-share.ts; this only wires the events, as the sidebar's
 * handle does. In a narrow column the panel is under the flow, so there is nothing to drag.
 */
export function SplitHandle({ share, onResize, onCommit, splitWidth }: Props) {
  const drag = useRef<{ from: number; split: number; width: number; share: number } | undefined>(undefined)

  const end = (e: PointerEvent<HTMLDivElement>) => {
    const d = drag.current
    if (!d) return
    drag.current = undefined
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId)
    onCommit(d.share)
  }

  return (
    <div
      className="absolute inset-y-0 -left-3 hidden w-2 cursor-col-resize touch-none select-none after:absolute after:inset-y-2 after:left-0.75 after:w-0.5 after:bg-border after:transition-colors after:content-[''] hover:after:bg-ring focus-visible:outline-offset-0 focus-visible:after:bg-ring active:after:bg-ring @3xl/main:block"
      role="separator"
      aria-orientation="vertical"
      aria-label="Resize the run flow and the panel beside it"
      aria-valuenow={Math.round(share)}
      aria-valuemin={0}
      aria-valuemax={100}
      tabIndex={0}
      onPointerDown={(e) => {
        if (e.button !== 0) return
        e.preventDefault()
        e.currentTarget.setPointerCapture(e.pointerId)
        const split = splitWidth()
        drag.current = { from: e.clientX, split, width: flowWidth(split, share), share }
      }}
      onPointerMove={(e) => {
        const d = drag.current
        if (!d) return
        d.share = shareOf(d.split, d.width + e.clientX - d.from)
        onResize(d.share)
      }}
      onPointerUp={end}
      onPointerCancel={end}
      onLostPointerCapture={end}
      onDoubleClick={() => onCommit(SHARE_DEFAULT)}
      onKeyDown={(e: KeyboardEvent<HTMLDivElement>) => {
        const next = keyShare(splitWidth(), share, e.key)
        if (next === undefined) return
        e.preventDefault()
        onCommit(next)
      }}
    />
  )
}
