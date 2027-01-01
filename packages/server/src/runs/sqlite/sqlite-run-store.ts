// The run store on SQLite: `<config dir>/runs.db`, with Node's own `node:sqlite`. Only this folder knows SQL, the file,
// and SQLite's errors. Only a server with a terminal channel writes the file; any other opens it for each read.

import { chmodSync, closeSync, existsSync, openSync, renameSync, truncateSync } from 'node:fs'
import { join } from 'node:path'
import type { DatabaseSync, SQLInputValue } from 'node:sqlite'
import { isDeepStrictEqual } from 'node:util'
import type { CardFlow, RunRecord } from '@openaflow/model'
import type { RunChange, RunStore, RunStoreOptions, RunStoreStatus, StoredRecord, StoredRun } from '../run-store.ts'
import { ENDS, MIGRATIONS, NAMES } from './sqlite-schema.ts'

const FILE = 'runs.db'
/** How long a call waits for another server's write. The whole server waits with it. */
const BUSY_MS = 1_000
/** How long a start waits for the lock: while another server replaces a damaged file, or has such a file open. */
const LOCK_MS = 3_000
/** How long it waits at a time to be the only one. In between it looks at the file again: another server may have replaced it. */
const ALONE_MS = 100

// SQLite's result codes, https://sqlite.org/rescode.html. The low byte of an extended code is the plain one.
const SQLITE_ERROR = 1
const SQLITE_BUSY = 5
const SQLITE_CORRUPT = 11
const SQLITE_CONSTRAINT = 19
const SQLITE_NOTADB = 26

const codeOf = (err: unknown): number | undefined => {
  const code = (err as { errcode?: unknown } | null)?.errcode
  return typeof code === 'number' ? code & 0xff : undefined
}

/** Our own refusal: the store itself is well. */
class RefusedChange extends Error {}
/** The file is broken, by SQLite's own check or because its tables aren't there. */
class DamagedFile extends Error {}

/** For a log line or an error: SQLite's general text for the code, never its message, which can quote data. */
const reasonOf = (err: unknown): string => {
  const { errstr, code } = err as { errstr?: string; code?: string }
  return errstr ?? code ?? (err instanceof Error ? err.message : String(err))
}

function transaction<T>(db: DatabaseSync, kind: 'DEFERRED' | 'IMMEDIATE', work: () => T): T {
  db.exec(`BEGIN ${kind}`)
  try {
    const result = work()
    db.exec('COMMIT')
    return result
  } catch (err) {
    try {
      db.exec('ROLLBACK')
    } catch {
      // SQLite already rolled back by itself.
    }
    throw err
  }
}

const versionOf = (db: DatabaseSync): number => (db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version

/** The version, or a throw for a file that a newer app made. */
function knownVersion(db: DatabaseSync): number {
  const version = versionOf(db)
  if (version > MIGRATIONS.length) throw new Error('a newer version of the app made it')
  return version
}

function migrate(db: DatabaseSync): void {
  transaction(db, 'IMMEDIATE', () => {
    // Read again inside the lock: another server may have done it.
    const from = knownVersion(db)
    for (const step of MIGRATIONS.slice(from)) db.exec(step)
    if (from < MIGRATIONS.length) db.exec(`PRAGMA user_version = ${MIGRATIONS.length}`)
    db.exec(ENDS)
    db.exec(NAMES)
  })
}

/** SQLite's own check, then whether the tables are there. */
function checkFile(db: DatabaseSync): void {
  const found = db.prepare('PRAGMA integrity_check(1)').get() as { integrity_check: string }
  if (found.integrity_check !== 'ok') throw new DamagedFile('its check failed')
}
function checkTables(db: DatabaseSync): void {
  try {
    readRuns(db)
    readImported(db)
  } catch (err) {
    if (codeOf(err) === SQLITE_ERROR) throw new DamagedFile('its tables are not there')
    throw err
  }
}

type RunRow = { id: string; repo_path: string; kind: StoredRun['kind']; name: string | null; name_from: StoredRun['nameFrom'] | null; started_at: number; ref: string | null; state: StoredRun['state'] | null; from_start: number; folded_into: string | null }

type EndRow = { run_id: string; finished_at: number | null; archived_at: number | null; archived_by: StoredRun['archivedBy'] | null; seen: number; record: string | null }

/** Both tables of `ENDS` are made at once. A file of the version before has none, until a writer opens it. */
const hasEnds = (db: DatabaseSync): boolean => hasTable(db, 'run_ends')
const hasTable = (db: DatabaseSync, name: string): boolean => db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name) !== undefined

/** A saved JSON text. One that can't be read is as if nothing was kept: the run itself is still good. */
function fromJson<T>(text: string | null | undefined): T | undefined {
  if (text === null || text === undefined) return undefined
  try {
    return JSON.parse(text) as T
  } catch {
    return undefined
  }
}

function readEnds(db: DatabaseSync, runs: ReadonlyMap<string, StoredRun>): void {
  if (!hasEnds(db)) return
  for (const e of db.prepare('SELECT run_id, finished_at, archived_at, archived_by, seen, record FROM run_ends').all() as EndRow[]) {
    const run = runs.get(e.run_id)
    if (!run) continue
    if (e.finished_at !== null) run.finishedAt = e.finished_at
    if (e.archived_at !== null) run.archivedAt = e.archived_at
    if (e.archived_by !== null) run.archivedBy = e.archived_by
    if (e.seen === 1) run.seen = true
    const record = fromJson<StoredRecord>(e.record)
    if (record) run.record = record
  }
}

function readNames(db: DatabaseSync, runs: ReadonlyMap<string, StoredRun>): void {
  if (!hasTable(db, 'run_names')) return
  for (const n of db.prepare('SELECT run_id, name, is_branch FROM run_names ORDER BY position').all() as { run_id: string; name: string; is_branch: number }[]) {
    const run = runs.get(n.run_id)
    if (run) (run.names ??= []).push({ name: n.name, ...(n.is_branch === 1 ? { isBranch: true as const } : {}) })
  }
}

function readFlow(db: DatabaseSync, id: string): CardFlow | undefined {
  if (!hasEnds(db)) return undefined
  return fromJson((db.prepare('SELECT flow FROM run_ends WHERE run_id = ?').get(id) as { flow: string | null } | undefined)?.flow)
}

function readRuns(db: DatabaseSync): StoredRun[] {
  const rows = db.prepare('SELECT id, repo_path, kind, name, name_from, started_at, ref, state, from_start, folded_into FROM runs ORDER BY started_at, seq').all() as RunRow[]
  const runs = new Map<string, StoredRun>()
  for (const r of rows) {
    if (r.folded_into !== null) continue
    const run: StoredRun = { id: r.id, repoPath: r.repo_path, kind: r.kind, startedAt: r.started_at, sessions: [] }
    if (r.name !== null) run.name = r.name
    if (r.name_from !== null) run.nameFrom = r.name_from
    if (r.ref !== null) run.ref = r.ref
    if (r.state !== null) run.state = r.state
    if (r.from_start === 1) run.fromStart = true
    runs.set(r.id, run)
  }
  for (const r of rows) {
    const into = r.folded_into === null ? undefined : runs.get(r.folded_into)
    if (into) (into.was ??= []).push(r.id)
  }
  readEnds(db, runs)
  readNames(db, runs)
  for (const s of db.prepare('SELECT run_id, session FROM run_sessions ORDER BY position').all() as { run_id: string; session: string }[]) runs.get(s.run_id)?.sessions.push(s.session)
  return [...runs.values()]
}

const readImported = (db: DatabaseSync): boolean => hasEnds(db) && db.prepare('SELECT done FROM first_start').get() !== undefined

/** Each field `set` can change, with its column. */
const COLUMNS = { kind: 'kind', name: 'name', nameFrom: 'name_from', ref: 'ref', state: 'state' } as const satisfies Record<keyof Extract<RunChange, { do: 'set' }>['fields'], string>

/** Applies one change, inside the caller's transaction. */
function applyChange(db: DatabaseSync, c: RunChange): void {
  const sql = (text: string, ...values: SQLInputValue[]) => void db.prepare(text).run(...values)
  const mustList = (id: string) => {
    if (!db.prepare('SELECT 1 FROM runs WHERE id = ? AND folded_into IS NULL').get(id)) throw new RefusedChange(`no run ${id}`)
  }
  const recorded = ({ flow, ...rest }: RunRecord): [string, string | null] => {
    return [JSON.stringify(rest), flow === undefined ? null : JSON.stringify(flow)]
  }
  const link = (id: string, session: string) => sql('INSERT INTO run_sessions (run_id, session) VALUES (?, ?) ON CONFLICT DO NOTHING', id, session)
  switch (c.do) {
    case 'add': {
      const { id, repoPath, kind, name, nameFrom, startedAt, ref, state, fromStart, sessions } = c.run
      sql(
        'INSERT INTO runs (id, repo_path, kind, name, name_from, started_at, ref, state, from_start) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
        id, repoPath, kind, name ?? null, nameFrom ?? null, startedAt, ref ?? null, state ?? null, fromStart ? 1 : 0,
      )
      for (const session of sessions) link(id, session)
      return
    }
    case 'set':
      mustList(c.id)
      for (const [field, column] of Object.entries(COLUMNS) as [keyof typeof COLUMNS, string][]) {
        const value = c.fields[field]
        if (value !== undefined) sql(`UPDATE runs SET ${column} = ? WHERE id = ?`, value, c.id)
      }
      if (c.fields.name !== undefined) sql("UPDATE run_ends SET record = json_set(record, '$.name', ?) WHERE run_id = ? AND json_valid(record)", c.fields.name, c.id)
      return
    case 'link':
      mustList(c.id)
      return link(c.id, c.session)
    case 'attach':
      mustList(c.id)
      return sql('INSERT INTO run_names (run_id, name, is_branch) VALUES (?, ?, ?) ON CONFLICT DO NOTHING', c.id, c.name, c.isBranch ? 1 : 0)
    case 'relink':
      if (c.from === c.to) return
      // A run that already has `to` keeps it, and loses `from`.
      sql('UPDATE OR IGNORE run_sessions SET session = ? WHERE session = ?', c.to, c.from)
      return sql('DELETE FROM run_sessions WHERE session = ?', c.from)
    case 'fold': {
      mustList(c.id)
      mustList(c.into)
      if (c.id === c.into) throw new RefusedChange(`run ${c.id} can't be folded into itself`)
      const moved = db.prepare('SELECT session FROM run_sessions WHERE run_id = ? ORDER BY position').all(c.id) as { session: string }[]
      for (const { session } of moved) link(c.into, session)
      sql('DELETE FROM run_sessions WHERE run_id = ?', c.id)
      return sql('UPDATE runs SET folded_into = ? WHERE id = ? OR folded_into = ?', c.into, c.id, c.id)
    }
    case 'remove':
      return sql('DELETE FROM runs WHERE id = ?', c.id)
    case 'finish':
      mustList(c.id)
      return sql(
        'INSERT INTO run_ends (run_id, finished_at, record, flow) VALUES (?, ?, ?, ?) ON CONFLICT (run_id) DO UPDATE SET finished_at = excluded.finished_at, record = excluded.record, flow = excluded.flow',
        c.id, c.at, ...recorded(c.record),
      )
    case 'archive':
      mustList(c.id)
      sql(
        'INSERT INTO run_ends (run_id, archived_at, archived_by) VALUES (?, ?, ?) ON CONFLICT (run_id) DO UPDATE SET archived_at = excluded.archived_at, archived_by = excluded.archived_by, seen = 0',
        c.id, c.at, c.by,
      )
      if (c.record) sql('UPDATE run_ends SET record = ?, flow = ? WHERE run_id = ?', ...recorded(c.record), c.id)
      return
    case 'restore':
      mustList(c.id)
      return sql('UPDATE run_ends SET finished_at = NULL, archived_at = NULL, archived_by = NULL, seen = 0 WHERE run_id = ?', c.id)
    case 'seen':
      mustList(c.id)
      return sql('UPDATE run_ends SET seen = 1 WHERE run_id = ?', c.id)
    case 'mark-imported':
      // The version before reads the first one, if the user goes back to it.
      sql('INSERT INTO imported (done) VALUES (1) ON CONFLICT DO NOTHING')
      return sql('INSERT INTO first_start (done) VALUES (1) ON CONFLICT DO NOTHING')
  }
}

/** Whether a change can take a name out of the file. */
const dropsName = (c: RunChange) => c.do === 'remove' || c.do === 'finish' || c.do === 'archive' || (c.do === 'set' && c.fields.name !== undefined)

type Sqlite = typeof import('node:sqlite')

/** Opens the file for reads and writes: makes it, checks it, and brings its tables up to date. */
function openWriter(sqlite: Sqlite, file: string): DatabaseSync {
  try {
    // Made here, not by SQLite, which would let other users read it. The journal gets the same mode from SQLite.
    closeSync(openSync(file, 'wx', 0o600))
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err
  }
  const db = new sqlite.DatabaseSync(file)
  try {
    // For a file that something else made, or whose mode was changed: set before this server writes a name in it.
    chmodSync(file, 0o600)
  } catch {
    // This disk keeps no modes.
  }
  try {
    db.exec(`PRAGMA busy_timeout = ${BUSY_MS}`)
    // Before anything writes: a newer file stays as it is, whatever is in it.
    knownVersion(db)
    checkFile(db)
    // Old text leaves no trace: freed bytes are zeroed, the journal goes after each change, and no temp file is written.
    db.exec('PRAGMA journal_mode = DELETE; PRAGMA secure_delete = ON; PRAGMA temp_store = MEMORY; PRAGMA foreign_keys = ON')
    migrate(db)
    checkTables(db)
    return db
  } catch (err) {
    db.close()
    throw err
  }
}

const isDamage = (err: unknown) => err instanceof DamagedFile || codeOf(err) === SQLITE_CORRUPT || codeOf(err) === SQLITE_NOTADB

/**
 * Moves a damaged file out of the way, and answers its new path. Windows refuses while another program has the file open,
 * such as a server that reads it for its Board, so it tries again for `BUSY_MS`.
 */
function keepAside(file: string): string {
  const kept = `${file}.damaged-${new Date().toISOString().replace(/[:.]/g, '-')}`
  const end = Date.now() + BUSY_MS
  for (;;) {
    try {
      renameSync(file, kept)
      return kept
    } catch (err) {
      if (!['EPERM', 'EBUSY', 'EACCES'].includes((err as NodeJS.ErrnoException).code ?? '') || Date.now() > end) throw err
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50)
    }
  }
}

/**
 * Every writer holds this lock, shared, from before it opens the file until after it closes it. Only a server that has it
 * alone moves a damaged file, so no writer has the file open then. One that had would take the new file's journal, which
 * SQLite finds by its path, for its own: it would play it into the kept file and delete it, and break the other server's
 * save (https://sqlite.org/howtocorrupt.html, "Unlinking or renaming a database file while in use"). A read-only server
 * needs no lock: SQLite plays back and deletes no journal for it.
 *
 * The lock is SQLite's own, on an empty file beside the store. The system frees it when its process ends, also in a
 * crash, so none is ever left behind. The empty file stays: deleting it would let two servers lock two different files.
 */
function takeLock(sqlite: Sqlite, file: string, how: 'shared' | 'alone', ms: number): DatabaseSync {
  const lock = new sqlite.DatabaseSync(`${file}.lock`)
  try {
    lock.exec(`PRAGMA busy_timeout = ${ms}; PRAGMA journal_mode = MEMORY`)
    lock.exec(how === 'alone' ? 'BEGIN EXCLUSIVE' : 'BEGIN')
    // A `BEGIN` alone locks nothing: the first read does, until the transaction ends with the connection.
    versionOf(lock)
    return lock
  } catch (err) {
    lock.close()
    throw err
  }
}

/** The lock, also when something wrote in its file: nothing in it is of use, so it is emptied. It is still the same file. */
function lockFor(sqlite: Sqlite, file: string, how: 'shared' | 'alone', ms: number): DatabaseSync {
  try {
    return takeLock(sqlite, file, how, ms)
  } catch (err) {
    if (!isDamage(err)) throw err
    truncateSync(`${file}.lock`)
    return takeLock(sqlite, file, how, ms)
  }
}

/** Moves the file away if it is still damaged once this server is the only one: another may have replaced it. */
function moveDamaged(sqlite: Sqlite, file: string): string | undefined {
  const lock = lockFor(sqlite, file, 'alone', ALONE_MS)
  try {
    openWriter(sqlite, file).close()
    return undefined
  } catch (err) {
    if (!isDamage(err)) throw err
    return keepAside(file)
  } finally {
    lock.close()
  }
}

/** The open file, and the lock that says so. `kept`: where this server moved a damaged one, and `reason` what was wrong with it. */
type Opened = { db: DatabaseSync; lock?: DatabaseSync; kept?: string; reason?: string }

/** Opens the store's file under its lock. A damaged file is moved away first, and a new one made. */
function openLocked(sqlite: Sqlite, file: string): Opened {
  const end = Date.now() + LOCK_MS
  let moved: Pick<Opened, 'kept' | 'reason'> = {}
  for (;;) {
    let lock: DatabaseSync | undefined
    try {
      lock = lockFor(sqlite, file, 'shared', LOCK_MS)
    } catch (err) {
      // Another server is at a damaged file. A lock that can't be used at all stops no good store: only a move needs it.
      if (codeOf(err) === SQLITE_BUSY) throw err
    }
    try {
      return { db: openWriter(sqlite, file), lock, ...moved }
    } catch (err) {
      lock?.close()
      // A new file that is damaged at once: another one would be too.
      if (!isDamage(err) || moved.kept !== undefined) throw err
      try {
        moved = { kept: moveDamaged(sqlite, file), reason: reasonOf(err) }
      } catch (e) {
        if (codeOf(e) !== SQLITE_BUSY) throw e
        if (Date.now() > end) throw new Error('it is damaged, and another server has it open')
      }
    }
  }
}

export async function openSqliteRunStore(o: RunStoreOptions): Promise<RunStore> {
  const file = join(o.configDir, FILE)
  let sqlite: Sqlite | undefined
  let writer: DatabaseSync | undefined
  /** Held as long as `writer` is open. */
  let lock: DatabaseSync | undefined
  let replaced: Extract<RunStoreStatus, { state: 'replaced' }> | undefined
  let failed = false
  let closed = false
  /** The file may hold a dropped name that `VACUUM` has not cleaned up yet. True at the start: the last server may have crashed before it did. */
  let untidy = true

  const fail = (err: unknown) => {
    // Once, not at each Board.
    if (!failed) o.log(`openaflow: can't use ${FILE} (${reasonOf(err)}); runs aren't saved now`)
    failed = true
  }

  /** Runs one read or write, and keeps the status. A caller's mistake is no failure of the store. */
  const use = <T>(work: () => T): T => {
    if (closed) throw new Error('the run store is closed')
    try {
      const result = work()
      failed = false
      return result
    } catch (err) {
      if (err instanceof RefusedChange) throw err
      if (codeOf(err) !== SQLITE_CONSTRAINT) fail(err)
      throw new Error(`run store: ${reasonOf(err)}`)
    }
  }

  const theWriter = (): DatabaseSync => {
    if (!writer) throw new Error('it could not be opened')
    return writer
  }

  /** A read. `none`: the answer when no server made the file yet. */
  const read = <T>(work: (db: DatabaseSync) => T, none: T): T =>
    use(() => {
      if (o.writable) return transaction(theWriter(), 'DEFERRED', () => work(theWriter()))
      if (!sqlite) throw new Error('this Node has no SQLite')
      if (!existsSync(file)) return none
      const db = new sqlite.DatabaseSync(file, { readOnly: true })
      try {
        db.exec(`PRAGMA busy_timeout = ${BUSY_MS}`)
        return transaction(db, 'DEFERRED', () => {
          const version = knownVersion(db)
          // 0: another server is making it right now.
          if (version === 0) return none
          if (version < MIGRATIONS.length) throw new Error('an older version of the app made it')
          return work(db)
        })
      } finally {
        db.close()
      }
    })

  /**
   * `secure_delete` zeroes a freed row, but not the copy that a row leaves behind when SQLite moves it to another page.
   * `VACUUM` writes the file anew. It can fail while another server reads: the next change, or the close, tries again.
   */
  const tidy = () => {
    if (!untidy || !writer) return
    try {
      writer.exec('VACUUM')
      untidy = false
    } catch {
      // The change itself is saved.
    }
  }

  try {
    // Loaded here, not at the top: a Node with no `node:sqlite` still starts the server.
    sqlite = await import('node:sqlite')
    if (o.writable) {
      const opened = openLocked(sqlite, file)
      writer = opened.db
      lock = opened.lock
      if (opened.kept !== undefined) {
        replaced = { state: 'replaced', file: opened.kept }
        o.log(`openaflow: ${FILE} is damaged (${opened.reason}); it is kept as ${opened.kept}, and a new one was started`)
      }
    } else read(readRuns, [])
  } catch (err) {
    fail(err)
  }

  return {
    async list() {
      return read(readRuns, [])
    },
    async flow(id) {
      return read((db) => readFlow(db, id), undefined)
    },
    async imported() {
      return read(readImported, false)
    },
    async apply(changes, seen) {
      if (!o.writable) throw new Error('this run store is read-only')
      const isApplied = use(() => {
        const db = theWriter()
        // `IMMEDIATE` has the lock from its start, so no other server writes between this read and the changes.
        return transaction(db, 'IMMEDIATE', () => {
          if (seen && !isDeepStrictEqual(readRuns(db), seen)) return false
          for (const c of changes) applyChange(db, c)
          return true
        })
      })
      if (!isApplied) return false
      if (changes.some(dropsName)) untidy = true
      tidy()
      return true
    },
    status: () => (failed ? { state: 'unavailable' } : (replaced ?? { state: 'ok' })),
    async close() {
      if (closed) return
      closed = true
      tidy()
      writer?.close()
      lock?.close()
    },
  }
}
