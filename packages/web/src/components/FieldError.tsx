import type { ComponentProps } from 'react'
import { CircleAlert } from 'lucide-react'
import { cn } from './ui/cn.ts'

/**
 * A field's own error, directly under the field: red text with the alert icon, no box. The field points at its `id` with
 * `aria-describedby`. A status color is never text, so the text is --destructive; the icon is --blocked.
 */
export function FieldError({ className, children, ...props }: ComponentProps<'p'>) {
  return (
    <p
      role="alert"
      data-slot="modal-field-error"
      className={cn('flex max-w-[72ch] min-w-0 items-start gap-2 text-sm wrap-anywhere text-destructive', className)}
      {...props}
    >
      <CircleAlert className="mt-0.5 size-4 shrink-0 stroke-blocked" />
      <span>{children}</span>
    </p>
  )
}
