import { createContext, use, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { Background, Handle, Position, ReactFlow, ReactFlowProvider, useReactFlow, type Edge, type EdgeProps, type Node, type NodeProps } from '@xyflow/react'
import '@xyflow/react/base.css'
import { backPath, downPath, headPath, stepPath, type Box } from '../../../board/geometry.ts'
import { canvasHeight, openingView, stepView, wholeView, type CanvasNode, type Size, type View } from './canvas-view.ts'
import { ZoomBar } from './ZoomBar.tsx'
import '../../../../theme/plain/connectors.css'

// The one place that knows React Flow, so a switch to another library changes only this folder. Its props are our own
// types, and Oxlint bans the import everywhere else.

export type { CanvasNode } from './canvas-view.ts'
/** An edge between two nodes: `down` inside a column, `across` to a later one, or `back` to an earlier one. */
export type CanvasEdge = { id: string; from: string; to: string; kind: 'down' | 'across' | 'back'; walked: boolean; optional: boolean }

type Props = {
  /** The name that a screen reader says for the canvas. */
  label: string
  nodes: readonly CanvasNode[]
  /** In drawing order: a later edge is on top. */
  edges: readonly CanvasEdge[]
  /** A node's content. The canvas hides it from screen readers, so the caller gives them the same content in reading order. */
  renderNode: (id: string) => ReactNode
  /** The node that the canvas opens on and follows. */
  focusId: string | undefined
}

/** How long a move of the view takes, and the distance of one arrow key. */
const MOVE_MS = 200
const ARROW_PX = 40
const ARROWS: Record<string, [x: number, y: number]> = { ArrowLeft: [1, 0], ArrowRight: [-1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] }
const MIN_ZOOM = 0.25

const duration = () => (window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : MOVE_MS)

/**
 * A view-only canvas with a dot grid: drag to pan, and Ctrl and the wheel to zoom. The box takes the width it gets and
 * is as high as the flow, up to 400 px. It draws nothing until it has a width and nodes.
 */
export function FlowCanvas(props: Props) {
  const { label, nodes } = props
  const boxRef = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(0)
  useLayoutEffect(() => {
    const el = boxRef.current
    if (!el || typeof ResizeObserver === 'undefined') return
    // At once, so the first paint has the canvas.
    setWidth(el.getBoundingClientRect().width)
    const observer = new ResizeObserver((entries) => {
      for (const e of entries) setWidth(e.contentRect.width)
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
  const height = ready ? canvasHeight(nodes, width) : 0
  return (
    <div className="rounded-lg border bg-background" data-slot="flow-canvas">
      <div ref={boxRef} className="relative rounded-[inherit]" style={{ height }}>
        {ready && (
          <ReactFlowProvider>
            <Surface {...props} label={label} size={{ width, height }} />
          </ReactFlowProvider>
        )}
      </div>
    </div>
  )
}

/** What the view shows. `opening` and `step` follow the current step, `whole` stays on the whole flow, and `own` is where the user left it. */
type Mode = 'opening' | 'step' | 'whole' | 'own'

function viewOf(mode: Mode, nodes: readonly CanvasNode[], focusId: string | undefined, size: Size): View | undefined {
  if (mode === 'own') return undefined
  if (mode === 'whole') return wholeView(nodes, size)
  const node = nodes.find((n) => n.id === focusId)
  return mode === 'step' && node ? stepView(node, size) : openingView(nodes, focusId, size)
}

function Surface({ label, nodes, edges, renderNode, focusId, size }: Props & { size: Size }) {
  const flow = useReactFlow()
  const mode = useRef<Mode>('opening')
  const lastMove = useRef<unknown>(null)
  const [opening] = useState(() => openingView(nodes, focusId, size))
  const [zoom, setZoom] = useState(opening.zoom)

  const show = (view: View | undefined, ms: number) => {
    if (view) void flow.setViewport(view, { duration: ms })
  }
  const pick = (next: Mode) => {
    mode.current = next
    show(viewOf(next, nodes, focusId, size), duration())
  }

  // Only a new current step or a new width moves the view. A Board refresh changes neither.
  const last = useRef({ focusId, width: size.width })
  useEffect(() => {
    const stepped = last.current.focusId !== focusId
    if (!stepped && last.current.width === size.width) return
    last.current = { focusId, width: size.width }
    show(viewOf(mode.current, nodes, focusId, size), stepped ? duration() : 0)
  })

  const flowNodes = useMemo(() => nodes.map(toFlowNode), [nodes])
  const flowEdges = useMemo(() => toFlowEdges(edges, nodes), [edges, nodes])

  const onKeyDown = (e: KeyboardEvent) => {
    const arrow = ARROWS[e.key]
    // Alt and an arrow goes back in the browser.
    if (!arrow || e.target !== e.currentTarget || e.altKey || e.ctrlKey || e.metaKey) return
    e.preventDefault()
    mode.current = 'own'
    const at = flow.getViewport()
    show({ ...at, x: at.x + arrow[0] * ARROW_PX, y: at.y + arrow[1] * ARROW_PX }, 0)
  }
  const zoomBy = (change: typeof flow.zoomIn) => {
    mode.current = 'own'
    void change({ duration: duration() })
  }

  return (
    <div className="absolute inset-0 rounded-[inherit]" role="group" aria-label={label} tabIndex={0} onKeyDown={onKeyDown}>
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
            if (e && e !== lastMove.current) mode.current = 'own'
            lastMove.current = e
          }}
          // The page keeps the plain wheel. Ctrl and the wheel counts as a pinch.
          zoomOnScroll={false}
          preventScrolling={false}
          zoomOnDoubleClick={false}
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

/**
 * React Flow draws an edge only between nodes with handles: these at first, then the ones it finds in the node's content.
 * Our edges take their ends from the boxes, so the handles only have to be there.
 */
const handles = [
  { type: 'source' as const, position: Position.Right, x: 0, y: 0 },
  { type: 'target' as const, position: Position.Left, x: 0, y: 0 },
]
const toFlowNode = ({ id, x, y, width, height }: CanvasNode): Node => ({ id, type: 'ours', position: { x, y }, width, height, handles, data: {}, domAttributes: HIDDEN })

type OurEdge = Edge<{ edge: CanvasEdge; from: Box; to: Box }, 'ours'>

function toFlowEdges(edges: readonly CanvasEdge[], nodes: readonly CanvasNode[]): OurEdge[] {
  const boxes = new Map(nodes.map((n): [string, Box] => [n.id, { left: n.x, top: n.y, right: n.x + n.width, bottom: n.y + n.height }]))
  return edges.flatMap((edge) => {
    const [from, to] = [boxes.get(edge.from), boxes.get(edge.to)]
    return from && to ? [{ id: edge.id, type: 'ours' as const, source: edge.from, target: edge.to, data: { edge, from, to }, domAttributes: HIDDEN }] : []
  })
}

const ORIGIN: Box = { left: 0, top: 0, right: 0, bottom: 0 }

/** An edge's line and its arrowhead. */
function routeOf(kind: CanvasEdge['kind'], from: Box, to: Box): [line: string, head: string] {
  switch (kind) {
    case 'down':
      return [downPath(from, to, ORIGIN), headPath((to.left + to.right) / 2, to.top, 'down')]
    case 'back':
      return [backPath(from, to, ORIGIN), headPath(to.right, to.top + (to.bottom - to.top) / 3, 'left')]
    case 'across':
      return [stepPath(from, to, ORIGIN), headPath(to.left, (to.top + to.bottom) / 2, 'right')]
  }
}

function CanvasEdgeLine({ data }: EdgeProps<OurEdge>) {
  if (!data) return null
  const { edge, from, to } = data
  const [line, head] = routeOf(edge.kind, from, to)
  return (
    <g data-slot="flow-edge">
      <path d={line} data-walked={edge.walked ? '' : undefined} data-optional={edge.optional ? '' : undefined} />
      <path d={head} data-walked={edge.walked ? '' : undefined} />
    </g>
  )
}

const nodeTypes = { ours: CanvasNodeContent }
const edgeTypes = { ours: CanvasEdgeLine }
