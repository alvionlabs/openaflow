import { useId, type ReactNode } from 'react'
import type { LogGroup } from '@openaflow/model'
import { Tag } from '../../../components/Tag.tsx'
import { cn } from '../../../components/ui/cn.ts'
import { Chip } from '../Chip.tsx'
import { DocTitle } from '../DocTitle.tsx'
import { confidenceTag, logBlocks, rowFigures, type Chip as ChipView } from '../runs-view.ts'

// The Log's table, as both logs draw it. The status rail is the last column, 176 px and a 16 px gap, so the dots line
// up across blocks. Under @lg/main each slice is one line where it fits, its status after the title.
const cellClass = 'py-0.5 text-left align-middle @max-lg/main:p-0'
const railClass = 'w-48 pl-4 whitespace-nowrap @max-lg/main:w-auto'
export const bodyClass = '@max-lg/main:block'
export const rowClass = '@max-lg/main:block @max-lg/main:py-0.5'
// A wave's last row ends at its text, so the next wave sits 8 px below it.
const lastInWaveClass = 'last:*:pb-0 @max-lg/main:last:pb-0'
// A word with no space breaks rather than run into the rail.
export const textCellClass = cn(cellClass, 'wrap-anywhere @max-lg/main:inline')
export const railCellClass = cn(
  cellClass,
  railClass,
  "@max-lg/main:inline @max-lg/main:whitespace-normal @max-lg/main:not-empty:before:text-muted-foreground @max-lg/main:not-empty:before:content-['_·_']"
)
/** The time, tokens, and minutes after a title. */
export const figuresClass = 'font-mono text-xs/[1.4] text-muted-foreground tabular-nums'
const waveRowClass = '@max-lg/main:flex @max-lg/main:items-center @max-lg/main:justify-between @max-lg/main:gap-2'
const waveCellClass = cn(cellClass, '@max-lg/main:block')

/** The Log's frame: a named region with its blocks, which scrolls sideways itself if it must. */
export function LogFrame({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div data-slot="log-frame" className="relative grid min-w-0 gap-4 overflow-x-auto" role="region" aria-label={label} tabIndex={0}>
      {children}
    </div>
  )
}

/** One box, named by its heading: the heading and its status over one table. */
export function LogBlock({ id, title, chip, children }: { id: string; title: string; chip?: ChipView | undefined; children: ReactNode }) {
  return (
    <section data-slot="log-group" className="rounded-md border bg-card px-4 py-3" aria-labelledby={id}>
      <div className="mb-1 flex items-center justify-between gap-2 *:data-[slot=status]:justify-self-start @lg/main:grid @lg/main:grid-cols-[minmax(0,1fr)_11rem] @lg/main:gap-x-4">
        <h3 className="text-sm font-semibold" id={id}>
          {title}
        </h3>
        {chip && <Chip chip={chip} />}
      </div>
      <table className="w-full table-fixed border-collapse text-sm" aria-labelledby={id}>
        {children}
      </table>
    </section>
  )
}

type Props = { log: LogGroup[]; sprints: { slug: string; status: string }[]; current: { slug: string; chip: ChipView } | undefined }

/**
 * The slice log: one faint block per sprint, named by its heading (`Sprint N · <slug>`, its state beside
 * it; the current sprint's is the run's own chip), with one table whose row groups are the waves (`Wave N` and its status, then its slices).
 */
export function SliceLog({ log, sprints, current }: Props) {
  const id = useId()
  if (log.length === 0) return <p className="text-[0.8125rem] text-muted-foreground">No slice log yet. It fills in once a sprint is drafted.</p>
  return (
    <LogFrame label="Slice log">
      {logBlocks(log, sprints, current).map((b, i) => (
        <LogBlock key={b.key} id={`${id}-${i}`} title={b.title} chip={b.chip}>
          {b.waves.map((w, n) => (
            <tbody key={w.key} className={bodyClass}>
              {/* 8 px between waves. */}
              <tr className={cn(waveRowClass, lastInWaveClass, n > 0 && '@max-lg/main:pt-2')}>
                <th scope="rowgroup" className={cn(waveCellClass, 'font-normal text-muted-foreground', n > 0 && 'pt-2')}>
                  {w.label}
                </th>
                <td className={cn(waveCellClass, railClass, n > 0 && 'pt-2')}>
                  <Chip chip={w.chip} />
                </td>
              </tr>
              {w.rows.map((row) => (
                <tr key={row.code} className={cn(rowClass, lastInWaveClass)}>
                  <td className={textCellClass}>
                    <span className="font-mono text-[0.8125rem] leading-none font-medium">{row.code}</span> · <DocTitle text={row.title} />
                    {row.model && <span className="text-muted-foreground"> · {row.model}</span>}
                    {rowFigures(row) && <span className={figuresClass}> · {rowFigures(row)}</span>}
                    {confidenceTag(row) && <Tag className="ml-2">{confidenceTag(row)}</Tag>}
                  </td>
                  {/* The status rail: a state only, never figures, so it never wraps. */}
                  <td className={railCellClass}>{row.live && <Chip chip={{ cls: 's-run', label: 'running' }} />}</td>
                </tr>
              ))}
            </tbody>
          ))}
        </LogBlock>
      ))}
    </LogFrame>
  )
}
