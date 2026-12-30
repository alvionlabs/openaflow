// @vitest-environment jsdom
import { act, within } from '@testing-library/react'
import { createElement, type ComponentProps } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { buildRepoModel, listRows, START_TEXT_MAX, type Board, type BoardRepo } from '@openaflow/model'
import { renderDom, type Dom } from '../../../../test/dom.ts'
import { createReloadFlag } from '../../../reload-flag.ts'
import { newSessionHash, parseNewSession } from '../../../selection.ts'
import { RunsScreen } from '../RunsScreen.tsx'
import { DRAFT_KEY, useDraft } from './draft.ts'

// The New session page in the whole screen, with the server faked at `fetch`. The rules of the flow are in
// new-session-flow.test.ts.

vi.mock('../terminal/TerminalView.tsx', () => ({ TerminalView: () => null }))

const NOW = Date.UTC(2026, 11, 26, 12)
const README = '# pod docs\n\npod docs: 2\n'
const DOCS = { 'pod-docs/README.md': README }
const SET_UP = {
  '.openaflow/': '',
  '.openaflow/workflows/claude-pod/': '',
  '.openaflow/workflows/claude-pod/workflow.json': '{"source":"claude-pod","version":"0.0.1"}',
  '.openaflow/workflows/claude-pod/state/README.md': README,
}
const repoOf = (id: string, files: Record<string, string> = SET_UP, over: Partial<BoardRepo> = {}): BoardRepo => ({
  id,
  name: id,
  path: `/work/${id}`,
  source: 'registered',
  model: buildRepoModel(files),
  agents: [],
  prs: [],
  claims: [],
  ...over,
})
const boardOf = (...repos: BoardRepo[]): Board => ({ generatedAt: NOW, gh: 'ok', repos, workflow: { source: 'claude-pod', version: '0.0.2' } })

type Sent = { path: string; body: unknown; answer: (status: number, body: object) => Promise<void> }
let sent: Sent[] = []
const stops: (() => void)[] = []
beforeEach(() => {
  sent = []
  Object.assign(window, { openaflow: { connectTerminals: () => Promise.resolve() } })
  const meta = document.createElement('meta')
  meta.name = 'openaflow-token'
  meta.content = 'k'
  document.head.append(meta)
  vi.stubGlobal('fetch', (path: string, init: RequestInit) =>
    new Promise<Response>((resolve) => {
      const answer = (status: number, body: object) => act(async () => resolve(new Response(JSON.stringify(body), { status })))
      sent.push({ path, body: JSON.parse(String(init.body)), answer })
    }),
  )
  vi.spyOn(console, 'warn').mockImplementation(() => {})
})
afterEach(() => {
  for (const stop of stops.splice(0)) stop()
  delete (window as { openaflow?: unknown }).openaflow
  document.querySelector('meta[name="openaflow-token"]')?.remove()
  window.sessionStorage.clear()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

/** The screen with the draft that App keeps for it. */
const Screen = (props: ComponentProps<typeof RunsScreen>) => createElement(RunsScreen, { ...props, draft: useDraft() })

/** The screen on `hash`, as App draws it: `navigate` and the links move it, and `board` gives it a new Board. */
function open(board: Board, hash = '#new/notes') {
  let at = hash
  const view = () => {
    const rows = listRows(board, NOW)
    const selected = parseNewSession(at) || at === '#settings' ? undefined : (rows.find((r) => `#/${r.repoId}` === at) ?? rows[0])
    return createElement(Screen, {
      board,
      stream: 'live',
      runs: rows,
      selected,
      view: 'pipeline',
      slice: undefined,
      now: NOW,
      reloadFlag: createReloadFlag(),
      navigate: (h: string) => go(h),
      newSession: parseNewSession(at),
      settings: at === '#settings' ? { back: hash } : undefined,
    })
  }
  let dom: Dom | undefined
  // The screen can ask for a hash as it first draws, before there is a page to draw again.
  const go = (h: string) => {
    at = h
    dom?.rerender(view())
  }
  dom = renderDom(view())
  if (at !== hash) dom.rerender(view())
  // The empty hash is the last test's cleanup, which arrives late.
  const follow = () => window.location.hash !== '' && go(window.location.hash)
  window.addEventListener('hashchange', follow)
  stops.push(() => window.removeEventListener('hashchange', follow))
  return Object.assign(dom, { go, at: () => at, newBoard: (b: Board) => ((board = b), dom!.rerender(view())) })
}
const field = (dom: Dom) => dom.getByRole('textbox') as HTMLTextAreaElement
const start = (dom: Dom) => dom.getByRole('button', { name: /^Start/ }) as HTMLButtonElement
const skills = (dom: Dom) => within(dom.getByRole('group', { name: 'Use a skill' }))
const skill = (dom: Dom, name: string) => skills(dom).getByRole('button', { name })
const picked = (dom: Dom) => skills(dom).queryAllByRole('button', { pressed: true }).map((r) => r.textContent)
/** What a screen reader says after the name of `el`. */
const describedBy = (el: HTMLElement) => (el.getAttribute('aria-describedby') ?? '').split(' ').map((id) => document.getElementById(id)?.textContent ?? '').join(' ')
const LIVE = { marker: 'm1', sessionId: 's', liveSession: 's', sessions: ['s'], skill: 'plan' as const, startedAt: NOW, state: 'live' as const, hooked: false, prompted: false }
const STARTED = { outcome: 'started', marker: 'm1', logged: true }
/** The repo that the list shows as picked. */
const repoName = (dom: Dom) => dom.getByRole('combobox', { name: 'Repo' }).querySelector('[data-slot="select-value"]')?.textContent
const main = (dom: Dom) => within(dom.getByRole('main'))

describe('the New session page', () => {
  it('starts in the picked repo with the picked skill, by Enter, and never sends a line break', async () => {
    const dom = open(boardOf(repoOf('notes')))
    expect(document.activeElement).toBe(field(dom))
    // No run is selected in the sidebar.
    expect(dom.queryByRole('link', { current: true })).toBeNull()
    expect(skills(dom).getAllByRole('button').map((r) => r.textContent)).toEqual(['Plan', 'Task', 'Ship', 'Research', 'Idea'])
    await dom.user.type(field(dom), 'add a clock')
    await dom.user.paste('\nand\r\n  a date')
    await dom.user.keyboard('{Shift>}{Enter}{/Shift}')
    expect(sent).toEqual([])
    await dom.user.click(skill(dom, 'Task'))
    expect(main(dom).getByText('One change, one PR.')).toBeTruthy()
    await dom.user.click(field(dom))
    await dom.user.keyboard('{Enter}')
    expect(sent.map((s) => [s.path, s.body])).toEqual([['/api/actions/new-session', { repoId: 'notes', skill: 'task', text: 'add a clock and a date' }]])
    // Busy: nothing more can start, and the text can't change.
    await dom.user.keyboard('{Enter}')
    expect(sent).toHaveLength(1)
    expect([start(dom).disabled, start(dom).textContent, field(dom).readOnly]).toEqual([true, 'Starting…', true])
  })

  it('starts a talk with no skill: one can be picked and cleared by keys, and its line shows only while it is picked', async () => {
    const dom = open(boardOf(repoOf('notes')))
    const line = () => main(dom).queryByText('One change, one PR.')
    expect([picked(dom), line()]).toEqual([[], null])
    await dom.user.type(field(dom), '/pod:autopilot tags')
    // One tab stop for the skills. The arrow keys move the focus and pick nothing.
    await dom.user.tab()
    await dom.user.keyboard('{ArrowRight}')
    expect([document.activeElement, picked(dom)]).toEqual([skill(dom, 'Task'), []])
    await dom.user.keyboard('{Enter}')
    expect([picked(dom), line() === null, sent]).toEqual([['Task'], false, []])
    await dom.user.keyboard(' ')
    expect([picked(dom), line()]).toEqual([[], null])
    await dom.user.tab()
    expect(document.activeElement).toBe(start(dom))
    await dom.user.keyboard('{Enter}')
    expect(sent.map((s) => s.body)).toEqual([{ repoId: 'notes', skill: 'plain', text: '/pod:autopilot tags' }])
  })

  it('starts a skill also when its text begins with a slash, such as a route of the app', async () => {
    const dom = open(boardOf(repoOf('notes')))
    await dom.user.type(field(dom), '/login returns 500')
    await dom.user.click(skill(dom, 'Task'))
    expect(describedBy(field(dom))).toBe('')
    await dom.user.click(start(dom))
    expect(sent.map((s) => s.body)).toEqual([{ repoId: 'notes', skill: 'task', text: '/login returns 500' }])
  })

  it('keeps a text that is too long whole, says by how much, and starts once it fits', async () => {
    const dom = open(boardOf(repoOf('notes')))
    // Counted as the server counts: an emoji and a line break are one character each, and the space at the ends is none.
    const fits = `\u{1F642}\n${'x'.repeat(START_TEXT_MAX - 2)}`
    await dom.user.click(field(dom))
    await dom.user.paste(` ${fits}`)
    expect([start(dom).disabled, describedBy(field(dom))]).toEqual([false, ''])
    await dom.user.paste(`${'y'.repeat(1233)}z`)
    expect(field(dom).value).toBe(` ${fits.replace('\n', ' ')}${'y'.repeat(1233)}z`)
    expect([start(dom).disabled, field(dom).getAttribute('aria-invalid')]).toEqual([true, 'true'])
    expect(describedBy(field(dom))).toContain('1,234 characters')
    await dom.user.keyboard('{Enter}')
    expect(sent).toEqual([])
    field(dom).setSelectionRange(field(dom).value.length - 1234, field(dom).value.length)
    // The spaces at the ends don't count, so they don't go out: with them, the request could be too large.
    await dom.user.keyboard('{Backspace}{Enter}')
    expect(sent.map((s) => s.body)).toEqual([{ repoId: 'notes', skill: 'plain', text: fits.replace('\n', ' ') }])
  })

  it('keeps the text through a new Board, another repo and kind, a failed start, another page, and a reload', async () => {
    const notes = repoOf('notes')
    const dom = open(boardOf(notes, repoOf('web')))
    const kept = (text = 'add a clock') => expect(field(dom).value).toBe(text)
    await dom.user.type(field(dom), 'add a clock')
    dom.newBoard(boardOf({ ...notes }, repoOf('web')))
    kept()
    await dom.user.click(skill(dom, 'Ship'))
    await dom.user.click(dom.getByRole('combobox', { name: 'Repo' }))
    await dom.user.click(await dom.findByRole('option', { name: 'web' }))
    expect(dom.at()).toBe(newSessionHash('web'))
    kept()
    // A refusal: the box says why, Start is on again, and has the focus it lost.
    start(dom).focus()
    await dom.user.keyboard('{Enter}')
    // Chromium drops the focus of a button that turns off; jsdom doesn't.
    act(() => start(dom).blur())
    await sent[0]!.answer(409, { error: 'run wrapper: exit 3: bad option' })
    expect(dom.getByRole('alert').textContent).toMatch(/Your run wrapper failed:.*exit 3: bad option/)
    expect(document.activeElement).toBe(start(dom))
    kept()
    expect(sent[0]!.body).toMatchObject({ repoId: 'web', skill: 'ship' })
    // Open settings, then back.
    await dom.user.click(dom.getByRole('button', { name: 'Open settings' }))
    await dom.waitFor(() => expect(dom.queryByRole('textbox', { name: 'What do you want to do?' })).toBeNull())
    act(() => dom.go('#new/web'))
    kept()
    expect(picked(dom)).toEqual(['Ship'])
    // The window reloads. The draft is in the storage only for that moment.
    expect(window.sessionStorage.getItem(DRAFT_KEY)).toBeNull()
    window.dispatchEvent(new Event('pagehide'))
    dom.unmount()
    stops.splice(0).forEach((stop) => stop())
    const again = open(boardOf(notes), '#new/notes')
    expect([field(again).value, picked(again)]).toEqual(['add a clock', ['Ship']])
    expect(window.sessionStorage.getItem(DRAFT_KEY)).toBeNull()
  })

  it('an error about one repo leaves with that repo, and one that comes later names it', async () => {
    const dom = open(boardOf(repoOf('notes'), repoOf('web')))
    const refuse = (i: number) => sent[i]!.answer(409, { error: 'session starting' })
    const alert = () => dom.queryByRole('alert')?.textContent ?? null
    const WORDS = 'A session is already starting in this repo'
    await dom.user.type(field(dom), 'add a clock{Enter}')
    await refuse(0)
    // A new Board of the same repo keeps it.
    dom.newBoard(boardOf(repoOf('notes'), repoOf('web')))
    expect(alert()).toBe(WORDS)
    // By the list.
    await dom.user.click(dom.getByRole('combobox', { name: 'Repo' }))
    await dom.user.click(await dom.findByRole('option', { name: 'web' }))
    expect([alert(), field(dom).value]).toEqual([null, 'add a clock'])
    await dom.user.click(start(dom))
    await refuse(1)
    expect(alert()).toBe(WORDS)
    // By a +.
    await dom.user.click(dom.getByRole('link', { name: 'New session in notes' }))
    await dom.waitFor(() => expect(repoName(dom)).toBe('notes'))
    expect([alert(), field(dom).value]).toEqual([null, 'add a clock'])
    // The + of another repo while the start is out: the answer is about the first one.
    await dom.user.click(start(dom))
    await dom.user.click(dom.getByRole('link', { name: 'New session in web' }))
    await dom.waitFor(() => expect(repoName(dom)).toBe('web'))
    await dom.user.type(field(dom), '{Enter}')
    await refuse(2)
    expect(alert()).toBe(`notes: ${WORDS}`)
  })

  it('a refused text takes the focus back to the field, which points at its error', async () => {
    const dom = open(boardOf(repoOf('notes')))
    await dom.user.type(field(dom), 'x')
    await dom.user.click(start(dom))
    await sent[0]!.answer(400, { error: 'bad text' })
    const error = dom.getByRole('alert')
    expect(document.activeElement).toBe(field(dom))
    expect(field(dom).getAttribute('aria-describedby')).toBe(error.id)
    // The same text would fail again: Start is off, also by Enter, until it changes.
    expect(start(dom).disabled).toBe(true)
    await dom.user.keyboard('{Enter}')
    expect(sent).toHaveLength(1)
    await dom.user.type(field(dom), 'y')
    expect([start(dom).disabled, dom.queryByRole('alert')]).toEqual([false, null])
  })

  it.each(['before', 'after'])('a started session clears the text and opens its repo on the Terminal tab, on the Board %s the answer', async (when) => {
    const notes = repoOf('notes')
    const dom = open(boardOf(notes))
    const onBoard = () => dom.newBoard(boardOf({ ...notes, hosted: [LIVE] }))
    await dom.user.type(field(dom), 'add a clock{Enter}')
    if (when === 'before') onBoard()
    await sent[0]!.answer(200, STARTED)
    if (when === 'after') onBoard()
    await dom.waitFor(() => expect(window.location.hash).toBe('#/notes'))
    await dom.waitFor(() => expect(dom.getByRole('tab', { name: /Terminal/ }).getAttribute('aria-selected')).toBe('true'))
    act(() => dom.go('#new/notes'))
    expect(field(dom).value).toBe('')
  })

  it('a session that starts after the user left clears its text, and never a newer one', async () => {
    const dom = open(boardOf(repoOf('notes')))
    const leaveAndBack = () => (act(() => dom.go('#/notes')), act(() => dom.go('#new/notes')))
    await dom.user.type(field(dom), 'add a clock{Enter}')
    leaveAndBack()
    expect(field(dom).value).toBe('add a clock')
    await sent[0]!.answer(200, STARTED)
    expect(field(dom).value).toBe('')
    await dom.user.type(field(dom), 'add a date{Enter}')
    leaveAndBack()
    await dom.user.type(field(dom), ' picker')
    await sent[1]!.answer(200, STARTED)
    expect(field(dom).value).toBe('add a date picker')
    // The pick, too: [picked at the start, pressed after it, text typed after it, what is left].
    const cases: [string | undefined, string | undefined, string, [string, string[]]][] = [
      ['Task', undefined, '', ['', []]],
      ['Task', 'Plan', '', ['', ['Plan']]],
      [undefined, 'Plan', '', ['', ['Plan']]],
      // Cleared after the start.
      ['Task', 'Task', '', ['', []]],
      // A new text goes on with the skill that shows beside it.
      ['Task', undefined, ' and a date', ['a clock and a date', ['Task']]],
      ['Task', 'Plan', ' and a date', ['a clock and a date', ['Plan']]],
    ]
    for (const text of ['', 'a clock']) {
      for (const [before, after, more, left] of text === '' ? cases.slice(0, 4) : cases) {
        await dom.user.clear(field(dom))
        for (const name of picked(dom)) await dom.user.click(skill(dom, name!))
        if (text !== '') await dom.user.type(field(dom), text)
        if (before !== undefined) await dom.user.click(skill(dom, before))
        await dom.user.click(start(dom))
        leaveAndBack()
        if (after !== undefined) await dom.user.click(skill(dom, after))
        if (more !== '') await dom.user.type(field(dom), more)
        await sent.at(-1)!.answer(200, STARTED)
        expect([field(dom).value, picked(dom)], JSON.stringify([text, before, after, more])).toEqual(left)
      }
    }
  })

  it('New session in the sidebar opens the repo of the last run, and brings the focus back to the text', async () => {
    const dom = open(boardOf(repoOf('alpha'), repoOf('notes')), '#/notes')
    dom.go('#settings')
    const link = dom.getByRole('link', { name: 'New session' })
    expect(link.getAttribute('href')).toBe('#new/notes')
    await dom.user.click(link)
    await dom.waitFor(() => expect(document.activeElement).toBe(field(dom)))
    skill(dom, 'Plan').focus()
    await dom.user.click(link)
    expect(document.activeElement).toBe(field(dom))
    // From the start, with no run seen: the first repo.
    dom.unmount()
    stops.splice(0).forEach((stop) => stop())
    const fresh = open(boardOf(repoOf('alpha'), repoOf('notes')), '#new')
    expect(repoName(fresh)).toBe('alpha')
  })

  it('never starts in another repo when the picked one leaves the board', async () => {
    const dom = open(boardOf(repoOf('alpha'), repoOf('notes')))
    await dom.user.type(field(dom), 'add a clock')
    dom.newBoard(boardOf(repoOf('alpha')))
    expect(main(dom).getByText(/isn't on the board anymore/)).toBeTruthy()
    expect([start(dom).disabled, field(dom).value]).toEqual([true, 'add a clock'])
    await dom.user.type(field(dom), '{Enter}')
    expect(sent).toEqual([])
    await dom.user.click(dom.getByRole('combobox', { name: 'Repo' }))
    await dom.user.click(await dom.findByRole('option', { name: 'alpha' }))
    expect(start(dom).disabled).toBe(false)
  })

  it('tells two repos with one name apart, in the list and once picked', async () => {
    const twin = (id: string, path: string) => repoOf(id, SET_UP, { name: 'notes', path })
    const dom = open(boardOf(twin('a', '/home/me/notes'), twin('b', '/work/notes')), '#new/b')
    expect(repoName(dom)).toBe('noteswork')
    await dom.user.click(dom.getByRole('combobox', { name: 'Repo' }))
    expect((await dom.findAllByRole('option')).map((o) => o.textContent)).toEqual(['notesme', 'noteswork'])
  })

  it('has the workflow lines after Start: Use, then for a repo that is not set up the offer, its warning before the button', async () => {
    const dom = open(boardOf(repoOf('notes'), repoOf('old', DOCS)))
    const after = (el: HTMLElement) => Boolean(start(dom).compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING)
    const use = dom.getByRole('button', { name: 'Use 0.0.2' })
    expect(after(use)).toBe(true)
    expect(main(dom).getByText('Workflow: claude-pod 0.0.2')).toBeTruthy()
    await dom.user.click(use)
    expect(sent[0]).toMatchObject({ path: '/api/actions/use-workflow-version', body: { repoId: 'notes' } })
    expect(start(dom).disabled).toBe(true)
    await sent[0]!.answer(200, { outcome: 'updated', logged: true })
    expect(document.activeElement).toBe(field(dom))

    dom.go('#new/old')
    const setUp = dom.getByRole('button', { name: 'Set up' })
    const warning = main(dom).getByText(/Its pod-docs\/ runs will no longer show on the board\./)
    expect(after(setUp)).toBe(true)
    expect(Boolean(warning.compareDocumentPosition(setUp) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true)
    expect(start(dom).disabled).toBe(false)
  })

  it('a stale token says to reload, with the one Reload in the banner', async () => {
    const dom = open(boardOf(repoOf('notes')))
    await dom.user.type(field(dom), 'x{Enter}')
    await sent[0]!.answer(403, { error: 'bad token' })
    expect(dom.getAllByRole('alert').map((a) => a.textContent)).toContain('Reload, then try again')
    expect(main(dom).queryByRole('button', { name: 'Reload' })).toBeNull()
  })

  it('in the browser version it says where a session starts, and with no repo what to do first', () => {
    const none = open(boardOf(), '#new')
    expect(main(none).getByText(/Press Add repo/)).toBeTruthy()
    none.unmount()
    delete (window as { openaflow?: unknown }).openaflow
    const dom = open(boardOf(repoOf('notes')))
    expect(main(dom).getByText('Open the desktop app to start a session.')).toBeTruthy()
    expect(dom.queryByRole('textbox')).toBeNull()
  })
})
