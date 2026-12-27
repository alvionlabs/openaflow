import type { MouseEvent } from 'react'
import type { BoardRepo, RunSummary } from '@openaflow/model'
import { RepoGroup } from './RepoGroup.tsx'
import type { RepoGroup as Group } from './sidebar-view.ts'

type Props = {
  groups: readonly Group[]
  selected: RunSummary | undefined
  /** The folded repos, by path. */
  folded: ReadonlySet<string>
  onFold: (path: string, folded: boolean) => void
  /** Whether a repo's row gets the ⋯ button: the repo can be removed. */
  removable: (repo: BoardRepo) => boolean
  /** Remove repo, picked from a row's ⋯ menu: it opens the screen's confirm dialog. */
  onRemove: (repo: BoardRepo) => void
  /** Whether the board sends `continue` for this run by itself (`switchView`): the run gets the fast-forward icon. */
  auto: (run: RunSummary) => boolean
  /** A click on a repo's +. */
  onNewSession: (e: MouseEvent) => void
}

/**
 * The runs, grouped by repo. A long list scrolls in its own row of the sidebar, so New session, Add repo, and Settings
 * stay in view. Its 4 px of padding is room for the whole focus ring, which the scroll box would clip.
 */
export function RunsList({ groups, selected, folded, onFold, removable, onRemove, auto, onNewSession }: Props) {
  return (
    <nav className="-m-1 min-h-0 min-w-0 overflow-x-hidden overflow-y-auto p-1 @max-3xl/app:overflow-visible" aria-label="Runs">
      <ul className="grid min-w-0 gap-2.5">
        {groups.map((g) => (
          <RepoGroup
            key={g.repo.path}
            group={g}
            selected={selected}
            folded={folded.has(g.repo.path)}
            onFold={(f) => onFold(g.repo.path, f)}
            auto={auto}
            onRemove={removable(g.repo) ? () => onRemove(g.repo) : undefined}
            onNewSession={onNewSession}
          />
        ))}
      </ul>
    </nav>
  )
}
