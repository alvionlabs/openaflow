import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { expect, test } from 'vitest'
import { openSqliteRunStore } from './sqlite-run-store.ts'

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
  const other = new DatabaseSync(`${file}.lock`)
  try {
    other.exec('BEGIN EXCLUSIVE')
    const store = await open()
    expect(store.status()).toEqual({ state: 'unavailable' })
    await store.close()
    expect(readdirSync(dir).filter((f) => f.includes('damaged'))).toEqual([])
    expect(readFileSync(file, 'utf8')).toBe('not a database\n')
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
