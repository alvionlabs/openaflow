import { useCallback, useLayoutEffect, useRef, useState } from 'react'
import type { CanvasNode } from './canvas/FlowCanvas.tsx'

const same = (a: readonly CanvasNode[], b: readonly CanvasNode[]) =>
  a.length === b.length && a.every((n, i) => (['id', 'x', 'y', 'width', 'height'] as const).every((k) => n[k] === b[i]![k]))

/**
 * Reads the place and size of each node from a grid that the browser laid out, from its left edge and its middle line, so a
 * grid that gets higher moves nothing on that line. Again when `source` or the grid changes,
 * and once the fonts load. `gridRef` goes on the grid, and `nodeRef(id)` on each node in it. The answer names the
 * `source` it was measured from, so the two always agree. Undefined until the first measure.
 */
export function useFlowLayout<T>(source: T) {
  const gridRef = useRef<HTMLDivElement>(null)
  const els = useRef(new Map<string, HTMLElement>())
  const [layout, setLayout] = useState<{ source: T; nodes: CanvasNode[] }>()

  const measure = useCallback(() => {
    const origin = gridRef.current?.getBoundingClientRect()
    if (!origin) return
    const middle = origin.top + origin.height / 2
    const nodes = [...els.current].map(([id, el]): CanvasNode => {
      const box = el.getBoundingClientRect()
      return { id, x: box.left - origin.left, y: box.top - middle, width: box.width, height: box.height }
    })
    setLayout((prev) => {
      if (!prev || !same(prev.nodes, nodes)) return { source, nodes }
      return prev.source === source ? prev : { source, nodes: prev.nodes }
    })
  }, [source])

  useLayoutEffect(() => {
    measure()
    const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(measure)
    if (gridRef.current) observer?.observe(gridRef.current)
    let live = true
    void document.fonts?.ready.then(() => live && measure())
    return () => {
      live = false
      observer?.disconnect()
    }
  }, [measure])

  const nodeRef = (id: string) => (el: HTMLElement | null) => {
    if (el) els.current.set(id, el)
    else els.current.delete(id)
  }
  return { gridRef, nodeRef, layout }
}
