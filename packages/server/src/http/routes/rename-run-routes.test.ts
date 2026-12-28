import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { podWork, type Board } from '@openaflow/model'
import { Hono } from 'hono'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { createBoardService } from '../../board/board-service.ts'
import { createGhReader, type GhExec } from '../../github/gh.ts'
import { createRunKeeper } from '../../runs/run-keeper.ts'
import { openRunStore } from '../../runs/run-store.ts'
import { createHookReader } from '../../sessions/session-store.ts'
import { createTitleReader } from '../../sessions/session-title.ts'
import { createApp } from '../app.ts'
import { createSessionToken } from '../session-token.ts'
import { createRenameRunRoutes } from './rename-run-routes.ts'

// The route behind the real app and guard, over a real board service, run keeper, and store, all in fresh temp folders.

const API = 3062
const WEB = 3063
const TOKEN = createSessionToken()
const HEADERS = { host: `127.0.0.1:${API}`, origin: `http://127.0.0.1:${WEB}`, 'content-type': 'application/json', 'x-openaflow-token': TOKEN }
const UNKNOWN = '22222222-2222-4222-8222-222222222222'

let root: string
let lines: string[]
const closers: (() => Promise<void>)[] = []

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'openaflow-rename-'))
  await mkdir(join(root, 'repo'))
  await mkdir(join(root, 'cfg'))
  await writeFile(join(root, 'cfg', 'config.json'), JSON.stringify({ version: 1, repos: [{ path: join(root, 'repo') }] }))
  lines = []
  for (const level of ['log', 'warn', 'error'] as const) vi.spyOn(console, level).mockImplementation((...args) => void lines.push(args.map(String).join(' ')))
})

afterEach(async () => {
  for (const close of closers.splice(0)) await close()
  vi.restoreAllMocks()
  await rm(root, { recursive: true, force: true })
})

/** One server start. `writable`: it has a terminal host, so it saves runs. */
async function serve(writable: boolean) {
  const platform = process.platform
  const claudeDir = join(root, 'claude')
  const store = await openRunStore({ configDir: join(root, 'cfg'), writable, log: (line) => void lines.push(line) })
  const runs = createRunKeeper({ store, writable, platform, claudeDir, titles: createTitleReader(), work: podWork })
  closers.push(() => runs.close())
  // A session of the version before: the first Board makes its run.
  const record = { marker: '11111111-1111-4111-8111-111111111111', repoPath: join(root, 'repo'), sessionId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', skill: 'plain' as const, startedAt: Date.now(), state: 'live' as const }
  const service = createBoardService({
    configFile: join(root, 'cfg', 'config.json'),
    portsDir: join(root, 'ports'),
    claudeDir,
    transcriptDays: 30,
    platform,
    gh: createGhReader({ exec: (async () => ({ status: 'not-found', stdout: '' })) as GhExec, now: Date.now }),
    hosted: { list: () => [record], hooks: createHookReader(join(root, 'cfg', 'hooks')) },
    runs,
  })
  let board: Board = await service.build()
  const source = {
    board: () => board,
    subscribe: () => () => {},
    rebuild: async () => {
      board = await service.build()
    },
  }
  const app = createApp({
    ports: [API, WEB],
    token: TOKEN,
    source,
    addRepo: async () => ({ error: 'not a directory' }),
    timeline: async () => undefined,
    actions: new Hono().route('/', createRenameRunRoutes({ board: source.board, rebuild: source.rebuild, runs, writable })),
  })
  return {
    repoId: board.repos[0]!.id,
    saved: () => board.repos[0]!.saved ?? [],
    rename: async (body: object) => {
      const res = await app.request('/api/actions/rename-run', { method: 'POST', headers: HEADERS, body: JSON.stringify(body) })
      return { status: res.status, body: (await res.json()) as unknown }
    },
  }
}

test('renames a run', async () => {
  const server = await serve(true)
  const { repoId } = server
  const id = server.saved()[0]!.id

  // The longest name, with space around it that goes.
  const name = `Secret ${'x'.repeat(113)}`
  expect(await server.rename({ repoId, id, name: `  ${name} ` })).toEqual({ status: 200, body: { outcome: 'renamed', name } })
  expect(server.saved()).toEqual([expect.objectContaining({ id, name, nameFrom: 'user' })])

  const refused: [object, number, string][] = [
    [{ repoId, id }, 400, 'bad request'],
    [{ repoId, id, name: 7 }, 400, 'bad request'],
    [{ repoId, id: 7, name: 'new' }, 400, 'bad request'],
    [{ id, name: 'new' }, 400, 'bad request'],
    [{ repoId, id, name: '   ' }, 400, 'bad request'],
    [{ repoId, id, name: 'x'.repeat(121) }, 400, 'bad request'],
    [{ repoId, id, name: 'two\nlines' }, 400, 'bad request'],
    [{ repoId, id, name: 'bell\u0007' }, 400, 'bad request'],
    [{ repoId, id, name: 'two\u2028lines' }, 400, 'bad request'],
    [{ repoId, id: UNKNOWN, name: 'new' }, 404, 'not a run'],
    [{ repoId: 'other', id, name: 'new' }, 404, 'not a run'],
  ]
  for (const [body, status, error] of refused) expect(await server.rename(body), JSON.stringify(body)).toEqual({ status, body: { error } })

  // A server with no terminal host reads the runs and writes none.
  const reader = await serve(false)
  expect(reader.saved()[0]!.name).toBe(name)
  expect(await reader.rename({ repoId, id, name: 'new' })).toEqual({ status: 409, body: { error: 'no run store' } })

  // The name is the user's text: no log has it, and no action line is written.
  expect(lines.join('\n')).not.toContain('Secret')
  expect(existsSync(join(root, 'cfg', 'actions.jsonl'))).toBe(false)
  for (const close of closers.splice(0)) await close()

  // Nor can a server whose store can't be used.
  await rm(join(root, 'cfg', 'runs.db'))
  await mkdir(join(root, 'cfg', 'runs.db'))
  const broken = await serve(true)
  expect(await broken.rename({ repoId, id, name: 'new' })).toEqual({ status: 409, body: { error: 'no run store' } })
})
