import { spawn, spawnSync, type ChildProcess } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, type Server } from 'node:net'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterAll, beforeAll, describe, expect, test as base } from 'vitest'
import { writeAppSession } from '@openaflow/model/testing'
import { bundleApp } from '../scripts/bundle-app.ts'
import { cleanupInTime } from './cleanup-limit.ts'
import { alive, leftRunning, stopOwned } from './owned-pids.ts'

// The real bundle, with a fake `gh` and temp folders for everything. Never a real claude, a real repo, or the real config.
// Teardown ends each helper-started server that still runs and is still ours: its command line names the bundle's folder.

const WIN = process.platform === 'win32'
const RUN_MS = 90_000
const BOOT_MS = 30_000
const SHA = 'a'.repeat(40)
const STOP = { type: 'openaflow:stop' }
const META = /<meta name="openaflow-token" content="([^"]+)"/
const SYS32 = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32')
const OWNER = 'auto-continue-owner.json'

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

const removeWithRetry = async (path: string) => {
  for (let tries = 1; ; tries++) {
    try {
      rmSync(path, { recursive: true, force: true })
      return
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code ?? ''
      if (tries >= 40 || !['EPERM', 'EBUSY', 'ENOTEMPTY'].includes(code)) throw err
      await sleep(50)
    }
  }
}

const tempDir = (name: string) => realpathSync.native(mkdtempSync(join(tmpdir(), `openaflow-${name}-`)))

const holdPort = (): Promise<Server> =>
  new Promise((resolve, reject) => {
    const server = createServer()
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => resolve(server))
  })
const portOf = (server: Server) => (server.address() as { port: number }).port
const closeServer = (server: Server) => new Promise<void>((resolve) => server.close(() => resolve()))
const given = new Set<number>()
/** A free port that no other call here got: a server takes its port a moment later, and tests run at the same time. */
const freePort = async (): Promise<number> => {
  const server = await holdPort()
  const port = portOf(server)
  await closeServer(server)
  if (given.has(port)) return freePort()
  given.add(port)
  return port
}


/** Polls until `ok` holds. On a timeout, throws with `what` and the extra text. */
const until = async (what: string, ok: () => boolean | Promise<boolean>, ms = BOOT_MS, extra: () => string = () => '') => {
  const end = Date.now() + ms
  for (;;) {
    if (await ok()) return
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}\n${extra()}`)
    await sleep(100)
  }
}

const exitOf = (c: ChildProcess): Promise<number | null> =>
  c.exitCode !== null || c.signalCode !== null ? Promise.resolve(c.exitCode) : new Promise((resolve) => c.once('exit', (code) => resolve(code)))

const plan = (rows: string[]) => ['# Plan: alpha', '', '_Generated: 2026-11-01 · Status: active_', '', '## Sprint sequence', '', '| Sprint | Goal | Status | Depends on |', '|---|---|---|---|', ...rows, ''].join('\n')
const sprint = (row: string) =>
  ['# Sprint: one', '', '_From plan: pod-docs/plans/alpha.md · Slug: one · Status: active · Generated: 2026-11-01_', '', '## Status board', '', '| Wave | Slice | Title | Branch | PR | Status | Confidence | Depends on |', '|---|---|---|---|---|---|---|---|', row, ''].join('\n')

/**
 * A fake `gh pr`, for a `gh.exe` that is a copy of node: started in the repo folder, node runs that folder's `pr.js`. Its
 * `merge` writes `merging`, waits for `go-on`, and then the PR reads merged. `dir` holds the three files.
 */
const fakePr = (dir: string) => `
const { existsSync, writeFileSync } = require('node:fs')
const at = (name) => ${JSON.stringify(dir)} + '/' + name
const op = process.argv[2]
if (op === 'list') console.log('[]')
if (op === 'view') console.log(JSON.stringify({ number: 7, state: existsSync(at('merged')) ? 'MERGED' : 'OPEN', url: 'https://github.com/o/r/pull/7', title: 'Wave 1', headRefOid: '${SHA}', mergeable: 'MERGEABLE', mergeStateStatus: 'CLEAN', statusCheckRollup: [], autoMergeRequest: null }))
if (op === 'merge') {
  writeFileSync(at('merging'), '')
  const poll = setInterval(() => {
    if (!existsSync(at('go-on'))) return
    writeFileSync(at('merged'), '')
    clearInterval(poll)
  }, 50)
}
`

describe.runIf(WIN)('the bundle stops cleanly', () => {
  let built: string
  let root: string

  beforeAll(async () => {
    root = tempDir('clean-stop')
    const web = join(root, 'web-dist')
    mkdirSync(web)
    writeFileSync(join(web, 'index.html'), '<!doctype html><html><head><title>fake board</title></head><body></body></html>')
    // The fake `gh.exe` is node itself, so one copy serves every test.
    copyFileSync(process.execPath, join(root, 'gh.exe'))
    built = join(root, 'out', 'server.mjs')
    // Electron's `parentPort` over the IPC channel, so the server has a terminal host, as the desktop's has: only then does
    // it take the owner file. The host answers nothing, and its messages stay out of the test's.
    writeFileSync(
      join(root, 'desktop.mjs'),
      `process.parentPort = {
  on: (event, fn) => process.on(event, (data) => fn({ data })),
  postMessage: (m) => m.type !== 'openaflow:terminal' && process.send(m),
}
`,
    )
    await bundleApp({ webDist: web, outDir: join(root, 'out') })
  }, RUN_MS)

  /** Every test's temp folder name, and the bundle's: no process may still hold one once the file ends. */
  const tokens: string[] = []

  afterAll(async () => {
    try {
      expect(await leftRunning([...tokens, basename(root)])).toEqual([])
    } finally {
      await removeWithRetry(root)
    }
  })

  /**
   * One test's own temp folders, processes, and helpers. Tests run at the same time, so no two share any of it: only
   * the bundle is shared, and nothing writes to it.
   */
  const makeWorld = () => {
    const tmp = tempDir('clean-stop-run')
    tokens.push(basename(tmp))
    const cfg = join(tmp, 'cfg')
    const repo = join(tmp, 'repos', 'alpha-repo')
    const ghDir = join(tmp, 'gh')
    const children: ChildProcess[] = []
    const otherPids: number[] = []
    mkdirSync(cfg)
    mkdirSync(join(tmp, 'ports'))
    mkdirSync(join(tmp, 'bin'))
    mkdirSync(ghDir)
    // Files that exist, so all three read found. Nothing here reaches this machine's real tools.
    for (const name of ['git.exe', 'claude.exe']) writeFileSync(join(tmp, 'bin', name), '')
    writeFileSync(join(cfg, 'tool-paths.json'), JSON.stringify({ git: join(tmp, 'bin', 'git.exe'), gh: join(root, 'gh.exe') }))

    const ownerFile = () => join(cfg, OWNER)

    /** A registered repo whose wave 1 waits on you to merge PR #7. */
    const writeFixture = () => {
      mkdirSync(join(repo, 'pod-docs', 'plans'), { recursive: true })
      mkdirSync(join(repo, 'pod-docs', 'sprints'), { recursive: true })
      writeFileSync(join(repo, 'pod-docs', 'README.md'), '# pod docs\n\npod docs: 2\n')
      writeFileSync(join(repo, 'pod-docs', 'handoff-queue.md'), '# Handoff Queue\n')
      writeFileSync(join(repo, 'pod-docs', 'sprints', 'one.md'), sprint('| 1 | A1 | a | one-A1 | [#7](https://github.com/o/r/pull/7) | pushed | high | — |'))
      writeFileSync(join(repo, 'pod-docs', 'plans', 'alpha.md'), plan(['| one | goal | active | — |']))
      writeFileSync(join(repo, 'auth.js'), '')
      writeFileSync(join(repo, 'pr.js'), fakePr(ghDir))
      writeFileSync(join(cfg, 'config.json'), JSON.stringify({ version: 1, repos: [{ path: repo }] }))
      writeAppSession(cfg, repo, ['alpha'])
    }

    /** Lets the fake `gh pr merge` end. */
    const endMerge = () => writeFileSync(join(ghDir, 'go-on'), '')

    /** Merges PR #7 through the route, and comes back once `gh` runs. `answer` is the route's, after `endMerge`. */
    const startMerge = async (base: string, token: string, out?: () => string) => {
      const headers = { Origin: base, 'Content-Type': 'application/json', 'X-OpenAFlow-Token': token }
      type Seen = { gh: string; repos: { id: string }[] }
      let board: Seen | undefined
      await until('gh on the Board', async () => {
        board = (await (await fetch(`${base}/api/board`, { headers })).json()) as Seen
        return board.gh === 'ok' && board.repos.length === 1
      }, BOOT_MS, out)
      const answer = fetch(`${base}/api/actions/merge`, { method: 'POST', headers, body: JSON.stringify({ repoId: board!.repos[0]!.id, number: 7, headSha: SHA }) }).then(async (res) => (await res.json()) as unknown)
      // Handled here too, so a server that dies fails the test's own wait and not the whole file.
      let refused = ''
      answer.then((a) => (refused = JSON.stringify(a)), (err: unknown) => (refused = String(err)))
      await until('gh to merge', () => existsSync(join(ghDir, 'merging')), 30_000, () => refused)
      return { answer }
    }

    /** The bundle's env: a stripped Path, and tool-paths.json naming fakes. */
    const bundleEnv = (port: number, over: Record<string, string> = {}): NodeJS.ProcessEnv => {
      const env: NodeJS.ProcessEnv = {}
      for (const [k, v] of Object.entries(process.env)) {
        if (!k.startsWith('OPENAFLOW_') && !k.toUpperCase().startsWith('CLAUDE') && !['PATH', 'NODE_PATH'].includes(k.toUpperCase())) env[k] = v
      }
      return {
        ...env,
        Path: SYS32,
        OPENAFLOW_API_PORT: String(port),
        OPENAFLOW_CONFIG_DIR: cfg,
        OPENAFLOW_PORTS_DIR: join(tmp, 'ports'),
        OPENAFLOW_CLAUDE_DIR: join(tmp, 'claude'),
        OPENAFLOW_CLAUDE_BIN: join(tmp, 'bin', 'claude.exe'),
        ...over,
      }
    }

    type Run = { c: ChildProcess; port: number; base: string; out(): string; messages: unknown[] }

    /** Starts the bundle, as the desktop's server unless `ipc` is false. Doesn't wait for it. */
    const startBundle = async (o: { port?: number; env?: Record<string, string>; ipc?: boolean } = {}): Promise<Run> => {
      const port = o.port ?? (await freePort())
      const stdio = o.ipc === false ? (['ignore', 'pipe', 'pipe'] as const) : (['ignore', 'pipe', 'pipe', 'ipc'] as const)
      const desktop = o.ipc === false ? [] : ['--import', pathToFileURL(join(root, 'desktop.mjs')).href]
      const env = bundleEnv(port, { ...(o.ipc === false ? {} : { OPENAFLOW_TERMINALS: '1' }), ...o.env })
      const c = spawn(process.execPath, [...desktop, built], { cwd: tmp, env, stdio: [...stdio], windowsHide: true })
      children.push(c)
      let text = ''
      c.stdout!.on('data', (d) => (text += String(d)))
      c.stderr!.on('data', (d) => (text += String(d)))
      const messages: unknown[] = []
      if (o.ipc !== false) c.on('message', (m) => messages.push(m))
      return { c, port, base: `http://127.0.0.1:${port}`, out: () => text, messages }
    }

    const listening = (r: Run) => until(`the listening line on ${r.port}`, () => r.out().includes(`openaflow API listening on http://127.0.0.1:${r.port}`), BOOT_MS, r.out)

    const running = async (o: Parameters<typeof startBundle>[0] = {}) => {
      const r = await startBundle(o)
      await listening(r)
      return r
    }

    const healthy = async (base: string) => {
      const res = await fetch(`${base}/api/health`)
      return res.status === 200 && ((await res.json()) as { ok: boolean }).ok
    }

    /** The token from the ready message: with a parent link, the page holds none and the Board needs it. */
    const readyToken = (r: Run): string => {
      const ready = r.messages.find((m) => (m as { type?: unknown }).type === 'openaflow:ready') as { token?: string } | undefined
      return ready?.token ?? ''
    }

    const actionLog = () => {
      const file = join(cfg, 'actions.jsonl')
      return existsSync(file) ? readFileSync(file, 'utf8') : ''
    }

    /**
     * Starts a helper parent: `watch` spawns the bundle with piped output and the helper's own process ID; `plain`
     * spawns it with no variable and exits. Both detach it: on Windows, libuv puts a plain child in a job that ends
     * it with its parent, so a Node parent's death would end the server before any of its code ran.
     */
    const startHelper = (mode: 'watch' | 'plain', port: number) => {
      const helper = join(tmp, 'helper.mjs')
      const serverPidFile = join(tmp, 'server.pid')
      writeFileSync(
        helper,
        [
          "import { spawn } from 'node:child_process'",
          "import { writeFileSync } from 'node:fs'",
          'const [server, mode, pidFile] = process.argv.slice(2)',
          "const env = { ...process.env, ...(mode === 'watch' ? { OPENAFLOW_PARENT_PID: String(process.pid) } : {}) }",
          "const c = mode === 'watch' ? spawn(process.execPath, [server], { env, detached: true, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true }) : spawn(process.execPath, [server], { env, detached: true, stdio: 'ignore', windowsHide: true })",
          'writeFileSync(pidFile, String(c.pid))',
          "if (mode === 'watch') setInterval(() => {}, 1000)",
          'else { c.unref(); process.exit(0) }',
          '',
        ].join('\n'),
      )
      const c = spawn(process.execPath, [helper, built, mode, serverPidFile], { cwd: tmp, env: bundleEnv(port), stdio: 'ignore', windowsHide: true })
      children.push(c)
      return { c, serverPid: async () => {
        await until('the server process ID', () => existsSync(serverPidFile) && readFileSync(serverPidFile, 'utf8') !== '')
        const pid = Number(readFileSync(serverPidFile, 'utf8'))
        otherPids.push(pid)
        return pid
      } }
    }

    /**
     * The cleanup: ends what this test started and still runs, and waits for it to end. A child through its handle, and
     * only while it runs. A helper's server by its recorded ID, and only while its command line is still ours:
     * once it ends, Windows can give its ID to another program (`owned-pids.ts`).
     */
    const stopTestProcesses = async () => {
      endMerge()
      for (const c of children) {
        if (c.exitCode === null && c.signalCode === null) {
          c.kill()
          await exitOf(c)
        }
      }
      await stopOwned(otherPids, basename(root), { ms: 10_000 })
    }

    const remove = async () => {
      try {
        await stopTestProcesses()
      } finally {
        await removeWithRetry(tmp)
      }
    }

    return { cfg, otherPids, ownerFile, writeFixture, startMerge, endMerge, startBundle, running, healthy, readyToken, actionLog, startHelper, stopTestProcesses, remove }
  }

  /** Each test gets its own world. A failed test's processes and folders are cleaned too. */
  const test = base.extend<{ world: ReturnType<typeof makeWorld> }>({
    // oxlint-disable-next-line no-empty-pattern -- Vitest reads which fixtures this one needs from the pattern.
    world: async ({}, use) => {
      const world = makeWorld()
      try {
        await use(world)
      } finally {
        await cleanupInTime(world.remove)
      }
    },
  })

  // A helper's server ended, and Windows gave its ID to another program. A stand-in this test holds plays that program.
  test("the cleanup leaves alone a program that took a server's ID", async ({ world: { otherPids, stopTestProcesses } }) => {
    const other = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore', windowsHide: true })
    try {
      await until('the stand-in', () => alive(other.pid!))
      otherPids.push(other.pid!)
      await stopTestProcesses()
      const end = await Promise.race([exitOf(other).then((code) => `exit ${code}, signal ${other.signalCode}`), sleep(250).then(() => 'running')])
      expect(end).toBe('running')
    } finally {
      other.kill()
      await exitOf(other)
    }
  })

  // The rest run at the same time, five at once (Vitest's `maxConcurrency`).
  test.concurrent(
    'a dead parent stops the server, after a running merge has ended',
    async ({ world: { writeFixture, startMerge, endMerge, healthy, actionLog, startHelper } }) => {
      writeFixture()
      const port = await freePort()
      const helper = startHelper('watch', port)
      const server = await helper.serverPid()
      const base = `http://127.0.0.1:${port}`
      await until('health', async () => healthy(base).catch(() => false))
      const page = await (await fetch(`${base}/`)).text()
      const token = META.exec(page)![1]!

      // The merge still runs when the parent dies, so the drain has something to wait for, and it writes its "waiting"
      // line into the dead pipe.
      const { answer } = await startMerge(base, token)
      helper.c.kill()
      await exitOf(helper.c)
      // The 2 s poll, with room for a busy machine. It takes no new request, and it waits for the merge.
      await until('the server to stop', async () => !(await healthy(base).catch(() => false)), 30_000)
      expect(alive(server)).toBe(true)
      endMerge()
      expect(await answer).toMatchObject({ outcome: 'merged', logged: true })
      await until('the server to exit', () => !alive(server), 30_000)
      expect(actionLog()).toContain('"result":"merged"')
    },
    RUN_MS,
  )

  test.concurrent(
    'one auto-continue owner',
    async ({ world: { cfg, ownerFile, running, healthy } }) => {
      const first = await running()
      const second = await running()
      // The line follows the listening line.
      await until("the holder's line", () => second.out().includes(`process ${first.c.pid}`), BOOT_MS, second.out)
      expect(second.out()).toContain(cfg)
      expect(first.out()).not.toContain(String(second.c.pid))
      expect(await healthy(second.base)).toBe(true)
      expect(JSON.parse(readFileSync(ownerFile(), 'utf8'))).toMatchObject({ pid: first.c.pid })
    },
    RUN_MS,
  )

  test.concurrent(
    'the second stays off until restart',
    async ({ world: { ownerFile, running, healthy } }) => {
      const first = await running()
      const second = await running()
      await until("the holder's line", () => second.out().includes(`process ${first.c.pid}`), BOOT_MS, second.out)

      first.c.send(STOP)
      expect(await exitOf(first.c)).toBe(0)
      expect(existsSync(ownerFile())).toBe(false)

      // No owner runs now. The second looked only at its start.
      await sleep(3_000)
      expect(existsSync(ownerFile())).toBe(false)
      expect(await healthy(second.base)).toBe(true)

      second.c.send(STOP)
      expect(await exitOf(second.c)).toBe(0)

      const third = await running()
      await until('the owner file', () => existsSync(ownerFile()), BOOT_MS, third.out)
      expect(JSON.parse(readFileSync(ownerFile(), 'utf8'))).toMatchObject({ pid: third.c.pid })
    },
    RUN_MS,
  )

  test.concurrent(
    'a plain start has no watch',
    async ({ world: { healthy, startHelper } }) => {
      const port = await freePort()
      const helper = startHelper('plain', port)
      const server = await helper.serverPid()
      expect(await exitOf(helper.c)).toBe(0)
      const base = `http://127.0.0.1:${port}`
      await until('health', async () => healthy(base).catch(() => false))
      // Past two polls of a watch (2 s apart, `PARENT_POLL_MS`), if one had started.
      await sleep(5000)
      expect(alive(server)).toBe(true)
      expect(await healthy(base)).toBe(true)
    },
    RUN_MS,
  )

  test.concurrent(
    'stops by message',
    async ({ world: { ownerFile, running, healthy } }) => {
      const r = await running()
      await until('the ready message', () => r.messages.length > 0, BOOT_MS, r.out)
      const line = /openaflow API listening on http:\/\/127\.0\.0\.1:(\d+)/.exec(r.out())
      expect(r.messages).toEqual([{ type: 'openaflow:ready', port: Number(line![1]), token: expect.stringMatching(/^[A-Za-z0-9_-]{43}$/) }])
      expect(JSON.parse(readFileSync(ownerFile(), 'utf8'))).toMatchObject({ pid: r.c.pid })

      // Anything else is ignored.
      for (const m of ['stop', { type: 'other' }, { type: 'openaflow:stop', extra: 1 }]) r.c.send(m)
      await sleep(500)
      expect(await healthy(r.base)).toBe(true)

      r.c.send(STOP)
      expect(await exitOf(r.c)).toBe(0)
      expect(existsSync(ownerFile())).toBe(false)
      expect(r.messages).toHaveLength(1)
    },
    RUN_MS,
  )

  test.concurrent(
    'a stop sent during the start runs once the start ends',
    async ({ world: { startBundle } }) => {
      const r = await startBundle()
      r.c.send(STOP)
      expect(await exitOf(r.c)).toBe(0)
      expect(r.out()).toContain('openaflow API listening')
      expect(r.messages).toHaveLength(1)
    },
    RUN_MS,
  )

  test.concurrent(
    'a failed start exits 1 with no ready message',
    async ({ world: { ownerFile, startBundle } }) => {
      const busy = await holdPort()
      try {
        const r = await startBundle({ port: portOf(busy) })
        expect(await exitOf(r.c)).toBe(1)
        expect(r.messages).toEqual([])
        expect(existsSync(ownerFile())).toBe(false)
      } finally {
        await closeServer(busy)
      }
    },
    RUN_MS,
  )

  test.concurrent(
    'a stop waits for a running merge',
    async ({ world: { ownerFile, writeFixture, startMerge, endMerge, running, actionLog, readyToken } }) => {
      writeFixture()
      const r = await running()
      await until('the ready message', () => readyToken(r) !== '', BOOT_MS, r.out)
      const { answer } = await startMerge(r.base, readyToken(r), r.out)

      r.c.send(STOP)
      await until('the drain', () => r.out().includes('waiting for 1 action'), BOOT_MS, r.out)
      expect(r.c.exitCode).toBeNull()
      endMerge()
      // This process is busy until the server is gone, so it reads the answer only then. On Windows, a process that ends
      // with an open socket resets it, and the bytes that nobody read yet are lost.
      const pause = new Int32Array(new SharedArrayBuffer(4))
      for (const end = Date.now() + 20_000; alive(r.c.pid!) && Date.now() < end; ) Atomics.wait(pause, 0, 0, 20)
      expect(alive(r.c.pid!)).toBe(false)
      expect(await answer).toMatchObject({ outcome: 'merged', logged: true })
      expect(await exitOf(r.c)).toBe(0)
      expect(actionLog()).toContain('"result":"merged"')
      expect(existsSync(ownerFile())).toBe(false)
    },
    RUN_MS,
  )

  test.concurrent(
    'a parent gone at start',
    async ({ world: { ownerFile, startBundle } }) => {
      const gone = spawnSync(process.execPath, ['-e', '0'], { windowsHide: true }).pid
      const r = await startBundle({ ipc: false, env: { OPENAFLOW_PARENT_PID: String(gone) } })
      expect(await exitOf(r.c)).toBe(0)
      expect(r.out()).toContain('openaflow API listening')
      expect(existsSync(ownerFile())).toBe(false)

      const bad = await startBundle({ ipc: false, env: { OPENAFLOW_PARENT_PID: 'abc' } })
      await new Promise((resolve) => bad.c.once('close', resolve))
      expect(bad.c.exitCode).toBe(1)
      expect(bad.out()).toContain('OPENAFLOW_PARENT_PID')
      expect(bad.out()).not.toContain('listening')
    },
    RUN_MS,
  )
})
