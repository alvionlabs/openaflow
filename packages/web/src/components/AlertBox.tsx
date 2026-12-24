import type { ComponentProps } from 'react'
import { CircleAlert } from 'lucide-react'
import { cn } from './ui/cn.ts'

/**
 * The frame of an error that is not about one field: a red border, a light red tint, and the alert icon before the
 * children. AlertMessage is this box with one line of words; use the box itself for other content.
 */
export function AlertBox({ className, children, ...props }: ComponentProps<'div'>) {
  return (
    <div
      role="alert"
      data-slot="alert-box"
      className={cn(
        // 12% red on the fill: --foreground reads about 16:1 on it in light and 15:1 in dark.
        'group/alert-box mt-1 flex max-w-[72ch] items-start gap-2 rounded-md border border-blocked bg-[color-mix(in_srgb,var(--blocked)_12%,var(--card))] px-4 py-3',
        // A form spaces its own parts.
        'in-[form]:mt-0',
        // A button beside the words: the icon and the words center on it, so the box doesn't read top-heavy.
        'has-[>button]:items-center',
        className
      )}
      {...props}
    >
      {/* Centered on the first 20 px line of text. */}
      <CircleAlert className="mt-0.5 size-4 shrink-0 stroke-blocked group-has-[>button]/alert-box:mt-0" />
      {children}
    </div>
  )
}
