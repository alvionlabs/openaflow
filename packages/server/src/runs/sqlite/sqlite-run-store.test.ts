import { chmodSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { expect, test } from 'vitest'
import { openSqliteRunStore } from './sqlite-run-store.ts'
import { MIGRATIONS } from './sqlite-schema.ts'

const run = { id: '11111111-1111-4111-8111-111111111111', repoPath: '/repos/one', kind: 'work', startedAt: 1, sessions: [] } as const

test('while another program holds the file, the store says unavailable and changes nothing; it works again after', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'openaflow-runs-'))
  const logs: string[] = []
  const open = (writable = true) => openSqliteRunStore({ configDir: dir, writable, log: (line) => void logs.push(line) })
  const store = await open()
  const other = new DatabaseSync(join(dir, 'runs.db'))
  try {
    other.exec('BEGIN EXCLUSIVE')
    await expect(store.apply([{ do: 'add', run: { ...run, sessions: [] } }])).rejects.toThrow()
    expect(store.status()).toEqual({ state: 'unavailable' })
    await expect(store.list()).rejects.toThrow()
    // One line, not one for each Board.
    expect(logs).toHaveLength(1)
    // A server that starts now takes the file for busy, never for damaged.
    const late = await open()
    expect(late.status()).toEqual({ state: 'unavailable' })
    await late.close()

    other.exec('ROLLBACK')
    expect(await store.list()).toEqual([])
    await store.apply([{ do: 'add', run: { ...run, sessions: [] } }])
    expect(store.status()).toEqual({ state: 'ok' })
    expect(await store.list()).toEqual([run])
  } finally {
    other.close()
    await store.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('while another server replaces a damaged file, a start moves nothing and says unavailable; the next one replaces it', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'openaflow-runs-'))
  const file = join(dir, 'runs.db')
  const open = () => openSqliteRunStore({ configDir: dir, writable: true, log: () => {} })
  writeFileSync(file, 'not a database\n')
  chmodSync(file, 0o644)
  const other = new DatabaseSync(`${file}.lock`)
  try {
    other.exec('BEGIN EXCLUSIVE')
    const store = await open()
    expect(store.status()).toEqual({ state: 'unavailable' })
    await store.close()
    expect(readdirSync(dir).filter((f) => f.includes('damaged'))).toEqual([])
    expect(readFileSync(file, 'utf8')).toBe('not a database\n')
    // It didn't even open the file, or it would have set its mode. A file that is open while another server moves it takes
    // the new file's journal for its own: that changes the kept file, and breaks the other server's save.
    if (process.platform !== 'win32') expect(statSync(file).mode & 0o777).toBe(0o644)
    // The other server is gone, and its lock file is still there.
    other.close()
    const next = await open()
    expect(next.status()).toMatchObject({ state: 'replaced' })
    await next.close()
  } finally {
    if (other.isOpen) other.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('a file that a running server has open is never moved, also when it is damaged', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'openaflow-runs-'))
  const file = join(dir, 'runs.db')
  const open = () => openSqliteRunStore({ configDir: dir, writable: true, log: () => {} })
  const running = await open()
  const kept = () => readdirSync(dir).filter((f) => f.includes('damaged'))
  try {
    // Two servers can share a good file.
    const second = await open()
    expect(second.status()).toEqual({ state: 'ok' })
    await second.close()

    const noise = readFileSync(file).fill(0x5a, 4096)
    writeFileSync(file, noise)
    const late = await open()
    expect(late.status()).toEqual({ state: 'unavailable' })
    await late.close()
    expect(kept()).toEqual([])
    await running.close()
    const next = await open()
    expect(next.status()).toMatchObject({ state: 'replaced' })
    await next.close()
    expect(kept()).toHaveLength(1)
  } finally {
    await running.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('a broken lock file stops no good store, and noise in it stops no repair', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'openaflow-runs-'))
  const file = join(dir, 'runs.db')
  const opened = async () => {
    const store = await openSqliteRunStore({ configDir: dir, writable: true, log: () => {} })
    await store.close()
    return store.status().state
  }
  try {
    // No lock can be taken on a folder.
    mkdirSync(`${file}.lock`)
    expect(await opened()).toBe('ok')
    // With no lock, a damaged file stays where it is.
    const good = readFileSync(file)
    writeFileSync(file, 'not a database\n')
    expect(await opened()).toBe('unavailable')
    expect(readFileSync(file, 'utf8')).toBe('not a database\n')

    rmSync(`${file}.lock`, { recursive: true })
    writeFileSync(`${file}.lock`, 'noise '.repeat(1_000))
    expect(await opened()).toBe('replaced')
    writeFileSync(file, good)
    writeFileSync(`${file}.lock`, 'noise '.repeat(1_000))
    expect(await opened()).toBe('ok')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('adds the tables of the Archive and of the names', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'openaflow-runs-'))
  const file = join(dir, 'runs.db')
  const open = (writable: boolean) => openSqliteRunStore({ configDir: dir, writable, log: () => {} })
  /** What the version before does with the file: it checks these. */
  const old = (sql: string) => {
    const db = new DatabaseSync(file)
    try {
      db.exec('PRAGMA foreign_keys = ON')
      db.exec(sql)
      return [db.prepare('PRAGMA user_version').get(), db.prepare('SELECT id FROM runs ORDER BY seq').all().map((r) => r.id), db.prepare('SELECT done FROM imported').get()]
    } finally {
      db.close()
    }
  }
  const add = (id: string) => `INSERT INTO runs (id, repo_path, kind, name, started_at) VALUES ('${id}', '/repos/one', 'work', 'a name', 1);`
  const version = { user_version: 1 }
  try {
    old(`${MIGRATIONS[0]} PRAGMA user_version = 1; ${add(run.id)} INSERT INTO imported (done) VALUES (1);`)
    const kept = { ...run, name: 'a name' }
    // A server that only reads finds no ended run, and no damage.
    const reader = await open(false)
    expect([await reader.list(), await reader.imported(), await reader.flow(run.id), reader.status()]).toEqual([[kept], false, undefined, { state: 'ok' }])
    await reader.close()

    const store = await open(true)
    expect([await store.list(), store.status()]).toEqual([[kept], { state: 'ok' }])
    // The first start of this version is still to come, also after that of the version before.
    expect(await store.imported()).toBe(false)
    await store.apply([{ do: 'archive', id: run.id, at: 5, by: 'user', record: { name: 'a name', about: 'Task', left: [] } }, { do: 'attach', id: run.id, name: 'task-b' }, { do: 'mark-imported' }])
    expect([await store.imported(), (await store.list())[0]!.names]).toEqual([true, [{ name: 'task-b' }]])
    await store.close()

    // Back to the version before: it opens the file, and can take the run away.
    expect(old(add('second'))).toEqual([version, [run.id, 'second'], { done: 1 }])
    expect(old(`DELETE FROM runs WHERE id = '${run.id}'`)).toEqual([version, ['second'], { done: 1 }])
    const again = await open(true)
    expect([(await again.list()).map((r) => r.id), await again.imported(), again.status()]).toEqual([['second'], true, { state: 'ok' }])
    await again.close()
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
