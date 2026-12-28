import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import type { JobControl, SessionEnder } from './session-ender.ts'
import { createSessionRoster, FLUSH_LIMIT_MS } from './session-roster.ts'

const A = 'aaaaaaaa-0000-4000-8000-000000000001'
const B = 'bbbbbbbb-0000-4000-8000-000000000002'
const C = 'cccccccc-0000-4000-8000-000000000003'
const D = 'dddddddd-0000-4000-8000-000000000004'
const STOP = (id: string) => ['/usr/bin/systemctl', '--user', 'stop', `openaflow-run-${id}.scope`]

type Deferred = { promise: Promise<void>; resolve(): void }
const deferred = (): Deferred => {
  let resolve = () => {}
  const promise = new Promise<void>((r) => (resolve = r))
  return { promise, resolve }
}

function setup(o: { platform?: NodeJS.Platform; jobs?: JobControl; flush?: () => Promise<unknown> } = {}) {
  const calls: string[] = []
  const pending: Deferred[] = []
  const ender: SessionEnder = {
    end: vi.fn((id: string, pid: number, stop?: string[]) => {
      calls.push(`end ${id.slice(0, 1)} ${pid} ${stop ? 'stop' : '-'}`)
      const d = deferred()
      pending.push(d)
      return d.promise
    }),
    sweep: vi.fn((id: string, stop?: string[]) => {
      calls.push(`sweep ${id.slice(0, 1)} ${stop ? 'stop' : '-'}`)
      const d = deferred()
      pending.push(d)
      return d.promise
    }),
  }
  const flush = vi.fn(o.flush ?? (async () => void calls.push('flush')))
  const log = vi.fn()
  const roster = createSessionRoster({ platform: o.platform ?? 'linux', ender, jobs: o.jobs, flush, log })
  const finish = () => {
    for (const d of pending.splice(0)) d.resolve()
  }
  return { roster, calls, finish, flush, log, ender }
}

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

describe('end all', () => {
  test('flushes first, then ends live ones and sweeps ended ones, all at once', async () => {
    const { roster, calls, finish, flush } = setup()
    roster.starting(A, STOP(A))
    roster.started(A, 1000)
    roster.starting(B, STOP(B))
    roster.started(B, 2000)
    roster.ended(B)
    roster.starting(C) // still waiting for its pid
    roster.setLabels([{ id: A, label: 'chess · plan-x' }])
    expect(roster.live().map((s) => [s.id, s.pid, s.label])).toEqual([
      [A, 1000, 'chess · plan-x'],
      [C, 0, undefined],
    ])
    let done = false
    const p = roster.endAll().then(() => (done = true))
    await vi.advanceTimersByTimeAsync(0)
    expect(flush).toHaveBeenCalledOnce()
    // Every end began before any finished.
    expect(calls).toEqual(['flush', 'end a 1000 stop', 'sweep b stop', 'end c 0 -'])
    expect(done).toBe(false)
    finish()
    await p
    expect(roster.live()).toEqual([])
    expect(roster.sessions().map((s) => s.state)).toEqual(['ended', 'ended', 'ended'])
  })

  test('a hung flush waits only 2 s; a failed flush waits for nothing', async () => {
    const hung = setup({ flush: () => new Promise(() => {}) })
    hung.roster.starting(A)
    hung.roster.started(A, 1000)
    void hung.roster.endAll()
    await vi.advanceTimersByTimeAsync(FLUSH_LIMIT_MS - 1)
    expect(hung.calls).toEqual([])
    await vi.advanceTimersByTimeAsync(1)
    expect(hung.calls).toEqual(['end a 1000 -'])

    const failed = setup({ flush: () => Promise.reject(new Error('host gone')) })
    failed.roster.started(A, 1000)
    void failed.roster.endAll()
    await vi.advanceTimersByTimeAsync(0)
    expect(failed.calls).toEqual(['end a 1000 -'])
  })

  test('a second endAll while one runs is the same; after it, only new sessions are ended', async () => {
    const { roster, calls, finish, flush } = setup()
    roster.started(A, 1000)
    const one = roster.endAll()
    const two = roster.endAll()
    await vi.advanceTimersByTimeAsync(0)
    // The host's exit for A arrives during the end: no second sweep later.
    roster.ended(A)
    finish()
    await Promise.all([one, two])
    expect(calls).toEqual(['flush', 'end a 1000 -'])
    roster.started(D, 4000)
    const three = roster.endAll()
    await vi.advanceTimersByTimeAsync(0)
    finish()
    await three
    expect(calls).toEqual(['flush', 'end a 1000 -', 'flush', 'end d 4000 -'])
    expect(flush).toHaveBeenCalledTimes(2)
  })

  test('an ender that throws still lets endAll resolve', async () => {
    const { roster, ender, log } = setup()
    vi.mocked(ender.end).mockImplementation(() => Promise.reject(new Error('boom')))
    roster.started(A, 1000)
    await expect(roster.endAll()).resolves.toBeUndefined()
    expect(ender.end).toHaveBeenCalledOnce()
    expect(log.mock.calls).toEqual([['openaflow desktop: session end failed: Error: boom']])
  })

  test('a pid that arrives after its session was ended at pid 0 is ended once with it', async () => {
    const jobs = { assign: vi.fn(async () => true), close: vi.fn(async () => {}), dispose: vi.fn() }
    const { roster, calls, finish } = setup({ platform: 'win32', jobs })
    roster.starting(C, STOP(C))
    const p = roster.endAll()
    await vi.advanceTimersByTimeAsync(0)
    roster.started(C, 3000)
    roster.started(C, 3000)
    await vi.advanceTimersByTimeAsync(0)
    finish()
    await vi.advanceTimersByTimeAsync(0)
    finish()
    await p
    expect(calls).toEqual(['flush', 'end c 0 stop', 'end c 3000 stop'])
    // It ends now, so a job would come too late.
    expect(jobs.assign).not.toHaveBeenCalled()
    expect(roster.live()).toEqual([])
  })
})

describe('end one session', () => {
  const live = (o?: Parameters<typeof setup>[0]) => {
    const s = setup(o)
    s.roster.starting(A, STOP(A))
    s.roster.started(A, 1000)
    s.roster.started(B, 2000)
    return s
  }

  test('saves the screen, ends the tree once with its own stop, and leaves the rest', async () => {
    const { roster, calls, finish } = live()
    const done = vi.fn()
    const one = roster.end(A).then(done)
    const two = roster.end(A).then(done)
    await vi.advanceTimersByTimeAsync(0)
    // One more while the ender runs, after the program itself went.
    roster.ended(A)
    const three = roster.end(A).then(done)
    await vi.advanceTimersByTimeAsync(0)
    expect(calls.filter((c) => c !== 'flush')).toEqual(['end a 1000 stop'])
    expect(calls[0]).toBe('flush')
    expect(done).not.toHaveBeenCalled()
    // Something of it still runs, so a quit has to wait.
    expect(roster.live().map((s) => [s.id, s.state])).toEqual([[A, 'ended'], [B, 'live']])
    finish()
    await Promise.all([one, two, three])
    expect(roster.live().map((s) => s.id)).toEqual([B])
    for (const id of [A, C]) await expect(roster.end(id)).rejects.toThrow('no session')
    expect(calls.filter((c) => c !== 'flush')).toEqual(['end a 1000 stop'])
  })

  test('a quit waits for it, also when it comes before the end began', async () => {
    for (const early of [true, false]) {
      let flushed = () => {}
      const { roster, calls, finish } = live(early ? { flush: () => new Promise<void>((r) => (flushed = r)) } : {})
      const mayEnd = vi.fn(async () => {})
      const settled = { one: false, all: false }
      const one = roster.end(A, mayEnd).then(() => (settled.one = true))
      await vi.advanceTimersByTimeAsync(0)
      const all = roster.endAll().then(() => (settled.all = true))
      if (early) await vi.advanceTimersByTimeAsync(FLUSH_LIMIT_MS)
      flushed()
      await vi.advanceTimersByTimeAsync(0)
      expect(calls.filter((c) => c !== 'flush')).toEqual(['end a 1000 stop', 'end b 2000 -'])
      expect(settled).toEqual({ one: false, all: false })
      finish()
      await Promise.all([one, all])
      expect(roster.live()).toEqual([])
    }
  })

  test('asks last, after the screens: a refusal ends nothing, and one that needs no answer still goes on', async () => {
    const { roster, calls, finish } = live()
    const mayEnd = vi.fn(async () => {
      calls.push('may')
      throw new Error('typed')
    })
    await expect(roster.end(A, mayEnd)).rejects.toThrow('typed')
    expect(calls).toEqual(['flush', 'may'])
    expect(roster.live().map((s) => [s.id, s.state])).toEqual([[A, 'live'], [B, 'live']])

    const refused = roster.end(A, mayEnd).catch((err: Error) => err.message)
    const forced = roster.end(A)
    await vi.advanceTimersByTimeAsync(0)
    finish()
    await forced
    // Either word is true by then; the session ended once.
    await refused
    expect(calls.filter((c) => c.startsWith('end'))).toEqual(['end a 1000 stop'])
  })

  test('one that exits by itself meanwhile has nothing to end; one with no pid yet ends again with it', async () => {
    const { roster, calls, finish } = live()
    await expect(roster.end(A, async () => roster.ended(A))).rejects.toThrow('no session')
    expect(calls).toEqual(['flush'])

    roster.starting(C, STOP(C))
    const p = roster.end(C)
    await vi.advanceTimersByTimeAsync(0)
    roster.started(C, 3000)
    await vi.advanceTimersByTimeAsync(0)
    finish()
    await p
    expect(calls.slice(2)).toEqual(['end c 0 stop', 'end c 3000 stop'])
    finish()
  })
})

describe('sweeps', () => {
  test('a server sweep skips live and pid-waiting ids and sweeps the rest', async () => {
    const { roster, calls, finish } = setup()
    roster.started(A, 1000)
    roster.starting(B, STOP(B))
    roster.started(C, 3000)
    roster.ended(C)
    const p = roster.sweep([{ id: A, stop: STOP(A) }, { id: B }, { id: C }, { id: D, stop: STOP(D) }])
    await vi.advanceTimersByTimeAsync(0)
    finish()
    await p
    expect(calls).toEqual(['sweep c -', 'sweep d stop'])
    // Each id once.
    await roster.sweep([{ id: C }, { id: D }])
    expect(calls).toEqual(['sweep c -', 'sweep d stop'])
  })

  test('lost ids are swept once, with their own stop', async () => {
    const { roster, calls, finish } = setup()
    roster.starting(A, STOP(A))
    roster.started(A, 1000)
    roster.started(B, 2000)
    const p = roster.lost([A, B])
    const again = roster.lost([A])
    await vi.advanceTimersByTimeAsync(0)
    finish()
    await Promise.all([p, again])
    expect(calls).toEqual(['sweep a stop', 'sweep b -'])
    expect(roster.live()).toEqual([])
    // Neither a later quit nor a server sweep takes them again.
    const q = roster.endAll()
    await vi.advanceTimersByTimeAsync(0)
    finish()
    await q
    await roster.sweep([{ id: A }, { id: B }])
    expect(calls).toEqual(['sweep a stop', 'sweep b -', 'flush'])
  })
})

describe('jobs', () => {
  const jobsFake = (answer: () => Promise<boolean>) => ({ assign: vi.fn(answer), close: vi.fn(async () => {}), dispose: vi.fn() })

  test('started assigns the job on Windows only', async () => {
    const win = jobsFake(async () => true)
    const w = setup({ platform: 'win32', jobs: win })
    vi.setSystemTime(1_794_788_430_229)
    w.roster.starting(A)
    await vi.advanceTimersByTimeAsync(300)
    w.roster.started(A, 1000)
    await vi.advanceTimersByTimeAsync(0)
    // The time main asked for the start: the helper finds what the program started by it, even once the program is gone.
    expect(win.assign.mock.calls).toEqual([[A, 1000, 1_794_788_430_229]])
    expect(w.log).not.toHaveBeenCalled()

    const lin = jobsFake(async () => true)
    const l = setup({ platform: 'linux', jobs: lin })
    l.roster.started(A, 1000)
    await vi.advanceTimersByTimeAsync(0)
    expect(lin.assign).not.toHaveBeenCalled()
  })

  test('a refused or failed assign logs one line and the session stays live', async () => {
    const refused = setup({ platform: 'win32', jobs: jobsFake(async () => false) })
    refused.roster.started(A, 1000)
    await vi.advanceTimersByTimeAsync(0)
    expect(refused.log.mock.calls).toEqual([['openaflow desktop: session aaaaaaaa program not in its job; an end uses taskkill too']])
    const failed = setup({ platform: 'win32', jobs: jobsFake(() => Promise.reject(new Error('helper gone'))) })
    failed.roster.started(A, 1000)
    await vi.advanceTimersByTimeAsync(0)
    expect(failed.log.mock.calls).toEqual([['openaflow desktop: session aaaaaaaa program not in its job; an end uses taskkill too']])
    expect(failed.roster.live().map((s) => s.id)).toEqual([A])
  })
})
