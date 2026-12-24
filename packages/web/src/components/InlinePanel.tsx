import type { ComponentProps } from 'react'
import { cn } from './ui/cn.ts'

/** A panel that opens under the step or entry it acts on, never as a dialog. Its buttons go in `InlinePanelActions`. */
export function InlinePanel({ className, ...props }: ComponentProps<'section'>) {
  return <section data-slot="inline-panel" className={cn('grid min-w-0 gap-3 rounded-md border bg-card px-4 py-3 text-foreground', className)} {...props} />
}
