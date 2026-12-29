import { Button } from '../../../components/ui/Button.tsx'

type Item = { key: string; text: string; time?: string; hasLog: boolean }
/** `focusKey`: the row that takes the focus when the list opens. */
type Props = { items: Item[]; onPick: (key: string) => void; focusKey?: string | undefined }

// A button and a plain row share their box, so their words line up.
const rowClass = 'flex w-full min-w-0 items-baseline justify-between gap-3 px-2 py-1.5 text-left text-sm'

/** Agents in the order given. A row with a log opens it. A long list scrolls inside its panel. */
export function AgentList({ items, onPick, focusKey }: Props) {
  return (
    <ol className="max-h-88 min-h-0 min-w-0 divide-y overflow-auto rounded-md border bg-card px-1 @3xl/main:max-h-none">
      {items.map(({ key, text, time, hasLog }) => {
        const words = (
          <>
            <span className="min-w-0 wrap-anywhere">{text}</span>
            {time && <span className="shrink-0 font-mono text-xs text-muted-foreground tabular-nums">{time}</span>}
          </>
        )
        return (
          <li key={key} className="min-w-0 py-0.5">
            {hasLog ? (
              <Button
                variant="ghost"
                className={`${rowClass} h-auto font-normal whitespace-normal`}
                data-takes-focus={key === focusKey ? '' : undefined}
                onClick={() => onPick(key)}
                // Enter can still be down from the button that gave this row the focus.
                onKeyDown={(e) => {
                  if (e.repeat) e.preventDefault()
                }}
              >
                {words}
              </Button>
            ) : (
              <div className={`${rowClass} border border-transparent`}>{words}</div>
            )}
          </li>
        )
      })}
    </ol>
  )
}
