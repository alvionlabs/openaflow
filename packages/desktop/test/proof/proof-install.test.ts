import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { cpSync, existsSync, mkdirSync, appendFileSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { extractFile, listPackage } from '@electron/asar'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { parse } from 'yaml'
import { writeAppSession } from '@openaflow/model/testing'
import { stopOwned, tempToken } from '@openaflow/server/testing'
import { EXE_NAME } from '../../scripts/build-config.ts'
import { finishProof, launch, machineState, proofLastLine, proofPlace, refuseRealInstall, silentInstall, silentUninstall, stateDiff, waitForHealth, withInstallLock, type MachineState, type ProofPlace } from '../../scripts/install-check.ts'
import { APP_ID, APP_NAME } from '../../src/app/shell-config.ts'
import { devtoolsArg, installedBoard, installedPost } from '../installed-page.ts'

// The install proof: the real `pnpm package`, a real per-user install in a temp folder, the installed exe, and a
// real uninstall. `pnpm test:install` runs it; `pnpm verify` skips it. The tests run in order and share one install.

const here = dirname(fileURLToPath(import.meta.url))
const DESKTOP = join(here, '..', '..')
const ROOT = join(DESKTOP, '..', '..')
const RELEASE = join(DESKTOP, 'release')
/** The mock repo to copy. Its path is local to the maintainer's machine, so it comes from the env. */
const MOCK = process.env.OPENAFLOW_MOCK_REPO ?? ''
const SYS32 = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32')
const POWERSHELL = join(SYS32, 'WindowsPowerShell', 'v1.0', 'powershell.exe')
const PROGRAMS = join(process.env.APPDATA ?? '', 'Microsoft', 'Windows', 'Start Menu', 'Programs')
/**
 * An unpackaged Electron's first toast leaves this shortcut. Since task-dev-app-id it has the dev AppID; one from
 * before has the installed app's, and Get-StartApps then lists its name for that AppID.
 */
const DEV_SHORTCUT = join(PROGRAMS, 'Electron.lnk')
const RUN_KEY = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run'
const PORT = Number(process.env.OPENAFLOW_PROOF_PORT ?? 3100)
const RUN_MS = 300_000
const LOCK_MS = 40 * 60_000
const TOAST_LINE = 'openaflow desktop: toast sent'
/** The installed app's DevTools port: the proof's requests go through the page's preload, which adds the token. */
const DEVTOOLS_PORT = Number(process.env.OPENAFLOW_PROOF_DEVTOOLS_PORT ?? PORT + 20)

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const alive = (pid: number) => {
  try {
    process.kill(pid, 0)
    return true
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === 'EPERM'
  }
}
const until = async (what: string, ok: () => boolean | Promise<boolean>, ms = 60_000, extra: () => string = () => '') => {
  const end = Date.now() + ms
  for (;;) {
    if (await ok()) return
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}\n${extra()}`)
    await sleep(200)
  }
}
const powershell = (command: string) => spawnSync(POWERSHELL, ['-NoProfile', '-NonInteractive', '-Command', command], { encoding: 'utf8', windowsHide: true }).stdout.trim()
const mainWindow = (pid: number) => powershell(`(Get-Process -Id ${pid}).MainWindowHandle`)
const version = () => (JSON.parse(readFileSync(join(DESKTOP, 'package.json'), 'utf8')) as { version: string }).version

describe.runIf(process.env.OPENAFLOW_REAL_INSTALL === '1' && MOCK !== '' && process.platform === 'win32')('the install proof', () => {
  let freeLock: () => void = () => {}
  let lockDone: Promise<void> = Promise.resolve()
  let before: MachineState | undefined
  let startMenuBefore: string[] = []
  let place: ProofPlace
  let repo: string
  let finished = false
  let appPid = 0
  let appOutput: () => string = () => ''

  const base = () => `http://127.0.0.1:${place.port}`
  const exe = () => join(place.installDir, EXE_NAME)
  const installer = () => join(RELEASE, `openaflow-setup-${version()}.exe`)
  const configDir = () => place.env.OPENAFLOW_CONFIG_DIR!
  const runValue = async () => (await machineState()).runValue

  /**
   * A recorded process is the proof's only while its command line holds the temp root's name: the app runs from its
   * `install`. The user's installed app holds no part of it.
   */
  const token = () => tempToken(place.root)

  const stopApp = async () => {
    if (appPid === 0) return
    await stopOwned([appPid], token(), { ms: 60_000 })
    await until('the app to end', async () => !alive(appPid) && (await machineState()).apps.length === 0)
    appPid = 0
  }

  const board = <T,>() => installedBoard<T>(DEVTOOLS_PORT, base())
  const post = (path: string, body: unknown) => installedPost(DEVTOOLS_PORT, base(), path, body)

  /** A copy of the mock repo, and files that exist, so all three tools read found. */
  const writeFixture = () => {
    repo = join(place.root, 'repos', 'mock-copy')
    cpSync(MOCK, repo, { recursive: true, filter: (from) => !from.endsWith('.board') })
    const bin = join(place.root, 'bin')
    mkdirSync(bin)
    for (const name of ['git.exe', 'gh.exe', 'claude.exe']) writeFileSync(join(bin, name), '')
    writeAppSession(configDir(), repo, ['three-sprints'])
    writeFileSync(join(configDir(), 'tool-paths.json'), JSON.stringify({ git: join(bin, 'git.exe'), gh: join(bin, 'gh.exe') }))
    place.env.OPENAFLOW_CLAUDE_BIN = join(bin, 'claude.exe')
  }

  beforeAll(async () => {
    await new Promise<void>((held) => {
      lockDone = withInstallLock(
        () =>
          new Promise<void>((free) => {
            freeLock = free
            held()
          }),
      )
      // A lock that can't be had reaches the first test as its failure.
      lockDone.catch(() => held())
    })
    before = await machineState()
    startMenuBefore = readdirSync(PROGRAMS)
    refuseRealInstall(before)
    place = proofPlace(PORT)
    writeFixture()
  }, LOCK_MS)

  afterAll(async () => {
    try {
      if (before && place && !finished) console.log(proofLastLine(await finishProof(place, before)))
    } finally {
      freeLock()
      await lockDone.catch(() => {})
    }
  }, RUN_MS)

  test(
    'package gives the three files',
    () => {
      const env: NodeJS.ProcessEnv = { ...process.env }
      for (const name of ['GH_TOKEN', 'GITHUB_TOKEN', 'CSC_LINK', 'CSC_KEY_PASSWORD']) delete env[name]
      const run = spawnSync('pnpm package', { cwd: ROOT, env, shell: true, encoding: 'utf8', windowsHide: true, maxBuffer: 64 * 1024 * 1024 })
      expect(run.status, `${run.stdout}\n${run.stderr}`).toBe(0)
      expect(`${run.stdout}${run.stderr}`).not.toMatch(/\b(publishing|uploading|uploaded)\b/i)

      const name = `openaflow-setup-${version()}.exe`
      expect(existsSync(join(RELEASE, name))).toBe(true)
      expect(existsSync(join(RELEASE, `${name}.blockmap`))).toBe(true)
      const update = parse(readFileSync(join(RELEASE, 'latest.yml'), 'utf8')) as { version: string; path: string; sha512: string }
      expect(update.version).toBe(version())
      expect(update.path).toBe(name)
      expect(update.sha512).toBe(createHash('sha512').update(readFileSync(join(RELEASE, name))).digest('base64'))
      for (const file of [name, `${name}.blockmap`, 'latest.yml']) expect(file).not.toMatch(/\s/)
    },
    RUN_MS,
  )

  test('packaged contents', () => {
    const resources = join(RELEASE, 'win-unpacked', 'resources')
    const asar = join(resources, 'app.asar')
    const inside = listPackage(asar, { isPack: false }).map((f) => f.replaceAll('\\', '/'))
    expect(inside).toContain('/dist/main.cjs')
    expect(inside).toContain('/package.json')
    expect(inside).toContain('/assets/icon.ico')
    expect(inside).toContain('/assets/tray.png')
    expect(inside.filter((f) => f.includes('node_modules'))).toEqual([])
    expect(inside.filter((f) => f.includes('.meta.json'))).toEqual([])
    const manifest = JSON.parse(extractFile(asar, 'package.json').toString('utf8')) as { version: string; main: string }
    expect(manifest.version).toBe(version())
    expect(manifest.main).toBe('dist/main.cjs')

    expect(existsSync(join(resources, 'server', 'server.mjs'))).toBe(true)
    expect(existsSync(join(resources, 'server', 'web', 'index.html'))).toBe(true)
    expect(existsSync(join(resources, 'app'))).toBe(false)
    const notices = readFileSync(join(resources, 'THIRD-PARTY-NOTICES.txt'), 'utf8')
    for (const name of [/^hono \d/m, /^chokidar \d/m, /^react \d/m, /^Geist\b/m, /^Geist Mono\b/m]) expect(notices).toMatch(name)
  })

  test(
    "per-user install with the app's identity",
    async () => {
      await silentInstall(installer(), place)
      expect(existsSync(exe())).toBe(true)

      const state = await machineState()
      expect(state.uninstallKeys.filter((k) => k.startsWith('HKEY_LOCAL_MACHINE'))).toEqual([])
      expect(state.uninstallKeys.filter((k) => k.startsWith('HKEY_CURRENT_USER'))).toHaveLength(1)
      expect(state.apps).toEqual([])
      expect(state.startMenu.map((p) => p.split('\\').pop())).toEqual([`${APP_NAME}.lnk`])
      expect(state.runValue).toBeNull()
      expect(existsSync(join(homedir(), 'Desktop', `${APP_NAME}.lnk`))).toBe(false)

      // The shortcut's own AppID, and then what the Start menu's index lists for that AppID.
      expect(powershell(`(New-Object -ComObject Shell.Application).Namespace('${PROGRAMS}').ParseName('${APP_NAME}.lnk').ExtendedProperty('System.AppUserModel.ID')`)).toBe(APP_ID)
      // A dev shortcut on this AppID would make Get-StartApps list its name: stop here, with the fix.
      const devId = existsSync(DEV_SHORTCUT) ? powershell(`(New-Object -ComObject Shell.Application).Namespace('${PROGRAMS}').ParseName('Electron.lnk').ExtendedProperty('System.AppUserModel.ID')`) : undefined
      expect(devId, `${DEV_SHORTCUT} has the installed app's AppID, from a dev run before the dev AppID: delete it, then run the proof again`).not.toBe(APP_ID)
      let listed = ''
      await until(
        'the Start-menu entry in Get-StartApps',
        () => {
          listed = powershell(`(Get-StartApps | Where-Object AppID -eq '${APP_ID}').Name`)
          return listed !== ''
        },
        60_000,
      )
      expect(listed).toBe(APP_NAME)
    },
    RUN_MS,
  )

  test(
    'an install over an install keeps the login item',
    async () => {
      spawnSync(join(SYS32, 'reg.exe'), ['add', RUN_KEY, '/v', APP_ID, '/t', 'REG_SZ', '/d', `"${exe()}" --hidden`, '/f'], { windowsHide: true })
      expect(await runValue()).toContain('--hidden')
      await silentInstall(installer(), place)
      expect(existsSync(exe())).toBe(true)
      expect(await runValue()).toContain('--hidden')
      expect((await machineState()).startMenu).toHaveLength(1)
    },
    RUN_MS,
  )

  test(
    'installed app runs',
    async () => {
      const app = await launch(place, [devtoolsArg(DEVTOOLS_PORT)])
      appPid = app.pid
      appOutput = app.output
      await waitForHealth(place)

      // The page holds no token, and a program outside the app gets 403 for a read and an action.
      const page = await fetch(`${base()}/`)
      expect(page.status).toBe(200)
      const html = await page.text()
      expect(html).toContain('<title>')
      expect(html).not.toContain('openaflow-token')
      expect(await (await fetch(`${base()}/api/health`)).json()).toEqual({ ok: true })
      expect((await fetch(`${base()}/api/board`)).status).toBe(403)
      const outside = await fetch(`${base()}/api/repos`, { method: 'POST', headers: { Origin: base(), 'Content-Type': 'application/json' }, body: JSON.stringify({ path: repo }) })
      expect(outside.status).toBe(403)
      await until('the window', () => !['', '0'].includes(mainWindow(app.pid)), 30_000, app.output)

      // Add repo, as the page does: through its preload, which adds the token. The file lands in the temp folder.
      const added = await post('/api/repos', { path: repo })
      expect(added.status, JSON.stringify(added.body)).toBe(201)
      const config = JSON.parse(readFileSync(join(configDir(), 'config.json'), 'utf8')) as { repos: { path: string }[] }
      expect(config.repos.map((r) => r.path)).toEqual([repo])
      expect(readdirSync(place.env.OPENAFLOW_DESKTOP_DATA_DIR!).length).toBeGreaterThan(0)

      await stopApp()
    },
    RUN_MS,
  )

  test(
    'login start stays in the tray',
    async () => {
      const app = await launch(place, ['--hidden', devtoolsArg(DEVTOOLS_PORT)])
      appPid = app.pid
      appOutput = app.output
      await waitForHealth(place)
      // The first ready opens a window on a normal start, within the time the test above allows it.
      for (let i = 0; i < 5; i++) {
        await sleep(1000)
        expect(mainWindow(app.pid)).toBe('0')
      }
    },
    RUN_MS,
  )

  test(
    'installed app sends a toast',
    async () => {
      // The hidden app keeps running. A second launch shows its window, as the tray's Open does: the proof's reads go
      // through that page. Its first Board is the baseline, so wait for the board before the new line.
      await launch(place)
      await until('the window', () => !['', '0'].includes(mainWindow(appPid)), 30_000, appOutput)
      await until('the repo on the Board', async () => (await board<{ repos: unknown[] }>().catch(() => ({ repos: [] }))).repos.length === 1)
      await sleep(5000)
      const sent = () => appOutput().split(TOAST_LINE).length - 1
      const start = sent()
      appendFileSync(join(repo, 'pod-docs', 'handoff-queue.md'), '- `[2026-11-03 · BLOCKED · orchestrator → human · plan: three-sprints]` gate 1 (blocked-concern): a new line from the install proof. **Resolution:** pending\n')
      await until('one toast', () => sent() > start, 60_000, appOutput)
      await sleep(3000)
      expect(sent() - start).toBe(1)
      expect(appOutput()).not.toContain('a new line from the install proof')
    },
    RUN_MS,
  )

  test(
    'uninstall keeps config',
    async () => {
      const running = await machineState()
      expect(running.apps).toContain(appPid)
      expect(running.apps.length).toBeGreaterThan(1)
      const registryKey = running.uninstallKeys[0]!.split('\\').pop()!

      await silentUninstall(place)

      const after = await machineState()
      expect(after.apps).toEqual([])
      expect(alive(appPid)).toBe(false)
      appPid = 0
      expect(existsSync(place.installDir)).toBe(false)
      expect(after.uninstallKeys).toEqual([])
      expect(after.startMenu).toEqual([])
      expect(spawnSync(join(SYS32, 'reg.exe'), ['query', `HKCU\\Software\\${registryKey}`], { windowsHide: true }).status).not.toBe(0)
      await expect(fetch(`${base()}/api/health`)).rejects.toThrow()

      // The config and the shell's data live through it.
      expect(existsSync(join(configDir(), 'config.json'))).toBe(true)
      expect(existsSync(join(configDir(), 'tool-paths.json'))).toBe(true)
      // The uninstaller ends the server by force, so its drain never ran. The next start's stale check takes this over.
      expect(existsSync(join(configDir(), 'auto-continue-owner.json'))).toBe(true)
      expect(readdirSync(place.env.OPENAFLOW_DESKTOP_DATA_DIR!).length).toBeGreaterThan(0)
    },
    RUN_MS,
  )

  test('uninstall removes the login item', async () => {
    expect(await runValue()).toBeNull()
  })

  test(
    'leaves nothing behind',
    async () => {
      const diff = await finishProof(place, before!)
      finished = true
      expect(stateDiff(before!, await machineState())).toEqual([])
      expect(readdirSync(PROGRAMS)).toEqual(startMenuBefore)
      expect(diff).toEqual([])
      console.log(proofLastLine(diff))
    },
    RUN_MS,
  )
})
