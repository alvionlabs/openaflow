import { afterEach, describe, expect, it, vi } from 'vitest'
import { buildRepoModel, type Board, type BoardRepo, type HostedSession, type NewSessionResult } from '@openaflow/model'
import { RELOAD, RESTARTED, NEED_RELOAD, UNREACHABLE, type ActionReply } from '../../../actions-client.ts'
import {
  SETUP_ERRORS,
  SETUP_OFFER,
  USE_ERRORS,
  setupOffer,
  setupWarning,
  versionLine,
  workflowNotice,
  BAD_TEXT,
  MARKER_WAIT_MS,
  NOT_SHOWN,
  PLAIN_DASH,
  START_ERRORS,
  createNewSessionFlow,
  createTypedLines,
  cannotStart,
  kindFor,
  kindsFor,
  oneLine,
  type NewSessionInput,
  type NewSessionState,
} from './new-session-flow.ts'
import { PODDOCS_WARNING } from '../../../add-repo.ts'

const MARKER = '7f3c9a12-0000-4000-8000-000000000001'

const session = (over: Partial<HostedSession> = {}): HostedSession => ({
  marker: MARKER,
  sessionId: 'sess-1',
  liveSession: 'sess-1',
  sessions: ['sess-1'],
  skill: 'plan',
  startedAt: 0,
  state: 'live',
  hooked: false,
  prompted: false,
  ...over,
})
const repo = (hosted?: HostedSession[], id = 'notes'): BoardRepo =>
  ({ id, name: id, path: `/${id}`, source: 'registered', model: {} as BoardRepo['model'], agents: [], prs: [], claims: [], ...(hosted ? { hosted } : {}) }) as BoardRepo

type Reply = ActionReply<NewSessionResult>
const ok = (over: Partial<NewSessionResult> = {}): Reply => ({ ok: true, data: { outcome: 'started', marker: MARKER, logged: true, ...over } })
const fail = (status: number, message: string): Reply => ({ ok: false, status, message })

/** A flow with a post that answers when the test says, and every move recorded. */
function setup() {
  let answer: (r: Reply) => void = () => {}
  const post = vi.fn((_path: string, _body: object) => new Promise<Reply>((res) => (answer = res)))
  const moves: string[] = []
  const states: NewSessionState[] = []
  const typed = createTypedLines()
  vi.useFakeTimers()
  const flow = createNewSessionFlow((s) => states.push(s), {
    post: post as never,
    go: (hash) => moves.push(`go ${hash}`),
    openTab: () => moves.push('tab terminal'),
    typed,
  })
  const reply = async (r: Reply) => {
    answer(r)
    await vi.advanceTimersByTimeAsync(0)
  }
  return { flow, post, moves, states, typed, reply }
}
const input = (over: Partial<NewSessionInput> = {}): NewSessionInput => ({ repoId: 'notes', skill: 'plan', text: 'add tags to notes', ...over })

// `setup` turns fake timers on.
afterEach(() => void vi.useRealTimers())

describe('new session flow', () => {
  it('start', async () => {
    const { flow, post, moves, reply } = setup()
    expect(flow.state()).toMatchObject({ kind: 'idle' })
    flow.start(input())
    // Busy at once; a second press posts nothing.
    expect(flow.state().kind).toBe('starting')
    flow.start(input({ text: 'again' }))
    expect(post).toHaveBeenCalledTimes(1)
    expect(post).toHaveBeenCalledWith('new-session', { repoId: 'notes', skill: 'plan', text: 'add tags to notes' })

    // Started: still busy, waiting for the marker on the Board. A Board without it moves nothing.
    await reply(ok())
    expect(flow.state()).toMatchObject({ kind: 'waiting', marker: MARKER })
    flow.board(repo())
    flow.board(repo([session({ marker: 'other' })]))
    expect(moves).toEqual([])
    expect(flow.state().kind).toBe('waiting')

    // The marker on the Board: to its repo's page, then its Terminal tab; the form is free again.
    flow.board(repo([session()]))
    expect(moves).toEqual(['go #/notes', 'tab terminal'])
    expect(flow.state()).toEqual({ kind: 'idle', done: true })
    // The wait's timer is gone: nothing more happens.
    await vi.advanceTimersByTimeAsync(MARKER_WAIT_MS)
    expect(moves).toEqual(['go #/notes', 'tab terminal'])
    vi.useRealTimers()
  })

  it('moves at once when the Board listed the marker before the answer', async () => {
    const { flow, moves, reply } = setup()
    flow.start(input({ repoId: 'a b', skill: 'plain', text: '' }))
    flow.board(repo([session()], 'a b'))
    expect(moves).toEqual([])
    await reply(ok())
    expect(moves).toEqual(['go #/a%20b', 'tab terminal'])
    vi.useRealTimers()
  })

  it('where a start goes', async () => {
    const run = '3c1f0e52-8f1d-4a55-9b0e-1d2c3b4a5f60'
    const saved = (over: object) => ({ ...repo([session()]), saved: [{ kind: 'work' as const, startedAt: 0, sessions: [MARKER], ...over }] }) as BoardRepo
    const after = async (answer: Partial<NewSessionResult>, ...boards: BoardRepo[]) => {
      const { flow, moves, reply } = setup()
      flow.start(input())
      await reply(ok(answer))
      expect(moves).toEqual([])
      boards.forEach((b) => flow.board(b))
      return moves
    }
    // Only once the Board lists the run: before that, its hash would open the page of the repo.
    expect(await after({ run }, repo())).toEqual([])
    expect(await after({ run }, repo(), saved({ id: run }))).toEqual([`go #/notes/run/${run}`, 'tab terminal'])
    // The session was fast: its run joined another one before the first Board.
    expect(await after({ run }, saved({ id: 'b', ref: 'tags', was: [run] }))).toEqual([`go #/notes/run/${run}`, 'tab terminal'])
    // No run was saved, or the store failed since: the session is on the page of its repo.
    expect(await after({}, repo([session()]))).toEqual(['go #/notes', 'tab terminal'])
    expect(await after({ run }, repo([session()]))).toEqual(['go #/notes', 'tab terminal'])
  })

  it('follows the session to its repo when the id of the repo changed while it started', async () => {
    const { flow, moves, reply } = setup()
    flow.board(repo())
    flow.start(input())
    await reply(ok())
    flow.board(repo([session()], 'notes~2'))
    expect(moves).toEqual(['go #/notes~2', 'tab terminal'])
  })

  it('offers Map only where the docs are missing or old, and picks it first there', () => {
    const ids = (r: BoardRepo) => kindsFor(r).map((k) => k.id)
    const KINDS = ['plain', 'plan', 'task', 'ship', 'research', 'idea']
    const unmapped = withFiles({ '.openaflow/': '', '.openaflow/workflows/claude-pod/': '' })
    const docs = (version: number) => withFiles({ '.openaflow/': '', '.openaflow/workflows/claude-pod/': '', '.openaflow/workflows/claude-pod/state/README.md': `# pod docs\n\npod docs: ${version}\n` })
    for (const r of [unmapped, docs(1)]) {
      expect(ids(r)).toEqual(['init', ...KINDS])
      expect(kindFor(r, undefined).id).toBe('init')
      expect(kindFor(r, 'task').id).toBe('task')
    }
    for (const r of [docs(2), LEGACY(), NO_DOCS(), docs(3)]) {
      expect(ids(r)).toEqual(KINDS)
      expect(kindFor(r, undefined).id).toBe('plan')
      // Map was picked, and its docs came: the pick falls back.
      expect(kindFor(r, 'init').id).toBe('plan')
    }
    // No session starts in a repo that can't be read, or whose docs are newer than the app.
    expect([unmapped, docs(1), docs(2), LEGACY(), NO_DOCS()].map(cannotStart)).toEqual(Array(5).fill(undefined))
    expect(cannotStart(docs(3))).toMatch(/Update OpenAFlow/)
    expect(cannotStart({ ...docs(2), error: 'repo folder not found' })).toMatch(/repo folder not found/)
  })

  it('makes one line of any text, as the server asks', () => {
    expect(oneLine('one\r\n  two \n\n\tthree\tfour')).toBe('one two three four')
    expect(oneLine(' a  b ')).toBe(' a  b ')
  })

  it('marker never shows', async () => {
    const { flow, moves, states, reply } = setup()
    flow.start(input())
    await reply(ok())
    await vi.advanceTimersByTimeAsync(MARKER_WAIT_MS - 1)
    expect(flow.state().kind).toBe('waiting')
    await vi.advanceTimersByTimeAsync(1)
    // Busy ends, with no move, and a note says the session started.
    expect(flow.state()).toEqual({ kind: 'idle', done: true, note: NOT_SHOWN })
    expect(moves).toEqual([])
    // A late Board with the marker moves nothing.
    flow.board(repo([session()]))
    expect(moves).toEqual([])
    expect(states.map((s) => s.kind)).toEqual(['starting', 'waiting', 'idle'])
    vi.useRealTimers()
  })

  it('dispose drops the answer and the wait', async () => {
    const { flow, moves, reply } = setup()
    flow.start(input())
    flow.dispose()
    await reply(ok())
    flow.board(repo([session()]))
    expect(moves).toEqual([])
    vi.useRealTimers()
  })

  it('errors', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { flow, post, moves, reply } = setup()

    // bad text: a field error, worded by the skill. Editing the text clears it.
    flow.start(input())
    await reply(fail(400, 'bad text'))
    expect(flow.state()).toEqual({ kind: 'idle', fieldError: BAD_TEXT })
    flow.edit()
    expect(flow.state()).toEqual({ kind: 'idle' })
    flow.start(input({ skill: 'plain', text: '  -p hi' }))
    await reply(fail(400, 'bad text'))
    expect(flow.state()).toEqual({ kind: 'idle', fieldError: PLAIN_DASH })
    expect(BAD_TEXT).toBe('Use plain text on one line, up to 2,000 characters')
    expect(PLAIN_DASH).toBe("With Just talk, the text can't start with a dash")

    // 409, 502, 504 and a network failure: the box, never the field. A retry is allowed each time.
    const box: [Reply, string][] = [
      [fail(409, 'session starting'), 'A session is already starting in this repo'],
      [fail(409, 'too many sessions'), 'Ten sessions are open. End one, then try again'],
      [fail(409, 'claude not found'), "Can't find Claude Code on this computer"],
      [fail(409, 'no terminal host'), "The terminals aren't running. Restart the app and try again"],
      [fail(409, 'workflow missing'), "The app doesn't have this repo's workflow. Please reinstall it"],
      [fail(404, 'not a repo'), "This repo isn't on the board anymore"],
      [fail(502, 'start failed: spawn EACCES'), "The session didn't start. Please try again"],
      [fail(504, 'terminals unavailable'), "The terminals didn't answer. Please try again"],
      [fail(0, UNREACHABLE), "Can't reach the board. Please try again"],
      [fail(500, 'HTTP 500'), 'Something went wrong. Please try again'],
    ]
    for (const [r, words] of box) {
      flow.start(input())
      expect(flow.state().kind).toBe('starting')
      await reply(r)
      expect(flow.state(), r.ok ? '' : r.message).toEqual({ kind: 'idle', error: words })
    }
    expect(START_ERRORS.get('session starting')).toBe('A session is already starting in this repo')
    // Every start posted: none was blocked by the last error.
    expect(post).toHaveBeenCalledTimes(2 + box.length)
    // The exact cause of a try-again goes to the console.
    expect(warn.mock.calls.map((c) => String(c[0]))).toEqual(
      expect.arrayContaining([expect.stringContaining('start failed: spawn EACCES'), expect.stringContaining('HTTP 500')]),
    )
    expect(moves).toEqual([])
    // A new start clears the box.
    flow.start(input())
    expect(flow.state().kind).toBe('starting')
    warn.mockRestore()
    vi.useRealTimers()
  })

  it('type it yourself', async () => {
    const { flow, typed, reply } = setup()
    flow.start(input())
    await reply(ok({ typeYourself: '/pod:plan add tags to notes' }))
    // Shown on the session's row until the next Board shows it prompted: the raw line, for the card to put in one code span.
    expect(typed.line(session())).toEqual({ line: '/pod:plan add tags to notes' })
    expect(typed.line(session({ state: 'starting' }))).toEqual({ line: '/pod:plan add tags to notes' })
    expect(typed.line(session({ prompted: true }))).toBeUndefined()
    // Gone for good once prompted.
    expect(typed.line(session())).toBeUndefined()
    // A line with a backtick stays whole.
    const ticks = createTypedLines()
    ticks.remember(MARKER, '/pod:task fix `npm ci`')
    expect(ticks.line(session())).toEqual({ line: '/pod:task fix `npm ci`' })
    // An ended or stopped session asks nothing.
    const again = createTypedLines()
    again.remember(MARKER, '/pod:plan x')
    expect(again.line(session({ state: 'ended' }))).toBeUndefined()
    // After a reload the line is gone, but the Board still says to type it: no line, so the card says it in words.
    expect(createTypedLines().line(session({ typeYourself: true }))).toEqual({})
    expect(createTypedLines().line(session({ typeYourself: true, prompted: true }))).toBeUndefined()
    // No typeYourself in the answer: nothing to show.
    const plain = setup()
    plain.flow.start(input())
    await plain.reply(ok())
    expect(plain.typed.line(session())).toBeUndefined()
    vi.useRealTimers()
  })

  it('wrapper errors offer settings', async () => {
    const wrapper = { line: 'Your run wrapper failed:', code: 'exit 3: bad option' }
    const t = setup()
    t.flow.start(input())
    await t.reply(fail(409, 'run wrapper: exit 3: bad option'))
    expect(t.flow.state()).toEqual({ kind: 'idle', error: "The session didn't start", wrapper })
    // The action goes to the literal hash, and only that.
    t.flow.openSettings()
    expect(t.moves).toEqual(['go #settings'])
    // The stop command has its own line; a reason with a colon and spaces stays whole.
    const stop = setup()
    stop.flow.start(input())
    await stop.reply(fail(409, 'stop command: not found: /usr/bin/nope'))
    expect(stop.flow.state()).toEqual({ kind: 'idle', error: "The session didn't start", wrapper: { line: 'Your stop command failed:', code: 'not found: /usr/bin/nope' } })

    // Other errors keep today's words and show no action; a bare prefix with no reason is not a wrapper error.
    for (const message of ['claude not found', 'start failed: boom', 'run wrapper:', 'run wrapper: ', 'stop command:', 'xrun wrapper: exit 1', 'something new']) {
      vi.spyOn(console, 'warn').mockImplementation(() => {})
      const o = setup()
      o.flow.start(input())
      await o.reply(fail(409, message))
      const state = o.flow.state()
      expect(state, message).not.toHaveProperty('wrapper')
    }
  })

  it('version line', () => {
    expect(versionLine(SET_UP(), BUNDLE)).toBe('Workflow: claude-pod 0.11.10')
    // No bundle, or no .openaflow/ (with docs or not): no line.
    expect(versionLine(SET_UP(), undefined)).toBeUndefined()
    expect(versionLine(LEGACY(), BUNDLE)).toBeUndefined()
    expect(versionLine(NO_DOCS(), BUNDLE)).toBeUndefined()
    expect(versionLine(undefined, BUNDLE)).toBeUndefined()
    // A set-up repo with no workflow folder still loads the bundle (§6), so the line shows.
    expect(versionLine(withFiles({ '.openaflow/': '' }), BUNDLE)).toBe('Workflow: claude-pod 0.11.10')
  })

  it('mismatch notice', () => {
    expect(workflowNotice(SET_UP('0.0.1'), BUNDLE)).toEqual({ text: 'This repo uses claude-pod 0.0.1; the app has 0.11.10', use: 'Use 0.11.10', name: 'claude-pod' })
    // Equal, unset, no bundle, no .openaflow/: none.
    expect(workflowNotice(SET_UP('0.11.10'), BUNDLE)).toBeUndefined()
    expect(workflowNotice(SET_UP(), BUNDLE)).toBeUndefined()
    expect(workflowNotice(SET_UP('0.0.1'), undefined)).toBeUndefined()
    expect(workflowNotice(LEGACY(), BUNDLE)).toBeUndefined()
    expect(workflowNotice(undefined, BUNDLE)).toBeUndefined()
    // Only the first workflow whose source is claude-pod counts; one with no source or another source is skipped.
    expect(workflowNotice(MANY(), BUNDLE)).toEqual({ text: 'This repo uses claude-pod 0.0.2; the app has 0.11.10', use: 'Use 0.11.10', name: 'c-pod' })
    // The first claude-pod workflow is current: no notice, even if a later one differs.
    const first = withFiles({
      '.openaflow/': '',
      '.openaflow/workflows/a/': '',
      '.openaflow/workflows/a/workflow.json': '{"source":"claude-pod","version":"0.11.10"}',
      '.openaflow/workflows/b/': '',
      '.openaflow/workflows/b/workflow.json': '{"source":"claude-pod","version":"0.0.1"}',
    })
    expect(workflowNotice(first, BUNDLE)).toBeUndefined()
  })

  it('use version', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { flow, post, reply, states } = setup()
    // Nothing to use (same version, no bundle, no .openaflow/): no post.
    flow.useVersion(SET_UP('0.11.10'), BUNDLE)
    flow.useVersion(SET_UP('0.0.1'), undefined)
    flow.useVersion(LEGACY(), BUNDLE)
    expect(post).not.toHaveBeenCalled()
    flow.useVersion(SET_UP('0.0.1'), BUNDLE)
    expect(post).toHaveBeenCalledWith('use-workflow-version', { repoId: 'notes', name: 'claude-pod' })
    expect(flow.state()).toEqual({ kind: 'posting', action: 'use' })
    // One post at a time: a second Use, a Set up, or a start while it is out posts nothing.
    flow.useVersion(SET_UP('0.0.1'), BUNDLE)
    flow.setUp(LEGACY())
    flow.start(input())
    expect(post).toHaveBeenCalledTimes(1)
    // Done: free again, with focus back in the text field (the Use button leaves with the next Board).
    await reply({ ok: true, data: { outcome: 'updated', logged: true } } as never)
    expect(flow.state()).toEqual({ kind: 'idle', focusText: true })

    // Each refusal shows its words in the box and keeps the form; a retry posts again.
    const words: [Reply, string][] = [
      [fail(409, 'already current'), "This repo already uses the app's version"],
      [fail(409, 'workflow missing'), 'The app has no workflow to use. Please reinstall it'],
      [fail(404, 'not a workflow'), "This workflow isn't on the board anymore"],
      [fail(409, 'workflow.json unreadable'), "Can't read this repo's workflow.json"],
      [fail(500, 'update failed: EACCES'), 'Update failed. Please try again'],
      [fail(403, RESTARTED), RELOAD],
      [fail(0, NEED_RELOAD), RELOAD],
      [fail(0, UNREACHABLE), 'Something went wrong. Please try again'],
      [fail(500, 'HTTP 500'), 'Something went wrong. Please try again'],
    ]
    for (const [r, text] of words) {
      flow.useVersion(SET_UP('0.0.1'), BUNDLE)
      expect(flow.state().kind).toBe('posting')
      await reply(r)
      expect(flow.state(), r.ok ? '' : r.message).toEqual({ kind: 'idle', error: text })
    }
    expect(post).toHaveBeenCalledTimes(1 + words.length)
    expect(USE_ERRORS.get('already current')).toBe("This repo already uses the app's version")
    // The exact cause of a try-again or a failed write goes to the console.
    expect(warn.mock.calls.map((c) => String(c[0]))).toEqual(expect.arrayContaining([expect.stringContaining('update failed: EACCES'), expect.stringContaining('HTTP 500')]))
    // The name is the mismatched workflow's, not the source's: the first claude-pod one.
    const named = setup()
    named.flow.useVersion(MANY(), BUNDLE)
    expect(named.post).toHaveBeenCalledWith('use-workflow-version', { repoId: 'notes', name: 'c-pod' })
    named.flow.dispose()
    // A late answer after the form left changes nothing.
    flow.useVersion(SET_UP('0.0.1'), BUNDLE)
    flow.dispose()
    const before = states.length
    await reply({ ok: true, data: { outcome: 'updated', logged: true } } as never)
    expect(states.length).toBe(before)
    expect(flow.state()).toEqual({ kind: 'idle' })
    warn.mockRestore()
    vi.useRealTimers()
  })

  it('setup warning: only under the offer of a repo whose pod-docs/ runs the board reads', () => {
    expect(PODDOCS_WARNING).toBe('Its pod-docs/ runs will no longer show on the board.')
    // Legacy docs the app reads: setup would hide them.
    expect(setupWarning(LEGACY())).toBe(PODDOCS_WARNING)
    // No docs, docs of a version the app doesn't read, or a pod-docs/ with no version: nothing on the board to hide.
    expect(setupWarning(NO_DOCS())).toBeUndefined()
    expect(setupWarning(withFiles({ 'pod-docs/README.md': '# pod docs\n\npod docs: 1\n' }))).toBeUndefined()
    expect(setupWarning(withFiles({ 'pod-docs/decisions.md': '# d\n' }))).toBeUndefined()
    // A set-up repo has no offer, so no warning, even with a pod-docs/ left over.
    expect(setupWarning(withFiles({ '.openaflow/': '', 'pod-docs/README.md': '# pod docs\n\npod docs: 2\n' }))).toBeUndefined()
    expect(setupWarning(SET_UP())).toBeUndefined()
    expect(setupWarning(undefined)).toBeUndefined()
  })

  it('setup offer', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    // Only without .openaflow/, with docs or not; never in a set-up repo.
    expect(setupOffer(LEGACY())).toBe(true)
    expect(setupOffer(NO_DOCS())).toBe(true)
    expect(setupOffer(SET_UP())).toBe(false)
    expect(setupOffer(withFiles({ '.openaflow/': '' }))).toBe(false)
    expect(setupOffer(undefined)).toBe(false)
    expect(SETUP_OFFER).toBe('Create .openaflow/ in this repo?')

    // Set up posts setup-workflow with the repo's path; busy while it is out; done puts focus in the text field.
    const { flow, post, reply } = setup()
    // A set-up repo has no offer: no post.
    flow.setUp(SET_UP())
    expect(post).not.toHaveBeenCalled()
    const spaced: BoardRepo = { ...NO_DOCS(), path: '/home/me/notes app' }
    flow.setUp(spaced)
    expect(post).toHaveBeenCalledWith('setup-workflow', { path: '/home/me/notes app' })
    expect(flow.state()).toEqual({ kind: 'posting', action: 'setup' })
    flow.setUp(spaced)
    expect(post).toHaveBeenCalledTimes(1)
    await reply({ ok: true, data: { outcome: 'created', logged: true } } as never)
    expect(flow.state()).toEqual({ kind: 'idle', focusText: true })
    // While a session starts, Set up posts nothing.
    flow.start(input())
    flow.setUp(LEGACY())
    expect(post).toHaveBeenCalledTimes(2)
    await reply(ok())
    flow.dispose()

    // Refusals: A1's words, so the app reads the same everywhere; a retry works.
    const s = setup()
    const words: [Reply, string][] = [
      [fail(409, 'already set up'), 'This repo already has a .openaflow file or folder'],
      [fail(409, 'workflow missing'), 'The app has no workflow to set up. Please reinstall it'],
      [fail(409, 'setup in progress'), 'Setup is already running. Please wait'],
      [fail(500, 'setup failed: ENOSPC'), 'Setup failed. Please try again'],
      [fail(404, 'not a repo'), 'Something went wrong. Please try again'],
      [fail(0, UNREACHABLE), 'Something went wrong. Please try again'],
      [fail(403, RESTARTED), RELOAD],
    ]
    for (const [r, text] of words) {
      s.flow.setUp(LEGACY())
      await s.reply(r)
      expect(s.flow.state(), r.ok ? '' : r.message).toEqual({ kind: 'idle', error: text })
    }
    expect(SETUP_ERRORS.get('already set up')).toBe('This repo already has a .openaflow file or folder')
    expect(warn.mock.calls.map((c) => String(c[0]))).toEqual(expect.arrayContaining([expect.stringContaining('setup failed: ENOSPC')]))
    // A new start clears the box.
    s.flow.start(input())
    expect(s.flow.state().kind).toBe('starting')
    warn.mockRestore()
    vi.useRealTimers()
  })
})

const BUNDLE: Board['workflow'] = { source: 'claude-pod', version: '0.11.10' }
const withFiles = (files: Record<string, string>): BoardRepo => ({ ...repo(), model: buildRepoModel(files) })
/** A set-up repo with one claude-pod workflow, at `version` or with none. */
const SET_UP = (version?: string) =>
  withFiles({
    '.openaflow/': '',
    '.openaflow/workflows/claude-pod/': '',
    '.openaflow/workflows/claude-pod/workflow.json': JSON.stringify(version === undefined ? { source: 'claude-pod' } : { source: 'claude-pod', version }),
    '.openaflow/workflows/claude-pod/state/README.md': '# pod docs\n\npod docs: 2\n',
  })
/** Four workflows: another source, no source, then two claude-pod ones; the first claude-pod one is c-pod. */
const MANY = () =>
  withFiles({
    '.openaflow/': '',
    '.openaflow/workflows/a-other/': '',
    '.openaflow/workflows/a-other/workflow.json': '{"source":"other","version":"9.9.9"}',
    '.openaflow/workflows/b-nosource/': '',
    '.openaflow/workflows/b-nosource/workflow.json': '{"version":"8.8.8"}',
    '.openaflow/workflows/c-pod/': '',
    '.openaflow/workflows/c-pod/workflow.json': '{"source":"claude-pod","version":"0.0.2"}',
    '.openaflow/workflows/d-pod/': '',
    '.openaflow/workflows/d-pod/workflow.json': '{"source":"claude-pod","version":"0.0.3"}',
  })
const LEGACY = () => withFiles({ 'pod-docs/README.md': '# pod docs\n\npod docs: 2\n' })
const NO_DOCS = () => withFiles({})
