import * as fs from 'node:fs'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { launchHarness, windowShown } from './electron-harness.ts'

// A launch that fails leaves no temp folder of its own behind, and never removes a caller's `dir`. Playwright's launch
// is faked to fail as a missing executable does: Playwright's real one also leaves rejections of its own unhandled,
// which fail the run. With OPENAFLOW_PACKAGED_APP set, the harness bundles nothing and needs no Electron binary.
// `os.tmpdir()` points at a private base here, so the check sees only this test's folders.

const launch = vi.hoisted(() => vi.fn())
vi.mock('playwright-core', async (original) => ({ ...(await original<typeof import('playwright-core')>()), _electron: { launch } }))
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

  test('a window that never shows fails the wait, and says so', async () => {
    await expect(windowShown(asApp({ visible: false }), 100)).rejects.toThrow("the app's window did not show within 100 ms")
  })

  test('a main that never answers fails the wait at the limit', async () => {
    const app = { evaluate: () => new Promise(() => {}) } as unknown as Parameters<typeof windowShown>[0]
    const wait = windowShown(app, 100).then(() => 'shown', (err: Error) => err.message)
    expect(await Promise.race([wait, new Promise((r) => setTimeout(() => r('still pending'), 2_000))])).toBe("the app's window did not show within 100 ms")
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

  test('a window that shows just before the limit passes', async () => {
    const win = { visible: false }
    setTimeout(() => (win.visible = true), 50)
    await expect(windowShown(asApp(win), 2_000)).resolves.toBeUndefined()
  })
})

describe('a failed launch', () => {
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
  })

  test('a failed clean-up still shows the launch error', async () => {
    vi.mocked(fs.rmSync).mockImplementationOnce(() => {
      throw Object.assign(new Error('access denied'), { code: 'EACCES' })
    })
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    await expect(launchHarness()).rejects.toThrow(LAUNCH_ERROR)
    expect(logged).toHaveBeenCalledWith(expect.stringContaining('access denied'))
  })
})
