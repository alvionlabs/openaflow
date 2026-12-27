import { existsSync, mkdtempSync, realpathSync } from 'node:fs'
import { copyFile, mkdir, readdir, readFile, rm, stat, unlink, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { folderUser } from '../auto-continue/folder-mark.ts'
import { moveOldConfig } from './config-move.ts'

/** A pid no process can have: the largest one `process.kill` takes. The pid of an ended child can be reused while the suite runs. */
const DEAD_PID = 2147483647

// Temp folders only: `from` and `to` are always under a fresh mkdtemp root.
let root: string
let from: string
let to: string
let logs: string[]
let errors: string[]
/** Only this test's own process runs, so `DEAD_PID` reads as gone. It started at 10,000. */
const inUseBy = (dir: string) => folderUser(dir, { alive: (pid) => pid === process.pid, startTime: () => 10_000 })
const io = () => ({ log: (l: string) => void logs.push(l), error: (l: string) => void errors.push(l), inUseBy })

/** Every file under `dir`, as forward-slash paths relative to it, sorted. */
const filesIn = async (dir: string): Promise<string[]> =>
  (await readdir(dir, { recursive: true, withFileTypes: true }))
    .filter((e) => e.isFile())
    .map((e) => join(e.parentPath, e.name).slice(dir.length + 1).replaceAll('\\', '/'))
    .sort()

const OLD_FILES: Record<string, string> = {
  'config.json': '{"version":1,"repos":[{"path":"C:\\r"}]}\n',
  'session-token': 'tok\n',
  'auto-continue.json': '{"on":[]}\n',
  'actions.jsonl': '{"a":1}\n',
  'tool-paths.json': '{"gh":"C:\\gh.exe"}\n',
  'resume-logs/one.log': 'stderr one\n',
  'resume-logs/deep/two.log': 'stderr two\n',
  'auto-continue-owner.json': `{"pid":${DEAD_PID}}\n`,
  // A server that crashed there left its mark.
  [`servers/${DEAD_PID}-1-a`]: '',
}
const COPIED = Object.keys(OLD_FILES).filter((n) => n !== 'auto-continue-owner.json' && !n.startsWith('servers/')).sort()

const writeOld = async () => {
  for (const [name, text] of Object.entries(OLD_FILES)) {
    await mkdir(join(from, name, '..'), { recursive: true })
    await writeFile(join(from, name), text)
  }
}

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'openaflow-move-')))
  from = join(root, 'pod-board')
  to = join(root, 'openaflow-server')
  logs = []
  errors = []
})

afterEach(async () => {
  // Here, not in a test: a test that times out never reaches its own `finally`.
  vi.useRealTimers()
  await rm(root, { recursive: true, force: true, maxRetries: 5 })
})

describe('moveOldConfig', () => {
  test('copies every file but the owner file and the marks, and leaves the old folder as it was', async () => {
    await writeOld()
    expect(await moveOldConfig({ from, to, ...io() })).toBe('copied')
    expect(await filesIn(to)).toEqual(COPIED)
    for (const name of COPIED) expect(await readFile(join(to, name), 'utf8')).toBe(OLD_FILES[name])
    expect(await filesIn(from)).toEqual(Object.keys(OLD_FILES).sort())
  })

  test('logs one line that names both folders', async () => {
    await writeOld()
    await moveOldConfig({ from, to, ...io() })
    expect(logs).toHaveLength(1)
    expect(logs[0]).toMatch(/^openaflow: /)
    expect(logs[0]).toContain(from)
    expect(logs[0]).toContain(to)
    expect(errors).toEqual([])
  })

  test('never touches a new folder that exists, even an empty one', async () => {
    await writeOld()
    await mkdir(to)
    expect(await moveOldConfig({ from, to, ...io() })).toBe('kept')
    expect(await readdir(to)).toEqual([])
    expect(logs).toEqual([])
  })

  test('copies only once: a later change in the old folder stays there', async () => {
    await writeOld()
    await moveOldConfig({ from, to, ...io() })
    await writeFile(join(from, 'config.json'), '{"version":1,"repos":[]}\n')
    await writeFile(join(to, 'actions.jsonl'), '{"new":1}\n')
    expect(await moveOldConfig({ from, to, ...io() })).toBe('kept')
    expect(await readFile(join(to, 'config.json'), 'utf8')).toBe(OLD_FILES['config.json'])
    expect(await readFile(join(to, 'actions.jsonl'), 'utf8')).toBe('{"new":1}\n')
    expect(logs).toHaveLength(1)
  })

  test('does nothing with no old folder, or with none to copy from', async () => {
    expect(await moveOldConfig({ from, to, ...io() })).toBe('none')
    expect(await moveOldConfig({ from: undefined, to, ...io() })).toBe('none')
    expect(existsSync(to)).toBe(false)
    expect(logs).toEqual([])
    expect(errors).toEqual([])
  })

  test('an old folder a live server holds is not copied: the start runs there, and one line says so', async () => {
    // An owner file is all that an older version leaves; one from before `startedAt` can't be told from a reused ID.
    const uses: [string, string][] = [
      ['auto-continue-owner.json', JSON.stringify({ pid: process.pid, startedAt: 10_001 })],
      ['auto-continue-owner.json', JSON.stringify({ pid: process.pid })],
      [`servers/${process.pid}-10001-b`, ''],
    ]
    for (const [name, text] of uses) {
      logs = []
      await rm(from, { recursive: true, force: true })
      await writeOld()
      await writeFile(join(from, name), text)
      expect(await moveOldConfig({ from, to, ...io() }), name).toBe('in-use')
      expect(existsSync(to)).toBe(false)
      expect(await readdir(root)).toEqual(['pod-board'])
      expect(logs).toHaveLength(1)
      expect(logs[0]).toContain(from)
      expect(logs[0]).toContain(String(process.pid))
    }
    // On a system that can't say when a process started, a live ID holds the folder.
    expect(folderUser(from, { alive: () => true, startTime: () => undefined })).toBeDefined()
  })

  test('a file with no usable pid, or with a reused one, does not hold the old folder', async () => {
    await writeOld()
    await writeFile(join(from, 'auto-continue-owner.json'), 'not json')
    await writeFile(join(from, 'servers', 'notes.txt'), '')
    // The process started long after this mark: its ID was another server's.
    await writeFile(join(from, 'servers', `${process.pid}-1000-c`), '')
    expect(await moveOldConfig({ from, to, ...io() })).toBe('copied')
  })

  test('an old path that is a file, not a folder, copies nothing', async () => {
    await writeFile(from, 'not a folder')
    expect(await moveOldConfig({ from, to, ...io() })).toBe('none')
    expect(existsSync(to)).toBe(false)
  })

  /** A copyFile that throws `code` for each source `failFor` names, `times` times (default always). */
  const failing = (failFor: (src: string) => boolean, code: string, times = Infinity) => {
    const calls = new Map<string, number>()
    const fn = async (src: string, dest: string) => {
      const n = (calls.get(src) ?? 0) + 1
      calls.set(src, n)
      if (failFor(src) && n <= times) throw Object.assign(new Error(`${code}: no`), { code })
      await copyFile(src, dest)
    }
    return { fn, calls }
  }
  const fast = { tries: 5, waitMs: 1 }

  test('a needed file that stays unreadable fails the copy: no new folder, no part copy, and one line naming the file', async () => {
    await writeOld()
    const { fn, calls } = failing((s) => s === join(from, 'config.json'), 'EPERM')
    expect(await moveOldConfig({ from, to, copyFile: fn, retry: fast, ...io() })).toBe('failed')
    expect(calls.get(join(from, 'config.json'))).toBe(5)
    expect(existsSync(to)).toBe(false)
    expect(await readdir(root)).toEqual(['pod-board'])
    expect(errors).toHaveLength(1)
    expect(errors[0]).toMatch(/^openaflow: /)
    for (const part of [from, to, 'config.json', 'EPERM']) expect(errors[0]).toContain(part)
    expect(logs).toEqual([])
    // The next start tries again, because nothing was kept.
    expect(await moveOldConfig({ from, to, ...io() })).toBe('copied')
  })

  test('a busy file that clears within the retries is copied', async () => {
    await writeOld()
    const { fn, calls } = failing((s) => s === join(from, 'actions.jsonl'), 'EBUSY', 2)
    expect(await moveOldConfig({ from, to, copyFile: fn, retry: fast, ...io() })).toBe('copied')
    expect(calls.get(join(from, 'actions.jsonl'))).toBe(3)
    expect(await readFile(join(to, 'actions.jsonl'), 'utf8')).toBe(OLD_FILES['actions.jsonl'])
    expect(errors).toEqual([])
  })

  test('the default retries wait about 2 s in all before a busy needed file fails', async () => {
    await writeOld()
    const { fn } = failing((s) => s === join(from, 'auto-continue.json'), 'EBUSY')
    vi.useFakeTimers({ toFake: ['setTimeout', 'Date'] })
    const at = Date.now()
    let done = false
    const moved = moveOldConfig({ from, to, copyFile: fn, ...io() }).finally(() => (done = true))
    // The fake clock moves only here, so retries that never end stop at 10 s of it.
    while (!done && Date.now() - at < 10_000) {
      await new Promise((r) => setImmediate(r))
      if (vi.getTimerCount() > 0) await vi.advanceTimersToNextTimerAsync()
    }
    expect(Date.now() - at).toBe(2000)
    expect(await moved).toBe('failed')
  })

  test('an unreadable resume log is skipped and logged, and the copy still succeeds', async () => {
    await writeOld()
    const bad = join(from, 'resume-logs', 'one.log')
    const { fn, calls } = failing((s) => s === bad, 'EPERM')
    expect(await moveOldConfig({ from, to, copyFile: fn, retry: fast, ...io() })).toBe('copied')
    expect(calls.get(bad)).toBe(1)
    const want = COPIED.filter((n) => n !== 'resume-logs/one.log')
    expect(await filesIn(to)).toEqual(want)
    expect(errors).toHaveLength(1)
    expect(errors[0]).toContain(bad)
    expect(errors[0]).toContain('EPERM')
    expect(logs).toHaveLength(1)
  })

  // Whole seconds, long ago, so every file system keeps them exactly.
  const OLD_TIMES: Record<string, number> = {
    'config.json': Date.parse('2026-01-02T03:04:05Z') / 1000,
    'resume-logs/one.log': Date.parse('2026-02-03T04:05:06Z') / 1000,
    'resume-logs/deep/two.log': Date.parse('2026-03-04T05:06:07Z') / 1000,
  }
  const setOldTimes = async () => {
    for (const [name, at] of Object.entries(OLD_TIMES)) await utimes(join(from, name), at, at)
  }
  const mtimeOf = async (path: string) => (await stat(path)).mtimeMs

  test("a copy keeps each file's modified time", async () => {
    await writeOld()
    await setOldTimes()
    expect(await moveOldConfig({ from, to, ...io() })).toBe('copied')
    for (const [name, at] of Object.entries(OLD_TIMES)) expect(await mtimeOf(join(to, name)), name).toBe(at * 1000)
    expect(errors).toEqual([])
  })

  /** A utimes that throws `code` for each copied file `failFor` names, and records every call. */
  const failingUtimes = (failFor: (dest: string) => boolean, code: string) => {
    const calls: string[] = []
    const fn = async (path: string, atime: Date, mtime: Date) => {
      calls.push(path)
      if (failFor(path)) throw Object.assign(new Error(`${code}: no`), { code })
      await utimes(path, atime, mtime)
    }
    return { fn, calls }
  }
  const partFile = (path: string, name: string) => path.endsWith(join('', name)) && path.includes('.moving-')

  test('a failed utimes keeps the copy', async () => {
    await writeOld()
    await setOldTimes()
    // EPERM is the busy code a copy tries again: a failed time must not count as a failed copy.
    const { fn } = failingUtimes((p) => partFile(p, 'config.json'), 'EPERM')
    expect(await moveOldConfig({ from, to, utimes: fn, platform: 'linux', retry: fast, ...io() })).toBe('copied')
    expect(await readFile(join(to, 'config.json'), 'utf8')).toBe(OLD_FILES['config.json'])
    expect(await mtimeOf(join(to, 'resume-logs/one.log'))).toBe(OLD_TIMES['resume-logs/one.log']! * 1000)
    expect(errors).toHaveLength(1)
    expect(errors[0]).toMatch(/^openaflow: /)
    for (const part of [join(from, 'config.json'), 'EPERM']) expect(errors[0]).toContain(part)
    expect(logs).toHaveLength(1)
  })

  test('each file whose time fails gets its own line, and the copy goes on', async () => {
    await writeOld()
    const { fn } = failingUtimes((p) => partFile(p, 'config.json') || partFile(p, 'two.log'), 'ENOTSUP')
    expect(await moveOldConfig({ from, to, utimes: fn, platform: 'darwin', ...io() })).toBe('copied')
    expect(await filesIn(to)).toEqual(COPIED)
    expect(errors).toHaveLength(2)
    expect(errors.some((e) => e.includes(join(from, 'config.json')))).toBe(true)
    expect(errors.some((e) => e.includes(join(from, 'resume-logs', 'deep', 'two.log')))).toBe(true)
  })

  test('a source that is gone after its copy logs one line, and the copy goes on', async () => {
    await writeOld()
    const gone = join(from, 'resume-logs', 'one.log')
    const copyThenRemove = async (src: string, dest: string) => {
      await copyFile(src, dest)
      if (src === gone) await unlink(src)
    }
    expect(await moveOldConfig({ from, to, copyFile: copyThenRemove, platform: 'linux', ...io() })).toBe('copied')
    expect(await readFile(join(to, 'resume-logs', 'one.log'), 'utf8')).toBe(OLD_FILES['resume-logs/one.log'])
    expect(errors).toHaveLength(1)
    expect(errors[0]).toContain(gone)
    expect(errors[0]).toContain('ENOENT')
  })

  test('Windows sets no times: its copy keeps them already', async () => {
    await writeOld()
    const { fn, calls } = failingUtimes(() => true, 'EPERM')
    expect(await moveOldConfig({ from, to, utimes: fn, platform: 'win32', ...io() })).toBe('copied')
    expect(calls).toEqual([])
    expect(errors).toEqual([])
  })

  const hoursAgo = (h: number) => (Date.now() - h * 3600_000) / 1000

  test("part copies older than an hour are removed; a newer one may be another start's and stays", async () => {
    await writeOld()
    const stale = `${to}.moving-stale`
    const fresh = `${to}.moving-fresh`
    for (const dir of [stale, fresh]) {
      await mkdir(dir)
      await writeFile(join(dir, 'x.txt'), 'part')
    }
    await utimes(stale, hoursAgo(2), hoursAgo(2))
    expect(await moveOldConfig({ from, to, ...io() })).toBe('copied')
    expect(existsSync(stale)).toBe(false)
    expect(existsSync(join(fresh, 'x.txt'))).toBe(true)
    expect(await filesIn(to)).not.toContain('x.txt')
  })

  test('the clean-up of old part copies also runs when the new folder exists', async () => {
    await mkdir(to)
    const stale = `${to}.moving-stale`
    await mkdir(stale)
    await utimes(stale, hoursAgo(2), hoursAgo(2))
    expect(await moveOldConfig({ from, to, ...io() })).toBe('kept')
    expect(existsSync(stale)).toBe(false)
  })

  // 40 files x 3 rounds: each guard removed (own part folder, kept-on-lost-rename, part clean-up) failed 10 of 10 runs
  // down to 5 files x 1 round, so the old 400 x 5 only made the test slow under disk load.
  test('two copies at once: one copies every file, the other keeps it, and no part copy is left', async () => {
    const names = Array.from({ length: 40 }, (_, i) => `resume-logs/r${i}.log`)
    for (let round = 0; round < 3; round++) {
      from = join(root, `old-${round}`)
      to = join(root, `new-${round}`)
      await mkdir(join(from, 'resume-logs'), { recursive: true })
      await writeFile(join(from, 'config.json'), '{}')
      await Promise.all(names.map((n) => writeFile(join(from, n), n)))
      const both = await Promise.all([moveOldConfig({ from, to, ...io() }), moveOldConfig({ from, to, ...io() })])
      expect(both.sort(), `round ${round}`).toEqual(['copied', 'kept'])
      expect(await filesIn(to), `round ${round}`).toEqual(['config.json', ...names].sort())
      expect((await readdir(root)).filter((n) => n.startsWith(`new-${round}.`)), `round ${round}`).toEqual([])
    }
    expect(errors).toEqual([])
  })
})
