import type { ComponentProps } from 'react'
import { cn } from './ui/cn.ts'

/** The small mono label above a part, in capitals. */
export function Eyebrow({ className, ...props }: ComponentProps<'span'>) {
  return <span data-slot="eyebrow" className={cn('font-mono text-xs leading-none font-medium tracking-wider text-muted-foreground uppercase', className)} {...props} />
}
