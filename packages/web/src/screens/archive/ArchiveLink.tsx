import type { ArchivedRun } from '@openaflow/model'
import { buttonVariants } from '../../components/ui/Button.tsx'
import { cn } from '../../components/ui/cn.ts'
import { archiveHash, newRuns } from './archive-view.ts'

/** The sidebar's way to the Archive, with the number of new runs. */
export function ArchiveLink({ rows, open }: { rows: readonly ArchivedRun[]; open: boolean }) {
  const { count, label } = newRuns(rows)
  return (
    <a
      className={cn(buttonVariants({ variant: 'ghost' }), 'w-full justify-start text-foreground no-underline aria-[current=page]:bg-muted')}
      href={archiveHash()}
      aria-label={label}
      aria-current={open ? 'page' : undefined}
    >
      Archive
      {count > 0 && <span className="font-mono text-xs text-muted-foreground tabular-nums">{count}</span>}
    </a>
  )
}
