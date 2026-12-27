import { spawn, spawnSync, type ChildProcess } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { homedir, tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { bundleDesktop } from '../../scripts/bundle-desktop.ts'
import { freePort } from '../free-port.ts'
import { LOG_FILE } from '../../src/app/shell-log.ts'
import { IDENTITIES } from '../../src/app/shell-config.ts'
import { clsidKey, clsidKeys, COMMAND_MS, DEV_LNK, INSTALLED_LNK, POWERSHELL, serverOf, shortcutAppId, shortcutClsid, shortcutsOnAppId } from '../start-menu.ts'

// A click on a toast in the notification center, as Windows makes it: COM by the app's activator CLSID, then
// INotificationActivationCallback.Activate. No toast shows on the desktop. Temp folders only. The probe starts twice,
// so the click goes to a start that found an earlier start's Electron.lnk. An Electron.lnk from before the run is set
// aside first: an open OpenAFlow Dev can have its CLSID, and would get the click. At the end the test puts back
// Electron.lnk and its CLSID's key as they were, and deletes only a key the run made. The installed app's key should never
// change; if a run changed it, the test puts it back and fails.
// `pnpm test:electron` runs this after `pnpm build`.

const here = dirname(fileURLToPath(import.meta.url))
const DESKTOP = join(here, '..', '..')
const SERVER_BUNDLE = join(DESKTOP, '..', 'server', 'dist', 'app', 'server.mjs')
const WINDIR = process.env.SystemRoot ?? 'C:\\Windows'
const CSC = join(WINDIR, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe')
const BOOT_MS = 60_000
const QUIT_MS = 15_000
/** How long a killed probe may take to be gone. */
const KILL_MS = 10_000
const WINDOW_MS = 30_000
const CLICK_MS = 20_000
const OPENS_MS = 15_000
/**
 * More than all the waits of the click test together, with room for 20 slow commands. Vitest leaves a test that takes
 * longer at its open wait, so its cleanup would never run, and the developer's Electron.lnk would be lost.
 */
const TEST_MS = 2 * (BOOT_MS + QUIT_MS + KILL_MS + CLICK_MS + OPENS_MS) + WINDOW_MS + 20 * COMMAND_MS

const CLIENT = `
using System;
using System.Runtime.InteropServices;
[ComImport, Guid("53E31837-6600-4A81-9395-75CFFE746F94"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface INotificationActivationCallback {
  [PreserveSig] int Activate([MarshalAs(UnmanagedType.LPWStr)] string id, [MarshalAs(UnmanagedType.LPWStr)] string args, IntPtr data, uint count);
}
class P {
  [DllImport("ole32.dll")] static extern int CoCreateInstance(ref Guid c, IntPtr o, uint ctx, ref Guid i, [MarshalAs(UnmanagedType.IUnknown)] out object obj);
  [STAThread] static int Main(string[] a) {
    Guid c = new Guid(a[0]); Guid i = typeof(INotificationActivationCallback).GUID; object o;
    int hr = CoCreateInstance(ref c, IntPtr.Zero, 4, ref i, out o);
    if (hr != 0) { Console.WriteLine("CoCreateInstance: 0x" + hr.ToString("X8")); return 1; }
    return ((INotificationActivationCallback)o).Activate(a[1], a[2], IntPtr.Zero, 0) == 0 ? 0 : 2;
  }
}`

type Status = { readyPorts: number[]; hashes: (string | null)[]; clsid?: string }

/** This process's env without the variables that would change how Electron or the app starts. */
const cleanEnv = (): NodeJS.ProcessEnv => {
  const env: NodeJS.ProcessEnv = {}
  for (const [k, v] of Object.entries(process.env)) {
    const u = k.toUpperCase()
    if (!u.startsWith('OPENAFLOW_') && !u.startsWith('CLAUDE') && !u.startsWith('ELECTRON_') && !u.startsWith('VITEST') && !['NODE_PATH', 'NODE_OPTIONS'].includes(u)) env[k] = v
  }
  return env
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const until = async (what: string, ok: () => boolean, ms: number, extra: () => string) => {
  const end = Date.now() + ms
  while (!ok()) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}\n${extra()}`)
    await sleep(100)
  }
}
const isGone = (p: ChildProcess) => p.exitCode !== null || p.signalCode !== null
const removeWithRetry = async (path: string) => {
  for (let tries = 1; ; tries++) {
    try {
      rmSync(path, { recursive: true, force: true })
      return
    } catch (err) {
      if (tries >= 200 || !['EPERM', 'EBUSY', 'ENOTEMPTY'].includes((err as NodeJS.ErrnoException).code ?? '')) throw err
      await sleep(50)
    }
  }
}
const mainWindow = (pid: number) => spawnSync(POWERSHELL, ['-NoProfile', '-NonInteractive', '-Command', `(Get-Process -Id ${pid}).MainWindowHandle`], { encoding: 'utf8', windowsHide: true, timeout: COMMAND_MS }).stdout.trim()
const stamp = (file: string) => (existsSync(file) ? statSync(file).mtimeMs : 'none')

describe.runIf(process.env.OPENAFLOW_REAL_ELECTRON === '1' && process.platform === 'win32')('a toast click from the notification center', () => {
  let tmp: string
  let client: string
  let exe: string
  let text = ''
  // What the run may change outside its temp folder, as it was before: the dev shortcut and its CLSID's key.
  let lnkBefore: Buffer | undefined
  let lnkClsidBefore: string | undefined
  let keyBefore: string | undefined
  /** Every CLSID key before the run: only a CLSID that is not here is one the run made, and may be deleted. */
  let keysBefore: Set<string> | undefined
  // The installed app's activator: its key is never deleted or rewritten, and the test checks it stays the same.
  let installedClsid: string | undefined
  let installedKeyBefore: string | undefined
  /** What the installed app's key read after the run, when a run changed it. */
  let installedKeyChanged: string | undefined
  let clsidUsed: string | undefined
  /** The probes that a kill didn't end. Each could still write its own shortcut over the one put back. */
  const stillOpen: number[] = []
  const status = (file: string): Status | undefined => {
    try {
      return JSON.parse(readFileSync(file, 'utf8')) as Status
    } catch {
      return undefined
    }
  }
  const activate = (clsid: string, args: string) =>
    new Promise<{ code: number | null; out: string }>((resolve) => {
      let out = ''
      const c = spawn(client, [clsid, IDENTITIES.dev.appId, args], { stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true })
      c.stdout!.on('data', (d) => (out += String(d)))
      const done = (code: number | null) => {
        clearTimeout(timer)
        resolve({ code, out: out.trim() })
      }
      const timer = setTimeout(() => {
        c.kill()
        out += `no answer in ${CLICK_MS} ms`
        done(null)
      }, CLICK_MS)
      c.once('exit', done)
    })

  /** One start of the probe, in its own data folder. The temp config and ports are shared. */
  const startProbe = async (name: string) => {
    const env = cleanEnv()
    const statusFile = join(tmp, `${name}-status.json`)
    const quitFile = join(tmp, `${name}-quit`)
    const data = join(tmp, `${name}-shell`)
    const proc = spawn(exe, [join(tmp, 'probe.cjs')], {
      cwd: tmp,
      env: {
        ...env,
        OPENAFLOW_API_PORT: String(await freePort()),
        OPENAFLOW_CONFIG_DIR: join(tmp, 'cfg'),
        OPENAFLOW_PORTS_DIR: join(tmp, 'ports'),
        OPENAFLOW_CLAUDE_DIR: join(tmp, 'claude'),
        OPENAFLOW_CLAUDE_BIN: join(tmp, 'missing', 'claude'),
        OPENAFLOW_DESKTOP_DATA_DIR: data,
        OPENAFLOW_PROBE_APP_PATH: DESKTOP,
        OPENAFLOW_PROBE_ACTIVATOR: '1',
        OPENAFLOW_PROBE_STATUS: statusFile,
        OPENAFLOW_PROBE_QUIT: quitFile,
      },
      stdio: ['ignore', 'pipe', 'pipe'],
      // Not hidden: SW_HIDE would swallow the window's first show.
      windowsHide: false,
    })
    proc.stdout!.on('data', (d) => (text += String(d)))
    proc.stderr!.on('data', (d) => (text += String(d)))
    const read = () => status(statusFile)
    const details = () => {
      const clsid = read()?.clsid
      return `status: ${JSON.stringify(read())}\n${clsid ? `${clsidKey(clsid)}\\LocalServer32: ${serverOf(clsid) ?? 'missing'}\n` : ''}output: ${text}`
    }
    // Electron starts on a random CLSID, then takes the one on an Electron.lnk left from an earlier run, and registers
    // only that one. A click goes to the CLSID whose key names this exe, as Windows finds it from the shortcut.
    const registered = async () => {
      await until(
        'the activator: a CLSID whose LocalServer32 names this run\'s electron.exe (no key means Windows never registered it)',
        () => {
          const clsid = read()?.clsid
          return (read()?.readyPorts.length ?? 0) >= 1 && clsid !== undefined && serverOf(clsid)?.toLowerCase() === exe.toLowerCase()
        },
        BOOT_MS,
        details,
      )
      clsidUsed = read()!.clsid!.toUpperCase()
      return clsidUsed
    }
    const quit = async () => {
      writeFileSync(quitFile, '')
      await until(`the ${name} probe to quit`, () => isGone(proc), QUIT_MS, details)
    }
    return { proc, read, details, registered, quit, data }
  }

  beforeAll(async () => {
    if (!existsSync(SERVER_BUNDLE)) throw new Error(`no server bundle at ${SERVER_BUNDLE}: run pnpm build first`)
    tmp = realpathSync.native(mkdtempSync(join(tmpdir(), 'openaflow-real-toast-')))
    writeFileSync(join(tmp, 'activate.cs'), CLIENT)
    client = join(tmp, 'activate.exe')
    const built = spawnSync(CSC, ['-nologo', `-out:${client}`, join(tmp, 'activate.cs')], { encoding: 'utf8', windowsHide: true })
    if (built.status !== 0) throw new Error(`csc failed: ${built.stdout}`)
    await bundleDesktop({ entry: join(DESKTOP, 'test', 'probe-main.ts'), outfile: join(tmp, 'probe.cjs') })
    exe = realpathSync.native(createRequire(join(DESKTOP, 'package.json'))('electron') as string)
    mkdirSync(join(tmp, 'cfg'))
  }, 120_000)

  afterAll(async () => {
    if (tmp) await removeWithRetry(tmp)
  })

  // A clean machine has no CLSID key under HKCU until Electron registers its first activator, as on a CI runner.
  test('lists no CLSID keys when the key is missing, and throws on a key it cannot read', () => {
    expect(clsidKeys('HKCU\\Software\\OpenAFlowTestMissing\\CLSID')).toEqual(new Set())
    // HKLM\SAM\SAM exists, and a user who isn't SYSTEM can't read it.
    expect(() => clsidKeys('HKLM\\SAM\\SAM')).toThrow()
  })

  // The cleanup trusts this read, so it must not read "no CLSID" when it failed: a path with a quote once did.
  test('reads a shortcut CLSID from a folder whose name holds a quote, and throws on a shortcut it cannot read', async () => {
    const dir = join(tmp, "o'brien")
    mkdirSync(dir)
    const lnk = join(dir, 'Electron.lnk')
    const clsid = '{0D3A6F1E-5B7C-4C2A-9E8D-1F2A3B4C5D6E}'
    await bundleDesktop({ entry: join(DESKTOP, 'test', 'shortcut-writer-main.ts'), outfile: join(tmp, 'write-lnk.cjs') })
    const env = { ...cleanEnv(), OPENAFLOW_TEST_LNK: lnk, OPENAFLOW_TEST_CLSID: clsid }
    const written = spawnSync(exe, [join(tmp, 'write-lnk.cjs')], { env, encoding: 'utf8', windowsHide: true, timeout: BOOT_MS })
    expect(written.status, `${written.stdout}${written.stderr}`).toBe(0)
    expect(shortcutClsid(lnk)).toBe(clsid)
    expect(() => shortcutClsid(join(dir, 'missing.lnk'))).toThrow()
  }, BOOT_MS + 30_000)

  test('opens the window on the run, also with the toast long gone', async () => {
    const installedBefore = stamp(INSTALLED_LNK)
    // Read all of it before any start. A read that fails throws here, so the cleanup never acts on a guess.
    lnkBefore = existsSync(DEV_LNK) ? readFileSync(DEV_LNK) : undefined
    lnkClsidBefore = lnkBefore ? shortcutClsid(DEV_LNK) : undefined
    keyBefore = lnkClsidBefore ? serverOf(lnkClsidBefore) : undefined
    installedClsid = existsSync(INSTALLED_LNK) ? shortcutClsid(INSTALLED_LNK) : undefined
    installedKeyBefore = installedClsid ? serverOf(installedClsid) : undefined
    keysBefore = clsidKeys()
    const started: ChildProcess[] = []
    try {
      // With no Electron.lnk, the first start makes one, with a CLSID that only this run has. The run that gets the
      // click starts after it, as after a restart: Electron then takes the shortcut's CLSID a moment after the start.
      rmSync(DEV_LNK, { force: true })
      const first = await startProbe('first')
      started.push(first.proc)
      const clsidFirst = await first.registered()
      // A CLSID from before the run can belong to an app that is open now, and Windows would give that app the click.
      expect(keysBefore.has(clsidFirst), 'the first start took a CLSID from before the run').toBe(false)
      // An unpackaged run's shortcut has its own AppID, so the installed app's toast clicks never go to this exe.
      // Read it here: the cleanup removes a shortcut the run made.
      expect(shortcutAppId(DEV_LNK)).toBe(IDENTITIES.dev.appId)
      expect(shortcutsOnAppId()).toEqual(existsSync(INSTALLED_LNK) ? ['OpenAFlow.lnk'] : [])
      await first.quit()

      const shell = await startProbe('second')
      started.push(shell.proc)
      const clsid = await shell.registered()
      expect(clsid).toBe(clsidFirst)

      // An activator registered at the start must leave the normal start alone: the window comes up.
      const pid = shell.proc.pid!
      await until('the window', () => !['', '0'].includes(mainWindow(pid)), WINDOW_MS, shell.details)

      // No toast ever showed in this run, as after a restart with old toasts still in the center.
      expect(await activate(clsid, 'openaflow-toast:#/repo%20x/fix-a')).toEqual({ code: 0, out: '' })
      await until('the run from the toast', () => shell.read()?.hashes.includes('#/repo%20x/fix-a') === true, OPENS_MS, shell.details)

      // A toast from a version before this one has no run in it: the window still opens.
      expect(await activate(clsid, '')).toEqual({ code: 0, out: '' })
      await until('the window with no run', () => shell.read()?.hashes.includes(null) === true, OPENS_MS, shell.details)
      expect(shell.read()!.hashes.length).toBe(2)

      await shell.quit()

      // The log file sits in the temp data folder, and holds no token.
      const log = readFileSync(join(shell.data, LOG_FILE), 'utf8')
      expect(log).toContain('openaflow API listening on http://127.0.0.1:')
      expect(log).not.toMatch(/token/i)
      // Its config line names a temp folder under the home folder.
      expect(log).toMatch(/openaflow config: ~[\\/]/)
      expect(log.toLowerCase()).not.toContain(homedir().toLowerCase())
      // A dev run never touches a real install's shortcut, which holds its activator.
      expect(stamp(INSTALLED_LNK)).toBe(installedBefore)
    } finally {
      // A hung probe leaves its click waiting in Windows, also with the click client gone. When the probe ends, Windows
      // starts the exe that the key names for that click, a stray Electron. So a key that the run made goes first.
      if (clsidUsed !== undefined && !keysBefore.has(clsidUsed)) spawnSync('reg', ['delete', clsidKey(clsidUsed), '/f'], { windowsHide: true, timeout: COMMAND_MS })
      // A probe that still runs could write its own shortcut over the old one, so each must be gone first.
      for (const p of started) {
        if (!isGone(p)) p.kill()
        for (const end = Date.now() + KILL_MS; !isGone(p) && Date.now() < end; ) await sleep(50)
        if (!isGone(p)) stillOpen.push(p.pid!)
      }
      // Put back what the runs changed: the key of the CLSID they used, and Electron.lnk, which they point at this
      // exe, and a dead exe once this checkout is gone, so one the runs made goes. The old shortcut's own CLSID
      // counts too, in case a start took it after all. Only a key that wasn't there before is deleted; the installed
      // app's key is never touched.
      for (const c of new Set([clsidUsed, lnkClsidBefore])) {
        if (c === undefined || c === installedClsid || keysBefore === undefined) continue
        if (!keysBefore.has(c)) spawnSync('reg', ['delete', clsidKey(c), '/f'], { windowsHide: true, timeout: COMMAND_MS })
        else if (c === lnkClsidBefore && keyBefore !== undefined) spawnSync('reg', ['add', `${clsidKey(c)}\\LocalServer32`, '/ve', '/d', keyBefore, '/f'], { windowsHide: true, timeout: COMMAND_MS })
      }
      if (lnkBefore) writeFileSync(DEV_LNK, lnkBefore)
      else rmSync(DEV_LNK, { force: true })
      // The installed app's key: a run should never change it. If one did, put its value back, so the app's toast
      // clicks keep working, and note it for the cleanup test to fail on.
      if (installedClsid && installedKeyBefore !== undefined && serverOf(installedClsid) !== installedKeyBefore) {
        installedKeyChanged = serverOf(installedClsid) ?? 'missing'
        spawnSync('reg', ['add', `${clsidKey(installedClsid)}\\LocalServer32`, '/ve', '/d', installedKeyBefore, '/f'], { windowsHide: true, timeout: COMMAND_MS })
      }
    }
  }, TEST_MS)

  test('leaves the dev shortcut and the activator key as they were', () => {
    expect(clsidUsed, 'the click test registered no activator').toBeDefined()
    expect(stillOpen, 'probes that a kill did not end').toEqual([])
    expect(existsSync(DEV_LNK) ? readFileSync(DEV_LNK) : undefined).toEqual(lnkBefore)
    // A key the run made is gone, and the shortcut's key, if it had one, holds its old value.
    if (!keysBefore!.has(clsidUsed!)) expect(serverOf(clsidUsed!)).toBeUndefined()
    if (lnkClsidBefore && keyBefore !== undefined) expect(serverOf(lnkClsidBefore)).toBe(keyBefore)
    // The installed app's activator still names its own exe, and no run changed it on the way.
    expect(installedKeyChanged, `the run changed the installed app's key ${installedClsid}; it was put back`).toBeUndefined()
    if (installedClsid) expect(serverOf(installedClsid)).toBe(installedKeyBefore)
  })
})
