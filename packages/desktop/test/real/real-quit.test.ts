import { spawnSync } from 'node:child_process'
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { signalOwned, tempToken } from '@openaflow/server/testing'
import { describe, expect, test, type TestContext } from 'vitest'
import {
  armKill,
  desktopLog,
  endLifeProcesses,
  healthy,
  killOurs,
  hostedOf,
  LAUNCH_MS,
  launchLife,
  LIFE_SIZE,
  lifeChildren,
  lifeChildrenUp,
  lifeDetails,
  lifeRepo,
  lifeSession,
  lifeStarts,
  lifeUntil,
  makeLifeWorld,
  packagedApp,
  portOpen,
  postAction,
  removeWithRetry,
  sleep,
  testHooks,
  type Harness,
  type LifeChild,
  type LifeWorld,
} from '../electron-harness.ts'
import { knownNow, stillRuns, type KnownProcess } from '../known-process.ts'

// The quit and the session ender in the real Electron app (sprint session-life §7, §8, §10): sessions start through
// the New session route with test/fixtures/life-claude.mjs as `claude`, which on request starts a detached child, and
// on Linux an env-cleared `setsid` child, each listening on 127.0.0.1. A test-hooks build never opens the native
// quit box: it answers `end`, or `cancel` once after `quit.answer('cancel')`. Unpackaged only. Temp folders only;
// never the real `claude`. `pnpm test:electron real-quit` runs this after `pnpm build`.

const WIN = process.platform === 'win32'
const LINUX = process.platform === 'linux'
const PACKAGED = packagedApp() !== undefined
/** One launch, then the test's own work. */
const RUN_MS = LAUNCH_MS + 120_000
/** Two launches (an app restart), then the same work. */
const RESTART_MS = 2 * LAUNCH_MS + 120_000
/** §10: a confirmed quit leaves nothing within 10 s. */
const GONE_MS = 10_000
/** A forced end of main also ends the server. Under Electron it ends with main; the parent watch (2 s polls) is the backup. */
const SERVER_AFTER_MAIN_MS = 15_000

/**
 * Each child's port closed and each process gone: the process itself, not its ID, which Windows can give to a new one,
 * such as the restarted app's terminal host. The ports come first: on Windows, a process that runs costs about 0.8 s.
 */
const allGone = async (procs: KnownProcess[], children: LifeChild[]) => (await Promise.all(children.map((c) => portOpen(c.port)))).every((open) => !open) && procs.every((p) => !stillRuns(p))

/** What still runs, for a failed check. */
const leftovers = async (procs: KnownProcess[], children: LifeChild[]) =>
  JSON.stringify({ alive: procs.filter((p) => stillRuns(p)).map((p) => p.pid), openPorts: (await Promise.all(children.map(async (c) => ((await portOpen(c.port)) ? c.port : 0)))).filter(Boolean) })

/** `/proc/<pid>/stat`'s ppid and process group (Linux). */
const procStat = (pid: number) => {
  const text = readFileSync(`/proc/${pid}/stat`, 'utf8')
  const rest = text.slice(text.lastIndexOf(')') + 2).split(' ')
  return { ppid: Number(rest[1]), pgid: Number(rest[2]) }
}

/**
 * Windows: waits until the session joined its job, so children start inside it. A child chain that ends before the
 * job's first walk can't be found by parent pid (.openaflow/workflows/claude-pod/state/handoff-queue.md, 2026-11-15, W1-fix); these cases test the
 * steady state.
 */
const sessionInJob = async (w: LifeWorld) => {
  if (WIN) await lifeUntil('the session in its job', async () => /session \S+ in a job after/.test(desktopLog(w)), 15_000, w)
}

/** How long a session's job assign waits in the cases that test the app job: far past its early children's start. */
const ASSIGN_DELAY_MS = 5_000

/**
 * Windows: checks the pty host is in the app job, then holds each later session's job assign back, so a session's
 * early children are born before its job and only the app job can end them (known issue quit-leftover-processes).
 */
const holdSessionJobsBack = async (h: Harness, w: LifeWorld) => {
  if (!WIN) return
  await lifeUntil('the test hook', () => testHooks(h).ready(), 60_000, w)
  await lifeUntil('the pty host in the app job', async () => /terminal host \d+ in the app job after/.test(desktopLog(w)), 15_000, w)
  await testHooks(h).delayAssigns(ASSIGN_DELAY_MS)
}

/** Windows: how many conhost.exe processes `pid` owns, so how many consoles of its own it has. */
const ownConsoles = (pid: number) => {
  const query = `@(Get-CimInstance Win32_Process -Filter 'ParentProcessId=${pid} and Name="conhost.exe"').Count`
  const out = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', query], { encoding: 'utf8', windowsHide: true })
  return Number(out.stdout.trim())
}

/**
 * Windows: each child's spawn time and main's job lines, printed after every test that ran a session, green or red, so
 * a run shows whether a child started before its session joined the job.
 */
function printJobLines(name: string, w: LifeWorld): void {
  if (!WIN) return
  const children = lifeChildren(w).map((c) => `${c.kind} child ${c.pid} spawned ${c.spawnedAt ? new Date(c.spawnedAt).toISOString() : '?'}`)
  if (children.length === 0) return
  const lines = desktopLog(w)
    .split('\n')
    .filter((l) => /\bjob\b|left \d+ processes|end failed/.test(l))
  process.stderr.write(`real-quit › ${name}: ${[...children, ...lines].join('\n  ')}\n`)
}

/** Runs `check` on a new world, and always ends the app, the fake's processes, and the folders. */
async function inWorld(ctx: TestContext, check: (w: LifeWorld) => Promise<void>): Promise<void> {
  const w = makeLifeWorld()
  try {
    await check(w)
  } finally {
    printJobLines(ctx.task.name, w)
    endLifeProcesses(w)
    await removeWithRetry(w.dir)
  }
}

async function withApp(w: LifeWorld, run: (h: Harness) => Promise<void>): Promise<void> {
  const h = await launchLife(w)
  try {
    await run(h)
  } finally {
    await h.close()
  }
}

describe.runIf(process.env.OPENAFLOW_REAL_ELECTRON === '1' && !PACKAGED && (LINUX || WIN))('real quit (unpackaged)', () => {
  test('no session, no question', async (ctx) => {
    await inWorld(ctx, (w) =>
      withApp(w, async (h) => {
        await lifeUntil('the repo on the Board', async () => (await lifeRepo(h, w)) !== undefined, 60_000, w)
        await lifeUntil('the test hook', () => testHooks(h).ready(), 60_000, w)
        await testHooks(h).quit()
        await lifeUntil('the app to quit', () => h.exited(), 15_000, w)
        expect(desktopLog(w)).not.toContain('quit asked about')
      }),
    )
  }, RUN_MS)

  test('the quit names the runs', async (ctx) => {
    await inWorld(ctx, (w) =>
      withApp(w, async (h) => {
        const { marker, repoId, sessionId } = await lifeSession(h, w)
        const saved = async () => ((await lifeRepo(h, w)) as { saved?: { id: string; name?: string }[] } | undefined)?.saved?.[0]
        await lifeUntil('the saved run', async () => (await saved()) !== undefined, 15_000, w)
        const renamed = await postAction(h, 'rename-run', { repoId, id: (await saved())!.id, name: 'Slow build' })
        expect(renamed.status, JSON.stringify(renamed)).toBe(200)
        // The fake writes no line for a turn, so the test does.
        const hook = (event: string, more: Record<string, unknown>) =>
          appendFileSync(join(w.cfg, 'hooks', `${marker}.jsonl`), `${JSON.stringify({ v: 1, at: Date.now(), payload: { hook_event_name: event, session_id: sessionId, ...more } })}\n`)
        const children = await lifeChildrenUp(w, ['detached'])
        const procs = [lifeStarts(w)[0]!, ...children]

        hook('UserPromptSubmit', { prompt: 'fix it' })
        await testHooks(h).quitAnswer('cancel')
        await testHooks(h).quit()
        await lifeUntil('the quit answered cancel', () => desktopLog(w).includes('quit asked about 1 sessions: cancel'), 15_000, w)
        type Asked = { __openaflowTest: { quit: { asked(): { detail: string }[] } } }
        const asked = await h.app.evaluate(() => (globalThis as unknown as Asked).__openaflowTest.quit.asked())
        expect(asked.map((q) => q.detail)).toEqual([expect.stringMatching(/^life-repo · Slow build: Claude works$/)])
        expect(h.exited()).toBe(false)

        hook('Stop', { background_tasks: [], session_crons: [] })
        const at = Date.now()
        await testHooks(h).quit()
        await lifeUntil('no fake, no child, no open port', () => allGone(procs, children), GONE_MS, w)
        await lifeUntil('the app to quit', () => h.exited(), Math.max(0, at + 15_000 - Date.now()), w)
        const log = desktopLog(w)
        // One question in all: the first one.
        expect(log.match(/quit asked about/g), log).toHaveLength(1)
        expect(log).not.toContain('Slow build')
      }),
    )
  }, RUN_MS)

  test('cancel keeps everything', async (ctx) => {
    await inWorld(ctx, (w) =>
      withApp(w, async (h) => {
        const { marker } = await lifeSession(h, w)
        const [child] = await lifeChildrenUp(w, ['detached'])
        const fake = lifeStarts(w)[0]!
        // The child runs before the quit, so a later end is the quit's.
        await sleep(2_000)
        expect(stillRuns(child!) && (await portOpen(child!.port)), `the child before the quit\n${await leftovers([fake, child!], [child!])}\n${lifeDetails(w)}`).toBe(true)
        await testHooks(h).quitAnswer('cancel')
        await testHooks(h).quit()
        await lifeUntil('the quit answered cancel', () => desktopLog(w).includes('quit asked about 1 sessions: cancel'), 15_000, w)
        // Time for a wrong end to land.
        await sleep(3_000)
        expect(h.exited()).toBe(false)
        expect(await healthy(h)).toBe(true)
        expect(await hostedOf(h, w, marker), lifeDetails(w)).toMatchObject({ state: 'live' })
        const state = `${await leftovers([fake, child!], [child!])}\n${lifeDetails(w)}`
        expect(stillRuns(fake), `the fake\n${state}`).toBe(true)
        expect(stillRuns(child!), `the child\n${state}`).toBe(true)
        expect(await portOpen(child!.port), `the child's port\n${state}`).toBe(true)
      }),
    )
  }, RUN_MS)

  test('quit ends the session tree', async (ctx) => {
    await inWorld(ctx, (w) =>
      withApp(w, async (h) => {
        const { marker } = await lifeSession(h, w)
        const children = await lifeChildrenUp(w, ['detached'])
        const procs = [lifeStarts(w)[0]!, ...children]
        const at = Date.now()
        await testHooks(h).quit()
        await lifeUntil('the quit answered end', () => desktopLog(w).includes('quit asked about 1 sessions: end'), GONE_MS, w)
        await lifeUntil('no fake, no child, no open port', () => allGone(procs, children), Math.max(0, at + GONE_MS - Date.now()), w)
        // The host saved the screen before it ended the pty: the fake's own output.
        const screen = join(w.cfg, 'screens', `${marker}.txt`)
        await lifeUntil('the screen file', () => existsSync(screen), 15_000, w)
        expect(readFileSync(screen, 'utf8')).toContain('life-claude args:')
      }),
    )
  }, RUN_MS)

  test('quit ends an orphan', async (ctx) => {
    await inWorld(ctx, (w) =>
      withApp(w, async (h) => {
        await lifeSession(h, w)
        await sessionInJob(w)
        // The fake's child starts a grandchild, then ends: the grandchild runs on with no parent.
        const [orphan] = await lifeChildrenUp(w, ['orphan'])
        const middle = { pid: orphan!.ppid!, ranAt: orphan!.ranAt }
        expect(middle.pid, JSON.stringify(orphan)).toBeGreaterThan(0)
        await lifeUntil('the middle child ended', () => !stillRuns(middle), 15_000, w)
        const procs = [lifeStarts(w)[0]!, orphan!]
        expect(stillRuns(orphan!) && (await portOpen(orphan!.port)), `the orphan before the quit\n${await leftovers(procs, [orphan!])}`).toBe(true)
        const at = Date.now()
        await testHooks(h).quit()
        await lifeUntil('the quit answered end', () => desktopLog(w).includes('quit asked about 1 sessions: end'), GONE_MS, w)
        await lifeUntil('no fake, no orphan, no open port', () => allGone(procs, [orphan!]), Math.max(0, at + GONE_MS - Date.now()), w).catch(async (err: Error) => {
          throw new Error(`${err.message}\nleft: ${await leftovers(procs, [orphan!])}`)
        })
      }),
    )
  }, RUN_MS)

  test('quit ends a child with its own console', async (ctx) => {
    if (!WIN) {
      process.stderr.write(`real-quit › own console: skipped, a new console window is Windows only (${process.platform})\n`)
      ctx.skip()
      return
    }
    await inWorld(ctx, (w) =>
      withApp(w, async (h) => {
        await lifeSession(h, w)
        await sessionInJob(w)
        const [child] = await lifeChildrenUp(w, ['console'])
        // Its own console: a conhost.exe whose parent is the child. A `detached` child has none.
        expect(ownConsoles(child!.pid), JSON.stringify(child)).toBeGreaterThan(0)
        const procs = [lifeStarts(w)[0]!, child!]
        const at = Date.now()
        await testHooks(h).quit()
        await lifeUntil('the quit answered end', () => desktopLog(w).includes('quit asked about 1 sessions: end'), GONE_MS, w)
        await lifeUntil('no fake, no console child, no open port', () => allGone(procs, [child!]), Math.max(0, at + GONE_MS - Date.now()), w).catch(async (err: Error) => {
          throw new Error(`${err.message}\nleft: ${await leftovers(procs, [child!])}`)
        })
      }),
    )
  }, RUN_MS)

  test('quit ends what a session started in its first 0.5 s, whose parent ended, with no wait for its job', async (ctx) => {
    await inWorld(ctx, (w) =>
      withApp(w, async (h) => {
        // The fake starts these first thing, before its session's job can exist, and the orphan's parent ends at once.
        // On Windows only the app job, which holds the pty host, holds them (known issue quit-leftover-processes).
        const kinds: LifeChild['kind'][] = WIN ? ['orphan', 'console'] : ['orphan']
        writeFileSync(join(w.bin, 'early-gate'), JSON.stringify(kinds))
        await holdSessionJobsBack(h, w)
        await lifeSession(h, w)
        await lifeUntil('the early children listening', async () => {
          const up = lifeChildren(w)
          return kinds.every((k) => up.some((c) => c.kind === k)) && (await Promise.all(up.map((c) => portOpen(c.port)))).every(Boolean)
        }, 15_000, w)
        const children = lifeChildren(w)
        const procs = [lifeStarts(w)[0]!, ...children]
        const at = Date.now()
        await testHooks(h).quit()
        await lifeUntil('the quit answered end', () => desktopLog(w).includes('quit asked about 1 sessions: end'), GONE_MS, w)
        await lifeUntil('no fake, no early child, no open port', () => allGone(procs, children), Math.max(0, at + GONE_MS - Date.now()), w).catch(async (err: Error) => {
          throw new Error(`${err.message}\nleft: ${await leftovers(procs, children)}`)
        })
      }),
    )
  }, RUN_MS)

  test('app crash in the first 0.5 s: on Windows the leftovers end with main; the next start finds none', async (ctx) => {
    await inWorld(ctx, async (w) => {
      let children: LifeChild[] = []
      await withApp(w, async (h) => {
        await lifeUntil('the repo on the Board', async () => (await lifeRepo(h, w)) !== undefined, 60_000, w)
        await lifeUntil('the test hook', () => testHooks(h).ready(), 60_000, w)
        const owner = join(w.cfg, 'auto-continue-owner.json')
        await lifeUntil('the owner file', () => existsSync(owner), 15_000, w)
        const server = knownNow((JSON.parse(readFileSync(owner, 'utf8')) as { pid: number }).pid)
        // Checked now: a command-line read (about 1 s on Windows) at the crash would come after the job's assign.
        const killMain = armKill(h, h.pid)
        // The child starts first thing, and the crash comes as soon as it listens: before its session's job.
        writeFileSync(join(w.bin, 'early-gate'), JSON.stringify(['detached']))
        await holdSessionJobsBack(h, w)
        const answer = await postAction(h, 'new-session', { repoId: (await lifeRepo(h, w))!.id, skill: 'plain', text: '', ...LIFE_SIZE })
        expect(answer.status, JSON.stringify(answer)).toBe(200)
        const until = Date.now() + 15_000
        while (lifeChildren(w).length === 0) {
          if (Date.now() > until) throw new Error(`timed out waiting for the early child\n${lifeDetails(w)}`)
          await sleep(10)
        }
        children = lifeChildren(w)
        const main = knownNow(h.pid)
        const at = Date.now()
        killMain()
        await lifeUntil('main gone', () => !stillRuns(main), 20_000, w)
        // The job helper is main's child: its input ends, and the app job's processes end with it.
        if (WIN) {
          await lifeUntil('the early child ended with main', () => allGone(children, children), Math.max(0, at + GONE_MS - Date.now()), w).catch(async (err: Error) => {
            throw new Error(`${err.message}\nleft: ${await leftovers(children, children)}`)
          })
        }
        const serverUntil = Date.now() + SERVER_AFTER_MAIN_MS
        while (stillRuns(server) && Date.now() < serverUntil) await sleep(200)
        // Only while it is still this world's: its `--user-data-dir` is in the harness folder.
        signalOwned([server.pid], tempToken(w.dir), (pid) => process.kill(pid, 'SIGKILL'))
      })

      await withApp(w, async (h) => {
        await lifeUntil('the leftover child ended', () => allGone(children, children), 20_000, w).catch(async (err: Error) => {
          throw new Error(`${err.message}\nleft: ${await leftovers(children, children)}`)
        })
        await lifeUntil('the test hook', () => testHooks(h).ready(), 60_000, w)
        expect(await testHooks(h).list()).toEqual([])
      })
    })
  }, RESTART_MS)

  test('scope', async (ctx) => {
    const { skip } = ctx
    if (!LINUX) {
      process.stderr.write(`real-quit › scope: skipped, no systemd scope on ${process.platform}\n`)
      skip()
      return
    }
    await inWorld(ctx, (w) =>
      withApp(w, async (h) => {
        const { marker } = await lifeSession(h, w)
        const cgroup = lifeStarts(w)[0]!.cgroup ?? ''
        const unit = `openaflow-run-${marker}.scope`
        if (!cgroup.includes(unit)) {
          const line = /sessions run with no systemd scope: .*/.exec(desktopLog(w))?.[0]
          process.stderr.write(`real-quit › scope: skipped, the session is not in ${unit} (${line ?? `cgroup ${cgroup.trim() || 'unknown'}`})\n`)
          skip()
          return
        }
        const children = await lifeChildrenUp(w, ['detached', 'setsid'])
        const fake = lifeStarts(w)[0]!
        const loose = children.find((c) => c.kind === 'setsid')!
        // Outside everything but the scope: not the fake's child, not in its group, and no OPENAFLOW_RUN.
        const stat = procStat(loose.pid)
        expect(stat.ppid).not.toBe(fake.pid)
        expect(stat.pgid).not.toBe(procStat(fake.pid).pgid)
        expect(readFileSync(`/proc/${loose.pid}/environ`, 'utf8')).not.toContain('OPENAFLOW_RUN=')
        expect(readFileSync(`/proc/${loose.pid}/cgroup`, 'utf8')).toContain(unit)

        const procs = [fake, ...children]
        const at = Date.now()
        await testHooks(h).quit()
        await lifeUntil('the scope ended', () => allGone(procs, children), at + GONE_MS - Date.now(), w).catch(async (err: Error) => {
          throw new Error(`${err.message}\nleft: ${await leftovers(procs, children)}`)
        })
      }),
    )
  }, RUN_MS)

  test('host crash leftovers', async (ctx) => {
    await inWorld(ctx, (w) =>
      withApp(w, async (h) => {
        await lifeSession(h, w)
        const children = await lifeChildrenUp(w, ['detached'])
        const host = await testHooks(h).hostPid()
        expect(host).toBeGreaterThan(0)
        killOurs(h, host!)
        const at = Date.now()
        await lifeUntil('the leftover child ended', () => allGone(children, children), at + GONE_MS - Date.now(), w)
        expect(await healthy(h)).toBe(true)
      }),
    )
  }, RUN_MS)

  test('host crash before the job', async (ctx) => {
    await inWorld(ctx, (w) =>
      withApp(w, async (h) => {
        await lifeUntil('the repo on the Board', async () => (await lifeRepo(h, w)) !== undefined, 60_000, w)
        await lifeUntil('the test hook', () => testHooks(h).ready(), 60_000, w)
        const host = await testHooks(h).hostPid()
        expect(host).toBeGreaterThan(0)
        // Checked now: a command-line read (about 1 s on Windows) at the crash would come after the job's assign.
        const killHost = armKill(h, host!)
        // The fake starts its child first thing, and the crash comes as soon as the child is up. On Windows the
        // program then ends before the job helper's first assign (about 0.4 s), as in CI run 43779514743.
        writeFileSync(join(w.bin, 'early-gate'), JSON.stringify(['detached']))
        const answer = await postAction(h, 'new-session', { repoId: (await lifeRepo(h, w))!.id, skill: 'plain', text: '', ...LIFE_SIZE })
        expect(answer.status, JSON.stringify(answer)).toBe(200)
        const until = Date.now() + 15_000
        while (lifeChildren(w).length === 0) {
          if (Date.now() > until) throw new Error(`timed out waiting for the early child\n${lifeDetails(w)}`)
          await sleep(10)
        }
        const at = Date.now()
        killHost()
        const children = lifeChildren(w)
        await lifeUntil('the leftover child ended', () => allGone(children, children), at + GONE_MS - Date.now(), w).catch(async (err: Error) => {
          throw new Error(`${err.message}\nleft: ${await leftovers(children, children)}`)
        })
        expect(await healthy(h)).toBe(true)
      }),
    )
  }, RUN_MS)

  test('app crash leftovers', async (ctx) => {
    await inWorld(ctx, async (w) => {
      let marker = ''
      let children: LifeChild[] = []
      await withApp(w, async (h) => {
        ;({ marker } = await lifeSession(h, w))
        children = await lifeChildrenUp(w, ['detached'])
        const owner = join(w.cfg, 'auto-continue-owner.json')
        await lifeUntil('the owner file', () => existsSync(owner), 15_000, w)
        const server = knownNow((JSON.parse(readFileSync(owner, 'utf8')) as { pid: number }).pid)
        // Main's own pid, not Playwright's cmd.exe wrapper on Windows.
        const main = knownNow(h.pid)
        killOurs(h, main.pid)
        await lifeUntil('main gone', () => !stillRuns(main), 20_000, w)
        const until = Date.now() + SERVER_AFTER_MAIN_MS
        while (stillRuns(server) && Date.now() < until) await sleep(200)
        const serverOutlived = stillRuns(server)
        // End it by its pid, so a failed check leaves no server holding the port and the owner file. Only while it is
        // still this world's: its `--user-data-dir` is in the harness folder.
        if (serverOutlived) signalOwned([server.pid], tempToken(w.dir), (pid) => process.kill(pid, 'SIGKILL'))
        expect(serverOutlived, `the server (pid ${server.pid}) still ran ${SERVER_AFTER_MAIN_MS / 1000} s after main ended`).toBe(false)
      })
      // On Linux the detached child outlives the crash: the next start must end it. (On Windows main's job handle
      // may take it down with the app.)
      if (LINUX) expect(stillRuns(children[0]!), 'the child before the next start').toBe(true)

      await withApp(w, async (h) => {
        await lifeUntil('stopped · app closed', async () => (await hostedOf(h, w, marker))?.state === 'stopped', 60_000, w)
        expect(await hostedOf(h, w, marker)).toMatchObject({ state: 'stopped', stopReason: 'app closed' })
        await lifeUntil('the leftover child ended', () => allGone(children, children), 20_000, w).catch(async (err: Error) => {
          throw new Error(`${err.message}\nleft: ${await leftovers(children, children)}`)
        })
        // Nothing started again: one start of the fake, and the new host holds no session.
        expect(lifeStarts(w)).toHaveLength(1)
        await lifeUntil('the test hook', () => testHooks(h).ready(), 60_000, w)
        expect(await testHooks(h).list()).toEqual([])
      })
    })
  }, RESTART_MS)
})
