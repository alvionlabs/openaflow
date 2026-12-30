import { appendFileSync } from 'node:fs'
import { join } from 'node:path'
import { buildRepoModel, podWork, type ArchivedRun, type HostedSession } from '@openaflow/model'
import { afterEach, beforeEach, describe, expect, test } from 'vitest'
import { M, MIN, NOTHING_LEFT, NOW, PATH, S, sendWorld, type SendWorld } from '../../test/send-world.ts'
import { sessionFileOf } from '../sessions/session-paths.ts'
import { createSessionCheck } from '../sessions/session-check.ts'
import { createTitleReader } from '../sessions/session-title.ts'
import { createUserPrompts } from '../sessions/user-prompts.ts'
import { createRunArchive, type RunArchive } from './run-archive.ts'
import { createRunKeeper, type RunKeeper } from './run-keeper.ts'
import { openRunStore } from './run-store.ts'

// One session on plan alpha with a real run store, keeper, hook file, and check, and a fake terminal host.

const M2 = '22222222-2222-4222-8222-222222222222'
const S2 = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'

let w: SendWorld
let keeper: RunKeeper
let archive: RunArchive
/** Each end that the host was asked for: `any` with no number of the keys. */
let ends: [marker: string, seq: number | 'any'][]
/** Runs before the host answers an end: throw to refuse. */
let onEnd: () => Promise<void> | void
/** Runs while the app checks a session. */
let onCheck: () => Promise<void> | void
let retryMs: number | undefined

async function open() {
  const store = await openRunStore({ configDir: w.root, writable: true, log: () => {} })
  keeper = createRunKeeper({ store, writable: true, platform: process.platform, claudeDir: join(w.root, 'claude'), titles: createTitleReader(), prompts: createUserPrompts({ hooks: w.hooks, terminals: w.host.terminals }), work: podWork, autoOff: (_repo, ref) => w.store.set(PATH, ref, false) })
  const { check } = createSessionCheck({ ...w.deps(), send: { mayHoldWord: async () => false } })
  archive = createRunArchive({
    runs: keeper,
    board: () => w.board,
    sessions: () => w.records,
    hooks: w.hooks,
    now: () => w.clock.now,
    ...(retryMs === undefined ? {} : { retryMs }),
    terminals: {
      async check(marker) {
        const answer = await check(marker)
        await onCheck()
        return answer
      },
      async end(marker, seq) {
        ends.push([marker, seq ?? 'any'])
        await onEnd()
        w.records.find((r) => r.marker === marker)!.state = 'ended'
      },
    },
  })
}
/** A new Board, as the app builds it. */
async function build() {
  const { hidden } = await keeper.before(w.records, w.clock.now)
  await w.rebuild()
  const repo = w.board.repos[0]!
  w.board.archive = (await keeper.sync(w.board.repos, w.clock.now, { records: w.records })).archive
  return { saved: repo.saved ?? [], archive: w.board.archive, hosted: (repo.hosted ?? []).map((h: HostedSession) => h.marker), hidden: [...hidden] }
}
/** What the timer does each 30 s. `archive` is a new one, so its timer never runs in a test. */
async function retry() {
  await archive.settled()
  archive.stop()
  await keeper.close()
  await open()
  archive.start()
  await archive.settled()
}
const press = (id: string, end = false, by: 'user' | 'leave' = 'user') => archive.archive({ repoId: 'id-r', id, by, end })

beforeEach(async () => {
  w = sendWorld()
  ends = []
  onEnd = onCheck = () => {}
  retryMs = undefined
  w.hookLine(NOW - 2 * MIN, 'Stop', NOTHING_LEFT)
  w.transcript(NOW - 2 * MIN)
  await open()
})
afterEach(async () => {
  archive.stop()
  await archive.settled()
  await keeper.close()
  w.remove()
})

describe('the end of a session', () => {
  test('ends with its run when nothing is lost, and Auto-continue goes off first', async () => {
    await w.store.set(PATH, 'alpha', true)
    const id = (await build()).saved[0]!.id
    let togglesAtCheck: number | undefined
    onCheck = () => void (ends.length === 0 && w.store.list().length === 0 && (togglesAtCheck = 0))
    expect(await press(id)).toMatchObject({ moved: true })
    await archive.settled()
    expect([ends, togglesAtCheck, w.store.list()]).toEqual([[[M, 0]], 0, []])
    // A closed session that only archived runs have isn't on the Board.
    expect(await build()).toMatchObject({ saved: [], hosted: [], hidden: [M] })
    await retry()
    expect(ends).toHaveLength(1)
  })

  test.each([
    ['works', (): void => w.hookLine(NOW - 1000, 'UserPromptSubmit', { prompt: 'x' })],
    ['command', (): void => w.hookLine(NOW - 1000, 'Stop', { ...NOTHING_LEFT, background_tasks: [{ id: 'b1', type: 'shell', status: 'running' }] })],
    ['asks', (): void => w.hookLine(NOW - 1000, 'PermissionRequest', { tool_name: 'Bash' })],
    ['text', (): void => w.host.press([NOW - 1000, 'text'])],
    ['unknown', (): void => void (w.host.on.keys = () => Promise.reject(new Error('no answer')))],
  ] as const)('one that says %s asks the user, and stays open when its run leaves by itself', async (why, change) => {
    const id = (await build()).saved[0]!.id
    change()
    expect(await press(id)).toEqual({ error: 'session at work', why })
    expect((await build()).saved.map((r) => r.id)).toEqual([id])
    // It moved all the same, as when the user leaves a finished run: the session is on the page of its repo.
    expect(await keeper.archive(w.board.repos[0]!, id, 'user', NOW)).toBe('archived')
    await retry()
    expect(ends).toEqual([])
    expect(await build()).toMatchObject({ saved: [], hosted: [M], archive: [{ id, openSessions: [M] }] })
    // Once it rests, the next try ends it.
    w.host.keys = []
    w.host.on = {}
    w.clock.now += 5 * MIN
    w.hookLine(NOW, 'Stop', NOTHING_LEFT)
    await retry()
    expect(ends).toEqual([[M, w.host.seq]])
    expect((await build()).archive[0]).not.toHaveProperty('openSessions')
  })

  test('the user can end it in any case, and a refused end leaves it open', async () => {
    const id = (await build()).saved[0]!.id
    w.hookLine(NOW - 1000, 'UserPromptSubmit', { prompt: 'x' })
    onEnd = async () => {
      // The run is in the Archive before its session ends.
      expect((await keeper.find(id))!.run.archivedAt).toBe(NOW)
      throw new Error('no session')
    }
    expect(await press(id, true)).toMatchObject({ moved: true })
    await archive.settled()
    expect(ends).toEqual([[M, 'any']])
    expect(await build()).toMatchObject({ saved: [], hosted: [M] })
    // From then on only when nothing is lost.
    await retry()
    expect(ends).toHaveLength(1)
  })

  test('a key in the last moment stops it, and a prompt after the run moved makes it the user\'s for good', async () => {
    const id = (await build()).saved[0]!.id
    onEnd = () => Promise.reject(new Error('typed'))
    await press(id)
    await archive.settled()
    expect(ends).toHaveLength(1)
    onEnd = () => {}
    w.clock.now += 10 * MIN
    w.host.press([NOW + MIN, 'enter'])
    w.hookLine(NOW + MIN, 'UserPromptSubmit', { prompt: 'one more thing' })
    w.hookLine(NOW + 2 * MIN, 'Stop', NOTHING_LEFT)
    // Also after a restart of the server.
    await retry()
    expect(ends).toHaveLength(1)
    expect(await build()).toMatchObject({ hosted: [M] })
  })

  test('one that another live run has stays, until that run is archived too', async () => {
    w.records.push({ marker: M2, repoPath: PATH, sessionId: S2, skill: 'plan', startedAt: NOW, state: 'live' })
    w.hookLine(NOW - 3 * MIN, 'SessionStart', { source: 'startup', session_id: S2 }, M2)
    const { saved } = await build()
    const alpha = saved.find((r) => r.ref === 'alpha')!
    const other = saved.find((r) => r.ref === undefined)!
    // The second run has the session of the first one.
    const store = await openRunStore({ configDir: w.root, writable: true, log: () => {} })
    await store.apply([{ do: 'link', id: other.id, session: M }])
    await store.close()
    // It works, but nobody is asked: the run that stays keeps it.
    w.hookLine(NOW - 1000, 'UserPromptSubmit', { prompt: 'x' })
    expect(await press(alpha.id)).toMatchObject({ moved: true })
    expect((await build()).archive[0]).not.toHaveProperty('openSessions')
    // Also once it rests.
    w.hookLine(NOW - 500, 'Stop', NOTHING_LEFT)
    await retry()
    expect(ends).toEqual([])
    expect(await press(other.id)).toMatchObject({ moved: true })
    await archive.settled()
    expect(ends.map(([m]) => m).sort()).toEqual([M, M2])
  })

  test('tries again by itself, at once after a start and then again and again', async () => {
    const id = (await build()).saved[0]!.id
    retryMs = 5
    onEnd = () => (ends.length < 3 ? Promise.reject(new Error('typed')) : undefined)
    await keeper.archive(w.board.repos[0]!, id, 'user', NOW)
    await retry()
    await expect.poll(() => ends.length).toBe(3)
  })

  test('no end starts once the server stops', async () => {
    const id = (await build()).saved[0]!.id
    await keeper.archive(w.board.repos[0]!, id, 'user', NOW)
    // While it checks the session.
    onCheck = () => archive.stop()
    await retry()
    expect(ends).toEqual([])
  })
})

describe('a session that goes on after its run was archived', () => {
  /** Moves the run to the Archive, with its session open. */
  const archived = async () => {
    const run = (await build()).saved[0]!
    onEnd = () => Promise.reject(new Error('typed'))
    await press(run.id)
    await archive.settled()
    w.clock.now += 10 * MIN
    return run
  }
  /** The user sends a prompt: the Enter, then Claude's line. */
  const type = (at: number, prompt: string, lag = 0) => {
    w.host.press([at, 'enter'])
    w.hookLine(at + lag, 'UserPromptSubmit', { prompt })
  }
  const title = (text: string) => appendFileSync(sessionFileOf(join(w.root, 'claude'), PATH, S), JSON.stringify({ type: 'ai-title', aiTitle: text }) + '\n')
  const said = (at: number) => appendFileSync(sessionFileOf(join(w.root, 'claude'), PATH, S), JSON.stringify({ type: 'user', timestamp: new Date(at).toISOString() }) + '\n')

  test('gets one run of its own, a talk, that stays when it stops, and the archived run stays as it is', async () => {
    title('The old title')
    const old = await archived()
    const before = (await build()).archive[0]!
    // A second after the archive, with a line that comes late.
    type(NOW + 1000, '  why is the build slow?\nsecond line', 500)
    const { saved, archive: rows, hosted } = await build()
    expect(saved).toEqual([{ id: expect.any(String), kind: 'talk', name: 'why is the build slow?', nameFrom: 'text', startedAt: NOW + 1500, sessions: [M] }])
    expect(hosted).toEqual([M])
    // Its session is that of the new run now.
    const { openSessions: _, ...kept } = before
    expect(rows).toEqual([kept])
    // Two servers, a restart, and more prompts make no second one. The app's tries to end it stay off.
    type(NOW + 3 * MIN, 'and the tests?')
    w.hookLine(NOW + 4 * MIN, 'Stop', NOTHING_LEFT)
    onEnd = () => {}
    ends = []
    const first = keeper
    await open()
    await Promise.all([first, keeper].map((k) => k.sync(structuredClone(w.board.repos), w.clock.now, { records: w.records })))
    await first.close()
    await retry()
    expect(ends).toEqual([])
    expect((await build()).saved.map((r) => r.id)).toEqual([saved[0]!.id])

    // Claude's title takes the place of the text only when it is a new one.
    said(NOW + 1000)
    title('The old title')
    expect((await build()).saved[0]).toMatchObject({ name: 'why is the build slow?' })
    title('Slow build')
    expect((await build()).saved[0]).toMatchObject({ name: 'Slow build', nameFrom: 'claude' })

    // Restore still brings the old one back, beside the new one.
    expect(await archive.restore(old.id)).toMatchObject({ moved: true })
    expect((await build()).saved).toEqual([old, expect.objectContaining({ id: saved[0]!.id })])
    await press(old.id)

    // It stops: it stays on the Board, and is archived as any other. Then only a prompt after that makes a run again.
    w.records[0]!.state = 'ended'
    expect(await build()).toMatchObject({ saved: [{ id: saved[0]!.id }], hosted: [M], hidden: [] })
    expect(await press(saved[0]!.id)).toMatchObject({ moved: true })
    expect(await build()).toMatchObject({ saved: [], hosted: [], hidden: [M] })
  })

  test.each([
    ['one from before the archive', () => w.hookLine(NOW + MIN, 'UserPromptSubmit', { prompt: 'x' }), () => w.host.press([NOW - MIN, 'enter'])],
    ['one that waited since then for the end of the turn, also with an answer to a question later', () => {
      w.hookLine(NOW + MIN, 'PermissionRequest', { tool_name: 'Bash' })
      w.hookLine(NOW + 2 * MIN, 'Stop')
      w.hookLine(NOW + 2 * MIN + 100, 'UserPromptSubmit', { prompt: 'queued' })
      w.host.press([NOW + MIN + 500, 'enter'])
    }, () => {
      w.hookLine(NOW - MIN, 'UserPromptSubmit', { prompt: 'x' })
      w.host.press([NOW - 30_000, 'enter'])
    }],
    ['a word that the app typed', () => w.hookLine(NOW + 200, 'UserPromptSubmit', { prompt: 'continue' }), () => {}],
    ['one that Claude Code wrote', () => type(NOW + MIN, '<task-notification>done'), () => {}],
    ['a word that Claude Code handles itself', () => type(NOW + MIN, '/exit'), () => {}],
  ])('%s makes none', async (_name, later, earlier) => {
    const id = (await build()).saved[0]!.id
    earlier()
    expect(await keeper.archive(w.board.repos[0]!, id, 'user', NOW)).toBe('archived')
    later()
    expect((await build()).saved).toEqual([])
    // The next one that the user sends does.
    type(NOW + 5 * MIN, 'now this')
    expect((await build()).saved).toMatchObject([{ kind: 'talk', name: 'now this' }])
  })

  test('one that the app sees only once the session closed, or while the host is silent, still counts', async () => {
    await archived()
    await build()
    // Both between two Boards, and the host never answers.
    w.host.on.keys = () => new Promise(() => {})
    w.hookLine(NOW + MIN, 'UserPromptSubmit', { prompt: 'last words' })
    w.records[0]!.state = 'stopped'
    expect(await build()).toMatchObject({ saved: [{ name: 'last words', sessions: [M] }], hosted: [M] })
  })

  test('one that names a plan goes to the run of that plan', async () => {
    await archived()
    const model = buildRepoModel({ 'pod-docs/README.md': '# pod docs\n\npod docs: 2\n', 'pod-docs/plans/beta.md': '# Plan: Beta\n\n_Generated: 2026-12-01 · Status: active_\n\n## Sprint sequence\n\n| Sprint | Goal | Status | Depends on |\n|---|---|---|---|\n| one | g | planned | — |\n' })
    w.repo = { ...w.repo, model }
    type(NOW + MIN, '/pod:code beta')
    expect((await build()).saved).toEqual([{ id: expect.any(String), kind: 'work', ref: 'beta', startedAt: NOW + MIN, sessions: [M] }])
  })
})

describe('restores a run', () => {
  const by = (r: ArchivedRun) => [r.by, r.canRestore, r.isNew]

  test('comes back with its id, name, start, and sessions, also after a restart', async () => {
    const before = (await build()).saved[0]!
    await keeper.rename(before.id, 'My run')
    await press(before.id)
    await archive.settled()
    expect((await build()).archive.map(by)).toEqual([['user', true, undefined]])
    await retry()
    expect(await archive.restore(before.id)).toMatchObject({ moved: true })
    const { saved, archive: rows, hosted } = await build()
    expect(saved).toEqual([{ ...before, name: 'My run', nameFrom: 'user' }])
    // Its session ended, and is on the Board again for Resume.
    expect([rows, hosted, w.records[0]!.state]).toEqual([[], [M], 'ended'])
    expect(w.store.list()).toEqual([])
    expect(await archive.restore(before.id)).toEqual({ moved: false })
    // It can go again.
    expect(await press(before.id)).toMatchObject({ moved: true })
    expect((await build()).archive).toHaveLength(1)
  })

  test('stops the tries to end its session, also one that has checked it already', async () => {
    const id = (await build()).saved[0]!.id
    expect(await keeper.archive(w.board.repos[0]!, id, 'user', NOW)).toBe('archived')
    onCheck = async () => {
      onCheck = () => {}
      await archive.restore(id)
    }
    await retry()
    await retry()
    expect(ends).toEqual([])
    expect(await build()).toMatchObject({ saved: [{ id }], hosted: [M] })
  })

  test('not one with a newer run in the same folder, under another spelling of its path', async () => {
    await build()
    const store = await openRunStore({ configDir: w.root, writable: true, log: () => {} })
    const run = (id: string, repoPath: string) => ({ do: 'add' as const, run: { id, repoPath, kind: 'work' as const, ref: 'task-login', startedAt: 1, sessions: [] } })
    await store.apply([run('old', 'C:\\Dev\\App'), { do: 'archive', id: 'old', at: 2, by: 'user', record: { name: 'x', about: 'Task', left: [] } }, run('new', 'C:\\dev\\app')])
    const windows = createRunKeeper({ store, writable: true, platform: 'win32', claudeDir: w.root, titles: createTitleReader(), work: podWork })
    const repo = (caseless: boolean) => [{ ...w.board.repos[0]!, path: 'c:\\dev\\App', ...(caseless ? { caseless: true as const } : {}) }]
    // The repo of the Board says how its folder reads a path. With none there, Windows ignores case.
    expect(await windows.restore('old', [], repo(true))).toBe('newer run')
    expect(await windows.restore('old', [])).toBe('newer run')
    // A folder that was made to tell case apart: these are two repos.
    expect(await windows.restore('old', [], [{ ...repo(false)[0]!, path: 'C:\\Dev\\App' }])).toBe('restored')
    await windows.close()
  })

  test('not a finished one, one with a newer run, or one with nothing left', async () => {
    const id = (await build()).saved[0]!.id
    await press(id)
    await archive.settled()
    // A new session on the same plan made a new run.
    w.clock.now += 5 * MIN
    w.records.push({ marker: M2, repoPath: PATH, sessionId: S2, skill: 'plan', startedAt: NOW + MIN, state: 'ended' })
    w.hookLine(NOW + MIN, 'SessionStart', { source: 'startup', session_id: S2 }, M2)
    w.hookLine(NOW + MIN, 'UserPromptSubmit', { prompt: '/pod:code alpha', session_id: S2 }, M2)
    const { saved, archive: rows } = await build()
    expect(saved.map((r) => [r.ref, r.sessions])).toEqual([['alpha', [M2]]])
    expect(await archive.restore(id)).toEqual({ error: 'newer run' })
    expect((await build()).archive).toEqual(rows)
    // Once that one is archived too, the old one can.
    await press(saved[0]!.id)
    expect(await archive.restore(id)).toMatchObject({ moved: true })

    const store = await openRunStore({ configDir: w.root, writable: true, log: () => {} })
    const talk = { repoPath: PATH, kind: 'talk' as const, startedAt: 1 }
    // As an older version saved it: a talk was "Just talk" there.
    const record = { name: 'x', about: 'Just talk', left: [] }
    await store.apply([
      { do: 'add', run: { ...talk, id: 'gone', sessions: [S2] } },
      { do: 'archive', id: 'gone', at: 2, by: 'user', record },
      // The user archived it by hand, but it had finished.
      { do: 'add', run: { ...talk, id: 'done', ref: 'task-x', sessions: [M] } },
      { do: 'finish', id: 'done', at: 2, record },
      { do: 'archive', id: 'done', at: 3, by: 'user' },
      ...[{}, ...(['user', 'text', 'claude'] as const).map((nameFrom) => ({ name: 'Just talk', nameFrom }))].flatMap((own, i) => [
        { do: 'add' as const, run: { ...talk, id: `unnamed ${i}`, sessions: [], ...own } },
        { do: 'archive' as const, id: `unnamed ${i}`, at: 1, by: 'user' as const, record: { ...record, name: 'Just talk' } },
      ]),
    ])
    await store.close()
    expect((await build()).archive.filter((r) => r.name === 'x').map(by)).toEqual([['user', undefined, undefined], ['user', undefined, undefined]])
    // It has today's name for a talk, but a name of its own stays: the user's, the text's, or Claude's.
    const old = (await build()).archive.filter((r) => ['gone', 'done'].includes(r.id) || r.id.startsWith('unnamed')).map((r) => [r.id, r.name, r.about])
    expect(Object.fromEntries(old.map(([key, ...words]) => [key, words]))).toEqual({ gone: ['x', 'Talk'], done: ['x', 'Talk'], 'unnamed 0': ['Talk', 'Talk'], 'unnamed 1': ['Just talk', 'Talk'], 'unnamed 2': ['Just talk', 'Talk'], 'unnamed 3': ['Just talk', 'Talk'] })
    expect(await archive.restore('gone')).toEqual({ error: 'nothing to restore' })
    expect(await archive.restore('done')).toEqual({ error: 'finished' })
    expect(await archive.restore('nobody')).toEqual({ error: 'not a run' })
    expect((await build()).archive.filter((r) => r.name === 'x')).toHaveLength(2)
  })
})
