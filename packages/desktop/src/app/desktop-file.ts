// What the app's own `.desktop` files share: the autostart entry (login-autostart.ts) and the app entry (app-entry.ts).
// No `node:` import: the sandboxed preload imports login-item.ts. Paths are POSIX strings.

/** The calls the app's `.desktop` files need. `readFile` and `remove` throw an error with `code: 'ENOENT'` for no file. */
export type DesktopFileFs = {
  readFile(path: string): string
  /** Makes the folder and its parents. */
  mkdir(path: string): void
  writeFile(path: string, data: string | Uint8Array, mode: number): void
  rename(from: string, to: string): void
  remove(path: string): void
  /** The path with its links followed. Throws for a missing path. */
  realPath(path: string): string
}

export type Env = Record<string, string | undefined>

/** The path with no `/` at its end, or undefined for a relative or missing one, which the XDG spec says to skip. */
export const absolute = (value: string | undefined): string | undefined => (value !== undefined && value.startsWith('/') ? value.replace(/\/+$/, '') || '/' : undefined)
export const join = (dir: string, name: string) => (dir.endsWith('/') ? `${dir}${name}` : `${dir}/${name}`)

export const isMissing = (err: unknown) => (err as { code?: unknown } | null)?.code === 'ENOENT'

/** One word in double quotes, escaped for the Exec key, then for a desktop-entry string, then for field codes. */
const execWord = (word: string) => `"${word.replace(/["`$\\]/g, '\\$&')}"`.replaceAll('\\', '\\\\').replaceAll('%', '%%')

/** The value of the `Exec=` key: the program, then the args, each quoted. */
export const execValue = (program: string, args: readonly string[]): string => [program, ...args].map(execWord).join(' ')

/** The program of an `Exec=` value written by execValue with these args, or undefined: one absolute word that
 * execWord gives back unchanged, then exactly the args. */
export function ownProgram(value: string, args: readonly string[]): string | undefined {
  const tail = args.map((arg) => ` ${execWord(arg)}`).join('')
  if (!value.endsWith(tail)) return undefined
  const word = value.slice(0, value.length - tail.length)
  const unstring = word.replaceAll('%%', '%').replace(/\\\\/g, '\\')
  if (!/^".*"$/s.test(unstring)) return undefined
  const program = unstring.slice(1, -1).replace(/\\(.)/gs, '$1')
  return program.startsWith('/') && execWord(program) === word ? program : undefined
}

/** Writes `<dir>/<name>` through a temp file beside it, then a rename. Makes the folder. Throws when any of that fails. */
export function replaceFile(fs: DesktopFileFs, dir: string, name: string, data: string | Uint8Array): void {
  fs.mkdir(dir)
  // Not `.desktop`, so a desktop that watches the folder never reads a half-written entry.
  const temp = join(dir, `.${name}.${Date.now()}.${Math.random().toString(36).slice(2)}.tmp`)
  try {
    fs.writeFile(temp, data, 0o644)
    fs.rename(temp, join(dir, name))
  } catch (err) {
    try {
      fs.remove(temp)
    } catch {
      // Not written, or gone.
    }
    throw err
  }
}
