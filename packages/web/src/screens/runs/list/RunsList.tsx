import { Fragment } from 'react'
import { FastForward } from 'lucide-react'
import type { BoardRepo, RunSummary } from '@openaflow/model'
import { cn } from '../../../components/ui/cn.ts'
import { Eyebrow } from '../../../components/Eyebrow.tsx'
import { Status } from '../../../components/Status.tsx'
import { Tag } from '../../../components/Tag.tsx'
import { hashFor } from '../../../selection.ts'
import { moreButtonId, moreName, repoOfRun } from '../repo-actions/remove-flow.ts'
import { SidebarCardMenu } from './SidebarCardMenu.tsx'
import { runTag } from '../flow/plan-view.ts'
import { runCard, runChip } from '../runs-view.ts'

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

/** Muted text is too faint on the card's hover fill and raised fill in light. */
const onFillClass = 'group-hover/run:text-foreground group-aria-[current=true]/run:text-foreground'

/** A line break opportunity after each `_`, which browsers don't give; a hyphen already has one. */
const breakAfterUnderscores = (text: string) =>
  text.split('_').map((part, i, all) => (
    <Fragment key={i}>
      {part}
      {i < all.length - 1 && (
        <>
          _<wbr />
        </>
      )}
    </Fragment>
  ))

/**
 * The runs: one card each. Its title row holds the run header's name, then, while auto-continue is on, a
 * fast-forward icon, then its state as a dot and a word at the right end, as in the run header. The second line holds
 * its repo as a muted line with the `task` or `fix` tag (`runTag`). Beside each card's link, never inside it, a ⋯
 * button at the bottom right when its repo can be removed. A hyphen or an underscore is a line break opportunity, so
 * such a word gets its own box to stay whole when it fits.
 *
 * Every status sits in one 88 px column, dot first, so the dots share one x, as the run header's does. 88 px holds the
 * longest word, `update pod`, with its dot. The icon has its own column between the name and the status. Each is as tall
 * as the name's first line, so they center on it.
 *
 * The layout follows the card's own width (`@container/card`), because the sidebar resizes while the window stays put.
 * Under 190 px of content (a 257 px sidebar) the name would get under 90 px, so the card stacks: the name with the
 * icon in its corner, the status, then the repo line. The ⋯ sits outside the container.
 *
 * A long list scrolls in its own row of the sidebar, so Add repo stays in view. Its 4 px of padding is room for the
 * whole focus ring, which the scroll box would clip.
 */
export function RunsList({ runs, selected, repos, removable, onRemove, auto }: Props) {
  return (
    <nav className="-m-1 grid min-h-0 min-w-0 auto-rows-max content-start gap-3 overflow-y-auto p-1 @max-3xl/app:overflow-visible" aria-label="Runs">
      <Eyebrow className="@max-md/app:hidden">Runs</Eyebrow>
      {runs.length > 0 && (
        <ul className="grid gap-3">
          {runs.map((r) => {
            const href = hashFor(r)
            const state = runChip(r.state, r.unsupported)
            const card = runCard(r, repoOfRun(repos, r))
            const tag = runTag(r)
            const more = onRemove && removable?.(r)
            const isAuto = auto?.(r) === true
            // In plain text: a <wbr> would read as a space in the link's accessible name.
            const label = [card.name, state.label, isAuto ? 'auto-continue on' : undefined, card.repo, tag].filter((part) => part !== undefined).join(' ')
            return (
              // Two repos can share an id (and so a hash); the repo name keeps the keys apart.
              <li key={`${href}|${r.repo}`}>
                <div className="group/card relative min-w-0">
                  <a
                    className="group/run @container/card block min-w-0 rounded-md border bg-background px-4 py-3 text-sm text-foreground no-underline hover:bg-hover aria-[current=true]:bg-raised"
                    href={href}
                    aria-current={r === selected ? 'true' : undefined}
                    aria-label={label}
                  >
                    <span
                      className={cn(
                        'grid items-start gap-y-1 @card-row/card:gap-x-3 @card-row/card:gap-y-0',
                        isAuto ? 'grid-cols-[minmax(0,1fr)_auto] gap-x-2 @card-row/card:grid-cols-[minmax(0,1fr)_auto_88px]' : 'grid-cols-1 @card-row/card:grid-cols-[minmax(0,1fr)_88px]'
                      )}
                    >
                      <b className="font-medium wrap-break-word">
                        {card.name.split(' ').map((word, i) => (
                          <Fragment key={i}>
                            {i > 0 && ' '}
                            {/[-_]/.test(word) ? (
                              <span className="inline-block max-w-full wrap-break-word" data-slot="run-word">
                                {breakAfterUnderscores(word)}
                              </span>
                            ) : (
                              word
                            )}
                          </Fragment>
                        ))}
                      </b>
                      {isAuto && (
                        <span className="flex min-h-5 items-center text-running" role="img" aria-label="Auto-continue on" title="Auto-continue on">
                          <FastForward className="size-4" />
                        </span>
                      )}
                      <Status tone={state.cls} className={cn('justify-self-start @card-row/card:min-h-5', isAuto && 'col-span-full @card-row/card:col-span-1', onFillClass)}>
                        {state.label}
                      </Status>
                      {/* 24 px tall for the ⋯, whose place is always kept. Empty, it stays only where the ⋯ needs its own row. */}
                      <span
                        className={cn('col-span-full -mb-1 flex min-h-6 min-w-0 flex-wrap items-center gap-x-2 gap-y-1 pr-7 empty:hidden', more && '@card-row/card:empty:flex')}
                        data-slot="run-line"
                      >
                        {card.repo !== undefined && (
                          <span className={cn('min-w-0 text-xs wrap-break-word text-muted-foreground', onFillClass)} data-slot="run-repo">
                            {breakAfterUnderscores(card.repo)}
                          </span>
                        )}
                        {tag && <Tag className={onFillClass}>{tag}</Tag>}
                      </span>
                    </span>
                  </a>
                  {more && <SidebarCardMenu runName={moreName(card.name, r.repo)} triggerId={moreButtonId(r)} onRemove={() => onRemove(r)} />}
                </div>
              </li>
            )
          })}
        </ul>
      )}
    </nav>
  )
}
