import { spawn, type ChildProcess } from 'node:child_process'
import { once } from 'node:events'
import { appendFileSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { signalOwned, tempToken, type Processes } from '@openaflow/server/testing'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { armKill, endLifeProcesses, HARNESS_FLAG, killOurs, LAUNCH_MS, launchHarness, lifeChildren, lifeStarts, makeLifeWorld } from './electron-harness.ts'
import { stillRuns } from './known-process.ts'

// Each clean-up of the harness goes through the ownership check, so it ends only processes of its own launch. The check
// itself is proved in packages/server/test/owned-pids.test.ts. Here it runs over a made-up list of processes, and
// `process.kill` works on that list too, so a kill that skips the check shows. A "stand-in" plays the program that took
// a recorded ID after the launch's own process ended, such as the user's installed app: its command line lacks the
// harness folder's name. One test of a frozen main, and the one of the fake's lines, use real programs.
// Playwright's launch is faked. `os.tmpdir()` points at a private base, so `harnessDir()` folders land there.

type FakeList = Processes & { startTime: (pid: number) => number | undefined }
const { launch, list } = vi.hoisted(() => ({ launch: vi.fn(), list: { fake: undefined as FakeList | undefined } }))
vi.mock('playwright-core', async (original) => ({ ...(await original<typeof import('playwright-core')>()), _electron: { launch } }))
// The real functions, over the made-up list when a test has one.
vi.mock('@openaflow/server/testing', async (original) => {
  const real = await original<typeof import('@openaflow/server/testing')>()
  return {
    ...real,
    runningWith: (tokens: string[]) => real.runningWith(tokens, list.fake),
    signalOwned: (pids: number[], token: string, kill?: (pid: number) => void) => real.signalOwned(pids, token, kill, list.fake),
    killOwned: (pid: number, token: string, kill?: (pid: number) => void) => real.killOwned(pid, token, kill, list.fake),
    processStartTime: (pid: number) => (list.fake ? list.fake.startTime(pid) : real.processStartTime(pid)),
  }
})

let base: string
let held: ChildProcess[]

/** Uses a made-up list of processes. Its IDs are far above any real one. */
const fakeProcesses = () => {
  const rows = new Map<number, { line: string; startedAt: number }>()
  const signals: [pid: number, signal: string | number][] = []
  let next = 2 ** 30
  const add = (line: string) => {
    rows.set(++next, { line, startedAt: Date.now() })
    return next
  }
  list.fake = {
    alive: (pid) => rows.has(pid),
    commandLines: (pids) => new Map([...rows].filter(([pid]) => pids?.includes(pid) ?? true).map(([pid, r]) => [pid, r.line])),
    startTime: (pid) => rows.get(pid)?.startedAt,
  }
  vi.spyOn(process, 'kill').mockImplementation((pid, signal = 'SIGTERM') => {
    if (!rows.has(pid)) throw Object.assign(new Error('kill ESRCH'), { code: 'ESRCH' })
    if (signal !== 0) {
      signals.push([pid, signal])
      rows.delete(pid)
    }
    return true
  })
  return {
    /** Each signal sent, in order. */
    signals,
    /** A process whose command line holds `folder`'s name. */
    ours: (folder: string) => add(`electron ${HARNESS_FLAG}=${basename(folder)}`),
    standIn: () => add('/opt/OpenAFlow/openaflow'),
    /** The process ends on its own. */
    end: (pid: number) => void rows.delete(pid),
  }
}

const noWindow = () => Promise.reject(new Error('no window'))
const shownWindow = () => Promise.resolve({ waitForURL: () => Promise.resolve() })

/** An app whose main is `main`. By default its window never comes, so the launch fails and runs its clean-up. */
const fakeApp = (main: number, firstWindow: () => Promise<unknown> = noWindow) => ({
  // Playwright's wrapper, already ended: only main is left to end.
  process: () => ({ exitCode: 0, signalCode: null, kill: vi.fn() }),
  close: () => Promise.resolve(),
  // The pid read takes no argument. The window read gets Electron, and finds the window on the screen.
  evaluate: (read: (electron?: unknown) => unknown) => Promise.resolve(read.length === 0 ? main : read({ BrowserWindow: { getAllWindows: () => [{ isVisible: () => true }] } })),
  firstWindow,
})

beforeEach(() => {
  base = realpathSync.native(mkdtempSync(join(tmpdir(), 'openaflow-harness-test-')))
  for (const key of ['TEMP', 'TMP', 'TMPDIR']) vi.stubEnv(key, base)
  // Packaged: the harness bundles nothing and needs no Electron binary.
  vi.stubEnv('OPENAFLOW_PACKAGED_APP', join(base, 'missing', 'OpenAFlow.exe'))
  launch.mockReset()
  held = []
})

afterEach(async () => {
  list.fake = undefined
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
  // Through the handle only, and only while it runs: the handle keeps the ID ours. The frozen main ignores
  // SIGTERM, so a failed test would leave it running.
  for (const c of held) {
    if (c.exitCode === null && c.signalCode === null) {
      c.kill('SIGKILL')
      await endOf(c, 10_000)
    }
  }
  rmSync(base, { recursive: true, force: true })
})

const harnessFolder = () => realpathSync.native(mkdtempSync(join(base, 'openaflow-harness-')))

/** Resolves with how the real program ended, or with `running` once `ms` pass. */
const endOf = (c: ChildProcess, ms: number): Promise<string> =>
  c.exitCode !== null || c.signalCode !== null
    ? Promise.resolve('ended')
    : Promise.race([new Promise<string>((resolve) => c.once('exit', () => resolve('ended'))), new Promise<string>((resolve) => setTimeout(() => resolve('running'), ms))])

describe("a launch's clean-up", () => {
  test("after a failed launch: ends the launch's own main, and leaves alone a program that took its ID", async () => {
    const { signals, ours, standIn } = fakeProcesses()
    launch.mockResolvedValue(fakeApp(standIn()))
    await expect(launchHarness({ dir: harnessFolder() })).rejects.toThrow('no window')
    expect(signals).toEqual([])

    const dir = harnessFolder()
    const main = ours(dir)
    launch.mockResolvedValue(fakeApp(main))
    await expect(launchHarness({ dir })).rejects.toThrow('no window')
    expect(signals).toEqual([[main, 'SIGKILL']])
  })

  test("close ends the launch's own main, and exited() follows it", async () => {
    const { signals, ours } = fakeProcesses()
    const dir = harnessFolder()
    const main = ours(dir)
    launch.mockResolvedValue(fakeApp(main, shownWindow))
    const h = await launchHarness({ dir })
    expect(h.exited()).toBe(false)
    await h.close()
    expect(signals).toEqual([[main, 'SIGKILL']])
    expect(h.exited()).toBe(true)
  })

  test("a program that took main's ID after main ended: exited() reads true, and close leaves it alone", async () => {
    const { signals, standIn } = fakeProcesses()
    const other = standIn()
    // The launch read main's ID a minute before the program started.
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() - 60_000 })
    try {
      launch.mockResolvedValue(fakeApp(other, shownWindow))
      const h = await launchHarness({ dir: harnessFolder() })
      expect(h.exited()).toBe(true)
      await h.close()
    } finally {
      vi.useRealTimers()
    }
    expect(signals).toEqual([])
  })

  /** Launches an app that answers nothing more from `silentFrom` on, not even a quit, and runs out its limits. */
  const launchSilent = async (dir: string, main: number, silentFrom: 'its process ID' | 'its window', wrapper?: ChildProcess): Promise<string> => {
    const silent = new Promise(() => {})
    const asked = vi.fn()
    launch.mockResolvedValue({
      ...fakeApp(main, shownWindow),
      ...(wrapper && { process: () => wrapper }),
      close: () => silent,
      evaluate: (read: () => unknown) => {
        if (read.length === 0 && silentFrom !== 'its process ID') return Promise.resolve(main)
        asked()
        return silent
      },
    })
    // From before the launch, so the launch's limit and the close's run on this clock.
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'], now: Date.now() })
    try {
      const failed = launchHarness({ dir }).then(() => 'launched', (err: Error) => err.message)
      while (asked.mock.calls.length === 0) await new Promise((r) => setImmediate(r))
      await vi.advanceTimersByTimeAsync(LAUNCH_MS + 60_000)
      vi.useRealTimers()
      return await Promise.race([failed, new Promise<string>((r) => setTimeout(() => r('still pending'), 5_000))])
    } finally {
      vi.useRealTimers()
    }
  }

  // This clean-up looks through every process, so it never runs on the machine's real list.
  test("a main that never gave its process ID is found by the folder's name, its wrapper ended", async () => {
    const { signals, ours, standIn } = fakeProcesses()
    const dir = harnessFolder()
    standIn()
    const main = ours(dir)
    expect(await launchSilent(dir, main, 'its process ID')).toMatch(/^the app's main did not give its process ID within \d+ ms\nmain's windows: Error: main did not answer/)
    expect(signals).toEqual([[main, 'SIGKILL']])
  })

  test('real programs: ends a frozen main and its wrapper, and no other program', async () => {
    const loop = "console.log('up'); setInterval(() => {}, 1000)"
    /** Resolves once the program's own code runs. */
    const start = async (args: string[]) => {
      const c = spawn(process.execPath, args, { stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true })
      held.push(c)
      await once(c.stdout!, 'data')
      return c
    }
    const dir = harnessFolder()
    const script = join(dir, 'main.mjs')
    // It ignores SIGTERM, as a frozen main does.
    writeFileSync(script, `process.on('SIGTERM', () => {}); ${loop}`)
    const [main, wrapper, other] = await Promise.all([start([script]), start(['-e', loop]), start(['-e', loop])])
    expect(await launchSilent(dir, main.pid!, 'its window', wrapper)).toMatch(/^the app's window did not show within \d+ ms$/m)
    expect(await endOf(main, 10_000)).toBe('ended')
    expect(await endOf(wrapper, 10_000)).toBe('ended')
    expect(await endOf(other, 250)).toBe('running')
  })

  test("a packaged main gets the folder's name in its command line", async () => {
    const dir = harnessFolder()
    launch.mockRejectedValue(new Error('no app'))
    await expect(launchHarness({ dir })).rejects.toThrow('no app')
    expect((launch.mock.calls[0]![0] as { args: string[] }).args).toEqual([`${HARNESS_FLAG}=${basename(dir)}`])
  })
})

describe('endLifeProcesses', () => {
  test("ends the world's recorded processes and leaves alone a program that took a recorded ID", () => {
    const { signals, ours, standIn } = fakeProcesses()
    const w = makeLifeWorld()
    const [fake, child, taken] = [ours(w.dir), ours(w.dir), standIn()]
    appendFileSync(join(w.bin, 'starts.jsonl'), JSON.stringify({ pid: fake, execPath: process.execPath, args: [] }) + '\n')
    for (const pid of [taken, child]) appendFileSync(join(w.bin, 'children.jsonl'), JSON.stringify({ kind: 'detached', pid, port: 1 }) + '\n')
    endLifeProcesses(w)
    expect(signals).toEqual([
      [fake, 'SIGKILL'],
      [child, 'SIGKILL'],
    ])
  })
})

describe("the fake's own lines", () => {
  test('tell its processes from later ones: each line has a time when its process ran', async () => {
    const w = makeLifeWorld()
    writeFileSync(join(w.bin, 'early-gate'), JSON.stringify(['detached', 'orphan']))
    const fake = spawn(process.execPath, [join(w.bin, process.platform === 'win32' ? 'life-claude.mjs' : 'claude')], { stdio: ['pipe', 'ignore', 'ignore'], windowsHide: true })
    held.push(fake)
    try {
      for (let i = 0; i < 200 && lifeChildren(w).length < 2; i++) await new Promise((r) => setTimeout(r, 50))
      const lines = [...lifeStarts(w), ...lifeChildren(w)]
      expect(lines).toHaveLength(3)
      for (const line of lines) {
        expect(line.ranAt, JSON.stringify(line)).toBeGreaterThan(0)
        expect(stillRuns(line), JSON.stringify(line)).toBe(true)
      }
    } finally {
      signalOwned(lifeChildren(w).map((c) => c.pid), tempToken(w.dir))
    }
  })
})

describe('killOurs', () => {
  test("ends a process of the launch's folder, and throws for a program that took the ID", () => {
    const { signals, ours, standIn } = fakeProcesses()
    const dir = harnessFolder()
    const [mine, other] = [ours(dir), standIn()]
    expect(() => killOurs({ dir }, other)).toThrow(`process ${other} is not this test's`)
    expect(signals).toEqual([])
    killOurs({ dir }, mine)
    expect(signals).toEqual([[mine, 'SIGKILL']])
  })
})

describe('armKill', () => {
  test('checks at once, and only the later kill signals', () => {
    const { signals, ours, standIn } = fakeProcesses()
    const dir = harnessFolder()
    const [mine, other] = [ours(dir), standIn()]
    expect(() => armKill({ dir }, other)).toThrow(`process ${other} is not this test's`)
    const kill = armKill({ dir }, mine)
    expect(signals).toEqual([])
    kill()
    expect(signals).toEqual([[mine, 'SIGKILL']])
  })

  test('the kill throws when the process ended after the check', () => {
    const { signals, ours, end } = fakeProcesses()
    const dir = harnessFolder()
    const mine = ours(dir)
    const kill = armKill({ dir }, mine)
    end(mine)
    expect(kill).toThrow(`process ${mine} ended before the test's kill`)
    expect(signals).toEqual([])
  })
})
