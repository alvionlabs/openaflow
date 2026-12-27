import { cva } from 'class-variance-authority'
import { ArrowRight } from 'lucide-react'
import { Status } from '../../../components/Status.tsx'
import { buttonVariants } from '../../../components/ui/Button.tsx'
import { cn } from '../../../components/ui/cn.ts'
import type { Elsewhere } from './elsewhere.ts'
import { opensHere } from './open-focus.ts'
import { nextStatus } from '../runs-view.ts'

// The look of the item's status: a 10 % tint on the page and a 50 % border, for blocked, needs you, and ready only.
// Narrow is the base: stacked, with the text on its own rows. One line starts at 576 px of main column with no count,
// and at 672 px with one, because the pill and the stack need room. Both are stock container sizes.
const bannerVariants = cva(
  'relative grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-2 rounded-md border p-3 text-sm leading-[1.4] text-foreground',
  {
    variants: {
      tone: {
        's-bad': 'border-[color-mix(in_srgb,var(--blocked)_50%,transparent)] bg-[color-mix(in_srgb,var(--blocked)_10%,var(--background))]',
        's-you': 'border-[color-mix(in_srgb,var(--needs-you)_50%,transparent)] bg-[color-mix(in_srgb,var(--needs-you)_10%,var(--background))]',
        's-ok': 'border-[color-mix(in_srgb,var(--ready)_50%,transparent)] bg-[color-mix(in_srgb,var(--ready)_10%,var(--background))]',
        's-run': 'border-line bg-background',
        's-idle': 'border-line bg-background',
      },
      // The stack behind takes its room from the banner, so its right edge stays on the column's edge.
      layers: { 0: 'mb-6', 1: 'mr-2 mb-8', 2: 'mr-4 mb-10' },
      counted: { false: '@xl/main:flex @xl/main:pr-2 @xl/main:pl-4', true: '@2xl/main:flex @2xl/main:pr-2 @2xl/main:pl-4' },
    },
  }
)

// The word takes the tone, with just enough of the text color to reach 4.5:1 on the tint in both themes.
const wordVariants = cva('flex-none justify-self-start font-mono', {
  variants: {
    tone: {
      's-bad': 'text-[color-mix(in_srgb,var(--blocked)_95%,var(--foreground))]',
      's-you': 'text-[color-mix(in_srgb,var(--needs-you)_90%,var(--foreground))]',
      's-ok': 'text-[color-mix(in_srgb,var(--ready)_85%,var(--foreground))]',
      's-run': '',
      's-idle': '',
    },
  },
})

// The count, a pill beside the button; stacked, at the right of the status.
const pillVariants = cva(
  'col-start-2 row-start-1 inline-flex h-6 flex-none items-center justify-self-end rounded-full px-2 font-mono text-[0.8125rem] leading-none font-medium whitespace-nowrap',
  {
    variants: {
      tone: {
        's-bad': 'bg-[color-mix(in_srgb,var(--blocked)_24%,var(--background))]',
        's-you': 'bg-[color-mix(in_srgb,var(--needs-you)_24%,var(--background))]',
        's-ok': 'bg-[color-mix(in_srgb,var(--ready)_24%,var(--background))]',
        's-run': 'bg-[color-mix(in_srgb,var(--muted-foreground)_24%,var(--background))]',
        's-idle': 'bg-[color-mix(in_srgb,var(--muted-foreground)_24%,var(--background))]',
      },
    },
  }
)

// The title gives way first: it ends in an ellipsis, and the status, the count, and the button never shrink. With a
// count and little room, the repo goes first.
const textVariants = cva('col-span-full block min-w-0', {
  variants: { counted: { false: '@xl/main:flex @xl/main:flex-1 @xl/main:items-baseline @xl/main:gap-2', true: '@2xl/main:flex @2xl/main:flex-1 @2xl/main:items-baseline @2xl/main:gap-2' } },
})
const titleVariants = cva('min-w-0 font-medium wrap-anywhere', {
  variants: { counted: { false: '@xl/main:truncate', true: '@2xl/main:truncate' } },
})
const whereVariants = cva('text-[0.8125rem] wrap-anywhere text-foreground', {
  variants: {
    counted: {
      false: '@xl/main:max-w-1/2 @xl/main:flex-none @xl/main:truncate',
      true: '@2xl/main:max-w-2/5 @2xl/main:flex-none @2xl/main:truncate @3xl/main:max-w-1/2',
    },
  },
})
const atVariants = cva('hidden', { variants: { counted: { false: '@xl/main:inline', true: '@3xl/main:inline' } } })
// Stacked, Open run is a 44 px target across the banner.
const openVariants = cva('col-span-full min-h-11 w-full text-foreground no-underline', {
  variants: { counted: { false: '@xl/main:min-h-0 @xl/main:w-auto', true: '@2xl/main:min-h-0 @2xl/main:w-auto' } },
})

// Each layer copies the banner on its border box, so it takes the tone and follows the banner's height. The banner must
// not be a stacking context: its layers would then paint over its fill.
const layerClass = 'pointer-events-none absolute -inset-px rounded-[inherit] border border-inherit bg-inherit'

/** `onOpen` gets the run's hash, and only for a click that opens it in this tab. */
type Props = { at: Elsewhere; onOpen?: (href: string) => void }

/**
 * Another run's more urgent item, or one for a whole repo, as one line: its status, title, where it is, `+N more`, and
 * "Open run" or "Open repo". Other items stack behind it, as one or two empty layers, however many there are.
 * Navigation only: the item's own action stays on that run's Next step card.
 */
export function UrgentBanner({ at, onOpen }: Props) {
  const status = nextStatus(at.item.status)
  const tone = status.cls
  const counted = at.more > 0
  // A note for the whole repo opens the repo's own page.
  const open = at.run.plan === undefined ? 'Open repo' : 'Open run'
  return (
    // The layers' negative z-index stays in this box: above the page, below the banner. As a container it has no width
    // of its own, so a long title ends in an ellipsis and never widens the column.
    <div className="@container isolate min-w-0">
      <div className={bannerVariants({ tone, counted, layers: at.more >= 2 ? 2 : counted ? 1 : 0 })} data-slot="urgent">
        {at.more >= 1 && <span className={cn(layerClass, '-z-1 translate-2')} data-slot="urgent-layer" aria-hidden="true" />}
        {at.more >= 2 && <span className={cn(layerClass, '-z-2 translate-4')} data-slot="urgent-layer" aria-hidden="true" />}
        <Status tone={tone} className={wordVariants({ tone })}>
          {status.label}
        </Status>
        <span className={textVariants({ counted })}>
          <span className={titleVariants({ counted })} data-slot="urgent-title">
            {at.item.title}
          </span>{' '}
          <span className={whereVariants({ counted })} data-slot="urgent-where">
            {/* The repo hides when the banner is narrow: the run's name is enough there. */}
            {at.repo !== undefined && (
              <span className={atVariants({ counted })}>
                ·{' '}
                <span className="font-mono" data-slot="urgent-repo">
                  {at.repo}
                </span>{' '}
              </span>
            )}
            · {at.name}
          </span>
        </span>
        {counted && (
          <>
            {' '}
            <span className={pillVariants({ tone })} data-slot="urgent-more">
              +{at.more} more
            </span>
          </>
        )}
        <a
          className={cn(buttonVariants({ variant: 'ghost', size: 'sm' }), openVariants({ counted }))}
          href={at.href}
          aria-label={`${open} ${at.name}`}
          onClick={(e) => opensHere(e) && onOpen?.(at.href)}
        >
          {open}
          <ArrowRight data-icon="inline-end" />
        </a>
      </div>
    </div>
  )
}
