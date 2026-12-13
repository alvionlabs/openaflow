import { spawn, spawnSync, type ChildProcess } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { createServer } from 'node:net'
import { homedir, tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { bundleDesktop } from '../../scripts/bundle-desktop.ts'
import { LOG_FILE } from '../../src/app/shell-log.ts'
import { APP_ID, appIdFor } from '../../src/app/shell-config.ts'

// A click on a toast in the notification center, as Windows makes it: COM by the app's activator CLSID, then
// INotificationActivationCallback.Activate. No toast shows on the desktop. Temp folders only. The probe starts twice,
// so the click goes to a start that found an earlier start's Electron.lnk. At the end the test puts back Electron.lnk
// and its CLSID's key as they were, and deletes only a key the run made. The installed app's key should never
// change; if a run changed it, the test puts it back and fails.
// `pnpm test:electron` runs this after `pnpm build`.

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
/** Whether a registry key exists. The path comes in an env var, never in the script text. Throws when it can't tell. */
const keyExists = (key: string): boolean => {
  const command = 'Test-Path -LiteralPath ("Registry::" + $env:OPENAFLOW_TEST_KEY)'
  const r = spawnSync(POWERSHELL, ['-NoProfile', '-NonInteractive', '-Command', command], { env: { ...process.env, OPENAFLOW_TEST_KEY: key }, encoding: 'utf8', windowsHide: true })
  const out = (r.stdout ?? '').trim()
  if (r.status !== 0 || !['True', 'False'].includes(out)) throw new Error(`can't tell whether ${key} exists: ${out}${r.stderr}`)
  return out === 'True'
}
/**
 * The names of the CLSID keys under HKCU, upper case. A clean machine has no such key until Electron registers its
 * first activator: then the set is empty. Throws when the key exists and can't be listed.
 */
const clsidKeys = (root = 'HKCU\\Software\\Classes\\CLSID'): Set<string> => {
  if (!keyExists(root)) return new Set()
  const r = spawnSync('reg', ['query', root], { encoding: 'utf8', windowsHide: true })
  if (r.status !== 0) throw new Error(`can't list ${root}: ${r.stderr}`)
  return new Set([...r.stdout.matchAll(/\\CLSID\\(\{[0-9A-F-]{36}\})\s*$/gim)].map((m) => m[1]!.toUpperCase()))
}
// The path comes in an env var, never in the script text, so a quote in it can't break the script.
const readProperty = (name: string) =>
  [
    "$ErrorActionPreference = 'Stop'",
    '$p = $env:OPENAFLOW_TEST_LNK',
    '$item = (New-Object -ComObject Shell.Application).NameSpace([IO.Path]::GetDirectoryName($p)).ParseName([IO.Path]::GetFileName($p))',
    "if ($null -eq $item) { throw 'no shortcut' }",
    `$item.ExtendedProperty('${name}')`,
  ].join('; ')
/** A property of a shortcut, '' when it has none. Throws when it can't read the shortcut. */
const shortcutProperty = (lnk: string, name: string): string => {
  const r = spawnSync(POWERSHELL, ['-NoProfile', '-NonInteractive', '-Command', readProperty(name)], { env: { ...process.env, OPENAFLOW_TEST_LNK: lnk }, encoding: 'utf8', windowsHide: true })
  if (r.status !== 0) throw new Error(`can't read ${name} of ${lnk}: ${r.stderr}`)
  return (r.stdout ?? '').trim()
}
/** The AppUserModelID on a shortcut, '' when it has none. */
const shortcutAppId = (lnk: string): string => shortcutProperty(lnk, 'System.AppUserModel.ID')
/** The Start-menu shortcuts, by file name, whose AppUserModelID is the installed app's. An exact match: the dev ID holds it. */
const shortcutsOnAppId = (): string[] => {
  const command = `(New-Object -ComObject Shell.Application).NameSpace($env:OPENAFLOW_TEST_DIR).Items() | Where-Object { $_.ExtendedProperty('System.AppUserModel.ID') -ceq '${APP_ID}' } | ForEach-Object { [IO.Path]::GetFileName($_.Path) }`
  const r = spawnSync(POWERSHELL, ['-NoProfile', '-NonInteractive', '-Command', command], { env: { ...process.env, OPENAFLOW_TEST_DIR: START_MENU }, encoding: 'utf8', windowsHide: true })
  if (r.status !== 0) throw new Error(`can't list the Start-menu shortcuts: ${r.stderr}`)
  return r.stdout.split(/\r?\n/).map((line) => line.trim()).filter((line) => line !== '')
}
/** The toast activator CLSID on a shortcut, or undefined when it has none. Throws when it can't read the shortcut. */
const shortcutClsid = (lnk: string): string | undefined => {
  const out = shortcutProperty(lnk, 'System.AppUserModel.ToastActivatorCLSID')
  if (out === '') return undefined
  if (!/^\{[0-9A-F-]{36}\}$/i.test(out)) throw new Error(`the toast activator CLSID of ${lnk} reads ${out}`)
  return out.toUpperCase()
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
  /** Every CLSID key before the run: only a CLSID that is not here is one the run made, and may be deleted. */
  let keysBefore: Set<string> | undefined
  // The installed app's activator: its key is never deleted or rewritten, and the test checks it stays the same.
  let installedClsid: string | undefined
  let installedKeyBefore: string | undefined
  /** What the installed app's key read after the run, when a run changed it. */
  let installedKeyChanged: string | undefined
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
      const c = spawn(client, [clsid, appIdFor(false), args], { stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true })
      c.stdout!.on('data', (d) => (out += String(d)))
      const timer = setTimeout(() => c.kill(), 20_000)
      c.once('exit', (code) => {
        clearTimeout(timer)
        resolve({ code, out: out.trim() })
      })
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
      // A first start leaves Electron.lnk with its CLSID, if no earlier run did. The run that gets the click starts
      // after it, as after a restart: Electron then takes the shortcut's CLSID a moment after the start.
      const first = await startProbe('first')
      started.push(first.proc)
      const clsidFirst = await first.registered()
      // An unpackaged run's shortcut has its own AppID, so the installed app's toast clicks never go to this exe.
      // Read it here: the cleanup removes a shortcut the run made.
      expect(shortcutAppId(DEV_LNK)).toBe(appIdFor(false))
      expect(shortcutsOnAppId()).toEqual(existsSync(INSTALLED_LNK) ? ['OpenAFlow.lnk'] : [])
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
      // exe, and a dead exe once this checkout is gone, so one the runs made goes. The shortcut's own CLSID
      // counts too: a run that failed before its wait may still have pointed that key at this exe. Only a key that
      // wasn't there before is deleted; the installed app's key is never touched.
      for (const c of new Set([clsidUsed, lnkClsidBefore])) {
        if (c === undefined || c === installedClsid || keysBefore === undefined) continue
        if (!keysBefore.has(c)) spawnSync('reg', ['delete', clsidKey(c), '/f'], { windowsHide: true })
        else if (c === lnkClsidBefore && keyBefore !== undefined) spawnSync('reg', ['add', `${clsidKey(c)}\\LocalServer32`, '/ve', '/d', keyBefore, '/f'], { windowsHide: true })
      }
      if (lnkBefore) writeFileSync(DEV_LNK, lnkBefore)
      else rmSync(DEV_LNK, { force: true })
      // The installed app's key: a run should never change it. If one did, put its value back, so the app's toast
      // clicks keep working, and note it for the cleanup test to fail on.
      if (installedClsid && installedKeyBefore !== undefined && serverOf(installedClsid) !== installedKeyBefore) {
        installedKeyChanged = serverOf(installedClsid) ?? 'missing'
        spawnSync('reg', ['add', `${clsidKey(installedClsid)}\\LocalServer32`, '/ve', '/d', installedKeyBefore, '/f'], { windowsHide: true })
      }
    }
  }, TEST_MS)

  test('leaves the dev shortcut and the activator key as they were', () => {
    expect(clsidUsed, 'the click test registered no activator').toBeDefined()
    expect(existsSync(DEV_LNK) ? readFileSync(DEV_LNK) : undefined).toEqual(lnkBefore)
    // A key the run made is gone, and the shortcut's key, if it had one, holds its old value.
    if (!keysBefore!.has(clsidUsed!)) expect(serverOf(clsidUsed!)).toBeUndefined()
    if (lnkClsidBefore && keyBefore !== undefined) expect(serverOf(lnkClsidBefore)).toBe(keyBefore)
    // The installed app's activator still names its own exe, and no run changed it on the way.
    expect(installedKeyChanged, `the run changed the installed app's key ${installedClsid}; it was put back`).toBeUndefined()
    if (installedClsid) expect(serverOf(installedClsid)).toBe(installedKeyBefore)
  })
})
