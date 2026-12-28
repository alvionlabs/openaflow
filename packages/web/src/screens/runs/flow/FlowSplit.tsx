import { useId, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { X } from 'lucide-react'
import { Button } from '../../../components/ui/Button.tsx'
import { cn } from '../../../components/ui/cn.ts'
import type { Slide } from './canvas/FlowCanvas.tsx'

type Props = {
  open: boolean
  /** The height of the canvas: the terminal beside it has the same. */
  height: number
  /** A drag changes that height. */
  resizing: boolean
  /** The flow. `slide`: the width that the split last gave it. */
  flow: (slide: Slide | undefined) => ReactNode
  /** The line over the terminal, beside Close. */
  title: ReactNode
  /** The terminal. `hold`: its box moves, so it must wait with its new size. None: it shows elsewhere, or its session is gone. */
  panel: ((hold: boolean) => ReactNode) | undefined
  onClose: () => void
}

/** `@3xl/main`, from which the terminal is beside the flow, since the split is as wide as the main column. Under it, the terminal is under the flow. */
const BESIDE_FROM = 768
/** The flow beside the terminal, in px: `w-80`. */
const FLOW_WIDTH = 320

const moveClass = 'motion-safe:duration-200 motion-safe:ease-in-out'

/**
 * The flow, and the terminal of a step beside it. The terminal has its last width from the start, and comes in from the
 * right as the flow gets narrow. In a narrow column it comes in under the flow. A press during the move turns it around:
 * CSS transitions go on from where they are. The first draw never moves.
 */
export function FlowSplit({ open, height, resizing, flow, title, panel, onClose }: Props) {
  const boxRef = useRef<HTMLDivElement>(null)
  const flowRef = useRef<HTMLDivElement>(null)
  const panelRef = useRef<HTMLElement>(null)
  const titleId = useId()
  // `at`: where the split is, or where it goes.
  const [{ at, moving }, setMove] = useState({ at: open, moving: false })
  if (at !== open) setMove({ at: open, moving: true })
  const [to, setTo] = useState<number | undefined>()

  useLayoutEffect(() => {
    if (!moving) return
    const width = boxRef.current?.getBoundingClientRect().width ?? 0
    setTo(width < BESIDE_FROM ? undefined : at ? FLOW_WIDTH : width)
    let live = true
    const rest = () => live && setMove({ at, moving: false })
    // Its own transitions, never an animation inside it. None with reduced motion: everything changes at once.
    const moves = [flowRef.current, panelRef.current].flatMap((el) => el?.getAnimations?.() ?? [])
    if (moves.length === 0) rest()
    // One that a turn cancels rejects. The turn has its own.
    else void Promise.all(moves.map((m) => m.finished)).then(rest, () => {})
    return () => {
      live = false
    }
  }, [at, moving])

  return (
    <div ref={boxRef} className={cn('min-w-0 @3xl/main:flex @3xl/main:items-start', moving && 'overflow-x-clip')}>
      <div ref={flowRef} className={cn('w-full shrink-0 transition-none', at && '@3xl/main:w-80', moving && 'motion-safe:transition-[width]', moving && moveClass)}>
        {flow(to === undefined ? undefined : { to, on: moving })}
      </div>
      {(at || moving) && (
        <section
          ref={panelRef}
          aria-labelledby={titleId}
          data-slot="flow-split"
          style={{ '--split-height': `${height}px` } as CSSProperties}
          className={cn(
            'grid min-w-0 grid-cols-1 grid-rows-[1fr] transition-none @3xl/main:ml-4 @3xl/main:h-(--split-height) @3xl/main:w-[calc(100%-21rem)] @3xl/main:shrink-0',
            !at && '@max-3xl/main:grid-rows-[0fr]',
            moving && 'motion-safe:transition-[grid-template-rows] @max-3xl/main:starting:grid-rows-[0fr]',
            moving && moveClass,
          )}
        >
          <div className={cn('flex min-h-0 min-w-0 flex-col gap-2 pt-4 @3xl/main:pt-0', moving && 'overflow-clip')}>
            <div className="flex min-w-0 items-center justify-between gap-3">
              <div id={titleId} className="min-w-0">
                {title}
              </div>
              <Button variant="ghost" size="icon-sm" aria-label="Close the terminal" title="Close the terminal" onClick={onClose}>
                <X />
              </Button>
            </div>
            {panel?.(moving || resizing)}
          </div>
        </section>
      )}
    </div>
  )
}
