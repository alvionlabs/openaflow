import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import type { BoardRepo } from '@openaflow/model'
import { cva } from 'class-variance-authority'
import { hashFor } from '../../selection.ts'
import { Eyebrow } from '../../components/Eyebrow.tsx'
import { Status } from '../../components/Status.tsx'
import { cn } from '../../components/ui/cn.ts'
import { Toggle } from '../../components/ui/Toggle.tsx'
import { Chip } from '../runs/Chip.tsx'
import { DocTitle } from '../runs/DocTitle.tsx'
import { EngineerView } from '../engineer/EngineerView.tsx'
import { buildWaveBoard, cardChip, engineerFor, filterState, type FilterState } from './board-view.ts'
import { edgePath } from './geometry.ts'
import '../../theme/plain/connectors.css'

type Props = { repo: BoardRepo; plan: string; slice?: string; now: number }
type DrawnEdge = { key: string; d: string; critical: boolean }

// One edge only, so the open card's border and fill win over the critical path's, and hover shows on a plain card alone.
// Muted text is too faint on the open card's fill in light, so its status takes the text color.
const cardVariants = cva('grid min-w-0 cursor-pointer gap-1.5 rounded-md border px-2.5 py-2.25 text-foreground motion-safe:transition-opacity', {
  variants: {
    edge: {
      open: 'border-foreground bg-hover **:data-[slot=status]:text-foreground',
      critical: 'border-muted-foreground bg-background',
      plain: 'bg-background hover:border-line',
    },
    dim: { true: 'opacity-35' },
  },
})

export function WaveBoard({ repo, plan, slice, now }: Props) {
  const board = useMemo(() => buildWaveBoard(repo, plan, now), [repo, plan, now])
  const boardKey = `${repo.id}/${plan}/${board?.sprint ?? ''}`
  const [picked, setPicked] = useState<FilterState>()
  const filters = filterState.forSprint(picked, boardKey)

  const frameRef = useRef<HTMLDivElement>(null)
  const cardRefs = useRef(new Map<string, HTMLElement>())
  const [drawn, setDrawn] = useState<DrawnEdge[]>([])
  const [size, setSize] = useState({ w: 0, h: 0 })

  const draw = useCallback(() => {
    const el = frameRef.current
    if (!el || !board) return
    const origin = el.getBoundingClientRect()
    const next: DrawnEdge[] = []
    for (const e of board.edges) {
      const a = cardRefs.current.get(e.from)?.getBoundingClientRect()
      const b = cardRefs.current.get(e.to)?.getBoundingClientRect()
      if (a && b) next.push({ key: `${e.from}>${e.to}`, d: edgePath(a, b, origin), critical: e.critical })
    }
    // Critical edges go last, so they sit on top where edges cross.
    next.sort((x, y) => Number(x.critical) - Number(y.critical))
    setDrawn(next)
    setSize({ w: origin.width, h: origin.height })
  }, [board])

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

  const openCard = board?.columns.flatMap((c) => c.cards).find((c) => c.code === slice)
  const engineer = openCard && board?.sprint !== undefined ? engineerFor(repo, plan, board.sprint, openCard.code) : undefined

  // Bring the engineer view into sight when a slice opens; on a narrow screen it sits below the board.
  const viewRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (openCard) viewRef.current?.scrollIntoView?.({ block: 'nearest' })
  }, [openCard?.code]) // the open slice, not the card object, which every Board event replaces

  if (!board) return null
  if (board.columns.length === 0) {
    return (
      <p className="py-3 text-muted-foreground">{board.sprint === undefined ? 'No sprint with a doc yet.' : `Sprint ${board.sprint} isn't drafted yet.`}</p>
    )
  }

  const open = (code: string) => {
    window.location.hash = hashFor({ repoId: repo.id, plan }, 'board', code)
  }
  const onCardKey = (e: KeyboardEvent, code: string) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault()
      open(code)
    }
  }
  const onBoardKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape' && slice !== undefined) window.location.hash = hashFor({ repoId: repo.id, plan }, 'board')
  }
  return (
    <section className="grid min-w-0 gap-3" aria-label="Wave board" onKeyDown={onBoardKey}>
      <div className="grid gap-2.5">
        <Eyebrow>{board.caption}</Eyebrow>
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Filter cards by state">
          {filterState.ORDER.map((s) => {
            const chip = cardChip(s)
            return (
              <Toggle
                key={s}
                variant="outline"
                size="sm"
                pressed={filterState.isOn(filters, s)}
                onPressedChange={() => setPicked(filterState.toggle(filters, s))}
              >
                {/* Its word sets its own color, so the Toggle's hover reaches it by name. */}
                <Status tone={chip.cls} className="gap-1 group-hover/toggle:text-foreground">
                  {chip.label} <span className="font-mono font-semibold tabular-nums">{board.counts[s]}</span>
                </Status>
              </Toggle>
            )
          })}
        </div>
      </div>
      <div className="min-w-0 overflow-x-auto rounded-lg border bg-card p-3" role="region" aria-label="Waves" tabIndex={0}>
        {/* Each column is 220 px at least. The board is never narrower than its columns, so the edges reach the last one. */}
        <div className="relative grid min-w-min auto-cols-[minmax(13.75rem,1fr)] grid-flow-col gap-10 px-1 pt-1.5 pb-2.5" ref={frameRef}>
          <svg data-slot="board-edges" className="pointer-events-none absolute inset-0 z-0 overflow-visible" aria-hidden="true" width={size.w} height={size.h} viewBox={`0 0 ${size.w} ${size.h}`}>
            {drawn.map((e) => (
              <path key={e.key} d={e.d} data-critical={e.critical ? '' : undefined} />
            ))}
          </svg>
          {board.columns.map((col) => (
            <div key={col.wave} className="relative z-1 grid min-w-0 content-start gap-2.5">
              <h3 className="flex justify-between gap-2 font-mono text-[0.8125rem] leading-tight font-semibold tracking-normal text-muted-foreground">
                <span>Wave {col.wave}</span>
                <span>{col.status}</span>
              </h3>
              {col.cards.map((c) => {
                const isOpen = c.code === slice
                const dim = filterState.isDimmed(filters, c)
                return (
                  <div
                    key={c.code}
                    ref={(el) => {
                      if (el) cardRefs.current.set(c.code, el)
                      else cardRefs.current.delete(c.code)
                    }}
                    className={cardVariants({ edge: isOpen ? 'open' : c.critical ? 'critical' : 'plain', dim })}
                    role="button"
                    tabIndex={0}
                    data-critical={c.critical ? '' : undefined}
                    data-dim={dim ? '' : undefined}
                    aria-current={isOpen ? 'true' : undefined}
                    aria-label={`${c.code}: ${c.title}, ${cardChip(c.state).label}${c.critical ? ', on the critical path' : ''}`}
                    onClick={() => open(c.code)}
                    onKeyDown={(e) => onCardKey(e, c.code)}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-[0.8125rem] leading-none font-medium">{c.code}</span>
                      <Chip chip={cardChip(c.state)} />
                    </div>
                    <span className="text-sm leading-snug wrap-anywhere">
                      <DocTitle text={c.title} />
                    </span>
                    {c.meta !== '' && <span className={cn('font-mono text-xs wrap-anywhere text-muted-foreground', isOpen && 'text-foreground')}>{c.meta}</span>}
                  </div>
                )
              })}
            </div>
          ))}
        </div>
      </div>
      {openCard && (
        <div ref={viewRef}>
          <EngineerView
            key={openCard.code}
            repo={repo}
            code={openCard.code}
            title={openCard.title}
            chip={cardChip(openCard.state)}
            slice={openCard.slice}
            agent={engineer}
            now={now}
          />
        </div>
      )}
    </section>
  )
}
