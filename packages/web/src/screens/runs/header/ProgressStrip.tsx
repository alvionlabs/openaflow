import { cn } from '../../../components/ui/cn.ts'
import type { Segment } from '../flow/card-view.ts'

/** The mark of one place on the path: done in the text color, the current one dimmed, the rest grey. */
const segmentClass: Record<Segment, string> = { done: 'bg-foreground', current: 'bg-foreground opacity-45', rest: 'bg-line' }

/** The run's progress: one segment for each place on the path, and the count of the done ones in words. Nothing with no segments. */
export function ProgressStrip({ segments }: { segments: Segment[] }) {
  if (segments.length === 0) return null
  const done = segments.filter((s) => s === 'done').length
  return (
    <span data-slot="progress-strip" className="flex min-h-7 flex-wrap content-center items-center gap-1" role="img" aria-label={`${done} of ${segments.length} steps done`}>
      {segments.map((s, i) => (
        <i key={i} data-state={s} className={cn('h-1 w-5 rounded-xs', segmentClass[s])} />
      ))}
    </span>
  )
}
