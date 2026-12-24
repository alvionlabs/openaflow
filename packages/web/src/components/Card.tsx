import type { ComponentProps } from 'react'
import { cn } from './ui/cn.ts'

export type CardProps = ComponentProps<'section'> & {
  /** Nothing to do: no fill, and a quiet dashed outline. */
  calm?: boolean
}

/** A card: the fill and a thin border mark the group. No colored edge: a status dot carries the state. */
export function Card({ calm = false, className, ...props }: CardProps) {
  return (
    <section
      data-slot="card"
      data-calm={calm ? '' : undefined}
      className={cn('grid min-w-0 gap-2 rounded-lg border px-6 py-5 text-foreground', calm ? 'border-dashed' : 'bg-card', className)}
      {...props}
    />
  )
}
