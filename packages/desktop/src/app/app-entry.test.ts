import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, test } from 'vitest'
import { syncAppEntry, type AppEntryPlace } from './app-entry.ts'
import { nodeDesktopFileFs } from './desktop-file-fs.ts'
import { IDENTITIES, type AppIdentity } from './shell-config.ts'

// The real fs in a temp folder: links, modes, and renames are the point. The app entry is Linux only.

/** The entry that a user made by hand for Nightly, at the path that Nightly's own entry would have. */
const HAND_MADE = `[Desktop Entry]
Type=Application
Name=OpenAFlow Nightly
Comment=OpenAFlow, packaged from main for daily work
Exec=/home/u/.local/bin/openaflow-nightly
Icon=/home/u/.local/share/icons/openaflow-nightly.png
StartupWMClass=openaflow-nightly
Categories=Development;
Terminal=false
`

describe.skipIf(process.platform === 'win32')('the app entry', () => {
  let root: string
  let data: string
  let logs: string[]
  beforeEach(() => {
    root = realpathSync.native(mkdtempSync(join(tmpdir(), 'openaflow-entry-')))
    data = join(root, 'data')
    logs = []
  })
  afterEach(() => {
    for (const dir of [data, join(data, 'applications')]) if (existsSync(dir)) chmodSync(dir, 0o755)
    rmSync(root, { recursive: true, force: true })
  })

  const entryOf = (app: AppIdentity = IDENTITIES.release) => join(data, 'applications', `${app.fileName}.desktop`)
  /** One start of a packaged app that runs from `image`. The mount folder exists, as at a real start. */
  const start = (image: string, over: Partial<AppEntryPlace> = {}) => {
    const mount = join(root, 'mount')
    mkdirSync(mount, { recursive: true })
    syncAppEntry({
      app: IDENTITIES.release,
      platform: 'linux',
      packaged: true,
      execPath: join(mount, 'openaflow'),
      env: { APPIMAGE: image, APPDIR: mount, XDG_DATA_HOME: data },
      home: join(root, 'home'),
      fs: nodeDesktopFileFs,
      readIcon: () => Buffer.from('icon 1'),
      log: (line) => void logs.push(line),
      ...over,
    })
  }
  const read = (file = entryOf()) => readFileSync(file, 'utf8')
  const valueOf = (key: string, file = entryOf()) =>
    read(file)
      .split('\n')
      .find((l) => l.startsWith(`${key}=`))
      ?.slice(key.length + 1)
  /** Every file under the temp root, with its inode: a rewrite gives a new one. */
  const files = () =>
    readdirSync(root, { recursive: true, withFileTypes: true })
      .filter((e) => !e.isDirectory())
      .map((e) => join(e.parentPath, e.name))
      .map((f) => `${f} ${lstatSync(f).ino}`)
      .sort()

  test('the first start adds an entry and an icon that outlives the mount, and the next one writes nothing', () => {
    start('/apps/openaflow-0.1.0.AppImage')
    expect(valueOf('Exec')).toBe('"/apps/openaflow-0.1.0.AppImage"')
    expect(valueOf('Name')).toBe('OpenAFlow')
    expect(valueOf('StartupWMClass')).toBe('openaflow')
    const icon = valueOf('Icon')!
    expect(dirname(icon)).toBe(join(data, 'openaflow'))
    expect(readFileSync(icon, 'utf8')).toBe('icon 1')
    expect(statSync(entryOf()).mode & 0o777).toBe(0o644)

    const before = files()
    expect(before).toHaveLength(2)
    start('/apps/openaflow-0.1.0.AppImage')
    expect(files()).toEqual(before)
  })

  test("a moved AppImage and a new icon are followed, and the user's edits stay", () => {
    start('/apps/openaflow-0.1.0.AppImage')
    const oldIcon = valueOf('Icon')!
    const edited = `${read().replace('Categories=Development;', 'Categories=Utility;')}NoDisplay=true\n\n[Desktop Action x]\nName=x\nExec="/apps/openaflow-0.1.0.AppImage"\n`
    writeFileSync(entryOf(), edited)
    start('/new/openaflow-0.2.0.AppImage', { readIcon: () => Buffer.from('icon 2') })
    const newIcon = valueOf('Icon')!
    expect(readFileSync(newIcon, 'utf8')).toBe('icon 2')
    // The app's own command and icon, and no other line: not the user's own action.
    const [head, action] = edited.split('\n[Desktop Action x]')
    expect(read()).toBe(`${head!.replaceAll('/apps/openaflow-0.1.0.AppImage', '/new/openaflow-0.2.0.AppImage').replace(oldIcon, newIcon)}\n[Desktop Action x]${action}`)

    // A deleted icon comes back.
    rmSync(newIcon)
    start('/new/openaflow-0.2.0.AppImage', { readIcon: () => Buffer.from('icon 2') })
    expect(readFileSync(newIcon, 'utf8')).toBe('icon 2')

    // A command and an icon that the user put in stay.
    const ours = read()
    for (const command of ['env A=1 "/new/openaflow-0.2.0.AppImage"', '"/home/u/.local/bin/openaflow"']) {
      const custom = ours.replace(/^Exec=.*$/m, `Exec=${command}`).replace(newIcon, '/home/u/mine.png')
      writeFileSync(entryOf(), custom)
      start('/newer/openaflow-0.3.0.AppImage')
      expect(read()).toBe(custom)
    }
    expect(logs.join('\n')).not.toContain('failed')
  })

  test('an entry that the app did not write stays as it is, and no icon is added', () => {
    const nightly = { app: IDENTITIES.nightly }
    const file = entryOf(nightly.app)
    mkdirSync(dirname(file), { recursive: true })
    // A command that the app could have written: only the marker can keep the app away from these.
    const quoted = HAND_MADE.replace(/^Exec=.*$/m, 'Exec="/apps/old.AppImage"\nX-OpenAFlow-Exec="/apps/old.AppImage"')
    const own = `${quoted}X-OpenAFlow-Entry=openaflow-nightly\n`
    for (const text of [
      HAND_MADE,
      quoted,
      '',
      // The marker counts only in the entry's own group, and only with this version's name.
      `${quoted}\n[Other]\nX-OpenAFlow-Entry=openaflow-nightly\n`,
      own.replace('Entry=openaflow-nightly', 'Entry=openaflow'),
      own.replace('X-OpenAFlow', '#X-OpenAFlow'),
    ]) {
      writeFileSync(file, text)
      const before = files()
      start('/apps/openaflow-nightly.AppImage', nightly)
      expect(read(file)).toBe(text)
      expect(files()).toEqual(before)
    }

    // A link is the user's, whatever it points at: a rename would replace it.
    for (const target of [join(root, 'dotfiles.desktop'), join(root, 'gone.desktop')]) {
      rmSync(file)
      if (target.includes('dotfiles')) writeFileSync(target, own)
      symlinkSync(target, file)
      const before = files()
      start('/apps/openaflow-nightly.AppImage', nightly)
      expect(files()).toEqual(before)
      expect(lstatSync(file).isSymbolicLink()).toBe(true)
    }
    expect(readFileSync(join(root, 'dotfiles.desktop'), 'utf8')).toBe(own)
  })

  test("a file at the icon's path that the app did not write stays", () => {
    start('/apps/openaflow.AppImage')
    const icon = valueOf('Icon')!
    rmSync(entryOf())
    writeFileSync(icon, 'mine')
    start('/apps/openaflow.AppImage')
    expect(readFileSync(icon, 'utf8')).toBe('mine')
  })

  test('the release and Nightly each have their own entry and icon', () => {
    start('/apps/openaflow.AppImage')
    const release = files()
    start('/apps/openaflow-nightly.AppImage', { app: IDENTITIES.nightly })
    expect(valueOf('Name', entryOf(IDENTITIES.nightly))).toBe('OpenAFlow Nightly')
    expect(files()).toHaveLength(4)
    expect(files()).toEqual(expect.arrayContaining(release))
    const both = files()
    start('/apps/openaflow.AppImage')
    expect(files()).toEqual(both)
  })

  test('a deleted entry comes back at the next start', () => {
    start('/apps/openaflow.AppImage')
    const text = read()
    rmSync(entryOf())
    start('/apps/openaflow.AppImage')
    expect(read()).toBe(text)
  })

  test('only an app that runs from its own AppImage writes', () => {
    const none = (over: Partial<AppEntryPlace>) => {
      start('/apps/openaflow.AppImage', over)
      expect(existsSync(data)).toBe(false)
    }
    none({ packaged: false })
    none({ platform: 'win32' })
    none({ platform: 'darwin' })
    // linux-unpacked, then linux-unpacked from a terminal inside Nightly's AppImage.
    none({ env: { XDG_DATA_HOME: data } })
    none({ execPath: '/opt/openaflow/openaflow' })
    // A line end in the path could add a key of its own.
    none({ env: { APPIMAGE: '/apps/a\nHidden=true', APPDIR: join(root, 'mount'), XDG_DATA_HOME: data } })
  })

  test('odd characters in the AppImage and data paths', () => {
    const tick = '`'
    data = join(root, 'a b\\c%d$')
    start(`/a b/$x%"q${tick}\\w.AppImage`)
    // Written out by hand. Exec= has quoting, then string escapes, then field codes. Icon= has string escapes only.
    expect(valueOf('Exec')).toBe(String.raw`env "/a b/\\$x%%\\"q\\${tick}\\\\w.AppImage"`)
    expect(valueOf('Icon')).toMatch(/\/a b\\\\c%d\$\/openaflow\/icon-/)
    expect(existsSync(valueOf('Icon')!.replaceAll('\\\\', '\\'))).toBe(true)
    // Its own entry again: later starts follow the moves, with and without a `%`.
    for (const [image, exec] of [
      ['/apps/openaflow.AppImage', '"/apps/openaflow.AppImage"'],
      ['/a%b/x.AppImage', 'env "/a%%b/x.AppImage"'],
      // `env` would take a path with a `=` for a variable, and start nothing.
      ['/a%b=c/x.AppImage', '"/a%%b=c/x.AppImage"'],
    ] as const) {
      start(image)
      expect(valueOf('Exec')).toBe(exec)
    }
  })

  test('with no absolute XDG_DATA_HOME, the entry goes in ~/.local/share', () => {
    data = join(root, 'home', '.local', 'share')
    for (const value of [undefined, '', 'rel/data']) {
      rmSync(join(root, 'home'), { recursive: true, force: true })
      start('/apps/openaflow.AppImage', { env: { APPIMAGE: '/apps/openaflow.AppImage', APPDIR: join(root, 'mount'), XDG_DATA_HOME: value } })
      expect(existsSync(entryOf())).toBe(true)
    }
  })

  test('a failure is logged, never thrown, and leaves no half-written file', () => {
    const failing = (over: Partial<AppEntryPlace['fs']>) => ({ fs: { ...nodeDesktopFileFs, ...over } })
    const denied = () => {
      throw Object.assign(new Error('EACCES'), { code: 'EACCES' })
    }
    start('/apps/openaflow.AppImage', failing({ mkdir: denied }))
    expect(logs).toEqual([expect.stringContaining('EACCES')])
    start('/apps/openaflow.AppImage', failing({ rename: denied }))
    expect(files()).toEqual([])

    start('/apps/openaflow.AppImage')
    const before = files()
    logs = []
    start('/new/openaflow.AppImage', failing({ readFile: denied }))
    start('/new/openaflow.AppImage', failing({ rename: denied }))
    expect(logs).toHaveLength(2)
    expect(files()).toEqual(before)

    // No icon to read: Exec= still follows the AppImage.
    start('/new/openaflow.AppImage', { readIcon: denied })
    expect(valueOf('Exec')).toBe('"/new/openaflow.AppImage"')
    expect(existsSync(valueOf('Icon')!)).toBe(true)
  })
})
