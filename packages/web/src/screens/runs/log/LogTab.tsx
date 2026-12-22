import { useEffect, useId, useRef } from 'react'
import { otherActivity, type ActionEntry, type BoardRepo, type FixPipeline, type Pipeline, type RunSummary } from '@openaflow/model'
import { cn } from '../../../components/ui/cn.ts'
import { EngineerView } from '../../engineer/EngineerView.tsx'
import { ActionLog } from './ActionLog.tsx'
import { Chip } from '../Chip.tsx'
import { OtherActivity } from './OtherActivity.tsx'
import { runTag } from '../flow/plan-view.ts'
import { LogBlock, LogFrame, SliceLog, bodyClass, figuresClass, railCellClass, rowClass, textCellClass } from './SliceLog.tsx'
import { agentChip, agentLogRows, logRunChip } from '../runs-view.ts'

type Props = { repo: BoardRepo; run: RunSummary; pipeline?: Pipeline; fixPipeline?: FixPipeline; agent?: string; now: number; actions: ActionEntry[] }

/** The Log tab: the slice log for a plan, or the agent log and the open engineer for a fix run; then Other activity and the Action log. */
export function LogTab({ repo, run, pipeline, fixPipeline, agent, now, actions }: Props) {
  return (
    <div data-slot="tab-panel" className="grid min-w-0 gap-6 pt-4">
      {fixPipeline ? <FixLog repo={repo} run={run} pipeline={fixPipeline} agent={agent} now={now} /> : pipeline && <PlanLog repo={repo} run={run} pipeline={pipeline} />}
      <OtherActivity list={otherActivity(repo, now)} />
      <ActionLog entries={actions} now={now} />
    </div>
  )
}

/** A plan's slice log, with the plan's sprints for their numbers and states. */
function PlanLog({ repo, run, pipeline }: { repo: BoardRepo; run: RunSummary; pipeline: Pipeline }) {
  const plan = repo.model.plans.find((p) => p.slug === run.plan)
  // The current sprint wears the run's own chip, the one the runs list shows (an idle run reads waiting).
  const current = plan?.currentSprint === undefined ? undefined : { slug: plan.currentSprint, chip: logRunChip(run.state) }
  return <SliceLog log={pipeline.log} sprints={plan?.sprints ?? []} current={current} />
}

/** A fix run's agent log, and the open engineer's view below it. */
function FixLog({ repo, run, pipeline, agent, now }: { repo: BoardRepo; run: RunSummary; pipeline: FixPipeline; agent: string | undefined; now: number }) {
  const rows = agentLogRows(run, pipeline.log)
  // A resumed engineer has a row per turn; its view shows the latest one.
  const open = agent === undefined ? undefined : pipeline.log.findLast((x) => x.agentId === agent && x.engineer)
  const engineer = open && repo.agents.find((a) => a.id === open.agentId)

  const id = useId()
  const viewRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (open) viewRef.current?.scrollIntoView?.({ block: 'nearest' })
  }, [open?.agentId]) // the open agent, not the row object, which every Board event replaces

  return (
    <>
      {rows.length === 0 ? (
        <p className="text-[0.8125rem] text-muted-foreground">No agent has started on this {runTag(run) ?? 'fix'} yet.</p>
      ) : (
        <LogFrame label="Agent log">
          <LogBlock id={id} title="Agents">
            <tbody className={bodyClass}>
              {rows.map((r) => {
                const current = r.agentId === open?.agentId
                return (
                  // Muted text is too faint on the fill in light, so the open row reads in the text color.
                  <tr key={r.key} className={cn(rowClass, current && '*:bg-hover **:data-[slot=status]:text-foreground')} aria-current={current ? 'true' : undefined}>
                    <td className={textCellClass}>
                      {r.href ? (
                        <a className="font-medium text-foreground underline-offset-2" href={r.href}>
                          {r.label}
                        </a>
                      ) : (
                        r.label
                      )}
                      <span className={cn(figuresClass, current && 'text-foreground')}> · {r.time}</span>
                    </td>
                    <td className={railCellClass}>
                      <Chip chip={r.chip} />
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </LogBlock>
        </LogFrame>
      )}
      {open && (
        <div ref={viewRef}>
          <EngineerView key={open.agentId} repo={repo} code={open.role} title={pipeline.slug} chip={agentChip(open.state)} agent={engineer} now={now} />
        </div>
      )}
    </>
  )
}
