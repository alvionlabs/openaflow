import { Button } from '../../../components/ui/Button.tsx'

type Item = { key: string; text: string; time?: string; hasLog: boolean }
type Props = { items: Item[]; onPick: (key: string) => void }

// A button and a plain row share their box, so their words line up.
const rowClass = 'flex w-full min-w-0 items-baseline justify-between gap-3 px-2 py-1.5 text-left text-sm'

/** Agents in the order given. A row with a log opens it. */
export function AgentList({ items, onPick }: Props) {
  return (
    <ol className="grid min-w-0 divide-y">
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
              <Button variant="ghost" className={`${rowClass} h-auto font-normal whitespace-normal`} onClick={() => onPick(key)}>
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
