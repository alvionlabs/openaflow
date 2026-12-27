// Starts the real app for a `real-*.test.ts` with Playwright's `_electron`: unpackaged from test-hooks bundles in a
// temp folder, or, with OPENAFLOW_PACKAGED_APP=<absolute path>, that `pnpm package --test-hooks` executable. Temp
// folders only, never the user's config. The rules are in .openaflow/workflows/claude-pod/state/sprints/archive/host-core.md (§6, §7).

import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { connect } from 'node:net'
import { tmpdir } from 'node:os'
import { basename, dirname, isAbsolute, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Board, HostedSession } from '@openaflow/model'
import { _electron, type ElectronApplication, type Page } from 'playwright-core'
import { killOwned, projectDirName, runningWith, signalOwned, tempToken } from '@openaflow/server/testing'
import { bundleDesktop } from '../scripts/bundle-desktop.ts'
import { LOG_FILE } from '../src/app/shell-log.ts'
import { freePort } from './free-port.ts'
import { alive, knownNow, stillRuns, type KnownProcess } from './known-process.ts'

/** The desktop package folder. */
export const DESKTOP = join(dirname(fileURLToPath(import.meta.url)), '..')
// One budget for a whole launch: the start, the first window, its page, and the window on the screen. GitHub's Ubuntu
// runner twice took over 60 s to show the first window, so 120 s. A test that launches must allow this and its own work
// (`RUN_MS`).
export const LAUNCH_MS = 120_000
const CLOSE_MS = 15_000

export type Harness = {
  app: ElectronApplication
  page: Page
  port: number
  dir: string
  /** Main's own process ID. On Windows, Playwright starts main through `cmd.exe`: `app.process()` is that wrapper. */
  pid: number
  /** Main has ended. Use it, not `app.process()`, which throws once Playwright has closed its connection. */
  exited(): boolean
  close(): Promise<void>
}

/** `OPENAFLOW_PACKAGED_APP`, when set. A relative path is refused: the test runs from the repo root, a script from its package. */
export function packagedApp(env: NodeJS.ProcessEnv = process.env): string | undefined {
  const value = env.OPENAFLOW_PACKAGED_APP
  if (value === undefined || value === '') return undefined
  if (!isAbsolute(value)) throw new Error(`OPENAFLOW_PACKAGED_APP must be an absolute path, not ${value}`)
  return value
}

/**
 * Packaged only: a switch that puts the harness folder's name in main's command line, as the entry's path does for an
 * unpackaged run. Chromium and the app ignore it.
 */
export const HARNESS_FLAG = '--openaflow-harness'

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

/** Chromium's helpers let go of the data folder a moment after the main process ends. */
export async function removeWithRetry(path: string): Promise<void> {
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

/** The parent's env with nothing of the app's, the test runner's, Claude's, or Electron's own, plus the temp folders. */
function appEnv(dir: string, port: number, extra: Record<string, string>): Record<string, string> {
  const env: Record<string, string> = {}
  for (const [key, value] of Object.entries(process.env)) {
    const upper = key.toUpperCase()
    if (value === undefined) continue
    if (['OPENAFLOW_', 'CLAUDE', 'ELECTRON_', 'VITEST'].some((p) => upper.startsWith(p))) continue
    if (['NODE_OPTIONS', 'NODE_PATH'].includes(upper)) continue
    env[key] = value
  }
  const folder = (name: string) => {
    const path = join(dir, name)
    mkdirSync(path, { recursive: true })
    return path
  }
  return {
    ...env,
    OPENAFLOW_CONFIG_DIR: folder('cfg'),
    OPENAFLOW_PORTS_DIR: folder('ports'),
    OPENAFLOW_CLAUDE_DIR: folder('claude'),
    OPENAFLOW_DESKTOP_DATA_DIR: folder('shell'),
    // Open at login on Linux writes here, never in the user's ~/.config/autostart.
    OPENAFLOW_AUTOSTART_DIR: folder('autostart'),
    // A packaged AppImage writes its app entry and icon here, never in the user's ~/.local/share.
    XDG_DATA_HOME: folder('data'),
    OPENAFLOW_API_PORT: String(port),
    ...extra,
  }
}

/** A new temp folder for `launchHarness({ dir })`. The caller removes it with `removeWithRetry`. */
export const harnessDir = (): string => realpathSync.native(mkdtempSync(join(tmpdir(), 'openaflow-harness-')))

/**
 * A file the server's tool finder takes as `claude`, for `OPENAFLOW_CLAUDE_BIN`; nothing runs it. Without one, a machine
 * with no `claude`, such as CI, shows the setup check after a page load. It goes in `<dir>/bin`: `<dir>/claude` is the
 * harness's folder.
 */
export function standInClaude(dir: string): string {
  const bin = join(dir, 'bin')
  mkdirSync(bin, { recursive: true })
  const file = join(bin, process.platform === 'win32' ? 'claude.cmd' : 'claude')
  writeFileSync(file, '')
  chmodSync(file, 0o755)
  return file
}

type Started = { app: ElectronApplication; port: number; left: () => number }

// The launch's own error is the one to show, never a later one from the clean-up.
const cleanupFailed = (cleanup: unknown) => console.error(`electron-harness: clean-up after a failed launch failed: ${String(cleanup)}`)

/** Everything before the app runs: the port, the bundles, and Playwright's launch. `left` is the launch budget's rest. */
async function startApp(dir: string, env: Record<string, string> | undefined): Promise<Started> {
  const port = await freePort()
  const packaged = packagedApp()
  let executablePath: string
  let args: string[]
  let extra: Record<string, string> = {}
  if (packaged !== undefined) {
    executablePath = packaged
    args = [`${HARNESS_FLAG}=${basename(dir)}`]
  } else {
    // The preload sits beside main.cjs, where window-main.ts looks for it.
    const main = join(dir, 'app', 'main.cjs')
    await bundleDesktop({ entry: join(DESKTOP, 'test', 'harness-main.ts'), outfile: main, testHooks: true })
    await bundleDesktop({ entry: join(DESKTOP, 'src', 'window', 'preload-main.ts'), outfile: join(dir, 'app', 'preload.cjs'), testHooks: true })
    // Resolved here and only here: under Node, the package downloads its binary when it's loaded.
    executablePath = createRequire(join(DESKTOP, 'package.json'))('electron') as string
    args = [main]
    extra = { OPENAFLOW_HARNESS_APP_PATH: DESKTOP }
  }
  const end = Date.now() + LAUNCH_MS
  const left = () => Math.max(1, end - Date.now())
  const app = await _electron.launch({ executablePath, args, env: appEnv(dir, port, { ...extra, ...env }), timeout: left() })
  return { app, port, left }
}

/** `step`, or an error once `ms` pass. The race also takes the step's late failure, so it is never unhandled. */
async function within<T>(step: Promise<T>, ms: number, failed: string): Promise<T> {
  let timer: NodeJS.Timeout | undefined
  const limit = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error(`${failed} within ${ms} ms`)), ms)
  })
  try {
    return await Promise.race([step, limit])
  } finally {
    clearTimeout(timer)
  }
}

/**
 * Waits until the app's window is on the screen. A normal start, such as the harness's, keeps the window hidden until
 * the page's first frame (`ready-to-show`). The page's DOM can be ready long before: on a fresh Linux runner the first
 * frame came 1.3 to 2.9 s after the form. Chromium drops a key that Playwright sends in that gap, with no error. The
 * exception: a second launch, a tray click, or a toast click during a slow start shows the window before its first
 * frame, so a test that does one of these can't use this wait as its sign.
 */
export async function windowShown(app: ElectronApplication, ms: number): Promise<void> {
  let over = false
  const visible = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().some((w) => w.isVisible()))
  const shown = async () => {
    while (!over && !(await visible())) await sleep(20)
  }
  // `evaluate` has no limit of its own: a main that stops answering would hold the wait forever.
  await within(shown(), ms, "the app's window did not show").finally(() => (over = true))
}

/** The end of what main and Chromium write to stderr, from now on. Main's own lines are also in its log. */
function mainErrors(app: ElectronApplication): () => string {
  let tail = ''
  app.process().stderr?.on('data', (data: Buffer | string) => (tail = (tail + String(data)).slice(-4_000)))
  return () => tail
}

/** Why a launch failed, as far as the app can say: a main that hangs, a window that Playwright missed, a server that failed. */
async function launchDetails(app: ElectronApplication, dir: string, errors: () => string): Promise<string> {
  const windows = await within(
    app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().map((w) => w.isVisible())),
    2_000,
    'main did not answer',
  ).then(
    (all) => `main has ${all.length} window${all.length === 1 ? '' : 's'}, ${all.filter(Boolean).length} visible`,
    (err: unknown) => `main's windows: ${String(err)}`,
  )
  let log: string
  try {
    log = `\n${readText(join(dir, 'shell', LOG_FILE)).slice(-4_000)}`
  } catch (err) {
    log = ` could not be read: ${String(err)}`
  }
  return [windows, `${LOG_FILE}:${log}`, `main's stderr:\n${errors() || '(none)'}`].join('\n')
}

/**
 * Starts the app, and resolves once its window is on the screen, so the page takes keys. With `dir`, it runs on that folder's `cfg`, `ports`, `claude`, and `shell`, which outlive `close()`:
 * a second launch on the same `dir` is an app restart. Without it, a new temp folder that `close()` removes.
 */
export async function launchHarness(o: { env?: Record<string, string>; dir?: string } = {}): Promise<Harness> {
  const owned = o.dir === undefined
  const dir = o.dir ?? harnessDir()
  let started: Started
  try {
    started = await startApp(dir, o.env)
  } catch (err) {
    // No `close()` yet: remove the folder this call made, never a caller's `dir`.
    if (owned) await removeWithRetry(dir).catch(cleanupFailed)
    throw err
  }
  const { app, port, left } = started
  const errors = mainErrors(app)
  // Read once, now: once Playwright has closed its connection, `app.process()` throws (`reading '_object'`). On
  // Windows it is the `cmd.exe` that runs main's electron.exe, so main's own pid comes from main itself.
  const proc = app.process()
  let main: KnownProcess | undefined
  const wrapperExited = () => proc.exitCode !== null || proc.signalCode !== null
  const exited = () => (main === undefined ? wrapperExited() : !stillRuns(main))
  const close = async () => {
    await Promise.race([app.close().catch(() => {}), sleep(CLOSE_MS)])
    try {
      // A main process that is still there after the quit: end that one process by its ID, only while it is still
      // this launch's, then the wrapper through its handle. A launch that never read the ID ends every process that
      // holds the folder's name, so also a main whose wrapper has ended. That lists every process, so only then.
      const token = tempToken(dir)
      signalOwned(main === undefined ? runningWith([token]) : [main.pid], token, (pid) => process.kill(pid, 'SIGKILL'))
    } finally {
      if (!wrapperExited()) proc.kill('SIGKILL')
      if (owned) await removeWithRetry(dir)
    }
  }
  try {
    main = knownNow(await within(app.evaluate(() => process.pid), left(), "the app's main did not give its process ID"))
    const page = await app.firstWindow({ timeout: left() })
    await page.waitForURL(`http://127.0.0.1:${port}/**`, { timeout: left() })
    await windowShown(app, left())
    return { app, page, port, dir, pid: main.pid, exited, close }
  } catch (err) {
    // Playwright's own error says only that no window came. Read before `close()`, which can remove the folder.
    // Whatever fails here, `close()` still runs and `err` is still the one to show.
    try {
      if (err instanceof Error) err.message += `\n${await launchDetails(app, dir, errors)}`
    } catch (details) {
      console.error(`electron-harness: no details of a failed launch: ${String(details)}`)
    }
    await close().catch(cleanupFailed)
    throw err
  }
}

// --- Hosted sessions with test/fixtures/life-claude.mjs (session-life §10): real-quit and real-resume ---

/** One test's folders: the harness's (`dir`, kept across launches), a registered repo, and the fake `claude` in `bin`. */
export type LifeWorld = { dir: string; cfg: string; repo: string; bin: string; claude: string }
/** One start of the fake: its pid, a time when it ran, its args, and (Linux) its `/proc/self/cgroup`. */
export type LifeStart = KnownProcess & { execPath: string; args: string[]; cgroup?: string }
/**
 * A child the fake started on request: `detached` keeps the session's env; `setsid` (Linux) has none and its own session;
 * `orphan` is a grandchild whose parent (`ppid`) ended; `console` (Windows) has its own console. At `ranAt` the child
 * listened, and its parent ran too.
 */
export type LifeChild = KnownProcess & { kind: 'detached' | 'setsid' | 'orphan' | 'console'; ppid?: number; port: number; spawnedAt?: number }
export type Answer = { status: number; body: Record<string, unknown> }
type TestHooks = typeof globalThis & {
  __openaflowTest?: {
    terminals?: { list(): Promise<{ id: string; pid: number; live: boolean }[]>; kill(id: string): Promise<void>; snapshot(id: string): Promise<string | null>; hostPid(): number | undefined }
    quit?: { answer(a: 'end' | 'cancel'): void }
    jobs?: { delayAssigns(ms: number): void }
    external?: { opened(): string[] }
  }
}

const LIFE_FIXTURE = join(DESKTOP, 'test', 'fixtures', 'life-claude.mjs')
export const LIFE_SIZE = { cols: 200, rows: 30 }

/** A repo with pod docs and no plan, so its row offers New session, and life-claude as `claude`. */
export function makeLifeWorld(): LifeWorld {
  const dir = harnessDir()
  const cfg = join(dir, 'cfg')
  const repo = join(dir, 'repos', 'life-repo')
  const bin = join(dir, 'bin')
  for (const d of [cfg, bin, join(repo, 'pod-docs')]) mkdirSync(d, { recursive: true })
  writeFileSync(join(repo, 'pod-docs', 'README.md'), '# pod docs\n\npod docs: 2\n')
  writeFileSync(join(repo, 'pod-docs', 'handoff-queue.md'), '# Handoff Queue\n')
  writeFileSync(join(cfg, 'config.json'), JSON.stringify({ version: 1, repos: [{ path: repo }] }))
  let claude: string
  if (process.platform === 'win32') {
    // The npm shim form `shimTarget` reads, with its own node.exe: `sessionCommand` runs node plus the script.
    copyFileSync(LIFE_FIXTURE, join(bin, 'life-claude.mjs'))
    copyFileSync(process.execPath, join(bin, 'node.exe'))
    claude = join(bin, 'claude.cmd')
    writeFileSync(claude, ['@ECHO off', 'SET dp0=%~dp0', '"%dp0%\\life-claude.mjs" %*', ''].join('\r\n'))
  } else {
    claude = join(bin, 'claude')
    copyFileSync(LIFE_FIXTURE, claude)
    chmodSync(claude, 0o755)
    // An extensionless copy: this tells node it is a module.
    writeFileSync(join(bin, 'package.json'), '{"type":"module"}\n')
  }
  return { dir, cfg, repo, bin, claude }
}

export const launchLife = (w: LifeWorld) => launchHarness({ dir: w.dir, env: { OPENAFLOW_CLAUDE_BIN: w.claude } })

const jsonLines = <T>(file: string): T[] =>
  existsSync(file)
    ? readFileSync(file, 'utf8')
        .split('\n')
        .filter(Boolean)
        .flatMap((l) => {
          try {
            return [JSON.parse(l) as T]
          } catch {
            return []
          }
        })
    : []
export const lifeStarts = (w: LifeWorld) => jsonLines<LifeStart>(join(w.bin, 'starts.jsonl'))
export const lifeChildren = (w: LifeWorld) => jsonLines<LifeChild>(join(w.bin, 'children.jsonl'))
/** The next start of the fake that finds this file takes it and starts these children. */
export const askChildren = (w: LifeWorld, kinds: LifeChild['kind'][]) => writeFileSync(join(w.bin, 'child-gate'), JSON.stringify(kinds))

/** Something accepts a connection on 127.0.0.1:`port`. */
export const portOpen = (port: number): Promise<boolean> =>
  new Promise((resolve) => {
    const socket = connect({ host: '127.0.0.1', port })
    const done = (open: boolean) => {
      socket.destroy()
      resolve(open)
    }
    socket.setTimeout(1_000, () => done(false))
    socket.once('connect', () => done(true))
    socket.once('error', () => done(false))
  })

/** Ends every process the fake recorded that still runs and is still this world's: its script is in `w.bin`. */
export function endLifeProcesses(w: LifeWorld): void {
  signalOwned(
    [...lifeStarts(w), ...lifeChildren(w)].map((s) => s.pid),
    tempToken(w.dir),
    (pid) => process.kill(pid, 'SIGKILL'),
  )
}

/**
 * The test's own kill of one of this launch's processes, such as main, the server, or the terminal host: only while
 * it runs and is still this launch's, and throws otherwise. Each of them holds the harness folder's name in its
 * command line: main through its entry (unpackaged) or `HARNESS_FLAG` (packaged), and Electron's helpers, the server
 * and the terminal host included, through `--user-data-dir`, a folder in it. It reads command lines first: about 1 s
 * on Windows.
 */
export const killOurs = (h: Pick<Harness, 'dir'>, pid: number, signal: NodeJS.Signals = 'SIGKILL'): void => killOwned(pid, tempToken(h.dir), (p) => process.kill(p, signal))

/**
 * `killOurs` in two steps, for a kill that must come at once after a cue, where a 1 s read would miss it: the check
 * now (it throws), and later a kill that reads no command line (it throws if the process is gone). Keep the two
 * close: if the process ends between them and its ID goes to another program at once, the kill reaches that program.
 */
export function armKill(h: Pick<Harness, 'dir'>, pid: number, signal: NodeJS.Signals = 'SIGKILL'): () => void {
  killOwned(pid, tempToken(h.dir), () => {})
  return () => {
    if (!alive(pid)) throw new Error(`process ${pid} ended before the test's kill`)
    process.kill(pid, signal)
  }
}

export const readText = (file: string) => (existsSync(file) ? readFileSync(file, 'utf8') : '(none)')
export const desktopLog = (w: LifeWorld) => readText(join(w.dir, 'shell', 'desktop.log'))

// The server, as the page talks to it: through the preload's `window.openaflow.request`, which adds the token. The
// page holds none, and the desktop server answers no read or action without it.
export const baseUrl = (h: Harness) => `http://127.0.0.1:${h.port}`
export type PageRequest = { method?: 'GET' | 'POST'; path: string; body?: string }
type Bridged = { openaflow: { request(req: PageRequest): Promise<{ status: number; body: string }> } }
export const pageRequest = (page: Page, req: PageRequest) => page.evaluate((r) => (window as unknown as Bridged).openaflow.request(r), req)
export const getBoard = async (h: Harness) => JSON.parse((await pageRequest(h.page, { path: '/api/board' })).body) as Board

export async function postAction(h: Harness, route: string, body: unknown): Promise<Answer> {
  const res = await pageRequest(h.page, { method: 'POST', path: `/api/actions/${route}`, body: JSON.stringify(body) })
  return { status: res.status, body: JSON.parse(res.body) as Record<string, unknown> }
}

export const healthy = async (h: Harness) => {
  try {
    return (await fetch(`${baseUrl(h)}/api/health`, { signal: AbortSignal.timeout(2_000) })).status === 200
  } catch {
    return false
  }
}

export const lifeRepo = async (h: Harness, w: LifeWorld) => (await getBoard(h)).repos.find((r) => r.path === w.repo || r.name === 'life-repo')
export const hostedOf = async (h: Harness, w: LifeWorld, marker: string): Promise<HostedSession | undefined> => (await lifeRepo(h, w))?.hosted?.find((s) => s.marker === marker)

/** Main's test hooks (a `--test-hooks` build). */
export const testHooks = (h: Harness) => ({
  ready: () => h.app.evaluate(() => (globalThis as TestHooks).__openaflowTest?.terminals !== undefined),
  list: () => h.app.evaluate(() => (globalThis as TestHooks).__openaflowTest!.terminals!.list()),
  kill: (id: string) => h.app.evaluate((_e, id) => (globalThis as TestHooks).__openaflowTest!.terminals!.kill(id), id),
  snapshot: (id: string) => h.app.evaluate((_e, id) => (globalThis as TestHooks).__openaflowTest!.terminals!.snapshot(id), id),
  hostPid: () => h.app.evaluate(() => (globalThis as TestHooks).__openaflowTest!.terminals!.hostPid()),
  /** The next quit question's answer; later ones answer `end` again. */
  quitAnswer: (a: 'end' | 'cancel') => h.app.evaluate((_e, a) => (globalThis as TestHooks).__openaflowTest!.quit!.answer(a), a),
  /** Windows: holds each later session's job assign back `ms`, so only the app job holds its early children. */
  delayAssigns: (ms: number) => h.app.evaluate((_e, ms) => (globalThis as TestHooks).__openaflowTest!.jobs!.delayAssigns(ms), ms),
  /** Each URL main sent to the system browser, in order. A test-hooks build records them and opens none. */
  externalOpens: () => h.app.evaluate(() => (globalThis as TestHooks).__openaflowTest!.external!.opened()),
  /** A quit as the tray's Quit asks for it. */
  quit: () => h.app.evaluate(({ app }) => app.quit()).catch(() => {}),
})

/** Every failed wait shows the logs, the store, and the fake's starts and children, so one CI run shows it all. */
export const lifeDetails = (w: LifeWorld): string =>
  [
    `starts: ${JSON.stringify(lifeStarts(w))}`,
    `children: ${JSON.stringify(lifeChildren(w))}`,
    `sessions.json: ${readText(join(w.cfg, 'sessions.json'))}`,
    `actions.jsonl: ${readText(join(w.cfg, 'actions.jsonl')).slice(-2_000)}`,
    `desktop.log:\n${desktopLog(w).slice(-6_000)}`,
  ].join('\n')

export async function lifeUntil(what: string, ok: () => boolean | Promise<boolean>, ms: number, w: LifeWorld): Promise<void> {
  const end = Date.now() + ms
  for (;;) {
    try {
      if (await ok()) return
    } catch {
      // A fetch while the server restarts, or main going away; try again.
    }
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}\n${lifeDetails(w)}`)
    await sleep(200)
  }
}

/** The repo on the Board and the test hook in main, then a New session through the route, live on the Board. */
export async function lifeSession(h: Harness, w: LifeWorld): Promise<{ marker: string; repoId: string; sessionId: string }> {
  await lifeUntil('the repo on the Board', async () => (await lifeRepo(h, w)) !== undefined, 60_000, w)
  await lifeUntil('the test hook (is this a --test-hooks build?)', () => testHooks(h).ready(), 60_000, w)
  const repoId = (await lifeRepo(h, w))!.id
  const answer = await postAction(h, 'new-session', { repoId, skill: 'plain', text: '', ...LIFE_SIZE })
  if (answer.status !== 200) throw new Error(`new-session answered ${JSON.stringify(answer)}\n${lifeDetails(w)}`)
  const marker = answer.body.marker as string
  await lifeUntil('the session live', async () => (await hostedOf(h, w, marker))?.state === 'live', 15_000, w)
  await lifeUntil('the fake to start', () => lifeStarts(w).length > 0, 15_000, w)
  return { marker, repoId, sessionId: (await hostedOf(h, w, marker))!.sessionId }
}

/** Asks the running fake for `kinds` and waits until each child listens. */
export async function lifeChildrenUp(w: LifeWorld, kinds: LifeChild['kind'][]): Promise<LifeChild[]> {
  askChildren(w, kinds)
  await lifeUntil(`the children ${kinds.join(', ')} listening`, async () => {
    const up = lifeChildren(w)
    return kinds.every((k) => up.some((c) => c.kind === k)) && (await Promise.all(up.map((c) => portOpen(c.port)))).every(Boolean)
  }, 15_000, w)
  return lifeChildren(w)
}

/** Claude's transcript of `session`, as `claude` writes it, so the server's resume check (§4) finds it. */
export function writeLifeTranscript(w: LifeWorld, repoPath: string, session: string): void {
  const project = join(w.dir, 'claude', 'projects', projectDirName(repoPath))
  mkdirSync(project, { recursive: true })
  writeFileSync(join(project, `${session}.jsonl`), `${JSON.stringify({ type: 'user', cwd: repoPath, message: { role: 'user', content: 'hello' } })}\n`)
}
