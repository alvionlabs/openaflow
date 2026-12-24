import type { KeyboardEvent, Ref } from 'react'
import { cva } from 'class-variance-authority'
import { cn } from '../../components/ui/cn.ts'
import { Chip } from '../runs/Chip.tsx'
import { DocTitle } from '../runs/DocTitle.tsx'
import { cardChip, type SliceCardView } from './board-view.ts'

// One edge only, so the open card's border and fill win over the critical path's, and hover shows on a plain card alone.
// Muted text is too faint on the open card's fill in light, so its status takes the text color.
const cardVariants = cva('grid min-w-0 cursor-pointer gap-1.5 rounded-md border px-2.5 py-2.25 text-foreground motion-safe:transition-opacity', {
  variants: {
    edge: {
      open: 'border-foreground bg-hover **:data-[slot=status]:text-foreground',
      critical: 'border-muted-foreground bg-background',
      plain: 'bg-background hover:border-line',
    },
    dim: { true: 'opacity-35' },
  },
})

type Props = {
  card: SliceCardView
  /** Its slice is open: the engineer view shows it. */
  open: boolean
  /** The state filter leaves it out. */
  dim: boolean
  /** A click, Enter, or Space. */
  onOpen: () => void
  ref?: Ref<HTMLDivElement>
}

/** One slice on the wave board: its code and status, its title, and its meta line. The whole card is a button. */
export function SliceCard({ card, open, dim, onOpen, ref }: Props) {
  const chip = cardChip(card.state)
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault()
      onOpen()
    }
  }
  return (
    <div
      ref={ref}
      className={cardVariants({ edge: open ? 'open' : card.critical ? 'critical' : 'plain', dim })}
      role="button"
      tabIndex={0}
      data-critical={card.critical ? '' : undefined}
      data-dim={dim ? '' : undefined}
      aria-current={open ? 'true' : undefined}
      aria-label={`${card.code}: ${card.title}, ${chip.label}${card.critical ? ', on the critical path' : ''}`}
      onClick={onOpen}
      onKeyDown={onKeyDown}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="font-mono text-[0.8125rem] leading-none font-medium">{card.code}</span>
        <Chip chip={chip} />
      </div>
      <span className="text-sm leading-snug wrap-anywhere">
        <DocTitle text={card.title} />
      </span>
      {card.meta !== '' && <span className={cn('font-mono text-xs wrap-anywhere text-muted-foreground', open && 'text-foreground')}>{card.meta}</span>}
    </div>
  )
}
