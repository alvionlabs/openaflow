import type { ReactNode } from 'react'
import { cn } from './ui/cn.ts'

/** However many cards there are, at most this many show behind the front one. */
const MOST = 2

type Props = {
  /** The cards in the stack, with the front one. Under two, nothing shows behind it. */
  count: number
  /** How far each layer steps down and to the right, in px. */
  step: number
  /** The corners, the border, and the fill of a layer: the same as the front card's. */
  layerClass: string
  className?: string | undefined
  /** The front card. It must be positioned, such as `relative`, to paint over the layers. */
  children: ReactNode
}

/**
 * A card with the edges of others behind it, for things that wait or are finished. The layers are empty, and screen readers
 * skip them, so the front card must say the number. They follow its size, and the front card gives up their room: the stack
 * is as wide as its place.
 */
export function StackLayers({ count, step, layerClass, className, children }: Props) {
  const layers = Math.min(Math.max(count - 1, 0), MOST)
  const room = layers * step
  return (
    <div className={cn('relative isolate', className)} style={room > 0 ? { paddingRight: room, paddingBottom: room } : undefined}>
      {/* The last one first, so each paints over the one behind it. */}
      {Array.from({ length: layers }, (_, i) => {
        const start = room - i * step
        const end = i * step
        return <span key={i} data-slot="stack-layer" aria-hidden="true" className={cn('pointer-events-none absolute border', layerClass)} style={{ top: start, left: start, right: end, bottom: end }} />
      })}
      {children}
    </div>
  )
}
