import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ComponentProps, type CSSProperties, type ReactNode, type RefObject } from 'react'
import type { Stage, StepState } from '@openaflow/model'
import { cva } from 'class-variance-authority'
import { Ban, Check, ChevronDown, Circle, CircleAlert, CircleMinus, CircleQuestionMark, type LucideIcon } from 'lucide-react'
import { Status } from '../../../components/Status.tsx'
import { cn } from '../../../components/ui/cn.ts'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '../../../components/ui/Collapsible.tsx'
import { CanvasHandle } from './CanvasHandle.tsx'
import type { CanvasHeight } from './canvas-height.ts'
import type { FlowTone } from './canvas/canvas-view.ts'
import { FlowCanvas, toneBorderClass, type CanvasNode, type Slide } from './canvas/FlowCanvas.tsx'
import { flowEdges, flowStages, flowSummary, type FlowMark, type FlowStage, type FlowStep } from './flow-view.ts'
import { FlowSplit } from './FlowSplit.tsx'
import { useFlowLayout } from './use-flow-layout.ts'

/** `status`: the run's dot and word, in the box's corner or in the flow summary. `tone`: the color of that box. */
type Props = { stages: Stage[]; canvas: CanvasHeight; status?: { cls: ComponentProps<typeof Status>['tone']; label: string } | undefined; tone?: FlowTone | undefined; split?: Split | undefined }

/** The terminal beside the flow. None where the app has no terminal: no step is a button then. */
export type Split = {
  /** The session whose terminal shows, while the split is open. */
  open: string | undefined
  /** The line over the terminal. */
  title: ReactNode
  /** The terminal, also while the split closes. `hold`: its box moves, so it must wait with its new size. */
  panel: ((hold: boolean) => ReactNode) | undefined
  /** Opens the terminal of a session. */
  onOpen: (session: string) => void
  onClose: () => void
  /** The split closed, and no step can take the focus. */
  onLeave: () => void
}

/** A step's mark, as its Lucide icon. The running dot is a filled circle. */
const MARK_ICONS: Record<FlowMark, LucideIcon> = { check: Check, dot: Circle, alert: CircleAlert, blocked: Ban, circle: Circle, skipped: CircleMinus, unknown: CircleQuestionMark }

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
export function RunFlow({ stages, ...props }: Props) {
  // Stable across renders of the same stages, so measuring the cards doesn't loop.
  const columns = useMemo(() => flowStages(stages), [stages])
  return columns.length === 0 ? null : <FlowFrame columns={columns} {...props} />
}

/**
 * The columns in a panel. In a main column of 384 px or more the panel is open, with no flow summary. Below that, the
 * flow summary, a line that names the current step, opens and folds it, and it starts folded. `wide` alone decides
 * which of the two shows. The reader's choice lasts while the run is shown: the caller keys the flow by run, so each run
 * starts folded.
 */
function FlowFrame({ columns, canvas, status, tone, split }: Omit<Props, 'stages'> & { columns: FlowStage[] }) {
  const frameRef = useRef<HTMLElement>(null)
  const wide = useWide(frameRef)
  const [chosen, setChosen] = useState(false)
  const open = wide || chosen
  // A resize counts as the reader's choice to open the flow. A taller canvas can bring the page's scroll bar, which can
  // make this column narrow: the flow would then fold away under the pointer.
  const keepOpen = (set: (height: number) => void) => (height: number) => {
    setChosen(true)
    set(height)
  }
  const summary = flowSummary(columns)
  // The canvas gets its buttons once: each press reads what the split is now.
  const latest = useRef(split)
  useEffect(() => {
    latest.current = split
  })
  const [press] = useState(() => (session: string) => {
    if (latest.current?.open === session) close()
    else latest.current?.onOpen(session)
  })
  function close() {
    latest.current?.onClose()
    const step = frameRef.current?.querySelector<HTMLElement>('button[data-slot="canvas-step"]')
    if (step) step.focus({ preventScroll: true })
    else latest.current?.onLeave()
  }
  const word = status && <Status tone={status.cls}>{status.label}</Status>
  return (
    <Collapsible
      render={<section ref={frameRef} />}
      // Folded, the flow is one line: a tighter gap keeps the Next step card close.
      className={cn('grid min-w-0', wide ? 'mb-8' : 'mb-4')}
      aria-label="Run flow"
      open={open}
      onOpenChange={setChosen}
    >
      {!wide && summary && (
        // Folded, this line stands for the box, so it has the box's border.
        <CollapsibleTrigger
          className={cn('flex min-h-11 w-full cursor-pointer items-center gap-2 rounded-md border bg-card px-3 py-2 text-left text-sm', !open && tone && toneBorderClass[tone])}
          data-state={summary.state}
          data-tone={open ? undefined : tone}
        >
          <Mark mark={summary.mark} state={summary.state} />
          <span className="min-w-0 flex-auto wrap-anywhere">
            {`${summary.label} · ${summary.detail}`}
            <span className="sr-only">{` (${summary.word}), all steps`}</span>
          </span>
          {word}
          <ChevronDown className={cn('size-4 shrink-0 text-muted-foreground', open && 'rotate-180')} />
        </CollapsibleTrigger>
      )}
      <FlowSplit
        open={split?.open !== undefined}
        height={canvas.height}
        resizing={canvas.moving}
        title={split?.title}
        panel={split?.panel}
        onClose={close}
        flow={(slide) => (
          <CollapsibleContent className={cn('min-w-0', !wide && 'mt-3')}>
            <FlowDiagram
              columns={columns}
              canvas={{ height: canvas.height, onResize: keepOpen(canvas.onResize), onCommit: keepOpen(canvas.onCommit) }}
              tone={tone}
              // A narrow column has the word in its flow summary line.
              corner={wide ? word : undefined}
              slide={slide}
              terminals={split && { open: split.open, press }}
            />
          </CollapsibleContent>
        )}
      />
    </Collapsible>
  )
}

const stepClass = (s: FlowStep) =>
  // As high as a title and two detail lines, so most cards are equal. `relative` holds the screen-reader word.
  cn(
    'relative grid min-h-21 min-w-0 grid-cols-[1rem_minmax(0,1fr)] content-start gap-x-2 gap-y-1 rounded-md border bg-card px-4 py-3',
    // The whole card steps back: it has the page's color, not the fill.
    s.state === 'skipped' && 'bg-background',
    s.highlight && borderClass[s.state]
  )

const stepData = (s: FlowStep) => ({ 'data-state': s.state, 'data-highlight': s.highlight ? '' : undefined, 'data-dim': s.dim ? '' : undefined })

function StepContent({ step }: { step: FlowStep }) {
  return (
    <>
      <Mark mark={step.mark} state={step.state} />
      {/* Dim by color, not opacity, so the text stays readable. */}
      <span className={cn('min-w-0 text-sm font-medium wrap-anywhere', step.dim ? 'text-muted-foreground' : 'text-foreground')}>
        {step.label}
        <span className="sr-only"> ({step.word})</span>
      </span>
      <span className="col-start-2 min-w-0 font-mono text-xs wrap-anywhere text-muted-foreground">{step.detail}</span>
    </>
  )
}

/** What a step needs to open its terminal: the session that shows now, and the press. */
type Terminals = { open: string | undefined; press: (session: string) => void }

/** A step that opens its terminal. */
const stepButtonClass = 'w-full cursor-pointer text-left hover:bg-hover aria-expanded:bg-raised'

const captionClass = 'font-mono text-xs font-medium tracking-wider wrap-anywhere text-muted-foreground uppercase'

/** A stage's name is a node of the canvas too. A step's key holds a stage key and a colon, so the two never clash. */
const captionId = (stage: FlowStage) => `stage ${stage.key}`

/**
 * The flow, twice. The browser lays the stages out as one grid, which nobody sees: screen readers read it as an ordered
 * list, and the canvas takes each card's place and size from it. The canvas draws the same cards for the eye.
 */
function FlowDiagram({ columns, canvas, ...box }: { columns: FlowStage[]; canvas: Omit<CanvasHeight, 'moving'> } & Box) {
  const { gridRef, nodeRef, layout } = useFlowLayout(columns)
  const buttonId = useId()
  return (
    <div className="relative">
      {/* Clear, not `hidden` or `invisible`, which screen readers skip. The box cuts off what is wider than the column. */}
      <div className="pointer-events-none absolute inset-0 overflow-hidden opacity-0">
        <FlowGrid columns={columns} gridRef={gridRef} nodeRef={nodeRef} buttonId={box.terminals && buttonId} />
      </div>
      {/* Its stages are the ones that `nodes` was measured from. */}
      <StepCanvas columns={layout?.source ?? NONE} nodes={layout?.nodes ?? NONE} height={canvas.height} buttonId={buttonId} {...box} />
      <CanvasHandle {...canvas} controls={CANVAS_ID} />
    </div>
  )
}

type Box = { tone: FlowTone | undefined; corner: ReactNode; slide: Slide | undefined; terminals: Terminals | undefined }
const NONE: never[] = []
const CANVAS_ID = 'run-flow-canvas'

function StepCanvas({ columns, nodes, height, buttonId, terminals, ...box }: { columns: FlowStage[]; nodes: CanvasNode[]; height: number; buttonId: string } & Box) {
  const { open, press } = terminals ?? {}
  // Walked edges go last, so they sit on top.
  const edges = useMemo(
    () =>
      flowEdges(columns)
        .sort((x, y) => Number(x.walked) - Number(y.walked))
        .map((e) => ({ ...e, id: `${e.from}>${e.to}` })),
    [columns]
  )
  const renderNode = useMemo(() => {
    const content = new Map<string, ReactNode>()
    for (const stage of columns) {
      content.set(captionId(stage), <div className={captionClass}>{stage.caption}</div>)
      for (const step of stage.steps) {
        const { terminal } = step
        content.set(
          step.key,
          press && terminal !== undefined ? (
            <button
              type="button"
              id={buttonId + step.key}
              data-slot="canvas-step"
              {...stepData(step)}
              className={cn(stepClass(step), 'h-full', stepButtonClass)}
              aria-expanded={open === terminal}
              onClick={() => press(terminal)}
              // One press opens or closes it once, however long the key is down.
              onKeyDown={(e) => {
                if (e.repeat) e.preventDefault()
              }}
            >
              <StepContent step={step} />
              <span className="sr-only">, opens its terminal</span>
            </button>
          ) : (
            <div data-slot="canvas-step" {...stepData(step)} className={cn(stepClass(step), 'h-full')}>
              <StepContent step={step} />
            </div>
          )
        )
      }
    }
    return (id: string) => content.get(id)
  }, [columns, open, press, buttonId])
  const buttonIds = useMemo(() => new Set(press ? columns.flatMap((c) => c.steps.flatMap((s) => (s.terminal === undefined ? [] : [s.key]))) : []), [columns, press])
  return <FlowCanvas id={CANVAS_ID} height={height} label="Run flow canvas" nodes={nodes} edges={edges} renderNode={renderNode} focusId={flowSummary(columns)?.key} buttonIds={buttonIds} {...box} />
}

type GridProps = { columns: FlowStage[]; gridRef: RefObject<HTMLDivElement | null>; nodeRef: (id: string) => (el: HTMLElement | null) => void; buttonId: string | undefined }

/**
 * One grid: a heading row, then row i holds every column's i-th step card. The columns share the rows (subgrid), so the
 * cards in a row share one height. A column is 188 px wide, with 32 px between cards both ways for the edges: five
 * columns fill the widest canvas at 100%. `buttonId`: the start of each step button's id on the canvas. Such a step gives
 * screen readers its button in its place in the list, and not its text too.
 */
function FlowGrid({ columns, gridRef, nodeRef, buttonId }: GridProps) {
  const rows = Math.max(0, ...columns.map((c) => c.steps.length))
  const gridStyle = { '--flow-cols': columns.length, '--flow-rows': rows } as CSSProperties
  return (
    <div
      className="grid w-max grid-cols-[repeat(var(--flow-cols),11.75rem)] grid-rows-[auto_repeat(var(--flow-rows),auto)] gap-8"
      data-slot="flow-grid"
      style={gridStyle}
      ref={gridRef}
    >
      <ol className="contents">
        {columns.map((col) => (
          <li key={col.key} className="row-span-full grid min-w-0 grid-rows-subgrid">
            {/* 16 px above its first card: it gives back half the row gap. */}
            <h2 ref={nodeRef(captionId(col))} className={cn('-mb-4', captionClass)}>
              {col.caption}
            </h2>
            <ol className="row-[2/-1] grid grid-rows-subgrid">
              {col.steps.map((s) => {
                const isButton = buttonId !== undefined && s.terminal !== undefined
                return (
                  <li key={s.key} ref={nodeRef(s.key)} data-slot="flow-step" {...stepData(s)} className={stepClass(s)} aria-owns={isButton ? buttonId + s.key : undefined}>
                    {isButton ? (
                      <span className="contents" aria-hidden="true">
                        <StepContent step={s} />
                      </span>
                    ) : (
                      <StepContent step={s} />
                    )}
                  </li>
                )
              })}
            </ol>
          </li>
        ))}
      </ol>
    </div>
  )
}
