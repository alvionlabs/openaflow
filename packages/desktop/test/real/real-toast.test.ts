import { spawn, spawnSync, type ChildProcess } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { createServer } from 'node:net'
import { homedir, tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { bundleDesktop } from '../../scripts/bundle-desktop.ts'
import { LOG_FILE } from '../../src/app/shell-log.ts'
import { APP_ID } from '../../src/app/shell-config.ts'

// A click on a toast in the notification center, as Windows makes it: COM by the app's activator CLSID, then
// INotificationActivationCallback.Activate. No toast shows on the desktop. Temp folders only. The one registry
// key Electron writes for this run is deleted at the end. `pnpm test:electron` runs this after `pnpm build`.

const here = dirname(fileURLToPath(import.meta.url))
const DESKTOP = join(here, '..', '..')
const SERVER_BUNDLE = join(DESKTOP, '..', 'server', 'dist', 'app', 'server.mjs')
const WINDIR = process.env.SystemRoot ?? 'C:\\Windows'
const CSC = join(WINDIR, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe')
const START_MENU = join(process.env.APPDATA ?? '', 'Microsoft', 'Windows', 'Start Menu', 'Programs')
const BOOT_MS = 60_000
/** Two starts of the probe, and the test's own work. */
const TEST_MS = 2 * BOOT_MS + 120_000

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

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const until = async (what: string, ok: () => boolean, ms: number, extra: () => string) => {
  const end = Date.now() + ms
  while (!ok()) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}\n${extra()}`)
    await sleep(100)
  }
}
const freePort = (): Promise<number> =>
  new Promise((resolve, reject) => {
    const server = createServer()
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address() as { port: number }
      server.close(() => resolve(port))
    })
  })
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
const POWERSHELL = join(WINDIR, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
const mainWindow = (pid: number) => spawnSync(POWERSHELL, ['-NoProfile', '-NonInteractive', '-Command', `(Get-Process -Id ${pid}).MainWindowHandle`], { encoding: 'utf8', windowsHide: true }).stdout.trim()
const INSTALLED_LNK = join(START_MENU, 'OpenAFlow.lnk')
const DEV_LNK = join(START_MENU, 'Electron.lnk')
const stamp = (file: string) => (existsSync(file) ? statSync(file).mtimeMs : 'none')
const clsidKey = (clsid: string) => `HKCU\\Software\\Classes\\CLSID\\${clsid}`
/** The exe a CLSID's local server names, or undefined when the key is missing. */
const serverOf = (clsid: string): string | undefined => {
  const r = spawnSync('reg', ['query', `${clsidKey(clsid)}\\LocalServer32`, '/ve'], { encoding: 'utf8', windowsHide: true })
  return r.status === 0 ? /REG_SZ\s+(.+)/.exec(r.stdout)?.[1]?.trim() : undefined
}
/** The toast activator CLSID on a shortcut, or undefined. */
const shortcutClsid = (lnk: string): string | undefined => {
  const command = `(New-Object -ComObject Shell.Application).NameSpace('${dirname(lnk)}').ParseName('${basename(lnk)}').ExtendedProperty('System.AppUserModel.ToastActivatorCLSID')`
  const out = spawnSync(POWERSHELL, ['-NoProfile', '-NonInteractive', '-Command', command], { encoding: 'utf8', windowsHide: true }).stdout.trim()
  return /^\{[0-9A-F-]{36}\}$/i.test(out) ? out.toUpperCase() : undefined
}

describe.runIf(process.env.OPENAFLOW_REAL_ELECTRON === '1' && process.platform === 'win32')('a toast click from the notification center', () => {
  let tmp: string
  let client: string
  let exe: string
  let text = ''
  // What the run may change outside its temp folder, as it was before: the dev shortcut and its CLSID's key.
  let lnkBefore: Buffer | undefined
  let lnkClsidBefore: string | undefined
  let keyBefore: string | undefined
  let clsidUsed: string | undefined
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
      const c = spawn(client, [clsid, APP_ID, args], { stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true })
      c.stdout!.on('data', (d) => (out += String(d)))
      const timer = setTimeout(() => c.kill(), 20_000)
      c.once('exit', (code) => {
        clearTimeout(timer)
        resolve({ code, out: out.trim() })
      })
    })

  /** One start of the probe, in its own data folder. The temp config and ports are shared. */
  const startProbe = async (name: string) => {
    const env: NodeJS.ProcessEnv = {}
    for (const [k, v] of Object.entries(process.env)) {
      const u = k.toUpperCase()
      if (!u.startsWith('OPENAFLOW_') && !u.startsWith('CLAUDE') && !u.startsWith('ELECTRON_') && !u.startsWith('VITEST') && !['NODE_PATH', 'NODE_OPTIONS'].includes(u)) env[k] = v
    }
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
      await new Promise<void>((resolve) => (proc.exitCode !== null ? resolve() : proc.once('exit', () => resolve())))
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

  test('opens the window on the run, also with the toast long gone', async () => {
    const installedBefore = stamp(INSTALLED_LNK)
    lnkBefore = existsSync(DEV_LNK) ? readFileSync(DEV_LNK) : undefined
    lnkClsidBefore = lnkBefore ? shortcutClsid(DEV_LNK) : undefined
    keyBefore = lnkClsidBefore ? serverOf(lnkClsidBefore) : undefined
    const started: ChildProcess[] = []
    try {
      // A first start leaves Electron.lnk with its CLSID, if no earlier run did. The run that gets the click starts
      // after it, as after a restart: Electron then takes the shortcut's CLSID a moment after the start.
      const first = await startProbe('first')
      started.push(first.proc)
      const clsidFirst = await first.registered()
      await first.quit()

      const shell = await startProbe('second')
      started.push(shell.proc)
      const clsid = await shell.registered()
      expect(clsid).toBe(clsidFirst)

      // An activator registered at the start must leave the normal start alone: the window comes up.
      const pid = shell.proc.pid!
      await until('the window', () => !['', '0'].includes(mainWindow(pid)), 30_000, shell.details)

      // No toast ever showed in this run, as after a restart with old toasts still in the center.
      expect(await activate(clsid, 'openaflow-toast:#/repo%20x/fix-a')).toEqual({ code: 0, out: '' })
      await until('the run from the toast', () => shell.read()?.hashes.includes('#/repo%20x/fix-a') === true, 15_000, shell.details)

      // A toast from a version before this one has no run in it: the window still opens.
      expect(await activate(clsid, '')).toEqual({ code: 0, out: '' })
      await until('the window with no run', () => shell.read()?.hashes.includes(null) === true, 15_000, shell.details)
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
      for (const p of started) if (p.exitCode === null) p.kill()
      // Put back what the runs changed: the key of the CLSID they used, and Electron.lnk, which they point at this
      // exe. Two shortcuts with one AppID would confuse Windows, so one the runs made goes. The shortcut's own CLSID
      // counts too: a run that failed before its wait may still have pointed that key at this exe.
      for (const c of new Set([clsidUsed, lnkClsidBefore])) {
        if (c === undefined) continue
        if (c === lnkClsidBefore && keyBefore !== undefined) spawnSync('reg', ['add', `${clsidKey(c)}\\LocalServer32`, '/ve', '/d', keyBefore, '/f'], { windowsHide: true })
        else spawnSync('reg', ['delete', clsidKey(c), '/f'], { windowsHide: true })
      }
      if (lnkBefore) writeFileSync(DEV_LNK, lnkBefore)
      else rmSync(DEV_LNK, { force: true })
    }
  }, TEST_MS)

  test('leaves the dev shortcut and the activator key as they were', () => {
    expect(clsidUsed, 'the click test registered no activator').toBeDefined()
    expect(existsSync(DEV_LNK) ? readFileSync(DEV_LNK) : undefined).toEqual(lnkBefore)
    expect(serverOf(clsidUsed!)).toBe(clsidUsed === lnkClsidBefore ? keyBefore : undefined)
  })
})
