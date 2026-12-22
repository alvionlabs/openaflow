// The "what happened" list: what you did on this stop, with a thin left rule and one dot per item. A done item has a
// --ready ring and its time; the current one a filled --needs-you dot and "— now". The words carry the state, not the dot.
import type { ComponentProps } from 'react'
import { cva } from 'class-variance-authority'
import { cn } from './ui/cn.ts'

export type StopItem = { key: string; label: string; time: string; state: 'done' | 'current'; note?: string }

// The 9 px dot has an exact center: it sits on the 1 px rule, 4 px in from the list's edge, and on the first line of text.
const itemVariants = cva(
  "relative pb-2 pl-4 text-sm leading-normal wrap-anywhere text-foreground before:absolute before:top-1.5 before:-left-[9px] before:size-[9px] before:rounded-full before:border-2 before:content-[''] last:pb-0",
  {
    variants: {
      state: {
        done: 'before:border-ready before:bg-background',
        current: 'before:border-needs-you before:bg-needs-you',
      },
    },
  }
)

export type StopListProps = Omit<ComponentProps<'ol'>, 'children'> & { items: StopItem[] }

/** The caller gives its place: the margin and the width. */
export function StopList({ items, className, ...props }: StopListProps) {
  if (items.length === 0) return null
  return (
    <ol data-slot="stop-list" className={cn('border-l border-line pl-1', className)} aria-label="What happened" {...props}>
      {items.map((item) => (
        <li key={item.key} data-slot="stop-item" data-state={item.state} className={itemVariants({ state: item.state })} aria-current={item.state === 'current' ? 'step' : undefined}>
          {item.label}
          <span className="text-xs text-muted-foreground">{item.state === 'current' ? ' — now' : ` · ${item.time}`}</span>
          {item.note && <p className="max-w-[72ch] text-xs leading-normal text-muted-foreground">{item.note}</p>}
        </li>
      ))}
    </ol>
  )
}
