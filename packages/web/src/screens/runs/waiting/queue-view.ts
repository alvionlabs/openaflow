// The Waiting on you list on screen 1: the queue entries that wait on you for the selected run.
// The selected plan's own entries first, then the repo's entries that join no plan. Other plans'
// entries show under their own run. Pure; WaitingOnYou.tsx is the glue.

import { entryRows, waitingEntries, type BoardRepo, type EntryRow, type RunSummary } from '@openaflow/model'
import type { AnswerState } from './answer-flow.ts'
import type { Chip, ChipClass } from '../runs-view.ts'

// The entries and their words live in the model, since the desktop shell's toasts read the same list.
export { ANSWER_WAITING, waitingEntries } from '@openaflow/model'

/** A plan run's note: its Continue resumes /pod:code, which reads the answer. */
export const ANSWER_NOTE = 'Answer here, then press Continue. pod reads it when the run continues.'
/** A fix run's or repo row's note: /pod:fix reads no answers and a repo row has no Continue. */
export const ANSWER_NOTE_NEXT_WAVE = 'Answer here. pod reads it when a /pod:code run next starts a wave.'

/** The answer form's note for the selected run. */
export const answerNote = (selected: RunSummary): string =>
  selected.fix === undefined && selected.plan !== undefined ? ANSWER_NOTE : ANSWER_NOTE_NEXT_WAVE

/** A Waiting on you row: the model's row in words (`entryRows`), with its type chip. */
export type WaitingRow = EntryRow & { chip: Chip }

const TYPE_CLS: Record<string, ChipClass> = { BLOCKED: 's-bad', PENDING: 's-you', NOTE: 's-idle' }

const typeChip = (type: string): Chip => ({ cls: TYPE_CLS[type] ?? 's-idle', label: type || 'ENTRY' })

export function waitingRows(repo: BoardRepo | undefined, selected: RunSummary | undefined): WaitingRow[] {
  // entryRows maps waitingEntries one to one, so an entry and its row share an index.
  const entries = waitingEntries(repo, selected)
  return entryRows(repo, selected).map(({ key, line, ...rest }, i) => ({ key, line, chip: typeChip(entries[i]!.type), ...rest }))
}

/**
 * The key of the row the open form sits under; `end` when its entry has left the list (the form then
 * shows after it, so a result is never lost); undefined while closed or for another repo. Once answered,
 * the Board's line carries the answer, so an answered row whose line starts with the form's line matches too.
 */
export function formAnchor(s: AnswerState, rows: WaitingRow[], repoId: string): string | undefined {
  if (s.kind === 'idle' || s.target.repoId !== repoId) return undefined
  const line = s.target.line
  const row = rows.find((r) => r.line === line) ?? rows.find((r) => r.yourAnswer !== undefined && r.line.startsWith(line))
  return row?.key ?? 'end'
}
