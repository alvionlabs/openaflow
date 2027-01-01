// What Windows' console (ConPTY) sends after a new size, seen on build 26100: its whole screen for that size, from the
// top. It names no size. Drawn on a terminal of another size, it leaves a line twice, or takes one away. So the session
// (session.ts) must know where that screen starts in the output, and this file finds it.

export type Size = { cols: number; rows: number }
export type Conpty = { buildNumber: number }

/** The console behind node-pty: ConPTY on Windows, with the build of Windows, which xterm's rules for it need. */
export function conptyOf(platform: NodeJS.Platform, release: string): Conpty | undefined {
  return platform === 'win32' ? { buildNumber: Number(release.split('.')[2]) } : undefined
}

const HOME = '\x1b[H'
/** A possible screen longer than this is let go. The largest terminal has 100,000 cells. */
const HELD_MAX = 200_000
/** An escape sequence longer than this is let go, unfinished. */
const SEQUENCE_MAX = 4_096
// oxlint-disable-next-line no-control-regex -- it finds escape sequences.
const UNFINISHED = /\x1b(?:\[[0-?]*[ -/]*|\][^\x07\x1b]*\x1b?|[ -/]*)$/
// oxlint-disable-next-line no-control-regex -- the same.
const TOKEN = /\x1b\[([0-?]*)[ -/]*([@-~])|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b[^[\]]|\r\n|[\r\n]|[^\x1b\r\n]+/gu

/** Where the escape sequence starts that `data` ends in the middle of, or its length. */
function wholeUntil(data: string): number {
  const from = Math.max(0, data.length - SEQUENCE_MAX)
  const at = data.slice(from).search(UNFINISHED)
  return at < 0 ? data.length : from + at
}

/** Characters that take one cell for certain, such as Latin letters, dashes, arrows, and boxes. Any other takes 0 to 2. */
const isNarrow = (code: number) => code < 0x300 || (code >= 0x2010 && code < 0x2028) || (code >= 0x2100 && code < 0x2300) || (code >= 0x2500 && code < 0x2600)

/**
 * Whether a frame, from its `ESC[H`, is the console's whole screen for `size`: it has exactly that many rows. A program's
 * own frame starts the same, but was drawn for the size before, or draws less. `open`: it has too few rows so far.
 * `full`: it has the rows, but no end mark, so more rows can still come.
 */
function judge(frame: string, size: Size): 'screen' | 'other' | 'open' | 'full' {
  // The fewest and the most rows it can take, for characters of unknown width.
  const [least, most] = [{ row: 1, col: 0 }, { row: 1, col: 0 }]
  const put = (at: typeof least, cells: number) => {
    if (at.col + cells > size.cols) {
      at.row++
      at.col = 0
    }
    at.col += cells
  }
  const fits = () => least.row <= size.rows && most.row >= size.rows
  for (const [token, params, final] of frame.slice(HOME.length).matchAll(TOKEN)) {
    if (token === '\r\n' || token === '\n') for (const at of [least, most]) at.row++
    if (token === '\r\n' || token === '\r') for (const at of [least, most]) at.col = 0
    if (final !== undefined) {
      // The screen ends where the cursor goes back to its place or shows again.
      if (final === 'H' || (final === 'h' && params === '?25')) return fits() ? 'screen' : 'other'
      if (final === 'C') {
        for (const at of [least, most]) at.col = Math.min(size.cols, at.col + Number(params || 1))
        // A hidden cursor goes to the right edge instead, and the program's next output can follow in the same frame.
        if (most.col === size.cols && fits()) return 'screen'
      }
    } else if (token >= ' ') {
      for (const char of token) {
        const narrow = isNarrow(char.codePointAt(0)!)
        put(least, narrow ? 1 : 0)
        put(most, narrow ? 1 : 2)
      }
    }
    if (least.row > size.rows) return 'other'
  }
  if (!fits()) return 'open'
  // With a hidden cursor, the screen has no end mark after a last row that fills the width.
  return [least, most].some((at) => at.row === size.rows && at.col === size.cols) ? 'screen' : 'full'
}

export type ConptyReader = {
  /**
   * Takes one read, and gives what can go to the terminal now. With `size`, it looks for the console's screen for it:
   * `screen` starts there, and `before` is the output before it. It holds back a frame that may still become the screen,
   * and always the start of an escape sequence, so a new size never comes in the middle of one.
   */
  read(data: string, size: Size | undefined): { before: string; screen?: string }
  /** Whether it holds back text, not just the start of an escape sequence. */
  holds(): boolean
  /** Lets go of the text it holds, as no more of it came. It is the `screen` if it has its rows. */
  release(size: Size | undefined): { before: string; screen?: string }
  /** Lets go of everything, at the end of the output. */
  end(): string
}

export function createConptyReader(): ConptyReader {
  let held = ''
  /** Holds from `at` on, and gives the rest. */
  const hold = (data: string, at: number) => {
    held = data.slice(at)
    return data.slice(0, at)
  }
  return {
    read(data, size) {
      const all = held + data
      const whole = wholeUntil(all)
      let at = size === undefined ? -1 : all.indexOf(HOME)
      while (size !== undefined && at >= 0) {
        const next = all.indexOf(HOME, at + 1)
        const kind = judge(all.slice(at, next < 0 ? whole : next), size)
        if ((kind === 'open' || kind === 'full') && next < 0 && all.length - at <= HELD_MAX) return { before: hold(all, at) }
        if (kind === 'screen' || kind === 'full') return { before: all.slice(0, at), screen: hold(all, whole).slice(at) }
        at = next
      }
      return { before: hold(all, whole) }
    },
    holds: () => wholeUntil(held) > 0,
    release(size) {
      const text = hold(held, wholeUntil(held))
      return size !== undefined && text.startsWith(HOME) && judge(text, size) === 'full' ? { before: '', screen: text } : { before: text }
    },
    end: () => hold(held, held.length),
  }
}
