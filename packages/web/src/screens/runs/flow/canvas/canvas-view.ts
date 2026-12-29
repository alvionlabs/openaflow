// Where the canvas looks: the view of the whole flow, the view of one node, and which one it opens on. Pure, so
// FlowCanvas is only glue. A node's numbers are in the flow's own px, and a size is the box's, inside its border.

export type CanvasNode = { id: string; x: number; y: number; width: number; height: number }
export type Size = { width: number; height: number }
/** The flow is drawn `zoom` times its size, with its origin at (`x`, `y`) in the box. */
export type View = { x: number; y: number; zoom: number }
/** The color of the box's border, from the run's state. `finished`: nothing gives it yet. */
export type FlowTone = 'blocked' | 'needs-you' | 'finished'

/** The space around the whole flow. */
const PAD = 24
/** The corner at the bottom left that the zoom bar takes, with 8 px around it (ZoomBar.tsx: its width, height, and place). */
export const ZOOM_BAR: Size = { width: 184, height: 56 }
/** The corner at the top right that the status word takes, with its margin (FlowCanvas.tsx places it). */
export const STATUS_WORD: Size = { width: 128, height: 36 }
/** The smallest zoom at which the canvas opens on the whole flow. Below it, the text is too small to read. */
const READABLE = 0.75

function boundsOf(nodes: readonly CanvasNode[]) {
  const left = Math.min(...nodes.map((n) => n.x))
  const top = Math.min(...nodes.map((n) => n.y))
  return { left, top, width: Math.max(...nodes.map((n) => n.x + n.width)) - left, height: Math.max(...nodes.map((n) => n.y + n.height)) - top }
}

/** The whole flow in the middle of the box, with `top` and `bottom` px of free space, and never enlarged. */
function fit(nodes: readonly CanvasNode[], size: Size, top: number, bottom: number): View {
  const b = boundsOf(nodes)
  const room = { width: size.width - 2 * PAD, height: size.height - top - bottom }
  const zoom = Math.max(0.01, Math.min(1, room.width / b.width, room.height / b.height))
  return { x: PAD + (room.width - b.width * zoom) / 2 - b.left * zoom, y: top + (room.height - b.height * zoom) / 2 - b.top * zoom, zoom }
}

/** Whether the zoom bar covers a node. */
const underBar = (nodes: readonly CanvasNode[], view: View, size: Size) =>
  nodes.some((n) => n.x * view.zoom + view.x < ZOOM_BAR.width && (n.y + n.height) * view.zoom + view.y > size.height - ZOOM_BAR.height)

/** Whether the status word covers a node. */
const underWord = (nodes: readonly CanvasNode[], view: View, size: Size) =>
  nodes.some((n) => (n.x + n.width) * view.zoom + view.x > size.width - STATUS_WORD.width && n.y * view.zoom + view.y < STATUS_WORD.height)

/** The whole flow, clear of the zoom bar and of the status word. */
export function wholeView(nodes: readonly CanvasNode[], size: Size): View {
  let top = PAD
  let bottom = PAD
  let view = fit(nodes, size, top, bottom)
  // Room for one corner moves the flow toward the other one, so each is asked again.
  for (;;) {
    if (bottom < ZOOM_BAR.height && underBar(nodes, view, size)) bottom = ZOOM_BAR.height
    else if (top < STATUS_WORD.height && underWord(nodes, view, size)) top = STATUS_WORD.height
    else return view
    view = fit(nodes, size, top, bottom)
  }
}

/** One node at 100%, in the middle of the box. A node taller than the box shows its top. */
const stepView = (node: CanvasNode, size: Size): View => ({
  x: (size.width - node.width) / 2 - node.x,
  y: Math.max(PAD, (size.height - node.height) / 2) - node.y,
  zoom: 1,
})

/** Whether the whole node is in the box. */
export const inView = (node: CanvasNode, view: View, size: Size): boolean =>
  node.x * view.zoom + view.x >= 0 && node.y * view.zoom + view.y >= 0 && (node.x + node.width) * view.zoom + view.x <= size.width && (node.y + node.height) * view.zoom + view.y <= size.height

/** Whether the whole flow is in the box, clear of the zoom bar and of the status word. */
export const isClear = (nodes: readonly CanvasNode[], view: View, size: Size): boolean =>
  nodes.every((n) => inView(n, view, size)) && !underBar(nodes, view, size) && !underWord(nodes, view, size)

/**
 * The view while the box goes from one width to another. It follows the width in a straight line, as the box's right edge
 * does, so a node that is in view at both ends is in view all the way.
 */
export function slideView(from: { view: View; width: number }, to: { view: View; width: number }, width: number): View {
  const done = from.width === to.width ? 1 : Math.min(1, Math.max(0, (width - from.width) / (to.width - from.width)))
  const at = (key: keyof View) => from.view[key] + (to.view[key] - from.view[key]) * done
  return { x: at('x'), y: at('y'), zoom: at('zoom') }
}

/** What the canvas shows first: the whole flow when its text is still readable, else the node in focus. */
export const openingMode = (nodes: readonly CanvasNode[], focusId: string | undefined, size: Size): 'step' | 'whole' =>
  focusId !== undefined && wholeView(nodes, size).zoom < READABLE ? 'step' : 'whole'

/** The view of the node in focus, or of the whole flow, also when no node is in focus. */
export function viewOf(mode: 'step' | 'whole', nodes: readonly CanvasNode[], focusId: string | undefined, size: Size): View {
  const node = mode === 'step' ? nodes.find((n) => n.id === focusId) : undefined
  return node ? stepView(node, size) : wholeView(nodes, size)
}

/** How far the arrow back runs under the cards, its corner radius, and where its words sit under it. */
const UNDER = 32
const UNDER_CORNER = 10
const WORDS_BASE = 19
const WORDS_END = 24
/** One letter of its words: Geist Mono at 12 px (connectors.css). */
const LETTER = 7.2

/** `words`: the middle of their base line. `box`: all that the arrow takes, so a view can leave room for it. */
export type UnderArrow = { line: string; head: string; words: { x: number; y: number }; box: CanvasNode }

/** The arrow from the middle of one node back to the middle of another one, under every node between the two. */
export function underArrow(id: string, words: string, from: CanvasNode, to: CanvasNode, nodes: readonly CanvasNode[]): UnderArrow {
  const [x1, x2] = [from.x + from.width / 2, to.x + to.width / 2]
  const [left, right] = [Math.min(x1, x2), Math.max(x1, x2)]
  const bottom = Math.max(...nodes.filter((n) => n.x < right && n.x + n.width > left).map((n) => n.y + n.height))
  const y = bottom + UNDER
  const r = Math.min(UNDER_CORNER, (right - left) / 2) * Math.sign(x2 - x1)
  const up = y - Math.abs(r)
  const tip = to.y + to.height
  const wide = Math.max(right - left, words.length * LETTER)
  const middle = (left + right) / 2
  return {
    line: `M${x1} ${from.y + from.height} L${x1} ${up} Q${x1} ${y} ${x1 + r} ${y} L${x2 - r} ${y} Q${x2} ${y} ${x2} ${up} L${x2} ${tip}`,
    head: `M${x2 - 4} ${tip + 5} L${x2} ${tip} L${x2 + 4} ${tip + 5}`,
    words: { x: middle, y: y + WORDS_BASE },
    box: { id, x: middle - wide / 2, y: bottom, width: wide, height: UNDER + WORDS_END },
  }
}
