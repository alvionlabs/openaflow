import { Check, CircleAlert } from 'lucide-react'
import { cn } from './ui/cn.ts'

/** A run's status as a shape: a turning ring, a solid dot, a dot with an exclamation mark, a hollow circle, and a check. */
export type StatusShape = 'running' | 'needs-you' | 'blocked' | 'idle' | 'finished'

/** Each shape in the middle of its box, 14 px in the sidebar, so the signs share one rail. The ring grows with its box. */
const SHAPES: Record<Exclude<StatusShape, 'blocked' | 'finished'>, string> = {
  // A faint ring with one bright quarter. With reduced motion it stands still, and its shape still says running.
  running: 'size-[calc(100%-2px)] border-2 border-[color-mix(in_srgb,var(--running)_30%,transparent)] border-t-running motion-safe:animate-[spin_1.6s_linear_infinite]',
  'needs-you': 'size-2.5 bg-needs-you',
  idle: 'size-2 border-[1.5px] border-idle',
}

/** A status by shape and color: a run in the sidebar, and a card that works. It has no words: the caller gives them. */
export function StatusSign({ sign, className }: { sign: StatusShape; className?: string }) {
  return (
    <span className={cn('inline-flex size-3.5 flex-none items-center justify-center', className)} data-slot="status-sign" data-sign={sign} aria-hidden="true">
      {sign === 'blocked' ? (
        <CircleAlert className="size-3.5 fill-blocked text-background [&>circle]:stroke-blocked" strokeWidth={2.75} />
      ) : sign === 'finished' ? (
        <Check className="size-3.5 text-ready" strokeWidth={2.75} />
      ) : (
        <span className={cn('rounded-full', SHAPES[sign])} />
      )}
    </span>
  )
}
