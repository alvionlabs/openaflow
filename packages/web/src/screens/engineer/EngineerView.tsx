import type { AgentRun, BoardRepo, SliceModel } from '@openaflow/model'
import { Eyebrow } from '../../components/Eyebrow.tsx'
import { Button } from '../../components/ui/Button.tsx'
import { cn } from '../../components/ui/cn.ts'
import { Chip } from '../runs/Chip.tsx'
import type { Chip as ChipView } from '../runs/runs-view.ts'
import { DocTitle } from '../runs/DocTitle.tsx'
import { engineerDetails } from './engineer-view.ts'
import { ToolLog, useTimeline } from './ToolLog.tsx'

const sideClass = 'grid min-w-0 content-start gap-2.5 p-3.5'

/** `code · title` and a chip head the view: a slice card's, or a fix run's engineer. A fix run's engineer has no slice. */
type Props = { repo: BoardRepo; code: string; title: string; chip: ChipView; slice?: SliceModel; agent: AgentRun | undefined; now: number }

/** The engineer's details and its timeline: two columns in a main column of 672 px or more, else one under the other. */
export function EngineerView({ repo, code, title, chip, slice, agent, now }: Props) {
  const state = useTimeline(repo.id, agent)
  const timeline = state.kind === 'idle' || state.kind === 'missing' ? undefined : state.timeline
  const details = engineerDetails(slice, agent, now, timeline?.tests)

  return (
    <div className="grid min-w-0 grid-cols-1 rounded-lg border bg-card @2xl/main:grid-cols-2" aria-label={`Engineer for ${code}`} role="region">
      <div className={sideClass} data-slot="ev-side">
        <div className="flex flex-wrap items-center gap-2">
          <span className="mr-auto text-lg leading-tight font-semibold tracking-tight wrap-anywhere">
            {code} · <DocTitle text={title} />
          </span>
          <Chip chip={chip} />
        </div>
        <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3.5 gap-y-1.5 text-sm">
          {details.map((d) => (
            // Each pair hands its two parts to the list's grid.
            <div key={d.label} className="contents">
              <dt className="text-muted-foreground">{d.label}</dt>
              <dd className={cn('min-w-0 wrap-anywhere', d.mono && 'font-mono text-[0.8125rem] leading-5 tabular-nums')}>{d.value}</dd>
            </div>
          ))}
        </dl>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" disabled title="Phase 3">
            Step in (phase 3)
          </Button>
        </div>
      </div>
      <div className={cn(sideClass, 'border-t @2xl/main:border-t-0 @2xl/main:border-l')} data-slot="ev-side">
        <Eyebrow>Live timeline</Eyebrow>
        {!agent ? <p className="text-sm text-muted-foreground">No engineer has started on this slice yet.</p> : <ToolLog state={state} noun="engineer" />}
      </div>
    </div>
  )
}
