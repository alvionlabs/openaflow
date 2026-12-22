import { ArrowRight } from 'lucide-react'
import { buttonVariants } from '../../../components/ui/Button.tsx'
import { cn } from '../../../components/ui/cn.ts'
import type { Elsewhere } from './elsewhere.ts'
import { opensHere } from './open-focus.ts'
import { nextStatus } from '../runs-view.ts'
import './urgent-banner.css'

/** `onOpen` gets the run's hash, and only for a click that opens it in this tab. */
type Props = { at: Elsewhere; onOpen?: (href: string) => void }

/**
 * Another run's more urgent item, as one line: its status, title, where it is, `+N more`, and
 * "Open run". Other items stack behind it, as one or two empty layers, however many there are.
 * Navigation only: the item's own action stays on that run's Next step card.
 */
export function UrgentBanner({ at, onOpen }: Props) {
  const status = nextStatus(at.item.status)
  return (
    <div className="urgent" data-slot="urgent">
      {at.more >= 1 && <span className="urgent-layer urgent-layer-1" data-slot="urgent-layer" aria-hidden="true" />}
      {at.more >= 2 && <span className="urgent-layer urgent-layer-2" data-slot="urgent-layer" aria-hidden="true" />}
      <span className={`status ${status.cls}`} data-slot="status" data-tone={status.cls}>
        {status.label}
      </span>
      <span className="urgent-text">
        <span className="urgent-title" data-slot="urgent-title">
          {at.item.title}
        </span>{' '}
        <span className="urgent-where muted" data-slot="urgent-where">
          {/* The repo hides when the banner is narrow: the run's name is enough there. */}
          {at.repo !== undefined && (
            <span className="urgent-at">
              ·{' '}
              <span className="urgent-repo" data-slot="urgent-repo">
                {at.repo}
              </span>{' '}
            </span>
          )}
          · {at.name}
        </span>
      </span>
      {at.more > 0 && (
        <>
          {' '}
          <span className="urgent-more" data-slot="urgent-more">
            +{at.more} more
          </span>
        </>
      )}
      <a className={cn(buttonVariants({ variant: 'ghost', size: 'sm' }), 'urgent-open text-foreground no-underline')} href={at.href} aria-label={`Open run ${at.name}`} onClick={(e) => opensHere(e) && onOpen?.(at.href)}>
        Open run
        <ArrowRight data-icon="inline-end" />
      </a>
    </div>
  )
}
