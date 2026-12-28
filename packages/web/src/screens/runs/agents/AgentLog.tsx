import { useEffect } from 'react'
import type { AgentRun } from '@openaflow/model'
import { Button } from '../../../components/ui/Button.tsx'
import { ToolLog, useTimeline } from '../../engineer/ToolLog.tsx'

type Props = {
  repoId: string
  agent: Pick<AgentRun, 'id' | 'lastAt' | 'ended'>
  /** The agent's kind, such as `Engineer`. */
  label: string
  /** Missing: no line about the terminal. */
  onTerminal?: () => void
  /** The log is there, or why there is none, so the part has its size. */
  onReady?: () => void
}

/** One agent's live log, then the way to tell it something. In a panel with a height, a long log scrolls inside it. */
export function AgentLog({ repoId, agent, label, onTerminal, onReady }: Props) {
  const state = useTimeline(repoId, agent)
  const noun = label.toLowerCase()
  const isReady = state.kind === 'ready' || state.kind === 'missing' || state.kind === 'error'
  useEffect(() => {
    if (isReady) onReady?.()
  }, [isReady, agent.id])
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-2.5 @3xl/main:[&>[role=group]]:max-h-none">
      <ToolLog state={state} noun={noun} />
      {onTerminal && (
        <p className="shrink-0 text-[0.8125rem] text-muted-foreground">
          To tell this {noun} something,{' '}
          <Button variant="link" className="h-auto border-0 p-0 align-baseline text-[0.8125rem] whitespace-normal text-foreground" onClick={onTerminal}>
            open Claude's terminal
          </Button>
          .
        </p>
      )}
    </div>
  )
}
