import { Fragment } from 'react'
import { FastForward } from 'lucide-react'
import { StatusSign } from '../../../components/StatusSign.tsx'
import { cn } from '../../../components/ui/cn.ts'
import type { SidebarRun as Run } from './sidebar-view.ts'

/** A line break opportunity after each `_`, which browsers don't give; a hyphen already has one. */
const breakAfterUnderscores = (text: string) =>
  text.split('_').map((part, i, all) => (
    <Fragment key={i}>
      {part}
      {i < all.length - 1 && (
        <>
          _<wbr />
        </>
      )}
    </Fragment>
  ))

/** A name that wraps at spaces first: a word with a hyphen or an underscore gets its own box, to stay whole when it fits. */
export function WrappedName({ name }: { name: string }) {
  return name.split(' ').map((word, i) => (
    <Fragment key={i}>
      {i > 0 && ' '}
      {/[-_]/.test(word) ? (
        <span className="inline-block max-w-full wrap-anywhere" data-slot="name-word">
          {breakAfterUnderscores(word)}
        </span>
      ) : (
        word
      )}
    </Fragment>
  ))
}

/**
 * One run in the sidebar: a sign and its full name, on as many lines as it needs, then the fast-forward icon while
 * Auto-continue is on. No status word: hover shows it, and the link's name says it. The name is bold when the run
 * needs you, and in the muted color while it is the user's own text.
 */
export function SidebarRun({ item, selected, auto }: { item: Run; selected: boolean; auto: boolean }) {
  return (
    <a
      className="block min-w-0 rounded-lg text-sm/5 text-foreground no-underline hover:bg-raised hover:text-foreground aria-[current=true]:bg-hover"
      href={item.href}
      aria-current={selected ? 'true' : undefined}
      // In plain text: a <wbr> would read as a space.
      aria-label={[item.name, item.word, ...(auto ? ['auto-continue on'] : [])].join(', ')}
    >
      <span className="flex min-w-0 items-start gap-2 py-1.5 pr-2 pl-8" title={capital(item.word)}>
        <StatusSign sign={item.sign} className="mt-0.75" />
        <span
          className={cn('min-w-0 wrap-anywhere data-temporary:text-muted-foreground', item.sign === 'needs-you' && 'font-semibold')}
          data-slot="run-name"
          data-temporary={item.isTemporary ? '' : undefined}
        >
          <WrappedName name={item.name} />
          {auto && (
            <span className="ml-1.5 inline-block align-[-2px] text-running" role="img" aria-label="Auto-continue on" title="Auto-continue on">
              <FastForward className="size-3.5" />
            </span>
          )}
        </span>
      </span>
    </a>
  )
}

const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)
