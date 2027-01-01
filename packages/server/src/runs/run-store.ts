// The saved runs, behind an interface that names no database. Another database can take SQLite's place: write a provider
// folder beside `sqlite/`, make it pass run-store-suite.ts, and pick it in `openRunStore`. Lint keeps the provider's
// code in its folder. The rules are sprint saved-runs' shared contract §2
// (.openaflow/workflows/claude-pod/state/sprints/saved-runs.md), and run-end's §4, §7, and §8 for how a run ends.

import type { ArchivedRun, Board, CardFlow, RunRecord, RunState, SavedRun } from '@openaflow/model'
import { openSqliteRunStore } from './sqlite/sqlite-run-store.ts'

/** What was kept of a run that ended, without its cards: `RunStore.flow` has them. */
export type StoredRecord = Omit<RunRecord, 'flow'>

/** A plan or a branch of a run. `isBranch`: it is a branch, and its name doesn't say so. */
export type RunNameOf = { name: string; isBranch?: true }

/** A saved run, and what only the server needs of it. It is archived when it has `archivedAt`. */
export type StoredRun = Omit<SavedRun, 'left' | 'pr' | 'prs' | 'others' | 'isBranch'> & {
  repoPath: string
  /** Its plans and branches, in the order they came. Missing: only its `ref`, whose name says what it is. Never empty. */
  names?: RunNameOf[]
  /** Its state on the last Board that listed it. */
  state?: RunState
  /** Made by Start, so Claude's title may replace its name. */
  fromStart?: true
  archivedAt?: number
  archivedBy?: ArchivedRun['by']
  /** The user saw it in the Archive. */
  seen?: true
  /** Saved when it finished, or when it was archived. A run that came back from the Archive still has it. */
  record?: StoredRecord
}

/** A run as `add` takes it: it didn't end, and nothing was folded into it. */
export type NewRun = Omit<StoredRun, 'was' | 'names' | 'finishedAt' | 'archivedAt' | 'archivedBy' | 'seen' | 'record'>

/**
 * One change, as plain data. A change that names a run the store doesn't list fails, and so does an `add` of an id it has. `remove` of a run that isn't there, and `relink` of a session no run has, change nothing.
 */
export type RunChange =
  | { do: 'add'; run: NewRun }
  /** Sets the fields given. A missing field stays as it is. A new name goes in the run's record too, so the old one is gone. */
  | { do: 'set'; id: string; fields: Partial<Pick<StoredRun, 'kind' | 'name' | 'nameFrom' | 'ref' | 'state'>> }
  /** The session becomes the run's newest. One it already has keeps its place. */
  | { do: 'link'; id: string; session: string }
  /** The run has this plan or branch too. One that it has stays as it is. */
  | ({ do: 'attach'; id: string } & RunNameOf)
  /** `to` takes the place of `from`, in every run that has it. */
  | { do: 'relink'; from: string; to: string }
  /** The run is kept but never listed again. Its id, and those folded into it, go in `was` of `into`, which gets its sessions. */
  | { do: 'fold'; id: string; into: string }
  /** The run goes for good, with the runs folded into it. */
  | { do: 'remove'; id: string }
  /** The run finished. */
  | { do: 'finish'; id: string; at: number; record: RunRecord }
  /** The run goes to the Archive. With no `record`, the one that it has stays. */
  | { do: 'archive'; id: string; at: number; by: ArchivedRun['by']; record?: RunRecord }
  /** The run is live again: it comes back from the Archive, and it isn't finished any more. */
  | { do: 'restore'; id: string }
  | { do: 'seen'; id: string }
  /** The first start of this version is over: each run and session that showed before it is in the store. */
  | { do: 'mark-imported' }

/** `ok`, or what the Board says about the store. */
export type RunStoreStatus = { state: 'ok' } | NonNullable<Board['runStore']>

/**
 * Every call that reads or writes returns a promise: a database can be slow, or on another machine. It rejects when the
 * store can't be read or written, so an answer is never a guess. An error's message never holds a run's name.
 */
export type RunStore = {
  /** Oldest first, the archived ones too. A read-only store reads what another server saved since. */
  list(): Promise<StoredRun[]>
  /** The cards that were saved with the run's record. */
  flow(id: string): Promise<CardFlow | undefined>
  /**
   * Applies all the changes, in order, or none of them. A read-only store refuses. `seen`: what `list` answered, when the
   * changes follow from it. `false`: the runs are other ones by now, because another server changed them, and nothing was applied.
   */
  apply(changes: RunChange[], seen?: readonly StoredRun[]): Promise<boolean>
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
