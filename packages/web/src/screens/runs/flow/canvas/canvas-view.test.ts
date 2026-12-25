import { describe, expect, it } from 'vitest'
import { openingMode, viewOf, wholeView, ZOOM_BAR, type CanvasNode, type Size, type View } from './canvas-view.ts'

const node = (id: string, x: number, y: number, width = 188, height = 84): CanvasNode => ({ id, x, y, width, height })
/** Where a node shows in the box, in screen px. */
const shown = (n: CanvasNode, v: View) => ({ left: n.x * v.zoom + v.x, top: n.y * v.zoom + v.y, right: (n.x + n.width) * v.zoom + v.x, bottom: (n.y + n.height) * v.zoom + v.y })
/** A flow `height` px tall: a step at the top left, and the current step at the bottom right. */
const flow = (height: number, x = 400) => [node('first', 0, 0), node('now', x, height - 84)]

describe('the opening view', () => {
  const size = { width: 1000, height: 398 }
  const openingView = (nodes: CanvasNode[], focusId: string | undefined, s: Size) => viewOf(openingMode(nodes, focusId, s), nodes, focusId, s)

  it('shows the whole flow at 75% zoom or more, else the current step at 100%', () => {
    // 350 px of the box are free: 466 px of flow fits at 75.1%, and 467 px at 74.9%.
    const above = openingView(flow(466), 'now', size)
    expect(above.zoom).toBeCloseTo(350 / 466)
    expect(above).toEqual(wholeView(flow(466), size))
    const below = openingView(flow(467), 'now', size)
    expect(below.zoom).toBe(1)
    const at = shown(flow(467)[1]!, below)
    expect([(at.left + at.right) / 2, (at.top + at.bottom) / 2]).toEqual([500, 199])
    // With no current step there is only the whole flow. A small flow is never enlarged.
    expect(openingView(flow(2000), undefined, size)).toEqual(wholeView(flow(2000), size))
    expect(openingView(flow(200), 'now', size).zoom).toBe(1)
    // A step taller than the box shows its top.
    expect(shown(node('now', 0, 3000, 188, 500), openingView([node('first', 0, 0), node('now', 0, 3000, 188, 500)], 'now', size)).top).toBeGreaterThan(0)
  })

  it('the whole flow is inside the box and clear of the zoom bar, at any size', () => {
    const covered = (nodes: CanvasNode[], v: View, s: Size) => nodes.some((n) => shown(n, v).left < ZOOM_BAR.width && shown(n, v).bottom > s.height - ZOOM_BAR.height)
    // The last one has a step at the bottom left, where the zoom bar is.
    for (const nodes of [flow(84), flow(200), flow(3000), flow(200, 880), [...flow(200, 880), node('left', 0, 116)]]) {
      for (const [width, height] of [[300, 298], [300, 398], [442, 398], [1000, 298], [1000, 598]] as const) {
        const s = { width, height }
        const v = wholeView(nodes, s)
        for (const n of nodes) {
          const at = shown(n, v)
          expect(Math.min(at.left, at.top, width - at.right, s.height - at.bottom), `${n.id} at ${width} x ${height}`).toBeGreaterThan(0)
        }
        expect(covered(nodes, v, s), `${nodes.length} nodes at ${width} x ${height}`).toBe(false)
      }
    }
  })
})
