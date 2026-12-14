import { spawn, spawnSync, type ChildProcess } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { afterEach, beforeEach, describe, expect, onTestFailed, test } from 'vitest'

const here = dirname(fileURLToPath(import.meta.url))
const MAIN = join(here, 'main.ts')
const TSX = pathToFileURL(createRequire(import.meta.url).resolve('tsx')).href
const WIN = process.platform === 'win32'
/**
 * How a test runs an entry. --trace-exit: an exit through process.exit prints its stack, so a failure tells the
 * server's own exit from a kill by another process.
 */
const nodeArgs = (entry: string) => ['--trace-exit', '--import', TSX, entry]
/** Cold tsx start-up on Windows takes a few seconds; leave plenty of room. */
const BOOT_MS = 30_000

/**
 * Removes `path`, trying again on EPERM, EBUSY, and ENOTEMPTY. On Windows a killed child's
 * handles (its working folder, its log) close a moment after `kill(pid, 0)` already says it's
 * gone, and Node's own `maxRetries` doesn't retry that EPERM.
 */
const removeWithRetry = async (path: string, opts: { recursive?: boolean } = {}) => {
  for (let tries = 1; ; tries++) {
    try {
      rmSync(path, { ...opts, force: true })
      return
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code ?? ''
      if (tries >= 40 || !['EPERM', 'EBUSY', 'ENOTEMPTY'].includes(code)) throw err
      await new Promise((r) => setTimeout(r, 50))
    }
  }
}

/** Asks the OS for a free port on 127.0.0.1. */
const freePort = (): Promise<number> =>
  new Promise((resolve, reject) => {
    const server = createServer()
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address() as { port: number }
      server.close(() => resolve(port))
    })
  })

/** Resolves with the child's exit code, at once if it already exited. */
const exitOf = (c: ChildProcess): Promise<number | null> =>
  c.exitCode !== null || c.signalCode !== null
    ? Promise.resolve(c.exitCode)
    : new Promise((resolve) => c.once('exit', (code) => resolve(code)))

let tmp: string
let child: ChildProcess | undefined

/** A started process's output so far, and a promise that resolves once all of it is in. */
type Followed = { out: () => string; closed: Promise<void> }
type Booted = Followed & { child: ChildProcess; api: number }

/** Collects both of the child's output streams from now on. */
const follow = (c: ChildProcess): Followed => {
  let text = ''
  c.stdout!.on('data', (d) => (text += String(d)))
  c.stderr!.on('data', (d) => (text += String(d)))
  return { out: () => text, closed: new Promise((resolve) => c.once('close', () => resolve())) }
}

/** On any failure of the running test, prints the entry's process ID and all it wrote. */
const printOnFailure = (c: ChildProcess, f: Followed) =>
  // This runs after the teardown has stopped the process, so it shows the output only.
  onTestFailed(() => console.error(`main.ts (pid ${c.pid}) wrote:\n${f.out()}`))

/** What a failure shows about a process: its ID, how it ended, and all it wrote. */
const report = (c: ChildProcess, f: Followed) => `pid ${c.pid}, exit code ${c.exitCode}, signal ${c.signalCode}. It wrote:\n${f.out()}`

/** Starts main.ts on temp folders and resolves once it logs its listening line. Any later failure prints its output. */
const boot = async (o: { env?: Record<string, string>; ipc?: boolean } = {}): Promise<Booted> => {
  const api = await freePort()
  const web = await freePort()
  const env: NodeJS.ProcessEnv = { ...process.env }
  for (const k of Object.keys(env)) if (k.startsWith('OPENAFLOW_')) delete env[k]
  Object.assign(env, {
    OPENAFLOW_API_PORT: String(api),
    OPENAFLOW_WEB_PORT: String(web),
    OPENAFLOW_CONFIG_DIR: join(tmp, 'cfg'),
    OPENAFLOW_PORTS_DIR: join(tmp, 'ports'),
    OPENAFLOW_CLAUDE_DIR: join(tmp, 'claude'),
    OPENAFLOW_CLAUDE_BIN: join(tmp, 'missing', 'claude'),
    ...o.env,
  })
  const c = spawn(process.execPath, nodeArgs(MAIN), {
    env,
    stdio: o.ipc ? ['ignore', 'pipe', 'pipe', 'ipc'] : ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  })
  child = c // so teardown kills it even if boot fails
  const f = follow(c)
  printOnFailure(c, f)
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`no listening line in ${BOOT_MS} ms:\n${f.out()}`)), BOOT_MS)
    const onData = () => {
      if (f.out().includes(`openaflow API listening on http://127.0.0.1:${api}`)) {
        clearTimeout(timer)
        resolve()
      }
    }
    c.stdout!.on('data', onData)
    c.stderr!.on('data', onData)
    c.once('exit', () => {
      clearTimeout(timer)
      reject(new Error(`exited before listening:\n${f.out()}`))
    })
  })
  return { child: c, api, ...f }
}

/** Expects the process still running. If it exited, the failure names its exit code and holds all its output. */
const expectUp = async (b: Followed & { child: ChildProcess }) => {
  if (b.child.exitCode === null && b.child.signalCode === null) return
  await b.closed
  expect.fail(`the server exited: ${report(b.child, b)}`)
}

beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), 'openaflow-main-'))
})

afterEach(async () => {
  if (child && child.exitCode === null && child.signalCode === null) {
    child.kill()
    await exitOf(child)
  }
  child = undefined
  await removeWithRetry(tmp, { recursive: true })
})

describe('main.ts', () => {
  test('boots with temp folders, writes the token, and serves the board', async () => {
    const b = await boot()
    child = b.child
    const base = `http://127.0.0.1:${b.api}`

    const health = await fetch(`${base}/api/health`)
    expect(health.status).toBe(200)
    expect(await health.json()).toEqual({ ok: true })

    const board = await fetch(`${base}/api/board`)
    expect(board.status).toBe(200)
    const json = (await board.json()) as { repos: unknown[]; generatedAt: unknown }
    expect(json.repos).toEqual([])
    expect(typeof json.generatedAt).toBe('number')

    const file = join(tmp, 'cfg', 'session-token')
    expect(existsSync(file)).toBe(true)
    expect(readFileSync(file).toString().trim()).toHaveLength(43)
  }, 60_000)

  test('guards the action routes', async () => {
    const b = await boot()
    child = b.child
    const url = `http://127.0.0.1:${b.api}/api/actions/merge-preview`
    const headers = { Origin: `http://127.0.0.1:${b.api}`, 'Content-Type': 'application/json' }
    const body = JSON.stringify({ repoId: 'x', number: 1 })

    const noToken = await fetch(url, { method: 'POST', headers, body })
    expect(noToken.status).toBe(403)
    expect(await noToken.json()).toEqual({ error: 'bad token' })

    const token = readFileSync(join(tmp, 'cfg', 'session-token')).toString().trim()
    const ok = await fetch(url, {
      method: 'POST',
      headers: { ...headers, 'X-OpenAFlow-Token': token },
      body,
    })
    expect(ok.status).toBe(404)
    expect(await ok.json()).toEqual({ error: 'not waiting on you' })
  }, 60_000)

  test.skipIf(WIN)('exits 0 on SIGTERM', async () => {
    const b = await boot()
    child = b.child
    // The listening line comes a moment before the signal handlers. An answer means the start has ended.
    expect((await fetch(`http://127.0.0.1:${b.api}/api/health`)).status).toBe(200)
    b.child.kill('SIGTERM')
    expect(await exitOf(b.child)).toBe(0)
  }, 60_000)
})

/** Runs an entry on temp folders with `over` on top, until it exits. */
const runToExit = async (entry: string, over: Record<string, string>): Promise<{ code: number | null; text: string }> => {
  const env: NodeJS.ProcessEnv = { ...process.env }
  for (const k of Object.keys(env)) if (k.startsWith('OPENAFLOW_')) delete env[k]
  Object.assign(env, {
    OPENAFLOW_CONFIG_DIR: join(tmp, 'cfg'),
    OPENAFLOW_PORTS_DIR: join(tmp, 'ports'),
    OPENAFLOW_CLAUDE_DIR: join(tmp, 'claude'),
    OPENAFLOW_CLAUDE_BIN: join(tmp, 'missing', 'claude'),
    ...over,
  })
  const c = spawn(process.execPath, nodeArgs(entry), { env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true })
  child = c
  const f = follow(c)
  printOnFailure(c, f)
  await f.closed
  return { code: c.exitCode, text: f.out() }
}

describe('the dev entry', () => {
  test('the dev API serves no page', async () => {
    const b = await boot()
    child = b.child
    const res = await fetch(`http://127.0.0.1:${b.api}/`)
    expect(res.status).toBe(404)
    expect(await res.text()).not.toContain('<html')
  }, 60_000)

  test('dev has no parent link', async () => {
    // A value production would refuse, and a stop message production would obey.
    const b = await boot({ env: { OPENAFLOW_PARENT_PID: 'abc' }, ipc: true })
    child = b.child
    const messages: unknown[] = []
    b.child.on('message', (m) => messages.push(m))
    b.child.send({ type: 'openaflow:stop' })
    await new Promise((r) => setTimeout(r, 3000))
    await expectUp(b)
    expect((await fetch(`http://127.0.0.1:${b.api}/api/health`)).status).toBe(200)
    expect(messages).toEqual([])
  }, 60_000)

  test('dev ignores a parent that is gone', async () => {
    const gone = spawnSync(process.execPath, ['-e', '0'], { windowsHide: true }).pid
    const b = await boot({ env: { OPENAFLOW_PARENT_PID: String(gone) } })
    child = b.child
    await new Promise((r) => setTimeout(r, 3000))
    await expectUp(b)
    expect((await fetch(`http://127.0.0.1:${b.api}/api/health`)).status).toBe(200)
  }, 60_000)

  test('a bad port stops the dev server', async () => {
    const { code, text } = await runToExit(MAIN, { OPENAFLOW_API_PORT: 'abc' })
    expect(code).toBe(1)
    expect(text).toContain('openaflow: OPENAFLOW_API_PORT')
    expect(text).not.toContain('listening')
    // The exit trace: the tests' entries print one for each exit through process.exit.
    expect(text).toContain('Exited the environment with code 1')
  }, 60_000)
})

describe('the up check', () => {
  test('a process that exited fails it, with its exit code and its output', async () => {
    const c = spawn(process.execPath, ['-e', "console.log('last words'); process.exitCode = 3"], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true })
    child = c
    const f = follow(c)
    await f.closed
    await expect(expectUp({ child: c, ...f })).rejects.toThrow(/exit code 3, signal null\. It wrote:\n[\s\S]*last words/)
  }, 60_000)
})

describe('the production entry', () => {
  // No web build sits beside the source file, so the entry stops and names its own folder.
  test('with no web folder beside it, it stops naming the folder', async () => {
    const { code, text } = await runToExit(join(here, 'main-production.ts'), { OPENAFLOW_API_PORT: String(await freePort()) })
    expect(code).toBe(1)
    expect(text).toContain('openaflow: ')
    expect(text).toContain(join(here, 'web'))
    expect(text).not.toContain('listening')
  }, 60_000)
})
