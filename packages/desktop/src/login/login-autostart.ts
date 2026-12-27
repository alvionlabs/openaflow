// Open at login on Linux: Electron's login item API does nothing there, so the app writes an XDG autostart file.
// No `node:` import: the fs comes in, so the tests use a fake and the sandboxed preload may import login-item.ts.
// Paths are POSIX strings. The rules are in .openaflow/workflows/claude-pod/state/sprints/archive/settings.md §7.

import { absolute, execValue, isMissing, join, ownProgram, replaceFile, type DesktopFileFs, type Env } from '../app/desktop-file.ts'

type AppFile = { name: string; fileName: string }

/** Each version of the app has its own entry, so one never turns off or repairs another's. */
export const autostartFile = (app: AppFile): string => `${app.fileName}.desktop`

/** `OPENAFLOW_AUTOSTART_DIR`, else `$XDG_CONFIG_HOME/autostart`, else `~/.config/autostart`. A relative value is skipped. */
export function autostartDir(env: Env, home: string): string {
  const own = absolute(env.OPENAFLOW_AUTOSTART_DIR)
  if (own !== undefined) return own
  const config = absolute(env.XDG_CONFIG_HOME)
  return join(config ?? join(home, '.config'), 'autostart')
}

export const desktopEntry = (name: string, exec: string): string =>
  ['[Desktop Entry]', 'Type=Application', `Name=${name}`, `Exec=${exec}`, 'X-GNOME-Autostart-enabled=true', ''].join('\n')

/** A key's value, with the spaces around `=` allowed by the spec, or undefined. */
const keyIs = (line: string, key: string, value: string) => {
  const at = line.indexOf('=')
  return at > 0 && line.slice(0, at).trim() === key && line.slice(at + 1).trim() === value
}

const turnedOff = (lines: readonly string[]) => lines.some((l) => keyIs(l, 'Hidden', 'true') || keyIs(l, 'X-GNOME-Autostart-enabled', 'false'))

export function createAutostart(o: { app: AppFile; fs: DesktopFileFs; dir: string; program: string; args: readonly string[] }) {
  const fileName = autostartFile(o.app)
  const file = join(o.dir, fileName)
  const exec = execValue(o.program, o.args)
  const save = (text: string) => replaceFile(o.fs, o.dir, fileName, text)
  /** The file's text, or undefined for no file. Any other read error throws. */
  const read = (): string | undefined => {
    try {
      return o.fs.readFile(file)
    } catch (err) {
      if (isMissing(err)) return undefined
      throw err
    }
  }
  return {
    /** On only for the app's own `Exec=` line, not hidden and not turned off. A read error other than no file throws. */
    isOn(): boolean {
      const text = read()
      if (text === undefined) return false
      const lines = text.split(/\r?\n/)
      return lines.includes(`Exec=${exec}`) && !turnedOff(lines)
    },
    /** Writes or deletes the file. Throws when that fails; no file to delete is fine. */
    write(on: boolean): void {
      if (!on) {
        try {
          o.fs.remove(file)
        } catch (err) {
          if (!isMissing(err)) throw err
        }
        return
      }
      save(desktopEntry(o.app.name, exec))
    },
    /**
     * Points an on entry of the app's own at this program, when it names another one: an update moves the AppImage.
     * Own: a `Name=` line with the app's name and one `Exec=` line, of one absolute program and these args. A missing, turned-off,
     * or foreign file stays as it is. Answers the old program when it rewrote. Throws when the read or the write fails.
     */
    repair(): string | undefined {
      const text = read()
      if (text === undefined) return undefined
      const parts = text.split(/(\r?\n)/)
      const lines = parts.filter((_, i) => i % 2 === 0)
      if (lines.includes(`Exec=${exec}`) || turnedOff(lines) || !lines.includes(`Name=${o.app.name}`)) return undefined
      const execAt = parts.flatMap((l, i) => (i % 2 === 0 && l.slice(0, Math.max(l.indexOf('='), 0)).trim() === 'Exec' ? [i] : []))
      if (execAt.length !== 1) return undefined
      const at = execAt[0]!
      const line = parts[at]!
      const old = line.startsWith('Exec=') ? ownProgram(line.slice('Exec='.length), o.args) : undefined
      if (old === undefined) return undefined
      parts[at] = `Exec=${exec}`
      save(parts.join(''))
      return old
    },
  }
}
