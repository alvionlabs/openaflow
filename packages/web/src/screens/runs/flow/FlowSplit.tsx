import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { X } from 'lucide-react'
import { Button } from '../../../components/ui/Button.tsx'
import { cn } from '../../../components/ui/cn.ts'
import type { Slide } from './canvas/FlowCanvas.tsx'
import { flowWidth, type FlowShare } from './flow-share.ts'
import { SplitHandle } from './SplitHandle.tsx'

type Props = {
  open: boolean
  /** The height of the canvas: the panel beside it has the same. */
  height: number
  /** A drag changes that height. */
  resizing: boolean
  /** How much of the width the flow takes beside the panel. */
  share: FlowShare
  /** The flow. `slide`: the width that the split last gave it. */
  flow: (slide: Slide | undefined) => ReactNode
  /** A line over the title, such as the way back. */
  before?: ReactNode
  /** The panel's title, beside Close. None: a live terminal, which takes the whole height, with Close over its corner. */
  title: ReactNode
  closeLabel: string
  /**
   * The content, also while the panel closes. `hold`: its box moves, so a terminal must wait with its new size. `reveal`: the
   * content has its size now, so the page scrolls to it. None: it shows elsewhere, or it is gone.
   */
  panel: ((hold: boolean, reveal: () => void) => ReactNode) | undefined
  /**
   * What opened the content: each new one takes the focus at `[data-takes-focus]` and is scrolled to, and Escape closes it.
   * None: a terminal, which does this itself, and Escape is its own.
   */
  ask?: object | undefined
  onClose: () => void
  /** The panel closed by itself, with the focus in it. */
  onLost: () => void
}

/** `@3xl/main`, from which the panel is beside the flow, since the split is as wide as the main column. Under it, the panel is under the flow. */
const BESIDE_FROM = 768
/**
 * The flow beside the panel: its share of the split, 320 px at least, and at most what leaves the panel 432 px and the gap.
 * The two classes and `flowWidth` in flow-share.ts say the same.
 */
const FLOW_CLASS = '@3xl/main:w-[clamp(20rem,var(--flow-share),calc(100%-28rem))]'
const PANEL_CLASS = '@3xl/main:w-[calc(100%-clamp(20rem,var(--flow-share),calc(100%-28rem))-1rem)]'

const moveClass = 'motion-safe:duration-200 motion-safe:ease-in-out'

/** The title of a log or a list. */
export function PanelTitle({ takesFocus, count, children, line }: { takesFocus: boolean; count?: number; children: ReactNode; line?: string }) {
  return (
    <div className="grid min-w-0 gap-0.5">
      <h2 tabIndex={-1} data-takes-focus={takesFocus ? '' : undefined} className="flex items-center gap-2 text-sm font-medium outline-none">
        {children}
        {count !== undefined && <span className="min-w-5.5 rounded-full bg-border px-1.5 text-center font-mono text-xs/5">{count}</span>}
      </h2>
      {line && <p className="text-[0.8125rem] wrap-anywhere text-muted-foreground">{line}</p>}
    </div>
  )
}

const isStill = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches

/**
 * The flow, and the side panel beside it. The panel has its last width from the start, and comes in from the
 * right as the flow gets narrow. In a narrow column it comes in under the flow. A press during the move turns it around:
 * CSS transitions go on from where they are. The first draw never moves.
 */
export function FlowSplit({ open, height, resizing, share, flow, before, title, closeLabel, panel, ask, onClose, onLost }: Props) {
  const boxRef = useRef<HTMLDivElement>(null)
  const flowRef = useRef<HTMLDivElement>(null)
  const panelRef = useRef<HTMLElement>(null)
  const titleId = useId()
  // `at`: where the split is, or where it goes.
  const [{ at, moving }, setMove] = useState({ at: open, moving: false })
  if (at !== open) setMove({ at: open, moving: true })
  const [to, setTo] = useState<number | undefined>()

  // What the first draw has is open since before, such as on the way back from another screen: it takes no focus.
  const [first] = useState(() => ask)
  const isNew = at && ask !== undefined && ask !== first
  const hadAsk = useRef(false)
  useLayoutEffect(() => {
    if (isNew) panelRef.current?.querySelector<HTMLElement>('[data-takes-focus]')?.focus({ preventScroll: true })
    // The link to the terminal left with its log. A terminal takes the focus later, and one that ended never does.
    else if (at && !ask && hadAsk.current && document.activeElement === document.body) panelRef.current?.focus({ preventScroll: true })
    hadAsk.current = ask !== undefined
  }, [at, isNew, ask])
  const width = () => boxRef.current?.getBoundingClientRect().width ?? 0
  // The page scrolls only as far as the panel needs, once it has its size.
  const reveal = () => {
    if (isNew && !moving) panelRef.current?.scrollIntoView?.({ block: 'nearest', behavior: isStill() ? 'instant' : 'smooth' })
  }
  useEffect(reveal, [isNew, ask, moving])

  useLayoutEffect(() => {
    if (!moving) return
    // Close moves the focus first, so here the content went by itself.
    if (!at && panelRef.current?.contains(document.activeElement)) onLost()
    const split = width()
    setTo(split < BESIDE_FROM ? undefined : at ? flowWidth(split, share.share) : split)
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

  const close = (variant: 'ghost' | 'outline') => (
    <Button variant={variant} size="icon-sm" aria-label={closeLabel} title={closeLabel} onClick={onClose}>
      <X />
    </Button>
  )
  return (
    <div
      ref={boxRef}
      style={{ '--flow-share': `${share.share}%` } as CSSProperties}
      className={cn('min-w-0 @3xl/main:flex @3xl/main:items-start', moving && 'overflow-x-clip')}
      onKeyDown={(e) => {
        if (e.key === 'Escape' && open && ask) onClose()
      }}
    >
      <div ref={flowRef} className={cn('w-full shrink-0 transition-none', at && FLOW_CLASS, moving && 'motion-safe:transition-[width]', moving && moveClass)}>
        {flow(to === undefined ? undefined : { to, on: moving })}
      </div>
      {(at || moving) && (
        <section
          ref={panelRef}
          // A press on its text keeps the focus inside.
          tabIndex={-1}
          {...(title ? { 'aria-labelledby': titleId } : { 'aria-label': 'Terminal' })}
          data-slot="flow-split"
          style={{ '--split-height': `${height}px` } as CSSProperties}
          className={cn(
            'relative grid min-w-0 grid-cols-1 grid-rows-[1fr] transition-none outline-none @3xl/main:ml-4 @3xl/main:h-(--split-height) @3xl/main:shrink-0',
            PANEL_CLASS,
            !at && '@max-3xl/main:grid-rows-[0fr]',
            moving && 'motion-safe:transition-[grid-template-rows] @max-3xl/main:starting:grid-rows-[0fr]',
            moving && moveClass,
          )}
        >
          {at && !moving && <SplitHandle share={share.share} onResize={share.onResize} onCommit={share.onCommit} splitWidth={width} />}
          <div className={cn('flex min-h-0 min-w-0 flex-col gap-2 pt-4 @3xl/main:pt-0', moving && 'overflow-clip')}>
            {title ? (
              <div className={cn('flex min-w-0 justify-between gap-3', ask ? 'items-start' : 'items-center')}>
                <div className="grid min-w-0 justify-items-start gap-1">
                  {before}
                  <div id={titleId} className="max-w-full min-w-0">
                    {title}
                  </div>
                </div>
                {close('ghost')}
              </div>
            ) : (
              // Left of the terminal's scroll bar.
              <div className="absolute top-6 right-5 z-10 @3xl/main:top-2">{close('outline')}</div>
            )}
            {panel?.(moving || resizing || share.moving, reveal)}
          </div>
        </section>
      )}
    </div>
  )
}
