// The app's own entry in the Linux app menu, with its icon. An AppImage installs nothing, so the app adds both when it
// starts, and points them at the AppImage that it runs from. The file's name is the window's app ID, so the desktop links
// the window to the icon. A user can have an entry of their own at that path: only the marker says that a file is the app's.

import { createHash } from 'node:crypto'
import { absolute, execValue, join, replaceFile, type DesktopFileFs, type Env } from './desktop-file.ts'
import { ownAppImage } from './own-appimage.ts'
import type { AppIdentity } from './shell-config.ts'

/** Its value is the version's `fileName`. A user who removes the line makes the entry theirs. */
const MARKER = 'X-OpenAFlow-Entry'
/** The `Exec=` value that the app wrote last. Another value in `Exec=` is the user's own command. */
const WROTE = 'X-OpenAFlow-Exec'

export type AppEntryFs = DesktopFileFs & {
  /** What is at the path itself: a link, a dangling one too, is `other`. Throws when it can't be told. */
  kind(path: string): 'missing' | 'file' | 'other'
}

export type AppEntryPlace = {
  app: Pick<AppIdentity, 'name' | 'fileName'>
  platform: NodeJS.Platform
  packaged: boolean
  execPath: string
  env: Env
  home: string
  fs: AppEntryFs
  /** The PNG inside the package. */
  readIcon(): Uint8Array
  log(message: string): void
}

/** The value of a string key, such as `Icon=`. Unlike `Exec=`, it has no quotes and no field codes. */
const stringValue = (text: string) => text.replaceAll('\\', '\\\\')

/** The index and value of a key's line in the `[Desktop Entry]` group: a group after it, such as an action, has its own keys. */
function keyLine(lines: readonly string[], key: string): { at: number; value: string } | undefined {
  const from = lines.findIndex((l) => l.trim() === '[Desktop Entry]')
  if (from < 0) return undefined
  const next = lines.findIndex((l, i) => i > from && l.startsWith('['))
  const at = lines.findIndex((l, i) => i > from && (next < 0 || i < next) && l.includes('=') && l.slice(0, l.indexOf('=')).trim() === key)
  return at < 0 ? undefined : { at, value: lines[at]!.slice(lines[at]!.indexOf('=') + 1).trim() }
}

/**
 * The `Exec=` value for this AppImage. GLib, and so GNOME, looks for the program before it reads `%%`, and refuses the
 * entry when no such file is there. With `nice` first, it finds `nice`, which starts the AppImage at the same priority.
 * Not `env`: it takes a word with a `=` for a variable.
 */
function commandFor(image: string): string {
  const quoted = execValue(image, [])
  return image.includes('%') ? `nice -n 0 ${quoted}` : quoted
}

/**
 * At every start: adds the entry and the icon, or points the app's own entry at this AppImage. Nothing to change: no
 * write. It leaves any file that the app did not write. Never throws: a failure is logged.
 */
export function syncAppEntry(o: AppEntryPlace): void {
  if (o.platform !== 'linux' || !o.packaged) return
  const image = ownAppImage({ env: o.env, execPath: o.execPath, realPath: (path) => o.fs.realPath(path) })
  if (image === undefined) return
  const attempt = <T>(what: string, run: () => T): T | undefined => {
    try {
      return run()
    } catch (err) {
      o.log(`openaflow desktop: ${what} failed: ${err instanceof Error ? err.message : String(err)}`)
      return undefined
    }
  }
  attempt('updating the app entry', () => {
    const { fileName } = o.app
    const data = absolute(o.env.XDG_DATA_HOME) ?? join(o.home, '.local/share')
    // Such a character could end the line and add a key.
    if (/\p{Cc}/u.test(image + data)) throw new Error('a path has a control character')
    const dir = join(data, 'applications')
    const name = `${fileName}.desktop`
    const file = join(dir, name)
    const kind = o.fs.kind(file)
    if (kind === 'other') return
    const old = kind === 'file' ? o.fs.readFile(file) : undefined
    const lines = old?.split('\n') ?? []
    if (old !== undefined && keyLine(lines, MARKER)?.value !== fileName) return

    /** The icon's path. Its name holds the picture's hash, so a file that is there needs no write, and a new picture never replaces one. */
    const placeIcon = (): string => {
      const icon = o.readIcon()
      const iconDir = join(data, fileName)
      const iconName = `icon-${createHash('sha256').update(icon).digest('hex').slice(0, 16)}.png`
      if (o.fs.kind(join(iconDir, iconName)) === 'missing') replaceFile(o.fs, iconDir, iconName, icon)
      return stringValue(join(iconDir, iconName))
    }

    const exec = commandFor(image)
    if (old === undefined) {
      const keys = ['Type=Application', `Name=${o.app.name}`, `Exec=${exec}`, `Icon=${placeIcon()}`, `StartupWMClass=${fileName}`, 'Categories=Development;', 'Terminal=false', `${MARKER}=${fileName}`, `${WROTE}=${exec}`]
      replaceFile(o.fs, dir, name, ['[Desktop Entry]', ...keys, ''].join('\n'))
      o.log(`openaflow desktop: added the app entry ${file}`)
      return
    }
    // A command or an icon that the user put in stays: only what the app wrote follows the AppImage.
    const execLine = keyLine(lines, 'Exec')
    const wrote = keyLine(lines, WROTE)
    if (execLine && wrote && execLine.value === wrote.value) {
      lines[execLine.at] = `Exec=${exec}`
      lines[wrote.at] = `${WROTE}=${exec}`
    }
    const iconLine = keyLine(lines, 'Icon')
    if (iconLine && new RegExp(`/${fileName}/icon-[0-9a-f]{16}\\.png$`).test(iconLine.value)) {
      const icon = attempt("updating the app entry's icon", placeIcon)
      if (icon !== undefined) lines[iconLine.at] = `Icon=${icon}`
    }
    const text = lines.join('\n')
    if (text === old) return
    replaceFile(o.fs, dir, name, text)
    o.log(`openaflow desktop: the app entry now starts ${image}`)
  })
}
