import * as fs from 'node:fs'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { launchHarness } from './electron-harness.ts'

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
