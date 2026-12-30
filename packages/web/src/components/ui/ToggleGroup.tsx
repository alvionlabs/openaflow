import type { ComponentProps } from 'react'
import { Toggle } from '@base-ui/react/toggle'
import { ToggleGroup as ToggleGroupPrimitive } from '@base-ui/react/toggle-group'
import { cn } from './cn.ts'

function ToggleGroup({ className, ...props }: ComponentProps<typeof ToggleGroupPrimitive<string>>) {
  return <ToggleGroupPrimitive data-slot="toggle-group" className={cn('flex flex-wrap gap-1.5', className)} {...props} />
}

/**
 * One choice of the group as a small round button. Our own look: the stock toggle is a square one with a gray fill. A press
 * picks it, and a second press clears it. The arrow keys only move the focus. On a touch screen it is 44 px high.
 */
function ToggleGroupButton({ className, ...props }: ComponentProps<typeof Toggle<string>>) {
  return (
    <Toggle
      data-slot="toggle-group-button"
      className={cn(
        'inline-flex h-7 cursor-pointer items-center rounded-full border border-line px-3 text-[0.8125rem] font-medium transition-colors outline-none select-none hover:bg-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring focus-visible:outline-solid disabled:pointer-events-none disabled:opacity-50 aria-pressed:border-primary aria-pressed:bg-primary aria-pressed:text-primary-foreground [@media(hover:none)]:h-11 [@media(hover:none)]:px-4',
        className
      )}
      {...props}
    />
  )
}

export { ToggleGroup, ToggleGroupButton }
