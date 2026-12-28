import { createContext, use, useLayoutEffect, useMemo, useRef, useState, type FocusEvent, type KeyboardEvent, type ReactNode } from 'react'
import { Background, Handle, Position, ReactFlow, ReactFlowProvider, useReactFlow, type Edge, type EdgeProps, type Node, type NodeProps } from '@xyflow/react'
import '@xyflow/react/base.css'
import { backPath, downPath, headPath, stepPath, type Box } from '../../../board/geometry.ts'
import { flushSync } from 'react-dom'
import { cn } from '../../../../components/ui/cn.ts'
import { inView, openingMode, slideView, underArrow, viewOf, wholeView, type CanvasNode, type FlowTone, type Size, type UnderArrow, type View } from './canvas-view.ts'
import { ZoomBar } from './ZoomBar.tsx'
import '../../../../theme/plain/connectors.css'

// The one place that knows React Flow, so a switch to another library changes only this folder. Its props are our own
// types, and Oxlint bans the import everywhere else.

export type { CanvasNode } from './canvas-view.ts'

/** The border of each tone: 45% of the status color, mixed into the plain border. It never pulses. */
export const toneBorderClass: Record<FlowTone, string> = {
  blocked: 'border-[color-mix(in_srgb,var(--blocked)_45%,var(--border))]',
  'needs-you': 'border-[color-mix(in_srgb,var(--needs-you)_45%,var(--border))]',
  finished: 'border-[color-mix(in_srgb,var(--ready)_45%,var(--border))]',
}
/**
 * An edge between two nodes: `down` inside a column, `across` to a later one, or `back` to an earlier one. `path`: a step of
 * the path, `bright` where the run got to. `under`: back to an earlier node, under the ones between, with its words;
 * `active` while that happens.
 */
export type CanvasEdge = { id: string; from: string; to: string } & (
  | { kind: 'down' | 'across' | 'back'; walked: boolean; optional: boolean }
  | { kind: 'path'; bright: boolean }
  | { kind: 'under'; words: string; active: boolean }
)

type Props = {
  id: string
  /** The box's height with its border. */
  height: number
  /** The name that a screen reader says for the canvas. */
  label: string
  nodes: readonly CanvasNode[]
  /** In drawing order: a later edge is on top. */
  edges: readonly CanvasEdge[]
  /** A node's content. The canvas hides it from screen readers, so the caller gives them the same content in reading order. */
  renderNode: (id: string) => ReactNode
  /** The nodes whose content is a button, which screen readers do meet here. */
  buttonIds?: ReadonlySet<string> | undefined
  /** The node that the canvas opens on and follows. */
  focusId: string | undefined
  /** The node that the canvas keeps in view in place of `focusId`, such as the one whose details show beside it. */
  keepId?: string | undefined
  /** The color of the box's border; the plain one with none. */
  tone?: FlowTone | undefined
  /** Shows in the top right corner, over the flow, and takes no pointer events. `STATUS_WORD` in canvas-view.ts is that corner. */
  corner?: ReactNode
  /** Set when the box gets another width by a move: the canvas chooses its view again for that width. */
  slide?: Slide | undefined
}

/** `to`: the width that the box goes to, with its border. `on`: it is on its way, so the view slides with it. */
export type Slide = { to: number; on: boolean }

/** How long a move of the view takes, and the distance of one arrow key. */
const MOVE_MS = 200
const ARROW_PX = 40
const ARROWS: Record<string, [x: number, y: number]> = { ArrowLeft: [1, 0], ArrowRight: [-1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] }
const MIN_ZOOM = 0.25
/** A press that moves less than this is a click, and pans nothing. */
const CLICK_PX = 4

const duration = () => (window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : MOVE_MS)

/**
 * A view-only canvas with a dot grid: drag to pan, and Ctrl and the wheel to zoom. The box takes the width it gets.
 * It draws nothing until it has a width and nodes.
 */
export function FlowCanvas(props: Props) {
  const { id, height, nodes, tone, corner } = props
  const boxRef = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(0)
  useLayoutEffect(() => {
    const el = boxRef.current
    if (!el || typeof ResizeObserver === 'undefined') return
    // At once, so the first paint has the canvas.
    setWidth(el.getBoundingClientRect().width)
    const observer = new ResizeObserver((entries) => {
      // At once, so the flow and its box move in one frame.
      for (const e of entries) flushSync(() => setWidth(e.contentRect.width))
    })
    observer.observe(el)
    // React Flow covers its own part. This also covers the zoom bar, where the browser would zoom the page.
    const keepPageZoom = (e: WheelEvent) => {
      if (e.ctrlKey) e.preventDefault()
    }
    el.addEventListener('wheel', keepPageZoom, { passive: false })
    return () => {
      observer.disconnect()
      el.removeEventListener('wheel', keepPageZoom)
    }
  }, [])

  const ready = width > 0 && nodes.length > 0
  return (
    <div id={id} className={cn('rounded-lg border bg-background', tone && toneBorderClass[tone])} data-slot="flow-canvas" data-tone={tone} style={{ height }}>
      <div ref={boxRef} className="relative h-full rounded-[inherit]">
        {/* On the page's color, so an edge or a card under it doesn't cross the word. */}
        {corner && <div className="pointer-events-none absolute top-2 right-3 z-10 flex h-6 items-center rounded-sm bg-background px-2">{corner}</div>}
        {ready && (
          <ReactFlowProvider>
            {/* Inside the 1 px border. */}
            <Surface {...props} size={{ width, height: height - 2 }} />
          </ReactFlowProvider>
        )}
      </div>
    </div>
  )
}

/**
 * What the view shows: the current step, the whole flow, or what the user moved it to (`own`). `opening`: the canvas
 * chose it, so it chooses again when the next step starts, or when the box gets much wider or narrower than `width`, the
 * one it last chose for. A new height never makes it choose, or the view would jump during a drag of the handle.
 * `onFocus`: the user went to the current step, so it shows that one also when there is a node to keep.
 */
type Showing = { mode: 'step' | 'whole' | 'own'; opening: boolean; width: number; onFocus?: true }

const OWN: Showing = { mode: 'own', opening: false, width: 0 }
/** More than a scroll bar takes: a drag of the handle can make the page's own one come and go. */
const MUCH_PX = 20

const NO_BUTTONS: ReadonlySet<string> = new Set()

function Surface({ label, nodes: cards, edges, renderNode, focusId, keepId, slide, buttonIds = NO_BUTTONS, size }: Props & { size: Size }) {
  const flow = useReactFlow()
  const lastMove = useRef<unknown>(null)
  const flowEdges = useMemo(() => toFlowEdges(edges, cards), [edges, cards])
  // An arrow under the cards takes room as a card does.
  const nodes = useMemo(() => [...cards, ...flowEdges.flatMap((e) => e.data?.under?.box ?? [])], [cards, flowEdges])
  const [first] = useState(() => openingMode(nodes, keepId ?? focusId, size))
  const [opening] = useState(() => viewOf(first, nodes, keepId ?? focusId, size))
  const showing = useRef<Showing>({ mode: first, opening: true, width: size.width })
  const [zoom, setZoom] = useState(opening.zoom)

  const show = (view: View, ms: number) => void flow.setViewport(view, { duration: ms })
  const pick = (mode: 'step' | 'whole') => {
    showing.current = { mode, opening: false, width: size.width, onFocus: true }
    show(viewOf(mode, nodes, focusId, size), duration())
  }

  // Only a new current step, a new size, or a slide moves the view. A Board refresh changes none. Before the paint, so the
  // view keeps up with a drag of the handle.
  const last = useRef({ aim: keepId ?? focusId, ...size, to: slide?.to })
  const slidFrom = useRef({ view: opening, width: size.width })
  useLayoutEffect(() => {
    const was = last.current
    const slides = slide !== undefined && was.to !== slide.to
    const aim = showing.current.onFocus && !slides ? focusId : (keepId ?? focusId)
    const stepped = was.aim !== aim
    last.current = { aim, ...size, to: slide?.to }
    if (!stepped && !slides && was.width === size.width && was.height === size.height) return
    // Inside the border, as `size` is.
    const end = slide && { ...size, width: slide.to - 2 }
    if (slides && end) {
      // As on a new page, also when the user had moved the view: the current step must be in the new box.
      showing.current = { mode: openingMode(nodes, aim, end), opening: true, width: end.width }
      slidFrom.current = { view: flow.getViewport(), width: size.width }
    }
    if (slide?.on && end) {
      const { mode } = showing.current
      if (mode !== 'own') show(slideView(slidFrom.current, { view: viewOf(mode, nodes, aim, end), width: end.width }, size.width), 0)
      return
    }
    const { opening, width } = showing.current
    if (opening && (stepped || Math.abs(size.width - width) > MUCH_PX)) showing.current = { mode: openingMode(nodes, aim, size), opening, width: size.width }
    const { mode } = showing.current
    if (mode !== 'own') show(viewOf(mode, nodes, aim, size), stepped ? duration() : 0)
  })

  const flowNodes = useMemo(() => cards.map((n) => toFlowNode(n, buttonIds.has(n.id))), [cards, buttonIds])

  const onKeyDown = (e: KeyboardEvent) => {
    const arrow = ARROWS[e.key]
    // Alt and an arrow goes back in the browser.
    if (!arrow || e.target !== e.currentTarget || e.altKey || e.ctrlKey || e.metaKey) return
    e.preventDefault()
    showing.current = OWN
    const at = flow.getViewport()
    show({ ...at, x: at.x + arrow[0] * ARROW_PX, y: at.y + arrow[1] * ARROW_PX }, 0)
  }
  // A button that the Tab key reaches can be out of view. A press on one never moves it away from the pointer.
  const onFocus = (e: FocusEvent) => {
    const id = e.target.matches(':focus-visible') ? e.target.closest<HTMLElement>('.react-flow__node')?.dataset['id'] : undefined
    const node = nodes.find((n) => n.id === id)
    if (!node || inView(node, flow.getViewport(), size)) return
    showing.current = OWN
    show(viewOf('step', nodes, node.id, size), duration())
  }
  const zoomBy = (change: typeof flow.zoomIn) => {
    showing.current = OWN
    void change({ duration: duration() })
  }

  return (
    <div className="absolute inset-0 rounded-[inherit]" role="group" aria-label={label} tabIndex={0} onKeyDown={onKeyDown} onFocus={onFocus}>
      {/* First, so Tab reaches it before the credit label. */}
      <ZoomBar zoom={zoom} onZoomOut={() => zoomBy(flow.zoomOut)} onZoomIn={() => zoomBy(flow.zoomIn)} onWhole={() => pick('whole')} onCurrent={() => pick('step')} />
      <RenderNode value={renderNode}>
        <ReactFlow
          // React Flow's colors are ours. Its credit label keeps its place, in a color that reaches our contrast.
          className="rounded-[inherit] [--xy-attribution-background-color:var(--background)] [--xy-background-color:transparent] [--xy-background-pattern-color:var(--line)] [&_a]:text-muted-foreground"
          nodes={flowNodes}
          edges={flowEdges}
          nodeTypes={nodeTypes}
          edgeTypes={edgeTypes}
          defaultViewport={opening}
          // A long flow needs less than the smallest zoom to show whole.
          minZoom={Math.min(MIN_ZOOM, wholeView(nodes, size).zoom)}
          maxZoom={2}
          onViewportChange={(v) => setZoom(v.zoom)}
          onMove={(e) => {
            // No event, or the last one again, is a move of ours: d3 holds a wheel event for a moment after it.
            if (e && e !== lastMove.current) showing.current = OWN
            lastMove.current = e
          }}
          // The page keeps the plain wheel. Ctrl and the wheel counts as a pinch.
          zoomOnScroll={false}
          preventScrolling={false}
          zoomOnDoubleClick={false}
          paneDragThreshold={CLICK_PX}
          // View only.
          nodesDraggable={false}
          nodesConnectable={false}
          nodesFocusable={false}
          edgesFocusable={false}
          edgesReconnectable={false}
          elementsSelectable={false}
          disableKeyboardA11y
          deleteKeyCode={null}
          selectionKeyCode={null}
          multiSelectionKeyCode={null}
          panActivationKeyCode={null}
          zoomActivationKeyCode={null}
        >
          {/* Fewer dots when they get close. */}
          <Background gap={zoom < 0.6 ? 40 : 20} size={2} />
        </ReactFlow>
      </RenderNode>
    </div>
  )
}

const RenderNode = createContext<Props['renderNode']>(() => null)

function CanvasNodeContent({ id }: NodeProps) {
  return (
    <>
      {use(RenderNode)(id)}
      <Handle type="source" position={Position.Right} isConnectable={false} className="invisible" />
      <Handle type="target" position={Position.Left} isConnectable={false} className="invisible" />
    </>
  )
}

const HIDDEN = { 'aria-hidden': true } as const
/** React Flow lets no press through to a node that has nothing to select or drag. */
const PRESSABLE = { pointerEvents: 'all' } as const

/**
 * React Flow draws an edge only between nodes with handles: these at first, then the ones it finds in the node's content.
 * Our edges take their ends from the boxes, so the handles only have to be there.
 */
const handles = [
  { type: 'source' as const, position: Position.Right, x: 0, y: 0 },
  { type: 'target' as const, position: Position.Left, x: 0, y: 0 },
]
const toFlowNode = ({ id, x, y, width, height }: CanvasNode, isButton: boolean): Node => ({ id, type: 'ours', position: { x, y }, width, height, handles, data: {}, ...(isButton ? { style: PRESSABLE } : { domAttributes: HIDDEN }) })

type OurEdge = Edge<{ edge: CanvasEdge; from: Box; to: Box; under?: UnderArrow | undefined }, 'ours'>

function toFlowEdges(edges: readonly CanvasEdge[], nodes: readonly CanvasNode[]): OurEdge[] {
  const byId = new Map(nodes.map((n) => [n.id, n]))
  return edges.flatMap((edge) => {
    const [from, to] = [byId.get(edge.from), byId.get(edge.to)]
    if (!from || !to) return []
    const under = edge.kind === 'under' ? underArrow(edge.id, edge.words, from, to, nodes) : undefined
    return [{ id: edge.id, type: 'ours' as const, source: edge.from, target: edge.to, data: { edge, from: boxOf(from), to: boxOf(to), under }, domAttributes: HIDDEN }]
  })
}

const boxOf = (n: CanvasNode): Box => ({ left: n.x, top: n.y, right: n.x + n.width, bottom: n.y + n.height })
const ORIGIN: Box = { left: 0, top: 0, right: 0, bottom: 0 }

/** An edge's line and its arrowhead. */
function routeOf(kind: Exclude<CanvasEdge['kind'], 'under'>, from: Box, to: Box): [line: string, head: string] {
  switch (kind) {
    case 'down':
      return [downPath(from, to, ORIGIN), headPath((to.left + to.right) / 2, to.top, 'down')]
    case 'back':
      return [backPath(from, to, ORIGIN), headPath(to.right, to.top + (to.bottom - to.top) / 3, 'left')]
    case 'across':
    case 'path':
      return [stepPath(from, to, ORIGIN), headPath(to.left, (to.top + to.bottom) / 2, 'right')]
  }
}

function CanvasEdgeLine({ data }: EdgeProps<OurEdge>) {
  if (!data) return null
  const { edge, from, to, under } = data
  if (edge.kind === 'under') {
    return (
      <g data-slot="flow-edge" data-look={edge.active ? 'active' : 'faint'}>
        <path d={under?.line} />
        <path d={under?.head} />
        <text x={under?.words.x} y={under?.words.y}>
          {edge.words}
        </text>
      </g>
    )
  }
  const [line, head] = routeOf(edge.kind, from, to)
  if (edge.kind === 'path') {
    return (
      <g data-slot="flow-edge" data-look={edge.bright ? 'bright' : 'faint'}>
        <path d={line} />
        <path d={head} />
      </g>
    )
  }
  return (
    <g data-slot="flow-edge">
      <path d={line} data-walked={edge.walked ? '' : undefined} data-optional={edge.optional ? '' : undefined} />
      <path d={head} data-walked={edge.walked ? '' : undefined} />
    </g>
  )
}

const nodeTypes = { ours: CanvasNodeContent }
const edgeTypes = { ours: CanvasEdgeLine }
