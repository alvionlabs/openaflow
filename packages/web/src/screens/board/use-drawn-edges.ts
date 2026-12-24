import { useCallback, useLayoutEffect, useRef, useState } from 'react'
import type { Box } from './geometry.ts'

/** An edge as the page draws it: its data, a key, and its SVG paths (`path`, and `head` for one with an arrowhead). */
export type DrawnEdge<E> = E & EdgePaths & { key: string }
export type EdgePaths = { path: string; head?: string }

/**
 * Draws a diagram's edges: it measures the nodes on the page and gives each edge its paths, again when the edges or the
 * box change, and once the fonts load. `frameRef` goes on the box that holds the nodes and the SVG, and `nodeRef(key)`
 * on each node. An edge with a node that isn't on the page is left out. The edges keep their order, and a later one is
 * on top. `route` gives an edge's paths in the box's own coordinates (geometry.ts). `edges` and `route` need to be
 * stable across renders, or each draw starts the next one.
 */
export function useDrawnEdges<E extends { from: string; to: string }>(edges: readonly E[], route: (edge: E, from: Box, to: Box, origin: Box) => EdgePaths) {
  const frameRef = useRef<HTMLDivElement>(null)
  const nodes = useRef(new Map<string, HTMLElement>())
  const [drawn, setDrawn] = useState<DrawnEdge<E>[]>([])
  const [size, setSize] = useState({ w: 0, h: 0 })

  const draw = useCallback(() => {
    const el = frameRef.current
    if (!el) return
    const origin = el.getBoundingClientRect()
    setDrawn(
      edges.flatMap((e) => {
        const from = nodes.current.get(e.from)?.getBoundingClientRect()
        const to = nodes.current.get(e.to)?.getBoundingClientRect()
        return from && to ? [{ ...e, ...route(e, from, to, origin), key: `${e.from}>${e.to}` }] : []
      }),
    )
    setSize({ w: origin.width, h: origin.height })
  }, [edges, route])

  useLayoutEffect(() => {
    draw()
    const el = frameRef.current
    const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(() => draw())
    if (el) observer?.observe(el)
    window.addEventListener('resize', draw)
    let live = true
    void document.fonts?.ready.then(() => live && draw())
    return () => {
      live = false
      observer?.disconnect()
      window.removeEventListener('resize', draw)
    }
  }, [draw])

  const nodeRef = (key: string) => (el: HTMLElement | null) => {
    if (el) nodes.current.set(key, el)
    else nodes.current.delete(key)
  }
  return { frameRef, nodeRef, drawn, size }
}
