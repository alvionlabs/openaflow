import type { ReactNode } from 'react'
import { OTHER_CAP, OTHER_WINDOW_MS, type OtherAgent } from '@openaflow/model'
import { Eyebrow } from '../../../components/Eyebrow.tsx'
import { Chip } from '../Chip.tsx'
import { otherRows, type Chip as ChipView } from '../runs-view.ts'

/** A quiet part under the main view: a dashed rule, its eyebrow with a note, then what it lists. */
export function QuietSection({ title, note, children }: { title: string; note: string; children: ReactNode }) {
  return (
    <section data-slot="other" className="grid min-w-0 gap-2 border-t border-dashed pt-3" aria-label={title}>
      <Eyebrow>
        {title} <span className="text-[0.8125rem] tracking-normal normal-case">· {note}</span>
      </Eyebrow>
      {children}
    </section>
  )
}

/** One box a row: what it was, then its time and status. */
export function QuietList({ rows }: { rows: { key: string; text: string; time: string; chip: ChipView }[] }) {
  return (
    <ul className="grid min-w-0 gap-1">
      {rows.map((r) => (
        <li key={r.key} className="flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-1 rounded-sm border bg-card px-4 py-2 text-[0.8125rem] text-muted-foreground">
          <span className="min-w-0 font-mono wrap-anywhere tabular-nums">{r.text}</span>
          <span className="inline-flex items-center gap-2">
            <span className="font-mono tabular-nums">{r.time}</span>
            <Chip chip={r.chip} />
          </span>
        </li>
      ))}
    </ul>
  )
}

/** The quiet strip of the repo's agents tied to no run. Not a run: it counts nowhere. */
export function OtherActivity({ list }: { list: OtherAgent[] }) {
  if (list.length === 0) return null
  const hours = OTHER_WINDOW_MS / 3_600_000
  return (
    <QuietSection title="Other activity" note={`last ${hours} h, newest ${OTHER_CAP}`}>
      <QuietList rows={otherRows(list)} />
    </QuietSection>
  )
}
