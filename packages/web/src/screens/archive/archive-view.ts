// What the Archive shows: its hashes, the link's words, and the rows by day. Pure; the components only draw these.

import type { ArchivedRun } from '@openaflow/model'

/** The Archive's hash, and one run's. No slash after the `#`, so neither is read as a repo. */
export const archiveHash = (id?: string): string => (id === undefined ? '#archive' : `#archive/${encodeURIComponent(id)}`)

/** What an Archive hash names; undefined for any other hash. */
export function parseArchive(hash: string): { id?: string } | undefined {
  const m = /^#archive(?:\/([^/]+))?$/.exec(hash)
  if (!m) return undefined
  try {
    return m[1] === undefined ? {} : { id: decodeURIComponent(m[1]) }
  } catch {
    return {}
  }
}

/** The row of a run, by its id or the id of one that was folded into it. */
export const findArchived = (rows: readonly ArchivedRun[] | undefined, id: string): ArchivedRun | undefined =>
  rows?.find((r) => r.id === id || r.was?.includes(id))

/** How many runs finished and aren't seen yet, and the link's name, which says that number. */
export function newRuns(rows: readonly ArchivedRun[]): { count: number; label: string } {
  const count = rows.filter((r) => r.isNew).length
  return { count, label: count === 0 ? 'Archive' : `Archive, ${count} new ${count === 1 ? 'run' : 'runs'}` }
}

/** `Dec 22`, with the year when it isn't this one. */
export function dateOf(at: number, now: number): string {
  const d = new Date(at)
  const year = d.getFullYear() === new Date(now).getFullYear() ? {} : { year: 'numeric' as const }
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', ...year })
}

/** `Dec 22, 14:03`. */
export const dateTimeOf = (at: number, now: number): string =>
  `${dateOf(at, now)}, ${new Date(at).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })}`

/** `Today`, `Yesterday`, then the date, by the local calendar, so a day with a clock change counts as one. */
function dayOf(at: number, now: number): string {
  const today = new Date(now)
  const day = new Date(at).toDateString()
  if (day === today.toDateString()) return 'Today'
  return day === new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1).toDateString() ? 'Yesterday' : dateOf(at, now)
}

export type Day = { label: string; rows: ArchivedRun[] }

/** The runs of all repos, newest first, under their days. */
export function byDay(rows: readonly ArchivedRun[], now: number): Day[] {
  const days: Day[] = []
  for (const row of [...rows].sort((a, b) => b.endedAt - a.endedAt)) {
    const label = dayOf(row.endedAt, now)
    if (days.at(-1)?.label === label) days.at(-1)!.rows.push(row)
    else days.push({ label, rows: [row] })
  }
  return days
}

const NOTHING_LEFT = 'Nothing is left to restore.'
// By the server's error word.
const REFUSALS: Record<string, string> = {
  'newer run': 'A newer run of this work is in the sidebar, so this one stays here.',
  finished: "This run finished, so it can't be restored.",
  'nothing to restore': NOTHING_LEFT,
  'not a run': NOTHING_LEFT,
}

/** What a failed Restore says, from the request's message. */
export const restoreFailure = (message: string): string => REFUSALS[message] ?? "Couldn't restore. Please try again."
