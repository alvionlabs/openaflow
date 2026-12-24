import { Fragment } from 'react'
import { FastForward } from 'lucide-react'
import type { BoardRepo, RunSummary } from '@openaflow/model'
import { cn } from '../../../components/ui/cn.ts'
import { Status } from '../../../components/Status.tsx'
import { Tag } from '../../../components/Tag.tsx'
import { hashFor } from '../../../selection.ts'
import { moreButtonId, moreName } from '../repo-actions/remove-flow.ts'
import { runTag } from '../flow/plan-view.ts'
import { runCard, runChip } from '../runs-view.ts'
import { SidebarCardMenu } from './SidebarCardMenu.tsx'

type Props = {
  run: RunSummary
  repo: BoardRepo | undefined
  selected: boolean
  /** Whether auto-continue is on for this run: the card gets the fast-forward icon. */
  auto: boolean
  /** Remove repo, picked from the ⋯ menu. Without it, the card has no ⋯. */
  onRemove?: (() => void) | undefined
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
 * One run in the sidebar. Its title row holds the run header's name, then, while auto-continue is on, a
 * fast-forward icon, then its state as a dot and a word at the right end, as in the run header. The second line holds
 * its repo as a muted line with the `task` or `fix` tag (`runTag`). Beside the card's link, never inside it, a ⋯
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
 */
export function SidebarCard({ run, repo, selected, auto, onRemove }: Props) {
  const state = runChip(run.state, run.unsupported)
  const card = runCard(run, repo)
  const tag = runTag(run)
  // In plain text: a <wbr> would read as a space in the link's accessible name.
  const label = [card.name, state.label, auto ? 'auto-continue on' : undefined, card.repo, tag].filter((part) => part !== undefined).join(' ')
  return (
    <div className="group/card relative min-w-0">
      <a
        className="group/run @container/card block min-w-0 rounded-md border bg-background px-4 py-3 text-sm text-foreground no-underline hover:bg-hover aria-[current=true]:bg-raised"
        href={hashFor(run)}
        aria-current={selected ? 'true' : undefined}
        aria-label={label}
      >
        <span
          className={cn(
            'grid items-start gap-y-1 @card-row/card:gap-x-3 @card-row/card:gap-y-0',
            auto ? 'grid-cols-[minmax(0,1fr)_auto] gap-x-2 @card-row/card:grid-cols-[minmax(0,1fr)_auto_88px]' : 'grid-cols-1 @card-row/card:grid-cols-[minmax(0,1fr)_88px]'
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
          {auto && (
            <span className="flex min-h-5 items-center text-running" role="img" aria-label="Auto-continue on" title="Auto-continue on">
              <FastForward className="size-4" />
            </span>
          )}
          <Status tone={state.cls} className={cn('justify-self-start @card-row/card:min-h-5', auto && 'col-span-full @card-row/card:col-span-1', onFillClass)}>
            {state.label}
          </Status>
          {/* 24 px tall for the ⋯, whose place is always kept. Empty, it stays only where the ⋯ needs its own row. */}
          <span
            className={cn('col-span-full -mb-1 flex min-h-6 min-w-0 flex-wrap items-center gap-x-2 gap-y-1 pr-7 empty:hidden', onRemove && '@card-row/card:empty:flex')}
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
      {onRemove && <SidebarCardMenu runName={moreName(card.name, run.repo)} triggerId={moreButtonId(run)} onRemove={onRemove} />}
    </div>
  )
}
