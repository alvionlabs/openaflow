import type { BoardRepo, RunSummary } from '@openaflow/model'
import { Eyebrow } from '../../../components/Eyebrow.tsx'
import { hashFor } from '../../../selection.ts'
import { repoOfRun } from '../repo-actions/remove-flow.ts'
import { SidebarCard } from './SidebarCard.tsx'

type Props = {
  runs: RunSummary[]
  selected: RunSummary | undefined
  repos: BoardRepo[]
  /** Whether a run's card gets the ⋯ button: its repo can be removed. */
  removable?: (run: RunSummary) => boolean
  /** Remove repo, picked from a card's ⋯ menu: it opens the screen's confirm dialog. */
  onRemove?: (run: RunSummary) => void
  /** Whether the board sends `continue` for this run by itself (`switchView`): the card gets the fast-forward icon. */
  auto?: (run: RunSummary) => boolean
}

/**
 * The runs: one sidebar card each. A long list scrolls in its own row of the sidebar, so Add repo stays in view. Its
 * 4 px of padding is room for the whole focus ring, which the scroll box would clip.
 */
export function RunsList({ runs, selected, repos, removable, onRemove, auto }: Props) {
  return (
    <nav className="-m-1 grid min-h-0 min-w-0 auto-rows-max content-start gap-3 overflow-y-auto p-1 @max-3xl/app:overflow-visible" aria-label="Runs">
      <Eyebrow className="@max-md/app:hidden">Runs</Eyebrow>
      {runs.length > 0 && (
        <ul className="grid gap-3">
          {runs.map((r) => (
            // Two repos can share an id (and so a hash); the repo name keeps the keys apart.
            <li key={`${hashFor(r)}|${r.repo}`}>
              <SidebarCard
                run={r}
                repo={repoOfRun(repos, r)}
                selected={r === selected}
                auto={auto?.(r) === true}
                onRemove={onRemove && removable?.(r) ? () => onRemove(r) : undefined}
              />
            </li>
          ))}
        </ul>
      )}
    </nav>
  )
}
