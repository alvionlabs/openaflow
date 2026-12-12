import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs'
import { isBuiltin } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, test } from 'vitest'
import { bundleDesktop } from '../../scripts/bundle-desktop.ts'

const SRC = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'src')

describe('bundleDesktop', () => {
  let dir: string
  beforeEach(() => {
    dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'openaflow-desktop-bundle-')))
  })
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true })
  })

  test('bundles the main process', async () => {
    const outfile = join(dir, 'main.cjs')
    const { externalImports } = await bundleDesktop({ entry: join(SRC, 'main.ts'), outfile })

    expect(existsSync(outfile)).toBe(true)
    expect(externalImports).toContain('electron')
    expect(externalImports.filter((name) => name !== 'electron' && !isBuiltin(name))).toEqual([])

    const text = readFileSync(outfile, 'utf8')
    expect(text).toMatch(/require\("electron"\)/)
    // CommonJS, with the shell's code inside and nothing of Electron's npm package.
    expect(text).not.toMatch(/^\s*import\s.+from\s/m)
    expect(text).toContain('com.alvionlabs.openaflow')
    expect(text).not.toContain('Electron failed to install correctly')

    // pnpm package reads the bundle's packages from this file.
    const meta = JSON.parse(readFileSync(`${outfile}.meta.json`, 'utf8')) as { workingDir: string; metafile: { inputs: Record<string, unknown> } }
    expect(existsSync(meta.workingDir)).toBe(true)
    expect(Object.keys(meta.metafile.inputs).some((input) => input.endsWith('src/main.ts'))).toBe(true)
  }, 60_000)

  test('preload bundle', async () => {
    // pnpm build's second entry, from scripts/bundle.ts.
    const outfile = join(dir, 'preload.cjs')
    const { externalImports } = await bundleDesktop({ entry: join(SRC, 'window', 'preload-main.ts'), outfile })
    // Sandboxed: no Node builtin, only Electron's own require.
    expect(externalImports).toEqual(['electron'])
    const text = readFileSync(outfile, 'utf8')
    expect(text).toMatch(/require\("electron"\)/)
    expect(text).not.toMatch(/^\s*import\s.+from\s/m)
    expect(text).toContain('openaflow:pick-folder')
    expect(text).toContain('exposeInMainWorld("openaflow"')
    expect(text).not.toContain('Electron failed to install correctly')
  }, 60_000)

  test('a default bundle has no test feed', async () => {
    const outfile = join(dir, 'main.cjs')
    const { externalImports } = await bundleDesktop({ entry: join(SRC, 'main.ts'), outfile })
    const text = readFileSync(outfile, 'utf8')
    expect(text).not.toContain('OPENAFLOW_UPDATE_TEST')
    // The file a test build reads. Nothing of the test feed stays.
    expect(text).not.toContain('update-test-env')
    // The updater is inside, set for no install on quit, and it adds no external import.
    expect(text).toMatch(/autoInstallOnAppQuit = false/)
    expect(text).toContain('.atom')
    expect(externalImports.filter((name) => name !== 'electron' && !isBuiltin(name))).toEqual([])
  }, 60_000)

  test('a test bundle has the test feed', async () => {
    const outfile = join(dir, 'main.cjs')
    const { externalImports } = await bundleDesktop({ entry: join(SRC, 'main.ts'), outfile, testFeed: true })
    const text = readFileSync(outfile, 'utf8')
    expect(text).toContain('OPENAFLOW_UPDATE_TEST_FEED')
    expect(text).toContain('OPENAFLOW_UPDATE_TEST_ANSWER')
    expect(text).toContain('OPENAFLOW_UPDATE_TEST_DELAY_MS')
    expect(text).toContain('update-test-env')
    expect(externalImports.filter((name) => name !== 'electron' && !isBuiltin(name))).toEqual([])
  }, 60_000)

  test('test hooks exist only in a test-hooks bundle', async () => {
    const plain = join(dir, 'main.cjs')
    await bundleDesktop({ entry: join(SRC, 'main.ts'), outfile: plain })
    const text = readFileSync(plain, 'utf8')
    expect(text).not.toContain('__openaflowTest')
    // The quit answer hook: only in a test-hooks bundle. Every other build shows the native box.
    expect(text).not.toContain('quit answer must be end or cancel')
    // The session assign delay (real-quit): only in a test-hooks bundle.
    expect(text).not.toContain('delayAssigns')
    expect(text).toContain('Quit and end sessions')
    // The pty host's start is in every build.
    expect(text).toContain('terminal host ready')

    const hooked = join(dir, 'hooked.cjs')
    const { externalImports } = await bundleDesktop({ entry: join(SRC, 'main.ts'), outfile: hooked, testHooks: true })
    const hookedText = readFileSync(hooked, 'utf8')
    expect(hookedText).toContain('__openaflowTest')
    expect(hookedText).toContain('hostPid')
    expect(hookedText).toContain('delayAssigns')
    expect(hookedText).toContain('quit answer must be end or cancel')
    // The test feed is its own flag.
    expect(hookedText).not.toContain('OPENAFLOW_UPDATE_TEST')
    expect(externalImports.filter((name) => name !== 'electron' && !isBuiltin(name))).toEqual([])
  }, 60_000)
})
