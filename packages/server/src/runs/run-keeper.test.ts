import { appendFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { autoWillSend, buildRepoModel, joinedRun, listRuns, nextStepItems, otherActivity, podWork, runAgents, runCards, runStep, waitingPrs, type AgentRun, type BoardRepo, type HostedSession, type PrStatus, type RunWork } from '@openaflow/model'
import { afterEach, beforeEach, describe, expect, test } from 'vitest'
import { sessionFileOf } from '../sessions/session-paths.ts'
import { createTitleReader } from '../sessions/session-title.ts'
import { createRunKeeper, MOVE_WAIT_MS, NAME_MAX, type RunKeeper } from './run-keeper.ts'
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
/** When gh last said which PR each branch has. */
let answeredAt: number | undefined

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
  }
  return { store: watched, keeper: createRunKeeper({ store: watched, writable, platform: process.platform, claudeDir: join(dir, 'claude'), titles: createTitleReader(), autoOff, work }) }
}

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'openaflow-keeper-'))
  writes = 0
  broken = false
  offs = []
  stuck = false
  answeredAt = NOW
  ;({ store, keeper } = await open())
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
  await k.sync([r], now, { answeredAt: () => answeredAt })
  return r.saved
}
const start = (n: number, text = '', skill: 'plan' | 'plain' = 'plan') => keeper.started({ marker: marker(n), repoPath: REPO, skill, text, startedAt: n })

test('a session with two runs', async () => {
  await board(repo([]))
  const id = await start(1, 'make tags', 'plain')
  expect(await board(repo([hosted(1)]))).toEqual([{ id, kind: 'talk', name: 'make tags', nameFrom: 'text', startedAt: 1, sessions: [marker(1)] }])

  // It takes the plan it named first. The task its engineer builds is a second run, with the same session.
  const both = repo([hosted(1, { beta: 90, alpha: 50 })], [engineer(1, 'task-quick', 70)])
  const runs = (await board(both))!
  expect(runs).toHaveLength(3)
  expect(runs.find((r) => r.id === id)).toEqual({ id, kind: 'work', name: 'make tags', nameFrom: 'text', startedAt: 1, ref: 'alpha', sessions: [marker(1)] })
  expect(runs.filter((r) => r.id !== id).map(({ id: _, ...r }) => r)).toEqual([
    { kind: 'work', startedAt: 70, ref: 'task-quick', sessions: [marker(1)] },
    { kind: 'work', startedAt: 90, ref: 'beta', sessions: [marker(1)] },
  ])
  const states = (rs: { plan?: string; ref?: string; state?: string }[]) => Object.fromEntries(rs.flatMap((r) => ((r.plan ?? r.ref) ? [[r.plan ?? r.ref, r.state]] : [])))
  expect(states(await store.list())).toEqual(states(listRuns({ generatedAt: NOW, gh: 'ok', repos: [both] }, NOW)))

  // The same Board again writes nothing, and a run that is listed no more stays saved.
  const before = writes
  expect(await board(repo([hosted(1, { beta: 90, alpha: 50 })], [engineer(1, 'task-quick', 70)]))).toEqual(runs)
  expect(writes).toBe(before)
  expect(await board(repo([]))).toEqual(runs)
  // The same names in another repo are other runs.
  const other = (await board(repo([hosted(2, { alpha: 5 })], [], '/repos/two')))!
  expect(other.map((r) => [r.ref, r.sessions])).toEqual([['alpha', [marker(2)]]])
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

  test('a session that has a run joins the next plan too', async () => {
    const [one, two] = [await start(1), await start(2)]
    await board(repo([hosted(1, { alpha: 10 }), hosted(2, { beta: 10 })]))
    const runs = await board(repo([hosted(1, { alpha: 10, beta: 20 }), hosted(2, { beta: 10 })]))
    expect(runs!.map((r) => [r.id, r.ref, r.sessions])).toEqual([[one, 'alpha', [marker(1)]], [two, 'beta', [marker(2), marker(1)]]])
  })

  test('two new sessions on one new plan make one run', async () => {
    const one = await start(1)
    const two = await start(2)
    expect(await board(repo([hosted(1, { alpha: 40 }), hosted(2, { alpha: 20 })]))).toEqual([{ id: two, kind: 'work', startedAt: 2, ref: 'alpha', sessions: [marker(2), marker(1)], was: [one] }])
  })
})

test('changes that come while a Board is made', async () => {
  const id = await start(1, 'talk')
  // Both Boards were read before the Resume and the Start, and are saved after them. Each finds that `beta` has no run.
  const old = [repo([hosted(1, { alpha: 10, beta: 20 })]), repo([hosted(1, { alpha: 10, beta: 20 })])]
  const syncs = [board(old[0]!)]
  keeper.resumed(marker(1), marker(2))
  const next = start(30, 'next')
  syncs.push(board(old[1]!))
  await Promise.all(syncs)
  expect(old[1]!.saved!.map((r) => [r.id, r.ref, r.sessions])).toEqual([[id, 'alpha', [marker(2)]], [expect.any(String), 'beta', [marker(2)]], [await next, undefined, [marker(30)]]])

  // The store fails at a Resume: the run gets its new session as soon as the store works again.
  broken = true
  keeper.resumed(marker(2), marker(4))
  expect(await start(5, 'not saved')).toBeUndefined()
  const lost = repo([hosted(4, { alpha: 10, beta: 20 })])
  await expect(board(lost)).rejects.toThrow()
  expect(lost).not.toHaveProperty('saved')
  broken = false
  expect((await board(repo([hosted(4, { alpha: 10, beta: 20 })])))!.map((r) => r.sessions)).toEqual([[marker(4)], [marker(4)], [marker(30)]])
})

test('two servers on one config folder save each run once', async () => {
  const other = await open()
  const seen = () => repo([hosted(1, { alpha: 10 }), hosted(2)], [engineer(1, 'task-quick', 70)])
  // The first start, when each of them has everything to save.
  await Promise.all([board(seen()), board(seen(), other.keeper)])
  const refs = async () => (await store.list()).map((r) => [r.ref, r.sessions]).sort()
  const once = [[undefined, [marker(2)]], ['alpha', [marker(1)]], ['task-quick', [marker(1)]]].sort()
  expect(await refs()).toEqual(once)
  // And later, with new work.
  const more = () => repo([hosted(1, { alpha: 10 }), hosted(2, { beta: 80 })], [engineer(1, 'task-quick', 70), engineer(2, 'task-next', 90)])
  const runs = await Promise.all([board(more()), board(more(), other.keeper)])
  expect(runs[0]).toEqual(runs[1])
  expect(runs[0]!.map((r) => r.ref).sort()).toEqual(['alpha', 'beta', 'task-next', 'task-quick'])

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
    ;({ store, keeper } = await open())
    expect(await names(...own)).toEqual(after)
    expect(await keeper.rename('nobody', 'x')).toBe(false)

    // A run that Start didn't make keeps its name from today's rules.
    say(4, 'Not taken')
    expect((await names(...own, hosted(4, { alpha: 5 }))).at(-1)).not.toEqual(['Not taken', 'claude'])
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
  const own = (r: BoardRepo) => r.saved!.map(({ id, name, startedAt, sessions, ref }) => ({ id, name, startedAt, sessions, ref }))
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

    // Its own session goes on with the name, and another one named it before the end: nothing new.
    const later = engineer(1, TASK, NOW + 10)
    r = at([one, hosted(2, { [TASK]: NOW - 5 }, { state: 'ended' })], [old, later], [merged(7, 60)], [TASK])
    await board(r, keeper, NOW + 20)
    expect(own(r)).toEqual([first])
    // Its session starts another task: that is a run of its own.
    const next = { ...engineer(1, 'task-next', NOW + 15) }
    r = at([one], [old, next], [merged(7, 60)], ['task-next'])
    await board(r, keeper, NOW + 20)
    expect(own(r).map((x) => [x.ref, x.sessions])).toEqual([[TASK, [marker(1)]], ['task-next', [marker(1)]]])

    // A new session does. While Auto-continue can't be turned off, the new run would get it: so not yet.
    const second = await keeper.started({ marker: marker(3), repoPath: REPO, skill: 'plan', text: 'second', startedAt: NOW + 30 })
    const again = () => at([one, hosted(3, {}, { turn: { state: 'working', at: NOW + 40 } })], [old, later, engineer(3, TASK, NOW + 40)], [merged(7, 60)], [TASK])
    stuck = true
    r = again()
    await board(r, keeper, NOW + 50)
    expect(own(r).find((x) => x.ref === TASK)).toEqual(first)
    stuck = false
    r = again()
    const { archive } = await keeper.sync([r], NOW + 50)
    expect(offs).toEqual([`${REPO} ${TASK}`])
    expect(archive).toEqual([{ id: first.id, repo: REPO, name: 'first', about: 'Task', endedAt: NOW, by: 'finish', pr: { number: 7 }, isNew: true }])
    const two = own(r).find((x) => x.ref === TASK)!
    expect(two).toEqual({ id: second, name: 'second', startedAt: NOW + 30, sessions: [marker(3)], ref: TASK })
    // The new run has nothing of the old one, and doesn't finish on its PR.
    expect([r.agents.map((a) => a.startedAt), r.prs]).toEqual([[NOW + 40], []])
    expect(r.saved!.find((x) => x.id === second)).not.toHaveProperty('finishedAt')

    // The same for one that the user archived by hand.
    expect(await keeper.archive(r, second!, 'user', NOW + 60)).toBe('archived')
    expect(await keeper.archive(r, second!, 'finish', NOW + 99)).toBe('repeat')
    r = again()
    await board(r, keeper, NOW + 70)
    expect(own(r).map((x) => x.ref)).toEqual(['task-next'])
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

  test('one that came back is not folded into the run that its session went on with', async () => {
    await board(repo([]))
    const id = await start(1, 'talk')
    let r = repo([hosted(1)])
    await board(r)
    await keeper.archive(r, id!, 'user', NOW)
    r = repo([hosted(1, { alpha: NOW + 5 })])
    await board(r)
    expect(own(r).map((x) => [x.ref, x.sessions])).toEqual([['alpha', [marker(1)]]])
    expect(await keeper.restore(id!, [])).toBe('nothing to restore')
    expect(await keeper.restore(id!, [{ marker: marker(1), state: 'live' }])).toBe('restored')
    for (let i = 0; i < 2; i++) await board((r = repo([hosted(1, { alpha: NOW + 5 })])))
    expect(own(r).map((x) => [x.name, x.sessions])).toEqual([['talk', [marker(1)]], [undefined, [marker(1)]]])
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

  describe('the work moves to another branch', () => {
    const C = 'task-c'
    const on = (branch: string, number: number, over: Partial<PrStatus> = {}): PrStatus => ({ number, state: 'open', checks: 'pass', checkedAt: NOW, branch, openedAt: 15, ...over })
    const done: HostedSession['turn'] = { state: 'ended', why: 'done', at: 25 }
    const one = (over: Partial<HostedSession> = {}) => hosted(1, {}, { ...typed(5), turn: done, ...over })
    const moved = [agent('build', 1, 10, { branch: A }), review('review', 1, 20, B)]
    const rows = (r: BoardRepo) => listRuns({ generatedAt: NOW, gh: 'ok', repos: [r] }, NOW).filter((x) => x.id !== undefined)
    /** Each saved run: its `ref`, and its branches with the one of now last. */
    const runs = (r: BoardRepo) => r.saved!.map((x) => [x.ref, x.branches ?? []])
    const offered = (r: BoardRepo) => waitingPrs(r, NOW).map((x) => [x.run, x.number])

    test('one run and one row, from the new branch to the Archive', async () => {
      const id = await start(1, 'the clock')
      await board(at([one()], [moved[0]!], { branches: [A] }))
      let r = at([one()], moved, { prs: [on(B, 7)], branches: [A, B] })
      await board(r)
      expect(r.saved).toEqual([{ id, kind: 'work', name: 'the clock', nameFrom: 'text', startedAt: 1, ref: A, branches: [B], sessions: [marker(1)] }])
      expect([r.refs, r.heads, ids(r, A), joinedRun(r, r.hosted![0]!, NOW)]).toEqual([[A], [B], ['build', 'review'], A])
      const [row, ...others] = rows(r)
      expect([row, others]).toEqual([expect.objectContaining({ id, plan: A, name: 'the clock', state: 'needs-you' }), []])
      expect(offered(r)).toEqual([[A, 7]])
      expect(runCards(r, row!, NOW).slots.find((s) => s.key === 'merge')!.cards[0]).toMatchObject({ state: 'you', detail: 'PR #7 is ready' })
      expect(nextStepItems(row!, r, NOW)!.card).toMatchObject({ title: 'Merge PR #7', action: { kind: 'merge' } })
      // Another run's agent holds the PR on the branch where the work is now, and not by the old branch.
      const busy = (branch: string) => agent('theirs', 2, NOW - 100, { branch, ended: false })
      const two = await start(2)
      for (const [branch, prs] of [[B, []], [A, [[A, 7]]]] as const) {
        r = at([one(), hosted(2, {}, { ...typed(5), turn: { state: 'working', at: NOW - 50 } })], [...moved, busy(branch)], { prs: [on(B, 7)], branches: [A, B] })
        await board(r)
        expect([offered(r), rows(r).map((x) => x.plan)], branch).toEqual([prs, expect.arrayContaining([A, undefined])])
      }
      await keeper.archive(r, two!, 'user', NOW)

      // The transcript is gone, the server starts again, and the session goes on after a Resume: still one run, and its PR.
      await keeper.close()
      ;({ store, keeper } = await open())
      keeper.resumed(marker(1), marker(3))
      const later = { ...one(), marker: marker(3) }
      r = at([later], [], { prs: [on(B, 7)], branches: [A, B] })
      expect((await keeper.before([], NOW)).headsOf(r)).toEqual([B])
      await board(r)
      expect([runs(r), rows(r).map((x) => [x.id, x.where])]).toEqual([[[A, [B]]], [[id, 'PR']]])
      // Merged, and the new branch is cleaned up. The old one that is left holds nothing.
      r = at([later], moved, { prs: [on(B, 7, { state: 'merged', mergedAt: 30 })], branches: [A, B] })
      await board(r)
      expect(r.saved![0]).not.toHaveProperty('finishedAt')
      r = at([later], moved, { prs: [on(B, 7, { state: 'merged', mergedAt: 30 })], branches: [A] })
      await board(r)
      expect(r.saved).toEqual([expect.objectContaining({ id, finishedAt: NOW, pr: { number: 7 }, left: [`the local branch ${A}`] })])
      expect(await keeper.archive(r, id!, 'finish', NOW)).toBe('archived')
      // Its old agents make no run of either name, and another session that takes the new branch's name begins a new one.
      r = at([later], moved, { branches: [A, B] })
      await board(r, keeper, NOW + 5)
      expect(r.saved).toBeUndefined()
      r = at([later, hosted(4)], [...moved, agent('again', 4, NOW + 10, { branch: B })], { prs: [on(B, 7, { state: 'merged', mergedAt: 30 })], branches: [A, B] })
      await board(r, keeper, NOW + 20)
      expect([runs(r), r.prs, ids(r, B)]).toEqual([[[B, []]], [], ['again']])
    })

    test('twice, and back to the first name', async () => {
      await start(1)
      const steps = [...moved, agent('third', 1, 30, { branch: C }), agent('back', 1, 40, { branch: A })]
      const seen: unknown[] = []
      for (const n of [1, 2, 3, 4, 4]) {
        const r = at([one()], steps.slice(0, n), { prs: [on(A, 8), on(B, 7), on(C, 9)].filter((_, i) => n === 4 && i === 0) })
        await board(r)
        seen.push([runs(r), offered(r)])
      }
      expect(seen.map((x) => (x as unknown[])[0])).toEqual([[[A, []]], [[A, [B]]], [[A, [B, C]]], [[A, [B, C, A]]], [[A, [B, C, A]]]])
      // All of it at once gives the same, also for two servers.
      const other = await open()
      const r = [at([hosted(2, {}, typed(5))], []), at([hosted(2, {}, typed(5))], [])]
      const names = ['task-k', 'task-l', 'task-m']
      for (const x of r) x.prs = [on('task-k', 3, { state: 'merged', openedAt: 1, mergedAt: 2 })] // Of an older run with the name.
      for (const x of r) x.agents = names.map((branch, i) => agent(branch, 2, 10 + 10 * i, { branch }))
      await Promise.all([board(r[0]!), board(r[1]!, other.keeper)])
      for (const x of r) expect(runs(x)).toContainEqual(['task-k', ['task-l', 'task-m']])
      expect((await store.list()).map((x) => x.ref).sort()).toEqual([A, 'task-k'])
      await other.keeper.close()
    })

    const older = on(C, 9, { openedAt: 2 })
    test.each<[string, AgentRun[], Partial<BoardRepo>, Partial<HostedSession>?, Partial<HostedSession>?]>([
      ['the first branch has an open PR', moved, { prs: [on(A, 6)] }],
      ['the PR of the first branch was closed', moved, { prs: [on(A, 6, { state: 'closed' })] }],
      ['the first branch has an open PR from before the run', moved, { prs: [on(A, 6, { openedAt: 0 })] }],
      ['a PR from before the run was closed on the first branch', moved, { prs: [on(A, 6, { state: 'closed', openedAt: 0 })] }],
      ['nobody knows when the PR of the other branch opened', moved, { prs: [on(B, 7, { openedAt: undefined })] }],
      ['you typed a second command', moved, {}, { jobs: [{ at: 5 }, { at: 18 }] }],
      ['both are built at once', [agent('build', 1, 10, { branch: A, lastAt: 60 }), moved[1]!], {}],
      ['both builds began at once', [agent('build', 1, 20, { branch: A, lastAt: 60 }), agent('beside', 1, 20, { branch: B, lastAt: 60 })], {}],
      ['the first branch is built again while the other one is', [moved[0]!, agent('beside', 1, 20, { branch: B, lastAt: 60 }), agent('again', 1, 30, { branch: A })], {}],
      ['the first engineer goes on while the other one builds', [agent('build', 1, 10, { branch: A, lastAt: 40, turns: [{ startedAt: 10, endedAt: 15, lastAt: 15, tokens: 1 }, { startedAt: 30, endedAt: 40, lastAt: 40, tokens: 1 }] }), agent('beside', 1, 20, { branch: B, lastAt: 60 })], {}],
      ['another session builds the first branch meanwhile', [moved[0]!, agent('far', 2, 12, { branch: A, lastAt: 60 }), moved[1]!], {}],
      ['the PR of the other branch is from before the job', moved, { prs: [on(B, 7, { openedAt: 2 })] }],
      ['another session worked on it before', [agent('theirs', 2, 12, { branch: B }), ...moved], {}],
      ['another session named it before', moved, {}, {}, { plans: [{ slug: B, at: 12 }] }],
      ['another session named it, and nobody knows since when', moved, {}, {}, { plans: [{ slug: B, at: 50 }] }],
      ['the job had a second task by then', [agent('build', 1, 10, { branch: A, lastAt: 18 }), agent('beside', 1, 11, { branch: C }), moved[1]!], {}],
      ['the job had a second task by then, which is new as well', [moved[0]!, agent('beside', 1, 16, { branch: C }), moved[1]!], { prs: [older] }],
    ])('two runs when %s', async (_why, agents, over, first, second) => {
      await start(1)
      await start(2)
      const r = at([one(first), hosted(2, {}, { ...typed(5), ...second })], agents, over)
      await board(r)
      const named = r.saved!.filter((x) => x.ref !== undefined)
      expect(named.map((x) => x.ref).sort()).toEqual([...new Set(agents.map((a) => a.branch))].sort())
      expect(named.filter((x) => x.branches)).toEqual([])
      expect(offered(r).filter(([run]) => run === A)).toEqual([])
    })

    test('a branch waits until gh and an engineer at work say whose it is', async () => {
      await start(1)
      const r = () => at([one({ turn: { state: 'working', at: NOW } })], [...moved])
      const read = async (x: BoardRepo, now = NOW) => {
        await board(x, keeper, now)
        return runs(x)
      }
      // gh answered before the work went to the branch: a PR of the first one could be newer. gh is asked about it meanwhile.
      answeredAt = 15
      const first = r()
      // The engineer of the new branch is still in its turn. Each agent on that branch shows in the first run meanwhile.
      first.agents.push(agent('next', 1, 16, { branch: B, lastAt: 90, ended: false }), agent('second', 1, 30, { branch: B }))
      expect([await read(first), first.refs, first.heads, ids(first, A)]).toEqual([[[A, []]], [A], [B], ['build', 'next', 'review', 'second']])
      // A server that only reads shows no row for it either.
      const reader = await open(false)
      const shown = r()
      await board(shown, reader.keeper)
      expect([shown.refs, shown.heads]).toEqual([[A], [B]])
      await reader.keeper.close()
      // The engineer of the first branch wrote nothing since, and no end either: it can still be at work, however long ago
      // that is. That it runs no more says nothing of then, unless it was so before the other branch began.
      answeredAt = NOW
      const quiet = r()
      const after = (over: Partial<AgentRun>) => {
        const x = r()
        x.agents[0] = { ...x.agents[0]!, ended: false, ...over }
        return x
      }
      for (const over of [{}, { work: 'on' }, { work: 'over' }, { work: 'over', overAt: 21 }] as const) expect(await read(after(over)), JSON.stringify(over)).toEqual([[A, []]])
      quiet.agents[0] = { ...quiet.agents[0]!, ended: false }
      // Nor when it started in the same moment.
      quiet.agents[0] = { ...quiet.agents[0]!, startedAt: 20, lastAt: 20 }
      expect(await read(quiet)).toEqual([[A, []]])
      // Or the one of the new branch may have been, when the first branch was built again.
      const again = r()
      again.agents.push(agent('next', 1, 16, { branch: B, ended: false }), agent('again', 1, 30, { branch: A }))
      expect(await read(again)).toEqual([[A, []]])
      // It was stopped before, as a list of the session or a Resume says.
      expect(await read(after({ work: 'over', overAt: 19 }))).toEqual([[A, [B]]])

      // The computer slept in the wait: gh wasn't asked meanwhile, so the wait begins anew, and its late answer still counts.
      answeredAt = undefined
      const silent = (n: number, from: string, to: string) => at([one(), hosted(n, {}, typed(5))], [...moved, agent('from', n, 10, { branch: from }), agent('to', n, 20, { branch: to })])
      const asleep = () => silent(3, 'task-k', 'task-l')
      expect(await read(asleep())).not.toContainEqual(['task-l', []])
      for (const later of [MOVE_WAIT_MS, MOVE_WAIT_MS + 1_000]) expect(await read(asleep(), NOW + later)).not.toContainEqual(['task-l', []])
      answeredAt = NOW + MOVE_WAIT_MS + 2_000
      expect(await read(asleep(), answeredAt)).toContainEqual(['task-k', ['task-l']])

      // With the app at work and no answer for too long, it is a run of its own. So is one in a repo that gh can't read.
      answeredAt = undefined
      const noGh = () => silent(4, 'task-p', 'task-q')
      const began = NOW + 2 * MOVE_WAIT_MS
      for (let t = 0; t < MOVE_WAIT_MS; t += 30_000) expect(await read(noGh(), began + t)).not.toContainEqual(['task-q', []])
      expect(await read(noGh(), began + MOVE_WAIT_MS)).toEqual(expect.arrayContaining([['task-p', []], ['task-q', []]]))

      // The same for an engineer with no end, also after a sleep, whether gh answers before the first Board or after it.
      const long = () => {
        const x = silent(5, 'task-s', 'task-t')
        for (const a of x.agents.slice(-2)) Object.assign(a, { ended: false })
        return x
      }
      const slept = NOW + 10 * MOVE_WAIT_MS
      answeredAt = slept
      for (let t = 0; t < MOVE_WAIT_MS; t += 30_000) expect(await read(long(), slept + t)).toContainEqual(['task-s', []])
      expect(await read(long(), slept + MOVE_WAIT_MS)).toEqual(expect.arrayContaining([['task-s', []], ['task-t', []]]))
    })

    test("a name that isn't pod's counts only when a review of the task links the PR on it", async () => {
      await start(1)
      const other = 'feature/clock'
      const builds = [agent('build', 1, 10, { branch: A }), agent('fix', 1, 16, { branch: other })]
      const reviewed = (pr?: number) => [...builds, { ...review('review', 1, 20, other), ...(pr === undefined ? {} : { pr }) }]
      for (const agents of [builds, reviewed(), reviewed(8)]) {
        const r = at([one()], agents, { prs: [on(other, 7)] })
        await board(r)
        expect([runs(r), offered(r)]).toEqual([[[A, []]], []])
      }
      const r = at([one()], reviewed(7), { prs: [on(other, 7)], branches: [A, other] })
      await board(r)
      expect([runs(r), offered(r), ids(r, A)]).toEqual([[[A, [other]]], [[A, 7]], ['build', 'fix', 'review']])
    })

    test('a name that another run has, or had, is never taken', async () => {
      const [, two] = [await start(1), await start(2)]
      const theirs = agent('theirs', 2, 8, { branch: B })
      let r = at([one(), hosted(2, {}, typed(5))], [theirs, ...moved])
      await board(r)
      expect(runs(r)).toEqual([[A, []], [B, []]])
      expect(await keeper.archive(r, two!, 'user', 15)).toBe('archived')
      // That one ended, and its transcript is gone: a name that is used again is a new run.
      r = at([one(), hosted(2, {}, typed(5))], moved)
      await board(r)
      expect(r.saved!.map((x) => [x.ref, x.branches, x.id === two])).toEqual([[A, undefined, false], [B, undefined, false]])
      // The session also has a run with no name: that one takes the branch, as any other first name.
      await board(at([hosted(6, {}, typed(5))], [agent('m', 6, 10, { branch: 'task-m' })]))
      const talk = await start(6, 'a talk', 'plain')
      await board((r = at([hosted(6, {}, typed(5))], [agent('m', 6, 10, { branch: 'task-m' }), agent('n', 6, 20, { branch: 'task-n' })])))
      expect(r.saved!.find((x) => x.id === talk)).toMatchObject({ ref: 'task-n' })
      // A run that came back keeps its branches, and doesn't come back while another one has a name of it.
      const id = await start(3)
      const agents = [agent('k', 3, 10, { branch: 'task-k' }), agent('l', 3, 20, { branch: 'task-l' })]
      const three = hosted(3, {}, typed(5))
      await board((r = at([three], agents)))
      await keeper.archive(r, id!, 'user', NOW)
      expect(await keeper.restore(id!, [])).toBe('restored')
      await board((r = at([three], [])))
      expect(runs(r)).toContainEqual(['task-k', ['task-l']])
      await keeper.archive(r, id!, 'user', NOW)
      await board(at([three, hosted(4)], [...agents, agent('new', 4, NOW + 5, { branch: 'task-l' })]), keeper, NOW + 9)
      expect(await keeper.restore(id!, [])).toBe('newer run')
      // The task ended while its second branch waited, and another task of its session goes on: the branch is a run of its own.
      answeredAt = undefined
      const seven = hosted(7, {}, typed(5, 100))
      const ended = await start(7)
      const waiting = [agent('p', 7, 10, { branch: 'task-p' }), agent('q', 7, 20, { branch: 'task-q' }), agent('s', 7, 110, { branch: 'task-s' })]
      await board((r = at([seven], waiting)))
      expect(r.saved!.map((x) => x.ref)).toEqual(expect.arrayContaining(['task-p', 'task-s']))
      expect(r.saved!.map((x) => x.ref)).not.toContain('task-q')
      expect(await keeper.archive(r, ended!, 'user', NOW)).toBe('archived')
      answeredAt = NOW
      await board((r = at([seven], waiting)))
      expect(runs(r)).toEqual(expect.arrayContaining([['task-q', []], ['task-s', []]]))
      expect((await store.list()).find((x) => x.id === ended)).not.toHaveProperty('branches')
    })

    test('a run that the version before made of an attached branch has it alone', async () => {
      await start(1)
      await board(at([one()], moved))
      await store.apply([{ do: 'add', run: { id: 'old', repoPath: REPO, kind: 'work', startedAt: 20, ref: B, sessions: [marker(1)] } }])
      const r = at([one()], moved, { prs: [on(B, 7)] })
      await board(r)
      expect([runs(r), offered(r)]).toEqual([[[A, []], [B, []]], [[B, 7]]])
    })
  })

  test('two jobs in one session', async () => {
    await start(1)
    const first = [agent('a1', 1, 10), review('a2', 1, 20, A), agent('a3', 1, 30)]
    const second = [agent('b1', 1, 110), review('b2', 1, 120, B), agent('b3', 1, 130)]
    // The second job has no name yet: its engineer is no work of the first.
    let r = at([hosted(1, {}, typed(5, 100))], [...first, second[0]!])
    await board(r)
    expect(ids(r, A)).toEqual(['a1', 'a2', 'a3'])
    r = at([hosted(1, {}, typed(5, 100))], [...first, ...second])
    await board(r)
    expect([ids(r, A), ids(r, B)]).toEqual([['a1', 'a2', 'a3'], ['b1', 'b2', 'b3']])
    // Claude itself loaded the skill again: that can be for one more change to the first job, until the work has a name.
    const again = { jobs: [{ at: 5 }, { at: 100, maybe: true as const }] }
    r = at([hosted(1, {}, again)], [...first, second[0]!])
    await board(r)
    expect(ids(r, A)).toEqual(['a1', 'a2', 'a3', 'b1'])
    r = at([hosted(1, {}, again)], [...first, ...second])
    await board(r)
    expect([ids(r, A), ids(r, B)]).toEqual([['a1', 'a2', 'a3'], ['b1', 'b2', 'b3']])
    // Plain words began the second job, so nothing says when. The first has its own PR, and the second's review had a builder.
    const pr: PrStatus = { number: 7, state: 'open', checks: 'pass', checkedAt: NOW, branch: A }
    r = at([hosted(1, {}, typed(5))], [...first, ...second], { prs: [pr] })
    await board(r)
    expect([ids(r, A), ids(r, B)]).toEqual([['a1', 'a2', 'a3'], ['b1', 'b2', 'b3']])
  })

  test('two tasks side by side in one session', async () => {
    await start(1)
    const r = at([hosted(1, {}, typed(5))], [agent('a1', 1, 10, { branch: A, lastAt: 60 }), agent('b1', 1, 11, { branch: B, lastAt: 40 }), review('b2', 1, 70, B)])
    await board(r)
    expect([ids(r, A), ids(r, B)]).toEqual([['a1'], ['b1', 'b2']])
  })

  test('a merged or an ended run takes no more', async () => {
    const id = await start(1)
    const merged: PrStatus = { number: 7, state: 'merged', checks: 'pass', checkedAt: NOW, branch: A, mergedAt: 50 }
    const own = [agent('a1', 1, 10), review('a2', 1, 20, A)]
    let r = at([hosted(1, {}, typed(5))], [...own, agent('next', 1, 60)], { prs: [merged], branches: [A] })
    await board(r)
    expect([ids(r, A), r.prs.map((p) => p.number)]).toEqual([['a1', 'a2'], [7]])
    // Nor does one in the Archive, and its agents are no work of the next one.
    expect(await keeper.archive(r, id!, 'user', 100)).toBe('archived')
    r = at([hosted(1, {}, typed(5))], [...own, agent('next', 1, 160)])
    await board(r)
    expect(otherActivity(r, 200).map((a) => a.id)).toEqual(['next'])
    r = at([hosted(1, {}, typed(5))], [...own, agent('next', 1, 160), review('b2', 1, 170, B)])
    await board(r)
    expect([ids(r, A), ids(r, B)]).toEqual([[], ['b2', 'next']])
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
    isFinished: (r, ref) => r.prs.some((p) => p.branch === ref && p.state === 'merged'),
    record: (_r, run) => ({ name: `job ${run.plan}`, about: 'Job', flow: { slots: [], links: [] } as never, pr: { number: 3 }, left: [] }),
    without: (r, ended) => ({ ...r, agents: r.agents.filter((a) => !ended.some((e) => e.ref === a.branch)) }),
    withoutOldPrs: (r) => r,
    own: (r) => r,
    moved: () => [],
  }
  await keeper.close()
  ;({ store, keeper } = await open(true, tiny))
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
