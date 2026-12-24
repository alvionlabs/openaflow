import type { ComponentProps } from 'react'
import { cn } from './ui/cn.ts'

/** A row of buttons. They stack in a narrow main column; a dialog is outside it, so there they stay a row that wraps. */
export function InlinePanelActions({ className, ...props }: ComponentProps<'div'>) {
  return <div data-slot="inline-panel-actions" className={cn('flex flex-wrap items-center gap-2 @max-sm/main:flex-col @max-sm/main:items-stretch', className)} {...props} />
}
