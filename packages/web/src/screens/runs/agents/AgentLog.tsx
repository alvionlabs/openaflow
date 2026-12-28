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
}

/** One agent's live log, then the way to tell it something. */
export function AgentLog({ repoId, agent, label, onTerminal }: Props) {
  const state = useTimeline(repoId, agent)
  const noun = label.toLowerCase()
  return (
    <div className="grid min-w-0 content-start gap-2.5">
      <ToolLog state={state} noun={noun} />
      {onTerminal && (
        <p className="text-[0.8125rem] text-muted-foreground">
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
