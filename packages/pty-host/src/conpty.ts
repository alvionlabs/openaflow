// What Windows' console (ConPTY) sends after a new size, seen on build 26100: its whole screen for that size, from the
// top. It names no size. Drawn on a terminal of another size, it leaves a line twice, or takes one away.

const HOME = '\x1b[H'
// oxlint-disable-next-line no-control-regex -- it finds escape sequences.
const ESCAPES = /\x1b(?:\[[0-9;?]*[@-~]|\][^\x07\x1b]*(?:\x07|\x1b\\))/g
// oxlint-disable-next-line no-control-regex -- the same.
const RIGHT = /\x1b\[(\d*)C/g
/** One read of the pipe gives 64 KiB at most, so a screen in more characters than this may go on in the next one. */
const ONE_READ = 32_000

/**
 * Where ConPTY's whole screen for `size` starts in `data`, or -1. A program that draws from the top sends the same start,
 * but its frame has too few rows. A row counts as long as it can be: a character that isn't ASCII takes two cells.
 */
export function wholeScreenAt(data: string, size: { cols: number; rows: number }): number {
  const at = data.indexOf(HOME)
  if (at < 0) return -1
  const frame = data.slice(at)
  if (frame.length > ONE_READ) return at
  const lines = frame
    .replace(RIGHT, (_, n: string) => ' '.repeat(Number(n || 1)))
    .replace(ESCAPES, '')
    .replace(/[\u0080-\uffff]/g, '  ')
    .split('\r\n')
  const rows = lines.reduce((sum, line) => sum + Math.max(1, Math.ceil(line.length / size.cols)), 0)
  return rows >= size.rows ? at : -1
}

export type Conpty = { buildNumber: number }

/** The console behind node-pty: ConPTY on Windows, with the build of Windows, which xterm's rules for it need. */
export function conptyOf(platform: NodeJS.Platform, release: string): Conpty | undefined {
  return platform === 'win32' ? { buildNumber: Number(release.split('.')[2]) } : undefined
}
