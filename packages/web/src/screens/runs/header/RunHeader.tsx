import type { ReactNode, Ref } from 'react'
import { ArrowRight } from 'lucide-react'
import { Status } from '../../../components/Status.tsx'
import { buttonVariants } from '../../../components/ui/Button.tsx'
import { cn } from '../../../components/ui/cn.ts'
import type { RunHeader as Header } from '../flow/plan-view.ts'
import type { Chip } from '../runs-view.ts'
import { ProgressStrip } from './ProgressStrip.tsx'
import { RunTitle } from './RunTitle.tsx'

/**
 * The run's header: the run's title and its muted meta line, then at the right end the run's `status` (a dot
 * and a word, `runChip`, for the sign it has in the sidebar; not given when the run flow shows it) and `actions` (the header menu); then the progress row: the progress strip,
 * `Wave N of M`, and, at its right end, `auto` (the Auto-continue switch) and `Open the wave board` when `boardHref` is
 * given. The row shows when it has any of them. A saved run's title can be renamed in
 * place (`RunTitle`). The title takes focus from script only (`titleRef`), after the urgent banner opens this run.
 */
export function RunHeader({
  header,
  runKey,
  status,
  actions,
  auto,
  boardHref,
  titleRef,
}: {
  header: Header
  /** The run's key on the page (`useRunKey`). */
  runKey: string
  status?: Chip | undefined
  actions?: ReactNode
  auto?: ReactNode
  boardHref?: string
  titleRef?: Ref<HTMLHeadingElement>
}) {
  return (
    <header className="mb-3 min-w-0 @sm/main:mb-6">
      <div className="flex min-w-0 items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <RunTitle key={header.rename ? runKey : ''} title={header.title} quiet={header.quiet === true} rename={header.rename} titleRef={titleRef} />
          {header.meta && <p className="mt-1 text-[0.8125rem] wrap-anywhere text-muted-foreground">{header.meta}</p>}
        </div>
        {/* 88 px holds the longest word, `update pod`, so the dot sits on a rail on every run. It centers on the title's first line, level with the ⋯. */}
        {status && (
          <Status tone={status.cls} className="min-h-8 w-22 flex-none">
            {status.label}
          </Status>
        )}
        {actions}
      </div>
      {(header.segments.length > 0 || header.wave !== undefined || auto !== undefined || boardHref !== undefined) && (
        // Top-aligned, each part 28 px tall (the small link's height): a failed save's reason under Auto-continue grows
        // the row down and moves nothing else.
        <div className="mt-2 flex flex-wrap items-start gap-x-4 gap-y-2 @sm/main:mt-3" role="group" aria-label="Run progress">
          <ProgressStrip segments={header.segments} />
          {header.wave !== undefined && <span className="inline-flex min-h-7 items-center font-mono text-[0.8125rem] text-muted-foreground tabular-nums">{header.wave}</span>}
          {(auto !== undefined || boardHref !== undefined) && (
            // The row's right end, also when it holds the switch alone.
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
