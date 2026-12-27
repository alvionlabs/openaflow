// Queue triage: the pending entries the board can settle in one click. `Done`: the board's own data
// shows the entry is settled (Close). `Keep`: the entry states the value pod goes on with (Keep).
// Never automatic: the human clicks. Pure. The rules and why are in .openaflow/workflows/claude-pod/state/feature-details/queue-and-replies.md.

import type { BoardRepo } from './board.ts'
import { doorNote, planComplete } from './formats.ts'
import { cleanAnswer, isAnswerable } from './queue-answer.ts'
import type { QueueItem } from './run-model.ts'

/** What the row offers: `done` (the reason) wins over `keep` (the value in use). */
export type Triage = { done?: string; keep?: string }

type TriageRepo = Pick<BoardRepo, 'model' | 'prs'>

/** Markdown marks out, the words kept: the text the row shows. */
const plain = (text: string) =>
  text
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[*`]/g, '')
    .replace(/\s+/g, ' ')
    .trim()

const VALUE = /\bvalue in use\s*:\s*/i
/** A sentence ends at `.`, `!` or `?` before a space or the end; a `.` inside a URL or a file name doesn't. */
const SENTENCE_END = /[.!?](?=\s|$)/

/** The value after `Value in use:`, up to the end of its sentence; any case, marks out. Undefined with none. */
export function valueInUse(body: string): string | undefined {
  const text = plain(body)
  const m = VALUE.exec(text)
  if (!m) return undefined
  const rest = text.slice(m.index + m[0].length)
  const end = SENTENCE_END.exec(rest)
  const value = (end ? rest.slice(0, end.index) : rest).trim()
  return value === '' ? undefined : value
}

/** The PR whose merge settles a pending entry: a plan-complete entry's final PR, or a door entry's PR. */
export const settlingPr = (entry: QueueItem): number | undefined => planComplete(entry)?.pr ?? doorNote(entry)?.pr

/** Why the entry is settled: gh says its PR (`settlingPr`) merged. Undefined when gh doesn't know that PR. */
export function doneReason(repo: Pick<TriageRepo, 'prs'>, entry: QueueItem): string | undefined {
  const n = settlingPr(entry)
  return n !== undefined && repo.prs.some((p) => p.number === n && p.state === 'merged') ? `PR #${n} merged` : undefined
}

/** Close or Keep for an entry you can answer; Done wins. Keep only on a PENDING: a BLOCKED halts pod and needs a real answer. */
export function triage(repo: TriageRepo, entry: QueueItem): Triage {
  if (!isAnswerable(entry)) return {}
  const done = doneReason(repo, entry)
  if (done !== undefined) return { done }
  const keep = entry.type === 'PENDING' ? valueInUse(entry.body) : undefined
  return keep === undefined ? {} : { keep }
}

const PENDING = /\*\*Resolution:\*\*\s*pending\b/i

/** The line with its `**Resolution:** pending` rewritten to `**Resolution:** <text>`; undefined when the line isn't pending. */
export function withResolution(line: string, text: string): string | undefined {
  if (!PENDING.test(line)) return undefined
  return line.replace(PENDING, () => `**Resolution:** ${text}`)
}

/** The queue's resolution format: `<date> — <what changed>`. */
export const closeText = (date: string, reason: string) => `${date} — closed from the board: ${reason}`
export const keepText = (date: string, value: string) => `${date} — kept: ${value}`

/** A resolution text on one line, with the answer's rules (no markers, no control characters, a length cap). */
export const cleanResolution = cleanAnswer
