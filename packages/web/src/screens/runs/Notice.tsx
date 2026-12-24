import { Chip } from './Chip.tsx'
import type { Banner } from './runs-view.ts'

/** One line on what is wrong: a dot and a word name it, and the frame stays plain. */
export function Notice({ notice, role }: { notice: Banner; role: 'status' | 'alert' }) {
  return (
    <p className="flex flex-wrap items-baseline gap-x-2 gap-y-1 rounded-sm border bg-card px-4 py-2 text-[0.8125rem] text-foreground" data-tone={notice.chip.cls} role={role}>
      <Chip chip={notice.chip} />
      <span className="min-w-0 grow basis-64">{notice.text}</span>
    </p>
  )
}
