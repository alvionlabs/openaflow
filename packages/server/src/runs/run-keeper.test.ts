import { appendFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { autoWillSend, buildRepoModel, joinedRun, listRuns, nextStepItems, otherActivity, podWork, runAgents, runCards, runStep, waitingPrs, type AgentRun, type BoardRepo, type HostedSession, type PrStatus, type RunWork } from '@openaflow/model'
import { afterEach, beforeEach, describe, expect, test } from 'vitest'
import { createAutoContinueStore, type AutoContinueStore } from '../auto-continue/auto-continue-store.ts'
import { moveToggle } from '../auto-continue/auto-continue.ts'
import { sessionFileOf } from '../sessions/session-paths.ts'
import { createTitleReader } from '../sessions/session-title.ts'
import { createRunKeeper, NAME_MAX, type RunKeeper } from './run-keeper.ts'
import { openRunStore, type RunStore } from './run-store.ts'

const NOW = 1_800_000_000_000
const REPO = '/repos/one'
const plan = (title: string) => `# Plan: ${title}\n\n_Generated: 2026-12-01 · Status: active_\n\n## Sprint sequence\n\n| Sprint | Goal | Status | Depends on |\n|---|---|---|---|\n| one | g | planned | — |\n`

let dir: string
let store: RunStore
let keeper: RunKeeper
/** How often the store was written. */
let writes: number
/** Set: the store's writes fail, as with a full disk. */
let broken: boolean
/** The runs whose Auto-continue was turned off. */
let offs: string[]
/** Set: that can't be saved. */
let stuck: boolean
/** Set: the file of the Auto-continue switches can't be written. */
let full: boolean
/** The switches, in that file. */
let switches: AutoContinueStore

const marker = (n: number) => `${String(n).padStart(8, '0')}-1111-4111-8111-111111111111`
const session = (n: number) => `${String(n).padStart(8, '0')}-aaaa-4aaa-8aaa-aaaaaaaaaaaa`

const open = async (writable = true, work: RunWork = podWork) => {
  const real = await openRunStore({ configDir: dir, writable, log: () => {} })
  // Each call takes a moment, as with a database on another machine.
  const wait = () => new Promise((done) => setImmediate(done))
  const watched: RunStore = {
    ...real,
    list: async () => {
      const runs = await real.list()
      await wait()
      return runs
    },
    apply: async (changes, seen) => {
      await wait()
      if (broken) throw new Error('disk full')
      writes++
      return real.apply(changes, seen)
    },
  }
  const autoOff = async (r: { path: string }, ref: string) => {
    if (stuck) throw new Error('disk full')
    offs.push(`${r.path} ${ref}`)
    await own.set(r.path, ref, false)
  }
  const own = createAutoContinueStore({
    file: join(dir, 'auto-continue.json'),
    write: async (to, text) => {
      if (full) throw new Error('disk full')
      writeFileSync(to, text)
    },
  })
  return { store: watched, keeper: createRunKeeper({ store: watched, writable, platform: process.platform, claudeDir: join(dir, 'claude'), titles: createTitleReader(), autoOff, autoMove: moveToggle(own), work }), switches: own }
}

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'openaflow-keeper-'))
  writes = 0
  broken = false
  offs = []
  stuck = false
  full = false
  ;({ store, keeper, switches } = await open())
})
afterEach(async () => {
  await keeper.close()
  rmSync(dir, { recursive: true, force: true })
})

/** Session `n`, which named each plan of `named` at the time given. */
const hosted = (n: number, named: Record<string, number> = {}, over: Partial<HostedSession> = {}): HostedSession => ({
  marker: marker(n),
  sessionId: session(n),
  liveSession: session(n),
  sessions: [session(n)],
  skill: 'plan',
  startedAt: n,
  state: 'live',
  hooked: true,
  prompted: true,
  plans: Object.entries(named).map(([slug, at]) => ({ slug, at })),
  ...over,
})
const engineer = (n: number, branch: string, startedAt: number): AgentRun => ({ id: `${branch}-${n}`, session: session(n), type: 'pod:engineer', branch, startedAt, lastAt: startedAt + 5, tokens: 1, ended: true })

/** A repo with the plans `alpha` and `beta`, and a claim for each one-off run that an agent works on: it changes nothing. */
const repo = (sessions: HostedSession[], agents: AgentRun[] = [], path = REPO): BoardRepo => ({
  id: path,
  name: path,
  path,
  source: 'registered',
  model: buildRepoModel({ 'pod-docs/README.md': '# pod docs\n\npod docs: 2\n', 'pod-docs/plans/alpha.md': plan('Alpha'), 'pod-docs/plans/beta.md': plan('Beta') }),
  agents,
  prs: [],
  claims: agents.map((a, i) => ({ portBase: 3100 + i, repoPath: path, plan: a.branch! })),
  hosted: sessions,
})
/** The runs a Board of this repo has. */
const board = async (r: BoardRepo, k = keeper, now = NOW) => {
  await k.sync([r], now)
  return r.saved
}
const start = (n: number, text = '', skill: 'plan' | 'plain' = 'plan') => keeper.started({ marker: marker(n), repoPath: REPO, skill, text, startedAt: n })

test('one session is one run, whatever it works on', async () => {
  await board(repo([]))
  const id = await start(1, 'make tags', 'plain')
  expect(await board(repo([hosted(1)]))).toEqual([{ id, kind: 'talk', name: 'make tags', nameFrom: 'text', startedAt: 1, sessions: [marker(1)] }])

  // It goes by the plan that it named first. Another plan, a task, and a branch with any name are beside it. A branch that
  // work goes into, and that of a plan's fixes, are no work of their own.
  const agents = [engineer(1, 'task-quick', 70), engineer(1, 'feature/login', 80), engineer(1, 'main', 81), engineer(1, 'gone-fix', 82)]
  const both = repo([hosted(1, { beta: 90, alpha: 50 })], agents)
  const runs = (await board(both))!
  expect(runs).toEqual([{ id, kind: 'work', name: 'make tags', nameFrom: 'text', startedAt: 1, ref: 'alpha', others: ['task-quick', 'feature/login', 'beta'], sessions: [marker(1)] }])
  const rows = listRuns({ generatedAt: NOW, gh: 'ok', repos: [both] }, NOW)
  expect(rows.map((r) => [r.id, r.plan])).toEqual([[id, 'alpha']])
  expect((await store.list()).map((r) => r.state)).toEqual(rows.map((r) => r.state))

  // The same Board again writes nothing, and what the run has stays with it: after a restart, with no agent and no session left.
  const before = writes
  expect(await board(repo([hosted(1, { beta: 90, alpha: 50 })], agents))).toEqual(runs)
  expect(writes).toBe(before)
  await keeper.close()
  ;({ store, keeper, switches } = await open())
  expect(await board(repo([]))).toEqual(runs)
  // The same names in another repo are other runs.
  const other = (await board(repo([hosted(2, { alpha: 5 })], [], '/repos/two')))!
  expect(other.map((r) => [r.ref, r.sessions])).toEqual([['alpha', [marker(2)]]])
})

test('a branch with a name of its own is a run of a task, also once its agents are gone', async () => {
  const id = await start(1)
  await board(repo([hosted(1)], [engineer(1, 'feature/login', 70)]))
  const r = repo([hosted(1)])
  expect(await board(r)).toEqual([{ id, kind: 'work', startedAt: 1, ref: 'feature/login', isBranch: true, sessions: [marker(1)] }])
  expect(listRuns({ generatedAt: NOW, gh: 'ok', repos: [r] }, NOW)).toMatchObject([{ id, plan: 'feature/login', fix: 'feature/login' }])
})

test('a session that an older version gave two runs keeps both, and the newer one takes new work', async () => {
  await board(repo([]))
  const add = (id: string, ref: string, startedAt: number) => ({ do: 'add' as const, run: { id, repoPath: REPO, kind: 'work' as const, ref, startedAt, sessions: [marker(1)] } })
  await store.apply([add('ended', 'task-0', 5), { do: 'finish', id: 'ended', at: 8, record: { name: 'x', about: 'Task', left: [] } }, { do: 'archive', id: 'ended', at: 9, by: 'finish' }])
  await store.apply([add('old', 'task-a', 10), add('new', 'task-b', 50)])
  const r = repo([hosted(1)], [engineer(1, 'task-a', 20), engineer(1, 'task-b', 60), engineer(1, 'task-a', 70), engineer(1, 'task-c', 80)])
  expect((await board(r))!.map((x) => [x.id, x.ref, x.others])).toEqual([['old', 'task-a', undefined], ['new', 'task-b', ['task-c']]])
  expect(['task-a', 'task-b'].map((ref) => runAgents(r, ref).map((a) => a.startedAt))).toEqual([[20, 70], [60, 80]])
})

test('saves the state that the list shows', async () => {
  const ids = [await start(1), await start(2, '', 'plain'), await start(3), await start(4), await start(5)]
  const done = { state: 'ended', why: 'done', at: 9 } as const
  const sessions = (turn: HostedSession['turn']) => [
    hosted(1, {}, { turn: done }),
    hosted(2, {}, { turn: done }),
    hosted(3, {}, { turn: turn! }),
    hosted(4, {}, { hooked: false, prompted: false }),
    hosted(5, { alpha: 10 }, { turn: turn! }),
  ]
  const saved = async (r: BoardRepo) => {
    await board(r)
    const now = Object.fromEntries((await store.list()).map((run) => [run.id, run.state]))
    const shown = listRuns({ generatedAt: NOW, gh: 'ok', repos: [r] }, NOW).filter((run) => run.id !== undefined)
    expect(now).toEqual(Object.fromEntries(shown.map((run) => [run.id, run.state])))
    return ids.map((id) => now[id!])
  }
  expect(await saved(repo(sessions({ state: 'working', at: 9 })))).toEqual(['needs-you', 'idle', 'running', 'needs-you', 'running'])
  expect(await saved(repo(sessions(done)))).toEqual(['needs-you', 'idle', 'needs-you', 'needs-you', 'needs-you'])

  // Its session's record is gone: the run stays in the list, and nothing goes on in it.
  expect((await saved(repo(sessions(done).slice(1))))[0]).toBe('idle')
  // A Board from before a Resume still has the old marker.
  keeper.resumed(marker(2), marker(6))
  await board(repo([hosted(2, {}, { turn: { ...done, why: 'error' } })]))
  expect((await store.list()).find((r) => r.id === ids[1])?.state).toBe('needs-you')
})

describe('a later session joins', () => {
  test('its run is folded into that of the plan, and its id still leads there', async () => {
    const first = await start(1, 'plan alpha')
    await board(repo([hosted(1, { alpha: 10 })]))
    const second = await start(2, 'go on with alpha')
    const third = await start(3, 'and me')
    await keeper.rename(third!, 'My own name')
    const sessions = [hosted(1, { alpha: 10 }), hosted(2, { alpha: 20 }), hosted(3, {})]
    expect((await board(repo(sessions)))!.map((r) => r.id)).toEqual([first, third])
    expect((await board(repo(sessions)))![0]).toEqual({ id: first, kind: 'work', name: 'plan alpha', nameFrom: 'text', startedAt: 1, ref: 'alpha', sessions: [marker(1), marker(2)], was: [second] })
    // A name that the user gave goes along, and the old id can still be renamed.
    sessions[2] = hosted(3, { alpha: 30 })
    expect(await board(repo(sessions))).toEqual([{ id: first, kind: 'work', name: 'My own name', nameFrom: 'user', startedAt: 1, ref: 'alpha', sessions: [marker(1), marker(2), marker(3)], was: [second, third] }])
    expect(await keeper.rename(second!, 'Another')).toBe(true)
    expect((await board(repo(sessions)))![0]!.name).toBe('Another')
  })

  test('a session with work of its own stays with its own run, also when it names the plan of another', async () => {
    const [one, two] = [await start(1), await start(2)]
    await board(repo([hosted(1, { alpha: 10 }), hosted(2, { beta: 10 })]))
    const runs = await board(repo([hosted(1, { alpha: 10, beta: 20 }), hosted(2, { beta: 10 })]))
    expect(runs!.map((r) => [r.id, r.ref, r.sessions])).toEqual([[one, 'alpha', [marker(1)]], [two, 'beta', [marker(2)]]])
    // Its work can have no name yet. And a branch or a PR of another run never moves a session, also one that did nothing yet.
    const [three, four] = [await start(3), await start(4)]
    const agents = [{ ...engineer(3, '', 5), branch: undefined }, engineer(2, 'task-b', 6), engineer(4, 'task-b', 7)] as AgentRun[]
    const r = repo([hosted(1, { alpha: 10 }), hosted(2, { beta: 10 }), hosted(3, { alpha: 30 }), hosted(4)], agents)
    expect((await board(r))!.map((x) => [x.id, x.ref, x.sessions])).toEqual([[one, 'alpha', [marker(1)]], [two, 'beta', [marker(2)]], [three, undefined, [marker(3)]], [four, undefined, [marker(4)]]])
    expect(runAgents(r, 'beta').map((a) => a.session)).toEqual([session(2)])
  })

  test('two new sessions on one new plan make one run', async () => {
    const one = await start(1)
    const two = await start(2)
    expect(await board(repo([hosted(1, { alpha: 40 }), hosted(2, { alpha: 20 })]))).toEqual([{ id: two, kind: 'work', startedAt: 2, ref: 'alpha', sessions: [marker(2), marker(1)], was: [one] }])
  })
})

test('changes that come while a Board is made', async () => {
  const id = await start(1, 'talk')
  // Both Boards were read before the Resume and the Start, and are saved after them. Each finds that no run has `beta`.
  const old = [repo([hosted(1, { alpha: 10, beta: 20 })]), repo([hosted(1, { alpha: 10, beta: 20 })])]
  const syncs = [board(old[0]!)]
  keeper.resumed(marker(1), marker(2))
  const next = start(30, 'next')
  syncs.push(board(old[1]!))
  await Promise.all(syncs)
  expect(old[1]!.saved!.map((r) => [r.id, r.ref, r.others, r.sessions])).toEqual([[id, 'alpha', ['beta'], [marker(2)]], [await next, undefined, undefined, [marker(30)]]])

  // The store fails at a Resume: the run gets its new session as soon as the store works again.
  broken = true
  keeper.resumed(marker(2), marker(4))
  expect(await start(5, 'not saved')).toBeUndefined()
  const lost = repo([hosted(4, { alpha: 10, beta: 20 })])
  await expect(board(lost)).rejects.toThrow()
  expect(lost).not.toHaveProperty('saved')
  broken = false
  expect((await board(repo([hosted(4, { alpha: 10, beta: 20 })])))!.map((r) => r.sessions)).toEqual([[marker(4)], [marker(30)]])
})

test('two servers on one config folder save each run once', async () => {
  const other = await open()
  const seen = () => repo([hosted(1, { alpha: 10 }), hosted(2)], [engineer(1, 'task-quick', 70)])
  // The first start, when each of them has everything to save.
  await Promise.all([board(seen()), board(seen(), other.keeper)])
  const refs = async () => (await store.list()).map((r) => [r.ref, r.names?.map((n) => n.name), r.sessions]).sort()
  expect(await refs()).toEqual([[undefined, undefined, [marker(2)]], ['alpha', ['alpha', 'task-quick'], [marker(1)]]])
  // And later, with new work.
  const more = () => repo([hosted(1, { alpha: 10 }), hosted(2, { beta: 80 })], [engineer(1, 'task-quick', 70), engineer(2, 'task-next', 90)])
  const runs = await Promise.all([board(more()), board(more(), other.keeper)])
  expect(runs[0]).toEqual(runs[1])
  expect(runs[0]!.map((r) => [r.ref, r.others]).sort()).toEqual([['alpha', ['task-quick']], ['beta', ['task-next']]])

  // Both take a run back at once, after both archived it.
  const id = runs[0]!.find((r) => r.ref === 'beta')!.id
  expect((await Promise.all([keeper, other.keeper].map((k) => k.archive(more(), id, 'user', NOW)))).sort()).toEqual(['archived', 'repeat'])
  expect((await Promise.all([keeper, other.keeper].map((k) => k.restore(id, [])))).sort()).toEqual(['repeat', 'restored'])
  await other.keeper.close()
})

describe('the name of a run', () => {
  const file = (n: number) => sessionFileOf(join(dir, 'claude'), REPO, session(n))
  const say = (n: number, title: string) => {
    mkdirSync(dirname(file(n)), { recursive: true })
    appendFileSync(file(n), JSON.stringify({ type: 'ai-title', aiTitle: title }) + '\n')
  }
  const names = async (...sessions: HostedSession[]) => (await board(repo(sessions)))!.map((r) => [r.name, r.nameFrom])

  test("Claude's first title takes the place of the text once, and never that of the user's name", async () => {
    await board(repo([]))
    const own = [hosted(1), hosted(2), hosted(3)]
    await start(1, 'fix it')
    const named = await start(2, 'other text')
    await start(3)
    expect(await names(...own)).toEqual([['fix it', 'text'], ['other text', 'text'], [undefined, undefined]])
    expect(await keeper.rename(named!, 'Mine')).toBe(true)
    for (const n of [1, 2, 3]) say(n, `Title ${n}`)
    const after = [['Title 1', 'claude'], ['Mine', 'user'], ['Title 3', 'claude']]
    expect(await names(...own)).toEqual(after)
    // A second title, also for a server that reads the file from its start.
    for (const n of [1, 2, 3]) writeFileSync(file(n), JSON.stringify({ type: 'ai-title', aiTitle: 'Later' }) + '\n')
    await keeper.close()
    ;({ store, keeper, switches } = await open())
    expect(await names(...own)).toEqual(after)
    expect(await keeper.rename('nobody', 'x')).toBe(false)

    // A run that Start didn't make keeps its name from today's rules.
    say(4, 'Not taken')
    expect((await names(...own, hosted(4, { alpha: 5 }))).at(-1)).not.toEqual(['Not taken', 'claude'])
  })

  test('a run that an older version began in the middle of a session takes only a title from after that', async () => {
    await board(repo([]))
    const run = (id: string, startedAt: number, over = {}) => ({ do: 'add' as const, run: { id, repoPath: REPO, kind: 'talk' as const, startedAt, sessions: [marker(1)], ...over } })
    await store.apply([run('first', 1), run('later', NOW, { name: 'why is it slow', nameFrom: 'text', fromStart: true })])
    const line = (row: object) => appendFileSync(file(1), JSON.stringify(row) + '\n')
    say(1, 'The old title')
    line({ type: 'user', timestamp: new Date(NOW + 10).toISOString() })
    expect((await names(hosted(1))).at(-1)).toEqual(['why is it slow', 'text'])
    say(1, 'Slow build')
    expect((await names(hosted(1))).at(-1)).toEqual(['Slow build', 'claude'])
  })

  test('a long text is cut at a word', async () => {
    const word = 'wörd '
    await start(1, `  ${word.repeat(50)}`)
    await start(2, '😀'.repeat(200))
    await start(3, 'a'.repeat(NAME_MAX))
    const [cut, solid, whole] = (await board(repo([])))!.map((r) => r.name!)
    expect(cut).toBe(`${word.repeat(23)}wörd…`)
    expect(solid).toBe(`${'😀'.repeat(59)}…`)
    expect(whole).toBe('a'.repeat(NAME_MAX))
    expect(Math.max(cut!.length, solid!.length)).toBeLessThanOrEqual(NAME_MAX)
  })
})

test('a server that only reads shows the runs and changes nothing', async () => {
  const id = await start(1, 'talk')
  const reader = await open(false)
  const before = writes
  const seen = await board(repo([hosted(1, { alpha: 10 }), hosted(2)]), reader.keeper)
  expect(seen).toEqual([{ id, kind: 'work', name: 'talk', nameFrom: 'text', startedAt: 1, sessions: [marker(1)] }])
  expect(await reader.keeper.started({ marker: marker(9), repoPath: REPO, skill: 'plan', text: '', startedAt: 1 })).toBeUndefined()
  expect(writes).toBe(before)
  await reader.keeper.close()
})

describe('an ended run takes no new work', () => {
  const TASK = 'task-quick'
  const merged = (number: number, mergedAt: number): PrStatus => ({ number, state: 'merged', checks: 'pass', checkedAt: NOW, branch: TASK, mergedAt })
  /** The repo with the task's branch there or not. A claim says nothing. */
  const at = (sessions: HostedSession[], agents: AgentRun[], prs: PrStatus[], branches: string[]): BoardRepo => ({ ...repo(sessions, agents), prs, branches })
  const own = (r: BoardRepo) => (r.saved ?? []).map(({ id, name, startedAt, sessions, ref }) => ({ id, name, startedAt, sessions, ref }))
  const archived = async () => (await store.list()).filter((r) => r.archivedAt !== undefined).map(({ id, name, startedAt, sessions, ref }) => ({ id, name, startedAt, sessions, ref }))
  const done: HostedSession['turn'] = { state: 'ended', why: 'done', at: 9 }

  test('a finished one and an archived one keep their name, start, and sessions', async () => {
    await board(repo([]))
    await start(1, 'first')
    const old = engineer(1, TASK, 50)
    const one = hosted(1, {}, { turn: done })
    await board(at([one], [old], [], [TASK]))
    let r = at([one], [old], [merged(7, 60)], [])
    await board(r)
    const first = own(r)[0]!
    expect(first).toMatchObject({ name: 'first', startedAt: 1, sessions: [marker(1)], ref: TASK })
    expect(r.saved![0]).toMatchObject({ finishedAt: NOW, pr: { number: 7 } })

    // A new session builds on a branch with the name. While Auto-continue can't be turned off, the new run would get it: so not yet.
    const second = await keeper.started({ marker: marker(3), repoPath: REPO, skill: 'plan', text: 'second', startedAt: NOW + 30 })
    const again = () => at([one, hosted(3, {}, { turn: { state: 'working', at: NOW + 40 } })], [old, engineer(3, TASK, NOW + 40)], [merged(7, 60)], [TASK])
    stuck = true
    r = again()
    await board(r, keeper, NOW + 50)
    expect(own(r).find((x) => x.ref === TASK)).toEqual(first)
    stuck = false
    r = again()
    const { archive } = await keeper.sync([r], NOW + 50)
    expect(offs).toEqual([`${REPO} ${TASK}`])
    expect(archive).toEqual([{ id: first.id, repo: REPO, name: 'first', about: 'Task', endedAt: NOW, by: 'finish', pr: { number: 7 }, isNew: true, openSessions: [marker(1)] }])
    const two = own(r).find((x) => x.ref === TASK)!
    expect(two).toEqual({ id: second, name: 'second', startedAt: NOW + 30, sessions: [marker(3)], ref: TASK })
    // The new run has nothing of the old one, and doesn't finish on its PR.
    expect([r.agents.filter((a) => a.runs?.includes(second!)).map((a) => a.startedAt), r.prs]).toEqual([[NOW + 40], []])
    expect(r.saved!.find((x) => x.id === second)).not.toHaveProperty('finishedAt')

    // The same for one that the user archived by hand.
    expect(await keeper.archive(r, second!, 'user', NOW + 60)).toBe('archived')
    expect(await keeper.archive(r, second!, 'finish', NOW + 99)).toBe('repeat')
    r = again()
    await board(r, keeper, NOW + 70)
    expect(own(r)).toEqual([])
    r = { ...again(), agents: [...again().agents, engineer(4, TASK, NOW + 80)] }
    r.hosted!.push(hosted(4))
    await board(r, keeper, NOW + 90)
    expect(own(r).find((x) => x.ref === TASK)).toEqual({ id: expect.any(String), name: undefined, startedAt: NOW + 80, sessions: [marker(4)], ref: TASK })
    expect(await archived()).toEqual([first, two])
    // Neither takes a new name.
    expect(await keeper.rename(first.id, 'x')).toBe(false)
  })

  test('a name that merged before the app knew it starts clean', async () => {
    await board(repo([]))
    const id = await start(NOW - 100, 'again')
    const now = () => at([{ ...hosted(NOW - 100, {}, { turn: done }), continuedAt: NOW - 5 }], [engineer(NOW - 100, TASK, NOW - 50)], [merged(7, NOW - 1_000)], [TASK])
    let r = now()
    await board(r)
    // The page asks gh again about a PR that it doesn't have, so it finds the new one.
    expect([r.saved!.map((x) => [x.id, x.ref, x.finishedAt]), r.prs]).toEqual([[[id, TASK, undefined]], []])
    r = { ...now(), prs: [merged(8, NOW - 10)] }
    await board(r)
    expect(r.saved![0]).toMatchObject({ id, finishedAt: NOW, pr: { number: 8 } })
  })

  test('its record keeps the PRs that a newer one on the branch replaced', async () => {
    await board(repo([]))
    const id = (await start(1, 'first'))!
    const [one, two] = [engineer(1, TASK, 50), engineer(1, TASK, 100)]
    const turn = (when: number): Partial<HostedSession> => ({ turn: { state: 'working', at: when } })
    const numbers = async () => (await store.list())[0]!.record!.prs?.map((p) => p.number)
    await board(at([hosted(1, {}, turn(50))], [one], [], [TASK]))

    // The second engineer began after the merge, so the merged PR is not the one of its work. It is still the run's.
    let r = at([hosted(1, {}, turn(100))], [one, two], [merged(7, 60)], [TASK])
    await board(r)
    expect(r.prs).toEqual([])
    expect(await keeper.archive(r, id, 'user', NOW)).toBe('archived')
    expect((await store.list())[0]!.record).toMatchObject({ pr: { number: 7 } })
    expect(await keeper.restore(id, r.hosted!, [r])).toBe('restored')

    // Its next PR closed without a merge, and one more merged. gh names the others too, also one from before the run.
    const closed: PrStatus = { number: 8, state: 'closed', checks: 'pass', checkedAt: NOW, branch: TASK, openedAt: 110 }
    const over = (earlierPrs?: PrStatus[]): BoardRepo => ({ ...at([hosted(1, {}, { turn: done })], [one, two], [merged(9, 120)], []), ...(earlierPrs ? { earlierPrs } : {}) })
    r = over([closed, merged(7, 60), merged(3, 20)])
    // The transcript of its newest engineer is still empty, so it has no time.
    r.agents.push({ id: 'empty', session: session(1), type: 'pod:engineer', tokens: 0, ended: false })
    await board(r)
    expect(r.saved).toMatchObject([{ id, finishedAt: NOW, pr: { number: 7 }, prs: [{ number: 7 }, { number: 9 }, { number: 8 }] }])
    expect(listRuns({ generatedAt: NOW, gh: 'ok', repos: [r] }, NOW)).toMatchObject([{ id, prs: [{ number: 7 }, { number: 9 }, { number: 8 }] }])

    // It goes on, and finishes again while gh names only the newest one.
    const three = engineer(1, TASK, NOW + 10)
    await board({ ...at([hosted(1, {}, turn(NOW + 10))], [one, two, three], [], [TASK]) }, keeper, NOW + 20)
    expect((await store.list())[0]).not.toHaveProperty('finishedAt')
    await board(at([hosted(1, {}, { turn: done })], [one, two, three], [merged(10, NOW + 30)], []), keeper, NOW + 40)
    expect(await numbers()).toEqual([7, 9, 8, 10])

    // Two sessions run one plan, one after the other, and the first one's run is live again. Each run has only its own PR.
    const of = (n: number, mergedAt: number): PrStatus => ({ ...merged(n, mergedAt), branch: 'alpha' })
    const both = (agents: AgentRun[], prs: PrStatus[], earlierPrs: PrStatus[], turnOf: HostedSession['turn'] = done): BoardRepo => ({ ...at([hosted(11, { alpha: 20 }, { turn: done }), hosted(12, { alpha: NOW + 10 }, { turn: turnOf })], agents, prs, ['alpha']), path: '/repos/two', earlierPrs })
    await board({ ...at([hosted(11, { alpha: 20 }, { turn: done })], [], [of(7, 60)], ['alpha']), path: '/repos/two' })
    await board({ ...at([hosted(11, { alpha: 20 }, { turn: done })], [], [of(7, 60)], []), path: '/repos/two' })
    await board(both([], [of(7, 60)], [], turn(NOW + 11).turn), keeper, NOW + 12)
    const more = { ...engineer(11, 'x', NOW + 20), branch: undefined } as AgentRun
    await board(both([more], [of(9, NOW + 40)], [of(7, 60)]), keeper, NOW + 50)
    await board({ ...both([more], [of(9, NOW + 40)], [of(7, 60)]), branches: [] }, keeper, NOW + 60)
    const records = (await store.list()).filter((x) => x.repoPath === '/repos/two').map((x) => [x.sessions, x.archivedAt, x.record!.pr!.number, x.record!.prs])
    expect(records).toEqual([[[marker(11)], undefined, 7, undefined], [[marker(12)], undefined, 9, undefined]])
  })

  test('its own session goes on in it: with the same id, name, and row, and its old PR', async () => {
    await board(repo([]))
    const id = await start(1, 'first')
    const old = engineer(1, TASK, 50)
    const one = (over: Partial<HostedSession> = {}) => hosted(1, {}, { turn: done, ...over })
    let r = at([one()], [old], [], [TASK])
    await board(r)
    r = at([one()], [old], [merged(7, 60)], [])
    await board(r)
    expect(r.saved).toMatchObject([{ id, finishedAt: NOW }])

    // An engineer that names no branch begins there: that says nothing of the PR that merged.
    r = at([one({ turn: { state: 'working', at: NOW + 1 } })], [old, { ...engineer(1, 'x', NOW + 1), branch: undefined } as AgentRun], [merged(7, 60)], [])
    await board(r, keeper, NOW + 2)
    expect([r.saved!.map((x) => [x.id, x.finishedAt]), r.prs.map((p) => p.number)]).toEqual([[[id, undefined]], [7]])

    // An agent begins a side task there. The run is live, and its first PR is still its own, merged.
    const side = engineer(1, 'task-side', NOW + 10)
    r = at([one({ turn: { state: 'working', at: NOW + 11 } })], [old, side], [merged(7, 60)], ['task-side'])
    await board(r, keeper, NOW + 20)
    expect(r.saved).toEqual([{ id, kind: 'work', name: 'first', nameFrom: 'text', startedAt: 1, ref: TASK, others: ['task-side'], sessions: [marker(1)] }])
    expect(listRuns({ generatedAt: NOW, gh: 'ok', repos: [r] }, NOW + 20)).toMatchObject([{ id, state: 'running' }])
    expect(r.prs.map((p) => p.number)).toEqual([7])

    // It finishes again with both PRs, and the user goes on once more after the Archive, by naming a plan.
    const both = [merged(7, 60), { ...merged(8, NOW + 30), branch: 'task-side' }]
    r = at([one()], [old, side], both, [])
    await board(r, keeper, NOW + 40)
    expect(r.saved).toMatchObject([{ id, finishedAt: NOW + 40, pr: { number: 7 }, prs: [{ number: 7 }, { number: 8 }] }])
    expect(await keeper.archive(r, id!, 'finish', NOW + 50)).toBe('archived')
    const { archive } = await keeper.sync([at([one()], [old, side], both, [])], NOW + 60)
    expect(archive).toMatchObject([{ id, prs: [{ number: 7 }, { number: 8 }] }])
    r = at([one({ plans: [{ slug: 'alpha', at: NOW + 70 }] })], [old, side], both, [])
    await board(r, keeper, NOW + 80)
    expect(r.saved).toMatchObject([{ id, name: 'first', ref: 'alpha', others: [TASK, 'task-side'] }])
    expect(r.saved![0]).not.toHaveProperty('finishedAt')
  })

  test('the report that pod writes after the merge of a task makes no run, and the run finishes again with its PR', async () => {
    await board(repo([]))
    const id = await start(1, 'first')
    const old = engineer(1, TASK, 50)
    /** pod's dispatch of a task's report names the task as its plan, and pod claims the ports again. */
    const reporter = (n: number, ended: boolean): AgentRun => ({ id: `w${n}`, session: session(n), type: 'pod:reporter', plan: TASK, startedAt: NOW + 10, lastAt: NOW + 20, tokens: 1, ended })
    const claims = [{ portBase: 3100, repoPath: REPO, plan: TASK }]
    const shown = async (r: BoardRepo, now: number) => {
      await board(r, keeper, now)
      return listRuns({ generatedAt: now, gh: 'ok', repos: [r] }, now).map((x) => [x.id, x.plan, x.state, x.merged, x.finishedAt !== undefined])
    }
    const one = (turn: HostedSession['turn']) => hosted(1, {}, { turn: turn! })
    await board(at([one(done)], [old], [], [TASK]))
    expect(await shown(at([one(done)], [old], [merged(7, 60)], []), NOW)).toEqual([[id, TASK, 'idle', 7, true]])

    const writes = { ...at([one({ state: 'working', at: NOW + 11 })], [old, reporter(1, false)], [merged(7, 60)], []), claims }
    expect(await shown(writes, NOW + 20)).toEqual([[id, TASK, 'running', 7, false]])
    expect([waitingPrs(writes, NOW + 20), writes.refs, nextStepItems(listRuns({ generatedAt: NOW, gh: 'ok', repos: [writes] }, NOW + 20)[0], writes, NOW + 20)!.card.title]).toEqual([[], [TASK], 'PR #7 merged'])
    expect(await shown(at([one({ state: 'ended', why: 'done', at: NOW + 30 })], [old, reporter(1, true)], [merged(7, 60)], []), NOW + 40)).toEqual([[id, TASK, 'idle', 7, true]])

    // You can also ask for it in another session: that one gets no row of the task.
    const other = at([one(done), hosted(2, {}, { turn: { state: 'working', at: NOW + 50 } })], [old, { ...reporter(2, false), startedAt: NOW + 50, lastAt: NOW + 55 }], [merged(7, 60)], [])
    expect((await shown(other, NOW + 60)).filter(([, ref]) => ref !== undefined)).toEqual([[id, TASK, 'idle', 7, true]])
  })

  test('one that goes on while a newer run has its name leaves the name to that one', async () => {
    await board(repo([]))
    const [id, next] = [await start(1, 'first'), await start(2, 'second')]
    let r = repo([hosted(1, { alpha: 10 })])
    await board(r)
    await keeper.archive(r, id!, 'user', NOW)
    await board(repo([hosted(1, { alpha: 10 }), hosted(2, { alpha: NOW + 5 })]))
    r = repo([hosted(1, { alpha: NOW + 9 }), hosted(2, { alpha: NOW + 5 })], [engineer(1, 'task-x', NOW + 10)])
    await board(r)
    expect(r.saved!.map((x) => [x.id, x.name, x.ref, x.others, x.sessions])).toEqual([[id, 'first', 'task-x', undefined, [marker(1)]], [next, 'second', 'alpha', undefined, [marker(2)]]])
    expect(r.refs).toEqual(['task-x', 'alpha'])
  })
})

describe('the agents of a run are those that its sessions started', () => {
  const A = 'task-a'
  const B = 'task-b'
  /** An agent of session `n`, by its id. With no `branch`, its dispatch names no run. */
  const agent = (id: string, n: number, startedAt: number, over: Partial<AgentRun> = {}): AgentRun => ({ id, session: session(n), type: 'pod:engineer', startedAt, lastAt: startedAt + 5, tokens: 1, ended: true, ...over })
  const review = (id: string, n: number, startedAt: number, branch: string) => agent(id, n, startedAt, { type: 'pod:reviewer', kind: 'task', branch, fixes: 0 })
  const at = (sessions: HostedSession[], agents: AgentRun[], over: Partial<BoardRepo> = {}): BoardRepo => ({ ...repo(sessions, agents), claims: [], ...over })
  const ids = (r: BoardRepo, ref: string) => runAgents(r, ref).map((a) => a.id).sort()
  const typed = (...times: number[]) => ({ jobs: times.map((time) => ({ at: time })) })
  beforeEach(async () => void (await board(repo([]))))

  test('with no branch, another branch, or another name in the dispatch, and none of another run', async () => {
    const [one, two] = [await start(1, 'one'), await start(2, 'two')]
    const mine = [agent('build', 1, 10), review('review', 1, 20, A), agent('fix', 1, 30), agent('moved', 1, 40, { branch: 'task-a-2' }), agent('named', 1, 50, { branch: 'main' })]
    // The other run's engineers name this run's branch, before and after that run has a name of its own.
    const others = [agent('early', 2, 21, { branch: A }), review('theirs', 2, 60, B), agent('late', 2, 70, { branch: A })]
    const sessions = [hosted(1, {}, typed(5)), hosted(2, {}, typed(5))]
    for (const [agents, own, theirs] of [
      [[...mine, others[0]!], ['build', 'fix', 'moved', 'named', 'review'], undefined],
      [[...mine, ...others], ['build', 'fix', 'moved', 'named', 'review'], ['early', 'late', 'theirs']],
    ] as const) {
      const r = at(sessions, [...agents])
      const saved = (await board(r))!
      expect(saved.find((x) => x.ref === A)).toMatchObject({ id: one, sessions: [marker(1)] })
      expect(ids(r, A)).toEqual(own)
      expect(saved.find((x) => x.id === two)).toMatchObject({ sessions: [marker(2)], ...(theirs ? { ref: B } : {}) })
      if (theirs) expect(ids(r, B)).toEqual(theirs)
      // The other run has no name yet, and its engineer shows all the same.
      const row = listRuns({ generatedAt: NOW, gh: 'ok', repos: [r] }, NOW).find((x) => x.id === two)!
      expect(runCards(r, row, NOW).slots.flatMap((s) => s.cards.flatMap((c) => c.log?.agent ?? []))).toEqual(theirs ?? ['early'])
    }
  })

  test("two runs: a PR is not offered while another run's agent works on its branch", async () => {
    await start(1, 'one')
    await start(2, 'two')
    const pr: PrStatus = { number: 7, state: 'open', checks: 'pass', checkedAt: NOW, branch: A }
    const mine = [agent('build', 1, 10), review('review', 1, 20, A)]
    const busy = (over: Partial<AgentRun> = {}) => agent('theirs', 2, NOW - 100, { branch: A, ended: false, ...over })
    const read = async (other: AgentRun, two: Partial<HostedSession> = {}, prs = [pr], one: HostedSession['turn'] = { state: 'ended', why: 'done', at: 25 }) => {
      const r = at([hosted(1, {}, { ...typed(5), turn: one! }), hosted(2, {}, { ...typed(5), turn: { state: 'working', at: NOW - 50 }, ...two })], [...mine, other], { prs })
      await board(r)
      const run = listRuns({ generatedAt: NOW, gh: 'ok', repos: [r] }, NOW).find((x) => x.plan === A)!
      const { card } = nextStepItems(run, r, NOW)!
      const merge = runCards(r, run, NOW).slots.find((s) => s.key === 'merge')!.cards[0]!
      return { state: run.state, title: card.title, action: card.action.kind, merge: [merge.state, merge.detail], prs: waitingPrs(r, NOW).map((x) => x.number), send: autoWillSend(r, { repoId: r.id, run: A }, NOW)?.word, step: runStep(r, A, NOW) }
    }
    const held = { state: 'idle', title: 'Another session works on PR #7', action: 'none', merge: ['wait', 'PR #7 · another session works on it'], prs: [], send: undefined, step: undefined }
    const offered = { state: 'needs-you', title: 'Merge PR #7', action: 'merge', merge: ['you', 'PR #7 is ready'], prs: [7], send: undefined, step: undefined }
    expect(await read(busy())).toEqual(held)
    // Also when the run's own session came back, or closed, so nothing says to go on there.
    expect(await read(busy(), {}, [pr], { state: 'ended', why: 'error', at: 25 })).toEqual(held)
    // A reviewer that names only the PR, and an engineer in a normal terminal.
    expect(await read(busy({ type: 'pod:reviewer', kind: 'task', branch: undefined, pr: 7 }))).toEqual(held)
    expect(await read(busy({ session: session(9) }))).toEqual(held)
    // It ended, went quiet, or its session stopped. Or it works on another branch, or can be of another repo.
    for (const [other, two] of [
      [busy({ ended: true }), {}],
      [busy({ startedAt: NOW - 9e6, lastAt: NOW - 8e6 }), {}],
      [busy(), { state: 'ended' as const }],
      [busy({ branch: B }), {}],
      [busy({ session: session(9), sessionUnproven: true as const }), {}],
    ] as const) expect(await read(other, two), JSON.stringify(other)).toEqual(offered)
  })

  /** What the page shows of the one run there is: its state, its card, its Merge cards, and what Auto-continue sends. */
  const shown = async (r: BoardRepo, now = NOW) => {
    await board(r, keeper, now)
    const rows = listRuns({ generatedAt: now, gh: 'ok', repos: [r] }, now)
    expect(rows).toHaveLength(1)
    const { card, rest } = nextStepItems(rows[0], r, now)!
    const merges = runCards(r, rows[0]!, now).slots.find((s) => s.key === 'merge')?.cards.map((c) => `${c.state}: ${c.detail}`)
    const offered = [card, ...rest].flatMap((i) => (i.action.kind === 'merge' ? [i.action.number] : []))
    expect(waitingPrs(r, now).map((p) => p.number)).toEqual(offered)
    const cards = runCards(r, rows[0]!, now).slots.map((s) => `${s.key}: ${s.cards.map((c) => `${c.state} ${c.detail}`).join(', ')}`)
    return { state: rows[0]!.state, card: [card.title, card.detail], step: runStep(r, rows[0]!.plan!, now), cards, merges, offered, auto: autoWillSend(r, { repoId: r.id, run: rows[0]!.plan!, lastKey: lastKey! }, now)?.key, finished: rows[0]!.finishedAt !== undefined }
  }
  /** The slot, the card, and the agent of each card that has one. */
  const logs = (r: BoardRepo) => runCards(r, listRuns({ generatedAt: NOW, gh: 'ok', repos: [r] }, NOW)[0]!, NOW).slots.flatMap((s) => s.cards.flatMap((c) => (c.log ? [`${s.key} ${c.key} ${c.log.agent}`] : [])))
  let lastKey: string | undefined
  beforeEach(() => void (lastKey = undefined))
  const ended = (time: number): HostedSession['turn'] => ({ state: 'ended', why: 'done', at: time })
  const prOf = (number: number, branch: string, over: Partial<PrStatus> = {}): PrStatus => ({ number, branch, state: 'open', checks: 'pass', checkedAt: NOW, ...over })

  test('work that moves to another branch is one row, with the PR of that branch', async () => {
    const id = await start(1)
    const agents = [agent('build', 1, 10, { branch: A }), review('review', 1, 20, 'task-a-2')]
    const r = at([hosted(1, {}, { ...typed(5), turn: ended(30) })], agents, { prs: [prOf(7, 'task-a-2')] })
    expect(await shown(r)).toMatchObject({ state: 'needs-you', merges: ['you: PR #7 is ready'], offered: [7] })
    expect([r.saved!.map((x) => [x.id, x.ref, x.others]), ids(r, A), joinedRun(r, r.hosted![0]!, NOW)]).toEqual([[[id, A, ['task-a-2']]], ['build', 'review'], A])
    // The engineer goes on, by its old name: its PR is not offered meanwhile.
    const busy = at([hosted(1, {}, { ...typed(5), turn: { state: 'working', at: 40 } })], [{ ...agents[0]!, lastAt: NOW - 50, ended: false }, agents[1]!], { prs: [prOf(7, 'task-a-2')] })
    expect(await shown(busy)).toMatchObject({ state: 'running', offered: [] })
  })

  test('a PR is not offered while an engineer works on its branch, also when a review wrote last', async () => {
    await start(1)
    const working = [hosted(1, {}, { ...typed(5), turn: { state: 'working', at: NOW - 900 } })]
    const build = agent('a1', 1, NOW - 1000, { branch: A, lastAt: NOW - 800, ended: false })
    const passed = { ...review('a2', 1, NOW - 700, A), lastAt: NOW - 500 }
    const prs = [prOf(7, A)]
    expect(await shown(at(working, [build, passed], { prs, branches: [A] }))).toMatchObject({ state: 'running', offered: [] })
    expect(await shown(at(working, [{ ...build, ended: true }, passed], { prs, branches: [A] }))).toMatchObject({ offered: [7] })
    // A branch that had a review before its work moved: its engineer works on the PR of the other one now.
    const moved = [build, review('a3', 1, NOW - 750, A), { ...review('a4', 1, NOW - 600, 'task-a-2'), lastAt: NOW - 500 }]
    expect(await shown(at(working, moved, { prs: [prOf(7, 'task-a-2')], branches: [A, 'task-a-2'] }))).toMatchObject({ offered: [] })
  })

  test('a side task before, while, and after the first PR is merged, in both orders, with one closed', async () => {
    await start(1)
    lastKey = undefined
    const first = [agent('a1', 1, 10), review('a2', 1, 20, A)]
    const side = agent('b1', 1, 110)
    const sideReview = review('b2', 1, 120, B)
    const s = (turn: HostedSession['turn'], over: Partial<HostedSession> = {}) => [hosted(1, {}, { ...typed(5, 100), turn: turn!, ...over })]
    const working = { state: 'working', at: NOW - 10 } as const
    const busy = { ...side, lastAt: NOW - 10, ended: false }
    const both = [A, B]
    // While its engineer works, the first PR waits: after a typed command and after plain words, with a branch and with none.
    const plain = { jobs: [{ at: 5 }, { at: 100, maybe: true as const }] }
    for (const over of [{}, plain]) {
      for (const one of [busy, { ...busy, branch: B }]) {
        const now = await shown(at(s(working, over), [...first, one], { prs: [prOf(7, A)], branches: both }))
        expect(now).toMatchObject({ state: 'running', offered: [], finished: false })
        expect(now.merges![0]).toBe('wait: PR #7 · an engineer still works')
      }
      // It is done, and its review runs: the first one is offered again.
      expect(await shown(at(s(working, over), [...first, side, { ...sideReview, lastAt: NOW - 10, ended: false }], { prs: [prOf(7, A), prOf(8, B)], branches: both }))).toMatchObject({ offered: [7] })
    }
    expect(await shown(at(s(working), [...first, busy], { prs: [prOf(7, A)], branches: both }))).toMatchObject({
      cards: ['build: done builds the change, live builds the change', 'review: done passed, wait not started', 'merge: wait PR #7 · an engineer still works, wait not started'],
    })
    // Its session stopped, so nothing of it works, whatever its transcript says.
    expect(await shown(at(s(ended(NOW - 5)), [...first, { ...busy, branch: B }], { prs: [prOf(7, A)], branches: both }))).toMatchObject({ offered: [7] })

    // You typed the side task while the first engineer worked: no PR is there yet, and both engineers show.
    const early = [{ ...first[0]!, lastAt: NOW - 20, ended: false }, busy]
    expect(await shown(at(s(working), early, { branches: both }))).toMatchObject({ state: 'running', offered: [], finished: false, cards: ['build: live builds the change, live builds the change', 'review: wait not started, wait not started', 'merge: wait not started, wait not started'] })
    // Both are reviewed. Merge one, then the other.
    const all = [...first, side, sideReview]
    const stop = (time: number, over: Partial<HostedSession> = {}) => s(ended(time), over)
    const merged = (n: number, branch: string, mergedAt: number) => prOf(n, branch, { state: 'merged', mergedAt })
    for (const [x, y] of [[[7, A], [8, B]], [[8, B], [7, A]]] as [[number, string], [number, string]][]) {
      lastKey = undefined
      const open = [prOf(7, A), prOf(8, B)]
      expect(await shown(at(stop(NOW - 1000), all, { prs: open, branches: both }))).toMatchObject({ state: 'needs-you', offered: [7, 8], merges: ['you: PR #7 is ready', 'you: PR #8 is ready'], auto: undefined })
      const one = [merged(...x, NOW - 500), prOf(...y)]
      // pod waits for the merge, so one `continue` goes out. The other PR is still offered, and the run isn't finished.
      expect(await shown(at(stop(NOW - 1000), all, { prs: one, branches: both }))).toMatchObject({ state: 'needs-you', offered: [y[0]], auto: `fix-merged:${x[0]}`, finished: false })
      lastKey = `fix-merged:${x[0]}`
      expect(await shown(at(stop(NOW - 1000), all, { prs: one, branches: both }))).toMatchObject({ auto: undefined })
      // It merged before the turn that handed the other PR over ended: pod doesn't wait for it.
      lastKey = undefined
      expect(await shown(at(stop(NOW - 400), all, { prs: one, branches: both }))).toMatchObject({ auto: undefined, offered: [y[0]] })
      lastKey = `fix-merged:${x[0]}`
      const two = [merged(...x, NOW - 500), merged(...y, NOW - 200)]
      expect(await shown(at(stop(NOW - 400), all, { prs: two, branches: [y[1]] }))).toMatchObject({ offered: [], auto: `fix-merged:${y[0]}`, finished: false })
    }
    // pod cleaned up after the newer merge only: the older one sends nothing after it.
    lastKey = 'fix-merged:8'
    expect(await shown(at(stop(NOW - 1000), all, { prs: [merged(7, A, NOW - 500), merged(8, B, NOW - 200)], branches: [A] }))).toMatchObject({ auto: undefined, finished: false })
    // A PR that was closed without a merge holds nothing back, and neither does the branch that it leaves.
    const closed = [merged(7, A, NOW - 500), prOf(8, B, { state: 'closed' })]
    const end = at(stop(NOW - 400), all, { prs: closed, branches: [B] })
    expect(await shown(end)).toMatchObject({ offered: [], finished: true })
    expect(end.saved).toMatchObject([{ pr: { number: 7 }, prs: [{ number: 7 }, { number: 8 }], left: [`the local branch ${B}`] }])
  })

  test('not finished while a side task has no PR yet, or gh was not asked about it', async () => {
    await start(1)
    const agents = [agent('a1', 1, 10), review('a2', 1, 20, A), agent('b1', 1, 110, { branch: B })]
    const prs = [prOf(7, A, { state: 'merged', mergedAt: 50 })]
    const session = [hosted(1, {}, { ...typed(5), turn: ended(130) })]
    expect(await shown(at(session, agents, { prs, branches: [B] }))).toMatchObject({ state: 'needs-you', finished: false })
    expect(await shown(at(session, agents, { prs, branches: [], ghReads: [{ branch: B, read: false }] }))).toMatchObject({ finished: false })
    // Its branch is gone with no PR: it was given up.
    expect(await shown(at(session, agents, { prs, branches: [], ghReads: [{ branch: B, read: true }] }))).toMatchObject({ finished: true })
  })

  test('a task that ended with no review keeps the run open, so you can go on there later', async () => {
    await start(1)
    const agents = [agent('a1', 1, 10), review('a2', 1, 20, A), agent('b1', 1, 110)]
    const r = (list: AgentRun[], branches: string[]) => at([hosted(1, {}, { ...typed(5, 100), turn: ended(130) })], list, { prs: [prOf(7, A, { state: 'merged', mergedAt: 50 })], branches })
    await board(r(agents, [A]))
    expect(await shown(r(agents, []))).toMatchObject({ state: 'needs-you', finished: false })
    expect(await shown(r(agents.slice(0, 2), []))).toMatchObject({ finished: true })
  })

  test('a typed task ends with the branch that its review names, with each of its engineers', async () => {
    await start(1)
    const merged = (n: number, branch: string) => prOf(n, branch, { state: 'merged', mergedAt: NOW - 500 })
    const over = async (agents: AgentRun[], prs: PrStatus[], jobs = [5, 100]) => {
      // The Board has the branches first: a run takes a branch while it is there.
      const r = (more: Partial<BoardRepo>) => at([hosted(1, {}, { ...typed(...jobs), turn: ended(NOW - 1000)! })], agents, more)
      await board(r({ prs: prs.map((p) => prOf(p.number, p.branch!)), branches: prs.map((p) => p.branch!) }))
      const { finished, merges } = await shown(r({ prs, branches: [] }))
      return [finished, merges?.length]
    }
    const first = [agent('a1', 1, 10), review('a2', 1, 20, A)]
    // The second task needed two engineers before its review.
    expect(await over([...first, agent('b1', 1, 110, { ended: false }), agent('b2', 1, 115), review('b3', 1, 120, B)], [merged(7, A), merged(8, B)])).toEqual([true, 2])
  })

  test('a run whose branch got more work after its merge ends with that merge when the work was given up', async () => {
    await start(1)
    const agents = [agent('a1', 1, 10, { branch: A }), review('a2', 1, 20, A), agent('a3', 1, 110, { branch: A })]
    const s = [hosted(1, {}, { ...typed(5), turn: ended(NOW - 1000)! })]
    const prs = [prOf(7, A, { state: 'merged', mergedAt: 50 })]
    // While the branch is there, the work on it has no PR yet.
    expect(await shown(at(s, agents, { prs, branches: [A] }))).toMatchObject({ finished: false })
    // gh answered before that work ended, so a second PR can be there.
    expect(await shown(at(s, agents, { prs: [{ ...prs[0]!, checkedAt: 112 }], branches: [] }))).toMatchObject({ finished: false })
    expect(await shown(at(s, agents, { prs, branches: [] }))).toMatchObject({ finished: true })
  })

  test('a typed task that goes on with the branch of the first one ends with it', async () => {
    await start(1)
    const agents = [agent('a1', 1, 10), review('a2', 1, 20, A), agent('a3', 1, 110), review('a4', 1, 120, A)]
    const r = at([hosted(1, {}, { ...typed(5, 100), turn: ended(NOW - 1000)! })], agents, { prs: [prOf(7, A, { state: 'merged', mergedAt: NOW - 500 })], branches: [A] })
    await board(r)
    const end = at(r.hosted!, agents, { prs: r.prs, branches: [] })
    expect(await shown(end)).toMatchObject({ finished: true, merges: ['done: PR #7 · merged'] })
  })

  test('the open PR of a branch waits while a second task typed for it is built, and until it is reviewed', async () => {
    await start(1)
    const [build, passed, more, again] = [agent('a1', 1, 10), review('a2', 1, 20, A), agent('a3', 1, 110), review('a4', 1, 120, A)]
    const offered = async (agents: AgentRun[], turn: HostedSession['turn'] = { state: 'working', at: NOW - 10 }) =>
      (await shown(at([hosted(1, {}, { ...typed(5, 100), turn: turn! })], agents, { prs: [prOf(7, A)], branches: [A] }))).offered
    expect(await offered([build, passed])).toEqual([7])
    expect(await offered([build, passed, { ...more, lastAt: NOW - 10, ended: false }])).toEqual([])
    // Its work has no name yet, so it can be on this PR.
    expect(await offered([build, passed, more])).toEqual([])
    expect(await offered([build, passed, more, { ...again, lastAt: NOW - 10, ended: false }])).toEqual([])
    expect(await offered([build, passed, more, again])).toEqual([7])
    // Claude stopped with no review, or the engineer never handed back: the PR doesn't stay hidden.
    for (const last of [more, { ...more, ended: false }]) expect(await offered([build, passed, last], ended(NOW - 5))).toEqual([7])
  })

  test('whose card an engineer with no branch is on, in other orders', async () => {
    await start(1)
    const working = { state: 'working', at: NOW - 100 } as const
    const both = { prs: [prOf(7, A), prOf(8, B)], branches: [A, B] }
    const offered = async (agents: AgentRun[], over: Partial<BoardRepo> = both, jobs = typed(5, 100)) => (await shown(at([hosted(1, {}, { ...jobs, turn: working })], agents, over))).offered
    const busy = { ended: false, lastAt: NOW - 10 }
    // The second task was typed before the first review: each review has the engineer of its own task.
    const [a, b, ra, rb] = [agent('a1', 1, 10), agent('b1', 1, 110), review('a2', 1, 120, A), review('b2', 1, 130, B)]
    expect(await offered([a, b, ra, rb])).toEqual([7, 8])
    const r = at([hosted(1, {}, { ...typed(5, 100), turn: working })], [a, b, ra, rb], both)
    await board(r)
    expect(logs(r)).toEqual(['build engineer a1', `build engineer:${B} b1`, 'review reviewer a2', `review reviewer:${B} b2`])
    expect(await offered([a, { ...b, ...busy }, ra], { prs: [prOf(7, A)], branches: [A] })).toEqual([])
    // An engineer that goes on holds both.
    const again = { ...b, ...busy, turns: [{ startedAt: 110, endedAt: 115, lastAt: 115, tokens: 1 }, { startedAt: NOW - 50, lastAt: NOW - 10, tokens: 1 }] }
    expect(await offered([a, again, ra, rb])).toEqual([])
    // A fix that the same branch's next review checked says nothing of the other PR.
    const fixed = [agent('a1', 1, 10, { branch: A }), review('a2', 1, 20, A), agent('b1', 1, 30, { branch: B }), review('b2', 1, 40, B), agent('fix', 1, 50), review('a3', 1, 60, A)]
    expect(await offered(fixed, both, typed(5))).toEqual([7, 8])
    // After one more command, a review of the first branch says nothing of the task in between.
    const between = [a, review('a2', 1, 20, A), b, agent('fix', 1, 140, { branch: A }), review('a3', 1, 150, A)]
    const third = at([hosted(1, {}, { ...typed(5, 100, 130), turn: working })], between, { prs: [prOf(7, A)], branches: [A] })
    await board(third)
    expect(logs(third)).toContain('build engineer:new b1')
    // gh has not said yet that the first branch has a PR, so nobody can say that its work moved to the second one.
    const unread = at([hosted(1, {}, { ...typed(5), turn: working })], [agent('a1', 1, 10, { branch: A }), ra, rb], { prs: [prOf(8, B)], branches: [A, B], ghReads: [{ branch: A, read: false }] })
    await board(unread)
    expect(logs(unread)).toContain(`review reviewer:${B} b2`)
  })

  test('an engineer that died, or two tasks at once, hide no PR that was reviewed', async () => {
    await start(1)
    const working = { state: 'working', at: NOW - 100 } as const
    const both = { prs: [prOf(7, A), prOf(8, B)], branches: [A, B] }
    const offered = async (agents: AgentRun[], jobs: HostedSession['jobs'], turn: HostedSession['turn'] = working) => (await shown(at([hosted(1, {}, { jobs: jobs!, turn: turn! })], agents, both))).offered
    const M = NOW - 20 * 60_000
    const plain = (time: number) => ({ at: M + time, maybe: true as const })
    const first = [agent('a1', 1, M + 10, { branch: A }), review('a2', 1, M + 20, A)]
    // Nothing says yet that it ended, and the next engineer took over from it.
    const dead = (time: number, over: Partial<AgentRun> = {}) => agent('dead', 1, M + time, { ended: false, ...over })
    // It holds both only until the session stops, or it was quiet for long.
    const took = [...first, dead(110), agent('b1', 1, M + 120), review('b2', 1, M + 130, B)]
    expect(await offered(took, [plain(5), plain(100)])).toEqual([])
    expect(await offered(took, [plain(5), plain(100)], ended(NOW - 50))).toEqual([7, 8])
    const quiet = took.map((a) => (a.id === 'dead' ? { ...a, work: 'over' as const } : a))
    expect(await offered(quiet, [plain(5), plain(100)])).toEqual([7, 8])
    // A second task, typed while the engineer of the first one was dying, was reviewed before the first one.
    const crossed = [dead(10), agent('b1', 1, M + 18, { branch: B }), review('b2', 1, M + 25, B), agent('a1', 1, M + 32), review('a2', 1, M + 40, A)]
    expect(await offered(crossed, [{ at: M + 5 }, { at: M + 16 }], ended(NOW - 50))).toEqual([7, 8])
    // A command that runs for long writes nothing: an engineer that Claude Code lists as running still holds each PR.
    expect(await offered([first[0]!, dead(12, { branch: A, work: 'on' }), agent('a3', 1, M + 18, { branch: A }), review('a2', 1, M + 24, A), agent('b1', 1, M + 120, { branch: B }), review('b2', 1, M + 130, B)], [plain(5)])).toEqual([])
    // The engineer wrote after the review that checked its branch: once the session stopped, the PR is offered with a word of warning.
    const late = [agent('a1', 1, M + 10, { branch: A, lastAt: M + 40 }), review('a2', 1, M + 20, A), agent('b1', 1, M + 50, { branch: B }), review('b2', 1, M + 60, B)]
    expect(await offered(late, [plain(5)])).toEqual([8])
    expect(await offered(late, [plain(5)], ended(NOW - 50))).toEqual([7, 8])
  })

  test('the next review of a branch takes the engineer that wrote since the last one, also when you typed a task in between', async () => {
    await start(1)
    // Three tasks at once: the second one went on with the branch of the first one.
    const agents = [agent('a1', 1, 13, { lastAt: 33 }), review('a2', 1, 35, A), agent('a3', 1, 18, { lastAt: 40 }), review('a4', 1, 42, A), agent('c1', 1, 23, { lastAt: 37 }), review('c2', 1, 39, B)]
    const sessions = [hosted(1, {}, { ...typed(10, 15, 20), turn: ended(NOW - 1000)! })]
    const prs = [prOf(7, A), prOf(8, B)].map((p) => ({ ...p, state: 'merged' as const, mergedAt: NOW - 500 }))
    await board(at(sessions, agents, { prs, branches: [A, B] }))
    expect(await shown(at(sessions, agents, { prs, branches: [] }))).toMatchObject({ finished: true })
  })

  test('one more engineer of a typed task, and one that died before you typed the next one, leave no work behind', async () => {
    await start(1)
    const prs = [prOf(7, A), prOf(8, B)].map((p) => ({ ...p, state: 'merged' as const, mergedAt: NOW - 500 }))
    const more = [agent('a1', 1, 13), review('a2', 1, 20, A), agent('b1', 1, 110, { branch: B }), agent('dead', 1, 105, { ended: false }), review('b2', 1, 125, B), agent('b3', 1, 210), agent('b4', 1, 220, { branch: B }), review('b5', 1, 230, B)]
    const typedMore = [hosted(1, {}, { ...typed(10, 100, 108, 200), turn: ended(NOW - 1000)! })]
    await board(at(typedMore, more, { prs, branches: [A, B] }))
    expect(await shown(at(typedMore, more, { prs, branches: [] }))).toMatchObject({ finished: true })
  })

  test('a change to a reviewed branch that no review checked says so, also once a second task is reviewed', async () => {
    await start(1)
    const warned = async (agents: AgentRun[], jobs: HostedSession['jobs']) => {
      const r = at([hosted(1, {}, { jobs: jobs!, turn: ended(NOW - 50)! })], agents, { prs: [prOf(7, A), prOf(8, B)], branches: [A, B] })
      expect(await shown(r)).toMatchObject({ offered: [7, 8] })
      const { card, rest } = nextStepItems(listRuns({ generatedAt: NOW, gh: 'ok', repos: [r] }, NOW)[0], r, NOW)!
      return [card, ...rest].flatMap((i) => (i.action.kind === 'merge' ? [[i.action.number, i.warnings]] : []))
    }
    const changed = [agent('a1', 1, 10), review('a2', 1, 20, A), agent('change', 1, 30)]
    const want = [[7, ['Fixes not checked.']], [8, undefined]]
    expect(await warned([...changed, agent('b1', 1, 110), review('b2', 1, 120, B)], [{ at: 5 }, { at: 100, maybe: true }])).toEqual(want)
    // Claude built the second one itself, after you typed its command.
    expect(await warned([...changed, review('b2', 1, 120, B)], [{ at: 5 }, { at: 100 }])).toEqual(want)
  })

  test("a review of another run's branch is no review of this run's PR", async () => {
    await start(1)
    await start(2)
    const agents = [agent('a1', 1, 10, { branch: A }), agent('b1', 2, 10, { branch: B }), review('b2', 1, 40, B)]
    const r = at([1, 2].map((n) => hosted(n, {}, { ...typed(5), turn: ended(50)! })), agents, { prs: [prOf(7, A)] })
    await board(r)
    expect([ids(r, A), waitingPrs(r, NOW)]).toEqual([['a1', 'b2'], []])
  })

  test('a change with no branch leaves a word of warning on each PR that it can be in', async () => {
    await start(1)
    const agents = [agent('a1', 1, 10, { branch: A }), review('a2', 1, 20, A), agent('b1', 1, 30, { branch: B }), review('b2', 1, 40, B)]
    const prs = [prOf(7, A), prOf(8, B)]
    const change = agent('fix', 1, NOW - 100, { lastAt: NOW - 10, ended: false })
    expect(await shown(at([hosted(1, {}, { ...typed(5), turn: { state: 'working', at: NOW - 100 } })], [...agents, change], { prs }))).toMatchObject({ offered: [] })
    // It ended: both are offered, and both say that nobody checked the change.
    const r = at([hosted(1, {}, { ...typed(5), turn: ended(NOW - 5) })], [...agents, { ...change, ended: true }], { prs })
    expect(await shown(r)).toMatchObject({ offered: [7, 8] })
    const { card, rest } = nextStepItems(listRuns({ generatedAt: NOW, gh: 'ok', repos: [r] }, NOW)[0], r, NOW)!
    expect([card, ...rest].flatMap((i) => (i.action.kind === 'merge' ? [i.warnings] : []))).toEqual([['Fixes not checked.'], ['Fixes not checked.']])
  })

  test('a plan and a task in one session: one row, each PR, and the row goes by the plan', async () => {
    await start(1)
    const side = [agent('b1', 1, 30, { branch: B }), review('b2', 1, 40, B)]
    const app = (named: Record<string, number>, turn: HostedSession['turn'] = ended(NOW - 1000)) => [hosted(1, named, { ...typed(5), turn: turn! })]
    // While the run is that task alone, an engineer that goes on in a normal terminal holds its PR too.
    const held = { card: ['PR #8 · an engineer still works', 'You can merge it once that work is done.'], step: undefined, auto: undefined, offered: [] }
    const outside = agent('o', 1, 0, { branch: B, session: session(9), lastAt: NOW - 10, ended: false })
    expect(await shown(at(app({}), [outside, ...side], { prs: [prOf(8, B)], branches: [B] }))).toMatchObject({ ...held, state: 'idle', merges: ['wait: PR #8 · an engineer still works'] })
    // The task came first, and goes on beside the plan.
    await board(at(app({}), side, { prs: [prOf(8, B)], branches: [B] }))
    offs = []
    let r = at(app({ alpha: 50 }), side, { prs: [prOf(8, B)], branches: [B] })
    expect(await shown(r)).toMatchObject({ state: 'needs-you', offered: [8] })
    expect(r.saved!.map((x) => [x.ref, x.others])).toEqual([['alpha', [B]]])
    // Its PR merged. In the middle of a plan, the word for it would move the plan on, so the app sends none by itself.
    r = at(app({ alpha: 50 }), side, { prs: [prOf(8, B, { state: 'merged', mergedAt: NOW - 500 })], branches: [B] })
    expect(await shown(r)).toMatchObject({ offered: [], auto: undefined, finished: false })
    expect(runCards(r, listRuns({ generatedAt: NOW, gh: 'ok', repos: [r] }, NOW)[0]!, NOW).slots.map((s) => s.key)).toEqual(['research', 'plan', 'build', 'review', 'merge'])

    const building = buildRepoModel({ 'pod-docs/README.md': '# pod docs\n\npod docs: 2\n', 'pod-docs/plans/alpha.md': plan('Alpha').replace('| planned |', '| active |') })
    expect(await shown(at(app({ alpha: 50 }), side, { model: building, prs: r.prs, branches: [B] }))).toMatchObject({ offered: [], auto: undefined })

    // An engineer of the plan holds the task's PR too.
    const slice = agent('s1', 1, NOW - 100, { branch: 'one-A1', plan: 'alpha', sprint: 'one', slice: 'A1', lastAt: NOW - 10, ended: false })
    const busy = app({ alpha: 50 }, { state: 'working', at: NOW - 100 })
    expect(await shown(at(busy, [...side, slice], { model: building, prs: [prOf(8, B)], branches: [B] }))).toMatchObject({ offered: [], state: 'running' })
    expect(await shown(at(busy, [...side, { ...slice, ended: true }], { model: building, prs: [prOf(8, B)], branches: [B] }))).toMatchObject({ offered: [8] })

    // One that works in a normal terminal, while the app's session stands at a stop of the plan: nothing of that stop goes out past
    // the PR, and the card says what the run waits for. Also for a PR that is yours because its review failed and Claude stopped.
    const next = buildRepoModel({ 'pod-docs/README.md': '# pod docs\n\npod docs: 2\n', 'pod-docs/plans/alpha.md': `${plan('Alpha').replace('| planned |', '| done |')}| two | g | planned | — |\n` })
    const planned = { ...slice, session: session(9), startedAt: 0 }
    const failed = [side[0]!, { ...side[1]!, fixes: 1 }]
    const stopped = (agents: AgentRun[]) => shown(at(app({ alpha: 50 }), agents, { model: next, prs: [prOf(8, B)], branches: [B] }))
    for (const [agents, merge] of [[side, 'wait: PR #8 · an engineer still works'], [failed, 'wait: not started']] as const) {
      expect(await stopped([...agents, planned])).toMatchObject({ ...held, state: 'idle', merges: ['wait: not started', merge] })
      expect(await stopped([...agents, { ...planned, ended: true }])).toMatchObject({ state: 'needs-you', card: ['Merge PR #8', expect.anything()], step: undefined, auto: undefined, offered: [8] })
    }

    // The plan is done and merged first, with the task's PR open: that one is still offered, and only its merge ends the run.
    const model = buildRepoModel({ 'pod-docs/README.md': '# pod docs\n\npod docs: 2\n', 'pod-docs/plans/alpha.md': plan('Alpha').replace('active', 'archived').replace('| planned |', '| done |') })
    const final = prOf(12, 'alpha', { state: 'merged', mergedAt: NOW - 900 })
    expect(await shown(at(app({ alpha: 50 }), side, { model, prs: [final, prOf(8, B)], branches: [B] }))).toMatchObject({ offered: [8], finished: false, merges: ['done: merged PR #12', 'you: PR #8 is ready'] })
    const both = [final, prOf(8, B, { state: 'merged', mergedAt: NOW - 500 })]
    expect(await shown(at(app({ alpha: 50 }), side, { model, prs: both, branches: [B] }))).toMatchObject({ auto: 'fix-merged:8', finished: false })
    r = at(app({ alpha: 50 }), side, { model, prs: both, branches: [] })
    expect(await shown(r)).toMatchObject({ finished: true })
    expect(r.saved).toMatchObject([{ pr: { number: 12 }, prs: [{ number: 12 }, { number: 8 }] }])
  })

  test('Auto-continue stays as you set it when the run goes by another name, and that alone sends nothing', async () => {
    const id = (await start(1))!
    const side = [agent('b1', 1, 30, { branch: B }), review('b2', 1, 40, B)]
    const files = (one: string) => buildRepoModel({ 'pod-docs/README.md': '# pod docs\n\npod docs: 2\n', 'pod-docs/plans/alpha.md': `${plan('Alpha').replace('| planned |', `| ${one} |`)}| two | g | planned | — |\n` })
    const merged = prOf(8, B, { state: 'merged', mergedAt: NOW - 500 })
    const r = (named: Record<string, number>, over: Partial<BoardRepo> = {}) => at([hosted(1, named, { ...typed(5), turn: ended(NOW - 1000)! })], side, { model: files('done'), prs: [merged], branches: [B, 'alpha'], ...over })
    /** What the check sends by itself now. */
    const due = (repo: BoardRepo) => switches.list().flatMap(({ path: _, ...t }) => autoWillSend(repo, { repoId: repo.id, ...t }, NOW)?.key ?? [])
    const runs = () => switches.list().map((t) => t.run)

    await board(r({}))
    await switches.set(REPO, B, true)
    expect(due(r({}, { saved: (await board(r({})))!, refs: [B] }))).toEqual(['fix-merged:8'])
    await switches.saveKey(REPO, B, 'fix-merged:8')
    // The session starts a plan, whose own stop is there at once. The switch can't be saved yet: it stays under the old name.
    full = true
    let next = r({ alpha: 50 })
    await board(next)
    expect([next.saved!.map((x) => x.ref), runs(), due(next)]).toEqual([['alpha'], [B], []])
    full = false
    // Another server on the folder saw the old name too.
    const second = await open()
    await second.keeper.sync([r({ alpha: 50 })], NOW)
    const mine = createAutoContinueStore({ file: join(dir, 'auto-continue.json') })
    expect(mine.list().map((t) => t.run)).toEqual(['alpha'])
    await second.keeper.close()
    next = r({ alpha: 50 })
    await board(next)
    expect([runs(), due(next)]).toEqual([['alpha'], []])
    // The plan goes on to its end: the word for its own merge goes out, and the one for the task's merge never again.
    const end = (branches: string[]) => r({ alpha: 50 }, { model: buildRepoModel({ 'pod-docs/README.md': '# pod docs\n\npod docs: 2\n', 'pod-docs/plans/alpha.md': plan('Alpha').replace('active', 'archived').replace('| planned |', '| done |') }), prs: [merged, prOf(12, 'alpha', { state: 'merged', mergedAt: NOW - 400 })], branches })
    next = end([B, 'alpha'])
    await board(next)
    expect(due(next)).toEqual(['final-merged:12'])
    await switches.saveKey(REPO, 'alpha', 'final-merged:12')
    next = end([B])
    await board(next)
    expect([next.saved!.map((x) => x.finishedAt), due(next)]).toEqual([[undefined], []])
    // The Archive turns it off, and it stays off after Restore. Nobody else gets it with the old name.
    await keeper.archive(next, id, 'user', NOW)
    expect(await keeper.restore(id, next.hosted!, [next])).toBe('restored')
    expect(runs()).toEqual([])
  })

  test('Auto-continue that is off stays off when the run goes by another name', async () => {
    await start(1)
    const side = [agent('b1', 1, 30, { branch: B }), review('b2', 1, 40, B)]
    await board(at([hosted(1, {}, typed(5))], side, { branches: [B] }))
    // An old switch of the plan's name is no choice for this run.
    await switches.set(REPO, 'alpha', true)
    await board(at([hosted(1, { alpha: 50 }, typed(5))], side, { branches: [B] }))
    expect([(await store.list())[0]!.ref, switches.list()]).toEqual(['alpha', []])
  })

  test('a plan first, then a typed task in its session: the task has cards of its own, and the plan keeps its engineers', async () => {
    await start(1)
    const model = buildRepoModel({ 'pod-docs/README.md': '# pod docs\n\npod docs: 2\n', 'pod-docs/plans/alpha.md': plan('Alpha').replace('| planned |', '| active |') })
    const session = (jobs: number[], turn: HostedSession['turn']) => [hosted(1, { alpha: 5 }, { ...typed(...jobs), turn: turn! })]
    const planned = [agent('p0', 1, 8), agent('p1', 1, 10, { type: 'pod:sprint-planner', plan: 'alpha' }), agent('p2', 1, 20, { type: 'pod:reviewer', kind: 'plan', plan: 'alpha' })]
    const task = agent('t1', 1, 110)
    // Its engineer names no branch, and nothing else is a part yet.
    let r = at(session([100], { state: 'working', at: NOW - 100 }), [...planned, { ...task, lastAt: NOW - 10, ended: false }], { model })
    await shown(r)
    expect(logs(r)).toEqual(['build engineer:p0 p0', 'build engineer:new t1', 'review reviewer p2'])
    // With no command since, the engineer fixes what the review of the plan found.
    r = at(session([], { state: 'working', at: NOW - 100 }), [...planned, task], { model })
    await shown(r)
    expect(logs(r)).toEqual(['build engineer:p0 p0', 'build fix:1 t1', 'review reviewer p2'])
    // The review names the branch. What the plan's own engineers do later is no work of the task.
    const named = [...planned, task, review('t2', 1, 120, B), agent('p3', 1, 130, { plan: 'alpha', type: 'pod:sprint-planner' }), agent('p4', 1, 140)]
    r = at(session([100], ended(NOW - 100)), named, { model, prs: [prOf(8, B)], branches: [B] })
    expect(await shown(r)).toMatchObject({ offered: [8], state: 'needs-you' })
    expect(logs(r).filter((l) => /t1|t2|p0|p4/.test(l))).toEqual(['build engineer:p0 p0', 'build fix:1 p4', `build engineer:${B} t1`, `review reviewer:${B} t2`])
  })

  test("a plan whose file is gone still shows its session's task, whose PR waits for its engineers too", async () => {
    await start(1)
    const slice = agent('s1', 1, NOW - 100, { branch: 'one-A1', sprint: 'one', slice: 'A1', lastAt: NOW - 10, ended: false })
    const side = agent('b1', 1, 30, { branch: B })
    const sessions = (turn: HostedSession['turn']) => [hosted(1, { alpha: 10 }, { ...typed(5), turn: turn! })]
    await board(at(sessions(ended(50)), [side], { prs: [prOf(8, B)], branches: ['alpha', B] }))
    const model = buildRepoModel({ 'pod-docs/README.md': '# pod docs\n\npod docs: 2\n' })
    // The repo is on another branch now. Its task has an open PR, and no review yet.
    expect(await shown(at(sessions(ended(50)), [side], { model, prs: [prOf(8, B)], branches: ['alpha', B] }))).toMatchObject({
      cards: ['build: done builds the change', 'review: you waits for your reply', 'merge: wait PR #8 · after review'],
    })
    expect(await shown(at(sessions({ state: 'working', at: NOW - 100 }), [side, review('b2', 1, 40, B), slice], { model, prs: [prOf(8, B)], branches: ['alpha', B] }))).toMatchObject({ offered: [], merges: ['wait: PR #8 · an engineer still works'] })
    expect(await shown(at(sessions({ state: 'working', at: NOW - 100 }), [side, review('b2', 1, 40, B), { ...slice, ended: true }], { model, prs: [prOf(8, B)], branches: ['alpha', B] }))).toMatchObject({ offered: [8], merges: ['you: PR #8 is ready'] })
    // Nobody can say that the plan is over while its file is gone.
    const merged = { model, prs: [prOf(8, B, { state: 'merged', mergedAt: NOW - 500 })], branches: [] }
    expect(await shown(at(sessions(ended(50)), [side, review('b2', 1, 40, B)], merged))).toMatchObject({ finished: false })
  })

  test('a run from a terminal that goes on in the app, and an agent whose session nobody knows', async () => {
    const id = await start(100)
    const older = agent('older', 7, 10, { branch: A })
    const agents = [older, agent('mine', 100, 120, { branch: A }), agent('beside', 7, 130, { branch: A }), agent('blank', 8, 11, { branch: A, session: '' }), agent('unread', 9, 12, { branch: A, sessionUnproven: true })]
    const r = at([hosted(100)], agents)
    expect((await board(r))!.map((x) => [x.id, x.ref])).toEqual([[id, A]])
    expect(ids(r, A)).toEqual(['mine', 'older'])
    // Work from a terminal alone is no run of the app.
    const alone = at([], [older])
    expect((await board(alone))!.map((x) => x.ref)).toEqual([A])
    expect(otherActivity(at([], [older]), NOW)).toEqual([])
  })

  test('after /clear and a Resume, and with several sessions on one plan', async () => {
    await start(1)
    const held = { sessions: [session(1), session(11), session(12)], liveSession: session(12), startedAt: 90 }
    const agents = [agent('start', 1, 10), review('review', 11, 20, A), agent('last', 12, 100)]
    await board(at([hosted(1, {}, { sessions: [session(1), session(11)] })], agents.slice(0, 2)))
    keeper.resumed(marker(1), marker(2))
    const r = at([{ ...hosted(2, {}, held), sessionId: session(11) }], agents)
    await board(r)
    expect(ids(r, A)).toEqual(['last', 'review', 'start'])

    await start(3)
    await start(4)
    const planner = (id: string, n: number, startedAt: number) => agent(id, n, startedAt, { type: 'pod:sprint-planner', plan: 'alpha' })
    // The task's own session only looks at the plan: it stays with its task.
    const plan = at([hosted(3, { alpha: 10 }), hosted(4), ...r.hosted!], [planner('p1', 3, 20), planner('p2', 4, 30), agent('extra', 4, 40), ...agents, planner('peek', 12, 110)])
    const saved = (await board(plan))!.filter((x) => x.ref === 'alpha')
    expect(saved.map((x) => x.sessions)).toEqual([[marker(3), marker(4)]])
    expect([ids(plan, 'alpha'), ids(plan, A)]).toEqual([['extra', 'p1', 'p2'], ['last', 'peek', 'review', 'start']])
  })
})

test("a run that is not pod's", async () => {
  // One agent on a branch, and one PR. Nothing here reads a plan or a file.
  const refOf = (r: BoardRepo) => unique(r.agents.filter((a) => r.hosted?.some((s) => s.sessions.includes(a.session))).flatMap((a) => a.branch ?? []))
  const unique = (xs: string[]) => [...new Set(xs)]
  const tiny: RunWork = {
    found: (r) => refOf(r).map((ref) => ({ ref, touches: r.hosted!.map((s) => ({ marker: s.marker, at: 5 })) })),
    main: (_r, [ref]) => ref!,
    branches: () => [],
    isFinished: (r, ref) => r.prs.some((p) => p.branch === ref && p.state === 'merged'),
    record: (_r, run) => ({ name: `job ${run.plan}`, about: 'Job', flow: { slots: [], links: [] } as never, pr: { number: 3 }, left: [] }),
    without: (r, ended) => ({ ...r, agents: r.agents.filter((a) => !ended.some((e) => e.ref === a.branch)) }),
    withoutOldPrs: (r) => r,
    own: (r) => r,
  }
  await keeper.close()
  ;({ store, keeper, switches } = await open(true, tiny))
  const at = (prs: PrStatus[] = []): BoardRepo => ({ ...repo([hosted(1)], [engineer(1, 'job', 5)]), model: buildRepoModel({}), prs })
  await keeper.sync([{ ...at(), hosted: [], agents: [] }], NOW)
  const id = await start(1)
  let r = at()
  expect(await board(r)).toEqual([{ id, kind: 'work', startedAt: 1, ref: 'job', sessions: [marker(1)] }])
  expect(listRuns({ generatedAt: NOW, gh: 'ok', repos: [r] }, NOW).filter((x) => x.id === id)).toHaveLength(1)
  expect(await keeper.archive(r, id!, 'finish', NOW)).toBe('not finished')
  r = at([{ number: 3, state: 'merged', checks: 'pass', checkedAt: NOW, branch: 'job' }])
  expect(await board(r)).toEqual([expect.objectContaining({ id, finishedAt: NOW, pr: { number: 3 } })])
  expect(await keeper.archive(r, id!, 'finish', NOW + 1)).toBe('archived')
  r = at()
  const { archive } = await keeper.sync([r], NOW + 2)
  expect([r.saved, r.refs]).toEqual([undefined, []])
  const gone = { id, repo: REPO, name: 'job job', about: 'Job', endedAt: NOW, by: 'finish', pr: { number: 3 }, isNew: true }
  expect(archive).toEqual([{ ...gone, openSessions: [marker(1)] }])
  expect(await keeper.page(id!, [r], [{ marker: marker(1), state: 'ended' }])).toEqual({ ...gone, startedAt: 1, left: [], flow: { slots: [], links: [] }, session: marker(1) })
})
