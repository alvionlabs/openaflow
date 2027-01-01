import { Terminal } from '@xterm/headless'
import { afterEach, describe, expect, test, vi } from 'vitest'
import { conptyOf } from './conpty.ts'
import { DEAD_PORT_MS, FLOW, HIDDEN_BEAT_GAP_MS, PAGE_BEAT_MS, type HostToWindow } from './protocol.ts'
import { createSession, linkPort, plainText, type SessionPty, type WindowPort } from './session.ts'

// A session with a fake pty and the real headless terminal: the parser's order is what these tests are about.

function fakePty() {
  const calls: string[] = []
  const pty: SessionPty & { calls: string[]; written: string[] } = {
    calls,
    written: [],
    write: (data) => void pty.written.push(data),
    resize: (cols, rows) => void calls.push(`resize ${cols}x${rows}`),
    pause: () => void calls.push('pause'),
    resume: () => void calls.push('resume'),
  }
  return pty
}

/** A stand-in for Electron's MessagePortMain. */
function fakePort() {
  const on: { message: ((e: { data: unknown }) => void)[]; close: (() => void)[] } = { message: [], close: [] }
  const got: HostToWindow[] = []
  const port: WindowPort = {
    on: (event: 'message' | 'close', fn: never) => void on[event].push(fn),
    start: () => {},
    postMessage: (m) => void got.push(m as HostToWindow),
  }
  return { port, got, close: () => on.close.forEach((fn) => fn()), send: (data: unknown) => on.message.forEach((fn) => fn({ data })) }
}

afterEach(() => {
  vi.useRealTimers()
})

function setup(o: { scrollback?: number; cols?: number; rows?: number; conpty?: { buildNumber: number } } = {}) {
  const pty = fakePty()
  const session = createSession({ id: 'run-1', pty, cols: o.cols ?? 80, rows: o.rows ?? 24, scrollback: o.scrollback ?? 1_000, conpty: o.conpty })
  const window = () => {
    const p = fakePort()
    const link = linkPort(p.port, () => {})
    return { ...p, link }
  }
  /** Resolves once the parser has taken every chunk written so far. */
  const settled = () => new Promise<string | null>((r) => session.snapshot(r))
  return { pty, session, window, settled }
}

const dataOf = (got: HostToWindow[]) => got.filter((m) => m.type === 'data').map((m) => (m as { data: string }).data).join('')
const unacked = (got: HostToWindow[]) => dataOf(got).length

/** What a window shows after it writes the replay and data it got into its own terminal. */
async function render(got: HostToWindow[], o: { cols: number; rows: number }) {
  const view = new Terminal({ cols: o.cols, rows: o.rows, scrollback: 10_000, allowProposedApi: true })
  for (const m of got) {
    if (m.type === 'replay' && m.windowsPty !== undefined) {
      view.options.windowsPty = m.windowsPty
      view.resize(m.cols!, m.rows!)
    }
    if (m.type === 'replay' || m.type === 'data') view.write(m.data)
    if (m.type === 'size') view.write(`\x1b[${m.row}d`, () => view.resize(m.cols, m.rows))
  }
  await new Promise<void>((r) => view.write('', r))
  const text = plainText(view)
  view.dispose()
  return text
}

describe('session', () => {
  test('attach mid-stream gives every line once and in order', async () => {
    const { session, window, settled } = setup()
    const lines = Array.from({ length: 113 }, (_, i) => `line ${i + 1}`)
    for (const line of lines.slice(0, 50)) session.output(`${line}\r\n`)
    const w = window()
    session.attach(w.link)
    // In the same tick as the attach, before the parser has reached it.
    for (const line of lines.slice(50, 60)) session.output(`${line}\r\n`)
    await new Promise((r) => setTimeout(r, 0))
    for (const line of lines.slice(60)) session.output(`${line}\r\n`)
    await settled()

    expect(w.got[0]?.type).toBe('replay')
    expect(w.got.filter((m) => m.type === 'replay')).toHaveLength(1)
    // Each chunk sent after the attach comes live, once, in order.
    expect(dataOf(w.got)).toBe(lines.slice(50).map((l) => `${l}\r\n`).join(''))
    expect(await render(w.got, { cols: 80, rows: 24 })).toBe(lines.join('\n'))
  })

  test('a second attach from the same port replays again and never doubles the data', async () => {
    const { session, window, settled } = setup()
    session.output('one\r\n')
    const w = window()
    // Twice before the first replay is ready: one replay.
    session.attach(w.link)
    session.attach(w.link)
    await settled()
    expect(w.got.map((m) => m.type)).toEqual(['replay'])
    // Again once live: a new replay, and live data goes out once.
    session.attach(w.link)
    session.output('two\r\n')
    await settled()
    expect(w.got.map((m) => m.type)).toEqual(['replay', 'replay', 'data'])
    expect(dataOf(w.got)).toBe('two\r\n')
  })

  test('each port gets data until it detaches or closes', async () => {
    const { session, window, settled } = setup()
    const [a, b, c] = [window(), window(), window()]
    for (const w of [a, b, c]) session.attach(w.link)
    session.output('first\r\n')
    await settled()
    for (const w of [a, b, c]) expect(dataOf(w.got)).toBe('first\r\n')

    session.detach(b.link)
    c.close()
    session.output('second\r\n')
    await settled()
    expect(dataOf(a.got)).toBe('first\r\nsecond\r\n')
    expect(dataOf(b.got)).toBe('first\r\n')
    expect(dataOf(c.got)).toBe('first\r\n')
  })

  test('a detach or close before the replay is ready attaches nothing', async () => {
    const { session, window, settled } = setup()
    const [a, b] = [window(), window()]
    session.output('x\r\n')
    session.attach(a.link)
    session.attach(b.link)
    session.detach(a.link)
    b.close()
    session.output('y\r\n')
    await settled()
    expect(a.got).toEqual([])
    expect(b.got).toEqual([])
  })

  test('exit reaches each port after its data; a later attach gets replay, then exit', async () => {
    const { session, window, settled, pty } = setup()
    const a = window()
    session.attach(a.link)
    session.output('bye\r\n')
    session.ended(3)
    // Input and resize after the exit go nowhere.
    session.input('late')
    expect(session.resize(100, 30)).toBeUndefined()
    await settled()
    expect(a.got.map((m) => m.type)).toEqual(['replay', 'data', 'exit'])
    expect(a.got.at(-1)).toEqual({ type: 'exit', id: 'run-1', exitCode: 3 })
    expect(pty.written).toEqual([])
    expect(pty.calls).toEqual([])

    const b = window()
    session.attach(b.link)
    await settled()
    expect(b.got.map((m) => m.type)).toEqual(['replay', 'exit'])
    expect(await render(b.got, { cols: 80, rows: 24 })).toBe('bye')
  })

  test('input goes to the pty', () => {
    const { session, pty } = setup()
    session.input('ls\r')
    expect(pty.written).toEqual(['ls\r'])
  })

  test('resize bounds', async () => {
    const { session, pty, settled } = setup()
    for (const [cols, rows] of [[1, 24], [501, 24], [80, 0], [80, 201], [80.5, 24], [80, Number.NaN]] as const) {
      expect(session.resize(cols, rows), `${cols}x${rows}`).toBe('bad resize')
    }
    expect(pty.calls).toEqual([])
    expect(session.resize(2, 1)).toBeUndefined()
    expect(session.resize(500, 200)).toBeUndefined()
    expect(pty.calls).toEqual(['resize 2x1', 'resize 500x200'])
    // The buffer resizes too: a line as wide as the new screen stays one line.
    session.output(`${'a'.repeat(500)}\r\n`)
    expect(await settled()).toBe('a'.repeat(500))
  })

  test('a wrapped line reads as the program wrote it', async () => {
    const { session, settled } = setup({ cols: 11 })
    const lines = [
      // Five fit in a row of 11 cells, so the last cell of each row stays empty.
      '\u4f60\u597d\u4e16\u754c'.repeat(4),
      'nine char  then two real spaces at the join',
      // A real space in the last cell.
      '\u4f60\u597d\u4e16\u754c\u4f60 \u597d',
      // Real spaces and then the empty cell.
      '\u4f60\u597d\u4e16\u754c  \u597d',
      // A combining mark and an emoji: more characters than cells.
      'cafe\u0301 \u{1f600}     tail',
      'plain latin text over three rows',
    ]
    session.output(lines.join('\r\n'))
    expect(await settled()).toBe(lines.join('\n'))
    // Another size. xterm leaves blank rows marked as wrapped, and does not rewrap the line that holds the cursor.
    const words = 'word '.repeat(60).trim()
    const latin = 'abcdefghij'.repeat(12)
    const wide = '\u4f60\u597d\u4e16\u754c'.repeat(15)
    for (const [cols, to, output, text] of [
      [50, 110, `${words}\r\n`.repeat(8), Array(8).fill(words).join('\n')],
      [41, 60, latin, latin],
      [41, 60, wide, wide],
      [41, 17, `${words}\r\n${wide}\r\n`, `${words}\n${wide}`],
      // A last line of spaces only is a blank line.
      [41, 41, 'a\r\n   \r\n', 'a'],
    ] as const) {
      const sized = setup({ cols })
      sized.session.output(output)
      await sized.settled() // The output is parsed at the first size.
      sized.session.resize(to, 24)
      expect(await sized.settled(), `${cols} to ${to}: ${output.slice(0, 10)}`).toBe(text)
    }
  })

  // What Windows' ConPTY sent in the real app (build 26100, issue #349): after each new size, its whole screen for that
  // size, from the top. A screen for 34 rows on a terminal of 30 scrolls four rows away, and the next screen shows them again.
  describe('conpty', () => {
    const conpty = { buildNumber: 26_100 }
    const LINES = ['tab-claude args: ["--session-id"]', 'ready> hello', 'got:hello', 'ready>']
    // Each of these rows fills the width: one has marks that take no cell, and one wraps in the middle of wide characters.
    const MARKS = [...LINES, `${'m'.repeat(110)}${'\u20d0'.repeat(3)}${'\u2060'.repeat(3)}`]
    const WIDE = [...LINES, '\u4f60'.repeat(60)]
    const MANY = Array.from({ length: 60 }, (_, i) => `line ${i + 1}`)
    const rowsOf = (lines: string[], rows: number) => Array.from({ length: rows }, (_, i) => `${lines[i] ?? ''}\x1b[K`).join('\r\n')
    const whole = (lines: string[], rows: number) => `\x1b[?25l\x1b[H${rowsOf(lines, rows)}\x1b[${lines.length};8H\x1b[?25h`
    // A hidden cursor stays at the end of the last row.
    const hidden = (lines: string[], rows: number, cols: number) => `\x1b[H${rowsOf(lines, rows)}\x1b[${cols}C`

    test.each<[string, string[], string[]]>([
      ['the screen for each size', LINES, [whole(LINES, 34), whole(LINES, 30)]],
      ['a hidden cursor', LINES, [`\x1b[?25l${hidden(LINES, 34, 113)}`, hidden(LINES, 30, 110)]],
      ["a program's own frame, from before the size", LINES, [`\x1b[?25l\x1b[H${LINES.join('\r\n')}\x1b[?25h`, whole(LINES, 34), whole(LINES, 30)]],
      ['marks that take no cell', MARKS, [whole(MARKS, 34), whole(MARKS, 30)]],
      // The wrapped row takes two, so the screen has one line less.
      ['a wrapped row of wide characters', WIDE, [whole(WIDE, 33), whole(WIDE, 29)]],
      ['lines above the screen', MANY, [whole(MANY.slice(30), 34), whole(MANY.slice(30), 30)]],
    ])('two sizes in a row show each line once: %s', async (_, lines, sent) => {
      const { session, pty, window, settled } = setup({ cols: 110, rows: 30, conpty })
      session.output(lines.join('\r\n'))
      const open = window()
      session.attach(open.link)
      await settled()
      session.resize(113, 34)
      session.resize(110, 30)
      for (const data of sent) session.output(data)
      expect(await settled()).toBe(lines.join('\n'))
      expect(pty.calls).toEqual(['resize 113x34', 'resize 110x30'])
      const reloaded = window()
      session.attach(reloaded.link)
      await settled()
      // The page comes back with another size.
      for (const w of [open, reloaded]) expect(await render(w.got, { cols: 113, rows: 34 })).toBe(lines.join('\n'))
    })

    test('a size whose screen never comes is taken after a while, and then the last one asked for', async () => {
      vi.useFakeTimers()
      const { session, pty, window } = setup({ cols: 110, rows: 30, conpty })
      const w = window()
      session.attach(w.link)
      for (const rows of [30, 34, 28, 25]) session.resize(110, rows)
      await vi.advanceTimersByTimeAsync(5_000)
      expect(pty.calls).toEqual(['resize 110x34', 'resize 110x25'])
      expect(w.got.flatMap((m) => (m.type === 'size' ? [m.rows] : []))).toEqual([34, 25])
    })

    test('only Windows has this console', () => {
      expect([conptyOf('win32', '10.0.26100'), conptyOf('linux', '7.3.8'), conptyOf('darwin', '25.0.0')]).toEqual([conpty, undefined, undefined])
    })

    /** A session of 110x30 with `LINES`, a window on it, and a clock that the test moves. */
    const live = async (rows = 30) => {
      vi.useFakeTimers()
      const all = setup({ cols: 110, rows, conpty })
      all.session.output(LINES.join('\r\n'))
      const w = all.window()
      all.session.attach(w.link)
      const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms)
      const text = async () => {
        const got = all.settled()
        await pass(110)
        return got
      }
      await pass(10)
      return { ...all, w, pass, text }
    }

    test('a screen cut anywhere between two reads shows each line once', async () => {
      const [first, second] = [whole(LINES, 34), whole(LINES, 30)]
      for (let cut = 1; cut < first.length; cut++) {
        const { session, pass, text } = await live()
        session.resize(113, 34)
        session.resize(110, 30)
        session.output(first.slice(0, cut))
        await pass(5)
        session.output(first.slice(cut))
        await pass(1_100)
        session.output(second)
        expect(await text(), `cut after ${cut}`).toBe(LINES.join('\n'))
        session.dispose()
      }
    })

    test("a program's frame for the size before, in one read with the console's screen, is not that screen", async () => {
      const lines = Array.from({ length: 34 }, (_, i) => `row ${i + 1}`)
      const { session, text } = await live(34)
      session.output(whole(lines, 34))
      session.resize(110, 30)
      // The console scrolled four rows away for the 30 that it has now.
      session.output(whole(lines, 34) + whole(lines.slice(4), 30))
      expect(await text()).toBe(lines.join('\n'))
    })

    // With a hidden cursor, ConPTY sends no end mark after a last row that fills the width (recorded on build 26300).
    const FULL = Array.from({ length: 34 }, (_, i) => (i % 2 === 0 ? `row ${i + 1}` : `row ${i + 1} `.padEnd(110, 'x')))
    const unmarked = (lines: string[]) => `\x1b[H${lines.map((l) => (l.length === 110 ? l : `${l}\x1b[K`)).join('\r\n')}`

    test.each([['fewer rows', 34, 30], ['more rows', 30, 34]])('a screen whose last row fills the width is found, also when the output scrolls on: %s', async (_, from, to) => {
      const all = [...FULL, 'more 1']
      for (const wait of [0, 5, 50]) {
        const { session, pass, text } = await live(from)
        session.output(unmarked(FULL.slice(0, from)))
        session.resize(110, to)
        session.output(unmarked(FULL.slice(-to)))
        await pass(wait)
        session.output('\r\nmore 1')
        await pass(1_100)
        session.output(whole(all.slice(-to), to))
        expect(await text(), `after ${wait} ms`).toBe(all.join('\n'))
        session.dispose()
      }
      // And cut anywhere between two reads.
      const screen = unmarked(FULL.slice(-to))
      for (let cut = 1; cut < screen.length; cut++) {
        const { session, pass, text } = await live(from)
        session.output(unmarked(FULL.slice(0, from)))
        session.resize(110, to)
        session.output(screen.slice(0, cut))
        await pass(5)
        session.output(screen.slice(cut))
        session.output('\r\nmore 1')
        await pass(1_100)
        session.output(whole(all.slice(-to), to))
        expect(await text(), `cut after ${cut}`).toBe(all.join('\n'))
        session.dispose()
      }
    })

    test('a taller frame of the program, cut anywhere between two reads, is not that screen', async () => {
      const plain = Array.from({ length: 34 }, (_, i) => `row ${i + 1}`)
      const filled = unmarked(FULL)
      // Right after its row 30, if that fills the width, it looks the same as the screen. That is rarer than a screen like it.
      const same = unmarked(FULL.slice(0, 30)).length
      const cuts = [...Array.from({ length: whole(plain, 34).length - 1 }, (_, i) => [plain, whole(plain, 34), i + 1] as const), ...Array.from({ length: filled.length - 1 }, (_, i) => [FULL, filled, i + 1] as const).filter(([, , cut]) => cut !== same)]
      // A full row that isn't the last one ends no screen, also when symbols of unknown width leave its number open.
      const symbols = FULL.map((l, i) => (i % 2 === 0 ? `⏺ row ${i + 1} `.padEnd(110, 'x') : l))
      cuts.push([symbols, unmarked(symbols), unmarked(symbols.slice(0, 24)).length])
      for (const [lines, frame, cut] of cuts) {
        const { session, pass, text } = await live(34)
        session.output(frame)
        session.resize(110, 30)
        session.output(frame.slice(0, cut))
        await pass(5)
        session.output(frame.slice(cut) + whole(lines.slice(4), 30))
        expect(await text(), `cut after ${cut}`).toBe(lines.join('\n'))
        session.dispose()
      }
    })

    test('a whole screen with no end mark is taken as soon as no more of it comes', async () => {
      const { session, w, pass, text } = await live()
      session.resize(110, 34)
      session.output(`\x1b[H${rowsOf(LINES, 33)}\r\nlast`)
      await pass(50)
      expect(w.got.map((m) => m.type)).toEqual(['replay'])
      await pass(60)
      expect(w.got.slice(-2)).toMatchObject([{ type: 'size', rows: 34 }, { type: 'data' }])
      expect(await text()).toMatch(/\nlast$/)
    })

    test('a snapshot in the middle of a screen neither ends the search for it nor waits long', async () => {
      const { session, pass, text } = await live()
      const answers: (string | null)[] = []
      session.resize(113, 34)
      session.resize(110, 30)
      session.output(whole(LINES, 34).slice(0, 60))
      session.snapshot((t) => answers.push(t))
      await pass(5)
      session.output(whole(LINES, 34).slice(60))
      await pass(1_100)
      session.output(whole(LINES, 30))
      expect(await text()).toBe(LINES.join('\n'))

      // It answers also while the pty is paused, and after a dispose.
      session.output('\x07'.repeat(FLOW.pauseAbove + 1))
      await pass(10)
      session.resize(110, 34)
      session.output('\x1b[Hone')
      session.snapshot((t) => answers.push(t))
      await pass(110)
      session.snapshot((t) => answers.push(t))
      session.dispose()
      await pass(110)
      expect(answers).toEqual([LINES.join('\n'), LINES.join('\n'), null])
    })

    test('with a hidden cursor, the next output can follow the screen in one read', async () => {
      const lines = Array.from({ length: 35 }, (_, i) => `row ${i + 1}`)
      const { session, text } = await live(34)
      session.output(whole(lines.slice(0, 34), 34))
      session.resize(110, 30)
      // The program scrolls one row on. ConPTY puts the hidden cursor at the right edge after each row that it draws last.
      session.output(`\x1b[H${lines.slice(4, 34).join('\x1b[K\r\n')}\x1b[K\x1b[104C\r\nrow 35\x1b[104C`)
      expect(await text()).toBe(lines.join('\n'))
    })

    test('a cursor move past any width throws nothing', async () => {
      const { session, text } = await live()
      session.resize(110, 34)
      expect(() => session.output('\x1b[H\x1b[999999999C\x1b[999999999Cx')).not.toThrow()
      expect(await text()).toContain('got:hello')
    })

    test('output held for a possible screen comes soon, in order, and never gets lost', async () => {
      const start = '\x1b[Hone\r\ntwo'
      const outputOf = (w: { got: HostToWindow[] }) => w.got.map((m) => (m.type === 'data' ? m.data : m.type === 'replay' ? '' : `<${m.type}>`)).join('')
      const held = async () => {
        const all = await live()
        all.session.resize(110, 34)
        all.session.output(`before${start}`)
        await all.pass(10)
        expect(outputOf(all.w)).toBe('before')
        return all
      }
      const soon = await held()
      await soon.pass(100)
      soon.session.output('next')
      await soon.pass(10)
      expect(outputOf(soon.w)).toBe(`before${start}next`)

      const ended = await held()
      ended.session.ended(0)
      await ended.pass(10)
      expect(outputOf(ended.w)).toBe(`before${start}<exit>`)

      expect(await (await held()).text()).toContain('one')

      // A window that comes now gets the held text once, after its replay.
      const joined = await held()
      const late = joined.window()
      joined.session.attach(late.link)
      await joined.pass(200)
      expect(outputOf(late)).toBe(start)

      // Echo that starts no screen isn't held.
      const echo = await live()
      echo.session.resize(110, 34)
      echo.session.output('h')
      await echo.pass(1)
      expect(outputOf(echo.w)).toBe('h')

      // It isn't counted for flow control, so it has a limit.
      const long = await live()
      long.session.resize(500, 200)
      long.session.output(`\x1b[H${'\x1b[31m'.repeat(60_000)}`)
      await long.pass(1)
      expect(unacked(long.w.got)).toBeGreaterThan(200_000)

      const gone = await held()
      gone.session.dispose()
      await gone.pass(2_000)
      expect(outputOf(gone.w)).toBe('before')
    })

    test('no wait runs out while the pty is paused', async () => {
      const { session, pty, w, pass, text } = await live()
      session.output(`${'\x07'.repeat(FLOW.pauseAbove)}\x07`)
      await pass(10)
      session.resize(113, 34)
      session.resize(110, 30)
      // What the pty had already sent: the start of the screen.
      session.output(whole(LINES, 34).slice(0, 60))
      await pass(5_000)
      expect(pty.calls).toEqual(['pause', 'resize 113x34'])
      session.ack(w.link, unacked(w.got))
      session.output(whole(LINES, 34).slice(60))
      session.output(whole(LINES, 30))
      expect(await text()).toBe(LINES.join('\n'))
      // After the pause, a size with no screen still gets taken.
      session.resize(110, 25)
      session.output('\x07'.repeat(FLOW.pauseAbove + 1))
      await pass(5_000)
      expect(w.got.at(-1)).toMatchObject({ type: 'data' })
      session.ack(w.link, unacked(w.got))
      await pass(1_100)
      expect(w.got.at(-1)).toMatchObject({ type: 'size', rows: 25 })
    })

    test('a new size never cuts an escape sequence that two reads share', async () => {
      const { session, pass, text, w } = await live()
      session.resize(110, 34)
      session.output('\r\nab\x1b[3')
      await pass(1_100)
      session.output('1mcd')
      expect(await text()).toBe(`${LINES.join('\n')}\nabcd`)
      expect(w.got.at(-1)).toMatchObject({ type: 'data', data: '\x1b[31mcd' })
    })

  })

  test('a pty that throws on write or resize never throws out of the session', () => {
    const { session, pty } = setup()
    pty.write = () => {
      throw new Error('closed')
    }
    pty.resize = () => {
      throw new Error('closed')
    }
    expect(() => session.input('x')).not.toThrow()
    expect(() => session.resize(100, 30)).not.toThrow()
  })

  describe('flow control', () => {
    test('output pauses past 100,000 unacked characters and resumes under 5,000', async () => {
      const { session, window, settled, pty } = setup()
      const a = window()
      session.attach(a.link)
      await settled()
      session.output('x'.repeat(100_000))
      await settled()
      // Exactly 100,000 is not over.
      expect(pty.calls).toEqual([])
      session.output('y')
      await settled()
      expect(unacked(a.got)).toBe(100_001)
      expect(pty.calls).toEqual(['pause'])
      // More output while paused does not pause again.
      session.output('z')
      await settled()
      expect(pty.calls).toEqual(['pause'])

      session.ack(a.link, 95_002) // 5,000 left: not under.
      expect(pty.calls).toEqual(['pause'])
      session.ack(a.link, 1) // 4,999.
      expect(pty.calls).toEqual(['pause', 'resume'])
      // An ack over the count stays at 0, and a later 100,001 pauses again.
      session.ack(a.link, 1_000_000)
      session.output('w'.repeat(100_001))
      await settled()
      expect(pty.calls).toEqual(['pause', 'resume', 'pause'])
    })

    test('any port over pauses; all must be under to resume; a closed or detached port releases it', async () => {
      const { session, window, settled, pty } = setup()
      const [a, b, c] = [window(), window(), window()]
      for (const w of [a, b, c]) session.attach(w.link)
      session.output('x'.repeat(100_001))
      await settled()
      expect(pty.calls).toEqual(['pause'])
      session.ack(a.link, 100_001)
      expect(pty.calls).toEqual(['pause'])
      b.close()
      expect(pty.calls).toEqual(['pause'])
      session.detach(c.link)
      expect(pty.calls).toEqual(['pause', 'resume'])
    })

    test('the replay does not count', async () => {
      const { session, window, settled, pty } = setup({ scrollback: 5_000 })
      session.output('x'.repeat(150_000))
      await settled()
      const a = window()
      session.attach(a.link)
      await settled()
      expect((a.got[0] as { data: string }).data.length).toBeGreaterThan(100_000)
      expect(pty.calls).toEqual([])
    })

    test('with no port attached output never pauses', async () => {
      const { session, settled, pty } = setup()
      session.output('x'.repeat(200_000))
      await settled()
      expect(pty.calls).toEqual([])
    })

    describe('dead port', () => {
      const settle = () => vi.advanceTimersByTimeAsync(0)
      /** Moves the clock `ms` ahead in page-beat steps; each port in `beating` beats at the start of each step. */
      async function pass(ms: number, beating: { send(data: unknown): void }[] = []) {
        for (let left = ms; left > 0; left -= PAGE_BEAT_MS) {
          for (const w of beating) w.send({ type: 'beat' })
          await vi.advanceTimersByTimeAsync(Math.min(PAGE_BEAT_MS, left))
        }
      }
      /** One port, paused at 100,001, then acked down to `held`. */
      async function one(held: number) {
        vi.useFakeTimers()
        const t = setup()
        const w = t.window()
        t.session.attach(w.link)
        await settle()
        t.session.output('x'.repeat(100_001))
        await settle()
        expect(t.pty.calls).toEqual(['pause'])
        if (held < 100_001) {
          w.send({ type: 'ack' })
          t.session.ack(w.link, 100_001 - held)
        }
        return { ...t, w }
      }
      /** Ports A and B, paused at 100,001; B acks down to `held` and goes silent; A acks to 0. */
      async function pausedWith(held: number) {
        vi.useFakeTimers()
        const t = setup()
        const [a, b] = [t.window(), t.window()]
        t.session.attach(a.link)
        t.session.attach(b.link)
        await settle()
        t.session.output('x'.repeat(100_001))
        await settle()
        b.send({ type: 'ack' })
        t.session.ack(b.link, 100_001 - held)
        a.send({ type: 'ack' })
        t.session.ack(a.link, 100_001)
        expect(t.pty.calls).toEqual(['pause'])
        return { ...t, a, b }
      }

      test('a dead port at 40,000 stops blocking a resume after DEAD_PORT_MS', async () => {
        const { a, pty } = await pausedWith(40_000)
        await pass(DEAD_PORT_MS - 100, [a])
        expect(pty.calls).toEqual(['pause'])
        await pass(100, [a])
        expect(pty.calls).toEqual(['pause', 'resume'])
      })

      test('a port that acks down to 50,000 and dies stops blocking after DEAD_PORT_MS', async () => {
        const { pty } = await one(50_000)
        await pass(DEAD_PORT_MS - 100)
        expect(pty.calls).toEqual(['pause'])
        await pass(100)
        expect(pty.calls).toEqual(['pause', 'resume'])
      })

      test('a live port that keeps beating but acks nothing stays counted and keeps the session paused', async () => {
        const { w, pty } = await one(100_001)
        await pass(DEAD_PORT_MS * 3, [w])
        expect(pty.calls).toEqual(['pause'])
        // Only the beats kept it counted: once they stop, it is dead after DEAD_PORT_MS.
        await pass(DEAD_PORT_MS)
        expect(pty.calls).toEqual(['pause', 'resume'])
      })

      test('a page in a hidden window, beating once a minute, stays counted, even when it misses one wake-up', async () => {
        const { w, pty } = await one(100_001)
        for (let i = 0; i < 10; i++) {
          w.send({ type: 'beat' })
          await vi.advanceTimersByTimeAsync(HIDDEN_BEAT_GAP_MS + 1_000)
        }
        w.send({ type: 'beat' })
        await vi.advanceTimersByTimeAsync(HIDDEN_BEAT_GAP_MS * 2 + 1_000)
        w.send({ type: 'beat' })
        expect(pty.calls).toEqual(['pause'])
      })

      test('a dead port over 100,000 also stops counting, for the pause rule too', async () => {
        const { session, w, pty } = await one(100_001)
        await pass(DEAD_PORT_MS - 100)
        expect(pty.calls).toEqual(['pause'])
        await pass(100)
        expect(pty.calls).toEqual(['pause', 'resume'])
        // Still dead: more output reaches it, and its count pauses nothing.
        session.output('y'.repeat(200_000))
        await settle()
        expect(unacked(w.got)).toBe(300_001)
        expect(pty.calls).toEqual(['pause', 'resume'])
      })

      test('a dead port never pauses a session that was not paused', async () => {
        vi.useFakeTimers()
        const { session, window, pty } = setup()
        const [dead, live] = [window(), window()]
        session.attach(dead.link)
        session.attach(live.link)
        await settle()
        await pass(DEAD_PORT_MS, [live])
        session.output('x'.repeat(60_000))
        await settle()
        live.send({ type: 'ack' })
        session.ack(live.link, 60_000)
        session.output('y'.repeat(60_000))
        await settle()
        // The dead port holds 120,000, the live one 60,000.
        expect(unacked(dead.got)).toBe(120_000)
        expect(pty.calls).toEqual([])
      })

      test('a dead port that speaks again counts from 0', async () => {
        const { session, w, pty } = await one(100_001)
        await pass(DEAD_PORT_MS)
        expect(pty.calls).toEqual(['pause', 'resume'])
        session.output('y'.repeat(50_000))
        await settle()
        // A beat is enough: 100,000 more is not over, 1 more is.
        w.send({ type: 'beat' })
        session.output('z'.repeat(100_000))
        await settle()
        expect(pty.calls).toEqual(['pause', 'resume'])
        session.output('z')
        await settle()
        expect(pty.calls).toEqual(['pause', 'resume', 'pause'])
      })

      test('a port silent for DEAD_PORT_MS while nothing ran counts from 0 when it speaks again', async () => {
        vi.useFakeTimers()
        const { session, window, pty } = setup()
        const w = window()
        session.attach(w.link)
        await settle()
        session.output('x'.repeat(90_000))
        await settle()
        // Silent past DEAD_PORT_MS with no output, so nothing checked it in between.
        await pass(DEAD_PORT_MS)
        w.send({ type: 'beat' })
        session.output('y'.repeat(10_001))
        await settle()
        expect(pty.calls).toEqual([])
        session.output('z'.repeat(90_000))
        await settle()
        expect(pty.calls).toEqual(['pause'])
      })

      test('a beat just before DEAD_PORT_MS keeps the port alive', async () => {
        const { a, b, pty } = await pausedWith(40_000)
        await pass(DEAD_PORT_MS - 100, [a])
        b.send({ type: 'beat' })
        await pass(DEAD_PORT_MS - 100, [a])
        expect(pty.calls).toEqual(['pause'])
        await pass(100, [a])
        expect(pty.calls).toEqual(['pause', 'resume'])
      })

      test('a pending dead-port timer does nothing after the session ends or is disposed', async () => {
        const ended = await pausedWith(40_000)
        expect(vi.getTimerCount()).toBe(1)
        ended.session.ended(0)
        await settle()
        // The timer is gone at once, not left to fire.
        expect(vi.getTimerCount()).toBe(0)
        await pass(DEAD_PORT_MS * 2)
        expect(ended.pty.calls).toEqual(['pause'])
        const disposed = await pausedWith(40_000)
        expect(vi.getTimerCount()).toBe(1)
        disposed.session.dispose()
        expect(vi.getTimerCount()).toBe(0)
        await pass(DEAD_PORT_MS * 2)
        expect(disposed.pty.calls).toEqual(['pause'])
        expect(vi.getTimerCount()).toBe(0)
      })
    })

    test('a paused session that ends never resumes', async () => {
      const { session, window, settled, pty } = setup()
      const a = window()
      session.attach(a.link)
      session.output('x'.repeat(100_001))
      await settled()
      session.ended(0)
      await settled()
      session.detach(a.link)
      expect(pty.calls).toEqual(['pause'])
    })
  })

  test('after dispose a port gets nothing more', async () => {
    const { session, window } = setup()
    const a = window()
    session.attach(a.link)
    await new Promise((r) => setTimeout(r, 10))
    session.dispose()
    session.output('x')
    session.ended(0)
    await new Promise((r) => setTimeout(r, 10))
    expect(a.got.map((m) => m.type)).toEqual(['replay'])
  })
})
