import type { ReactNode } from 'react'
import { cn } from './ui/cn.ts'

/**
 * The Reload banner stays in view as the page scrolls: a save far down a long page still has its Reload. Sticky, not
 * fixed, so it keeps its place in the column. Above the column's content and the sidebar's resize handle (z-index 1).
 * The room it needs above a focused field is in theme/index.css. The host banner scrolls with the page.
 */
const kindClass = { 'host-banner': '', 'reload-banner': 'sticky top-0 z-2' }

/**
 * The banner at the top of the main column: a red-bordered box with the dot, a bold title, a muted note, and an
 * optional action after them. `kind` names the banner for the page and its tests.
 */
export function AlertBanner({ kind, title, note, children }: { kind: keyof typeof kindClass; title: string; note: string; children?: ReactNode }) {
  return (
    <div
      data-slot="alert-banner"
      data-kind={kind}
      // The setup check's own grid gap spaces its parts. Until that screen moves to classes, the banner leaves its margin out there.
      className={cn('mb-6 flex items-center gap-3 rounded-md border border-blocked bg-background px-4 py-3 text-foreground in-[.setup]:mb-0', kindClass[kind])}
      role="status"
    >
      <span className="size-2 shrink-0 rounded-full bg-blocked" aria-hidden="true" />
      <p className="min-w-0 flex-1 wrap-anywhere">
        <b className="block font-medium">{title}</b>
        <span className="text-sm text-muted-foreground">{note}</span>
      </p>
      {children}
    </div>
  )
}
