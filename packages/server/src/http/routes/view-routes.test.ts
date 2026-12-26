import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { buildRepoModel, type Board, type BoardRepo } from '@openaflow/model'
import { Hono } from 'hono'
import { afterEach, beforeEach, describe, expect, test } from 'vitest'
import { createApp, type BoardSource } from '../app.ts'
import { readRepoFiles } from '../../repos/repo-files.ts'
import { createSessionToken } from '../session-token.ts'
import { createViewLinks, type ViewLinks } from '../view-links.ts'
import { createWebApp } from '../web-app.ts'

const API = 3060
const WEB = 3061
const HOST = { host: `127.0.0.1:${API}` }
const TOKEN = createSessionToken()
const ACTION_HEADERS = { ...HOST, origin: `http://127.0.0.1:${WEB}`, 'content-type': 'application/json', 'x-openaflow-token': TOKEN }
const HEX32 = /^[0-9a-f]{32}$/

let root: string
let repo: string
let setUp: string

beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), 'openaflow-view-routes-')))
  repo = join(root, 'repo')
  setUp = join(root, 'set-up')
  await put('repo/pod-docs/reports/x.html', '<h1>report</h1>')
  await put('repo/pod-docs/research/r.md', '# Research\n')
  await put('set-up/.openaflow/workflows/claude-pod/state/plans/p.md', '# Plan\n')
  await put('set-up/pod-docs/plans/old.md', '# Old\n')
})

afterEach(async () => {
  await rm(root, { recursive: true, force: true })
})

async function put(rel: string, body: string | Buffer): Promise<string> {
  const full = join(root, ...rel.split('/'))
  await mkdir(join(full, '..'), { recursive: true })
  await writeFile(full, body)
  return full
}

async function boardRepo(id: string, path: string): Promise<BoardRepo> {
  return { id, name: id, path, source: 'registered', model: buildRepoModel(await readRepoFiles(path)), agents: [], prs: [], claims: [] }
}

async function board(...repos: BoardRepo[]): Promise<Board> {
  return { generatedAt: 1, gh: 'unknown', repos }
}

function source(b: Board): BoardSource {
  return { board: () => b, subscribe: () => () => {}, rebuild: async () => {} }
}

function app(b: Board, views: ViewLinks, o: { ports?: number[]; web?: Hono; guardReads?: boolean } = {}): Hono {
  return createApp({
    ports: o.ports ?? [API, WEB],
    token: TOKEN,
    source: source(b),
    addRepo: async () => ({ error: 'not a directory' }),
    timeline: async () => undefined,
    views,
    ...(o.web ? { web: o.web } : {}),
    ...(o.guardReads ? { guardReads: true } : {}),
  })
}

async function link(a: Hono, body: unknown, headers: Record<string, string> = ACTION_HEADERS): Promise<Response> {
  return a.request('/api/view', { method: 'POST', headers, body: typeof body === 'string' ? body : JSON.stringify(body) })
}

async function idFor(a: Hono, repoId: string, stateDir: string): Promise<string> {
  const res = await link(a, { repoId, stateDir })
  expect(res.status).toBe(200)
  return ((await res.json()) as { id: string }).id
}

const get = (a: Hono, path: string, method = 'GET', headers: Record<string, string> = HOST) => a.request(path, { method, headers })

describe('view link ids', () => {
  test('a Board repo state folder gets a 32-hex id, the same again, and another folder gets another', async () => {
    const a = app(await board(await boardRepo('r1', repo), await boardRepo('r2', setUp)), createViewLinks())
    const res = await link(a, { repoId: 'r1', stateDir: 'pod-docs' })
    expect(res.status).toBe(200)
    const body = (await res.json()) as { id: string }
    expect(Object.keys(body)).toEqual(['id'])
    expect(body.id).toMatch(HEX32)
    expect(await idFor(a, 'r1', 'pod-docs')).toBe(body.id)
    const other = await idFor(a, 'r2', '.openaflow/workflows/claude-pod/state')
    expect(other).toMatch(HEX32)
    expect(other).not.toBe(body.id)
  })

  test('a caseless repo folds the real path: one folder, one id', async () => {
    const links = createViewLinks()
    const first = links.idFor('C:\\Repo\\pod-docs', true)
    expect(links.idFor('c:\\repo\\POD-DOCS', true)).toBe(first)
    expect(links.idFor('/r/pod-docs', false)).not.toBe(links.idFor('/r/POD-DOCS', false))
    expect(links.folder(first)).toBe('C:\\Repo\\pod-docs')
  })
})

describe('view link refusals', () => {
  test('the guard, the body, the repo, and the state folder', async () => {
    await mkdir(join(root, 'elsewhere'))
    const linked = join(root, 'linked')
    await mkdir(linked)
    await symlink(join(root, 'elsewhere'), join(linked, 'pod-docs'), process.platform === 'win32' ? 'junction' : 'dir')
    const twin = await boardRepo('twin', repo)
    const a = app(await board(await boardRepo('r1', repo), await boardRepo('r2', setUp), await boardRepo('out', linked), twin, { ...twin }), createViewLinks())
    const ok = { repoId: 'r1', stateDir: 'pod-docs' }

    const { 'x-openaflow-token': _token, ...noToken } = ACTION_HEADERS
    expect((await link(a, ok, noToken)).status).toBe(403)
    const { origin: _origin, ...noOrigin } = ACTION_HEADERS
    expect((await link(a, ok, noOrigin)).status).toBe(403)

    // The method and the content type. The body goes as bytes: a text body with no type gets `text/plain` by itself.
    const method = await a.request('/api/view', { headers: ACTION_HEADERS })
    expect(method.status).toBe(405)
    const { 'content-type': _type, ...noType } = ACTION_HEADERS
    for (const headers of [{ ...ACTION_HEADERS, 'content-type': 'text/plain' }, noType]) {
      const res = await a.request('/api/view', { method: 'POST', headers, body: new TextEncoder().encode(JSON.stringify(ok)) })
      expect(res.status, 'content-type' in headers ? 'text/plain' : 'no type').toBe(415)
    }

    for (const bad of ['[]', 'null', '"x"', 'not json', { repoId: 'r1' }, { stateDir: 'pod-docs' }, { repoId: 1, stateDir: 'pod-docs' }, { repoId: 'r1', stateDir: null }, { ...ok, extra: 1 }]) {
      const res = await link(a, bad)
      expect(res.status, JSON.stringify(bad)).toBe(400)
      expect(await res.json()).toEqual({ error: 'bad request' })
    }

    const unknown = await link(a, { repoId: 'nope', stateDir: 'pod-docs' })
    expect(unknown.status).toBe(404)
    expect(await unknown.json()).toEqual({ error: 'not on the board' })
    const twice = await link(a, { repoId: 'twin', stateDir: 'pod-docs' })
    expect(twice.status).toBe(409)
    expect(await twice.json()).toEqual({ error: 'ambiguous repo' })

    for (const [repoId, stateDir] of [
      ['r1', '../x'],
      ['r1', 'pod-docs/'],
      ['r1', 'pod-docs/reports'],
      ['r1', '.openaflow/workflows/claude-pod/state'],
      ['r2', 'pod-docs'],
      ['out', 'pod-docs'],
    ]) {
      const res = await link(a, { repoId, stateDir })
      expect(res.status, `${repoId} ${stateDir}`).toBe(404)
      expect(await res.json()).toEqual({ error: 'no state folder' })
    }
  })

  test('a repo whose state folder is gone gets no link', async () => {
    const r = await boardRepo('r1', repo)
    await rm(join(repo, 'pod-docs'), { recursive: true, force: true })
    const res = await link(app(await board(r), createViewLinks()), { repoId: 'r1', stateDir: 'pod-docs' })
    expect(res.status).toBe(404)
    expect(await res.json()).toEqual({ error: 'no state folder' })
  })

  test('the body limit holds', async () => {
    const a = app(await board(await boardRepo('r1', repo)), createViewLinks())
    const res = await link(a, { repoId: 'r1', stateDir: 'x'.repeat(70 * 1024) })
    expect(res.status).toBe(413)
  })
})

describe('ids end at restart', () => {
  test('a new app with the same map keeps the id; a new map answers 404 for it', async () => {
    const b = await board(await boardRepo('r1', repo))
    const links = createViewLinks()
    const id = await idFor(app(b, links), 'r1', 'pod-docs')
    expect((await get(app(b, links), `/view/${id}/reports/x.html`)).status).toBe(200)
    expect(await idFor(app(b, links), 'r1', 'pod-docs')).toBe(id)
    const restarted = await get(app(b, createViewLinks()), `/view/${id}/reports/x.html`)
    expect(restarted.status).toBe(404)
    expect(await restarted.json()).toEqual({ error: 'not found' })
  })
})

describe('serves state files', () => {
  test('html, png, and svg with their types and bytes; a changed file gives its new bytes', async () => {
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 1, 2, 255])
    await put('repo/pod-docs/reports/shot.png', png)
    await put('repo/pod-docs/design-drafts/a b.svg', '<svg xmlns="http://www.w3.org/2000/svg"/>')
    const a = app(await board(await boardRepo('r1', repo)), createViewLinks())
    const id = await idFor(a, 'r1', 'pod-docs')

    const html = await get(a, `/view/${id}/reports/x.html`)
    expect(html.status).toBe(200)
    expect(html.headers.get('content-type')).toBe('text/html; charset=utf-8')
    expect(await html.text()).toBe('<h1>report</h1>')

    const image = await get(a, `/view/${id}/reports/shot.png`)
    expect(image.status).toBe(200)
    expect(image.headers.get('content-type')).toBe('image/png')
    expect(image.headers.get('content-length')).toBe(String(png.length))
    expect(Buffer.from(await image.arrayBuffer())).toEqual(png)

    const svg = await get(a, `/view/${id}/design-drafts/a%20b.svg`)
    expect(svg.status).toBe(200)
    expect(svg.headers.get('content-type')).toBe('image/svg+xml')
    expect(await svg.text()).toBe('<svg xmlns="http://www.w3.org/2000/svg"/>')

    await put('repo/pod-docs/reports/x.html', '<h1>changed</h1>')
    expect(await (await get(a, `/view/${id}/reports/x.html`)).text()).toBe('<h1>changed</h1>')
  })

  test('markdown is served as a rendered page', async () => {
    const a = app(await board(await boardRepo('r1', repo)), createViewLinks())
    const id = await idFor(a, 'r1', 'pod-docs')
    const res = await get(a, `/view/${id}/research/r.md`)
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toBe('text/html; charset=utf-8')
    const text = await res.text()
    expect(text).toContain('<title>r.md</title>')
    expect(text).toContain('<h1>Research</h1>')
    expect(res.headers.get('content-length')).toBe(String(Buffer.byteLength(text)))
  })

  test('HEAD gives the GET status and headers with no body', async () => {
    const a = app(await board(await boardRepo('r1', repo)), createViewLinks())
    const id = await idFor(a, 'r1', 'pod-docs')
    const head = await get(a, `/view/${id}/reports/x.html`, 'HEAD')
    expect(head.status).toBe(200)
    expect(head.headers.get('content-type')).toBe('text/html; charset=utf-8')
    expect(head.headers.get('content-length')).toBe(String('<h1>report</h1>'.length))
    expect(await head.text()).toBe('')
    expect((await get(a, `/view/${id}/reports/none.html`, 'HEAD')).status).toBe(404)
  })
})

describe('refusals', () => {
  test('bad paths, ids, types, and methods are 404 JSON, never the page', async () => {
    const web = join(root, 'web')
    await mkdir(web)
    await writeFile(join(web, 'index.html'), '<html><head></head><body>the page</body></html>')
    await put('repo/pod-docs/notes.txt', 'text')
    await mkdir(join(repo, 'pod-docs', 'folder.html'))
    const a = app(await board(await boardRepo('r1', repo)), createViewLinks(), { web: await createWebApp({ dir: web, token: TOKEN }) })
    const id = await idFor(a, 'r1', 'pod-docs')
    const unknown = 'a'.repeat(32)

    const paths = [
      `/view/${id}/../../package.json`,
      `/view/${id}/%2e%2e%2fpackage.json`,
      `/view/${id}/reports/%2e%2e%2f%2e%2e%2fpackage.json`,
      `/view/${id}/..%5cpackage.json`,
      `/view/${id}/reports//x.html`,
      `/view/${id}/x.md::$DATA`,
      `/view/${id}/x%00.html`,
      `/view/${id}/x%0a.html`,
      `/view/${id}/x%3a.html`,
      `/view/${id}/reports%2fx.html`,
      `/view/${id}/%E0.html`,
      `/view/${unknown}/reports/x.html`,
      `/view/${id.slice(1)}/reports/x.html`,
      `/view/${id.toUpperCase()}/reports/x.html`,
      `/view/${id}/notes.txt`,
      `/view/${id}/folder.html`,
      `/view/${id}/reports`,
      `/view/${id}/reports/`,
      `/view/${id}`,
      `/view/${id}/`,
      '/view',
      '/view/',
      '/view/x',
    ]
    for (const path of paths) {
      const res = await get(a, path)
      expect(res.status, path).toBe(404)
      expect(await res.text(), path).toBe('{"error":"not found"}')
    }
    for (const method of ['POST', 'PUT', 'DELETE', 'OPTIONS']) {
      const res = await a.request(`/view/${id}/reports/x.html`, { method, headers: { ...HOST, origin: `http://127.0.0.1:${API}` } })
      expect(res.status, method).toBe(404)
      expect(await res.json()).toEqual({ error: 'not found' })
    }
    // The page still answers its own paths, and /viewer is not a view path.
    expect(await (await get(a, '/viewer')).text()).toContain('the page')
  })
})

describe('view headers', () => {
  const expectViewHeaders = (res: Response, ancestors: string, what: string) => {
    expect(res.headers.get('content-security-policy'), what).toBe(`sandbox allow-scripts allow-popups allow-popups-to-escape-sandbox; frame-ancestors ${ancestors}`)
    expect(res.headers.get('cache-control'), what).toBe('no-store')
    expect(res.headers.get('referrer-policy'), what).toBe('no-referrer')
    expect(res.headers.get('x-content-type-options'), what).toBe('nosniff')
    expect(res.headers.get('x-frame-options'), what).toBeNull()
  }

  test('every view answer has them, with exactly the four origins of ports 3000 and 3001', async () => {
    const web = join(root, 'web')
    await mkdir(web)
    await writeFile(join(web, 'index.html'), '<html><head></head><body>the page</body></html>')
    const host = { host: '127.0.0.1:3000' }
    const a = app(await board(await boardRepo('r1', repo)), createViewLinks(), { ports: [3000, 3001], web: await createWebApp({ dir: web, token: TOKEN }) })
    const res = await link(a, { repoId: 'r1', stateDir: 'pod-docs' }, { ...ACTION_HEADERS, ...host, origin: 'http://127.0.0.1:3001' })
    const { id } = (await res.json()) as { id: string }
    const four = 'http://127.0.0.1:3000 http://localhost:3000 http://127.0.0.1:3001 http://localhost:3001'

    for (const [path, method, status] of [
      [`/view/${id}/reports/x.html`, 'GET', 200],
      [`/view/${id}/research/r.md`, 'GET', 200],
      [`/view/${id}/reports/x.html`, 'HEAD', 200],
      [`/view/${id}/missing.html`, 'GET', 404],
      [`/view/${id}/missing.html`, 'HEAD', 404],
      ['/view', 'GET', 404],
      [`/view/${id}/x.html`, 'POST', 404],
    ] as const) {
      const r = await a.request(path, { method, headers: { ...host, origin: 'http://127.0.0.1:3000' } })
      expect(r.status, `${method} ${path}`).toBe(status)
      expectViewHeaders(r, four, `${method} ${path}`)
    }
  })
})

describe('a framed page can not reach the API', () => {
  test('with guardReads, no-token reads and Origin null posts are refused, and nothing allows other origins', async () => {
    const a = app(await board(await boardRepo('r1', repo)), createViewLinks(), { guardReads: true })
    const framed = { ...HOST, origin: 'null' }
    const answers: Response[] = []

    const read = await a.request('/api/board', { headers: framed })
    answers.push(read)
    expect(read.status).toBe(403)
    const post = await link(a, { repoId: 'r1', stateDir: 'pod-docs' }, { ...framed, 'content-type': 'application/json', 'x-openaflow-token': TOKEN })
    answers.push(post)
    expect(post.status).toBe(403)

    const id = await idFor(a, 'r1', 'pod-docs')
    answers.push(await a.request(`/view/${id}/reports/x.html`, { headers: framed }))
    answers.push(await a.request('/api/board', { headers: { ...framed, 'x-openaflow-token': TOKEN } }))
    answers.push(await link(a, { repoId: 'r1', stateDir: 'pod-docs' }))
    for (const res of answers) expect(res.headers.get('access-control-allow-origin')).toBeNull()
  })
})
