import type { ComponentProps } from 'react'
import { cva } from 'class-variance-authority'
import { cn } from './ui/cn.ts'

/** The state a dot shows: running, done, needs you, blocked, or idle. The view-models' `ChipClass` has the same five. */
export type Tone = 's-run' | 's-ok' | 's-you' | 's-bad' | 's-idle'

// Only the dot takes a status color. 13 px, not a stock size: the 88 px status column is measured for it.
const statusVariants = cva(
  "inline-flex items-center gap-2 font-sans text-[0.8125rem] leading-tight font-medium whitespace-nowrap before:size-2 before:shrink-0 before:rounded-full before:content-['']",
  {
    variants: {
      tone: {
        's-run': 'text-muted-foreground before:bg-running',
        's-ok': 'text-muted-foreground before:bg-ready',
        's-you': 'text-foreground before:bg-needs-you',
        's-bad': 'text-foreground before:bg-blocked',
        's-idle': 'text-muted-foreground before:bg-idle',
      },
    },
  }
)

export type StatusProps = ComponentProps<'span'> & {
  tone: Tone
  /** A running dot that doesn't breathe, for a kind that is no live state. */
  still?: boolean
}

/** A status: a dot and a word, never color alone. A running dot breathes. With no children it draws the dot alone. */
export function Status({ tone, still = false, className, ...props }: StatusProps) {
  return (
    <span
      {...props}
      data-slot="status"
      data-tone={tone}
      // cn() can't take the animation off again, so a still dot never gets it.
      className={cn(statusVariants({ tone }), tone === 's-run' && !still && 'motion-safe:before:animate-breathe', className)}
    />
  )
}
