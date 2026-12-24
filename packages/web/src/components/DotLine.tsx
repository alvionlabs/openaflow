import type { ComponentProps } from 'react'
import { cva } from 'class-variance-authority'
import { cn } from './ui/cn.ts'

const dotLineVariants = cva(
  "block text-[0.8125rem] wrap-anywhere before:mr-2 before:inline-block before:size-2 before:shrink-0 before:rounded-full before:content-['']",
  { variants: { tone: { blocked: 'before:bg-blocked', 'needs-you': 'before:bg-needs-you' } } }
)

export type DotLineProps = ComponentProps<'span'> & { tone: 'blocked' | 'needs-you' }

/**
 * A reason or an error: plain text after a dot in its status color, so the state never rests on the text's color.
 * An error's caller passes `role="alert"`. A span that fills its line, so it may also sit inside a span.
 */
export function DotLine({ tone, className, ...props }: DotLineProps) {
  return <span {...props} data-slot="dot-line" data-tone={tone} className={cn(dotLineVariants({ tone }), className)} />
}
