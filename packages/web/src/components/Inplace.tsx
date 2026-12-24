import type { ComponentProps } from 'react'
import { cn } from './ui/cn.ts'

/** A panel that opens under the step or entry it acts on, never as a modal. Its buttons go in `InplaceActions`. */
export function Inplace({ className, ...props }: ComponentProps<'section'>) {
  return <section data-slot="inplace" className={cn('grid min-w-0 gap-3 rounded-md border bg-card px-4 py-3 text-foreground', className)} {...props} />
}
