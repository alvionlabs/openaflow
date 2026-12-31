import type { FlowCard } from '@openaflow/model'
import { workOf } from './card-view.ts'

/** The finished cards of a stack, in the order given, as plain text. A long list scrolls inside its panel. */
export function AgentList({ cards }: { cards: readonly FlowCard[] }) {
  return (
    <ol aria-label="Steps in this stack" className="max-h-88 min-h-0 min-w-0 divide-y overflow-auto rounded-md border bg-card px-3 @3xl/main:max-h-none">
      {cards.map((card) => {
        const { text, time } = workOf(card)
        return (
          <li key={card.key} className="flex min-w-0 items-baseline justify-between gap-3 py-2 text-sm">
            <span className="min-w-0 wrap-anywhere">{text}</span>
            {time && <span className="shrink-0 font-mono text-xs text-muted-foreground tabular-nums">{time}</span>}
          </li>
        )
      })}
    </ol>
  )
}
