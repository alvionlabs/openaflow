import type { MouseEvent } from 'react'
import { ChevronDown, ChevronRight, Plus } from 'lucide-react'
import { StatusSign } from '../../../components/StatusSign.tsx'
import { Button, buttonVariants } from '../../../components/ui/Button.tsx'
import { cn } from '../../../components/ui/cn.ts'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '../../../components/ui/Collapsible.tsx'
import { hashFor, newSessionHash } from '../../../selection.ts'
import { moreButtonId } from '../repo-actions/remove-flow.ts'
import type { RunSummary } from '@openaflow/model'
import { onRowClass, RepoMenu } from './RepoMenu.tsx'
import { SidebarRun, WrappedName } from './SidebarRun.tsx'
import type { RepoGroup as Group } from './sidebar-view.ts'

type Props = {
  group: Group
  selected: RunSummary | undefined
  folded: boolean
  onFold: (folded: boolean) => void
  auto: (run: RunSummary) => boolean
  /** Remove repo, picked from the ⋯ menu. Without it, the row has no ⋯. */
  onRemove?: (() => void) | undefined
  /** A click on the +. */
  onNewSession: (e: MouseEvent) => void
}

const NEEDS_YOU = 'A run here needs you'
const notesWords = (n: number) => `${n} ${n === 1 ? 'note' : 'notes'} for the whole repo`

/** A 44 px target around a 24 px button on a touch screen. */
const touchClass = "relative [@media(hover:none)]:after:absolute [@media(hover:none)]:after:-inset-2.75 [@media(hover:none)]:after:content-['']"

/**
 * One repo: its row, then its runs. The row holds the fold chevron, the name as a link to the repo's own page with the
 * count of its notes, the needs-you dot while it is folded, the ⋯, and the + that starts work here. Both show on hover.
 * A folded repo that holds the open run takes the fill of a selected run, so you see where you are.
 */
export function RepoGroup({ group, selected, folded, onFold, auto, onRemove, onNewSession }: Props) {
  const { repo, runs } = group
  const label = group.hint === undefined ? repo.name : `${repo.name} (${group.hint})`
  const isOpen = (run: RunSummary) => selected !== undefined && hashFor(run) === hashFor(selected) && run.repo === selected.repo
  const holdsOpen = folded && runs.some((r) => isOpen(r.run))
  const own = !runs.some((r) => r.run === group.row) && isOpen(group.row)
  const Chevron = folded ? ChevronRight : ChevronDown
  return (
    <Collapsible open={!folded} onOpenChange={(open) => onFold(!open)} render={<li />} className="grid min-w-0" data-slot="repo-group">
      <div className={cn('group/repo flex min-w-0 items-start gap-1 rounded-lg px-1 py-1', (holdsOpen || own) && 'bg-hover')} data-slot="repo-row">
        <CollapsibleTrigger render={<Button variant="ghost" size="icon-xs" className={cn(touchClass, 'text-muted-foreground aria-expanded:bg-transparent aria-expanded:hover:bg-hover')} />} aria-label={`Runs in ${label}`}>
          <Chevron />
        </CollapsibleTrigger>
        <a
          className="min-w-0 py-0.5 text-sm/5 wrap-anywhere text-foreground no-underline hover:text-foreground hover:underline"
          href={group.href}
          title={repo.path}
          aria-current={own ? 'true' : undefined}
          aria-label={[label, ...(group.notes > 0 ? [notesWords(group.notes)] : []), ...(holdsOpen ? ['holds the open run'] : [])].join(', ')}
        >
          <b className="font-semibold">
            <WrappedName name={repo.name} />
          </b>
          {group.hint !== undefined && <span className="text-muted-foreground"> {group.hint}</span>}
          {group.notes > 0 && (
            <span className="ml-1.5 font-mono text-xs text-muted-foreground" title={notesWords(group.notes)} data-slot="repo-notes">
              {group.notes}
            </span>
          )}
        </a>
        {folded && group.needsYou && (
          <span className="flex min-h-6 items-center" role="img" aria-label={NEEDS_YOU} title={NEEDS_YOU} data-slot="repo-needs-you">
            <StatusSign sign="needs-you" />
          </span>
        )}
        <span className="ml-auto flex flex-none items-center gap-1 [@media(hover:none)]:gap-5">
          {onRemove && <RepoMenu repoName={label} triggerId={moreButtonId(repo)} newSession={newSessionHash(repo.id)} onNewSession={onNewSession} onRemove={onRemove} />}
          <a className={cn(buttonVariants({ variant: 'ghost', size: 'icon-xs' }), touchClass, onRowClass, 'text-foreground')} href={newSessionHash(repo.id)} aria-label={`New session in ${label}`} title="New session" onClick={onNewSession}>
            <Plus className="size-4" />
          </a>
        </span>
      </div>
      {group.trouble !== undefined && <p className={mutedClass}>{group.trouble}</p>}
      <CollapsibleContent>
        {runs.length > 0 ? (
          <ul className="grid min-w-0 gap-0.5" aria-label={`Runs in ${label}`}>
            {runs.map((r) => (
              // By its id: the link keeps its focus when the run gets a plan, and so another hash.
              <li key={r.run.id ?? r.href} className="min-w-0">
                <SidebarRun item={r} selected={isOpen(r.run)} auto={auto(r.run)} />
              </li>
            ))}
          </ul>
        ) : (
          group.trouble === undefined && <p className={mutedClass}>No runs yet</p>
        )}
      </CollapsibleContent>
    </Collapsible>
  )
}

/** Under the repo's name: 32 px in, where the name starts. */
const mutedClass = 'py-1 pr-2 pl-8 text-xs wrap-anywhere text-muted-foreground'
