import type { ComponentProps } from 'react'
import { cn } from './ui/cn.ts'

/** A quiet kind tag: an outlined word with no dot, so it never reads as a state. */
export function Tag({ className, ...props }: ComponentProps<'span'>) {
  return (
    <span
      {...props}
      data-slot="tag"
      className={cn(
        'inline-flex items-center gap-2 rounded-full border px-2 py-0.5 font-mono text-xs leading-tight font-medium whitespace-nowrap text-muted-foreground',
        className
      )}
    />
  )
}
