import { execFile } from 'node:child_process'
import { chmodSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { afterEach, beforeEach, describe, expect, test } from 'vitest'
import { openRunStore, type RunChange, type RunStore, type StoredRun } from './run-store.ts'
import { runStoreSuite } from './run-store-suite.ts'

let dir: string
let logs: string[]
const opened: RunStore[] = []

const open = async ({ writable }: { writable: boolean }) => {
  const store = await openRunStore({ configDir: dir, writable, log: (line) => void logs.push(line) })
  opened.push(store)
  return store
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'openaflow-runs-'))
  logs = []
})

// An open file can't be removed on Windows.
afterEach(async () => {
  for (const store of opened.splice(0)) await store.close()
  rmSync(dir, { recursive: true, force: true })
})

runStoreSuite(async () => open)

const file = () => join(dir, 'runs.db')
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const run = (n: number, more: Partial<StoredRun> = {}): StoredRun => ({ id: id(n), repoPath: '/repos/one', kind: 'work', startedAt: n, sessions: [], ...more })
/** The names of `gone` that some file of the config folder still holds. */
const left = (gone: string[]) => {
  const bytes = readdirSync(dir).map((f) => readFileSync(join(dir, f), 'latin1')).join('\n')
  return gone.filter((name) => bytes.includes(name))
}

describe('a replaced name is gone', () => {
  test('from every file of the folder, also after SQLite moved its rows about', async () => {
    const store = await open({ writable: true })
    if (process.platform !== 'win32') expect(statSync(file()).mode & 0o777).toBe(0o600)
    await store.apply([{ do: 'add', run: run(0, { name: 'secret text' }) }, { do: 'add', run: run(1, { name: 'secret start' }) }])
    expect(left(['secret text', 'secret start'])).toHaveLength(2)
    await store.apply([{ do: 'set', id: id(0), fields: { name: 'a title' } }])
    await store.apply([{ do: 'remove', id: id(1) }])
    expect(left(['secret text', 'secret start'])).toEqual([])

    // Many names of many lengths: SQLite splits pages and moves rows, and a moved row can leave a copy behind. The numbers
    // are always the same ones. With this seed, one round leaves a name in the file when nothing cleans up.
    let seed = 35
    const pick = (n: number) => (seed = (seed * 48_271) % 2_147_483_647) % n
    const now = new Map<number, string>()
    const gone: string[] = []
    for (let round = 0; round < 30; round++) {
      const changes: RunChange[] = []
      for (let i = 0; i < 20; i++) {
        const name = `name-${round}-${i}-${'x'.repeat(pick(100))}.`
        const n = 10 + pick(200)
        const old = now.get(n)
        if (old) gone.push(old)
        changes.push(old ? { do: 'set', id: id(n), fields: { name } } : { do: 'add', run: run(n, { name }) })
        now.set(n, name)
      }
      await store.apply(changes)
      expect(left(gone), `round ${round}`).toEqual([])
    }
    expect(gone.length).toBeGreaterThan(300)
    expect((await store.list()).filter((r) => r.startedAt >= 10).map((r) => r.name).sort()).toEqual([...now.values()].sort())

    // A server that crashed right after a change left a name in the unused part of a page. The next one cleans it up.
    await store.close()
    const bytes = readFileSync(file())
    bytes.write('left by a crash', bytes.indexOf(Buffer.alloc(64)) + 32)
    writeFileSync(file(), bytes)
    const next = await open({ writable: true })
    expect(next.status()).toEqual({ state: 'ok' })
    expect(left(['left by a crash'])).toHaveLength(1)
    await next.close()
    expect(left(['left by a crash'])).toEqual([])
  })
})

/**
 * Another server, as a process of its own: in each folder in turn, at the same moment as every other one, it opens the
 * store and saves `added`. Answers, for each folder, whether the save worked.
 */
async function startInRounds(folders: string[], added: StoredRun): Promise<boolean[]> {
  const code = `
    import { readdirSync, writeFileSync } from 'node:fs'
    import { join } from 'node:path'
    const { store, folders, added } = JSON.parse(process.argv[1])
    const { openRunStore } = await import(store)
    const saved = []
    for (const configDir of folders) {
      writeFileSync(join(configDir, 'here-' + added.id), '')
      while (readdirSync(configDir).filter((f) => f.startsWith('here-')).length < 2);
      const s = await openRunStore({ configDir, writable: true, log() {} })
      saved.push(await s.apply([{ do: 'add', run: added }]).then(() => true, () => false))
      await s.close()
    }
    console.log(JSON.stringify(saved))`
  const arg = JSON.stringify({ store: new URL('./run-store.ts', import.meta.url).href, folders, added })
  const { stdout } = await promisify(execFile)(process.execPath, ['--experimental-strip-types', '--input-type=module', '-e', code, arg], { windowsHide: true, timeout: 60_000 })
  return JSON.parse(stdout) as boolean[]
}

describe("a file it can't use", () => {
  /** A good store file with one run, closed. */
  const made = async () => {
    const store = await open({ writable: true })
    await store.apply([{ do: 'add', run: run(1, { name: 'kept name', sessions: ['s1'] }) }])
    await store.close()
    return readFileSync(file())
  }

  // The limits are high because each round writes to the disk many times: on a slow Windows CI machine the whole test
  // took over 25 s, where 9 s is usual. They only catch a hang.
  test('a damaged file is kept aside, and a new store works', async () => {
    const good = await made()
    const noise = Buffer.from(good)
    noise.fill(0x5a, 4096)
    // One digit of one of the two places that hold the run's id: every read still works, and only SQLite's check sees it.
    const digit = Buffer.from(good)
    digit[digit.indexOf(id(1))] = 0x39
    for (const bytes of [Buffer.from('not a database\n'), noise, digit]) {
      writeFileSync(file(), bytes)
      const store = await open({ writable: true })
      const status = store.status() as { state: 'replaced'; file: string }
      expect(status).toEqual({ state: 'replaced', file: expect.stringContaining(join(dir, 'runs.db.damaged-')) })
      expect(readFileSync(status.file).equals(bytes)).toBe(true)
      expect(await store.list()).toEqual([])
      await store.apply([{ do: 'add', run: run(2) }])
      expect(await store.list()).toEqual([run(2)])
      expect(store.status()).toEqual(status)
      await store.close()
      // The next start finds the new file well.
      const next = await open({ writable: true })
      expect(next.status()).toEqual({ state: 'ok' })
      expect(await next.list()).toEqual([run(2)])
      await next.close()
    }
    expect(logs).toHaveLength(3)
    expect(logs.join('\n')).not.toContain('kept name')

    // Two servers start at the same moment, many times over. Only one moves the file: the other finds it replaced. A second
    // kept file would be the first server's new one, with its runs.
    const rounds = Array.from({ length: 40 }, (_, i) => join(dir, `round-${i}`))
    for (const round of rounds) {
      mkdirSync(round)
      writeFileSync(join(round, 'runs.db'), noise)
    }
    const saved = await Promise.all([2, 3].map((n) => startInRounds(rounds, run(n))))
    for (const [i, round] of rounds.entries()) {
      const kept = readdirSync(round).filter((f) => f.startsWith('runs.db.damaged-'))
      expect(kept, round).toHaveLength(1)
      expect(readFileSync(join(round, kept[0]!)).equals(noise), round).toBe(true)
      if (process.platform !== 'win32') expect(statSync(join(round, 'runs.db')).mode & 0o777, round).toBe(0o600)
      const after = await openRunStore({ configDir: round, writable: true, log: () => {} })
      const ids = (await after.list()).map((r) => r.id)
      await after.close()
      expect(ids, round).toEqual([2, 3].filter((_, server) => saved[server]![i]).map(id))
    }
    if (process.platform !== 'win32') {
      // Rarely, a server finds the old file, the other one moves it, and SQLite itself makes the new one, with this mode.
      writeFileSync(file(), '')
      chmodSync(file(), 0o644)
      await open({ writable: true })
      expect(statSync(file()).mode & 0o777).toBe(0o600)
    }
    // Not hollow: the servers did save.
    expect(saved.flat().filter(Boolean).length).toBeGreaterThan(rounds.length)
  }, 90_000)

  test('a file of a newer version is not touched, and the store says unavailable', async () => {
    const newer = await made()
    // The schema version, `user_version`: bytes 60 to 63 of the file.
    newer.writeUInt32BE(9_999, 60)
    writeFileSync(file(), newer)
    for (const writable of [true, false]) {
      const store = await open({ writable })
      expect(store.status()).toEqual({ state: 'unavailable' })
      await expect(store.list()).rejects.toThrow()
      await expect(store.imported()).rejects.toThrow()
      await expect(store.apply([{ do: 'add', run: run(2) }])).rejects.toThrow()
      await store.close()
    }
    expect(readdirSync(dir).sort()).toEqual(['runs.db', 'runs.db.lock'])
    expect(readFileSync(file()).equals(newer)).toBe(true)
    expect(logs).toHaveLength(2)
  })
})

describe('read-only', () => {
  test('a read-only store makes no file, and leaves a damaged one where it is', async () => {
    const store = await open({ writable: false })
    expect(await store.list()).toEqual([])
    expect(readdirSync(dir)).toEqual([])
    writeFileSync(file(), 'not a database\n')
    await expect(store.list()).rejects.toThrow()
    expect(store.status()).toEqual({ state: 'unavailable' })
    expect(readdirSync(dir)).toEqual(['runs.db'])
    expect(readFileSync(file(), 'utf8')).toBe('not a database\n')
  })
})
