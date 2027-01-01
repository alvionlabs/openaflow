// One session's terminal side: the headless terminal that keeps its screen, and the window ports attached to it.
// service.ts owns the pty's life (start, pid, exit to main); this file owns what each window sees. The rules are in
// .openaflow/workflows/claude-pod/state/sprints/archive/host-core.md (§4); the typing log and the app's sends are in .openaflow/workflows/claude-pod/state/sprints/archive/card-actions.md (§5, §6).
//
// Order: the headless terminal parses writes in order and runs each write's callback after it parses that chunk.
// So live data goes to the ports from the write callback, and an attach adds its port from the callback of an empty
// write. A chunk written before the attach is in the replay; a chunk written after it is sent live. Each chunk
// reaches the port once, in order.

import { SerializeAddon } from '@xterm/addon-serialize'
import { Terminal } from '@xterm/headless'
import { DEAD_PORT_MS, ENTER_GAP_MS, FLOW, HOLD_MS, ROWS, SEND_TEXT, sizeOk, type HostToWindow, type InputError, type Key } from './protocol.ts'
import { createConptyReader, type Conpty, type Size } from './conpty.ts'
import { createTypingLog } from './typing-log.ts'

/** The parts of a node-pty process that a session uses. Each may throw once the process has ended. */
export type SessionPty = { write(data: string): void; resize(cols: number, rows: number): void; pause(): void; resume(): void }

/** The shape of Electron's MessagePortMain that the host uses. */
export type WindowPort = {
  on(event: 'message', fn: (e: { data: unknown }) => void): unknown
  on(event: 'close', fn: () => void): unknown
  start(): void
  postMessage(message: unknown): void
}

/** One window's port, as the sessions see it. */
export type WindowLink = {
  post(m: HostToWindow): void
  onClose(fn: () => void): () => void
  /** When the port last sent a message, or was linked. */
  heardAt(): number
  /** Called on each message from the port, before it is handled, with when the port spoke before this message. */
  onHeard(fn: (before: number) => void): () => void
}

export type Session = {
  /** Output from the pty. Output after `ended` is dropped. */
  output(data: string): void
  /** The pty ended. Each attached port gets `exit` after the data before it. */
  ended(exitCode: number): void
  attach(link: WindowLink): void
  detach(link: WindowLink): void
  ack(link: WindowLink, chars: number): void
  /** The user's input. Waits while a send holds it. Ignored after the pty ends. */
  input(data: string): void
  /** The user's keys so far, held ones not included. `undefined` after the pty ends. */
  keys(): { keys: Key[]; seq: number } | undefined
  /** Types one of the app's texts, with no Enter, and holds the user's input for `HOLD_MS` at most. */
  type(text: unknown, seq: unknown): InputError | undefined
  /** Presses Enter once; the held input follows after `ENTER_GAP_MS`. */
  enter(): InputError | undefined
  /** Ends the hold with no Enter. */
  release(): InputError | undefined
  /** `bad resize` outside 2–500 by 1–200. Ignored after the pty ends. */
  resize(cols: number, rows: number): 'bad resize' | undefined
  /** The screen and scrollback as plain lines, after every chunk written so far. */
  snapshot(fn: (text: string | null) => void): void
  dispose(): void
}

/** Wraps a window port. Call it once per port; it starts the port, as Electron's ports need. */
export function linkPort(port: WindowPort, onMessage: (data: unknown) => void): WindowLink {
  const closeFns = new Set<() => void>()
  const heardFns = new Set<(before: number) => void>()
  let closed = false
  let heardAt = Date.now()
  port.on('message', (e) => {
    const before = heardAt
    heardAt = Date.now()
    // oxlint-disable-next-line unicorn/no-useless-spread -- a snapshot: a listener may add or remove listeners while this runs.
    for (const fn of [...heardFns]) fn(before)
    onMessage(e?.data)
  })
  port.on('close', () => {
    closed = true
    // oxlint-disable-next-line unicorn/no-useless-spread -- a snapshot: a listener may add or remove listeners while this runs.
    for (const fn of [...closeFns]) fn()
    closeFns.clear()
    heardFns.clear()
  })
  port.start()
  return {
    post(m) {
      if (closed) return
      try {
        port.postMessage(m)
      } catch {
        // A port that closed under us: its close event detaches it.
      }
    },
    onClose(fn) {
      if (closed) {
        fn()
        return () => {}
      }
      closeFns.add(fn)
      return () => closeFns.delete(fn)
    },
    heardAt: () => heardAt,
    onHeard(fn) {
      heardFns.add(fn)
      return () => heardFns.delete(fn)
    },
  }
}

/** The screen and the scrollback as plain lines: wrapped rows joined, each line right-trimmed, no blank lines at the end. */
export function plainText(term: Terminal): string {
  const buffer = term.buffer.active
  const lines: string[] = []
  for (let y = 0; y < buffer.length; y++) {
    const line = buffer.getLine(y)
    if (line === undefined) continue
    const next = buffer.getLine(y + 1)
    // A row that wraps keeps its end, up to the width: by cells, as one character can take two of them. A wide
    // character that does not fit leaves the last cell empty, and that cell is not part of the line.
    const gap = next?.isWrapped === true && next.getCell(0)?.getWidth() === 2 && line.getCell(term.cols - 1)?.getChars() === ''
    const text = next?.isWrapped ? line.translateToString(false, 0, gap ? term.cols - 1 : term.cols) : line.translateToString(true)
    if (line.isWrapped && lines.length > 0) lines[lines.length - 1] += text
    else lines.push(text)
  }
  while (lines.length > 0 && lines.at(-1) === '') lines.pop()
  return lines.map((l) => l.trimEnd()).join('\n')
}

/** How long a new size waits for ConPTY's screen. It came within 0.2 s in 870 of 870 sizes. */
const REPAINT_MS = 1_000
/** How long text that may be the start of that screen is held back. The parts of one screen come right after each other. */
const HELD_MS = 100

const quietly = (fn: () => void) => {
  try {
    fn()
  } catch {
    // The pty has ended: its exit comes, or came, on its own.
  }
}

/** `conpty`: the pty is Windows' console. Its terminals take a new size only when its screen for that size comes (conpty.ts). */
export function createSession(o: { id: string; pty: SessionPty; cols: number; rows: number; scrollback: number; conpty?: Conpty | undefined }): Session {
  const { id, pty, conpty } = o
  const windowsPty = conpty && ({ backend: 'conpty', ...conpty } as const)
  const term = new Terminal({ cols: o.cols, rows: o.rows, scrollback: o.scrollback, allowProposedApi: true, ...(windowsPty && { windowsPty }) })
  const serializer = new SerializeAddon()
  term.loadAddon(serializer)

  /**
   * `dead`: the port sent nothing, the page's beat included, for `DEAD_PORT_MS`, so at any count it no longer pauses
   * the pty or holds a resume. Its next message counts it again from 0.
   */
  type Attached = { unacked: number; off(): void; dead: boolean }
  /** Ports that get live data, with the characters they have not acked. */
  const live = new Map<WindowLink, Attached>()
  /** Ports waiting for their replay. A newer attach or a detach replaces or drops the token. */
  const pending = new Map<WindowLink, { off(): void }>()
  let ended = false
  /** Set once the parser reaches the exit: every chunk before it has gone out. */
  let exitCode: number | undefined
  let disposed = false
  let paused = false
  /** While paused: the moment the next port that holds the resume goes dead. */
  let deadTimer: ReturnType<typeof setTimeout> | undefined

  // ConPTY only. It takes one size at a time, and `waiting` is true until its screen for that size comes. So a screen for
  // one size never meets a terminal that already has the next one.
  const reader = conpty && createConptyReader()
  let size: Size = { cols: o.cols, rows: o.rows }
  let wanted = size
  let waiting = false
  let sizeTimer: ReturnType<typeof setTimeout> | undefined
  let heldTimer: ReturnType<typeof setTimeout> | undefined
  /**
   * With a hidden cursor, ConPTY leaves it at the end of its last row, also when that row is empty. A terminal that gets
   * fewer rows keeps its cursor in view, so it would scroll the text away, and ConPTY shows that text again. So
   * `takeSize` first moves such a cursor up to the text, and nowhere else: these moves run only while `lift` is set.
   */
  let lift: 'to text' | 'no' | undefined
  const isEmptyRow = () => term.buffer.active.getLine(term.buffer.active.baseY + term.buffer.active.cursorY)?.translateToString(true) === ''
  if (conpty !== undefined) term.parser.registerCsiHandler({ final: 'A' }, () => lift === 'no' || (lift === 'to text' && !isEmptyRow()))

  const typing = createTypingLog()
  /**
   * While a send holds the user's input: what came since, in order. `until`: also right after a sleep, when the timer
   * is late. `entered`: the Enter went out, and only the gap after it is left.
   */
  let hold: { chunks: string[]; until: number; entered: boolean; timer: ReturnType<typeof setTimeout> } | undefined

  const write = (data: string) => {
    typing.note(data)
    quietly(() => pty.write(data))
  }
  /** False when the pty takes no more input. */
  const typed = (data: string) => {
    try {
      pty.write(data)
      return true
    } catch {
      return false
    }
  }
  const dropHold = () => {
    clearTimeout(hold?.timer)
    hold = undefined
  }
  /** Ends the hold and writes what it held. With no Enter the app's word stays in the box, so it counts as typed. */
  const endHold = () => {
    if (hold === undefined) return
    const { chunks, entered } = hold
    dropHold()
    if (!entered) typing.noteText()
    for (const data of chunks) write(data)
  }
  /** Why no hold can end now, if so. A hold past its time ends here, as `release` does. */
  const notHeld = (): InputError | undefined => {
    if (ended || disposed) return 'no session'
    if (hold?.entered === false && Date.now() >= hold.until) endHold()
    return hold?.entered === false ? undefined : 'not held'
  }

  const deadAt = (link: WindowLink) => link.heardAt() + DEAD_PORT_MS

  const balance = () => {
    clearTimeout(deadTimer)
    deadTimer = undefined
    if (ended || disposed) return
    const now = Date.now()
    for (const [link, a] of live) if (now >= deadAt(link)) a.dead = true
    const counted = [...live].filter(([, a]) => !a.dead)
    const counts = counted.map(([, a]) => a.unacked)
    if (!paused && counts.some((n) => n > FLOW.pauseAbove)) {
      paused = true
      stopWaits()
      quietly(() => pty.pause())
    } else if (paused && counts.every((n) => n < FLOW.resumeBelow)) {
      paused = false
      quietly(() => pty.resume())
      startWaits()
    }
    if (!paused) return
    const next = Math.min(...counted.filter(([, a]) => a.unacked >= FLOW.resumeBelow).map(([link]) => deadAt(link)))
    if (Number.isFinite(next)) deadTimer = setTimeout(balance, Math.max(0, next - now))
  }

  const drop = (link: WindowLink) => {
    pending.get(link)?.off()
    pending.delete(link)
    live.get(link)?.off()
    live.delete(link)
  }

  const detach = (link: WindowLink) => {
    drop(link)
    balance()
  }

  const show = (data: string) => {
    if (data === '') return
    term.write(data, () => {
      if (disposed) return
      for (const [link, a] of live) {
        link.post({ type: 'data', id, data })
        a.unacked += data.length
      }
      balance()
    })
  }

  /** Both waits are for output, so they stop while the pty is paused, and start again after it. */
  const stopWaits = () => {
    clearTimeout(sizeTimer)
    clearTimeout(heldTimer)
    sizeTimer = heldTimer = undefined
  }
  const startWaits = () => {
    if (paused || ended || disposed) return
    if (waiting) sizeTimer ??= setTimeout(takeSize, REPAINT_MS)
    if (reader?.holds()) heldTimer ??= setTimeout(showHeld, HELD_MS)
  }
  const showHeld = () => {
    heldTimer = undefined
    if (reader !== undefined) showFound(reader.release(waiting ? size : undefined))
  }

  /** Gives ConPTY a size. The terminals keep theirs until its screen for the new one comes (`takeSize`). */
  const giveSize = (to: Size) => {
    size = to
    waiting = true
    quietly(() => pty.resize(to.cols, to.rows))
    startWaits()
  }

  /** The terminals take ConPTY's new size, after the output before it and before the output after it. */
  const takeSize = () => {
    waiting = false
    stopWaits()
    const { cols, rows } = size
    term.write('', () => (lift = term.buffer.active.cursorX === term.cols - 1 ? 'to text' : 'no'))
    term.write('\x1b[A'.repeat(ROWS.max), () => {
      lift = undefined
      if (disposed) return
      const row = term.buffer.active.cursorY + 1
      term.resize(cols, rows)
      for (const link of live.keys()) link.post({ type: 'size', id, cols, rows, row })
    })
    if (wanted.cols !== cols || wanted.rows !== rows) giveSize(wanted)
    startWaits()
  }

  const showFound = ({ before, screen }: { before: string; screen?: string }) => {
    show(before)
    if (screen === undefined) return
    takeSize()
    show(screen)
  }

  return {
    output(data) {
      if (ended || disposed) return
      if (reader === undefined) return show(data)
      showFound(reader.read(data, waiting ? size : undefined))
      if (!reader.holds()) {
        clearTimeout(heldTimer)
        heldTimer = undefined
      }
      startWaits()
    },

    ended(code) {
      if (ended || disposed) return
      ended = true
      dropHold()
      stopWaits()
      if (reader !== undefined) show(reader.end())
      clearTimeout(deadTimer)
      term.write('', () => {
        if (disposed) return
        exitCode = code
        for (const link of live.keys()) link.post({ type: 'exit', id, exitCode: code })
        for (const a of live.values()) a.off()
        live.clear()
      })
    },

    attach(link) {
      if (disposed) return
      drop(link)
      const token = { off: link.onClose(() => detach(link)) }
      pending.set(link, token)
      balance()
      term.write('', () => {
        if (disposed || pending.get(link) !== token) return
        pending.delete(link)
        link.post({ type: 'replay', id, data: serializer.serialize(), ...(windowsPty && { cols: term.cols, rows: term.rows, windowsPty }) })
        if (exitCode !== undefined) {
          token.off()
          link.post({ type: 'exit', id, exitCode })
          return
        }
        const offHeard = link.onHeard((before) => {
          const a = live.get(link)
          // Dead also when no check ran during the silence: a session that is not paused has no timer.
          if (a === undefined || (!a.dead && Date.now() - before < DEAD_PORT_MS)) return
          a.dead = false
          a.unacked = 0
          balance()
        })
        live.set(link, {
          unacked: 0,
          dead: false,
          off: () => {
            token.off()
            offHeard()
          },
        })
      })
    },

    detach,

    ack(link, chars) {
      const a = live.get(link)
      if (a === undefined) return
      a.unacked = Math.max(0, a.unacked - chars)
      balance()
    },

    input(data) {
      if (ended || disposed) return
      if (hold !== undefined) hold.chunks.push(data)
      else write(data)
    },

    keys: () => (ended || disposed ? undefined : { keys: typing.keys(), seq: typing.seq() }),

    type(text, seq) {
      if (ended || disposed) return 'no session'
      if (typeof text !== 'string' || !SEND_TEXT.test(text)) return 'bad text'
      if (hold !== undefined) return 'busy'
      if (seq !== typing.seq()) return 'typed'
      if (!typed(text)) return 'no session'
      hold = { chunks: [], until: Date.now() + HOLD_MS, entered: false, timer: setTimeout(endHold, HOLD_MS) }
      return undefined
    },

    enter() {
      const error = notHeld()
      if (error !== undefined || hold === undefined) return error
      if (!typed('\r')) {
        endHold()
        return 'no session'
      }
      hold.entered = true
      clearTimeout(hold.timer)
      hold.timer = setTimeout(endHold, ENTER_GAP_MS)
      return undefined
    },

    release() {
      const error = notHeld()
      if (error === undefined) endHold()
      return error
    },

    resize(cols, rows) {
      if (!sizeOk(cols, rows)) return 'bad resize'
      if (ended || disposed) return undefined
      if (conpty === undefined) {
        quietly(() => pty.resize(cols, rows))
        term.resize(cols, rows)
        return undefined
      }
      wanted = { cols, rows }
      if (!waiting && (cols !== size.cols || rows !== size.rows)) giveSize(wanted)
      return undefined
    },

    snapshot(fn) {
      if (disposed) return fn(null)
      const answer = () => (disposed ? fn(null) : term.write('', () => fn(disposed ? null : plainText(term))))
      // Held text goes out within that time, except while the pty is paused: then the answer lacks it.
      if (reader?.holds()) setTimeout(answer, HELD_MS)
      else answer()
    },

    dispose() {
      if (disposed) return
      disposed = true
      dropHold()
      stopWaits()
      clearTimeout(deadTimer)
      for (const link of [...pending.keys(), ...live.keys()]) drop(link)
      term.dispose()
    },
  }
}
