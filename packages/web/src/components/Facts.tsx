import { Fragment, type ComponentProps } from 'react'
import { cn } from './ui/cn.ts'

/** One fact: a muted label and its mono value, such as `Port base` and `3400`. */
export type Fact = { label: string; value: string }

export type FactsProps = Omit<ComponentProps<'details'>, 'children' | 'open'> & { facts: Fact[] }

/**
 * A dialog's facts: a labelled list under a Details disclosure, open on each mount, in a filled box. Both columns are
 * 13 px on a 20 px line, so each label sits on its value's first line. No facts: nothing.
 */
export function Facts({ facts, className, ...props }: FactsProps) {
  if (facts.length === 0) return null
  return (
    <details data-slot="modal-details" className={cn('min-w-0 rounded-md border bg-card px-4 py-3', className)} {...props} open>
      <summary className="w-fit cursor-pointer text-sm text-muted-foreground">Details</summary>
      <dl className="mt-2 grid grid-cols-[max-content_minmax(0,1fr)] gap-x-4 gap-y-1.5 text-[0.8125rem] leading-5">
        {facts.map((f, i) => (
          <Fragment key={i}>
            <dt className="text-muted-foreground">{f.label}</dt>
            <dd className="min-w-0 font-mono wrap-anywhere text-foreground">{f.value}</dd>
          </Fragment>
        ))}
      </dl>
    </details>
  )
}
