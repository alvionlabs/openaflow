// One session's xterm on the page's terminal link (sprint terminal-tab §7): L1's theme and fit, F1's link, resize on
// container change, input to the port, detach on unmount. Glue: what it draws is decided in terminal-tab.ts.
// xterm loads in the effect, so the server render and the tests never load it.

import '@xterm/xterm/css/xterm.css'
import '../../../theme/plain/terminal.css'
import { cva } from 'class-variance-authority'
import { useEffect, useRef, useState } from 'react'
import type { TerminalBridge } from '../../../desktop-bridge.ts'
import { createTerminalLink, type TerminalLink } from '../../../terminal-link.ts'
import { readTerminalLook, watchTerminalLook } from '../../../theme/terminal-theme.ts'
import { savedScreen } from '../../../actions-client.ts'
import { focusMove, screenHandlers, screenUnder, terminalOptions, wantSaved, type Lost } from './terminal-tab.ts'

let pageLink: TerminalLink | undefined

/**
 * The page's one terminal link. A link listens on the window for its port for the page's life, so a second one would
 * take the port's messages from the first.
 */
function linkFor(bridge: TerminalBridge): TerminalLink {
  pageLink ??= createTerminalLink(bridge, window)
  return pageLink
}

/** The size the host takes (2–500 by 1–200); 120 × 30 until the box has a size. */
const sizeOf = (cols: number, rows: number) => ({
  cols: Number.isFinite(cols) && cols >= 2 ? Math.min(cols, 500) : 120,
  rows: Number.isFinite(rows) && rows >= 1 ? Math.min(rows, 200) : 30,
})

// The box has an explicit height, so the fit addon reads a real size. The faded and saved ones are shorter than the
// live one in a narrow column too, so only the live one has a narrow height.
const boxVariants = cva('min-w-0 overflow-hidden rounded-md border bg-card px-4 py-3', {
  variants: {
    screen: {
      live: 'flex h-[clamp(280px,60vh,640px)] @max-sm/main:h-[clamp(220px,50vh,480px)]',
      faded: 'flex h-[clamp(180px,40vh,480px)] opacity-45',
      saved: 'block h-[clamp(180px,40vh,480px)] opacity-45',
    },
    // Beside the flow, it takes the height that is left there.
    beside: { true: '@3xl/main:h-auto @3xl/main:min-h-0 @3xl/main:flex-1' },
  },
})

type Props = {
  /** The session's marker: the host's session id. The caller keys this view by it. */
  id: string
  bridge: TerminalBridge | undefined
  /** False while the session is `starting`: the host may not hold it yet, and an early attach would read as gone. */
  attach: boolean
  /** The session ended or stopped: the last screen, faded, with no input. Nothing at all once the host lacks it. */
  ended: boolean
  /** The lines the view keeps above its screen: the session's own (`HostedSession.scrollback`), else 5,000. */
  scrollback?: number | undefined
  /**
   * Open terminal (or the move after a start) asked for focus: put it in xterm once the view is attached (`focusMove`).
   * `onFocusDone` once the request is taken or dropped (a faded screen, or a terminal that is not available).
   */
  focus?: boolean
  /** Counts the asks: `focus` alone stays true when a new ask comes before the page draws that the last one was taken. */
  asks?: number
  onFocusDone?: () => void
  /** Beside the flow, not in the tab. */
  beside?: boolean
  /** Its box moves: it takes its size, and so the session's screen is drawn again, once the box rests. */
  hold?: boolean
}

export function TerminalView({ id, bridge, attach, ended, scrollback, focus = false, asks = 0, onFocusDone, beside = false, hold = false }: Props) {
  const box = useRef<HTMLDivElement>(null)
  const term = useRef<import('@xterm/xterm').Terminal | undefined>(undefined)
  const handlers = useRef<ReturnType<typeof screenHandlers> | undefined>(undefined)
  const [ready, setReady] = useState(false)
  // `gone`: the host has no such session; `unavailable`: the host can't be used (a later replay brings it back).
  const [lost, setLost] = useState<Lost>(undefined)
  // The stopped session's saved screen, once the host lacks it; asked for once.
  const [saved, setSaved] = useState<string | undefined>(undefined)
  const asked = useRef(false)
  // The attach was sent: keys typed from now on reach the session.
  const [attached, setAttached] = useState(false)
  const endedNow = useRef(ended)
  endedNow.current = ended

  const holds = useRef(hold)
  holds.current = hold
  /** Takes the size of the box, and starts the terminal the first time. */
  const settle = useRef<(() => void) | undefined>(undefined)
  const [rested, setRested] = useState(!hold)
  if (!hold && !rested) setRested(true)

  // The terminal: made once per session, sized to its box, refit on each change of the box.
  useEffect(() => {
    if (!bridge) return
    if (!rested) {
      // Not made during the move, which it would slow down. Its code can load.
      void import('@xterm/xterm')
      void import('@xterm/addon-fit')
      return
    }
    const link = linkFor(bridge)
    let stopped = false
    let stopLook: (() => void) | undefined
    let observer: ResizeObserver | undefined
    let made: import('@xterm/xterm').Terminal | undefined
    void Promise.all([import('@xterm/xterm'), import('@xterm/addon-fit')]).then(async ([{ Terminal }, { FitAddon }]) => {
      const el = box.current
      if (stopped || !el) return
      const look = readTerminalLook(window)
      const t = new Terminal(terminalOptions({ look, scrollback, ended: endedNow.current }))
      made = t
      const fit = new FitAddon()
      t.loadAddon(fit)
      t.open(el)
      stopLook = watchTerminalLook(window, (l) => {
        t.options.theme = l.theme
        t.options.fontFamily = l.fontFamily
        refit()
      })
      t.onData((data) => {
        if (!endedNow.current) link.input(id, data)
      })
      handlers.current = screenHandlers(t, setLost, refit)
      const hostSizes = () => handlers.current?.hostSizes() === true
      t.onResize(({ cols, rows }) => {
        if (!hostSizes()) link.resize(id, cols, rows)
      })
      // A box with no size (closed, or not laid out yet) keeps the last size, and so does one that moves.
      function refit() {
        if (holds.current || el!.clientWidth === 0 || el!.clientHeight === 0) return
        try {
          const size = hostSizes() ? fit.proposeDimensions() : undefined
          if (size === undefined) fit.fit()
          else if (Number.isFinite(size.cols) && Number.isFinite(size.rows)) link.resize(id, size.cols, size.rows)
        } catch {
          // Not laid out yet: the observer fits it once it is.
        }
      }
      // The cell size comes from the font: fit once it has loaded.
      await document.fonts?.ready.catch(() => {})
      if (stopped) return
      const watch = (observer = new ResizeObserver(refit))
      settle.current = () => {
        refit()
        watch.observe(el)
        term.current = t
        setReady(true)
      }
      if (!holds.current) settle.current()
    })
    return () => {
      stopped = true
      observer?.disconnect()
      stopLook?.()
      link.close(id)
      made?.dispose()
      term.current = undefined
      handlers.current = undefined
      settle.current = undefined
    }
  }, [id, bridge, rested])

  useEffect(() => {
    if (!hold) settle.current?.()
  }, [hold])

  // Attach once the terminal has its size: `open` sends `resize`, then `attach`, so the replay comes at this size.
  useEffect(() => {
    const t = term.current
    const on = handlers.current
    if (!bridge || !ready || !attach || !t || !on) return
    const link = linkFor(bridge)
    let stopped = false
    void link
      .open(id, sizeOf(t.cols, t.rows), on)
      .then(() => {
        if (!stopped) setAttached(true)
      })
    // The unmount effect above detaches.
    return () => {
      stopped = true
    }
  }, [id, bridge, ready, attach])

  useEffect(() => {
    if (!focus || hold) return
    const move = focusMove({ attached, ended, lost: lost !== undefined })
    if (move === 'wait') return
    if (move === 'take') term.current?.focus()
    onFocusDone?.()
  }, [focus, asks, hold, attached, ended, lost, onFocusDone])

  useEffect(() => {
    const t = term.current
    if (!t) return
    t.options.disableStdin = ended
    t.options.cursorBlink = !ended
    // The faded last screen draws no cursor, not even xterm's hollow one for an unfocused terminal.
    t.options.cursorInactiveStyle = ended ? 'none' : 'outline'
    if (ended) t.blur()
  }, [ended, ready])

  useEffect(() => {
    if (!wantSaved({ ended, lost }) || asked.current) return
    asked.current = true
    let stopped = false
    void savedScreen(id).then((text) => {
      if (!stopped) setSaved(text)
    })
    return () => {
      stopped = true
      asked.current = false
    }
  }, [id, ended, lost])

  // An ended session the host no longer holds: its saved screen, else the stop bar stands alone.
  const under = screenUnder({ ended, lost, saved })
  const hidden = under.show !== 'terminal'
  return (
    <>
      {under.line !== undefined && (
        <p className="text-sm text-muted-foreground" role="status">
          {under.line}
        </p>
      )}
      {under.show === 'saved' && <SavedScreen text={saved ?? ''} beside={beside} />}
      {/* xterm opens in the inner box: fit measures its element whole, so the padding stays on the outer one. */}
      <div className={boxVariants({ screen: ended ? 'faded' : 'live', beside })} data-slot="term" data-faded={ended ? '' : undefined} hidden={hidden} aria-hidden={ended ? true : undefined}>
        <div ref={box} className="min-h-0 min-w-0 flex-1" />
      </div>
    </>
  )
}

/** A stopped session's saved screen, faded, as text: scrolled to its end, where the session stopped. */
export function SavedScreen({ text, beside = false }: { text: string; beside?: boolean }) {
  const pre = useRef<HTMLPreElement>(null)
  useEffect(() => {
    const el = pre.current
    if (el) el.scrollTop = el.scrollHeight
  }, [text])
  return (
    <div className={boxVariants({ screen: 'saved', beside })} data-slot="term" data-faded="" data-saved="" aria-hidden="true">
      <pre ref={pre} className="h-full overflow-auto font-mono text-[0.8125rem] leading-[1.2] wrap-anywhere whitespace-pre-wrap text-foreground">
        {text}
      </pre>
    </div>
  )
}
