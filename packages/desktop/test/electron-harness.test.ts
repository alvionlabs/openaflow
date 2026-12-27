import { EventEmitter } from 'node:events'
import * as fs from 'node:fs'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import * as testing from '@openaflow/server/testing'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { launchHarness, windowShown } from './electron-harness.ts'

// A launch that fails leaves no temp folder of its own behind, and never removes a caller's `dir`. Playwright's launch
// is faked to fail as a missing executable does: Playwright's real one also leaves rejections of its own unhandled,
// which fail the run. With OPENAFLOW_PACKAGED_APP set, the harness bundles nothing and needs no Electron binary.
// `os.tmpdir()` points at a private base here, so the check sees only this test's folders.

const launch = vi.hoisted(() => vi.fn())
vi.mock('playwright-core', async (original) => ({ ...(await original<typeof import('playwright-core')>()), _electron: { launch } }))
vi.mock('@openaflow/server/testing', async (original) => {
  const real = await original<typeof import('@openaflow/server/testing')>()
  return { ...real, runningWith: vi.fn(real.runningWith) }
})
vi.mock('node:fs', async (original) => {
  const real = await original<typeof import('node:fs')>()
  return { ...real, rmSync: vi.fn(real.rmSync) }
})

const LAUNCH_ERROR = 'Failed to launch: spawn OpenAFlow.exe ENOENT'
let base: string
const harnessFolders = () => readdirSync(base).filter((name) => name.startsWith('openaflow-harness-'))

beforeEach(() => {
  base = realpathSync.native(mkdtempSync(join(tmpdir(), 'openaflow-harness-test-')))
  for (const key of ['TEMP', 'TMP', 'TMPDIR']) vi.stubEnv(key, base)
  vi.stubEnv('OPENAFLOW_PACKAGED_APP', join(base, 'missing', 'OpenAFlow.exe'))
  launch.mockReset().mockRejectedValue(new Error(LAUNCH_ERROR))
})

afterEach(() => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
  vi.mocked(fs.rmSync).mockReset()
  fs.rmSync(base, { recursive: true, force: true })
})

// The page can be drawn from its DOM long before its first frame, and Chromium drops a key sent before that frame. The
// harness's normal start shows the window at the first frame (`ready-to-show`), so a launch ends when it is on the screen.
describe('the window on the screen', () => {
  /** An app whose main is no running process, and whose window is hidden until `win.visible`. */
  const appWith = (win: { visible: boolean }) => ({
    process: () => ({ exitCode: 0, signalCode: null, kill: vi.fn() }),
    close: () => Promise.resolve(),
    evaluate: async (read: (electron?: unknown) => unknown) => (read.length === 0 ? 2 ** 30 : read({ BrowserWindow: { getAllWindows: () => [{ isVisible: () => win.visible }] } })),
    firstWindow: () => Promise.resolve({ waitForURL: () => Promise.resolve() }),
  })
  const asApp = (win: { visible: boolean }) => appWith(win) as unknown as Parameters<typeof windowShown>[0]

  test('a launch waits for it, with the page already there', async () => {
    const win = { visible: false }
    launch.mockResolvedValue(appWith(win))
    let ready = false
    const launched = launchHarness().then((h) => {
      ready = true
      return h
    })
    await vi.waitFor(() => expect(launch).toHaveBeenCalled())
    await new Promise((r) => setTimeout(r, 300))
    expect(ready).toBe(false)
    win.visible = true
    await (await launched).close()
  })

  test('a window that never shows fails the wait, says so, and stops asking', async () => {
    vi.useFakeTimers()
    try {
      const failed = expect(windowShown(asApp({ visible: false }), 100)).rejects.toThrow("the app's window did not show within 100 ms")
      await vi.advanceTimersByTimeAsync(200)
      await failed
      expect(vi.getTimerCount()).toBe(0)
    } finally {
      vi.useRealTimers()
    }
  })

  test('a read that fails after the limit changes nothing', async () => {
    const unhandled = vi.fn()
    process.on('unhandledRejection', unhandled)
    try {
      const app = { evaluate: () => new Promise((_resolve, reject) => setTimeout(() => reject(new Error('main is gone')), 200)) } as unknown as Parameters<typeof windowShown>[0]
      await expect(windowShown(app, 100)).rejects.toThrow("the app's window did not show within 100 ms")
      await new Promise((r) => setTimeout(r, 200))
      expect(unhandled).not.toHaveBeenCalled()
    } finally {
      process.off('unhandledRejection', unhandled)
    }
  })

  test('a window that shows just before the limit passes, and leaves no timer', async () => {
    vi.useFakeTimers()
    try {
      const win = { visible: false }
      setTimeout(() => (win.visible = true), 50)
      const shown = windowShown(asApp(win), 2_000)
      await vi.advanceTimersByTimeAsync(100)
      await expect(shown).resolves.toBeUndefined()
      expect(vi.getTimerCount()).toBe(0)
    } finally {
      vi.useRealTimers()
    }
  })
})

// The app's own debug and DevTools ports are "any free port" to the OS. The harness picks the server's port before the
// app starts, so a port that the OS can hand out may be taken when the server asks for it, and then no window comes.
test("the server's port is one that the OS gives to nobody else", async () => {
  const os = process.platform === 'linux' ? fs.readFileSync('/proc/sys/net/ipv4/ip_local_port_range', 'utf8').trim().split(/\s+/).map(Number) : [49_152, 65_535]
  await expect(launchHarness()).rejects.toThrow(LAUNCH_ERROR)
  const port = Number((launch.mock.calls[0]![0] as { env: Record<string, string> }).env.OPENAFLOW_API_PORT)
  expect(port).toBeGreaterThan(1_023)
  expect(port < os[0]! || port > os[1]!, `${port} is in ${os.join('-')}`).toBe(true)
})

describe('a failed launch', () => {
  test("shows why: the app's log, main's stderr, and its windows", async () => {
    const dir = mkdtempSync(join(base, 'openaflow-harness-'))
    const stderr = new EventEmitter()
    launch.mockResolvedValue({
      process: () => ({ exitCode: 0, signalCode: null, kill: vi.fn(), stderr }),
      close: () => Promise.resolve(),
      evaluate: async (read: (electron?: unknown) => unknown) => (read.length === 0 ? 2 ** 30 : read({ BrowserWindow: { getAllWindows: () => [{ isVisible: () => false }] } })),
      firstWindow: async () => {
        fs.writeFileSync(join(dir, 'shell', 'desktop.log'), 'openaflow: the server is out of luck\n')
        stderr.emit('data', 'no X display today\n')
        throw new Error('Timeout: no window')
      },
    })
    const failed = await launchHarness({ dir }).catch((err: Error) => err.message)
    expect(failed).toMatch(/^Timeout: no window\n/)
    expect(failed).toContain('the server is out of luck')
    expect(failed).toContain('no X display today')
    expect(failed).toContain('1 window, 0 visible')

    // A log that can't be read: the launch's own error still shows, and the app still closes.
    const other = mkdtempSync(join(base, 'openaflow-harness-'))
    const close = vi.fn(() => Promise.resolve())
    const app = {
      process: () => ({ exitCode: 0, signalCode: null, kill: vi.fn(), stderr: null }),
      close,
      evaluate: async (read: (electron?: unknown) => unknown) => (read.length === 0 ? 2 ** 30 : read({ BrowserWindow: { getAllWindows: () => [] } })),
      firstWindow: async () => {
        mkdirSync(join(other, 'shell', 'desktop.log'))
        throw new Error('Timeout: no window')
      },
    }
    launch.mockResolvedValue(app)
    const unread = await launchHarness({ dir: other }).catch((err: Error) => err.message)
    expect(close).toHaveBeenCalledOnce()
    expect(unread).toMatch(/^Timeout: no window\nmain has 0 windows, 0 visible\ndesktop\.log: could not be read: /)

    // An error that takes no details: the same.
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    const frozen = Object.freeze(new Error('Timeout: frozen'))
    launch.mockResolvedValue({ ...app, firstWindow: () => Promise.reject(frozen) })
    await expect(launchHarness({ dir: other })).rejects.toBe(frozen)
    expect(close).toHaveBeenCalledTimes(2)
    expect(logged).toHaveBeenCalledWith(expect.stringContaining('no details of a failed launch'))
  })

  test('leaves no harness folder and shows the launch error', async () => {
    await expect(launchHarness()).rejects.toThrow(LAUNCH_ERROR)
    expect(launch).toHaveBeenCalledOnce()
    expect(harnessFolders()).toEqual([])
  })

  test('a relative OPENAFLOW_PACKAGED_APP leaves no harness folder', async () => {
    vi.stubEnv('OPENAFLOW_PACKAGED_APP', 'release/OpenAFlow.exe')
    await expect(launchHarness()).rejects.toThrow('OPENAFLOW_PACKAGED_APP must be an absolute path')
    expect(harnessFolders()).toEqual([])
  })

  test("keeps the caller's dir", async () => {
    const dir = join(base, 'callers-dir')
    mkdirSync(dir)
    await expect(launchHarness({ dir })).rejects.toThrow(LAUNCH_ERROR)
    expect(existsSync(dir)).toBe(true)
    // A packaged Linux app writes its app entry and icon there: never in the user's ~/.local/share.
    expect((launch.mock.calls[0]![0] as { env: Record<string, string> }).env.XDG_DATA_HOME).toBe(join(dir, 'data'))
  })

  test('a failed clean-up still shows the launch error', async () => {
    vi.mocked(fs.rmSync).mockImplementationOnce(() => {
      throw Object.assign(new Error('access denied'), { code: 'EACCES' })
    })
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    await expect(launchHarness()).rejects.toThrow(LAUNCH_ERROR)
    expect(logged).toHaveBeenCalledWith(expect.stringContaining('access denied'))

    // Main gave no ID, and the processes can't be listed: the wrapper still ends, and the folder still goes.
    const kill = vi.fn()
    launch.mockResolvedValue({ process: () => ({ exitCode: null, signalCode: null, kill }), close: () => Promise.resolve(), evaluate: () => Promise.reject(new Error('main is gone')) })
    vi.mocked(testing.runningWith).mockImplementationOnce(() => {
      throw new Error('could not read command lines')
    })
    const before = harnessFolders()
    await expect(launchHarness()).rejects.toThrow('main is gone')
    expect(logged).toHaveBeenCalledWith(expect.stringContaining('could not read command lines'))
    expect(kill).toHaveBeenCalledWith('SIGKILL')
    expect(harnessFolders()).toEqual(before)
  })
})
