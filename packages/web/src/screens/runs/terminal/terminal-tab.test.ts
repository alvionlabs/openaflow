import { describe, expect, it, vi } from 'vitest'
import { buildRepoModel, START_ANSWER_MS, WAITING_AFTER_MS, type BoardRepo, type HostedSession, type PrStatus, type RunSummary } from '@openaflow/model'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { buttonsIn, elementsIn, partIn, partsIn, primaryIn, statusesIn } from '../../../../test/markup.ts'
import { DESKTOP_TERMINAL } from '../flow/next-step.ts'
import { runChip } from '../runs-view.ts'
import type { TerminalBridge } from '../../../desktop-bridge.ts'
import { createTerminalLink } from '../../../terminal-link.ts'
import { StopBarPanel, TerminalNote, TerminalTab } from './TerminalTab.tsx'
import { SavedScreen } from './TerminalView.tsx'
import { ARCHIVE_LINE, barStatus, browserView, canAttach, CANT_RESUME, clock, ENDED_NO_TIME, finishLine, focusMove, noAnswerLine, screenHandlers, screenUnder, wantSaved, focusRun, asksFocusOn, RESUME_BLOCKED, RESUME_LINE, SIDELOAD_LINE, stopBar, stopWork, type StopWork, terminalOptions, DEFAULT_SCROLLBACK, tabDot, terminalBody, UNAVAILABLE } from './terminal-tab.ts'

// Local times, so the HH:MM checks hold in any time zone.
const START = new Date(2026, 10, 15, 13, 40).getTime()
const END = new Date(2026, 10, 15, 14, 2).getTime()
const NOW = START + 60_000
const RUN = '3c1f0e52-8f1d-4a55-9b0e-1d2c3b4a5f60'

const session = (over: Partial<HostedSession> = {}): HostedSession => ({
  marker: '7f3c9a12-0000-4000-8000-000000000001',
  sessionId: 'sess-1',
  liveSession: 'sess-1',
  sessions: ['sess-1'],
  skill: 'plan',
  startedAt: START,
  state: 'live',
  hooked: true,
  prompted: true,
  ...over,
})
const STARTING = session({ state: 'starting', hooked: false })
const LIVE = session()
// Live with no SessionStart line 10 s after the start: Claude waits for you.
const WAITING = session({ hooked: false })
const ENDED = session({ state: 'ended', exitCode: 0, endedAt: END })
const ENDED_CODE = session({ state: 'ended', exitCode: 3, endedAt: END })
const RESTARTED = session({ state: 'stopped', stopReason: 'terminals restarted', endedAt: END })
// S1 sets no endedAt on `stopped · app closed` or on reconcile's `ended`.
const APP_CLOSED = session({ state: 'stopped', stopReason: 'app closed' })
const ENDED_UNTIMED = session({ state: 'ended' })

// The desktop app's bridge; the view's effects never run in a static render, so it is never called.
const BRIDGE: TerminalBridge = { connect: async () => {}, onHostState: () => () => {} }
const WORK: StopWork = { name: 'Add a clock', about: 'Task', finish: 'Finished.' }
const tab = (s: HostedSession, bridge: TerminalBridge | undefined = undefined) =>
  renderToStaticMarkup(createElement(TerminalTab, { repoId: 'notes', repoPath: '/notes', session: s, now: NOW, bridge, work: () => WORK, archive: { press: () => {}, busy: false, clear: () => {} } }))
const buttons = (html: string) => buttonsIn(html).map((b) => b.name)
/** The buttons with `disabled`, in order. */
const disabled = (html: string) => buttonsIn(html).map((b) => b.attrs['disabled'] !== undefined)
/** React escapes the apostrophe in text. */
const text = (s: string) => s.replaceAll("'", '&#x27;')

describe('terminal tab', () => {
  it('clock', () => {
    expect(clock(END)).toBe('14:02')
    expect(clock(new Date(2026, 0, 1, 9, 5).getTime())).toBe('09:05')
    expect(clock(new Date(2026, 0, 1, 0, 0).getTime())).toBe('00:00')
  })

  it('tab dot', () => {
    // The run dot while the shown session is starting or live.
    expect(tabDot(STARTING, START)).toBe('s-run')
    expect(tabDot(LIVE, NOW)).toBe('s-run')
    // Waiting for you: the needs-you dot, the class the sidebar's `needs-you` row uses (`runChip`).
    expect(tabDot(WAITING, START + WAITING_AFTER_MS)).toBe(runChip('needs-you').cls)
    expect(tabDot(WAITING, START + WAITING_AFTER_MS)).toBe('s-you')
    // Just before the waiting time, it is still live: the run dot.
    expect(tabDot(WAITING, START + WAITING_AFTER_MS - 1)).toBe('s-run')
    // None once it ended or stopped, for any reason.
    for (const s of [ENDED, ENDED_CODE, RESTARTED, APP_CLOSED, ENDED_UNTIMED]) expect(tabDot(s, NOW)).toBeUndefined()
    // None with no session.
    expect(tabDot(undefined, NOW)).toBeUndefined()
  })

  it('stop bar', () => {
    // Starting, live, and waiting give the terminal.
    for (const s of [STARTING, LIVE, WAITING]) expect(terminalBody(s, START + WAITING_AFTER_MS, true).kind).toBe('terminal')
    // Ended and stopped give the stop bar: why and when it stopped.
    expect(terminalBody(ENDED, NOW, true)).toEqual({ kind: 'stopped', bar: { dot: 's-idle', word: 'Ended · Claude exited', line: 'Its Claude session stopped at 14:02.', resume: false } })
    expect(stopBar(ENDED_CODE, NOW, true).word).toBe('Ended · Claude exited with code 3')
    // On another day, the time has its day.
    expect(stopBar(ENDED, NOW + 24 * 3_600_000, true).line).toBe('Its Claude session stopped at Nov 15, 14:02.')
    // No end time: what its turn did last says about when.
    expect(stopBar(APP_CLOSED, NOW, true)).toEqual({ dot: 's-idle', word: 'Stopped · app closed', line: 'Its Claude session stopped.', resume: false })
    expect(stopBar({ ...APP_CLOSED, turn: { state: 'ended', why: 'done', at: END } }, NOW, true).line).toBe('Its Claude session stopped. It was last active at 14:02.')

    // Drawn over the faded last screen, with Archive and no Resume.
    for (const s of [ENDED, ENDED_CODE, RESTARTED, APP_CLOSED]) {
      const html = tab(s)
      expect(buttons(html)).toEqual(['Archive'])
      expect(html).not.toContain('Resume')
      const bar = partIn(html, 'stop-bar')
      expect(statusesIn(bar.html)).toEqual([{ word: stopBar(s, NOW, false).word, tone: 's-idle' }])
      expect(bar.text).toContain(stopBar(s, NOW, false).line)
      expect(partIn(html, 'term').attrs).toMatchObject({ 'data-faded': '', 'aria-hidden': 'true' })
      expect(partsIn(html, 'term-foot')).toEqual([])
    }
    // A live session draws the terminal: no stop bar, no button, input on.
    for (const [s, status] of [[LIVE, { word: 'Live', tone: 's-run' }], [WAITING, { word: 'Waiting for you', tone: 's-you' }]] as const) {
      const html = tab(s)
      expect(partsIn(html, 'stop-bar')).toEqual([])
      expect(buttons(html)).toEqual([])
      const term = partIn(html, 'term').attrs
      for (const mark of ['data-faded', 'data-saved', 'aria-hidden']) expect(term).not.toHaveProperty(mark)
      // Under it: the session's word.
      expect(statusesIn(partIn(html, 'term-foot').html)).toEqual([status])
    }
    // With no link (it can't connect), a live session says the terminal is not available only once the link says so.
    expect(tab(LIVE)).not.toContain(UNAVAILABLE)

    // resume `ok`: Resume (primary), then Archive, and what each one does.
    for (const s of [ENDED, APP_CLOSED].map((x) => ({ ...x, resume: 'ok' as const }))) {
      const html = tab(s, BRIDGE)
      expect(buttons(html)).toEqual(['Resume', 'Archive'])
      expect(primaryIn(html)).toEqual(['Resume'])
      for (const line of [RESUME_LINE, ARCHIVE_LINE]) expect(partIn(html, 'stop-bar').text).toContain(line)
    }
    // Each can't resume reason shows, beside why and when it stopped.
    for (const reason of ['no folder', 'no conversation', 'in use'] as const) {
      const html = tab({ ...ENDED, resume: reason }, BRIDGE)
      expect(buttons(html)).toEqual(['Archive'])
      expect(statusesIn(html)).toEqual([{ word: 'Ended · Claude exited', tone: 's-idle' }])
      expect(html).toContain(text(`${CANT_RESUME}. ${RESUME_BLOCKED[reason]}`))
    }
    // A word this page doesn't know (a newer server), and no resume field: no Resume, and no reason.
    for (const resume of ['later' as never, undefined]) expect(stopBar({ ...ENDED, resume }, NOW, true)).toEqual(stopBar(ENDED, NOW, false))

    // While Resume or Archive runs, both are off. The error box is under the bar.
    const bar = stopBar({ ...ENDED, resume: 'ok' }, NOW, true)
    const panel = (o: { busy?: 'resume' | 'archive'; error?: string }) =>
      renderToStaticMarkup(createElement(StopBarPanel, { bar, work: WORK, ...o, onResume: () => {}, onArchive: () => {} }))
    const busy = (html: string) => buttonsIn(html).map((b) => b.attrs['aria-busy'])
    expect(disabled(panel({}))).toEqual([false, false])
    expect([disabled(panel({ busy: 'resume' })), busy(panel({ busy: 'resume' }))]).toEqual([[true, true], ['true', 'false']])
    expect([disabled(panel({ busy: 'archive' })), busy(panel({ busy: 'archive' }))]).toEqual([[true, true], ['false', 'true']])
    const failed = panel({ error: 'Ten sessions are open. End one, then try again' })
    expect(failed).toContain('role="alert"')
    expect(failed.indexOf('stop-bar')).toBeLessThan(failed.indexOf('role="alert"'))
    expect(disabled(failed)).toEqual([false, false])
  })

  it('one error shows, of the button pressed last', () => {
    const both = { archiving: false, archiveError: 'a', resuming: false, offers: true, resumeError: 'r' }
    expect(barStatus({ ...both, last: 'archive' })).toEqual({ error: 'a' })
    expect(barStatus({ ...both, last: 'resume' })).toEqual({ error: 'r' })
    // The bar itself says why once it offers no Resume.
    expect(barStatus({ ...both, last: 'resume', offers: false })).toEqual({})
    expect(barStatus({ ...both, archiveError: undefined, resuming: true, last: 'resume', resumeError: undefined })).toEqual({ busy: 'resume' })
    expect(barStatus({ ...both, archiving: true, archiveError: undefined, last: 'archive' })).toEqual({ busy: 'archive' })
  })

  it('focus request', () => {
    // Open terminal: the page names the shown run, or no hash at all (the first run, shown by default).
    expect(focusRun('#/notes', '#/notes')).toBe('#/notes')
    expect(focusRun('', '#/notes/plan-a')).toBe('#/notes/plan-a')
    expect(focusRun('#/no%20such', '#/notes')).toBe('#/no%20such')
    // The ⋯ New session moves the page to the repo row in the same tick, before the screen shows it: the request is for it.
    expect(focusRun('#/notes', '#/other/plan-a')).toBe('#/notes')
    // A board, agent or encoded hash names its run's pipeline, as the screen's run key does.
    expect(focusRun('#/notes/plan-a/board/T1', '#/x')).toBe('#/notes/plan-a')
    expect(focusRun('#/notes/task-x/agent/a1', '#/x')).toBe('#/notes/task-x')
    expect(focusRun('#/my%20notes/plan-a', '#/x')).toBe('#/my%20notes/plan-a')
    // Junk names no run: the shown one.
    expect(focusRun('#junk', '#/notes')).toBe('#/notes')

    expect(focusRun(`#/notes/run/${RUN}`, '#/x')).toBe(`#/notes/run/${RUN}`)

    // A request stays while its run shows, also once that run has a plan; another run showing drops it.
    const row = (repoId: string, over: Partial<RunSummary> = {}): RunSummary => ({ repoId, repo: repoId, where: '', state: 'idle', ...over })
    expect(asksFocusOn('#/notes', row('notes'))).toBe(true)
    expect(asksFocusOn('#/notes', row('notes', { id: RUN }))).toBe(false)
    expect(asksFocusOn(undefined, row('notes'))).toBe(false)
    expect(asksFocusOn('#/notes', row('other', { plan: 'plan-a' }))).toBe(false)
    for (const run of [{ id: RUN }, { id: RUN, plan: 'plan-a' }, { id: 'b', plan: 'plan-a', was: [RUN] }]) expect(asksFocusOn(`#/notes/run/${RUN}`, row('notes', run))).toBe(true)

    // The view takes focus once attached; waits while it attaches; drops the request on a screen that can't take keys.
    expect(focusMove({ attached: true, ended: false, lost: false })).toBe('take')
    expect(focusMove({ attached: false, ended: false, lost: false })).toBe('wait')
    for (const attached of [true, false]) {
      expect(focusMove({ attached, ended: true, lost: false })).toBe('drop')
      expect(focusMove({ attached, ended: false, lost: true })).toBe('drop')
      expect(focusMove({ attached, ended: true, lost: true })).toBe('drop')
    }
  })

  it('browser rule', () => {
    // The browser build: the dot, the word, one line, and the desktop note. No button.
    expect(browserView(LIVE, NOW)).toEqual({ dot: 's-run', word: 'Live', line: 'The terminal started at 13:40.', note: DESKTOP_TERMINAL })
    expect(browserView(STARTING, START)).toEqual({ dot: 's-run', word: 'Starting', line: 'The terminal started at 13:40.', note: DESKTOP_TERMINAL })
    expect(browserView(WAITING, START + WAITING_AFTER_MS)).toEqual({ dot: 's-you', word: 'Waiting for you', line: 'The terminal started at 13:40.', note: DESKTOP_TERMINAL })
    expect(browserView(ENDED, NOW)).toEqual({ dot: 's-idle', word: 'Ended · Claude exited', line: 'The terminal ended at 14:02.', note: DESKTOP_TERMINAL })
    expect(browserView(APP_CLOSED, NOW)).toEqual({ dot: 's-idle', word: 'Stopped · app closed', line: ENDED_NO_TIME, note: DESKTOP_TERMINAL })

    for (const s of [LIVE, ENDED, APP_CLOSED]) {
      const html = renderToStaticMarkup(createElement(TerminalNote, { session: s, now: NOW }))
      const v = browserView(s, NOW)
      expect(statusesIn(html)).toEqual([{ word: v.word, tone: v.dot }])
      expect(html).toContain(v.line)
      expect(html).toContain(DESKTOP_TERMINAL)
      expect(html).not.toContain('<button')
      expect(html).not.toContain('Archive')
      expect(html).not.toContain('Resume')
    }

    // Never Resume in the browser: not in the note, not in its line, whatever the record's resume says.
    for (const s of [ENDED, APP_CLOSED, RESTARTED]) {
      for (const resume of ['ok', 'no folder', 'no conversation', 'in use'] as const) {
        const v = browserView({ ...s, resume }, NOW)
        expect(v).toEqual(browserView(s, NOW))
        expect(JSON.stringify(v)).not.toContain('Resume')
        expect(renderToStaticMarkup(createElement(TerminalNote, { session: { ...s, resume }, now: NOW }))).not.toContain('Resume')
      }
      // The tab with no bridge (it never draws there, but if it did): no Resume, no Resume line.
      const html = tab({ ...s, resume: 'ok' })
      expect(buttons(html)).toEqual(['Archive'])
      expect(html).not.toContain('Resume')
      expect(stopBar({ ...s, resume: 'ok' }, NOW, false).resume).toBe(false)
    }
  })

  it('screen under the bar', () => {
    // The host holds it: its replay, in xterm, faded. Else the saved screen, faded. Else the bar alone.
    expect(screenUnder({ ended: true, lost: undefined, saved: 'old text' })).toEqual({ show: 'terminal' })
    expect(screenUnder({ ended: true, lost: undefined, saved: undefined })).toEqual({ show: 'terminal' })
    for (const lost of ['gone', 'unavailable'] as const) {
      expect(screenUnder({ ended: true, lost, saved: 'old text' })).toEqual({ show: 'saved' })
      // An empty file is a screen too.
      expect(screenUnder({ ended: true, lost, saved: '' })).toEqual({ show: 'saved' })
      expect(screenUnder({ ended: true, lost, saved: undefined })).toEqual({ show: 'none' })
    }
    // A live session the host lacks: the unavailable line, never a saved screen.
    expect(screenUnder({ ended: false, lost: 'gone', saved: 'old text' })).toEqual({ show: 'none', line: UNAVAILABLE })
    expect(screenUnder({ ended: false, lost: undefined, saved: undefined })).toEqual({ show: 'terminal' })
    // The saved screen is asked for only once the host lacks an ended session.
    expect(wantSaved({ ended: true, lost: 'gone' })).toBe(true)
    expect(wantSaved({ ended: true, lost: 'unavailable' })).toBe(true)
    expect(wantSaved({ ended: true, lost: undefined })).toBe(false)
    expect(wantSaved({ ended: false, lost: 'gone' })).toBe(false)

    // Drawn: the text as text (never HTML), faded, hidden from screen readers like the faded terminal.
    const html = renderToStaticMarkup(createElement(SavedScreen, { text: 'line 1\n<b>2</b> & more' }))
    expect(partIn(html, 'term').attrs).toMatchObject({ 'data-faded': '', 'data-saved': '', 'aria-hidden': 'true' })
    expect(elementsIn(html, 'pre').map((e) => e.html)).toEqual(['line 1\n&lt;b&gt;2&lt;/b&gt; &amp; more'])
  })

  it('host paths', async () => {
    // The page's link to a fake host: each connect gives a new port, as the preload does.
    type Sent = { type: string; id?: string }
    const target = new EventTarget()
    const win = target as unknown as Window
    const ports: { sent: Sent[]; onmessage: ((e: { data: unknown }) => void) | null; postMessage(m: Sent): void }[] = []
    let hostState: ((s: 'ready' | 'unresponsive' | 'restarted' | 'failed') => void) | undefined
    const bridge: TerminalBridge = {
      connect: vi.fn(async () => {
        const port = { sent: [] as Sent[], onmessage: null as ((e: { data: unknown }) => void) | null, postMessage(m: Sent) { this.sent.push(m) } }
        ports.push(port)
        const e = new Event('message') as Event & { data: unknown; source: unknown; ports: unknown[] }
        e.data = { type: 'openaflow:terminal-port' }
        e.source = win
        e.ports = [port]
        target.dispatchEvent(e)
      }),
      onHostState: (fn) => ((hostState = fn), () => {}),
    }
    const link = createTerminalLink(bridge, win)
    const flush = async () => {
      for (let i = 0; i < 5; i++) await Promise.resolve()
    }
    // The view, as TerminalView runs it: attach when `canAttach`, with `screenHandlers`; draw what `screenUnder` says.
    const drawn: string[] = []
    let size = ''
    let lost: 'gone' | 'unavailable' | undefined
    const term = {
      reset: () => drawn.splice(0),
      write: (d: string, done?: () => void) => {
        if (d !== '') drawn.push(d)
        if (d === 'screen 3') size += ' at screen 3'
        done?.()
      },
      resize: (cols: number, rows: number) => {
        size = `${cols}x${rows}`
        drawn.push(size)
      },
      options: {} as { windowsPty?: object },
    }
    const handlers = screenHandlers(term, (l) => (lost = l), () => void drawn.push('refit'))
    let opened = false
    const render = async (s: HostedSession) => {
      if (!opened && canAttach(s)) {
        opened = true
        await link.open(s.marker, { cols: 80, rows: 24 }, handlers)
      }
      await flush()
      return screenUnder({ ended: terminalBody(s, NOW, true).kind === 'stopped', lost, saved: undefined })
    }

    // Starting: no attach (not even a connect), while the host may not hold it yet.
    expect(canAttach(STARTING)).toBe(false)
    expect(await render(STARTING)).toEqual({ show: 'terminal' })
    expect(bridge.connect).not.toHaveBeenCalled()
    // Past the answer limit, a line says so. A late answer still attaches it.
    expect([START_ANSWER_MS - 1, START_ANSWER_MS].map((ms) => noAnswerLine(STARTING, START + ms))).toEqual([undefined, expect.stringMatching(/^The terminal didn't answer\. Claude may still start\./)])
    expect(noAnswerLine(LIVE, NOW)).toBeUndefined()
    expect(browserView(STARTING, START + START_ANSWER_MS).line).not.toMatch(/terminal started/)
    // Live: resize, then attach; the replay draws.
    expect(canAttach(LIVE)).toBe(true)
    expect(canAttach(WAITING)).toBe(true)
    await render(LIVE)
    expect(ports[0]!.sent.map((m) => m.type)).toEqual(['resize', 'attach'])
    ports[0]!.onmessage!({ data: { type: 'replay', id: LIVE.marker, data: 'screen 1' } })
    expect(drawn).toEqual(['screen 1'])

    // The host failed for good: the unavailable line in place of the terminal.
    hostState!('failed')
    expect(lost).toBe('unavailable')
    expect(await render(LIVE)).toEqual({ show: 'none', line: UNAVAILABLE })

    // The host restarted: the page connects again and attaches again; the replay brings the terminal back.
    hostState!('restarted')
    await flush()
    expect(ports).toHaveLength(2)
    expect(ports[1]!.sent.map((m) => m.type)).toEqual(['resize', 'attach'])
    ports[1]!.onmessage!({ data: { type: 'replay', id: LIVE.marker, data: 'screen 2' } })
    expect(lost).toBeUndefined()
    expect(drawn).toEqual(['screen 2'])
    expect(await render(LIVE)).toEqual({ show: 'terminal' })
    // Live data after it, acked once written.
    ports[1]!.onmessage!({ data: { type: 'data', id: LIVE.marker, data: 'more' } })
    expect(drawn).toEqual(['screen 2', 'more'])
    // Here the page's box sets the size. On Windows the host does, between two outputs, until the session ends.
    expect(handlers.hostSizes()).toBe(false)
    const windowsPty = { backend: 'conpty', buildNumber: 26_100 }
    ports[1]!.onmessage!({ data: { type: 'replay', id: LIVE.marker, data: 'screen 3', cols: 110, rows: 30, windowsPty } })
    expect([term.options.windowsPty, handlers.hostSizes(), size]).toEqual([windowsPty, true, '110x30 at screen 3'])
    ports[1]!.onmessage!({ data: { type: 'size', id: LIVE.marker, cols: 113, rows: 34, row: 4 } })
    ports[1]!.onmessage!({ data: { type: 'data', id: LIVE.marker, data: 'wider' } })
    expect(drawn).toEqual(['screen 3', '\x1b[4d', '113x34', 'wider'])
    ports[1]!.onmessage!({ data: { type: 'exit', id: LIVE.marker, exitCode: 0 } })
    expect([drawn.at(-1), handlers.hostSizes()]).toEqual(['refit', false])

    // A restart the host lost the session in: gone, and a live session reads unavailable.
    hostState!('restarted')
    await flush()
    ports[2]!.onmessage!({ data: { type: 'error', id: LIVE.marker, error: 'no session' } })
    expect(lost).toBe('gone')
    expect(await render(LIVE)).toEqual({ show: 'none', line: UNAVAILABLE })
  })

  it('view scrollback', () => {
    const look = { theme: {}, fontFamily: 'f', fontSize: 13 } as never
    const opts = (scrollback: number | undefined, ended = false) => terminalOptions({ look, scrollback, ended })
    // The session's value, else 5,000 (xterm's own default is 1,000).
    expect(opts(200).scrollback).toBe(200)
    expect(opts(100_000).scrollback).toBe(100_000)
    expect(opts(undefined).scrollback).toBe(5_000)
    expect(DEFAULT_SCROLLBACK).toBe(5_000)
    // The rest of today's options stay.
    expect(opts(undefined, true)).toMatchObject({ minimumContrastRatio: 4.5, cursorBlink: true, disableStdin: true, fontFamily: 'f' })
    expect(opts(undefined, false).disableStdin).toBe(false)
  })
})

describe('sideload stop line', () => {
  const BLOCKED = session({ state: 'ended', exitCode: 1, endedAt: END, hooked: false, prompted: false, blocked: 'sideload', resume: 'ok' })
  const LINE = "Claude couldn't start. Your organization's disableSideloadFlags setting blocks the plugins OpenAFlow loads."

  it('names disableSideloadFlags, offers no Resume, keeps Archive', () => {
    expect(SIDELOAD_LINE).toBe(LINE)
    const bar = stopBar(BLOCKED, NOW, true)
    expect(bar.cant).toBe(LINE)
    expect(bar.resume).toBe(false)
    const html = tab(BLOCKED, BRIDGE)
    expect(buttons(html)).toEqual(['Archive'])
    expect(elementsIn(html, 'code').map((c) => c.text)).toEqual(['disableSideloadFlags'])
    expect(html.replace(/<[^>]+>/g, '')).toContain(text(LINE))
    expect(html).not.toContain(RESUME_LINE)
    // Even with a resume reason, the sideload line wins and no Resume shows.
    expect(buttons(tab({ ...BLOCKED, resume: 'in use' }, BRIDGE))).toEqual(['Archive'])
  })

  it('shows the same line for a stopped session', () => {
    expect(stopBar({ ...BLOCKED, state: 'stopped' }, NOW, true).cant).toBe(LINE)
  })
})

describe('the stop bar', () => {
  const ID = '9d8e7f60-1a2b-4c3d-8e4f-5a6b7c8d9e0f'
  const plan = (status: string) => ['# Plan: Clock', '', '_Generated: 2026-11-01 · Status: active_', '', '## Sprint sequence', '', '| Sprint | Goal | Status | Depends on |', '|---|---|---|---|', `| one | One | ${status} | — |`, ''].join('\n')
  const pr = (state: PrStatus['state'], over: Partial<PrStatus> = {}): PrStatus => ({ number: 7, state, checks: 'pass', checkedAt: NOW, branch: 'task-clock', ...over })
  const repoOf = (over: Partial<BoardRepo> = {}, sprint = 'done'): BoardRepo => ({
    id: 'notes', name: 'notes', path: '/notes', source: 'registered', agents: [], claims: [], prs: [], hosted: [{ ...ENDED, plans: [{ slug: 'task-clock', at: START }] }],
    model: buildRepoModel({ 'pod-docs/README.md': '# pod docs\n\npod docs: 2\n', 'pod-docs/plans/clock.md': plan(sprint), 'pod-docs/handoff-queue.md': '# Handoff Queue\n' }),
    ...over,
  })
  const run = (over: Partial<RunSummary> = {}): RunSummary => ({ repoId: 'notes', repo: 'notes', plan: 'task-clock', fix: 'clock', id: ID, name: 'Add a clock', where: '', state: 'idle', ...over })
  const clockPlan = run({ plan: 'clock', fix: undefined })

  it('names the run and its kind, and says finished, not finished, or that the user decides', () => {
    const says = (repo: BoardRepo, r = run()) => stopWork(repo, r, ENDED, NOW)
    expect(says(repoOf(), run({ finishedAt: NOW }))).toEqual({ name: 'Add a clock', about: 'Task', finish: 'Finished.' })
    expect(says(repoOf(), clockPlan).about).toBe('Plan')
    const two: BoardRepo['saved'] = [{ id: ID, kind: 'work', ref: 'task-clock', others: ['task-side'], startedAt: START, sessions: [ENDED.marker] }]
    // What it still waits for.
    const waits: [BoardRepo, RunSummary, RegExp][] = [
      [repoOf({ prs: [pr('open')] }), run(), /PR #7 waits for its merge/],
      [repoOf({ prs: [pr('open', { isDraft: true })] }), run(), /PR #7 is a draft/],
      [repoOf({ prs: [pr('merged', { mergedAt: START })], branches: ['task-clock'] }), run(), /PR #7 merged, but Claude didn't clean up/],
      [repoOf({}, 'planned'), clockPlan, /its plan still has work to do/],
      [repoOf({ prs: [pr('open')] }), run({ state: 'blocked' }), /your answer/],
      // Of two branches in one run, the one that is still open. Then the one that has no PR yet.
      [repoOf({ prs: [pr('merged', { mergedAt: START }), pr('open', { number: 8, branch: 'task-side' })], saved: two }), run(), /PR #8 waits for its merge/],
      [repoOf({ prs: [pr('merged', { mergedAt: START })], branches: ['task-side'], saved: two }), run(), /its branch task-side has no PR yet/],
    ]
    for (const [repo, r, what] of waits) {
      expect(finishLine(repo, r, NOW)).toMatch(/^Not finished yet: /)
      expect(finishLine(repo, r, NOW)).toMatch(what)
    }
    // No PR, or one that was closed without a merge: only the user knows.
    for (const [repo, r] of [[repoOf(), run()], [repoOf(), run({ plan: undefined, fix: undefined })], [repoOf({ prs: [pr('closed')] }), run()]] as const) expect(finishLine(repo, r, NOW)).toMatch(/only you can say/)
    // All of it is on the bar.
    const bar = partIn(tab({ ...ENDED, resume: 'ok' }, BRIDGE), 'stop-bar').text
    for (const part of [WORK.name, WORK.about, WORK.finish!]) expect(bar).toContain(part)
  })

  it('a session in no run says so, and has no Archive', () => {
    const work = stopWork(repoOf(), run({ plan: undefined, fix: undefined, id: undefined, name: undefined }), ENDED, NOW)
    expect(work).toEqual({ name: 'Plan session', about: 'In no run' })
    const html = renderToStaticMarkup(createElement(TerminalTab, { repoId: 'notes', repoPath: '/notes', session: { ...ENDED, resume: 'ok' }, now: NOW, bridge: BRIDGE, work: () => work }))
    expect(buttons(html)).toEqual(['Resume'])
    expect(html).not.toContain('Archive')
  })
})
