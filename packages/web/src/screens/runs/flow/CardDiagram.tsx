import { useCallback, useId, useMemo, type ComponentType, type ReactNode } from 'react'
import { currentCard, type CardFlow, type CardState, type Who } from '@openaflow/model'
import { cva } from 'class-variance-authority'
import { Ban, Check, Circle, CircleAlert, CircleMinus, CircleQuestionMark, Contrast, UserRound, type LucideIcon } from 'lucide-react'
import { ClaudeIcon } from '../../../components/ClaudeIcon.tsx'
import { StackLayers } from '../../../components/StackLayers.tsx'
import { StatusSign } from '../../../components/StatusSign.tsx'
import { cn } from '../../../components/ui/cn.ts'
import { CanvasHandle } from './CanvasHandle.tsx'
import type { CanvasHeight } from './canvas-height.ts'
import type { CanvasNode } from './canvas/canvas-view.ts'
import { FlowCanvas, type Slide } from './canvas/FlowCanvas.tsx'
import { backgrounds, backOf, boxesOf, boxIdOf, cardEdges, detailOf, pressOf, slotsOf, WORDS, type Press, type SlotBox } from './card-view.ts'
import { useFlowLayout } from './use-flow-layout.ts'

type Props = {
  flow: CardFlow
  canvas: Omit<CanvasHeight, 'moving'>
  /** The run's status word, in the corner of the box. */
  corner: ReactNode
  slide: Slide | undefined
  /** What the page can open. */
  opens: ReadonlySet<Press['kind']>
  /** What shows beside the flow: a card's key, or a `stackId`. A card on a stack marks its stack. */
  opened: string | undefined
  onPress: (press: Press) => void
}

const SIGNS: Record<Exclude<CardState, 'live' | 'idle'>, LucideIcon> = { done: Check, you: CircleAlert, blocked: Ban, wait: Circle, held: Contrast, unknown: CircleQuestionMark, skipped: CircleMinus }

// The sign takes its state's color, on a line as high as the card's label.
const signVariants = cva('flex h-5 items-center', {
  variants: {
    state: {
      done: 'text-ready',
      // The ring has its own color.
      live: '',
      you: 'text-needs-you',
      blocked: 'text-blocked',
      wait: 'text-faint',
      held: 'text-running [&_path]:fill-current',
      idle: 'text-idle',
      unknown: 'text-faint',
      skipped: 'text-faint',
    } satisfies Record<CardState, string>,
  },
})

/** The dot of a card at rest, as large as the dot in the corner of the flow. */
const RestDot = () => <span className="m-1 size-2 rounded-full bg-current" />

/** The sign of a card's state. One that works has the turning ring of the sidebar. */
export function Sign({ state }: { state: CardState }) {
  const Icon = state === 'live' ? undefined : state === 'idle' ? RestDot : SIGNS[state]
  return (
    <span className={signVariants({ state })} aria-hidden="true">
      {Icon ? <Icon className="size-4" /> : <StatusSign sign="running" className="size-4" />}
    </span>
  )
}

const WHO_ICONS: Record<Who['icon'], ComponentType<{ className?: string }>> = { claude: ClaudeIcon, person: UserRound }

// A working card's blue is softer (45%), so what needs you stands out first.
const borderClass: Partial<Record<CardState, string>> = { live: 'border-[color-mix(in_srgb,var(--running)_45%,var(--border))]', you: 'border-needs-you', blocked: 'border-blocked' }

// A sign, the label, and the number of a stack. `relative` holds the screen-reader words.
const cardClass = (state: CardState) =>
  cn(
    'relative grid min-h-21 w-full min-w-0 grid-cols-[1rem_minmax(0,1fr)_auto] content-start gap-x-2 gap-y-1 rounded-lg border bg-card px-3 py-2.5 text-left',
    // The whole card steps back: it has the page's color, not the fill.
    state === 'skipped' && 'bg-background',
    borderClass[state],
  )
const buttonClass = 'cursor-pointer hover:bg-hover aria-expanded:bg-hover'

function CardContent({ card, stack }: SlotBox) {
  const Who = WHO_ICONS[card.who.icon]
  // Dim by color, not opacity, so the text stays readable.
  const dim = card.state === 'skipped' || card.state === 'unknown'
  return (
    <>
      <Sign state={card.state} />
      <span className={cn('min-w-0 text-sm font-medium wrap-anywhere', dim ? 'text-muted-foreground' : 'text-foreground')}>
        {card.label}
        <span className="sr-only"> ({WORDS[card.state]})</span>
      </span>
      {stack && (
        <span className="min-w-5.5 rounded-full bg-border px-1.5 text-center font-mono text-xs/5 text-foreground">
          <span className="sr-only">, </span>
          {stack.count}
        </span>
      )}
      <span className="col-[2/-1] flex min-w-0 gap-1.5 font-mono text-xs text-muted-foreground">
        <Who className="mt-px size-3.5 shrink-0" />
        <span className="min-w-0 wrap-anywhere">{card.who.name}</span>
      </span>
      <span className={cn('col-[2/-1] min-w-0 font-mono text-xs wrap-anywhere', dim || card.state === 'wait' ? 'text-muted-foreground' : 'text-foreground')}>{detailOf(card)}</span>
      {card.still && (
        <span className="col-[2/-1] min-w-0 font-mono text-xs wrap-anywhere text-muted-foreground">
          <span className="sr-only">, </span>
          {card.still}
        </span>
      )}
    </>
  )
}

const OPENS: Record<Press['kind'], string> = { terminal: ', opens its terminal', log: ', opens its log', list: ', opens the list' }

const pressFor = ({ card, stack }: SlotBox, opens: ReadonlySet<Press['kind']>): Press | undefined => {
  if (!stack) return pressOf(card, opens)
  return opens.has('list') ? { kind: 'list', slot: stack.slot } : undefined
}

const CANVAS_ID = 'run-flow-canvas'
const NO_NODES: never[] = []

/**
 * The cards of a run, twice, as the browser lays them out only in HTML: a list that nobody sees, which screen readers read
 * and which gives each card its place and size, and the canvas, which draws the same cards for the eye.
 */
export function CardDiagram({ flow, canvas, opens, opened, onPress, ...box }: Props) {
  const { gridRef, nodeRef, layout } = useFlowLayout(flow)
  const prefix = useId()
  // `aria-owns` splits its ids at a space, and a card's key may have one.
  const buttonId = useCallback((id: string) => prefix + encodeURIComponent(id), [prefix])
  // The canvas draws the flow that `nodes` was measured from.
  const drawn = layout?.source
  const measured = layout?.nodes ?? NO_NODES
  const nodes = useMemo((): CanvasNode[] => (drawn ? [...backgrounds(drawn, measured), ...measured] : []), [drawn, measured])
  const edges = useMemo(() => (drawn ? cardEdges(drawn) : []), [drawn])
  const marked = drawn && boxIdOf(drawn, opened)
  const { content, buttonIds } = useMemo(() => {
    const boxes = drawn ? slotsOf(drawn).flatMap(boxesOf) : []
    const pressed = boxes.map((b) => ({ b, press: pressFor(b, opens) }))
    return {
      content: new Map(pressed.map(({ b, press }) => [b.id, <CanvasCard key={b.id} box={b} press={press} id={buttonId(b.id)} isOpen={marked === b.id} onPress={onPress} />])),
      buttonIds: new Set(pressed.flatMap(({ b, press }) => (press ? [b.id] : []))),
    }
  }, [drawn, opens, marked, onPress, buttonId])

  return (
    <div className="relative">
      {/* Clear, not `hidden` or `invisible`, which screen readers skip. The box cuts off what is wider than the column. */}
      <div className="pointer-events-none absolute inset-0 overflow-hidden opacity-0">
        <CardList flow={flow} gridRef={gridRef} nodeRef={nodeRef} ownedId={(b) => (pressFor(b, opens) ? buttonId(b.id) : undefined)} />
      </div>
      <FlowCanvas
        id={CANVAS_ID}
        height={canvas.height}
        label="Run flow canvas"
        nodes={nodes}
        edges={edges}
        renderNode={(id) => content.get(id) ?? <div data-slot="slot-background" className="h-full rounded-2xl bg-raised" />}
        buttonIds={buttonIds}
        focusId={drawn && boxIdOf(drawn, currentCard(drawn)?.key)}
        keepId={marked}
        {...box}
      />
      <CanvasHandle {...canvas} controls={CANVAS_ID} />
    </div>
  )
}

/** A card or a stack on the canvas: a button when a press opens something. The edges of one or two more cards show behind the top card of a stack, down and to the right, as on the urgent banner. */
function CanvasCard({ box, press, id, isOpen, onPress }: { box: SlotBox; press: Press | undefined; id: string; isOpen: boolean; onPress: (press: Press) => void }) {
  const { state } = box.card
  const shared = { 'data-slot': 'canvas-card', 'data-state': state }
  const face = press ? (
    <button
      type="button"
      id={id}
      {...shared}
      className={cn(cardClass(state), 'h-full', buttonClass)}
      aria-expanded={isOpen}
      onClick={() => onPress(press)}
      // One press opens or closes it once, however long the key is down.
      onKeyDown={(e) => {
        if (e.repeat) e.preventDefault()
      }}
    >
      <CardContent {...box} />
      <span className="sr-only">{OPENS[press.kind]}</span>
    </button>
  ) : (
    <div {...shared} className={cn(cardClass(state), 'h-full')}>
      <CardContent {...box} />
    </div>
  )
  if (!box.stack) return face
  return (
    <StackLayers {...stackOf(box.stack.count)} className="h-full">
      {face}
    </StackLayers>
  )
}

/** The look of a stack, the same on the canvas and in the list that gives the sizes. */
const stackOf = (count: number) => ({ count, step: 6, layerClass: 'rounded-lg bg-card' })

type ListProps = Pick<ReturnType<typeof useFlowLayout>, 'gridRef' | 'nodeRef'> & {
  flow: CardFlow
  /** The id of a box's button on the canvas. The list gives screen readers that button in its place, and not its text too. */
  ownedId: (box: SlotBox) => string | undefined
}

/** The slots from left to right, each centered on the line where the arrows run. A card is 188 px wide, so five slots fill the widest canvas. */
function CardList({ flow, gridRef, nodeRef, ownedId }: ListProps) {
  const back = backOf(flow)
  return (
    <>
      <div ref={gridRef} className="w-max">
        <ol className="flex items-center gap-11">
          {slotsOf(flow).map((slot) => (
            <li key={slot.key} data-slot="flow-slot" className="w-47">
              <ol className="grid gap-2.5">
                {boxesOf(slot).map((b) => {
                  const owned = ownedId(b)
                  return (
                    <li key={b.id} ref={nodeRef(b.id)} data-slot="flow-card" data-state={b.card.state} aria-owns={owned} className={cn(b.stack && 'not-last:mb-1')}>
                      <div aria-hidden={owned !== undefined}>
                        <StackLayers {...stackOf(b.stack?.count ?? 1)}>
                          <div className={cardClass(b.card.state)}>
                            <CardContent {...b} />
                          </div>
                        </StackLayers>
                      </div>
                    </li>
                  )
                })}
              </ol>
            </li>
          ))}
        </ol>
      </div>
      {back && <p>{back.words}</p>}
    </>
  )
}
