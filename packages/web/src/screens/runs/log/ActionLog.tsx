import type { ActionEntry } from '@openaflow/model'
import { ACTION_LOG_CAP, NO_ACTIONS, actionLogRows } from './action-log-view.ts'
import { QuietList, QuietSection } from './OtherActivity.tsx'

/** The quiet list of the board's actions, newest first, under Other activity. */
export function ActionLog({ entries, now }: { entries: ActionEntry[] | undefined; now: number }) {
  const rows = actionLogRows(entries, now)
  return (
    <QuietSection title="Action log" note={`newest ${ACTION_LOG_CAP}`}>
      {rows.length === 0 ? (
        <p className="text-[0.8125rem] text-muted-foreground">{NO_ACTIONS}</p>
      ) : (
        <QuietList rows={rows.map((r) => ({ key: r.key, text: `${r.repo} · ${r.target}`, time: r.time, chip: r.chip }))} />
      )}
    </QuietSection>
  )
}
