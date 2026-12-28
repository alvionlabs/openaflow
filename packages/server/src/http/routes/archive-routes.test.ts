import { existsSync, readFileSync } from 'node:fs'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { podWork, type Board } from '@openaflow/model'
import { Hono } from 'hono'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { createActionLog } from '../../board/action-log.ts'
import { createBoardService } from '../../board/board-service.ts'
import { createGhReader, type GhExec } from '../../github/gh.ts'
import { createRunArchive } from '../../runs/run-archive.ts'
import { createRunKeeper } from '../../runs/run-keeper.ts'
import { openRunStore, type RunStore } from '../../runs/run-store.ts'
import type { SessionAnswer } from '../../sessions/session-check.ts'
import { createHookReader, type StoredSession } from '../../sessions/session-store.ts'
import { createTitleReader } from '../../sessions/session-title.ts'
import { createApp } from '../app.ts'
import { createSessionToken } from '../session-token.ts'
import { createArchiveActions, createArchiveRead } from './archive-routes.ts'

// The routes behind the real app and guards, over a real board service, run keeper, and store, all in fresh temp folders.

const API = 3064
const WEB = 3065
const TOKEN = createSessionToken()
const HEADERS = { host: `127.0.0.1:${API}`, origin: `http://127.0.0.1:${WEB}`, 'content-type': 'application/json', 'x-openaflow-token': TOKEN }
const M = '11111111-1111-4111-8111-111111111111'
const UNKNOWN = '22222222-2222-4222-8222-222222222222'

let root: string
let records: StoredSession[]
let answer: SessionAnswer
let ends: string[]
const closers: (() => Promise<void>)[] = []
const cfg = () => join(root, 'cfg')

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'openaflow-archive-'))
  for (const d of ['repo', 'cfg', 'cfg/hooks', 'cfg/screens']) await mkdir(join(root, d))
  await writeFile(join(cfg(), 'config.json'), JSON.stringify({ version: 1, repos: [{ path: join(root, 'repo') }] }))
  await writeFile(join(cfg(), 'hooks', `${M}.jsonl`), JSON.stringify({ v: 1, at: 5, payload: { hook_event_name: 'SessionStart', session_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', source: 'startup' } }) + '\n')
  await writeFile(join(cfg(), 'screens', `${M}.txt`), 'the last screen')
  records = [{ marker: M, repoPath: join(root, 'repo'), sessionId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', skill: 'plain', startedAt: 5, state: 'live' }]
  answer = { state: 'free', seq: 0 }
  ends = []
})

afterEach(async () => {
  for (const close of closers.splice(0)) await close()
  await rm(root, { recursive: true, force: true })
})

/** One server start. `writable`: it has a terminal host, so it saves runs. */
async function serve(writable: boolean) {
  const platform = process.platform
  const claudeDir = join(root, 'claude')
  const real = await openRunStore({ configDir: cfg(), writable, log: () => {} })
  let full = false
  const store: RunStore = { ...real, apply: (changes) => (full ? Promise.reject(new Error('disk full')) : real.apply(changes)) }
  const runs = createRunKeeper({ store, writable, platform, claudeDir, titles: createTitleReader(), work: podWork })
  const hooks = createHookReader(join(cfg(), 'hooks'))
  const service = createBoardService({
    configFile: join(cfg(), 'config.json'),
    portsDir: join(root, 'ports'),
    claudeDir,
    transcriptDays: 30,
    platform,
    gh: createGhReader({ exec: (async () => ({ status: 'not-found', stdout: '' })) as GhExec, now: Date.now }),
    hosted: { list: () => records, hooks },
    runs,
  })
  let board: Board = await service.build()
  const source = { board: () => board, subscribe: () => () => {}, rebuild: async () => void (board = await service.build()) }
  const end = async (marker: string) => {
    ends.push(marker)
    records[0]!.state = 'ended'
  }
  const archive = createRunArchive({ runs, board: source.board, sessions: () => records, hooks, now: Date.now, ...(writable ? { terminals: { check: async () => answer, end } } : {}) })
  closers.push(async () => {
    archive.stop()
    await archive.settled()
    await runs.close()
  })
  const app = createApp({
    ports: [API, WEB],
    token: TOKEN,
    source,
    addRepo: async () => ({ error: 'not a directory' }),
    timeline: async () => undefined,
    archive: createArchiveRead({ archive }),
    actions: new Hono().route('/', createArchiveActions({ archive, runs, writable, rebuild: source.rebuild, log: createActionLog({ file: join(cfg(), 'actions.jsonl'), now: Date.now }) })),
  })
  const read = async (res: Response) => ({ status: res.status, body: (await res.json()) as Record<string, unknown> })
  return {
    repoId: board.repos[0]!.id,
    board: () => board,
    settled: archive.settled,
    fill: (on: boolean) => void (full = on),
    post: async (route: string, body: object) => read(await app.request(`/api/actions/${route}`, { method: 'POST', headers: HEADERS, body: JSON.stringify(body) })),
    page: async (id: string, headers: Record<string, string> = HEADERS) => read(await app.request(`/api/archive/${id}`, { headers })),
  }
}
const lines = () => (existsSync(join(cfg(), 'actions.jsonl')) ? readFileSync(join(cfg(), 'actions.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l) as Record<string, unknown>) : [])
const logOf = () => lines().map((l) => [l.action, l.target, l.result])

test('archives a run', async () => {
  let server = await serve(true)
  const { repoId } = server
  const run = server.board().repos[0]!.saved![0]!
  const { id } = run
  const by = 'user'

  for (const body of [{}, { repoId, id }, { repoId, id, by: 'me' }, { repoId, id: 7, by }, { id, by }, { repoId, id, by, end: false }]) expect(await server.post('archive-run', body), JSON.stringify(body)).toEqual({ status: 400, body: { error: 'bad request' } })
  for (const body of [{}, { id: 7 }]) expect((await server.post('restore-run', body)).status).toBe(400)
  for (const body of [{}, { ids: id }, { ids: [7] }]) expect((await server.post('archive-seen', body)).status).toBe(400)
  const notARun = { status: 404, body: { error: 'not a run' } }
  expect(await server.post('archive-run', { repoId, id: UNKNOWN, by })).toEqual(notARun)
  expect(await server.post('archive-run', { repoId: 'other', id, by })).toEqual(notARun)
  expect(await server.post('restore-run', { id: UNKNOWN })).toEqual(notARun)
  expect(await server.post('archive-run', { repoId, id, by: 'leave' })).toEqual({ status: 409, body: { error: 'not finished' } })
  answer = { state: 'works' }
  expect(await server.post('archive-run', { repoId, id, by })).toEqual({ status: 409, body: { error: 'session at work', why: 'works' } })
  // The store can't save it.
  server.fill(true)
  expect(await server.post('archive-run', { repoId, id, by, end: true })).toEqual({ status: 500, body: { error: 'not saved' } })
  server.fill(false)
  expect([server.board().repos[0]!.saved, server.board().archive, ends]).toEqual([[run], [], []])

  const target = `talk · ${id.slice(0, 8)}`
  const done = { status: 200, body: { outcome: 'archived', logged: true } }
  expect(await server.post('archive-run', { repoId, id, by, end: true })).toEqual(done)
  await server.settled()
  expect(ends).toEqual([M])
  const { archive, repos } = server.board()
  expect([repos[0]!.saved, archive]).toEqual([undefined, [{ id, repo: 'repo', name: 'Just talk', about: 'Just talk', endedAt: expect.any(Number), by: 'user', canRestore: true }]])
  // A repeat, in any form, changes nothing.
  expect(await server.post('archive-run', { repoId, id, by })).toEqual(done)
  expect(await server.post('archive-run', { repoId, id, by: 'leave' })).toEqual(done)
  expect(server.board().archive).toEqual(archive)
  expect(logOf()).toEqual([['archive-run', target, 'failed'], ['archive-run', target, 'archived']])
  // Nothing of the session is deleted.
  expect(records).toHaveLength(1)
  expect(existsSync(join(cfg(), 'hooks', `${M}.jsonl`))).toBe(true)
  expect(readFileSync(join(cfg(), 'screens', `${M}.txt`), 'utf8')).toBe('the last screen')

  expect(await server.page(id)).toEqual({ status: 200, body: { ...archive![0], startedAt: 5, left: [], flow: expect.any(Object), session: M } })
  expect((await server.page(UNKNOWN)).status).toBe(404)
  // A name can be the user's own text: a page with no token gets none.
  expect((await server.page(id, { host: HEADERS.host })).status).toBe(403)

  // A server with no terminal host shows the same, and changes nothing.
  const reader = await serve(false)
  expect([reader.board().archive, reader.board().repos[0]!.refs]).toEqual([archive, []])
  expect((await reader.page(id)).status).toBe(200)
  for (const [route, body] of [['archive-run', { repoId, id, by }], ['restore-run', { id }], ['archive-seen', { ids: [id] }]] as const) expect(await reader.post(route, body), route).toEqual({ status: 409, body: { error: 'no run store' } })

  const restored = { status: 200, body: { outcome: 'restored', logged: true } }
  expect(await server.post('restore-run', { id })).toEqual(restored)
  expect([server.board().repos[0]!.saved, server.board().archive]).toEqual([[run], []])
  expect(await server.post('restore-run', { id })).toEqual(restored)
  expect((await server.page(id)).status).toBe(404)
  expect(logOf().slice(2)).toEqual([['restore-run', target, 'restored']])

  // A run that was folded into another opens by its old id. A finished one is new until the user saw it, and stays there.
  for (const close of closers.splice(0)) await close()
  const store = await openRunStore({ configDir: cfg(), writable: true, log: () => {} })
  await store.apply([
    { do: 'add', run: { id: UNKNOWN, repoPath: join(root, 'repo'), kind: 'work', startedAt: 1, sessions: [] } },
    { do: 'fold', id: UNKNOWN, into: id },
    { do: 'finish', id, at: 50, record: { name: 'Secret', about: 'Task', left: ['a branch'] } },
  ])
  await store.close()
  server = await serve(true)
  expect(server.board().repos[0]!.saved![0]).toMatchObject({ finishedAt: 50, left: ['a branch'] })
  expect(await server.post('archive-run', { repoId, id: UNKNOWN, by: 'leave' })).toEqual(done)
  expect(server.board().archive![0]).toMatchObject({ id, was: [UNKNOWN], name: 'Secret', endedAt: 50, by: 'finish', isNew: true })
  expect(await server.page(UNKNOWN)).toMatchObject({ status: 200, body: { id, left: ['a branch'] } })
  expect(await server.post('restore-run', { id })).toEqual({ status: 409, body: { error: 'finished' } })
  expect(await server.post('archive-seen', { ids: ['nobody', id] })).toEqual({ status: 200, body: { outcome: 'seen' } })
  expect(server.board().archive![0]).not.toHaveProperty('isNew')
  expect(readFileSync(join(cfg(), 'actions.jsonl'), 'utf8')).not.toContain('Secret')

  // Nor can a server whose store can't be used.
  for (const close of closers.splice(0)) await close()
  await rm(join(cfg(), 'runs.db'))
  await mkdir(join(cfg(), 'runs.db'))
  const broken = await serve(true)
  expect(await broken.post('archive-run', { repoId, id, by })).toEqual({ status: 409, body: { error: 'no run store' } })
  expect((await broken.page(id)).status).toBe(404)
  expect(broken.board()).not.toHaveProperty('archive')
})
