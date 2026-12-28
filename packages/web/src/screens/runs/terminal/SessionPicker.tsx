import { cn } from '../../../components/ui/cn.ts'
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from '../../../components/ui/Select.tsx'
import type { PageSession } from './terminal-tab.ts'

/** Which session the Terminal tab of a repo's page shows (`pageSessions`). With one there is nothing to pick, and it draws nothing. */
export function SessionPicker({ sessions, shown, onPick }: { sessions: readonly PageSession[]; shown: string; onPick: (marker: string) => void }) {
  const now = sessions.find((s) => s.marker === shown)
  if (sessions.length < 2 || !now) return null
  return (
    <div className="min-w-0 pt-4">
      <Select value={shown} onValueChange={(marker) => marker !== null && onPick(marker)}>
        <SelectTrigger aria-label="Session" className="max-w-full min-w-0">
          <SelectValue>
            <Name session={now} className="truncate" />
          </SelectValue>
        </SelectTrigger>
        <SelectContent align="start" alignItemWithTrigger={false} className="w-auto max-w-[min(24rem,90vw)]">
          <SelectGroup>
            {sessions.map((s) => (
              // The stock item never breaks a line. Here a long name must, or its end is cut off under the check.
              <SelectItem key={s.marker} value={s.marker} label={s.name} className="*:first:min-w-0 *:first:shrink *:first:whitespace-normal">
                <Name session={s} />
              </SelectItem>
            ))}
          </SelectGroup>
        </SelectContent>
      </Select>
    </div>
  )
}

/** The start tells two runs of one name apart, so it is never cut. */
const Name = ({ session: { name, started }, className }: { session: PageSession; className?: string }) => (
  <span className="flex min-w-0 gap-1.5">
    <span className={cn('min-w-0 wrap-anywhere', className)}>{name}</span> <span className="shrink-0 text-muted-foreground">started {started}</span>
  </span>
)
