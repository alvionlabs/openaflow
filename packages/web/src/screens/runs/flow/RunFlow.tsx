import { useEffect, useLayoutEffect, useRef, useState, type ComponentProps, type RefObject } from 'react'
import type { CardFlow } from '@openaflow/model'
import { ChevronDown } from 'lucide-react'
import { Status } from '../../../components/Status.tsx'
import { cn } from '../../../components/ui/cn.ts'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '../../../components/ui/Collapsible.tsx'
import type { CanvasHeight } from './canvas-height.ts'
import { cardSummary, slotsOf, type FlowTone, type Press } from './card-view.ts'
import { CardDiagram, Sign } from './CardDiagram.tsx'
import { FlowSplit } from './FlowSplit.tsx'

/** The border of each tone: 45% of the status color, mixed into the plain border. It never pulses. */
const toneBorderClass: Record<FlowTone, string> = {
  blocked: 'border-[color-mix(in_srgb,var(--blocked)_45%,var(--border))]',
  'needs-you': 'border-[color-mix(in_srgb,var(--needs-you)_45%,var(--border))]',
  finished: 'border-[color-mix(in_srgb,var(--ready)_45%,var(--border))]',
}

/** `status`: the run's dot and word, in the box's corner or in the flow summary. `tone`: the color of that summary while the flow is folded, since no card shows then. */
type Props = { flow: CardFlow; canvas: CanvasHeight; status?: { cls: ComponentProps<typeof Status>['tone']; label: string } | undefined; tone?: FlowTone | undefined; split?: Split | undefined }

/** The side panel, beside the flow. It takes any content. None: no card is a button. */
export type Split = Omit<ComponentProps<typeof FlowSplit>, 'height' | 'resizing' | 'share' | 'flow' | 'onLost'> & {
  /** The page has terminals, so a card can open one. */
  hasTerminal: boolean
  /** The card or the stack that the panel belongs to, while it is open. None: it opened with no card that needs the user. */
  card: string | undefined
  /** Whether this press closes the panel, in place of opening something. */
  closes: (press: Press) => boolean
  /** Opens what a press on a card asks for. */
  onOpen: (press: Press) => void
  /** The panel closed, and no card can take the focus. */
  onLeave: () => void
}

/** What a press can open, with a terminal and without one. */
const ALL: ReadonlySet<Press['kind']> = new Set<Press['kind']>(['terminal', 'log', 'list'])
const NO_TERMINAL: ReadonlySet<Press['kind']> = new Set<Press['kind']>(['log', 'list'])
const NOTHING: ReadonlySet<Press['kind']> = new Set()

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

/** The run's flow; nothing for a run with no cards. */
export function RunFlow(props: Props) {
  return slotsOf(props.flow).length === 0 ? null : <FlowFrame {...props} />
}

/**
 * The cards in a panel. In a main column of 384 px or more the panel is open, with no flow summary. Below that, the
 * flow summary, a line that names the current card, opens and folds it, and it starts folded. `wide` alone decides
 * which of the two shows. The reader's choice lasts while the run is shown: the caller keys the flow by run, so each run
 * starts folded.
 */
function FlowFrame({ flow, canvas, status, tone, split }: Props) {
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
  const summary = cardSummary(flow)
  // The canvas gets its buttons once: each press reads what the split is now.
  const latest = useRef(split)
  // Where Close gave the focus. A terminal that attaches in the same moment can take it back once more.
  const wentTo = useRef<HTMLElement>(null)
  useEffect(() => {
    latest.current = split
    if (split?.open) wentTo.current = null
  })
  const [press] = useState(() => (at: Press) => {
    const now = latest.current
    if (now?.open && now.closes(at)) return close()
    now?.onOpen(at)
  })
  function close() {
    // The card or the stack that the panel belongs to, if a press on it still opens something.
    wentTo.current = frameRef.current?.querySelector<HTMLElement>('button[data-slot="canvas-card"][aria-expanded="true"]') ?? null
    latest.current?.onClose()
    leave()
  }
  function leave() {
    if (wentTo.current?.isConnected) wentTo.current.focus({ preventScroll: true })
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
          <Sign state={summary.state} />
          <span className="min-w-0 flex-auto wrap-anywhere">
            {`${summary.label} · ${summary.detail}`}
            <span className="sr-only">{` (${summary.word}), all steps`}</span>
          </span>
          {word}
          <ChevronDown className={cn('size-4 shrink-0 text-muted-foreground', open && 'rotate-180')} />
        </CollapsibleTrigger>
      )}
      <FlowSplit
        open={split?.open === true}
        height={canvas.height}
        resizing={canvas.moving}
        share={canvas.beside}
        before={split?.before}
        title={split?.title}
        closeLabel={split?.closeLabel ?? ''}
        panel={split?.panel}
        ask={split?.ask}
        onClose={close}
        onLost={leave}
        flow={(slide) => (
          <CollapsibleContent className={cn('min-w-0', !wide && 'mt-3')}>
            <CardDiagram
              flow={flow}
              canvas={{ height: canvas.height, onResize: keepOpen(canvas.onResize), onCommit: keepOpen(canvas.onCommit), beside: canvas.beside }}
              // A narrow column has the word in its flow summary line.
              corner={wide ? word : undefined}
              slide={slide}
              opens={split ? (split.hasTerminal ? ALL : NO_TERMINAL) : NOTHING}
              opened={split?.open ? split.card : undefined}
              onPress={press}
            />
          </CollapsibleContent>
        )}
      />
    </Collapsible>
  )
}
