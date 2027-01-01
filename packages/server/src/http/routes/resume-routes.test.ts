import { realpathSync, rmSync } from 'node:fs'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { buildRepoModel, type AgentRun, type Board, type BoardRepo, type PrStatus } from '@openaflow/model'
import { Hono } from 'hono'
import { afterEach, beforeEach, describe, expect, test } from 'vitest'
import { withAppRuns } from '@openaflow/model/testing'
import { createApp } from '../app.ts'
import { createAutoContinueStore, type AutoContinueStore } from '../../auto-continue/auto-continue-store.ts'
import { createResumeRoutes } from './resume-routes.ts'
import { createSessionToken } from '../session-token.ts'

const API = 3060
const WEB = 3061
const TOKEN = createSessionToken()
const HEADERS = { host: `127.0.0.1:${API}`, origin: `http://127.0.0.1:${WEB}`, 'content-type': 'application/json', 'x-openaflow-token': TOKEN }

let root: string
let file: string

beforeEach(async () => {
  root = realpathSync(await mkdtemp(join(tmpdir(), 'openaflow-s1-routes-')))
  file = join(root, 'cfg', 'auto-continue.json')
})

afterEach(() => {
  rmSync(root, { recursive: true, force: true })
})

/** The auto-continue route behind the real app and guard, with a fake clock. */
function setup(o: { board: Board; store?: AutoContinueStore; token?: boolean }) {
  let board = o.board
  let rebuilds = 0
  const store = o.store ?? createAutoContinueStore({ file })
  // The rebuild fills autoContinue from the store, as the board service does.
  const rebuild = async () => {
    rebuilds++
    board = { ...board, autoContinue: store.list().flatMap(({ path, run }) => board.repos.filter((r) => r.path === path).map((r) => ({ repoId: r.id, run }))) }
  }
  const routes = createResumeRoutes({ board: () => board, rebuild, store, now: () => NOW })
  const source = { board: () => board, subscribe: () => () => {}, rebuild }
  const app = createApp({ ports: [API, WEB], token: TOKEN, source, addRepo: async () => ({ error: 'not a directory' }), timeline: async () => undefined, actions: new Hono().route('/', routes) })
  const headers = o.token === false ? { ...HEADERS, 'x-openaflow-token': '' } : HEADERS
  const post = (path: string, body: unknown) => app.request(`/api/actions/${path}`, { method: 'POST', headers, body: JSON.stringify(body) })
  return { post, toggle: (body: unknown) => post('auto-continue', body), rebuilds: () => rebuilds, store, board: () => board }
}

const expectRes = async (res: Response, status: number, body: unknown, label = '') => {
  expect(res.status, label).toBe(status)
  expect(await res.json(), label).toEqual(body)
}

describe('auto-continue route', () => {
  test('toggles auto-continue', async () => {
    const s = setup({ board: boardOf(planRepo(), fixRepo('merged')) })
    expect(s.board().autoContinue).toBeUndefined()

    await expectRes(await s.toggle({ repoId: 'id-r', run: 'alpha', on: true }), 200, { on: true })
    expect(s.store.list()).toEqual([{ path: '/r', run: 'alpha' }])
    expect(createAutoContinueStore({ file }).list()).toEqual([{ path: '/r', run: 'alpha' }])
    expect(s.board().autoContinue).toEqual([{ repoId: 'id-r', run: 'alpha' }])

    // A fix run is a run too.
    await expectRes(await s.toggle({ repoId: 'id-x', run: FIX, on: true }), 200, { on: true })
    expect(s.board().autoContinue).toEqual([
      { repoId: 'id-r', run: 'alpha' },
      { repoId: 'id-x', run: FIX },
    ])

    await expectRes(await s.toggle({ repoId: 'id-r', run: 'alpha', on: false }), 200, { on: false })
    expect(s.board().autoContinue).toEqual([{ repoId: 'id-x', run: FIX }])
    expect(s.rebuilds()).toBe(3)

    // Not a listed run of that repo → 404.
    await expectRes(await s.toggle({ repoId: 'id-r', run: 'beta', on: true }), 404, { error: 'not a run' })
    await expectRes(await s.toggle({ repoId: 'id-gone', run: 'alpha', on: true }), 404, { error: 'not a run' })
    await expectRes(await s.toggle({ repoId: 'id-r', run: FIX, on: true }), 404, { error: 'not a run' })

    // Shape wrong → 400.
    for (const body of [{}, { repoId: 'id-r', run: 'alpha' }, { repoId: 'id-r', run: 'alpha', on: 'true' }, { repoId: 1, run: 'alpha', on: true }, { repoId: 'id-r', on: true }]) {
      await expectRes(await s.toggle(body), 400, { error: 'bad request' }, JSON.stringify(body))
    }
    // No token: the guard refuses it. The old `claude -p` route is gone.
    await expectRes(await setup({ board: s.board(), store: s.store, token: false }).toggle({ repoId: 'id-r', run: 'alpha', on: true }), 403, { error: 'bad token' })
    expect((await s.post('resume', { repoId: 'id-r', run: 'alpha', reply: 'continue' })).status).toBe(404)
    expect(s.store.list()).toEqual([{ path: '/x', run: FIX }])
  })

  test('an off press that still names the run as it was turns it off', async () => {
    const s = setup({ board: boardOf(planRepo(), fixRepo('merged')) })
    const off = { repoId: 'id-r', run: 'alpha', on: false }
    await s.toggle({ ...off, on: true })
    // The name changed, and the Board has the old one yet.
    await s.store.move('/r', 'alpha', 'beta')
    await expectRes(await s.toggle(off), 200, { on: false })
    expect(s.store.list()).toEqual([])

    // A switch that another run turned on under that name since then is the one that the press means.
    await s.toggle({ ...off, on: true })
    await s.store.move('/r', 'alpha', 'beta')
    // The Board has the move by now, so its run of that name is another one, which is off.
    for (const on of [true, false]) await s.toggle({ repoId: 'id-x', run: FIX, on })
    await s.toggle(off)
    expect(s.store.list().map((t) => t.run)).toEqual(['beta'])
    await s.toggle({ ...off, on: true })
    await expectRes(await s.toggle(off), 200, { on: false })
    await expectRes(await s.toggle(off), 200, { on: false })
    expect(s.store.list()).toEqual([{ path: '/r', run: 'beta' }])

    // The Board has the new name, and the page that you pressed on was a moment older.
    const repo = planRepo()
    const renamed = setup({ board: boardOf({ ...repo, saved: [{ ...repo.saved?.[0], id: 'x', kind: 'work', startedAt: 1, sessions: [], ref: 'alpha', others: ['task-old'] }], refs: ['alpha'] }), store: s.store })
    await s.store.set('/r', 'alpha', true)
    await expectRes(await renamed.toggle({ ...off, run: 'task-old' }), 200, { on: false })
    expect(s.store.list().map((t) => t.run)).toEqual(['beta'])
  })

  test('keeps the toggle when saving fails', async () => {
    const real = createAutoContinueStore({ file })
    await real.set('/r', 'alpha', true)
    const failing = createAutoContinueStore({
      file,
      write: async () => {
        throw new Error('disk full')
      },
    })
    const s = setup({ board: boardOf(planRepo()), store: failing })
    await expectRes(await s.toggle({ repoId: 'id-r', run: 'alpha', on: false }), 500, { error: "Couldn't save the toggle." })
    expect(failing.list()).toEqual([{ path: '/r', run: 'alpha' }])
    expect(createAutoContinueStore({ file }).list()).toEqual([{ path: '/r', run: 'alpha' }])
    await expectRes(await s.toggle({ repoId: 'id-r', run: 'alpha', on: true }), 500, { error: "Couldn't save the toggle." })
    expect(s.rebuilds()).toBe(0)
  })
})

// ---- Inline Boards: a plan run and a fix run, built with the model's own parser. ----

const FIX = 'fix-scroll'
/** A fix run whose reviewed PR is `state`, repo id `id-x`. */
function fixRepo(state: PrStatus['state']): BoardRepo {
  const eng = agent({ branch: FIX, startedAt: NOW - 90 * MIN, lastAt: NOW - 60 * MIN })
  const rev = agent({ type: 'pod:reviewer', kind: 'fix', branch: FIX, startedAt: NOW - 50 * MIN, lastAt: NOW - 5 * MIN })
  return withAppRuns({
    id: 'id-x',
    name: 'x',
    path: '/x',
    source: 'registered',
    model: buildRepoModel({ 'pod-docs/README.md': README }),
    agents: [eng, rev],
    prs: [gh(36, state, { branch: FIX })],
    claims: [{ portBase: 3100, repoPath: '/x', plan: FIX }],
  })
}



const NOW = Date.UTC(2026, 9, 22, 12)
const MIN = 60_000
const README = '# pod docs\n\npod docs: 2\n'

const gh = (number: number, state: PrStatus['state'], over: Partial<PrStatus> = {}): PrStatus => ({ number, state, checks: 'pass', checkedAt: NOW, ...over })

let seq = 0
function agent(over: Partial<AgentRun>): AgentRun {
  seq += 1
  return { id: `a${seq}`, session: 'sess-1', type: 'pod:engineer', tokens: 0, ended: true, startedAt: NOW - 60 * MIN, lastAt: NOW - 40 * MIN, ...over }
}

/** A repo with the plan `alpha`. */
function planRepo(): BoardRepo {
  const plan = ['# Plan: alpha', '', '_Generated: 2026-10-22 · Status: active_', '', '## Sprint sequence', '', '| Sprint | Goal | Status | Depends on |', '|---|---|---|---|', '| one | goal | planned | — |', ''].join('\n')
  return withAppRuns({ id: 'id-r', name: 'r', path: '/r', source: 'registered', model: buildRepoModel({ 'pod-docs/README.md': README, 'pod-docs/plans/alpha.md': plan }), agents: [], prs: [], claims: [] })
}

const boardOf = (...repos: BoardRepo[]): Board => ({ generatedAt: NOW, gh: 'ok', repos })
