import { describe, expect, it } from 'vitest'
import { inView, openingMode, slideView, STATUS_WORD, underArrow, viewOf, wholeView, ZOOM_BAR, type CanvasNode, type Size, type View } from './canvas-view.ts'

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

  it('the whole flow stays clear of the corners', () => {
    // The zoom bar at the bottom left, and the status word at the top right.
    const covered = (nodes: CanvasNode[], v: View, s: Size) =>
      nodes.some((n) => shown(n, v).left < ZOOM_BAR.width && shown(n, v).bottom > s.height - ZOOM_BAR.height) ||
      nodes.some((n) => shown(n, v).right > s.width - STATUS_WORD.width && shown(n, v).top < STATUS_WORD.height)
    // The last ones have a step in a corner: at the bottom left, and at the top right. Five stages fill the widest box.
    const wide = [...flow(200, 880), node('left', 0, 116)]
    const corners = [node('a', 0, 0), node('top', 880, 0), node('left', 0, 316)]
    for (const nodes of [flow(84), flow(200), flow(3000), flow(200, 880), wide, corners, [node('a', 0, 0), node('top', 880, 0), node('low', 440, 266)]]) {
      for (const [width, height] of [[300, 298], [300, 398], [442, 398], [1000, 298], [1000, 598], [1118, 398]] as const) {
        const s = { width, height }
        const v = wholeView(nodes, s)
        for (const n of nodes) {
          const at = shown(n, v)
          expect(Math.min(at.left, at.top, width - at.right, s.height - at.bottom), `${n.id} at ${width} x ${height}`).toBeGreaterThan(0)
        }
        expect(covered(nodes, v, s), `${nodes.length} nodes at ${width} x ${height}`).toBe(false)
      }
    }
    // An arrow under the cards, with its words: under every card between its two ends, also a lower one that it only passes.
    const row = [node('a', 0, 60), node('b', 232, 0, 188, 300), node('c', 464, 60)]
    for (const [from, to, words] of [[row[2]!, row[0]!, 'back'], [row[0]!, row[2]!, 'words much wider than the flow '.repeat(4)]] as const) {
      const { line, box, words: at } = underArrow('back', words, from, to, row)
      const numbers = line.match(/-?[\d.]+/g)!.map(Number)
      const lowest = Math.max(...numbers.filter((_, i) => i % 2 === 1))
      expect([numbers[0], numbers.at(-2)]).toEqual([from.x + 94, to.x + 94])
      expect(lowest).toBeGreaterThan(300)
      expect([at.y > lowest, box.y + box.height > at.y, box.x <= 94, box.x + box.width >= 558]).toEqual([true, true, true, true])
      for (const [width, height] of [[318, 398], [1118, 298], [1118, 398]] as const) {
        const s = { width, height }
        const v = wholeView([...row, box], s)
        const shownBox = shown(box, v)
        expect(Math.min(shownBox.left, width - shownBox.right, height - shownBox.bottom), `${words} at ${width} x ${height}`).toBeGreaterThan(0)
        expect(covered([...row, box], v, s)).toBe(false)
      }
    }
  })
})

describe('the slide to another width', () => {
  it('keeps the step in view all the way, from the view of any width to that of any other', () => {
    const nodes = flow(700)
    const at = (width: number) => ({ width, view: viewOf(openingMode(nodes, 'now', { width, height: 398 }), nodes, 'now', { width, height: 398 }) })
    // From a view that the user moved, with the step at the right edge.
    const moved = { width: 1000, view: { x: 1000 - 588 * 1.2, y: -600, zoom: 1.2 } }
    for (const [from, to] of [[at(1000), at(318)], [at(318), at(1000)], [moved, at(318)]] as const) {
      expect(slideView(from, to, from.width)).toEqual(from.view)
      expect(slideView(from, to, to.width)).toEqual(to.view)
      for (let i = 0; i <= 10; i++) {
        const width = from.width + ((to.width - from.width) * i) / 10
        const card = shown(nodes[1]!, slideView(from, to, width))
        expect(card.left >= -0.01 && card.right <= width + 0.01, `${from.width} to ${to.width}, at ${width}`).toBe(true)
      }
    }
    expect([inView(nodes[1]!, at(318).view, { width: 318, height: 398 }), inView(nodes[1]!, at(318).view, { width: 200, height: 398 })]).toEqual([true, false])
  })
})
