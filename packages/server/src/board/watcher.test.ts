import { EventEmitter } from 'node:events'
import { cpSync } from 'node:fs'
import { appendFile, mkdir, mkdtemp, readFile, realpath, rename, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Board } from '@openaflow/model'
import { watch as chokidarWatch, type FSWatcher } from 'chokidar'
import { afterEach, describe, expect, test as base, vi } from 'vitest'
import { createBoardService, type BoardService, type BoardServiceDeps } from './board-service.ts'
import type { GhReader } from '../github/gh.ts'
import { cleanupInTime } from '../../test/cleanup-limit.ts'
import { createHookReader, createSessionStore } from '../sessions/session-store.ts'
import { createBoardWatcher, DEBOUNCE_MS, MAX_WAIT_MS, watchTargets, type BoardWatcher, type BoardWatcherOptions } from './watcher.ts'

const FIXTURE = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'model', 'fixtures', 'chess-web')

const gh: GhReader = {
  status: () => 'unknown',
  checkedAt: () => undefined,
  get: () => undefined,
  getBranch: () => undefined,
  refresh: async () => false,
}

/** One test's own temp folders, and its watchers. Tests run at the same time, so no two share any of it. */
async function makeWorld() {
  const root = await mkdtemp(join(tmpdir(), 'openaflow-a1-watch-'))
  const configFile = join(root, 'config', 'config.json')
  const portsDir = join(root, 'ports')
  const claudeDir = join(root, 'claude')
  await mkdir(portsDir)
  const opened: BoardWatcher[] = []
  return {
    root,
    configFile,
    portsDir,
    claudeDir,
    copyFixture: (name: string): string => {
      const repo = join(root, 'repos', name)
      cpSync(FIXTURE, repo, { recursive: true })
      return repo
    },
    register: async (...paths: string[]): Promise<void> => {
      await mkdir(dirname(configFile), { recursive: true })
      await writeFile(configFile, JSON.stringify({ version: 1, repos: paths.map((path) => ({ path })) }))
    },
    service: (over: Partial<BoardServiceDeps> = {}): BoardService =>
      createBoardService({ configFile, portsDir, claudeDir, transcriptDays: 30, platform: process.platform, gh, ...over }),
    /** A watcher on this world's folders. The teardown closes it. */
    openWatcher: (o: Omit<BoardWatcherOptions, 'configFile' | 'portsDir' | 'claudeDir'>): BoardWatcher => {
      const w = createBoardWatcher({ configFile, portsDir, claudeDir, ...o })
      opened.push(w)
      return w
    },
    remove: async () => {
      await Promise.all(opened.map((w) => w.close()))
      await rm(root, { recursive: true, force: true })
    },
  }
}
type World = Awaited<ReturnType<typeof makeWorld>>

/** A test that asks for `world` gets its own, removed after the test, a failed one too. */
const test = base.extend<{ world: World }>({
  // oxlint-disable-next-line no-empty-pattern -- Vitest reads which fixtures this one needs from the pattern.
  world: async ({}, use) => {
    const world = await makeWorld()
    try {
      await use(world)
    } finally {
      await cleanupInTime(world.remove)
    }
  },
})

/** Collects every board event, with a way to wait for the next one that passes `test`. */
function collect(w: BoardWatcher) {
  const events: Board[] = []
  const waiters: { test: (b: Board) => boolean; resolve: (b: Board) => void }[] = []
  w.subscribe((b) => {
    events.push(b)
    // oxlint-disable-next-line unicorn/no-useless-spread -- a snapshot: the loop splices the array it reads.
    for (const waiter of [...waiters]) {
      if (waiter.test(b)) {
        waiters.splice(waiters.indexOf(waiter), 1)
        waiter.resolve(b)
      }
    }
  })
  const next = (test: (b: Board) => boolean = () => true, ms = EVENT_MS) =>
    new Promise<Board>((resolve, reject) => {
      const timer = setTimeout(() => {
        const seen = events.map((b) => t1Status(b) ?? '-').join(', ')
        reject(new Error(`no matching board event within ${ms} ms (${events.length} events so far, T1: ${seen || 'none'})`))
      }, ms)
      waiters.push({
        test,
        resolve: (b) => {
          clearTimeout(timer)
          resolve(b)
        },
      })
    })
  return { events, next }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

/** How long a test waits for an event: it ends as soon as the event comes, so this bound only catches a lost one. */
const EVENT_MS = 20_000

/** Waits until `check` holds, for a test whose count depends on real timers. */
async function until(check: () => boolean, ms = EVENT_MS) {
  const end = Date.now() + ms
  while (!check()) {
    if (Date.now() > end) throw new Error('timed out waiting')
    await sleep(25)
  }
}

/** One temp-folder cycle, in ms: about 6 on a free disk, and hundreds while other work competes for it. */
async function diskCycleMs(): Promise<number> {
  const started = performance.now()
  const dir = await mkdtemp(join(tmpdir(), 'openaflow-a1-probe-'))
  for (let i = 0; i < 5; i++) await writeFile(join(dir, `${i}.md`), 'x'.repeat(2000))
  for (let i = 0; i < 5; i++) await readFile(join(dir, `${i}.md`))
  await rm(dir, { recursive: true, force: true })
  return performance.now() - started
}

/** Times temp-folder cycles from now on, because a disk is busy in bursts. `worst` stops and gives the slowest. */
function sampleDisk() {
  let stop = false
  let worst = 0
  const loop = (async () => {
    while (!stop) {
      worst = Math.max(worst, await diskCycleMs())
      await sleep(100)
    }
  })()
  return {
    worst: async () => {
      stop = true
      await loop
      return worst
    },
  }
}

/**
 * Starts the clock for the 5 s promise, which holds on a free disk. Past 5 s the test fails unless the disk was busy
 * during the wait: a rebuild is file reads, so a busy disk delays it with no fault of the watcher's.
 */
function promiseClock() {
  const started = Date.now()
  const disk = sampleDisk()
  return async () => {
    const took = Date.now() - started
    const worst = await disk.worst()
    if (took >= 5000) expect(worst, `took ${took} ms with the disk free (slowest temp cycle ${Math.round(worst)} ms)`).toBeGreaterThan(100)
  }
}

// Real timers, kept before any test fakes them, so the watcher's real `stat` calls can finish between fake steps.
const realSetTimeout = globalThis.setTimeout
const realYield = () => new Promise((r) => realSetTimeout(r, 2))

/**
 * Moves fake time forward in `step` ms steps, giving real I/O a turn after each. Each turn waits
 * a real timer, which Windows rounds up to about 15 ms, so setup that measures nothing takes bigger steps.
 */
async function advance(ms: number, step = 50) {
  for (let left = ms; left > 0; left -= step) {
    await vi.advanceTimersByTimeAsync(Math.min(step, left))
    await realYield()
  }
}

/** One folder watch that emits only what a test tells it to. */
function fakeWatches() {
  const fakes: EventEmitter[] = []
  const watch = () => {
    const w = Object.assign(new EventEmitter(), { close: async () => {} })
    fakes.push(w)
    process.nextTick(() => w.emit('ready'))
    return w as unknown as FSWatcher
  }
  return { fakes, watch }
}

/**
 * Wraps a service to note when each build starts, so a test can wait until the
 * watcher has gone `ms` without starting one. In poll mode a write can be seen
 * up to one poll interval late, and its rebuild follows a debounce after that.
 */
function tracked(s: BoardService) {
  let last = Date.now()
  const svc: BoardService = {
    build: () => {
      last = Date.now()
      return s.build()
    },
    refreshGh: s.refreshGh,
  }
  const quiet = async (ms: number) => {
    while (Date.now() - last < ms) await sleep(ms - (Date.now() - last))
  }
  return { service: svc, quiet }
}

const t1Status = (b: Board) =>
  b.repos[0]?.model.plans
    .find((p) => p.slug === 'sparring-ladder')
    ?.sprints.find((s) => s.slug === 'ladder')
    ?.waves.flatMap((w) => w.slices)
    .find((s) => s.code === 'T1')?.status

async function setT1(repo: string, status: string): Promise<void> {
  await setT1In(join(repo, 'pod-docs'), status)
}

/** Sets T1 in the ladder sprint of a state folder (`pod-docs` or a workflow's `state`). */
async function setT1In(state: string, status: string): Promise<void> {
  const file = join(state, 'sprints', 'ladder.md')
  const text = await readFile(file, 'utf8')
  await writeFile(file, text.replace(/(\| 3 \| T1 \|[^\n]*\| — \| )[a-z-]+( \|)/, `$1${status}$2`))
}

describe('board watcher', () => {
  // Fake timers replace the timers of the whole process, so these tests run one after another, before the real ones.
  describe('with fake timers', () => {
    afterEach(() => {
      vi.useRealTimers()
    })

    test('in poll mode, events up to one poll interval apart give one rebuild', async ({ world: { configFile, openWatcher } }) => {
      vi.useFakeTimers()
      const { fakes, watch: fakeWatch } = fakeWatches()
      let builds = 0
      const svc: BoardService = {
        build: async () => {
          builds++
          return { generatedAt: Date.now(), gh: 'unknown', repos: [] }
        },
        refreshGh: async () => false,
      }
      const w = openWatcher({ service: svc, poll: true, watch: fakeWatch, tickMs: 1e9 })
      // Fires every timer due within 5 s, then waits out the rebuilds they queued
      // (each reads real folders), plus one more, counted below.
      const settle = async () => {
        await vi.advanceTimersByTimeAsync(5000)
        await w.rebuild()
      }
      await w.start()
      await settle()
      expect(fakes.length).toBeGreaterThan(0)
      const before = builds

      // A poller sees a quick burst of writes on up to two ticks, one poll interval apart.
      fakes[0]!.emit('all', 'change', configFile)
      await vi.advanceTimersByTimeAsync(450)
      fakes[0]!.emit('all', 'change', configFile)
      await settle()
      expect(builds - before - 1).toBe(1)
    })

    describe('steady events still rebuild within the cap', () => {
      /** A watcher over fake folder watches and a fake service that notes the fake time of each build. */
      async function fakeWatcher({ configFile, openWatcher }: World, poll: boolean, build?: () => Promise<void>) {
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
        const { fakes, watch: fakeWatch } = fakeWatches()
        const builds: number[] = []
        const svc: BoardService = {
          build: async () => {
            builds.push(Date.now())
            await build?.()
            return { generatedAt: Date.now(), gh: 'unknown', repos: [] }
          },
          refreshGh: async () => false,
        }
        const w = openWatcher({ service: svc, poll, watch: fakeWatch, tickMs: 1e9 })
        await w.start()
        // Lets the start-up rebuilds run and finish.
        await advance(5000, 500)
        expect(fakes.length).toBeGreaterThan(0)
        builds.length = 0
        return { fakes, builds, emit: () => fakes[0]!.emit('all', 'change', configFile) }
      }

      /** Emits an event every `every` ms for `forMs` ms; returns the fake time of the first one. */
      async function stream(emit: () => void, every: number, forMs: number): Promise<number> {
        const first = Date.now()
        for (let t = 0; t < forMs; t += every) {
          emit()
          await advance(every)
        }
        return first
      }

      for (const [poll, every] of [
        [true, 400],
        [false, 150],
      ] as const) {
        test(`events every ${every} ms for 6 s${poll ? ' (polling)' : ''} rebuild every ${MAX_WAIT_MS} ms at most`, async ({ world }) => {
          const { builds, emit } = await fakeWatcher(world, poll)
          const first = await stream(emit, every, 6000)
          // During the 6 s: a rebuild no later than the cap after the first event, then again and again.
          const during = builds.filter((t) => t < first + 6000)
          expect(during.length).toBeGreaterThanOrEqual(3)
          expect(during[0]! - first).toBeLessThanOrEqual(MAX_WAIT_MS)
          // After a rebuild, the next event starts a new burst, so gaps stay within the cap plus one event gap.
          for (let i = 1; i < during.length; i++) expect(during[i]! - during[i - 1]!).toBeLessThanOrEqual(MAX_WAIT_MS + every)
        }, 30_000)
      }

      test('the cap counts from the first event, not the last', async ({ world }) => {
        const { builds, emit } = await fakeWatcher(world, false)
        // Events 250 ms apart, the last at 1400 ms: the quiet spell alone would rebuild at 1700 ms.
        const first = Date.now()
        for (const at of [0, 250, 500, 750, 1000, 1250, 1400]) {
          await advance(at - (Date.now() - first))
          emit()
        }
        await advance(50)
        expect(builds).toEqual([])
        await advance(1000)
        expect(builds).toHaveLength(1)
        expect(builds[0]! - first).toBeLessThanOrEqual(MAX_WAIT_MS)
      }, 30_000)

      test('a quick burst still gives exactly one rebuild', async ({ world }) => {
        const { builds, emit } = await fakeWatcher(world, false)
        emit()
        await advance(100)
        emit()
        await advance(100)
        emit()
        await advance(5000)
        expect(builds).toHaveLength(1)
      }, 30_000)

      test('an event during a rebuild gets its own rebuild within the cap', async ({ world }) => {
        let release: (() => void) | undefined
        let hold = false
        const { builds, emit } = await fakeWatcher(world, false, () => (hold ? new Promise<void>((r) => (release = r)) : Promise.resolve()))
        hold = true
        emit()
        await advance(400)
        expect(builds).toHaveLength(1)
        // The first rebuild is still running when this event comes in.
        const late = Date.now()
        emit()
        await advance(200)
        hold = false
        release!()
        await advance(MAX_WAIT_MS)
        expect(builds).toHaveLength(2)
        expect(builds[1]! - late).toBeLessThanOrEqual(MAX_WAIT_MS)
      }, 30_000)
    })

    // Real files and the real service, but a fake watch and fake timers, so the
    // test sets when the watcher hears of each write. A real-file test can't:
    // a runner stall between two writes splits them into two correct boards.
    describe('a burst of real edits', () => {
      async function editWatcher({ copyFixture, register, service, openWatcher }: World, poll: boolean) {
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
        const repo = copyFixture('chess-web')
        await register(repo)
        const { fakes, watch: fakeWatch } = fakeWatches()
        // Counts builds still reading, so a test can let one finish before its next write.
        const real = service()
        let reading = 0
        const svc: BoardService = {
          build: async () => {
            reading++
            try {
              return await real.build()
            } finally {
              reading--
            }
          },
          refreshGh: real.refreshGh,
        }
        const w = openWatcher({ service: svc, poll, watch: fakeWatch, tickMs: 1e9 })
        const first = await w.start()
        expect(t1Status(first)).toBe('pending')
        // Lets the start-up rebuilds run, then waits for the last one to finish.
        await advance(5000, 500)
        await w.rebuild()
        expect(fakes.length).toBeGreaterThan(0)
        const { events } = collect(w)
        /** Moves fake time forward, then lets any rebuild it started finish reading. */
        const wait = async (ms: number) => {
          await advance(ms)
          while (reading > 0) await realYield()
        }
        /** Writes T1's status for real, then tells the watcher. */
        const edit = async (status: string) => {
          await setT1(repo, status)
          fakes[0]!.emit('all', 'change', join(repo, 'pod-docs', 'sprints', 'ladder.md'))
        }
        /** Fires every timer still due, then waits out the rebuilds they queued. A rebuild that finds nothing new sends nothing. */
        const settle = async () => {
          await advance(MAX_WAIT_MS + 1000)
          await w.rebuild()
        }
        return { w, events, edit, wait, settle }
      }

      for (const [poll, gap] of [
        [false, 100],
        // A poller sees a quick burst on up to two ticks, one poll interval apart.
        [true, 450],
      ] as const) {
        test(`quick edits give one board, carrying the last${poll ? ' (polling)' : ''}`, async ({ world }) => {
          const { w, events, edit, wait, settle } = await editWatcher(world, poll)
          await edit('blocked')
          await wait(gap)
          await edit('pending')
          await wait(gap)
          await edit('done')
          await settle()
          expect(events.map(t1Status)).toEqual(['done'])
          expect(w.board()).toBe(events[0])
        }, 30_000)
      }

      test('edits farther apart than the quiet spell give one board each', async ({ world }) => {
        const { events, edit, wait, settle } = await editWatcher(world, false)
        await edit('blocked')
        // The quiet spell ends and its rebuild runs before the next write.
        await wait(DEBOUNCE_MS + 50)
        await edit('pending')
        await edit('done')
        await settle()
        expect(events.map(t1Status)).toEqual(['blocked', 'done'])
      }, 30_000)
    })
  })

  // From here on, real files and real timers. Most of each test is a wait, so they run at the same time.

  test.concurrent('.openaflow appears', async ({ world: { root, copyFixture, register, service, openWatcher } }) => {
    // Today's model reads no state folder (M1 adds that), so T1 leaves 'pending' either way: gone today, 'pushed' once
    // the model reads the state copy. The builds show that each state file and workflow.json is watched.
    const repo = await realpath(copyFixture('chess-web'))
    await register(repo)
    const { service: svc, quiet } = tracked(service())
    let builds = 0
    const counting: BoardService = { build: () => (builds++, svc.build()), refreshGh: svc.refreshGh }
    const watcher = openWatcher({ service: counting, tickMs: 1e9 })
    const first = await watcher.start()
    expect(t1Status(first)).toBe('pending')
    const { next } = collect(watcher)
    await quiet(800)

    // Made in a temp folder and moved in whole, as setup does, with its own state copy whose T1 differs.
    const staged = join(root, 'staged')
    const state = join(staged, 'workflows', 'claude-pod', 'state')
    cpSync(join(repo, 'pod-docs'), state, { recursive: true })
    const ladder = join(state, 'sprints', 'ladder.md')
    const podLadder = await readFile(ladder, 'utf8')
    await setT1In(state, 'pushed')
    expect(await readFile(ladder, 'utf8')).not.toBe(podLadder)
    // Made before the move, so its own add event can't give the build counted below.
    await mkdir(join(state, 'plans', 'archive'), { recursive: true })
    await writeFile(join(staged, 'workflows', 'claude-pod', 'workflow.json'), '{"source":"claude-pod"}\n')
    await rename(staged, join(repo, '.openaflow'))
    await next((b) => t1Status(b) !== 'pending')
    // An event's build starts one quiet spell after it, so wait that long before waiting for quiet.
    const settle = async () => {
      await sleep(DEBOUNCE_MS + 200)
      await quiet(800)
    }
    await settle()

    // A state doc five folders down, and workflow.json, each give a build.
    const flow = join(repo, '.openaflow', 'workflows', 'claude-pod')
    let before = builds
    await writeFile(join(flow, 'state', 'plans', 'archive', 'x.md'), '# x\n')
    await until(() => builds > before)
    await settle()
    before = builds
    await writeFile(join(flow, 'workflow.json'), '{"source":"claude-pod","version":"0.0.1"}\n')
    await until(() => builds > before)
    await settle()
    // A file the watch drops gives none.
    before = builds
    await writeFile(join(flow, 'notes.txt'), 'x')
    await sleep(1000)
    expect(builds).toBe(before)

    // Removed: pod-docs is read again.
    await rm(join(repo, '.openaflow'), { recursive: true, force: true })
    await next((b) => t1Status(b) === 'pending')
  }, 60_000)

  for (const poll of [false, true]) {
    test.concurrent(`changes reach clients within 5 seconds${poll ? ' (polling)' : ''}`, async ({ world: { copyFixture, register, service, openWatcher } }) => {
      const repo = copyFixture('chess-web')
      await register(repo)
      const { service: svc, quiet } = tracked(service())
      const watcher = openWatcher({ service: svc, poll })
      const first = await watcher.start()
      expect(t1Status(first)).toBe('pending')
      const { next } = collect(watcher)
      // Let the start-up rebuilds finish, so the edit below can reach clients only through the watcher.
      await quiet(poll ? 1500 : 800)

      // A burst of edits is pinned in 'a burst of real edits', with fake time, so a runner stall can't split it.
      const clock = promiseClock()
      await setT1(repo, 'pushed')
      const got = await next((b) => t1Status(b) === 'pushed')
      await clock()
      expect(watcher.board()).toBe(got)
    }, 60_000) // Its waits add up: start-up, the quiet time, and EVENT_MS.
  }

  // Polling is the same chokidar option on every watch, so the polling test above covers it here too.
  test.concurrent('a config edit reaches clients within 5 seconds', async ({ world: { configFile, copyFixture, register, service, openWatcher } }) => {
    const repo = copyFixture('chess-web')
    await register(repo)
    const { service: svc, quiet } = tracked(service())
    const watcher = openWatcher({ service: svc })
    const first = await watcher.start()
    expect(first.configError).toBeUndefined()
    const { next } = collect(watcher)
    // Let the start-up rebuilds finish, so only the watcher can see the edits below.
    await quiet(800)

    let clock = promiseClock()
    await writeFile(configFile, '{ not json')
    const broken = await next((b) => b.configError === 'config unreadable')
    await clock()
    expect(broken.repos).toHaveLength(1)

    await quiet(800)
    clock = promiseClock()
    await register(repo)
    await next((b) => b.configError === undefined)
    await clock()
  }, 60_000)

  test.concurrent('while gh is not ok, each new gh check time reaches clients', async ({ world: { service, openWatcher } }) => {
    let checks = 0
    const loggedOut: GhReader = { ...gh, status: () => 'logged-out', checkedAt: () => ++checks }
    const svc = service({ gh: loggedOut })
    const watcher = openWatcher({ service: svc, tickMs: 100 })
    await watcher.start()
    const { events } = collect(watcher)
    await until(() => events.length >= 2)
    const times = events.map((b) => b.ghCheckedAt!)
    expect(times).toEqual([...times].sort((a, b) => a - b))
    expect(new Set(times).size).toBe(times.length)
    expect(watcher.board().ghCheckedAt).toBe(times.at(-1))
  })

  test.concurrent('while gh is ok, a new gh check time alone sends nothing', async ({ world: { service, openWatcher } }) => {
    let checks = 0
    const healthy: GhReader = { ...gh, status: () => 'ok', checkedAt: () => ++checks }
    const svc = service({ gh: healthy })
    const watcher = openWatcher({ service: svc, tickMs: 100 })
    await watcher.start()
    const { events } = collect(watcher)
    await sleep(600)
    expect(events).toEqual([])
  })

  test.concurrent('emits only on change', async ({ world: { portsDir, copyFixture, register, service, openWatcher } }) => {
    const repo = copyFixture('chess-web')
    await register(repo)
    const watcher = openWatcher({ service: service() })
    await watcher.start()
    const { events, next } = collect(watcher)

    // A rebuild that gives the same board (generatedAt aside) sends nothing.
    await watcher.rebuild()
    await watcher.rebuild()
    // A write that leaves the docs as they were sends nothing either.
    const file = join(repo, 'pod-docs', 'sprints', 'ladder.md')
    await writeFile(file, await readFile(file, 'utf8'))
    await sleep(1000)
    expect(events).toEqual([])

    // A new claim file adds its repo, and the watch list follows it.
    const other = copyFixture('claimed')
    await writeFile(join(portsDir, '3200'), `${other} sparring-ladder\n`)
    const added = await next((b) => b.repos.length === 2)
    expect(added.repos.find((r) => r.name === 'claimed')?.source).toBe('claim')
    expect(events).toHaveLength(1)

    await sleep(500)
    await setT1(other, 'pushed')
    const edited = await next((b) => b.repos.find((r) => r.name === 'claimed') !== undefined)
    const claimed = edited.repos.find((r) => r.name === 'claimed')!
    expect(t1Status({ ...edited, repos: [claimed] })).toBe('pushed')
  })

  test.concurrent('hook files', async ({ world: { configFile, copyFixture, register, service, openWatcher } }) => {
    const repo = copyFixture('chess-web')
    await register(repo)
    const configDir = dirname(configFile)
    const hooks = join(configDir, 'hooks')
    const M = '11111111-1111-4111-8111-111111111111'
    const S = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
    const record = { marker: M, repoPath: repo, sessionId: S, skill: 'plan', startedAt: 1, state: 'live', pid: 5 }
    await writeFile(join(configDir, 'sessions.json'), JSON.stringify({ v: 1, sessions: [record] }))
    const store = createSessionStore({ file: join(configDir, 'sessions.json'), writable: false, now: Date.now, log: () => {} })
    const { service: svc, quiet } = tracked(service({ hosted: { list: store.list, hooks: createHookReader(hooks) } }))
    const watcher = openWatcher({ service: svc })
    const first = await watcher.start()
    expect(first.repos[0]!.hosted).toMatchObject([{ marker: M, hooked: false, prompted: false }])
    const { next } = collect(watcher)
    await quiet(800)
    const shown = (b: Board) => b.repos[0]?.hosted?.[0]
    // The hooks folder doesn't exist until the plugin's first line makes it.
    const row = (at: number, payload: Record<string, unknown>) => JSON.stringify({ v: 1, at, payload }) + '\n'
    await mkdir(hooks)
    await writeFile(join(hooks, `${M}.jsonl`), row(1, { hook_event_name: 'SessionStart', session_id: S, source: 'startup' }))
    await next((b) => shown(b)?.hooked === true)
    // A new line in the same file.
    await appendFile(join(hooks, `${M}.jsonl`), row(2, { hook_event_name: 'UserPromptSubmit', session_id: S, prompt: 'x' }))
    await next((b) => shown(b)?.prompted === true)
    // The store's file, written by another server: a read-only store reads it again.
    await writeFile(join(configDir, 'sessions.json'), JSON.stringify({ v: 1, sessions: [{ ...record, state: 'ended', exitCode: 0 }] }))
    await next((b) => shown(b)?.state === 'ended')
  }, 60_000)

  test.concurrent('a repo folder made after start gets watched', async ({ world: { root, register, service, openWatcher } }) => {
    const later = join(root, 'repos', 'later')
    await register(later)
    const { service: svc, quiet } = tracked(service())
    const watcher = openWatcher({ service: svc })
    const first = await watcher.start()
    expect(first.repos[0]!.error).toBeTruthy()
    const { next } = collect(watcher)
    // Let the start-up rebuilds finish, so only the watcher can see the new folder.
    await quiet(800)
    cpSync(FIXTURE, later, { recursive: true })
    const fixed = await next((b) => b.repos[0]?.error === undefined)
    expect(fixed.repos[0]!.model.docs.supported).toBe(true)
  })

  test.concurrent('a failed rebuild keeps the last board and sends nothing', async ({ world: { service, openWatcher } }) => {
    const real = service()
    let fail = false
    const flaky: BoardService = {
      build: () => (fail ? Promise.reject(new Error('boom')) : real.build()),
      refreshGh: real.refreshGh,
    }
    const errors: unknown[] = []
    const watcher = openWatcher({ service: flaky, onError: (e) => errors.push(e) })
    const first = await watcher.start()
    const { events } = collect(watcher)
    fail = true
    await watcher.rebuild()
    expect(watcher.board()).toBe(first)
    expect(events).toEqual([])
    // The start-up gh tick may rebuild (and fail) too.
    expect(errors.length).toBeGreaterThanOrEqual(1)
    expect(errors.every((e) => e instanceof Error && e.message === 'boom')).toBe(true)
  })

  test.concurrent('a watch that fails to open is logged, and later rebuilds still run', async ({ world: { copyFixture, register, service, openWatcher } }) => {
    const a = copyFixture('a')
    const b = copyFixture('b')
    await register(a)
    const { watch: fakeWatch } = fakeWatches()
    let failOpen = false
    const watch = ((...args: Parameters<typeof fakeWatch>) => {
      if (failOpen) throw new Error('open failed')
      return fakeWatch(...args)
    }) as typeof fakeWatch
    const errors: unknown[] = []
    const watcher = openWatcher({ service: service(), watch, tickMs: 1e9, onError: (e) => errors.push(e) })
    await watcher.start()
    failOpen = true
    await register(a, b)
    await expect(watcher.rebuild()).resolves.toBeUndefined()
    expect(errors.some((e) => e instanceof Error && e.message === 'open failed')).toBe(true)
    failOpen = false
    const { next } = collect(watcher)
    await setT1(a, 'blocked')
    // Waiting first: the event arrives during the rebuild.
    const event = next((b) => t1Status(b) === 'blocked')
    await watcher.rebuild()
    await event
  })

  test.concurrent('the gh timer refreshes gh and rebuilds', async ({ world: { service, openWatcher } }) => {
    const real = service()
    let refreshes = 0
    const counting: BoardService = {
      build: real.build,
      refreshGh: async (b) => {
        refreshes++
        return real.refreshGh(b)
      },
    }
    const watcher = openWatcher({ service: counting, tickMs: 100 })
    await watcher.start()
    // One right after start, then one per tick.
    await until(() => refreshes >= 3)
  })

  test.concurrent('each gh refresh waits a whole tick after the one before, also after the first', async ({ world: { service, openWatcher } }) => {
    // A PR is asked about again once its answer is a tick old. A refresh a moment too early would skip it, and a merge would show a tick late.
    const real = service()
    const [starts, ends]: [number[], number[]] = [[], []]
    const slow: BoardService = {
      build: real.build,
      refreshGh: async () => {
        starts.push(performance.now())
        await new Promise((r) => setTimeout(r, 150))
        ends.push(performance.now())
        return false
      },
    }
    await openWatcher({ service: slow, tickMs: 300 }).start()
    await until(() => starts.length >= 2)
    expect(starts[1]! - ends[0]!).toBeGreaterThan(290)
  })

  test.concurrent('watches .openaflow', async ({ world: { configFile, portsDir, claudeDir, copyFixture, register, service } }) => {
    // Resolved, so the expected paths match the ones the watcher builds (temp-paths-resolve-differently.md).
    const repo = await realpath(copyFixture('chess-web'))
    await register(repo)
    const board = await service().build()
    const targets = watchTargets(board, { configFile, portsDir, claudeDir })
    const dir = join(repo, '.openaflow')
    const target = targets.find((t) => t.dir === dir)
    expect(target?.depth).toBe(5)
    // pod-docs is still watched beside it.
    expect(targets.some((t) => t.dir === join(repo, 'pod-docs'))).toBe(true)
    const keep = (rel: string, isDir: boolean | undefined) => target!.keep(join(dir, ...rel.split('/')), isDir)
    expect(keep('', true)).toBe(true)
    expect(keep('workflows', true)).toBe(true)
    expect(keep('workflows/claude-pod', undefined)).toBe(true)
    expect(keep('workflows/claude-pod/state/plans/archive/x.md', false)).toBe(true)
    expect(keep('workflows/claude-pod/workflow.json', false)).toBe(true)
    expect(keep('workflows/claude-pod/workflow.json.bak', false)).toBe(false)
    expect(keep('workflows/claude-pod/other.json', false)).toBe(false)
    expect(keep('workflows/claude-pod/state/notes.txt', false)).toBe(false)
  })

  test.concurrent('view files rebuild', async ({ world: { copyFixture, register, service, openWatcher } }) => {
    const repo = await realpath(copyFixture('chess-web'))
    await register(repo)
    const { service: svc, quiet } = tracked(service())
    let builds = 0
    const counting: BoardService = { build: () => (builds++, svc.build()), refreshGh: svc.refreshGh }
    // Every event a watch passes on schedules a rebuild, so the paths it passes on show what rebuilds.
    const passed: string[] = []
    const watch = ((dir: string, opts: Parameters<typeof chokidarWatch>[1]) => {
      const w = chokidarWatch(dir, opts)
      w.on('all', (_event, p) => passed.push(resolve(p)))
      return w
    }) as typeof chokidarWatch
    const watcher = openWatcher({ service: counting, tickMs: 1e9, watch })
    await watcher.start()
    // An event's build starts one quiet spell after it, so wait that long before waiting for quiet.
    const settle = async () => {
      await sleep(DEBOUNCE_MS + 200)
      await quiet(800)
    }
    // Folders always count, so they are made first, and only the files below are counted.
    await mkdir(join(repo, 'pod-docs', 'reports', 'x'), { recursive: true })
    await settle()

    let before = builds
    await writeFile(join(repo, 'pod-docs', 'reports', 'x.html'), '<p>report</p>')
    await until(() => builds > before)
    await settle()
    // A file in a subfolder of reports/ gives none. A kept file written after it marks when its event would have come;
    // counting builds instead would also count a late event of the earlier write on a busy machine.
    const jpg = join(repo, 'pod-docs', 'reports', 'x', 'a.jpg')
    const fence = join(repo, 'pod-docs', 'reports', 'y.html')
    await writeFile(jpg, 'jpg')
    await sleep(500)
    await writeFile(fence, '<p>later</p>')
    await until(() => passed.includes(fence))
    await sleep(500)
    expect(passed).not.toContain(jpg)
    expect(passed).toContain(join(repo, 'pod-docs', 'reports', 'x.html'))
  }, 60_000)

  test.concurrent('view files rebuild: the files each watch keeps', async ({ world: { configFile, portsDir, claudeDir, copyFixture, register, service } }) => {
    const repo = await realpath(copyFixture('chess-web'))
    await register(repo)
    const targets = watchTargets(await service().build(), { configFile, portsDir, claudeDir })
    const keeper = (dir: string) => {
      const target = targets.find((t) => t.dir === dir)!
      return (rel: string, isDir: boolean | undefined = false) => target.keep(join(dir, ...rel.split('/')), isDir)
    }
    const pod = keeper(join(repo, 'pod-docs'))
    const flow = keeper(join(repo, '.openaflow'))
    const state = 'workflows/claude-pod/state'
    for (const folder of ['reports', 'design-drafts', 'research']) {
      for (const name of ['x.html', 'a.png', 'a b.webp', 'notes.txt']) {
        expect(pod(`${folder}/${name}`)).toBe(true)
        expect(flow(`${state}/${folder}/${name}`)).toBe(true)
      }
      // A file in a subfolder, and one in another folder, are dropped.
      expect(pod(`${folder}/x/a.jpg`)).toBe(false)
      expect(flow(`${state}/${folder}/x/a.jpg`)).toBe(false)
    }
    for (const rel of ['x.html', 'ideas/x.html', 'plans/x.html', 'reports.html']) expect(pod(rel)).toBe(false)
    // Only a workflow's own state folder counts, not one at another depth.
    for (const rel of ['workflows/claude-pod/reports/x.html', `${state}/x.html`, 'reports/x.html', 'workflows/reports/x.html', `${state}/plans/x.html`]) {
      expect(flow(rel)).toBe(false)
    }
    expect(flow(`${state}/nested/reports/x.html`)).toBe(false)
    expect(flow('workflows/claude-pod/other/reports/x.html')).toBe(false)
    expect(flow('other/claude-pod/state/reports/x.html')).toBe(false)
  })
})
