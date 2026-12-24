import { DotLine } from '../../../components/DotLine.tsx'
import { Button } from '../../../components/ui/Button.tsx'
import type { WaitingRow } from './queue-view.ts'
import { busyLabel, type ResolveFlow, type ResolveState, type ResolveTarget } from './resolve-flow.ts'

/** The muted line under an entry: `Done: <reason>`, or the value in use as the default, cut to one line with the whole in a title. */
export function TriageLine({ row }: { row: WaitingRow }) {
  const text = row.done !== undefined ? `Done: ${row.done}` : row.keep !== undefined ? `Default: ${row.keep}` : undefined
  if (text === undefined) return null
  return (
    <p className="max-w-[72ch] min-w-0 truncate text-[0.8125rem] text-muted-foreground in-data-[slot=next-step]:mt-2" title={text}>
      {text}
    </p>
  )
}

/** Close or Keep, a secondary button beside Answer. `busy`: another write runs, so it waits. */
export function TriageButton({ target, state, flow, busy, size }: { target: ResolveTarget; state: ResolveState; flow: ResolveFlow; busy: boolean; size: 'sm' | 'md' }) {
  const label = busyLabel(state, target) ?? (target.kind === 'close' ? 'Close' : 'Keep')
  return (
    <Button variant="ghost" size={size === 'sm' ? 'sm' : 'default'} disabled={busy || state.kind === 'saving'} onClick={() => flow.start(target)}>
      {label}
    </Button>
  )
}

/** A failed Close or Keep: the reason, and Dismiss. */
export function TriageError({ state, flow }: { state: ResolveState; flow: ResolveFlow }) {
  if (state.kind !== 'error') return null
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
      <DotLine tone="blocked" role="alert">
        {state.message}
      </DotLine>
      <Button variant="ghost" size="sm" onClick={() => flow.dismiss()}>
        Dismiss
      </Button>
    </div>
  )
}
