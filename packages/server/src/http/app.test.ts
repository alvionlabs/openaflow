import { chmod, mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { AgentTimeline, Board } from '@openaflow/model'
import { Hono } from 'hono'
import { afterEach, beforeEach, describe, expect, test } from 'vitest'
import { createApp, type AppDeps, type BoardSource } from './app.ts'
import { createBoardService } from '../board/board-service.ts'
import { createScreenRoutes } from './routes/screen-routes.ts'
import { createSettingsRead } from './routes/settings-routes.ts'
import { createSessionToken } from './session-token.ts'
import { createViewLinks } from './view-links.ts'
import { createWebApp } from './web-app.ts'
import type { GhReader } from '../github/gh.ts'
import { normalizeRepoPath } from '../repos/repo-paths.ts'
import { addRepo } from '../repos/repos-config.ts'
import { createBoardWatcher, type BoardWatcher } from '../board/watcher.ts'

const API = 3060
const WEB = 3061
const HOST = { host: `127.0.0.1:${API}` }
const POST_HEADERS = { ...HOST, origin: `http://127.0.0.1:${WEB}`, 'content-type': 'application/json' }
const platform = process.platform

const TOKEN = createSessionToken()
const ACTION_HEADERS = { ...POST_HEADERS, 'x-openaflow-token': TOKEN }
/** The largest request body the guarded routes take. */
const BODY_LIMIT = 64 * 1024

const BOARD: Board = { generatedAt: 1, gh: 'ok', ghCheckedAt: 1, repos: [] }

/** A board source that holds one board and lets the test push new ones. */
function fakeSource(board: Board = BOARD) {
  const subs = new Set<(b: Board) => void>()
  let current = board
  const source: BoardSource = {
    board: () => current,
    subscribe(fn) {
      subs.add(fn)
      return () => subs.delete(fn)
    },
    rebuild: async () => {},
  }
  const push = (b: Board) => {
    current = b
    for (const fn of subs) fn(b)
  }
  return { source, push, subs }
}

const TIMELINE: AgentTimeline = {
  agentId: 'a1',
  events: [{ at: 5, tool: 'Read', summary: 'Read src/a.ts', result: 'ok' }],
  total: 1,
  tests: { testFiles: 0, runs: 0, failedRuns: 0 },
}

type TimelineFn = AppDeps['timeline']
const noTimeline: TimelineFn = async () => undefined

function fakeApp(opts: { pingMs?: number; source?: BoardSource; timeline?: TimelineFn; actions?: Hono; web?: Hono; guardReads?: boolean } = {}): Hono {
  return createApp({
    ports: [API, WEB],
    token: TOKEN,
    ...(opts.guardReads === undefined ? {} : { guardReads: opts.guardReads }),
    ...(opts.actions === undefined ? {} : { actions: opts.actions }),
    ...(opts.web === undefined ? {} : { web: opts.web }),
    source: opts.source ?? fakeSource().source,
    addRepo: async () => ({ error: 'not a directory' }),
    timeline: opts.timeline ?? noTimeline,
    ...(opts.pingMs === undefined ? {} : { pingMs: opts.pingMs }),
  })
}

/** Reads SSE text from a response until `until` matches the text so far. */
async function readUntil(res: Response, until: (text: string) => boolean, ms = 5000): Promise<string> {
  const reader = res.body!.getReader()
  const decoder = new TextDecoder()
  let text = ''
  const deadline = Date.now() + ms
  try {
    while (!until(text)) {
      const left = deadline - Date.now()
      if (left <= 0) throw new Error(`stream did not match within ${ms} ms; got: ${text}`)
      const chunk = await Promise.race([
        reader.read(),
        new Promise<never>((_, reject) => setTimeout(() => reject(new Error(`stream did not match within ${ms} ms; got: ${text}`)), left)),
      ])
      if (chunk.done) break
      text += decoder.decode(chunk.value, { stream: true })
    }
  } finally {
    await reader.cancel()
  }
  return text
}

/** The Boards in the `board` events of an SSE text. */
function boardEvents(text: string): Board[] {
  return text
    .split('\n\n')
    .filter((block) => /^event: board$/m.test(block))
    .map((block) => JSON.parse(block.split('\n').filter((l) => l.startsWith('data: ')).map((l) => l.slice(6)).join('\n')) as Board)
}

describe('board and events routes', () => {
  test('GET /api/events sends the board first, then each new board', async () => {
    const { source, push, subs } = fakeSource({ generatedAt: 5, gh: 'ok', repos: [] })
    const res = await fakeApp({ source }).request('/api/events', { headers: HOST })
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toMatch(/^text\/event-stream/)
    setTimeout(() => push({ generatedAt: 6, gh: 'missing', repos: [] }), 50)
    const text = await readUntil(res, (t) => boardEvents(t).length >= 2)
    expect(text.startsWith('event: board\n')).toBe(true)
    expect(boardEvents(text)).toEqual([
      { generatedAt: 5, gh: 'ok', repos: [] },
      { generatedAt: 6, gh: 'missing', repos: [] },
    ])
    // A client that leaves stops getting boards.
    await expect.poll(() => subs.size).toBe(0)
  })

  test('a ping comment is sent', async () => {
    const res = await fakeApp({ pingMs: 30 }).request('/api/events', { headers: HOST })
    const text = await readUntil(res, (t) => t.includes(': ping\n'))
    expect(text).toMatch(/^: ping$/m)
  })
})

describe('reads with guardReads (the desktop server)', () => {
  const READS = ['/api/board', '/api/events', '/api/agents/r1/a1/timeline']
  const app = () => fakeApp({ guardReads: true, timeline: async () => TIMELINE })

  test('every read without the token, or with a wrong one, is 403 bad token', async () => {
    for (const path of READS) {
      for (const headers of [HOST, { ...HOST, 'x-openaflow-token': 'nope' }, { ...HOST, 'x-openaflow-token': `${TOKEN}x` }]) {
        const res = await app().request(path, { headers })
        expect(res.status, path).toBe(403)
        expect(await res.json(), path).toEqual({ error: 'bad token' })
      }
    }
  })

  test('a token in the URL does not count', async () => {
    const res = await app().request(`/api/board?token=${TOKEN}`, { headers: HOST })
    expect(res.status).toBe(403)
  })

  test('every read with the token answers', async () => {
    const withToken = { ...HOST, 'x-openaflow-token': TOKEN }
    expect(await (await app().request('/api/board', { headers: withToken })).json()).toEqual(BOARD)
    expect(await (await app().request('/api/agents/r1/a1/timeline', { headers: withToken })).json()).toEqual(TIMELINE)
    const events = await app().request('/api/events', { headers: withToken })
    expect(events.status).toBe(200)
    expect(boardEvents(await readUntil(events, (t) => boardEvents(t).length >= 1))).toEqual([BOARD])
  })

  test('the Host check still comes first, and health stays open', async () => {
    const foreign = await app().request('/api/board', { headers: { host: `evil.example:${API}`, 'x-openaflow-token': TOKEN } })
    expect(foreign.status).toBe(403)
    expect(await foreign.json()).toEqual({ error: 'forbidden host' })
    const health = await app().request('/api/health', { headers: HOST })
    expect(await health.json()).toEqual({ ok: true })
  })
})

describe('add repo route', () => {
  let root: string
  let configFile: string
  let watcher: BoardWatcher
  let app: Hono

  const gh: GhReader = { status: () => 'unknown', checkedAt: () => undefined, get: () => undefined, getBranch: () => undefined, refresh: async () => false }

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'openaflow-a1-app-'))
    configFile = join(root, 'config', 'config.json')
    const portsDir = join(root, 'ports')
    const claudeDir = join(root, 'claude')
    const service = createBoardService({ configFile, portsDir, claudeDir, transcriptDays: 30, platform, gh })
    watcher = createBoardWatcher({ service, configFile, portsDir, claudeDir })
    await watcher.start()
    app = createApp({ ports: [API, WEB], token: TOKEN, source: watcher, addRepo: (p) => addRepo(configFile, p, platform), timeline: noTimeline })
  })

  afterEach(async () => {
    await watcher.close()
    await rm(root, { recursive: true, force: true })
  })

  const post = (body: string, headers: Record<string, string> = ACTION_HEADERS) =>
    app.request('/api/repos', { method: 'POST', headers, body })

  test('201 with the normalized path, and a board event follows', async () => {
    const repo = join(root, 'repo-one')
    await mkdir(repo)
    const events = await app.request('/api/events', { headers: HOST })
    const res = await post(JSON.stringify({ path: repo + '/' }))
    expect(res.status).toBe(201)
    expect(await res.json()).toEqual({ path: normalizeRepoPath(repo, platform), openaflow: false, podDocs: false })
    // The board has it at once. Read before the wait for the event: the file watcher adds it later in any case.
    const board = (await (await app.request('/api/board', { headers: HOST })).json()) as Board
    expect(board.repos.map((r) => r.source)).toEqual(['registered'])
    const text = await readUntil(events, (t) => boardEvents(t).some((b) => b.repos.length === 1))
    expect(boardEvents(text).at(-1)!.repos[0]!.path).toBe(normalizeRepoPath(repo, platform))
  })

  test('add repo reports openaflow', async () => {
    // `.openaflow` as anything counts: a folder, a file, or a link whose target is gone.
    const cases: [string, (repo: string) => Promise<void>, boolean][] = [
      ['none', async () => {}, false],
      ['folder', (repo) => mkdir(join(repo, '.openaflow')), true],
      ['file', (repo) => writeFile(join(repo, '.openaflow'), ''), true],
      ['dangling link', (repo) => symlink(join(root, 'gone'), join(repo, '.openaflow'), process.platform === 'win32' ? 'junction' : 'dir'), true],
      // A name that only starts the same is not it.
      ['look-alike', (repo) => mkdir(join(repo, '.openaflow.tmp-1a2b')), false],
    ]
    for (const [name, make, openaflow] of cases) {
      const repo = join(root, `repo-${name.replace(' ', '-')}`)
      await mkdir(repo)
      await make(repo)
      const res = await post(JSON.stringify({ path: repo }))
      expect(res.status, name).toBe(201)
      expect(await res.json(), name).toMatchObject({ path: normalizeRepoPath(repo, platform), openaflow })
    }
  })

  test('add repo: a folder whose names cannot be read reports openaflow true, so no setup is offered', async (ctx) => {
    if (process.platform === 'win32' || process.getuid?.() === 0) ctx.skip('needs POSIX modes and a non-root user')
    const repo = join(root, 'repo-locked')
    await mkdir(repo)
    await chmod(repo, 0o600)
    try {
      const res = await post(JSON.stringify({ path: repo }))
      expect(await res.json()).toEqual({ path: normalizeRepoPath(repo, platform), openaflow: true, podDocs: true })
    } finally {
      await chmod(repo, 0o700)
    }
  })

  test('add repo reports podDocs', async () => {
    // `pod-docs` as anything counts, as `.openaflow` does: setup would hide its runs, so the page asks first.
    const cases: [string, (repo: string) => Promise<void>, boolean][] = [
      ['none', async () => {}, false],
      ['folder', (repo) => mkdir(join(repo, 'pod-docs')), true],
      ['file', (repo) => writeFile(join(repo, 'pod-docs'), ''), true],
      ['dangling link', (repo) => symlink(join(root, 'gone'), join(repo, 'pod-docs'), process.platform === 'win32' ? 'junction' : 'dir'), true],
      ['look-alike', (repo) => mkdir(join(repo, 'pod-docs-old')), false],
    ]
    for (const [name, make, podDocs] of cases) {
      const repo = join(root, `pd-${name.replace(' ', '-')}`)
      await mkdir(repo)
      await make(repo)
      const res = await post(JSON.stringify({ path: repo }))
      expect(res.status, name).toBe(201)
      expect(await res.json(), name).toEqual({ path: normalizeRepoPath(repo, platform), openaflow: false, podDocs })
    }
  })

  test('415 for another content type, or none', async () => {
    const body = JSON.stringify({ path: root })
    const res = await post(body, { ...ACTION_HEADERS, 'content-type': 'text/plain' })
    expect(res.status).toBe(415)
    const { 'content-type': _, ...noType } = ACTION_HEADERS
    // As bytes: a text body with no type gets `text/plain` by itself.
    expect((await app.request('/api/repos', { method: 'POST', headers: noType, body: new TextEncoder().encode(body) })).status).toBe(415)
  })

  test('413 for a body over 64 KB, and nothing is added', async () => {
    const big = JSON.stringify({ path: root, pad: 'a'.repeat(BODY_LIMIT) })
    const res = await post(big)
    expect(res.status).toBe(413)
    expect(await res.json()).toEqual({ error: 'payload too large' })
    const declared = await post(JSON.stringify({ path: root }), { ...ACTION_HEADERS, 'content-length': String(BODY_LIMIT + 1) })
    expect(declared.status).toBe(413)
    expect(await readFile(configFile, 'utf8').catch(() => 'none')).toBe('none')
  })

  test('400 for bad JSON, no string path, relative, and missing', async () => {
    for (const body of ['{ nope', '[]', 'null', '{}', '{"path": 5}']) {
      const res = await post(body)
      expect(res.status, body).toBe(400)
      expect(await res.json(), body).toEqual({ error: 'bad request' })
    }
    const relative = await post(JSON.stringify({ path: 'some/repo' }))
    expect(relative.status).toBe(400)
    expect(await relative.json()).toEqual({ error: 'not absolute' })
    const missing = await post(JSON.stringify({ path: join(root, 'nope') }))
    expect(missing.status).toBe(400)
    expect(await missing.json()).toEqual({ error: 'not a directory' })
  })

  test('add repo needs the session token, and a refused add writes nothing', async () => {
    const repo = join(root, 'repo-five')
    await mkdir(repo)
    const body = JSON.stringify({ path: repo })
    const wrong = createSessionToken()
    for (const [why, headers] of [
      ['no token', POST_HEADERS],
      ['empty token', { ...POST_HEADERS, 'x-openaflow-token': '' }],
      ['wrong token', { ...POST_HEADERS, 'x-openaflow-token': wrong }],
      ['shorter token', { ...POST_HEADERS, 'x-openaflow-token': TOKEN.slice(1) }],
    ] as const) {
      const res = await post(body, headers)
      expect(res.status, why).toBe(403)
      expect(await res.json(), why).toEqual({ error: 'bad token' })
    }
    await expect(readFile(configFile, 'utf8')).rejects.toThrow()
    // A wrong or missing Origin is still refused first, and a GET is not an add.
    const { origin: _, ...noOrigin } = ACTION_HEADERS
    for (const headers of [{ ...ACTION_HEADERS, origin: 'http://evil.example' }, noOrigin]) {
      const origin = await post(body, headers)
      expect(origin.status).toBe(403)
      expect(await origin.json()).toEqual({ error: 'forbidden origin' })
    }
    expect((await app.request('/api/repos', { headers: { ...HOST, 'x-openaflow-token': TOKEN } })).status).toBe(405)
    expect((await post(body)).status).toBe(201)
    // The page picks its message by this word.
    const again = await post(body)
    expect(again.status).toBe(409)
    expect(await again.json()).toEqual({ error: 'already registered' })
  })

  test.runIf(platform === 'win32')('400 for a network path, before the file system is asked', async () => {
    for (const p of ['\\\\host\\share\\repo', '//host/share/repo', '\\\\?\\C:\\x', '\\\\.\\C:\\x']) {
      const res = await post(JSON.stringify({ path: p }))
      expect(res.status, p).toBe(400)
      expect(await res.json(), p).toEqual({ error: 'not a local path' })
    }
  })

  test('500 when the config file is unreadable', async () => {
    const repo = join(root, 'repo-four')
    await mkdir(repo)
    await mkdir(join(root, 'config'), { recursive: true })
    await writeFile(configFile, '{ corrupt')
    const res = await post(JSON.stringify({ path: repo }))
    expect(res.status).toBe(500)
    expect(await res.json()).toEqual({ error: 'config unreadable' })
  })

  test('500 when the config file cannot be written', async () => {
    const res = await createApp({
      ports: [API, WEB],
      token: TOKEN,
      source: watcher,
      addRepo: () => Promise.reject(new Error('EACCES')),
      timeline: noTimeline,
    }).request('/api/repos', { method: 'POST', headers: ACTION_HEADERS, body: JSON.stringify({ path: root }) })
    expect(res.status).toBe(500)
    expect(await res.json()).toEqual({ error: 'config unwritable' })
  })
})

describe('timeline route', () => {
  const asked: [string, string][] = []
  const timeline: TimelineFn = async (repoId, agentId) => {
    asked.push([repoId, agentId])
    return repoId === 'r1' && agentId === 'a1' ? TIMELINE : undefined
  }
  const get = (path: string, headers: Record<string, string> = HOST) => fakeApp({ timeline }).request(path, { headers })

  test('404 for an unknown repo or agent, a bad id, or a gone transcript', async () => {
    asked.length = 0
    for (const path of ['/api/agents/nope/a1/timeline', '/api/agents/r1/nope/timeline', '/api/agents/r1/..%2Fx/timeline', `/api/agents/r1/${'x'.repeat(65)}/timeline`]) {
      const res = await get(path)
      expect(res.status, path).toBe(404)
      expect(await res.json(), path).toEqual({ error: 'not found' })
    }
    // A bad id never reaches the source.
    expect(asked).toEqual([
      ['nope', 'a1'],
      ['r1', 'nope'],
    ])
  })
})

describe('guard on every route', () => {
  let root: string
  beforeEach(async () => {
    root = await realpath(await mkdtemp(join(tmpdir(), 'openaflow-app-guard-')))
  })
  afterEach(() => rm(root, { recursive: true, force: true }))

  test('every route refuses a foreign Host', async () => {
    const marker = '11111111-1111-4111-8111-111111111111'
    await mkdir(join(root, 'screens'))
    await writeFile(join(root, 'screens', `${marker}.txt`), 'text')
    await writeFile(join(root, 'x.html'), 'x')
    await writeFile(join(root, 'index.html'), '<html><head></head><body>page</body></html>')
    const views = createViewLinks()
    const app = createApp({
      ports: [API, WEB],
      token: TOKEN,
      source: fakeSource().source,
      addRepo: async () => ({ error: 'not a directory' }),
      timeline: async () => TIMELINE,
      tools: { check: async () => [], setPath: async () => ({ tools: [] }) },
      screens: createScreenRoutes({
        store: { list: () => [{ marker, repoPath: root, sessionId: marker, skill: 'plan', startedAt: 1, state: 'ended' }] },
        configDir: root,
      }),
      settings: createSettingsRead({
        app: { name: 'OpenAFlow' },
        store: { read: async () => ({ scrollback: 5000 }), change: async () => ({ scrollback: 5000 }) },
        platform,
        claude: () => undefined,
        pluginDir: undefined,
        workflowDir: () => undefined,
      }),
      views,
      web: await createWebApp({ dir: root, token: TOKEN }),
    })
    // The status is the route's own answer to the same request from the app's Host, so only the Host can refuse it.
    const routes: [string, string, number][] = [
      ['GET', '/api/health', 200],
      ['GET', '/api/board', 200],
      ['GET', '/api/events', 200],
      ['POST', '/api/repos', 400],
      ['GET', '/api/agents/r1/a1/timeline', 200],
      ['POST', '/api/view', 400],
      ['GET', '/api/tools', 200],
      ['GET', `/api/sessions/${marker}/screen`, 200],
      ['GET', '/api/settings', 200],
      ['GET', `/view/${views.idFor(root, false)}/x.html`, 200],
      ['GET', '/', 200],
      ['GET', '/some/page', 200],
      ['GET', '/api/nope', 404],
    ]
    for (const [method, path, status] of routes) {
      const send = (host: string) => app.request(path, { method, headers: { ...ACTION_HEADERS, host }, ...(method === 'POST' ? { body: '{}' } : {}) })
      const own = await send(HOST.host)
      await own.body?.cancel()
      expect(own.status, `${method} ${path}`).toBe(status)
      const res = await send(`evil.example:${API}`)
      expect(res.status, `${method} ${path}`).toBe(403)
      expect(await res.json()).toEqual({ error: 'forbidden host' })
      expect([...res.headers.keys()].filter((k) => k.startsWith('access-control-'))).toEqual([])
    }
  })

  test('the health answer names this server start: the same id for its life, another after a restart', async () => {
    const id = async (app: Hono) => (await app.request('/api/health', { headers: HOST })).headers.get('x-openaflow-start')
    const app = fakeApp()
    const first = await id(app)
    expect(first).toMatch(/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/)
    expect(await id(app)).toBe(first)
    // A restart builds the app again, here with the same token.
    const next = await id(fakeApp())
    expect(next).toMatch(/^[0-9a-f-]{36}$/)
    expect(next).not.toBe(first)
  })

  test('the start id opens nothing: it is no token and no view id', async () => {
    const app = createApp({
      ports: [API, WEB],
      token: TOKEN,
      guardReads: true,
      source: fakeSource().source,
      addRepo: async () => ({ error: 'not a directory' }),
      timeline: noTimeline,
      views: createViewLinks(),
    })
    const start = (await app.request('/api/health', { headers: HOST })).headers.get('x-openaflow-start') ?? ''
    expect(start).not.toBe('')
    expect((await app.request('/api/board', { headers: { ...HOST, 'x-openaflow-token': TOKEN } })).status).toBe(200)
    expect((await app.request('/api/board', { headers: { ...HOST, 'x-openaflow-token': start } })).status).toBe(403)
    for (const id of [start, start.replaceAll('-', '')]) {
      expect((await app.request(`/view/${id}/plans/x.md`, { headers: HOST })).status).toBe(404)
    }
  })

  test('unknown route returns 404', async () => {
    const app = fakeApp()
    expect((await app.request('/api/nope', { headers: HOST })).status).toBe(404)
    expect((await app.request('/', { headers: HOST })).status).toBe(404)
    // Only GET answers on the health route.
    expect((await app.request('/api/health', { method: 'POST', headers: POST_HEADERS })).status).toBe(404)
  })
})

/** Action routes that echo what they got, counting each call. */
function echoActions() {
  const calls: unknown[] = []
  const actions = new Hono()
  actions.post('/echo', async (c) => {
    const body: unknown = await c.req.json()
    calls.push(body)
    return c.json({ got: body })
  })
  return { actions, calls }
}

const noCorsHeaders = (res: Response) => expect([...res.headers.keys()].filter((k) => k.toLowerCase().startsWith('access-control-'))).toEqual([])

describe('action routes', () => {
  const setup = () => {
    const { actions, calls } = echoActions()
    const app = fakeApp({ actions })
    const send = (headers: Record<string, string>, opts: { method?: string; body?: string; path?: string } = {}) => {
      const method = opts.method ?? 'POST'
      return app.request(opts.path ?? '/api/actions/echo', {
        method,
        headers,
        ...(method === 'GET' || method === 'HEAD' ? {} : { body: opts.body ?? '{"n":1}' }),
      })
    }
    return { app, calls, send }
  }
  const { 'x-openaflow-token': _token, ...noToken } = ACTION_HEADERS

  const refused = async (res: Response, status: number, error: string, label: string) => {
    expect(res.status, label).toBe(status)
    expect(await res.json(), label).toEqual({ error })
    noCorsHeaders(res)
  }

  test('action checks run in order and fail closed', async () => {
    const { send, calls } = setup()
    // Another program's port and no token: the Host check answers.
    await refused(await send({ ...noToken, host: '127.0.0.1:9' }), 403, 'forbidden host', 'host before token')
    // A wrong Origin and no token: the Origin check answers. A sandboxed page sends `null`.
    for (const origin of ['http://evil.example', 'null']) await refused(await send({ ...noToken, origin }), 403, 'forbidden origin', `origin before token: ${origin}`)
    // GET with no token: the method check answers.
    await refused(await send({ host: HOST.host }, { method: 'GET' }), 405, 'method not allowed', 'method before token')
    // A form post with no token: the type check answers.
    await refused(await send({ ...noToken, 'content-type': 'text/plain' }, { body: 'a=1' }), 415, 'unsupported media type', 'type before token')
    // No token and a bad body: the token check answers.
    await refused(await send(noToken, { body: '[]' }), 403, 'bad token', 'token before body')
    // The bare /api/actions path is guarded too.
    await refused(await send(noToken, { path: '/api/actions' }), 403, 'bad token', 'bare path')
    expect(calls).toEqual([])
  })

  test('valid action reaches its route', async () => {
    const { send, calls } = setup()
    const res = await send(ACTION_HEADERS, { body: '{"n":1}' })
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ got: { n: 1 } })
    expect(calls).toEqual([{ n: 1 }])
    noCorsHeaders(res)
    // The web port's origin and a charset are fine too.
    const charset = await send({ ...ACTION_HEADERS, origin: `http://localhost:${WEB}`, host: `localhost:${WEB}`, 'content-type': 'application/json; charset=utf-8' })
    expect(charset.status).toBe(200)
    // An unknown action path past the guard is a 404.
    expect((await send(ACTION_HEADERS, { path: '/api/actions/nope' })).status).toBe(404)
  })

  test('an action body over 64 KB is refused with 413 before the route runs', async () => {
    const { send, calls } = setup()
    // A JSON object of exactly `size` bytes.
    const sized = (size: number) => `{"p":"${'a'.repeat(size - 8)}"}`
    expect(sized(BODY_LIMIT)).toHaveLength(64 * 1024)
    await refused(await send(ACTION_HEADERS, { body: sized(BODY_LIMIT + 1) }), 413, 'payload too large', 'one byte over')
    await refused(await send(ACTION_HEADERS, { body: sized(1024 * 1024) }), 413, 'payload too large', '1 MB')
    // A Content-Length over the limit is refused before the body is read.
    await refused(await send({ ...ACTION_HEADERS, 'content-length': String(BODY_LIMIT + 1) }, { body: '{}' }), 413, 'payload too large', 'declared length')
    expect(calls).toEqual([])
    // Exactly at the limit reaches the route.
    const atLimit = await send(ACTION_HEADERS, { body: sized(BODY_LIMIT) })
    expect(atLimit.status).toBe(200)
    expect(calls).toHaveLength(1)
  })

  test('with no action routes, a request past the guard gets 404', async () => {
    const app = fakeApp()
    const ok = await app.request('/api/actions/echo', { method: 'POST', headers: ACTION_HEADERS, body: '{}' })
    expect(ok.status).toBe(404)
    // The guard still runs first.
    const res = await app.request('/api/actions/echo', { method: 'POST', headers: noToken, body: '{}' })
    expect(res.status).toBe(403)
    expect(await res.json()).toEqual({ error: 'bad token' })
  })
})

describe('folder route is gone', () => {
  const READ = { ...HOST, 'x-openaflow-token': TOKEN }
  const urls = ['/api/fs/folders', `/api/fs/folders?${new URLSearchParams({ path: tmpdir() })}`, '/api/fs']

  test('GET /api/fs/folders is 404 JSON in dev, with and without the token', async () => {
    for (const url of urls) {
      for (const [name, headers] of [['token', READ], ['no token', HOST]] as const) {
        const res = await fakeApp().request(url, { headers })
        expect(res.status, `${url} ${name}`).toBe(404)
        expect(res.headers.get('content-type') ?? '', `${url} ${name}`).toMatch(/^application\/json/)
        expect(await res.json(), `${url} ${name}`).toEqual({ error: 'not found' })
        noCorsHeaders(res)
      }
    }
  })
})

describe('tool routes seam', () => {
  const tools: NonNullable<AppDeps['tools']> = {
    check: async () => [{ tool: 'git', state: 'missing' }],
    setPath: async () => ({ tools: [] }),
  }
  const withDeps = (extra: Partial<AppDeps>) =>
    createApp({
      ports: [API, WEB],
      token: TOKEN,
      source: fakeSource().source,
      addRepo: async () => ({ error: 'not a directory' }),
      timeline: noTimeline,
      ...extra,
    })
  const read = (app: Hono) => app.request('/api/tools', { headers: { ...HOST, 'x-openaflow-token': TOKEN } })
  const write = (app: Hono) =>
    app.request('/api/actions/tool-path', { method: 'POST', headers: ACTION_HEADERS, body: JSON.stringify({ tool: 'gh', path: null }) })

  test('dev has no tool routes', async () => {
    const dev = fakeApp()
    expect((await read(dev)).status).toBe(404)
    expect((await write(dev)).status).toBe(404)

    // The same requests reach the routes once a finder is given.
    const production = withDeps({ tools })
    expect((await read(production)).status).toBe(200)
    expect((await write(production)).status).toBe(200)
  })

  test('tool routes answer before the web app', async () => {
    const web = new Hono().all('*', (c) => c.text('page'))
    const res = await read(withDeps({ tools, web }))
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ tools: [{ tool: 'git', state: 'missing' }] })
  })
})

describe('web seam', () => {
  /** A web app that answers everything, to show what reaches it. */
  const catchAll = () => new Hono().all('*', (c) => c.text('from web'))

  test('web app mounts after the API', async () => {
    const seen = new Hono().post('/merge', (c) => c.json({ merged: true }))
    const app = fakeApp({
      web: catchAll(),
      actions: seen,
      timeline: async () => TIMELINE,
    })
    const get = (path: string, headers: Record<string, string> = HOST) => app.request(path, { headers })

    expect(await (await get('/api/health')).json()).toEqual({ ok: true })
    expect(await (await get('/api/board')).json()).toEqual(BOARD)
    expect(await (await get('/api/agents/r/a1/timeline')).json()).toEqual(TIMELINE)
    const merged = await app.request('/api/actions/merge', { method: 'POST', headers: ACTION_HEADERS, body: '{}' })
    expect(await merged.json()).toEqual({ merged: true })
    // A guard refuses before the web app can answer.
    const noToken = await app.request('/api/repos', { method: 'POST', headers: POST_HEADERS, body: '{}' })
    expect(noToken.status).toBe(403)

    for (const path of ['/', '/some/page', '/sw.js', '/api/nope']) {
      expect(await (await get(path)).text(), path).toBe('from web')
    }
  })

  test('the web app sits behind the request guard', async () => {
    const root = await realpath(await mkdtemp(join(tmpdir(), 'openaflow-app-web-')))
    try {
      await writeFile(join(root, 'index.html'), '<html><head></head><body>page</body></html>')
      const web = await createWebApp({ dir: root, token: TOKEN })
      const app = fakeApp({ web })

      const foreign = await app.request('/', { headers: { host: 'evil.example' } })
      expect(foreign.status).toBe(403)
      const body = await foreign.text()
      expect(body).toContain('forbidden host')
      expect(body).not.toContain(TOKEN)

      const noOrigin = await app.request('/', { method: 'POST', headers: HOST })
      expect(noOrigin.status).toBe(403)
      expect(await noOrigin.json()).toEqual({ error: 'forbidden origin' })
      const withOrigin = await app.request('/', { method: 'POST', headers: { ...HOST, origin: `http://127.0.0.1:${API}` } })
      expect(withOrigin.status).toBe(404)
      expect(await withOrigin.json()).toEqual({ error: 'not found' })

      const page = await app.request('/', { headers: HOST })
      expect(page.status).toBe(200)
      expect(await page.text()).toContain(TOKEN)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })
})

describe('framing stays off elsewhere', () => {
  test('with the view route mounted, the page and an /api/ 404 still refuse framing in production', async () => {
    const root = await realpath(await mkdtemp(join(tmpdir(), 'openaflow-app-frame-')))
    try {
      await writeFile(join(root, 'index.html'), '<html><head></head><body>page</body></html>')
      const web = await createWebApp({ dir: root, token: TOKEN })
      const app = createApp({
        ports: [API],
        token: TOKEN,
        source: fakeSource().source,
        addRepo: async () => ({ error: 'not a directory' }),
        timeline: noTimeline,
        web,
        views: createViewLinks(),
      })
      for (const path of ['/', '/some/page', '/api/nope', '/viewer']) {
        const res = await app.request(path, { headers: HOST })
        expect(res.headers.get('content-security-policy'), path).toBe("frame-ancestors 'none'")
        expect(res.headers.get('x-frame-options'), path).toBe('DENY')
      }
      expect((await app.request('/api/nope', { headers: HOST })).status).toBe(404)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })
})
