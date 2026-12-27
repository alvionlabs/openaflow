// The saved runs, behind an interface that names no database. Another database can take SQLite's place: write a provider
// folder beside `sqlite/`, make it pass run-store-suite.ts, and pick it in `openRunStore`. Lint keeps the provider's
// code in its folder. The rules are sprint saved-runs' shared contract §2
// (.openaflow/workflows/claude-pod/state/sprints/saved-runs.md).

import type { Board, RunState, SavedRun } from '@openaflow/model'
import { openSqliteRunStore } from './sqlite/sqlite-run-store.ts'

/** A saved run, and what only the server needs of it. */
export type StoredRun = SavedRun & {
  repoPath: string
  /** Its state on the last Board that listed it. */
  state?: RunState
  /** Made by Start, so Claude's title may replace its name. */
  fromStart?: true
}

/**
 * One change, as plain data. A change that names a run the store doesn't list (`set`, `link`, `fold`) fails, and so does
 * an `add` of an id it has. `remove` of a run that isn't there, and `relink` of a session no run has, change nothing.
 */
export type RunChange =
  | { do: 'add'; run: Omit<StoredRun, 'was'> }
  /** Sets the fields given. A missing field stays as it is. */
  | { do: 'set'; id: string; fields: Partial<Pick<StoredRun, 'kind' | 'name' | 'nameFrom' | 'ref' | 'state'>> }
  /** The session becomes the run's newest. One it already has keeps its place. */
  | { do: 'link'; id: string; session: string }
  /** `to` takes the place of `from`, in every run that has it. */
  | { do: 'relink'; from: string; to: string }
  /** The run is kept but never listed again. Its id, and those folded into it, go in `was` of `into`, which gets its sessions. */
  | { do: 'fold'; id: string; into: string }
  /** The run goes for good, with the runs folded into it. */
  | { do: 'remove'; id: string }
  /** The runs of the version before are in the store. */
  | { do: 'mark-imported' }

/** `ok`, or what the Board says about the store. */
export type RunStoreStatus = { state: 'ok' } | NonNullable<Board['runStore']>

/**
 * Every call that reads or writes returns a promise: a database can be slow, or on another machine. It rejects when the
 * store can't be read or written, so an answer is never a guess. An error's message never holds a run's name.
 */
export type RunStore = {
  /** Oldest first. A read-only store reads what another server saved since. */
  list(): Promise<StoredRun[]>
  /** Applies all the changes, in order, or none of them. A read-only store refuses. */
  apply(changes: RunChange[]): Promise<void>
  /** Whether `mark-imported` was ever applied. */
  imported(): Promise<boolean>
  /** As of the last call. `unavailable` ends when a later call works again. */
  status(): RunStoreStatus
  /** Every later call that reads or writes rejects. A second close does nothing. */
  close(): Promise<void>
}

export type RunStoreOptions = {
  configDir: string
  /** Whether this server saves runs. One that doesn't makes no file and changes none. */
  writable: boolean
  log: (line: string) => void
}

/** Opens the run store, and is the one place that picks its database. It never rejects: a store it can't open says `unavailable`. */
export function openRunStore(o: RunStoreOptions): Promise<RunStore> {
  return openSqliteRunStore(o)
}
