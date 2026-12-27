import { Radio } from '@base-ui/react/radio'
import { RadioGroup as RadioGroupPrimitive } from '@base-ui/react/radio-group'
import { cn } from './cn.ts'

function RadioGroup({ className, ...props }: RadioGroupPrimitive.Props) {
  return <RadioGroupPrimitive data-slot="radio-group" className={cn('flex flex-wrap gap-1.5', className)} {...props} />
}

/**
 * One choice of the group as a small round button. Our own look: the stock item is a circle beside a label. The arrow
 * keys move the pick. On a touch screen it is 44 px high.
 */
function RadioGroupButton({ className, ...props }: Radio.Root.Props) {
  return (
    <Radio.Root
      data-slot="radio-group-button"
      className={cn(
        'inline-flex h-7 cursor-pointer items-center rounded-full border border-line px-3 text-[0.8125rem] font-medium transition-colors outline-none select-none hover:bg-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring focus-visible:outline-solid aria-checked:border-primary aria-checked:bg-primary aria-checked:text-primary-foreground aria-disabled:pointer-events-none aria-disabled:opacity-50 [@media(hover:none)]:h-11 [@media(hover:none)]:px-4',
        className
      )}
      {...props}
    />
  )
}

export { RadioGroup, RadioGroupButton }
