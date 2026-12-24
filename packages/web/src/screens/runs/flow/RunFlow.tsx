import { useCallback, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type RefObject } from 'react'
import type { Stage, StepState } from '@openaflow/model'
import { cva } from 'class-variance-authority'
import { Ban, Check, ChevronDown, Circle, CircleAlert, type LucideIcon } from 'lucide-react'
import { cn } from '../../../components/ui/cn.ts'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '../../../components/ui/Collapsible.tsx'
import { backPath, downPath, headPath, stepPath } from '../../board/geometry.ts'
import { flowEdges, flowStages, flowSummary, type FlowMark, type FlowStage } from './plan-view.ts'
import '../../../theme/plain/connectors.css'

type Props = { stages: Stage[] }

/** A step's mark, as its Lucide icon. The running dot is a filled circle. */
const MARK_ICONS: Record<FlowMark, LucideIcon> = { check: Check, dot: Circle, alert: CircleAlert, blocked: Ban, circle: Circle }

// The mark takes its state's color, on a line as high as the step's label. The running dot breathes.
const markVariants = cva('flex h-5 items-center', {
  variants: {
    state: {
      done: 'text-ready',
      live: 'text-running motion-safe:animate-breathe',
      you: 'text-needs-you',
      blocked: 'text-blocked',
      wait: 'text-faint',
      unknown: 'text-faint',
      skipped: 'text-faint',
    } satisfies Record<StepState, string>,
  },
})

function Mark({ mark, state }: { mark: FlowMark; state: StepState }) {
  const Icon = MARK_ICONS[mark]
  return (
    <span className={markVariants({ state })} aria-hidden="true">
      <Icon className={cn('size-4', mark === 'dot' && 'fill-current')} />
    </span>
  )
}

/** A step's border: its state's color on a highlighted step, else the plain one. */
const borderClass: Partial<Record<StepState, string>> = { live: 'border-running', you: 'border-needs-you', blocked: 'border-blocked' }

/** The narrowest flow that shows whole, in px: `@sm/main`, since the flow is as wide as the main column. */
const WHOLE_FROM = 384

/** The width of the page's own scroll bar: 0 while the page fits its window. */
const scrollBar = () => window.innerWidth - document.documentElement.clientWidth

/**
 * Whether `ref`'s element is wide enough for the whole flow. It counts as wide until the first measure, and always
 * where there is no `ResizeObserver`.
 */
function useWide(ref: RefObject<HTMLElement | null>): boolean {
  const [wide, setWide] = useState(true)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el || typeof ResizeObserver === 'undefined') return
    let now = true
    // The scroll bar when the flow last turned narrow. A folded flow is short, so the page may lose its bar and the flow
    // gain that width. Opening it would bring the bar back and fold it again, without end, so that width doesn't count.
    let barThen = 0
    const measure = (width: number) => {
      // Not laid out: no measure.
      if (width === 0) return
      const bar = scrollBar()
      const next = now ? width >= WHOLE_FROM : width - (bar > 0 ? 0 : barThen) >= WHOLE_FROM
      if (now && !next) barThen = bar
      now = next
      setWide(next)
    }
    // At once, so a narrow page never paints the whole flow first.
    measure(el.getBoundingClientRect().width)
    const observer = new ResizeObserver((entries) => {
      for (const e of entries) measure(e.contentRect.width)
    })
    observer.observe(el)
    return () => observer.disconnect()
  }, [ref])
  return wide
}

/** The run's flow; nothing for a run with no steps. */
export function RunFlow({ stages }: Props) {
  // Stable across renders of the same stages, so drawing the edges doesn't loop.
  const columns = useMemo(() => flowStages(stages), [stages])
  return columns.length === 0 ? null : <FlowFrame columns={columns} />
}

/**
 * The columns in a panel. In a main column of 384 px or more the panel is open, with no flow summary. Below that, the
 * flow summary, a line that names the current step, opens and folds it, and it starts folded. `wide` alone decides
 * which of the two shows. The reader's choice lasts while the run is shown: the caller keys the flow by run, so each run
 * starts folded.
 */
function FlowFrame({ columns }: { columns: FlowStage[] }) {
  const frameRef = useRef<HTMLElement>(null)
  const wide = useWide(frameRef)
  const [chosen, setChosen] = useState(false)
  const open = wide || chosen
  const summary = flowSummary(columns)
  return (
    <Collapsible
      render={<section ref={frameRef} />}
      // Folded, the flow is one line: a tighter gap keeps the Next step card close.
      className={cn('grid min-w-0 gap-3', wide ? 'mb-8' : 'mb-4')}
      aria-label="Run flow"
      open={open}
      onOpenChange={setChosen}
    >
      {!wide && summary && (
        <CollapsibleTrigger className="flex min-h-11 w-full cursor-pointer items-center gap-2 rounded-md border bg-card px-3 py-2 text-left text-sm" data-state={summary.state}>
          <Mark mark={summary.mark} state={summary.state} />
          <span className="min-w-0 flex-auto wrap-anywhere">
            {`${summary.label} · ${summary.detail}`}
            <span className="sr-only">{` (${summary.word}), all steps`}</span>
          </span>
          <ChevronDown className={cn('size-4 shrink-0 text-muted-foreground', open && 'rotate-180')} />
        </CollapsibleTrigger>
      )}
      {/*
        The columns scroll sideways in this box when they don't fit, so it takes focus for the keyboard. It is `relative`
        to hold the steps' screen-reader words, which would widen the page. The 4 px inside is room for the focus rings,
        and the same margin outside keeps the steps on the column's edges.
      */}
      <CollapsibleContent className="relative -m-1 min-w-0 overflow-x-auto p-1" tabIndex={0}>
        <FlowGrid columns={columns} />
      </CollapsibleContent>
    </Collapsible>
  )
}

type DrawnEdge = { key: string; d: string; head: string; walked: boolean; optional: boolean }

/**
 * One grid: a heading row, then row i holds every column's i-th step card. The columns share the rows (subgrid), so the
 * cards in a row share one height. A column is at least 152 px wide, with 32 px between cards both ways for the edges.
 * One path joins the steps in order (down inside a column, across to the next column's first card), measured from the
 * cards on the page and drawn again when they move, like the wave board's edges. The panel mounts it on each opening.
 */
function FlowGrid({ columns }: { columns: FlowStage[] }) {
  const edges = useMemo(() => flowEdges(columns), [columns])
  const rows = Math.max(0, ...columns.map((c) => c.steps.length))
  const gridRef = useRef<HTMLDivElement>(null)
  const cardRefs = useRef(new Map<string, HTMLElement>())
  const [drawn, setDrawn] = useState<DrawnEdge[]>([])
  const [size, setSize] = useState({ w: 0, h: 0 })

  const draw = useCallback(() => {
    const el = gridRef.current
    if (!el) return
    const origin = el.getBoundingClientRect()
    // Not laid out yet: the observer draws once it is.
    if (origin.width === 0) return
    const next: DrawnEdge[] = []
    for (const e of edges) {
      const a = cardRefs.current.get(e.from)?.getBoundingClientRect()
      const b = cardRefs.current.get(e.to)?.getBoundingClientRect()
      if (!a || !b) continue
      const d = e.kind === 'down' ? downPath(a, b, origin) : e.kind === 'back' ? backPath(a, b, origin) : stepPath(a, b, origin)
      const head =
        e.kind === 'down'
          ? headPath((b.left + b.right) / 2 - origin.left, b.top - origin.top, 'down')
          : e.kind === 'back'
            ? headPath(b.right - origin.left, b.top + (b.bottom - b.top) / 3 - origin.top, 'left')
            : headPath(b.left - origin.left, (b.top + b.bottom) / 2 - origin.top, 'right')
      next.push({ key: `${e.from}>${e.to}`, d, head, walked: e.walked, optional: e.optional })
    }
    // Walked edges go last, so they sit on top.
    next.sort((x, y) => Number(x.walked) - Number(y.walked))
    setDrawn(next)
    setSize({ w: origin.width, h: origin.height })
  }, [edges])

  useLayoutEffect(() => {
    draw()
    const el = gridRef.current
    const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(() => draw())
    if (el) observer?.observe(el)
    window.addEventListener('resize', draw)
    let live = true
    void document.fonts?.ready.then(() => live && draw())
    return () => {
      live = false
      observer?.disconnect()
      window.removeEventListener('resize', draw)
    }
  }, [draw])

  const gridStyle = { '--flow-cols': columns.length, '--flow-rows': rows } as CSSProperties
  return (
    <div
      className="relative grid min-w-[calc(var(--flow-cols)*9.5rem+(var(--flow-cols)-1)*2rem)] grid-cols-[repeat(var(--flow-cols),minmax(9.5rem,1fr))] grid-rows-[auto_repeat(var(--flow-rows),auto)] gap-8"
      data-slot="flow-grid"
      style={gridStyle}
      ref={gridRef}
    >
      <svg className="pointer-events-none absolute inset-0 overflow-visible" data-slot="flow-edges" aria-hidden="true" width={size.w} height={size.h} viewBox={`0 0 ${size.w} ${size.h}`}>
        {drawn.map((e) => (
          <g key={e.key}>
            <path d={e.d} data-walked={e.walked ? '' : undefined} data-optional={e.optional ? '' : undefined} />
            <path d={e.head} data-walked={e.walked ? '' : undefined} />
          </g>
        ))}
      </svg>
      <ol className="contents">
        {columns.map((col) => (
          <li key={col.key} className="row-span-full grid min-w-0 grid-rows-subgrid">
            {/* 16 px above its first card: it gives back half the row gap. */}
            <h2 className="-mb-4 font-mono text-xs font-medium tracking-wider wrap-anywhere text-muted-foreground uppercase">{col.caption}</h2>
            <ol className="row-[2/-1] grid grid-rows-subgrid">
              {col.steps.map((s) => (
                <li
                  key={s.key}
                  ref={(el) => {
                    if (el) cardRefs.current.set(s.key, el)
                    else cardRefs.current.delete(s.key)
                  }}
                  data-slot="flow-step"
                  data-state={s.state}
                  data-highlight={s.highlight ? '' : undefined}
                  data-dim={s.dim ? '' : undefined}
                  // As high as a title and two detail lines, so most cards are equal. `relative` holds the screen-reader word.
                  className={cn('relative grid min-h-21 min-w-0 grid-cols-[1rem_minmax(0,1fr)] content-start gap-x-2 gap-y-1 rounded-md border bg-card px-4 py-3', s.highlight && borderClass[s.state])}
                >
                  <Mark mark={s.mark} state={s.state} />
                  {/* Dim by color, not opacity, so the text stays readable. */}
                  <span className={cn('min-w-0 text-sm font-medium wrap-anywhere', s.dim ? 'text-muted-foreground' : 'text-foreground')}>
                    {s.label}
                    <span className="sr-only"> ({s.word})</span>
                  </span>
                  <span className="col-start-2 min-w-0 font-mono text-xs wrap-anywhere text-muted-foreground">{s.detail}</span>
                </li>
              ))}
            </ol>
          </li>
        ))}
      </ol>
    </div>
  )
}
