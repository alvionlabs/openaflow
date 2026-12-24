import { useEffect, useRef, useState } from 'react'
import type { AgentRun, BoardRepo, SliceModel } from '@openaflow/model'
import { createTimelineLoader, type TimelineState } from '../../timeline-loader.ts'
import { fetchJsonVia } from '../../timeline-client.ts'
import { Eyebrow } from '../../components/Eyebrow.tsx'
import { Status } from '../../components/Status.tsx'
import { Button } from '../../components/ui/Button.tsx'
import { cn } from '../../components/ui/cn.ts'
import { Chip } from '../runs/Chip.tsx'
import type { Chip as ChipView } from '../runs/runs-view.ts'
import { DocTitle } from '../runs/DocTitle.tsx'
import { engineerDetails, timelineRows } from './engineer-view.ts'

const sideClass = 'grid min-w-0 content-start gap-2.5 p-3.5'
const noteClass = 'text-sm text-muted-foreground'

/** `code · title` and a chip head the view: a slice card's, or a fix run's engineer. A fix run's engineer has no slice. */
type Props = { repo: BoardRepo; code: string; title: string; chip: ChipView; slice?: SliceModel; agent: AgentRun | undefined; now: number }

/** The engineer's details and its timeline: two columns in a main column of 672 px or more, else one under the other. */
export function EngineerView({ repo, code, title, chip, slice, agent, now }: Props) {
  const [state, setState] = useState<TimelineState>({ kind: 'idle' })
  const loader = useRef<ReturnType<typeof createTimelineLoader>>(undefined)

  useEffect(() => {
    const l = createTimelineLoader(fetchJsonVia(), setState)
    loader.current = l
    return () => l.stop()
  }, [])

  const lastAt = agent?.lastAt
  const ended = agent?.ended ?? false
  useEffect(() => {
    const l = loader.current
    if (!l) return
    l.show(agent ? { repoId: repo.id, agentId: agent.id, ended, ...(lastAt === undefined ? {} : { lastAt }) } : undefined)
  }, [repo.id, agent?.id, lastAt, ended]) // the key's parts, not the agent object, which every Board event replaces

  const timeline = state.kind === 'ready' || state.kind === 'loading' || state.kind === 'error' ? state.timeline : undefined
  const details = engineerDetails(slice, agent, now, timeline?.tests)
  const view = timeline ? timelineRows(timeline) : undefined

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
        {!agent ? (
          <p className={noteClass}>No engineer has started on this slice yet.</p>
        ) : state.kind === 'missing' ? (
          <p className={noteClass}>No transcript found for this engineer.</p>
        ) : !view ? (
          <p className={noteClass}>{state.kind === 'error' ? "Can't load the timeline. It retries when the engineer writes again." : 'Loading the timeline…'}</p>
        ) : (
          <>
            {state.kind === 'error' && (
              <p className="flex flex-wrap items-center gap-2 text-[0.8125rem] text-muted-foreground" role="status">
                <Status tone="s-you">stale</Status> Can't load the newest steps. Showing the last ones read.
              </p>
            )}
            {view.rows.length === 0 ? (
              <p className={noteClass}>No tool calls yet.</p>
            ) : (
              // The box scrolls from its bottom (column-reverse), so the newest row stays in sight.
              <div className="flex max-h-88 flex-col-reverse overflow-auto rounded-sm border bg-card" tabIndex={0} role="group" aria-label="Tool calls, oldest first">
                <ol className="grid gap-0.5 p-2.5 font-mono text-xs/5 text-muted-foreground">
                  {view.earlier && <li className="italic">{view.earlier}</li>}
                  {view.rows.map((r) => (
                    // The time has its own column, so a long summary wraps under itself.
                    <li key={r.key} className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)] gap-x-2">
                      <b className="font-medium text-foreground">{r.time}</b>
                      <span className="min-w-0 wrap-anywhere">
                        {r.summary}
                        {r.result && ' '}
                        {r.result && (
                          <Status tone={r.result.cls} className="ml-1 gap-1.5 font-mono text-xs font-normal text-muted-foreground">
                            {r.result.label}
                          </Status>
                        )}
                      </span>
                    </li>
                  ))}
                </ol>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  )
}
