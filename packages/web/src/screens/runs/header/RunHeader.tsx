import type { ReactNode, Ref } from 'react'
import { ArrowRight } from 'lucide-react'
import { Status } from '../../../components/Status.tsx'
import { buttonVariants } from '../../../components/ui/Button.tsx'
import { cn } from '../../../components/ui/cn.ts'
import type { RunHeader as Header, Segment } from '../flow/plan-view.ts'
import type { Chip } from '../runs-view.ts'
import './run-header.css'

/** A step's mark: done steps in the text color, the current one dimmed, the rest grey. */
const segmentClass: Record<Segment, string> = { done: 'bg-foreground', current: 'bg-foreground opacity-45', rest: 'bg-line' }

/**
 * The run's header: the run's title and its muted meta line, then at the right end the run's `status` (the same dot
 * and word as its sidebar card, `runChip`) and `actions` (the ⋯ menu); then the progress row: the strip (one segment per flow step), `Wave N of M`, and, at its
 * right end, `auto` (the Auto-continue switch) and `Open the wave board` when `boardHref` is given. The row shows when
 * it has any of them, so a fix run's row holds the switch alone. The title takes focus from script only (`titleRef`), after the
 * urgent banner opens this run.
 */
export function RunHeader({
  header,
  status,
  actions,
  auto,
  boardHref,
  titleRef,
}: {
  header: Header
  status?: Chip | undefined
  actions?: ReactNode
  auto?: ReactNode
  boardHref?: string
  titleRef?: Ref<HTMLHeadingElement>
}) {
  const done = header.segments.filter((s) => s === 'done').length
  const total = header.segments.length
  return (
    <header className="mb-3 min-w-0 @sm/main:mb-6">
      <div className="flex min-w-0 items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <h1 ref={titleRef} className="text-xl leading-tight font-semibold wrap-anywhere @sm/main:text-2xl" tabIndex={-1}>
            {header.title}
          </h1>
          {header.meta && <p className="mt-1 text-[0.8125rem] wrap-anywhere text-muted-foreground">{header.meta}</p>}
        </div>
        {/* 88 px holds the longest word, `update pod`, so the dot sits on a rail as on the sidebar cards. It centers on the title's first line, level with the ⋯. */}
        {status && (
          <Status tone={status.cls} className="min-h-8 w-22 flex-none">
            {status.label}
          </Status>
        )}
        {actions}
      </div>
      {(total > 0 || header.wave !== undefined || auto !== undefined || boardHref !== undefined) && (
        // Top-aligned, each part 28 px tall (the small link's height): a failed save's reason under Auto-continue grows
        // the row down and moves nothing else.
        <div className="mt-2 flex flex-wrap items-start gap-x-4 gap-y-2 @sm/main:mt-3" role="group" aria-label="Run progress">
          {total > 0 && (
            <span data-slot="strip" className="flex min-h-7 flex-wrap content-center items-center gap-1" role="img" aria-label={`${done} of ${total} steps done`}>
              {header.segments.map((s, i) => (
                <i key={i} data-state={s} className={cn('h-1 w-5 rounded-xs', segmentClass[s])} />
              ))}
            </span>
          )}
          {header.wave !== undefined && <span className="inline-flex min-h-7 items-center font-mono text-[0.8125rem] text-muted-foreground tabular-nums">{header.wave}</span>}
          {(auto !== undefined || boardHref !== undefined) && (
            // The row's right end, also when it holds the switch alone (a fix run).
            <span className="ml-auto flex flex-wrap items-start gap-x-4 gap-y-2">
              {auto}
              {boardHref !== undefined && (
                <a className={cn(buttonVariants({ variant: 'ghost', size: 'sm' }), 'text-foreground no-underline')} href={boardHref} aria-label="Open the wave board">
                  {/* A narrow main column gets the short label, so the title keeps its room. */}
                  <span data-slot="board-link-long" className="hidden @sm/main:inline">
                    Open the wave board
                  </span>
                  <span data-slot="board-link-short" className="@sm/main:hidden">
                    Wave board
                  </span>
                  <ArrowRight data-icon="inline-end" />
                </a>
              )}
            </span>
          )}
        </div>
      )}
    </header>
  )
}
