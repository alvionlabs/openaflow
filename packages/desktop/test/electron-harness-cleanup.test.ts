import { spawn, type ChildProcess } from 'node:child_process'
import { appendFileSync, existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { commandLines, signalOwned, tempToken } from '@openaflow/server/testing'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { armKill, endLifeProcesses, HARNESS_FLAG, killOurs, LAUNCH_MS, launchHarness, lifeChildren, lifeStarts, makeLifeWorld } from './electron-harness.ts'
import { knownNow, stillRuns } from './known-process.ts'

// The harness's clean-ups end only processes of their own launch. A "stand-in" is a program this test starts and
// holds the handle of, so its ID can't go to anyone else: it plays the program that took a recorded ID after the
// launch's own process ended, such as the user's installed app. Its command line lacks the harness folder's name.
// Playwright's launch is faked: the app's main is one of this test's programs. `os.tmpdir()` points at a private
// base, so `harnessDir()` folders land there.

const launch = vi.hoisted(() => vi.fn())
vi.mock('playwright-core', async (original) => ({ ...(await original<typeof import('playwright-core')>()), _electron: { launch } }))

const LOOP = 'setInterval(() => {}, 1000)'
let base: string
let held: ChildProcess[]

const start = (args: string[]): ChildProcess => {
  const c = spawn(process.execPath, args, { stdio: 'ignore', windowsHide: true })
  held.push(c)
  return c
}
/** A program whose command line holds `folder`'s name: its script is in it. */
const ours = (folder: string): ChildProcess => {
  const script = join(folder, 'loop.mjs')
  writeFileSync(script, LOOP)
  return start([script])
}
const standIn = (): ChildProcess => start(['-e', LOOP])

/**
 * A main in `folder` as a launch runs it: on Windows under a real `cmd.exe`, as Playwright starts it; elsewhere the
 * program itself. It ignores SIGTERM, as a frozen main does.
 */
const launchedMain = async (folder: string) => {
  const script = join(folder, 'main.mjs')
  const pidFile = join(folder, 'main.pid')
  writeFileSync(script, `import { writeFileSync } from 'node:fs'\nprocess.on('SIGTERM', () => {})\nwriteFileSync(${JSON.stringify(pidFile)}, String(process.pid))\n${LOOP}`)
  const wrapper = process.platform === 'win32' ? spawn(`"${process.execPath}" "${script}"`, { shell: true, stdio: 'ignore', windowsHide: true }) : start([script])
  if (process.platform === 'win32') held.push(wrapper)
  await vi.waitFor(() => expect(existsSync(pidFile) && readFileSync(pidFile, 'utf8')).toBeTruthy(), { timeout: 10_000 })
  return { wrapper, main: knownNow(Number(readFileSync(pidFile, 'utf8'))) }
}

/** Resolves with how the program ended, or with `running` once `ms` pass. */
const endOf = (c: ChildProcess, ms: number): Promise<string> =>
  c.exitCode !== null || c.signalCode !== null
    ? Promise.resolve('ended')
    : Promise.race([new Promise<string>((resolve) => c.once('exit', () => resolve('ended'))), new Promise<string>((resolve) => setTimeout(() => resolve('running'), ms))])

/** Waits until the OS lists the program with its full command line (a new process can show an empty one). */
const listed = async (...cs: ChildProcess[]) => {
  for (let i = 0; i < 100; i++) {
    const lines = commandLines(cs.map((c) => c.pid!))
    if (cs.every((c) => (lines.get(c.pid!) ?? '').includes(process.execPath.slice(-8)))) return
    await new Promise((r) => setTimeout(r, 50))
  }
  throw new Error('a test program was never listed')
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
  vi.unstubAllEnvs()
  // Through the handle only, and only while it runs: the handle keeps the ID ours.
  for (const c of held) {
    if (c.exitCode === null && c.signalCode === null) {
      c.kill()
      await endOf(c, 10_000)
    }
  }
  rmSync(base, { recursive: true, force: true })
})

const harnessFolder = () => realpathSync.native(mkdtempSync(join(base, 'openaflow-harness-')))

describe("a launch's clean-up", () => {
  test("leaves alone a program that took main's ID", async () => {
    const other = standIn()
    await listed(other)
    launch.mockResolvedValue(fakeApp(other.pid!))
    await expect(launchHarness({ dir: harnessFolder() })).rejects.toThrow('no window')
    expect(await endOf(other, 1_000)).toBe('running')
  })

  test("ends a main that is still the launch's", async () => {
    const dir = harnessFolder()
    const main = ours(dir)
    await listed(main)
    launch.mockResolvedValue(fakeApp(main.pid!))
    await expect(launchHarness({ dir })).rejects.toThrow('no window')
    expect(await endOf(main, 10_000)).toBe('ended')
  })

  test.each([
    ['its process ID', /^the app's main did not give its process ID within \d+ ms$/],
    ['its window shows', /^the app's window did not show within \d+ ms$/],
  ])('ends a main that stops answering before %s', async (before, message) => {
    const dir = harnessFolder()
    const { wrapper, main } = await launchedMain(dir)
    try {
      const silent = new Promise(() => {})
      const asked = vi.fn()
      // The page is there, then main answers nothing more: not the read at `before`, and no quit.
      launch.mockResolvedValue({
        ...fakeApp(main.pid, shownWindow),
        process: () => wrapper,
        close: () => silent,
        evaluate: (read: () => unknown) => {
          if (read.length === 0 && before !== 'its process ID') return Promise.resolve(main.pid)
          asked()
          return silent
        },
      })
      // From before the launch, so the launch's limit and the close's run on this clock.
      vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'], now: Date.now() })
      const failed = launchHarness({ dir }).then(() => 'launched', (err: Error) => err.message)
      while (asked.mock.calls.length === 0) await new Promise((r) => setImmediate(r))
      await vi.advanceTimersByTimeAsync(LAUNCH_MS + 60_000)
      vi.useRealTimers()
      expect(await Promise.race([failed, new Promise((r) => setTimeout(() => r('still pending'), 5_000))])).toMatch(message)
      await vi.waitFor(() => expect(stillRuns(main)).toBe(false), { timeout: 10_000, interval: 100 })
      expect(await endOf(wrapper, 10_000)).toBe('ended')
    } finally {
      vi.useRealTimers()
      signalOwned([main.pid], tempToken(dir))
    }
  })

  test("a packaged main gets the folder's name in its command line", async () => {
    const dir = harnessFolder()
    launch.mockRejectedValue(new Error('no app'))
    await expect(launchHarness({ dir })).rejects.toThrow('no app')
    expect((launch.mock.calls[0]![0] as { args: string[] }).args).toEqual([`${HARNESS_FLAG}=${basename(dir)}`])
  })
})

describe("a launch's exited()", () => {
  // Windows only: Linux hands IDs out in order, so an ID doesn't come back within a test, and no start time is read.
  test.runIf(process.platform === 'win32')("reads true for a program that took main's ID after main ended", async () => {
    const other = standIn()
    await listed(other)
    // The launch read main's ID a minute before the program started.
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() - 60_000 })
    try {
      launch.mockResolvedValue(fakeApp(other.pid!, shownWindow))
      const h = await launchHarness({ dir: harnessFolder() })
      expect(h.exited()).toBe(true)
      await h.close()
    } finally {
      vi.useRealTimers()
    }
  })

  test('reads false while main runs, and true once it ended', async () => {
    const dir = harnessFolder()
    const main = ours(dir)
    await listed(main)
    launch.mockResolvedValue(fakeApp(main.pid!, shownWindow))
    const h = await launchHarness({ dir })
    expect(h.exited()).toBe(false)
    await h.close()
    expect(await endOf(main, 10_000)).toBe('ended')
    expect(h.exited()).toBe(true)
  })
})

describe('endLifeProcesses', () => {
  test("ends the world's recorded processes and leaves alone a program that took a recorded ID", async () => {
    const w = makeLifeWorld()
    const mine = ours(w.bin)
    const other = standIn()
    await listed(mine, other)
    appendFileSync(join(w.bin, 'starts.jsonl'), JSON.stringify({ pid: mine.pid, execPath: process.execPath, args: [] }) + '\n')
    appendFileSync(join(w.bin, 'children.jsonl'), JSON.stringify({ kind: 'detached', pid: other.pid, port: 1 }) + '\n')
    endLifeProcesses(w)
    expect(await endOf(mine, 10_000)).toBe('ended')
    expect(await endOf(other, 1_000)).toBe('running')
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
  test("ends a process of the launch's folder", async () => {
    const dir = harnessFolder()
    const mine = ours(dir)
    await listed(mine)
    killOurs({ dir }, mine.pid!)
    expect(await endOf(mine, 10_000)).toBe('ended')
  })

  test('throws for a program that took the ID, and leaves it running', async () => {
    const other = standIn()
    await listed(other)
    expect(() => killOurs({ dir: harnessFolder() }, other.pid!)).toThrow(`process ${other.pid} is not this test's`)
    expect(await endOf(other, 1_000)).toBe('running')
  })
})

describe('armKill', () => {
  test('checks at once, and the later kill ends the process', async () => {
    const dir = harnessFolder()
    const mine = ours(dir)
    await listed(mine)
    const kill = armKill({ dir }, mine.pid!)
    expect(await endOf(mine, 300)).toBe('running')
    kill()
    expect(await endOf(mine, 10_000)).toBe('ended')
  })

  test('refuses to arm for a program that took the ID', async () => {
    const other = standIn()
    await listed(other)
    expect(() => armKill({ dir: harnessFolder() }, other.pid!)).toThrow(`process ${other.pid} is not this test's`)
    expect(await endOf(other, 1_000)).toBe('running')
  })

  test('the kill throws when the process ended after the check', async () => {
    const dir = harnessFolder()
    const mine = ours(dir)
    await listed(mine)
    const kill = armKill({ dir }, mine.pid!)
    mine.kill()
    await endOf(mine, 10_000)
    expect(kill).toThrow(`process ${mine.pid} ended before the test's kill`)
  })
})
