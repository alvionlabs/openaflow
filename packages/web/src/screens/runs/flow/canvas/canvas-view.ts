// Where the canvas looks: how high its box is, the view of the whole flow, and the view of one node. Pure, so FlowCanvas
// is only glue. A node's numbers are in the flow's own px, and a size is the box's, inside its border.

export type CanvasNode = { id: string; x: number; y: number; width: number; height: number }
export type Size = { width: number; height: number }
/** The flow is drawn `zoom` times its size, with its origin at (`x`, `y`) in the box. */
export type View = { x: number; y: number; zoom: number }

/** The box's most, so that it is 400 px with its border. */
const MAX_HEIGHT = 398
/** The space around the whole flow. */
const PAD = 24
/** The corner at the bottom left that the zoom bar takes, with 8 px around it (ZoomBar.tsx: its width, height, and place). */
export const ZOOM_BAR: Size = { width: 184, height: 56 }
/** The smallest zoom at which the canvas opens on the whole flow. Below it, the text is too small to read. */
const READABLE = 0.75

function boundsOf(nodes: readonly CanvasNode[]) {
  const left = Math.min(...nodes.map((n) => n.x))
  const top = Math.min(...nodes.map((n) => n.y))
  return { left, top, width: Math.max(...nodes.map((n) => n.x + n.width)) - left, height: Math.max(...nodes.map((n) => n.y + n.height)) - top }
}

/** The whole flow in the middle of the box, over `bottom` px of free space, and never enlarged. */
function fit(nodes: readonly CanvasNode[], size: Size, bottom: number): View {
  const b = boundsOf(nodes)
  const room = { width: size.width - 2 * PAD, height: size.height - PAD - bottom }
  const zoom = Math.max(0.01, Math.min(1, room.width / b.width, room.height / b.height))
  return { x: PAD + (room.width - b.width * zoom) / 2 - b.left * zoom, y: PAD + (room.height - b.height * zoom) / 2 - b.top * zoom, zoom }
}

/** Whether the zoom bar covers a node. */
const covered = (nodes: readonly CanvasNode[], view: View, size: Size) =>
  nodes.some((n) => n.x * view.zoom + view.x < ZOOM_BAR.width && (n.y + n.height) * view.zoom + view.y > size.height - ZOOM_BAR.height)

/** The box's height: the flow at 100% with the space around it, up to 398 px. It leaves room for the zoom bar only where a node needs it. */
export function canvasHeight(nodes: readonly CanvasNode[], width: number): number {
  const { height } = boundsOf(nodes)
  const snug = { width, height: height + 2 * PAD }
  return Math.min(MAX_HEIGHT, Math.ceil(covered(nodes, fit(nodes, snug, PAD), snug) ? height + PAD + ZOOM_BAR.height : snug.height))
}

/** The whole flow, clear of the zoom bar. */
export function wholeView(nodes: readonly CanvasNode[], size: Size): View {
  const view = fit(nodes, size, PAD)
  return covered(nodes, view, size) ? fit(nodes, size, ZOOM_BAR.height) : view
}

/** One node at 100%, in the middle of the box. A node taller than the box shows its top. */
export const stepView = (node: CanvasNode, size: Size): View => ({
  x: (size.width - node.width) / 2 - node.x,
  y: Math.max(PAD, (size.height - node.height) / 2) - node.y,
  zoom: 1,
})

/** What the canvas shows first: the whole flow when its text is still readable, else the node in focus. */
export function openingView(nodes: readonly CanvasNode[], focusId: string | undefined, size: Size): View {
  const whole = wholeView(nodes, size)
  const node = nodes.find((n) => n.id === focusId)
  return node && whole.zoom < READABLE ? stepView(node, size) : whole
}
