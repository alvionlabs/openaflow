// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { buildRepoModel, listRuns, type BoardRepo, type HostedSession } from '@openaflow/model'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { elementsIn, partIn, partsIn, statusesIn, tabsIn } from '../../../../test/markup.ts'
import { DESKTOP_TERMINAL } from '../flow/next-step.ts'
import { RunsScreen } from '../RunsScreen.tsx'

const NOW = Date.UTC(2026, 9, 20, 12)

describe('terminal tab on the screen', () => {
  /** Renders with `window.openaflow.connectTerminals` on the page, as the desktop app's preload puts it. */
  function inDesktop<T>(fn: () => T): T {
    const w = window as unknown as { openaflow?: unknown }
    const before = w.openaflow
    w.openaflow = { connectTerminals: () => Promise.resolve() }
    try {
      return fn()
    } finally {
      if (before === undefined) delete w.openaflow
      else w.openaflow = before
    }
  }
  const session = (over: Partial<HostedSession> = {}): HostedSession => ({
    marker: '7f3c9a12-0000-4000-8000-00000000abcd',
    sessionId: 'sess-x',
    liveSession: 'sess-x',
    sessions: ['sess-x'],
    skill: 'plan',
    startedAt: NOW - 120_000,
    state: 'live',
    hooked: true,
    prompted: true,
    ...over,
  })
  const files = { 'pod-docs/README.md': '# pod docs\n\npod docs: 2\n', 'pod-docs/handoff-queue.md': '' }
  const bare = (extra: Partial<BoardRepo> = {}): BoardRepo => ({ id: 'notes', name: 'notes-app', path: '/n', source: 'registered', model: buildRepoModel(files), agents: [], prs: [], claims: [], ...extra })
  const tabStore = (value: string | null) => {
    let v = value
    return { getItem: () => v, setItem: (_k: string, x: string) => void (v = x), removeItem: () => void (v = null) }
  }
  function screen(repo: BoardRepo, tab: string | null = null): string {
    const board = { generatedAt: NOW, gh: 'ok' as const, repos: [repo], actions: [] }
    const runs = listRuns(board, NOW)
    const selected = runs.find((r) => r.plan === undefined)!
    return renderToStaticMarkup(createElement(RunsScreen, { board, stream: 'live', runs, selected, view: 'pipeline', slice: undefined, now: NOW, storage: tabStore(tab) }))
  }
  const text = (html: string) => html.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim()
  /** The browser build's line under the card: a live region that starts with the session's dot and word. */
  const noteOf = (html: string) => elementsIn(html, 'div').filter((e) => e.attrs['role'] === 'status' && statusesIn(e.html).length > 0)
  /** Each tab, and whether it shows the dot of a running session. */
  const tabsOf = (html: string) => tabsIn(html).map((t) => ({ ...t, dot: statusesIn(t.html).some((s) => s.tone === 's-run') }))

  it('tab order', () => {
    // In the desktop app, a row with a hosted session lists Terminal after Waiting and Log.
    const live = bare({ hosted: [session()] })
    const desk = inDesktop(() => screen(live))
    expect(tabsOf(desk).map((t) => t.label)).toEqual(['Waiting 0', 'Log', 'Terminal'])
    // Closed until opened; its dot shows while the session runs.
    expect(tabsOf(desk).map((t) => t.open)).toEqual([false, false, false])
    expect(tabsOf(desk).map((t) => t.dot)).toEqual([false, false, true])
    expect(partsIn(desk, 'terminal-panel')).toEqual([])

    // A stored Terminal opens it: the panel holds the terminal.
    const open = inDesktop(() => screen(live, 'terminal'))
    expect(tabsOf(open).map((t) => t.open)).toEqual([false, false, true])
    expect(partsIn(partIn(open, 'terminal-panel').html, 'term')).toHaveLength(1)

    // An ended session: the tab stays, with no dot, and opens on the stop bar.
    const ended = bare({ hosted: [session({ state: 'ended', exitCode: 0, endedAt: NOW - 60_000 })] })
    const stop = inDesktop(() => screen(ended, 'terminal'))
    expect(tabsOf(stop).map((t) => [t.label, t.dot])).toEqual([['Waiting 0', false], ['Log', false], ['Terminal', false]])
    expect(partsIn(partIn(stop, 'terminal-panel').html, 'stop-bar')).toHaveLength(1)

    // No hosted session: no Terminal tab, and a stored Terminal reads closed.
    const none = inDesktop(() => screen(bare(), 'terminal'))
    expect(tabsOf(none).map((t) => t.label)).toEqual(['Waiting 0', 'Log'])
    expect(partsIn(none, 'terminal-panel')).toEqual([])

    // The browser build: no Terminal tab, a stored Terminal reads closed, and the session's status shows under the card.
    const web = screen(live, 'terminal')
    expect(tabsOf(web).map((t) => t.label)).toEqual(['Waiting 0', 'Log'])
    expect(partsIn(web, 'terminal-panel')).toEqual([])
    expect(noteOf(web).map((n) => statusesIn(n.html))).toEqual([[{ word: 'Live', tone: 's-run' }]])
    // The running card already says to open the desktop app: the note doesn't say it twice.
    expect(text(web).split(DESKTOP_TERMINAL).length - 1).toBe(1)
    // An ended session's card has no desktop note, so the line under it says it.
    const webEnded = screen(ended)
    expect(noteOf(webEnded).map((n) => statusesIn(n.html))).toEqual([[{ word: 'Ended · Claude exited', tone: 's-idle' }]])
    expect(text(webEnded).split(DESKTOP_TERMINAL).length - 1).toBe(1)
  })
})
