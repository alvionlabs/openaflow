import type { ReactNode, Ref } from 'react'
import { ArrowRight } from 'lucide-react'
import { buttonVariants } from '../../../components/ui/Button.tsx'
import { cn } from '../../../components/ui/cn.ts'
import type { RunHeader as Header } from '../flow/plan-view.ts'
import type { Chip } from '../runs-view.ts'
import './run-header.css'

/**
 * The run's header: the run's title and its muted meta line, then at the right end the run's `status` (the same dot
 * and word as its sidebar card, `runChip`) and `actions` (the ⋯ menu); then the progress row: the strip (one segment per flow step), `Wave N of M`, and, at its right end,
 * `Open the wave board` when `boardHref` is given. The title takes focus from script only (`titleRef`), after the
 * urgent banner opens this run.
 */
export function RunHeader({
  header,
  status,
  actions,
  boardHref,
  titleRef,
}: {
  header: Header
  status?: Chip | undefined
  actions?: ReactNode
  boardHref?: string
  titleRef?: Ref<HTMLHeadingElement>
}) {
  const done = header.segments.filter((s) => s === 'done').length
  const total = header.segments.length
  return (
    <header className="run-header">
      <div className="run-top">
        <div className="run-title">
          <h1 ref={titleRef} className="run-name" tabIndex={-1}>
            {header.title}
          </h1>
          {header.meta && <p className="run-sub muted">{header.meta}</p>}
        </div>
        {status && <span className={`status run-status ${status.cls}`}>{status.label}</span>}
        {actions}
      </div>
      {(total > 0 || header.wave !== undefined || boardHref !== undefined) && (
        <div className="run-meta">
          {total > 0 && (
            <span className="strip" role="img" aria-label={`${done} of ${total} steps done`}>
              {header.segments.map((s, i) => (
                <i key={i} className={s} />
              ))}
            </span>
          )}
          {header.wave !== undefined && <span className="mono muted run-wave">{header.wave}</span>}
          {boardHref !== undefined && (
            <a className={cn(buttonVariants({ variant: 'ghost', size: 'sm' }), 'ml-auto text-foreground no-underline')} href={boardHref} aria-label="Open the wave board">
              <span className="board-link-long">Open the wave board</span>
              <span className="board-link-short">Wave board</span>
              <ArrowRight data-icon="inline-end" />
            </a>
          )}
        </div>
      )}
    </header>
  )
}
