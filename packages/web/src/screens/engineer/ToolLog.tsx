import { useEffect, useRef, useState } from 'react'
import type { AgentRun } from '@openaflow/model'
import { createTimelineLoader, type TimelineState } from '../../timeline-loader.ts'
import { fetchJsonVia } from '../../timeline-client.ts'
import { Status } from '../../components/Status.tsx'
import { timelineRows } from './engineer-view.ts'

const noteClass = 'text-sm text-muted-foreground'

type Agent = Pick<AgentRun, 'id' | 'lastAt' | 'ended'>

/**
 * The agent's timeline, loaded again when the agent writes. Each agent has its own loader, so a late answer for
 * another agent is dropped, and the state of one agent is never returned for the next.
 */
export function useTimeline(repoId: string, agent: Agent | undefined): TimelineState {
  const key = agent && `${repoId}/${agent.id}`
  const [held, setHeld] = useState<{ key: string | undefined; state: TimelineState }>()
  const loader = useRef<ReturnType<typeof createTimelineLoader>>(undefined)

  useEffect(() => {
    const l = createTimelineLoader(fetchJsonVia(), (state) => setHeld({ key, state }))
    loader.current = l
    return () => l.stop()
  }, [key])

  const lastAt = agent?.lastAt
  const ended = agent?.ended ?? false
  useEffect(() => {
    loader.current?.show(agent ? { repoId, agentId: agent.id, ended, ...(lastAt === undefined ? {} : { lastAt }) } : undefined)
  }, [key, lastAt, ended]) // the key's parts, not the agent object, which every Board event replaces

  return held && held.key === key ? held.state : { kind: 'idle' }
}

/** The agent's tool calls, or one line that says why there are none. `noun` is the agent's kind, such as `engineer`. */
export function ToolLog({ state, noun }: { state: TimelineState; noun: string }) {
  if (state.kind === 'missing') return <p className={noteClass}>No transcript found for this {noun}.</p>
  const timeline = state.kind === 'idle' ? undefined : state.timeline
  if (!timeline) return <p className={noteClass}>{state.kind === 'error' ? `Can't load the timeline. It retries when the ${noun} writes again.` : 'Loading the timeline…'}</p>
  const view = timelineRows(timeline)
  return (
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
  )
}
