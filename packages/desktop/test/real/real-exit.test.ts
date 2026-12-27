import { spawn, spawnSync, type ChildProcess } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'vitest'
import { ownedPids, stopOwned, tempToken } from '@openaflow/server/testing'
import { bundleDesktop } from '../../scripts/bundle-desktop.ts'

// The real exit proof: Electron's own exe and the real server bundle. Temp folders only. Every kill here is one process this test still owns: never
// a tree, and never a name. A process it started ends through its handle, while it runs. One it knows by ID only ends
// only while its command line holds a folder name of this test's: a probe's server has its `--user-data-dir` in the test's own folder. `pnpm test:electron` runs this after `pnpm build`.

const here = dirname(fileURLToPath(import.meta.url))
const DESKTOP = join(here, '..', '..')
const SERVER_BUNDLE = join(DESKTOP, '..', 'server', 'dist', 'app', 'server.mjs')
const SYS32 = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32')
const RUN_MS = 180_000
const BOOT_MS = 60_000
const OWNER = 'auto-continue-owner.json'

type Status = {
  mainPid: number
  servers: number[]
  readyPorts: number[]
  readyTokens: (string | null)[]
  failed?: string
  showWindow: number
  lockLost?: boolean
  reporter?: { execPath: string; parentPort: boolean; runAsNode: string | null }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

const alive = (pid: number) => {
  try {
    process.kill(pid, 0)
    return true
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === 'EPERM'
  }
}

/** `taskkill /F` on one process, with no `/T`: it never reaches a child. The caller checks that the process is ours. */
const taskkill = (pid: number) => {
  const r = spawnSync(join(SYS32, 'taskkill.exe'), ['/F', '/PID', String(pid)], { encoding: 'utf8', windowsHide: true })
  expect(r.status, `${r.stdout}${r.stderr}`).toBe(0)
}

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

const freePort = (): Promise<number> =>
  new Promise((resolve, reject) => {
    const server = createServer()
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address() as { port: number }
      server.close(() => resolve(port))
    })
  })

/** Chromium's helpers let go of the data folder a moment after the main process ends. */
const removeWithRetry = async (path: string) => {
  for (let tries = 1; ; tries++) {
    try {
      rmSync(path, { recursive: true, force: true })
      return
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code ?? ''
      if (tries >= 200 || !['EPERM', 'EBUSY', 'ENOTEMPTY'].includes(code)) throw err
      await sleep(50)
    }
  }
}

const tempDir = (name: string) => realpathSync.native(mkdtempSync(join(tmpdir(), `openaflow-${name}-`)))

describe.runIf(process.env.OPENAFLOW_REAL_ELECTRON === '1' && process.platform === 'win32')('the real exit', () => {
  let root: string
  let exe: string
  let probe: string
  let bin: string

  beforeAll(async () => {
    if (!existsSync(SERVER_BUNDLE)) throw new Error(`no server bundle at ${SERVER_BUNDLE}: run pnpm build first`)
    // Resolved here and only here: under Node, the package downloads its binary when it's loaded.
    exe = createRequire(join(DESKTOP, 'package.json'))('electron') as string
    root = tempDir('real-exit')
    probe = join(root, 'probe.cjs')
    await bundleDesktop({ entry: join(DESKTOP, 'test', 'probe-main.ts'), outfile: probe })
    // Files that exist, so all three tools read found. Nothing here starts them.
    bin = join(root, 'bin')
    mkdirSync(bin)
    for (const name of ['git.exe', 'gh.exe', 'claude.exe']) writeFileSync(join(bin, name), '')
  }, RUN_MS)

  afterAll(async () => {
    if (root) await removeWithRetry(root)
  })

  let tmp: string
  let cfg: string
  let port: number
  let children: ChildProcess[]
  /** The probes' servers, by ID: the probe reports them, and the test holds no handle. */
  let recorded: number[]

  const ownerFile = () => join(cfg, OWNER)
  const ownerText = () => (existsSync(ownerFile()) ? readFileSync(ownerFile(), 'utf8') : '(no file)')
  const ownerPid = (): unknown => {
    try {
      return (JSON.parse(readFileSync(ownerFile(), 'utf8')) as { pid?: unknown }).pid
    } catch {
      return undefined // missing, or caught mid-write: read again
    }
  }

  const baseEnv = (): NodeJS.ProcessEnv => {
    const env: NodeJS.ProcessEnv = {}
    for (const [k, v] of Object.entries(process.env)) {
      const u = k.toUpperCase()
      if (!u.startsWith('OPENAFLOW_') && !u.startsWith('CLAUDE') && !u.startsWith('ELECTRON_') && !['PATH', 'NODE_PATH', 'NODE_OPTIONS'].includes(u) && !u.startsWith('VITEST')) env[k] = v
    }
    return {
      ...env,
      Path: SYS32,
      OPENAFLOW_API_PORT: String(port),
      OPENAFLOW_CONFIG_DIR: cfg,
      OPENAFLOW_PORTS_DIR: join(tmp, 'ports'),
      OPENAFLOW_CLAUDE_DIR: join(tmp, 'claude'),
      OPENAFLOW_CLAUDE_BIN: join(bin, 'claude.exe'),
    }
  }

  type Shell = { c: ChildProcess; statusFile: string; quitFile: string; out(): string; status(): Status | undefined }

  /** Starts Electron's exe itself, so `c.pid` is the main process and not a launcher's. */
  const startProbe = (name: string, over: Record<string, string> = {}): Shell => {
    const statusFile = join(tmp, `${name}-status.json`)
    const quitFile = join(tmp, `${name}-quit`)
    const c = spawn(exe, [probe], {
      cwd: tmp,
      env: {
        ...baseEnv(),
        OPENAFLOW_DESKTOP_DATA_DIR: join(tmp, 'shell'),
        OPENAFLOW_PROBE_APP_PATH: DESKTOP,
        OPENAFLOW_PROBE_STATUS: statusFile,
        OPENAFLOW_PROBE_QUIT: quitFile,
        ...over,
      },
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    })
    children.push(c)
    let text = ''
    c.stdout!.on('data', (d) => (text += String(d)))
    c.stderr!.on('data', (d) => (text += String(d)))
    return {
      c,
      statusFile,
      quitFile,
      out: () => text,
      status: () => {
        try {
          const s = JSON.parse(readFileSync(statusFile, 'utf8')) as Status
          for (const pid of s.servers) if (!recorded.includes(pid)) recorded.push(pid)
          return s
        } catch {
          return undefined // not written yet, or caught during a write
        }
      },
    }
  }

  const readyCount = (s: Shell) => s.status()?.readyPorts.length ?? 0
  const details = (s: Shell) => () => `status: ${JSON.stringify(s.status())}\noutput: ${s.out()}`
  const waitReady = async (s: Shell, count = 1) => {
    await until(`ready ${count}`, () => readyCount(s) >= count, BOOT_MS, details(s))
    return s.status()!
  }

  const base = () => `http://127.0.0.1:${port}`

  beforeEach(async () => {
    tmp = tempDir('real-exit-run')
    cfg = join(tmp, 'cfg')
    mkdirSync(cfg)
    mkdirSync(join(tmp, 'ports'))
    children = []
    recorded = []
    port = await freePort()
    writeFileSync(join(cfg, 'tool-paths.json'), JSON.stringify({ git: join(bin, 'git.exe'), gh: join(bin, 'gh.exe') }))
  })

  /** A probe's main, through its handle while it runs. */
  const taskkillMain = (s: Shell) => {
    expect(s.c.exitCode ?? s.c.signalCode, 'the probe still runs').toBeNull()
    taskkill(s.c.pid!)
  }
  /** A probe's server, only while it runs and is still this test's. */
  const taskkillServer = (pid: number) => {
    expect(ownedPids([pid], tempToken(tmp)), `server ${pid} runs and is this test's`).toEqual([pid])
    taskkill(pid)
  }

  afterEach(async () => {
    for (const c of children) if (c.exitCode === null && c.signalCode === null) c.kill()
    await stopOwned(recorded, tempToken(tmp), { ms: 15_000 })
    await Promise.all(children.map(exitOf))
    await removeWithRetry(tmp)
  })

  test(
    'real parentPort carries ready',
    async () => {
      const reporter = join(tmp, 'reporter.mjs')
      writeFileSync(
        reporter,
        'process.parentPort?.postMessage({ execPath: process.execPath, parentPort: Boolean(process.parentPort), runAsNode: process.env.ELECTRON_RUN_AS_NODE ?? null })\n' +
          'setTimeout(() => process.exit(0), 200)\n',
      )
      const s = startProbe('main', { OPENAFLOW_PROBE_REPORTER: reporter })
      const status = await waitReady(s)
      await until('the reporter', () => s.status()?.reporter !== undefined, BOOT_MS, details(s))

      const seen = s.status()!.reporter!
      expect(realpathSync.native(seen.execPath)).toBe(realpathSync.native(exe))
      expect(seen.parentPort).toBe(true)
      expect(seen.runAsNode).toBeNull()

      expect(status.mainPid).toBe(s.c.pid)
      expect(status.readyPorts).toEqual([port])
      expect(s.out()).toContain(`openaflow API listening on http://127.0.0.1:${port}`)
      expect(await (await fetch(`${base()}/api/health`)).json()).toEqual({ ok: true })
      expect(JSON.parse(readFileSync(ownerFile(), 'utf8'))).toMatchObject({ pid: status.servers[0] })
    },
    RUN_MS,
  )

  test(
    'a normal quit stops the server',
    async () => {
      const s = startProbe('main')
      const status = await waitReady(s)
      const server = status.servers[0]!

      const askedAt = Date.now()
      writeFileSync(s.quitFile, 'quit')
      expect(await exitOf(s.c)).toBe(0)
      await until('the server to end', () => !alive(server), 30_000)
      expect(Date.now() - askedAt).toBeLessThanOrEqual(30_000)

      expect(existsSync(ownerFile())).toBe(false)
      expect(s.status()!.failed).toBeUndefined()
    },
    RUN_MS,
  )

  test(
    'a killed main process leaves no server',
    async () => {
      const s = startProbe('main')
      const status = await waitReady(s)
      const server = status.servers[0]!

      taskkillMain(s)
      await exitOf(s.c)
      await until('the server to end', () => !alive(server), 15_000)
      console.info(
        `openaflow proof: owner file after a killed main process: ${existsSync(ownerFile()) ? 'left behind' : 'removed'} (old server pid ${server}, file: ${ownerText()})`,
      )

      // With either outcome, the next start owns auto-continue.
      const nextPort = await freePort()
      // A server takes the file only with a terminal host, so this one gets Electron's `parentPort` over its IPC channel.
      const desktop = join(tmp, 'desktop.mjs')
      writeFileSync(desktop, `process.parentPort = {
  on: (event, fn) => process.on(event, (data) => fn({ data })),
  postMessage: (m) => m.type !== 'openaflow:terminal' && process.send(m),
}
`)
      const next = spawn(process.execPath, ['--import', pathToFileURL(desktop).href, SERVER_BUNDLE], {
        cwd: tmp,
        env: { ...baseEnv(), OPENAFLOW_API_PORT: String(nextPort), OPENAFLOW_TERMINALS: '1' },
        stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
        windowsHide: true,
      })
      children.push(next)
      let text = ''
      next.stdout!.on('data', (d) => (text += String(d)))
      next.stderr!.on('data', (d) => (text += String(d)))
      await until('the next start', () => text.includes(`openaflow API listening on http://127.0.0.1:${nextPort}`), BOOT_MS, () => text)
      // The server logs "listening" before it takes the owner file, and a killed main can leave the old file in place, so the file's existence proves nothing: wait for its holder to be `next`.
      await until('the owner file to name the next start', () => ownerPid() === next.pid, 10_000, () => `owner file (old server pid ${server}, next pid ${next.pid}): ${ownerText()}\n${text}`)
      expect(JSON.parse(readFileSync(ownerFile(), 'utf8'))).toMatchObject({ pid: next.pid })
      expect(text).not.toContain("won't auto-continue")

      next.send({ type: 'openaflow:stop' })
      expect(await exitOf(next)).toBe(0)
    },
    RUN_MS,
  )

  test(
    'a killed server restarts once, then fails',
    async () => {
      const s = startProbe('main')
      const first = await waitReady(s)

      taskkillServer(first.servers[0]!)
      const second = await (async () => {
        await until('a new ready', () => readyCount(s) >= 2, 30_000, details(s))
        return s.status()!
      })()
      expect(second.servers).toHaveLength(2)
      expect(second.servers[1]).not.toBe(first.servers[0])
      expect(second.readyPorts[1]).toBe(port)
      expect(s.status()!.failed).toBeUndefined()

      taskkillServer(second.servers[1]!)
      await until('the failed report', () => s.status()?.failed !== undefined, 30_000, details(s))
      expect(await exitOf(s.c)).toBe(0)
      await sleep(2000)

      const last = s.status()!
      expect(last.servers).toHaveLength(2)
      for (const pid of last.servers) expect(alive(pid)).toBe(false)
    },
    RUN_MS,
  )

  test(
    'a second launch starts no server',
    async () => {
      const s = startProbe('main')
      const status = await waitReady(s)

      const second = startProbe('second')
      const code = await Promise.race([exitOf(second.c), sleep(15_000).then(() => 'still running' as const)])
      expect(code).toBe(0)
      expect(second.status()?.lockLost).toBe(true)
      expect(second.status()?.servers).toEqual([])

      await until('the first to hear the second launch', () => s.status()?.showWindow === 1, 10_000, details(s))
      expect(s.status()!.servers).toEqual(status.servers)
      expect(await (await fetch(`${base()}/api/health`)).json()).toEqual({ ok: true })

      writeFileSync(s.quitFile, 'quit')
      expect(await exitOf(s.c)).toBe(0)
    },
    RUN_MS,
  )
})
