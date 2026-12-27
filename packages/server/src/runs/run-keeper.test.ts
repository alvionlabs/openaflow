import { appendFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { buildRepoModel, listRuns, type AgentRun, type BoardRepo, type HostedSession } from '@openaflow/model'
import { afterEach, beforeEach, describe, expect, test } from 'vitest'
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

const marker = (n: number) => `${String(n).padStart(8, '0')}-1111-4111-8111-111111111111`
const session = (n: number) => `${String(n).padStart(8, '0')}-aaaa-4aaa-8aaa-aaaaaaaaaaaa`

const open = async (writable = true) => {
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
    apply: async (changes) => {
      await wait()
      if (broken) throw new Error('disk full')
      writes++
      await real.apply(changes)
    },
  }
  return { store: watched, keeper: createRunKeeper({ store: watched, writable, platform: process.platform, claudeDir: join(dir, 'claude'), titles: createTitleReader() }) }
}

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'openaflow-keeper-'))
  writes = 0
  broken = false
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

/** A repo with the plans `alpha` and `beta`, and a claim for each one-off run that an agent works on. */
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
const board = async (r: BoardRepo, k = keeper) => {
  await k.sync([r], NOW)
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

  // Its session's record is gone, so the list has no row for it: the last state stays.
  await board(repo(sessions(done).slice(1)))
  expect((await store.list()).find((r) => r.id === ids[0])?.state).toBe('needs-you')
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
