import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { createServer as createHttpServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createServer, type UserConfig, type ViteDevServer } from 'vite'
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest'
import config from '../vite.config.ts'

// `pnpm dev` puts the session token in the page, so a framed page's own token and Origin pass the
// guards. Only these headers stop a click in a frame. The values match production's (web-app.ts).
const NO_FRAMING = { 'Content-Security-Policy': "frame-ancestors 'none'", 'X-Frame-Options': 'DENY' }

describe('the Vite config refuses framing', () => {
  test('on the dev server', () => {
    expect((config as { server?: { headers?: object } }).server?.headers).toMatchObject(NO_FRAMING)
  })

  test('on the preview server', () => {
    expect((config as { preview?: { headers?: object } }).preview?.headers).toMatchObject(NO_FRAMING)
  })
})

describe('the dev page token', () => {
  test("reads the token from the server's live config folder, the same choice the server makes", async () => {
    const { readFileSync } = await import('node:fs')
    const text = readFileSync(new URL('../vite.config.ts', import.meta.url), 'utf8')
    expect(text).toMatch(/tokenMetaPlugin\(\(\) => liveConfigDir\(process\.env, process\.platform, homedir\(\)\)\)/)
  })
})

// `pnpm dev` sends `/view/` to the API, as it sends `/api`. A view page is meant to be framed by the app,
// so its answer keeps the API's own headers (its CSP names the app's origins) and gets no NO_FRAMING.
describe('view proxy', () => {
  // The CSP the API puts on every /view/ answer (contract §4), with dev's ports.
  const VIEW_CSP =
    'sandbox allow-scripts allow-popups allow-popups-to-escape-sandbox; frame-ancestors http://127.0.0.1:3000 http://localhost:3000 http://127.0.0.1:3001 http://localhost:3001'
  let api: Server
  let vite: ViteDevServer
  let base = ''
  let temp = ''
  const seen: string[] = []

  beforeAll(async () => {
    api = createHttpServer((req, res) => {
      seen.push(req.url ?? '')
      if (req.url?.startsWith('/view/gone')) {
        res.writeHead(404, { 'Content-Type': 'application/json', 'Content-Security-Policy': VIEW_CSP, 'Cache-Control': 'no-store' })
        res.end('{"error":"not found"}')
      } else if (req.url?.startsWith('/view')) {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Content-Security-Policy': VIEW_CSP, 'Cache-Control': 'no-store' })
        res.end('<p>view page</p>')
      } else if (req.url === '/api/health') {
        res.writeHead(200, { 'Content-Type': 'application/json' })
        res.end('{"stub":"api"}')
      } else {
        res.writeHead(404)
        res.end()
      }
    })
    await new Promise<void>((r) => api.listen(0, '127.0.0.1', r))
    temp = realpathSync(mkdtempSync(path.join(tmpdir(), 'oaf-vite-')))
    // Never the user's real config folder: the page's token is read from here.
    vi.stubEnv('OPENAFLOW_CONFIG_DIR', temp)
    vi.stubEnv('OPENAFLOW_API_PORT', String((api.address() as AddressInfo).port))
    vi.resetModules()
    const fresh = (await import('../vite.config.ts')).default as UserConfig
    vite = await createServer({
      ...fresh,
      configFile: false,
      root: fileURLToPath(new URL('..', import.meta.url)),
      cacheDir: path.join(temp, 'vite-cache'),
      logLevel: 'silent',
      optimizeDeps: { noDiscovery: true },
      server: { ...fresh.server, port: 0, strictPort: false, hmr: false, watch: null },
    })
    await vite.listen()
    base = `http://127.0.0.1:${(vite.httpServer!.address() as AddressInfo).port}`
  })

  afterAll(async () => {
    await vite?.close()
    await new Promise((r) => api?.close(r))
    vi.unstubAllEnvs()
    if (temp) rmSync(temp, { recursive: true, force: true })
  })

  test("passes a /view/ answer's CSP through unchanged, with no X-Frame-Options", async () => {
    const res = await fetch(`${base}/view/x/reports/a.html`)
    expect(res.status).toBe(200)
    expect(await res.text()).toBe('<p>view page</p>')
    expect(res.headers.get('content-security-policy')).toBe(VIEW_CSP)
    expect(res.headers.get('x-frame-options')).toBeNull()
    expect(seen).toContain('/view/x/reports/a.html')
  })

  test('sends /view itself to the API, so it never falls through to the page', async () => {
    const res = await fetch(`${base}/view`)
    expect(await res.text()).toBe('<p>view page</p>')
  })

  test('sends /view with a query to the API', async () => {
    seen.length = 0
    const res = await fetch(`${base}/view?x=1`)
    expect(await res.text()).toBe('<p>view page</p>')
    expect(seen).toEqual(['/view?x=1'])
  })

  test("passes a /view/ 404's CSP through unchanged, with no X-Frame-Options", async () => {
    const res = await fetch(`${base}/view/gone`)
    expect(res.status).toBe(404)
    expect(await res.text()).toBe('{"error":"not found"}')
    expect(res.headers.get('content-security-policy')).toBe(VIEW_CSP)
    expect(res.headers.get('x-frame-options')).toBeNull()
  })

  test('leaves a path that only starts with /view, such as /viewer, to the page', async () => {
    seen.length = 0
    const res = await fetch(`${base}/viewer`, { headers: { Accept: 'text/html' } })
    expect(seen).toEqual([])
    expect(res.headers.get('content-security-policy')).toBe(NO_FRAMING['Content-Security-Policy'])
  })

  test('keeps NO_FRAMING on the page', async () => {
    const res = await fetch(`${base}/`, { headers: { Accept: 'text/html' } })
    expect(res.status).toBe(200)
    expect(await res.text()).toContain('<div id="root">')
    expect(res.headers.get('content-security-policy')).toBe(NO_FRAMING['Content-Security-Policy'])
    expect(res.headers.get('x-frame-options')).toBe(NO_FRAMING['X-Frame-Options'])
  })

  test('still sends /api to the API', async () => {
    const res = await fetch(`${base}/api/health`)
    expect(await res.text()).toBe('{"stub":"api"}')
  })
})
