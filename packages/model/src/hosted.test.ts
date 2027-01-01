import { describe, expect, it } from 'vitest'
import type { AgentRun, BoardRepo, HostedSession, SavedRun } from './board.ts'
import { isHostedSession, joinedRun, rowSessions, runSessions, sessionDot, sessionLabel, sessionView, sessionWord, shownSession, terminalSession } from './hosted.ts'
import { START_ANSWER_MS, WAITING_AFTER_MS } from './intervals.ts'
import { nextStepItems } from './next-steps.ts'
import { runCards } from './run-cards.ts'
import { buildRepoModel, type RepoFiles } from './run-model.ts'
import { runTurn } from './run-turn.ts'
import { listRuns } from './runs.ts'

// Every snapshot is built inline: test/no-io.test.ts scans this folder, so no file reads here.

const NOW = Date.UTC(2026, 10, 14, 12)
const MIN = 60_000

function planDoc(slug: string, sprintStatus = 'planned', status = 'active'): string {
  return [
    `# Plan: ${slug.toUpperCase()}`,
    '',
    `_Generated: 2026-11-10 · Status: ${status}_`,
    '',
    '## Sprint sequence',
    '',
    '| Sprint | Goal | Status | Depends on |',
    '|--------|------|--------|------------|',
    `| ${slug}-one | goal | ${sprintStatus} | — |`,
    '',
  ].join('\n')
}

/** Plans `alpha` and `beta`, both runs (a sprint not done), and no agents. */
function files(extra: RepoFiles = {}): RepoFiles {
  return {
    'pod-docs/README.md': '# pod docs\n\npod docs: 2\n',
    'pod-docs/plans/alpha.md': planDoc('alpha'),
    'pod-docs/plans/beta.md': planDoc('beta'),
    'pod-docs/handoff-queue.md': '',
    ...extra,
  }
}

function repoOf(agents: AgentRun[], hosted?: HostedSession[], extra: Partial<BoardRepo> = {}, repoFiles: RepoFiles = files()): BoardRepo {
  return { id: 'r', name: 'r', path: '/r', source: 'registered', model: buildRepoModel(repoFiles), agents, prs: [], claims: [], ...(hosted ? { hosted } : {}), ...extra }
}

let seq = 0
function agent(over: Partial<AgentRun>): AgentRun {
  seq += 1
  return { id: `a${seq}`, session: 's', type: 'pod:engineer', tokens: 0, ended: true, startedAt: NOW - 30 * MIN, lastAt: NOW - 20 * MIN, ...over }
}

function hosted(over: Partial<HostedSession> = {}): HostedSession {
  const sessionId = over.sessionId ?? 'sess-start'
  return {
    marker: 'mark-0000-1111',
    sessionId,
    liveSession: sessionId,
    sessions: [sessionId],
    skill: 'plan',
    startedAt: NOW - 5 * MIN,
    state: 'live',
    hooked: true,
    prompted: true,
    ...over,
  }
}

describe('join', () => {
  it('join follows every id the session held', () => {
    // The session dispatched alpha's agent under its start id.
    const start = hosted()
    const first = repoOf([agent({ plan: 'alpha', session: 'sess-start' })], [start])
    expect(joinedRun(first, start, NOW)).toBe('alpha')
    expect(rowSessions(first, 'alpha', NOW)).toEqual([start])
    expect(rowSessions(first, undefined, NOW)).toEqual([])
    expect(rowSessions(first, 'beta', NOW)).toEqual([])

    // After /clear the session runs under a new id; the agent pod dispatched since holds only that one.
    const cleared = hosted({ liveSession: 'sess-new', sessions: ['sess-start', 'sess-new'] })
    const after = repoOf([agent({ plan: 'alpha', session: 'sess-new' })], [cleared])
    expect(joinedRun(after, cleared, NOW)).toBe('alpha')
    expect(rowSessions(after, 'alpha', NOW)).toEqual([cleared])

    // A one-off run joins the same way, by its engineer's session.
    const task = hosted({ sessions: ['sess-start', 'sess-task'] })
    const oneOff = repoOf([agent({ branch: 'task-fix-x', session: 'sess-task' })], [task], { claims: [{ portBase: 3000, repoPath: '/r', plan: 'task-fix-x' }] })
    expect(joinedRun(oneOff, task, NOW)).toBe('task-fix-x')
    expect(rowSessions(oneOff, 'task-fix-x', NOW)).toEqual([task])
  })

  it('join follows the newest work', () => {
    const named = (...plans: [string, number][]) => hosted({ plans: plans.map(([slug, ago]) => ({ slug, at: NOW - ago * MIN })) })
    // It named both plans: the one it named last.
    const both = named(['alpha', 9], ['beta', 2])
    const r = repoOf([], [both])
    expect(joinedRun(r, both, NOW)).toBe('beta')
    expect(rowSessions(r, 'beta', NOW)).toEqual([both])
    expect(rowSessions(r, 'alpha', NOW)).toEqual([])
    // An agent that wrote after the name wins, and one that wrote before it doesn't.
    const work = (ago: number) => agent({ plan: 'alpha', session: 'sess-start', lastAt: NOW - ago * MIN })
    expect(joinedRun(repoOf([work(1)], [both]), both, NOW)).toBe('alpha')
    expect(joinedRun(repoOf([work(5)], [both]), both, NOW)).toBe('beta')
    // The newest plan isn't on the list (it doesn't exist here): the next one takes it.
    const gone = named(['alpha', 9], ['gone', 1])
    expect(joinedRun(repoOf([], [gone]), gone, NOW)).toBe('alpha')
  })

  it('join edges', () => {
    const s = hosted({ sessions: ['sess-start', 'sess-new'] })
    // Two runs hold its ids: the run of the newest agent wins, whichever id it holds.
    const older = agent({ plan: 'alpha', session: 'sess-start', lastAt: NOW - 9 * MIN })
    const newer = agent({ plan: 'beta', session: 'sess-new', lastAt: NOW - 2 * MIN })
    expect(joinedRun(repoOf([older, newer], [s]), s, NOW)).toBe('beta')
    // Only a run's newest agent counts, whatever else it holds.
    const newest = agent({ plan: 'alpha', session: 'sess-start', lastAt: NOW - MIN })
    expect(joinedRun(repoOf([older, newest, newer], [s]), s, NOW)).toBe('alpha')
    // A tie goes to run order: plans as the model lists them.
    expect(joinedRun(repoOf([{ ...older, lastAt: NOW - 2 * MIN }, newer], [s]), s, NOW)).toBe('alpha')
    // An agent with no last write loses to one with a write, but still joins when it is the only one.
    expect(joinedRun(repoOf([{ ...older, lastAt: undefined }, newer], [s]), s, NOW)).toBe('beta')
    expect(joinedRun(repoOf([{ ...older, lastAt: undefined }], [s]), s, NOW)).toBe('alpha')

    // None: a new plan doc beside it, with no agent yet, doesn't take it; the repo row does.
    const fresh = hosted()
    const repo = repoOf([], [fresh])
    expect(joinedRun(repo, fresh, NOW)).toBeUndefined()
    expect(rowSessions(repo, undefined, NOW)).toEqual([fresh])
    expect(rowSessions(repo, 'alpha', NOW)).toEqual([])

    // An agent on another session, or one that belongs to no run, joins nothing.
    expect(joinedRun(repoOf([agent({ plan: 'alpha', session: 'other' })], [fresh]), fresh, NOW)).toBeUndefined()
    expect(joinedRun(repoOf([agent({ type: 'Explore', session: 'sess-start' })], [fresh]), fresh, NOW)).toBeUndefined()
    // An agent with no session never joins, even a record that names an empty id.
    const blank = hosted({ sessionId: '', sessions: [''] })
    expect(joinedRun(repoOf([agent({ plan: 'alpha', session: '' })], [blank]), blank, NOW)).toBeUndefined()

    // A plan the list doesn't show (all sprints done, and its branch gone) is no row: the repo row takes the session.
    const done = files({ 'pod-docs/plans/alpha.md': planDoc('alpha', 'done') })
    const unlisted = repoOf([agent({ plan: 'alpha', session: 'sess-start', ended: true, lastAt: NOW - 40 * MIN })], [fresh], { branches: [] }, done)
    expect(joinedRun(unlisted, fresh, NOW)).toBeUndefined()
    expect(rowSessions(unlisted, undefined, NOW)).toEqual([fresh])

    // A repo the board can't read lists no runs: the session is on its one row.
    const broken = repoOf([agent({ plan: 'alpha', session: 'sess-start' })], [fresh], { error: 'cannot read repo' })
    expect(joinedRun(broken, fresh, NOW)).toBeUndefined()
    expect(rowSessions(broken, undefined, NOW)).toEqual([fresh])

    // Each row keeps the store's order: oldest first.
    const a = hosted({ marker: 'm-a', sessionId: 'x-a', startedAt: NOW - 9 * MIN })
    const b = hosted({ marker: 'm-b', sessionId: 'x-b', startedAt: NOW - 3 * MIN })
    expect(rowSessions(repoOf([], [a, b]), undefined, NOW).map((x) => x.marker)).toEqual(['m-a', 'm-b'])
  })
})

describe('saved runs', () => {
  const saved = (id: string, sessions: string[], over: Partial<SavedRun> = {}): SavedRun => ({ id, kind: 'work', startedAt: NOW, sessions, ...over })
  const marks = (xs: HostedSession[]) => xs.map((s) => s.marker)
  const list = (repo: BoardRepo) => listRuns({ generatedAt: NOW, gh: 'ok', repos: [repo] }, NOW)

  it('a session in two runs', () => {
    // An older version saved both: it made alpha, then went on to beta, where it asks you something.
    const s = hosted({ marker: 'm', plans: [{ slug: 'alpha', at: NOW - 9 * MIN }, { slug: 'beta', at: NOW - MIN }], turn: { state: 'asks', at: NOW - MIN } })
    const early = hosted({ marker: 'm-early', sessionId: 'x-early', state: 'ended', startedAt: NOW - 60 * MIN })
    const a = { id: 'a', plan: 'alpha' }
    const b = { id: 'b', plan: 'beta' }
    // alpha needs an app session of its own to be listed, and `s` named it.
    const repo = repoOf([], [early, s], { saved: [saved('a', ['m-early', 'm', 'm-mine'], { ref: 'alpha' }), saved('b', ['m'], { ref: 'beta' })] })
    expect(list(repo).filter((r) => r.id !== undefined).map((r) => [r.id, r.state])).toEqual([['a', 'needs-you'], ['b', 'needs-you']])
    // The first session stays with its run, also when nothing but the saved run says so.
    expect([marks(runSessions(repo, a, NOW)), marks(runSessions(repo, b, NOW))]).toEqual([['m-early'], ['m']])
    expect([terminalSession({ ...repo, hosted: [s] }, a, NOW)?.marker, terminalSession(repo, b, NOW)?.marker]).toEqual(['m', 'm'])
    // The one you asked for shows while the run has it. A run's own session comes before a shared one.
    expect(terminalSession(repo, a, NOW, 'm-early')?.marker).toBe('m-early')
    expect(terminalSession(repo, b, NOW, 'm-early')?.marker).toBe('m')
    const mine = hosted({ marker: 'm-mine', sessionId: 'x-mine', state: 'ended', startedAt: NOW - 90 * MIN, plans: [{ slug: 'alpha', at: 1 }] })
    expect(terminalSession({ ...repo, hosted: [mine, s] }, a, NOW)?.marker).toBe('m-mine')
  })

  it('a run with no plan has its sessions, and the repo page the rest', () => {
    const [one, two, loose] = ['m-1', 'm-2', 'm-3'].map((marker) => hosted({ marker, sessionId: marker }))
    const repo = repoOf([], [one!, two!, loose!], { saved: [saved('a', ['m-2', 'm-1', 'm-gone'])] })
    expect(marks(runSessions(repo, { id: 'a' }, NOW))).toEqual(['m-1', 'm-2'])
    expect(marks(runSessions(repo, {}, NOW))).toEqual(['m-3'])
    expect(marks(rowSessions(repo, undefined, NOW))).toEqual(['m-3'])
    // The session took a plan before the server saved that: it counts for the plan alone.
    const took = { ...repo, hosted: [{ ...one!, plans: [{ slug: 'alpha', at: NOW }], turn: { state: 'asks' as const, at: NOW } }] }
    expect([marks(runSessions(took, { id: 'a' }, NOW)), marks(runSessions(took, { plan: 'alpha' }, NOW))]).toEqual([[], ['m-1']])
    expect(list(took).map((r) => [r.id ?? r.plan, r.state])).toEqual([['a', 'idle'], ['alpha', 'needs-you']])
  })
})

describe("the run's turn", () => {
  const at = NOW - 5 * MIN
  const named = (marker: string, over: Partial<HostedSession>) => hosted({ marker, sessionId: marker, plans: [{ slug: 'alpha', at: 1 }], ...over })
  const working = named('w', { turn: { state: 'working', at: NOW - 60 * MIN } })
  const asks = named('a', { turn: { state: 'asks', at } })
  const done = named('d', { startedAt: NOW, turn: { state: 'ended', why: 'done', at } })
  const error = named('e', { turn: { state: 'ended', why: 'error', at: at + 1 } })
  const closed = named('c', { state: 'ended', startedAt: NOW, turn: { state: 'working', at: NOW } })
  const quiet = named('q', {})
  const read = (...sessions: HostedSession[]) => {
    const r = repoOf([], sessions)
    const turn = runTurn(r, 'alpha', NOW)
    return [turn?.state, turn?.state === 'stopped' ? turn.why : undefined, listRuns({ generatedAt: NOW, gh: 'ok', repos: [r] }, NOW).find((x) => x.plan === 'alpha')?.state]
  }

  it('any working session keeps the run running', () => {
    for (const other of [asks, done, error, closed, quiet]) {
      expect(read(other, working)).toEqual(['working', undefined, 'running'])
      expect(read(working, other)).toEqual(['working', undefined, 'running'])
    }
    // Then one that asks, then the newest turn of those that stopped. A closed one counts only alone.
    expect(read(asks, done, closed)).toEqual(['asks', undefined, 'needs-you'])
    expect(read(error, done, closed)).toEqual(['stopped', 'error', 'needs-you'])
    expect(read(closed)).toEqual(['stopped', 'session-ended', 'needs-you'])
    // An open one with no turn yet says nothing.
    expect(read(quiet, closed)).toEqual([undefined, undefined, 'idle'])
    // A session that went on to another plan leaves this one.
    expect(read({ ...working, plans: [{ slug: 'alpha', at: 1 }, { slug: 'beta', at: 2 }] })).toEqual([undefined, undefined, 'idle'])
  })
})

describe('shown session', () => {
  const at = (marker: string, state: HostedSession['state'], ago: number) => hosted({ marker, state, startedAt: NOW - ago * MIN })

  it('shown session', () => {
    expect(shownSession([])).toBeUndefined()
    // The newest starting or live, even when a stopped one is newer.
    expect(shownSession([at('live-old', 'live', 9), at('ended-new', 'ended', 1)])?.marker).toBe('live-old')
    expect(shownSession([at('live-old', 'live', 9), at('starting-new', 'starting', 3), at('stopped', 'stopped', 1)])?.marker).toBe('starting-new')
    // None starting or live: the newest.
    expect(shownSession([at('ended', 'ended', 9), at('stopped', 'stopped', 1)])?.marker).toBe('stopped')
    expect(shownSession([at('stopped', 'stopped', 1), at('ended', 'ended', 9)])?.marker).toBe('stopped')
    // A tie on startedAt goes to the later record.
    expect(shownSession([at('first', 'live', 4), at('second', 'live', 4)])?.marker).toBe('second')
    // The one the user asked for, open or not, while the row has it.
    const row = [at('old', 'live', 9), at('ended', 'ended', 5), at('new', 'live', 1)]
    expect(['old', 'ended', 'gone'].map((m) => shownSession(row, m)?.marker)).toEqual(['old', 'ended', 'new'])
  })
})

describe('view', () => {
  it('waiting after 10 s', () => {
    const s = hosted({ hooked: false, prompted: false, startedAt: NOW })
    expect(WAITING_AFTER_MS).toBe(10_000)
    expect(sessionView(s, NOW + 9_999)).toBe('live')
    expect(sessionView(s, NOW + 10_000)).toBe('waiting')
    expect(sessionView(s, NOW + 60 * MIN)).toBe('waiting')
    // Hooked reads live, however long ago it started.
    expect(sessionView({ ...s, hooked: true }, NOW + 60 * MIN)).toBe('live')
    // Starting, only until the server's wait for the terminal's answer ends. Ended and stopped keep their own view.
    const starting = { ...s, state: 'starting' as const }
    expect([START_ANSWER_MS - 1, START_ANSWER_MS, 60 * MIN].map((ms) => sessionView(starting, NOW + ms))).toEqual(['starting', 'waiting', 'waiting'])
    expect(sessionWord(starting, NOW + 60 * MIN)).toBe("The terminal didn't answer")
    // A late answer makes it live, and it follows its own rule from there.
    expect(sessionWord({ ...starting, state: 'live' }, NOW + 60 * MIN)).toBe('Waiting for you')
    expect(sessionView({ ...s, state: 'ended' }, NOW + 60 * MIN)).toBe('ended')
    expect(sessionView({ ...s, state: 'stopped', stopReason: 'app closed' }, NOW + 60 * MIN)).toBe('stopped')
  })

  /** The run of `s` with no plan yet, in each view: its row, its Start card, and its Next step card. */
  const planless = (s: HostedSession, now: number, kind: SavedRun['kind'] = 'work') => {
    const repo = repoOf([], [s], { saved: [{ id: 'a', kind, startedAt: NOW, sessions: [s.marker] }] }, { 'pod-docs/README.md': '# pod docs\n\npod docs: 2\n' })
    const run = listRuns({ generatedAt: now, gh: 'ok', repos: [repo] }, now).find((r) => r.id === 'a')!
    const start = runCards(repo, run, now).slots[0]!.cards[0]!
    return { state: run.state, start: [start.state, start.detail], card: nextStepItems(run, repo, now)!.card }
  }

  it('a start that the terminal never answered says so, and claims nothing about Claude', () => {
    const s = hosted({ state: 'starting', hooked: false, prompted: false, startedAt: NOW })
    expect(planless(s, NOW + START_ANSWER_MS - 1)).toMatchObject({ state: 'running', start: ['live', 'Claude starts'] })
    expect(planless(s, NOW + START_ANSWER_MS)).toMatchObject({ state: 'needs-you', start: ['you', "the terminal didn't answer"], card: { title: "The terminal didn't answer", status: 'needs-you', action: { kind: 'open-terminal' } } })
  })

  it('a start that carried a prompt runs on until its line comes, and needs you when none comes', () => {
    const at = NOW + 4 * MIN
    const turn = (atStart: 'startup' | 'resume' | 'clear') => ({ state: 'ended' as const, why: 'done' as const, at, atStart })
    // The first signal can come long after the start: Claude had a question.
    const s = hosted({ startText: 'prompt', prompted: false, startedAt: NOW, turn: turn('startup') })
    for (const kind of ['work', 'talk'] as const) {
      expect(planless(s, at + WAITING_AFTER_MS - 1, kind)).toMatchObject({ state: 'running', start: ['live', 'Claude starts'] })
      expect(planless(s, at + WAITING_AFTER_MS, kind)).toMatchObject({ state: 'needs-you', start: ['you', "hasn't taken your message yet"], card: { status: 'needs-you', title: "Claude hasn't taken your message yet", action: { kind: 'open-terminal' } } })
      // Claude has the message, and hooks of the user's own can hold it back: no words tell the user to type it.
      expect(JSON.stringify(planless(s, at + WAITING_AFTER_MS, kind))).not.toMatch(/type|first message/i)
      // The line comes after all: the orange goes away.
      expect(planless({ ...s, prompted: true, turn: { state: 'working', at: at + 14_000 } }, at + 14_000, kind).state).toBe('running')
    }
    expect([WAITING_AFTER_MS - 1, WAITING_AFTER_MS].map((ms) => sessionWord(s, at + ms))).toEqual(['Live', "Claude hasn't taken your message yet"])
    // Nothing is on its way: no prompt in the start, one for you to type, a Resume, or a `/clear`. It waits at once.
    const { startText: _, ...bare } = s
    for (const waits of [bare, { ...bare, typeYourself: true as const }, { ...bare, turn: turn('resume') }, { ...s, turn: turn('clear') }]) {
      expect(planless(waits, at).state, JSON.stringify(waits)).toBe('needs-you')
      expect(planless(waits, at, 'talk').state, JSON.stringify(waits)).toBe('idle')
    }
    // A slash text can be a command that Claude never reports, or one that a hook holds back. The talk rests at once, and no
    // words ask for a message.
    const slash = { ...s, startText: 'slash' as const }
    const rests = planless(slash, at, 'talk')
    expect(rests).toMatchObject({ state: 'idle', start: ['idle', 'has your text'], card: { title: 'Claude has your text', detail: 'Open the terminal to see what it does.', action: { kind: 'open-terminal' } } })
    expect(planless(slash, at + 60 * MIN, 'talk')).toEqual(rests)
    expect(planless({ ...slash, state: 'ended' }, at, 'talk').start).toEqual(['unknown', 'the session ended'])
    // The user really does type in these: no text in the start (or a record from before the field), one to type, and a `/clear`.
    for (const asks of [bare, { ...bare, typeYourself: true as const }, { ...slash, turn: turn('clear') }])
      expect(planless(asks, at, 'talk'), JSON.stringify(asks)).toMatchObject({ start: ['idle', 'ready for your message'], card: { title: 'Claude waits for your first message' } })
    // A run with a plan reads the same turn.
    const named = (over: Partial<HostedSession>, now: number) => runTurn(repoOf([], [{ ...s, plans: [{ slug: 'alpha', at }], ...over }]), 'alpha', now)?.state
    expect([named({}, at), named({}, at + WAITING_AFTER_MS), named({ turn: turn('resume') }, at)]).toEqual(['working', undefined, 'stopped'])
  })

  it('words', () => {
    const later = NOW + 60 * MIN
    const cases: [Partial<HostedSession>, string, string][] = [
      [{ state: 'starting', hooked: false, startedAt: later }, 'Starting', 'run'],
      [{ state: 'live' }, 'Live', 'run'],
      [{ state: 'live', hooked: false }, 'Waiting for you', 'you'],
      [{ state: 'ended', exitCode: 0 }, 'Ended · Claude exited', 'idle'],
      [{ state: 'ended', exitCode: 3 }, 'Ended · Claude exited with code 3', 'idle'],
      // reconcile can end a session with no code
      [{ state: 'ended' }, 'Ended · Claude exited', 'idle'],
      [{ state: 'stopped', stopReason: 'app closed' }, 'Stopped · app closed', 'idle'],
      [{ state: 'stopped', stopReason: 'terminals restarted' }, 'Stopped · terminals restarted', 'idle'],
      // a stopped record with no reason names none
      [{ state: 'stopped' }, 'Stopped', 'idle'],
    ]
    const read = cases.map(([over]) => {
      const s = hosted(over)
      return [sessionWord(s, later), sessionDot(sessionView(s, later))]
    })
    expect(read).toEqual(cases.map(([, word, dot]) => [word, dot]))
  })
})

describe('hosted ids', () => {
  it('hosted ids', () => {
    const states: HostedSession['state'][] = ['starting', 'live', 'ended', 'stopped']
    for (const state of states) {
      const s = hosted({ state, liveSession: 'sess-c', sessions: ['sess-start', 'sess-b', 'sess-c'] })
      const repo = repoOf([], [hosted({ marker: 'other', sessionId: 'sess-other' }), s])
      for (const id of ['sess-start', 'sess-b', 'sess-c', 'sess-other']) expect(isHostedSession(repo, id), `${state} ${id}`).toBe(true)
      expect(isHostedSession(repo, 'sess-x')).toBe(false)
      expect(isHostedSession(repo, '')).toBe(false)
    }
    // No hosted field, or an empty one: nothing is hosted.
    expect(isHostedSession(repoOf([]), 'sess-start')).toBe(false)
    expect(isHostedSession(repoOf([], []), 'sess-start')).toBe(false)
  })
})

describe('session label', () => {
  it('session label', () => {
    // Joined to a plan: the repo name, then the plan slug.
    const s = hosted()
    expect(sessionLabel(repoOf([agent({ plan: 'alpha', session: 'sess-start' })], [s], { name: 'shop' }), s, NOW)).toBe('shop · alpha')
    // Joined to a one-off run: its claim name.
    const task = hosted({ sessions: ['sess-start', 'sess-task'] })
    const oneOff = repoOf([agent({ branch: 'task-fix-x', session: 'sess-task' })], [task], { name: 'shop', claims: [{ portBase: 3000, repoPath: '/r', plan: 'task-fix-x' }] })
    expect(sessionLabel(oneOff, task, NOW)).toBe('shop · task-fix-x')
    // On the repo row: no plan yet. A plan doc with no agent of the session doesn't count.
    expect(sessionLabel(repoOf([], [s], { name: 'shop' }), s, NOW)).toBe('shop · no plan yet')
    expect(sessionLabel(repoOf([agent({ plan: 'alpha', session: 'other' })], [s], { name: 'shop' }), s, NOW)).toBe('shop · no plan yet')
    // A repo the board can't read lists no runs: no plan yet.
    expect(sessionLabel(repoOf([agent({ plan: 'alpha', session: 'sess-start' })], [s], { name: 'shop', error: 'cannot read repo' }), s, NOW)).toBe('shop · no plan yet')
    // The same join as the runs list: the newest agent's run wins.
    const both = hosted({ sessions: ['sess-start', 'sess-new'] })
    const older = agent({ plan: 'alpha', session: 'sess-start', lastAt: NOW - 9 * MIN })
    const newer = agent({ plan: 'beta', session: 'sess-new', lastAt: NOW - 2 * MIN })
    expect(sessionLabel(repoOf([older, newer], [both], { name: 'shop' }), both, NOW)).toBe('shop · beta')
  })
})

describe('resume leaves rows alone', () => {
  it('resume leaves rows alone', () => {
    const values: (HostedSession['resume'] | undefined)[] = [undefined, 'ok', 'no folder', 'no conversation', 'in use']
    const states: Partial<HostedSession>[] = [
      { state: 'starting', hooked: false },
      { state: 'live' },
      { state: 'live', hooked: false, startedAt: NOW - 5 * MIN },
      { state: 'ended', exitCode: 0 },
      { state: 'ended', exitCode: 3 },
      { state: 'stopped', stopReason: 'app closed' },
      { state: 'stopped' },
    ]
    const read = (s: HostedSession) => {
      const repo = repoOf([agent({ plan: 'alpha', session: 'sess-start' })], [s])
      return {
        view: sessionView(s, NOW),
        word: sessionWord(s, NOW),
        dot: sessionDot(sessionView(s, NOW)),
        run: joinedRun(repo, s, NOW),
        row: rowSessions(repo, 'alpha', NOW).map((x) => x.marker),
        shown: shownSession([hosted({ marker: 'other', state: 'ended', startedAt: NOW - 3 * MIN }), s])?.marker,
        label: sessionLabel(repo, s, NOW),
      }
    }
    for (const over of states) {
      const plain = read(hosted(over))
      for (const resume of values) expect(read(hosted({ ...over, ...(resume ? { resume } : {}) })), `${over.state} ${resume}`).toEqual(plain)
    }
  })
})
