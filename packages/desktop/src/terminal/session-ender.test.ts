import { spawn, spawnSync, type ChildProcess } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { accessSync, constants, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { connect } from 'node:net'
import { tmpdir } from 'node:os'
import { delimiter, isAbsolute, join } from 'node:path'
import { launchGpgAgent } from '@openaflow/server/testing'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { procReader, readStat } from './proc-scan.ts'
import {
  createSessionEnder,
  HUP_WAIT_MS,
  LEFT_CHECK_MS,
  realEnderOs,
  STOP_LIMIT_MS,
  TERM_WAIT_MS,
  WINDOWS_WAIT_MS,
  type EnderOs,
  type JobControl,
  type Signal,
} from './session-ender.ts'

const MARKER = '6f1c2a9e-1111-4222-8333-944455556666'
const MAIN = process.pid
const PARENT = process.ppid
const HOST = 5000900
const SERVER = 5000901

type Proc = {
  pid: number
  ppid: number
  pgid: number
  start: number
  env?: string[]
  /** The signals it ignores. */
  ignores?: Signal[]
  /** It ends this long after a signal it doesn't ignore. */
  dieAfterMs?: number
}

const marked = [`OPENAFLOW_RUN=${MARKER}`]

/** A fake OS: a process table that `kill` changes, and one ordered list of what was asked. */
function fakeOs(procs: Proc[]) {
  const table = new Map(procs.map((p) => [p.pid, { ...p }]))
  const calls: string[] = []
  let stop: { resolve(): void; reject(err: Error): void; limit: number } | undefined
  const deliver = (p: Proc, sig: Signal) => {
    if (sig !== 'SIGKILL' && p.ignores?.includes(sig)) return
    const end = () => {
      if (table.get(p.pid) === p) table.delete(p.pid)
    }
    if (p.dieAfterMs && sig !== 'SIGKILL') setTimeout(end, p.dieAfterMs)
    else end()
  }
  const os: EnderOs & { calls: string[]; table: typeof table } = {
    calls,
    table,
    proc: {
      pids: () => {
        calls.push('scan')
        return [...table.keys()]
      },
      stat(pid) {
        const p = table.get(pid)
        if (!p) return null
        return `${pid} (node) S ${p.ppid} ${p.pgid} ${p.pgid} 0 -1 0 0 0 0 0 0 0 0 0 20 0 1 0 ${p.start} 1000 10\n`
      },
      environ(pid) {
        const p = table.get(pid)
        return p ? (p.env ?? ['PATH=/usr/bin']).map((e) => `${e}\0`).join('') : null
      },
    },
    kill(pid, sig) {
      calls.push(`${sig} ${pid}`)
      const targets = pid < 0 ? [...table.values()].filter((p) => p.pgid === -pid) : [table.get(pid)].filter((p) => p !== undefined)
      if (targets.length === 0) throw Object.assign(new Error('ESRCH'), { code: 'ESRCH' })
      for (const p of targets) deliver(p, sig)
    },
    runStop(argv, limit) {
      calls.push(`stop ${argv.join(' ')}`)
      return new Promise((resolve, reject) => {
        stop = { resolve, reject, limit }
      })
    },
    taskkill: vi.fn(async (pid: number) => {
      calls.push(`taskkill ${pid}`)
      table.delete(pid)
    }),
    alive: (pid) => table.has(pid),
  }
  return { os, stopCall: () => stop }
}

/** The usual session: a group leader with a child, a detached child, and a marked orphan. */
const tree = (o: { ignore?: Signal[] } = {}): Proc[] => [
  { pid: 1, ppid: 0, pgid: 1, start: 1 },
  { pid: HOST, ppid: MAIN, pgid: HOST, start: 50 },
  { pid: 5001000, ppid: HOST, pgid: 5001000, start: 100, env: marked },
  { pid: 5001001, ppid: 5001000, pgid: 5001000, start: 101, env: marked, ignores: o.ignore?.filter((s) => s === 'SIGHUP') },
  { pid: 5001002, ppid: 5001000, pgid: 5001002, start: 102, env: marked, ignores: o.ignore },
  { pid: 5001004, ppid: 1, pgid: 5001004, start: 104, env: marked, ignores: o.ignore },
]

function setup(procs: Proc[], o: { platform?: NodeJS.Platform; jobs?: JobControl } = {}) {
  const { os, stopCall } = fakeOs(procs)
  const log = vi.fn()
  const ender = createSessionEnder({
    platform: o.platform ?? 'linux',
    os,
    jobs: o.jobs,
    protectedPids: () => [HOST, SERVER],
    log,
  })
  return { os, stopCall, log, ender }
}

/** Runs `p` under fake timers and answers how long it took. */
async function timed(p: Promise<void>, stepMs = 50, capMs = 20_000) {
  const t0 = Date.now()
  let done = false
  void p.then(() => (done = true))
  while (!done && Date.now() - t0 < capMs) await vi.advanceTimersByTimeAsync(stepMs)
  expect(done).toBe(true)
  return Date.now() - t0
}

const signals = (calls: string[]) => calls.filter((c) => c.startsWith('SIG'))

describe('fake OS', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  test('linux order', async () => {
    const { os, stopCall, log, ender } = setup(tree({ ignore: ['SIGHUP', 'SIGTERM'] }))
    const p = ender.end(MARKER, 5001000, ['/usr/bin/systemctl', '--user', 'stop', 'x.scope'])
    stopCall()?.resolve()
    const ms = await timed(p)
    const order = os.calls.filter((c, i, all) => c !== 'scan' || all.indexOf('scan') === i)
    expect(order.slice(0, 3)).toEqual(['stop /usr/bin/systemctl --user stop x.scope', 'scan', 'SIGHUP -5001000'])
    const firstTerm = order.findIndex((c) => c.startsWith('SIGTERM'))
    const firstKill = order.findIndex((c) => c.startsWith('SIGKILL'))
    expect(firstTerm).toBeGreaterThan(2)
    expect(firstKill).toBeGreaterThan(firstTerm)
    expect(order).toContain('SIGTERM -5001000')
    expect(order).toContain('SIGTERM 5001004')
    expect(order).toContain('SIGKILL 5001002')
    expect(order).toContain('SIGKILL 5001004')
    expect(os.table.has(5001002) || os.table.has(5001004)).toBe(false)
    expect(ms).toBeGreaterThanOrEqual(HUP_WAIT_MS + TERM_WAIT_MS)
    expect(ms).toBeLessThanOrEqual(HUP_WAIT_MS + TERM_WAIT_MS + LEFT_CHECK_MS + 200)
    expect(log).not.toHaveBeenCalled()
  })

  test('linux order: all gone after SIGHUP ends the waits early and sends nothing more', async () => {
    const { os, ender } = setup([
      { pid: 5001000, ppid: HOST, pgid: 5001000, start: 100, env: marked },
      { pid: 5001001, ppid: 5001000, pgid: 5001000, start: 101 },
    ])
    const ms = await timed(ender.end(MARKER, 5001000))
    expect(signals(os.calls)).toEqual(['SIGHUP -5001000'])
    expect(ms).toBeLessThan(500)
  })

  test('linux order: a group that ends at SIGTERM sends no SIGKILL', async () => {
    const { os, ender } = setup(tree({ ignore: ['SIGHUP'] }))
    const ms = await timed(ender.end(MARKER, 5001000))
    expect(signals(os.calls).some((c) => c.startsWith('SIGKILL'))).toBe(false)
    expect(ms).toBeGreaterThanOrEqual(HUP_WAIT_MS)
    expect(ms).toBeLessThan(HUP_WAIT_MS + 500)
  })

  test('linux order: survivors after SIGKILL log one line', async () => {
    const procs = tree()
    const { os, log, ender } = setup(procs)
    // A process in uninterruptible sleep: no signal ends it.
    os.kill = vi.fn((pid: number, sig: Signal) => void os.calls.push(`${sig} ${pid}`))
    await timed(ender.end(MARKER, 5001000))
    expect(log.mock.calls).toEqual([['openaflow desktop: session 6f1c2a9e left 4 processes']])
  })

  test('never signals', async () => {
    const { os, ender } = setup([
      { pid: 1, ppid: 0, pgid: 1, start: 1, env: marked },
      { pid: MAIN, ppid: PARENT, pgid: MAIN, start: 2, env: marked },
      { pid: PARENT, ppid: 1, pgid: PARENT, start: 3, env: marked },
      { pid: HOST, ppid: MAIN, pgid: MAIN, start: 4, env: marked },
      { pid: SERVER, ppid: MAIN, pgid: MAIN, start: 5, env: marked },
      { pid: 5001000, ppid: HOST, pgid: 5001000, start: 100, env: marked, ignores: ['SIGHUP', 'SIGTERM'] },
      { pid: 5001005, ppid: 1, pgid: 5001005, start: 105, env: marked },
    ])
    // 5001005 ends after the snapshot, and a new process takes its pid.
    const p = ender.end(MARKER, 5001000)
    os.table.set(5001005, { pid: 5001005, ppid: 1, pgid: 5001005, start: 999, env: marked })
    await timed(p)
    const hit = signals(os.calls).map((c) => Number(c.split(' ')[1]))
    for (const pid of [1, -1, 0, MAIN, -MAIN, PARENT, -PARENT, HOST, -HOST, SERVER, -SERVER, 5001005, -5001005]) expect(hit).not.toContain(pid)
    expect(hit).toContain(5001000)
  })

  test('never signals: a root in main’s group, or pid 1, gets no group signal', async () => {
    const { os, ender } = setup([
      { pid: MAIN, ppid: PARENT, pgid: MAIN, start: 2 },
      { pid: 5001000, ppid: MAIN, pgid: MAIN, start: 100, env: marked },
    ])
    await timed(ender.end(MARKER, 5001000))
    expect(signals(os.calls).every((c) => !c.includes(' -'))).toBe(true)
    expect(signals(os.calls)).toContain('SIGHUP 5001000')
    const one = setup([{ pid: 1, ppid: 0, pgid: 1, start: 1, env: marked }])
    await timed(one.ender.end(MARKER, 1))
    expect(signals(one.os.calls)).toEqual([])
  })

  test('never signals: a group that holds a kept pid goes one by one', async () => {
    // The server sits in the root's own group: the group is never signalled, the root alone is.
    const { os, ender } = setup([
      { pid: 5001000, ppid: HOST, pgid: 5001000, start: 100, env: marked, ignores: ['SIGHUP'] },
      { pid: SERVER, ppid: MAIN, pgid: 5001000, start: 5 },
    ])
    await timed(ender.end(MARKER, 5001000))
    expect(signals(os.calls)).toEqual(['SIGHUP 5001000', 'SIGTERM 5001000'])
  })

  test('never signals: a group id taken by a stranger after the snapshot', async () => {
    const { os, ender } = setup([
      { pid: 5001000, ppid: HOST, pgid: 5001000, start: 100, env: marked },
      { pid: 5001004, ppid: 1, pgid: 5001004, start: 104, env: marked, ignores: ['SIGHUP'] },
    ])
    // The root ends at SIGHUP; a new process gets its pid and leads a group of the same id.
    const kill = os.kill
    os.kill = (pid, sig) => {
      kill(pid, sig)
      if (sig === 'SIGHUP') os.table.set(5001000, { pid: 5001000, ppid: 1, pgid: 5001000, start: 999 })
    }
    await timed(ender.end(MARKER, 5001000))
    expect(signals(os.calls)).toEqual(['SIGHUP -5001000', 'SIGTERM 5001004'])
    expect(os.table.has(5001000)).toBe(true)
  })

  test('stop command edges', async () => {
    // Fails: one line, and the signals go on.
    const a = setup(tree())
    const pa = a.ender.end(MARKER, 5001000, ['/bin/false'])
    a.stopCall()?.reject(new Error('exit 1'))
    await timed(pa)
    expect(signals(a.os.calls)[0]).toBe('SIGHUP -5001000')
    expect(a.log.mock.calls).toEqual([['openaflow desktop: session 6f1c2a9e stop command failed: exit 1']])
    // Hangs: the runner is told to give up at 6 s, and the end is done within 7 s.
    const b = setup(tree({ ignore: ['SIGHUP', 'SIGTERM'] }))
    const pb = b.ender.end(MARKER, 5001000, ['/usr/bin/sleep', '60'])
    const call = b.stopCall()
    expect(call?.limit).toBe(STOP_LIMIT_MS)
    setTimeout(() => call?.reject(new Error('no exit in 6 s')), STOP_LIMIT_MS)
    const ms = await timed(pb)
    expect(ms).toBeLessThanOrEqual(7_000)
    expect(signals(b.os.calls)).toContain('SIGKILL 5001004')
    expect(b.log.mock.calls).toEqual([['openaflow desktop: session 6f1c2a9e stop command failed: no exit in 6 s']])
    // A runner that throws at once counts as a failure too.
    const c = setup(tree())
    c.os.runStop = () => {
      throw new Error('ENOENT')
    }
    await timed(c.ender.end(MARKER, 5001000, ['/missing']))
    expect(c.log.mock.calls).toEqual([['openaflow desktop: session 6f1c2a9e stop command failed: ENOENT']])
    expect(signals(c.os.calls)[0]).toBe('SIGHUP -5001000')
  })

  test('no pid', async () => {
    const a = setup(tree())
    await timed(a.ender.end(MARKER, 0))
    expect(signals(a.os.calls).some((c) => c.startsWith('SIGHUP'))).toBe(false)
    expect(signals(a.os.calls).sort()).toEqual(['SIGTERM 5001000', 'SIGTERM 5001001', 'SIGTERM 5001002', 'SIGTERM 5001004'])

    const b = setup(tree({ ignore: ['SIGTERM'] }).filter((p) => p.pid !== 5001000 && p.pid !== 5001001))
    const pb = b.ender.sweep(MARKER, ['/usr/bin/systemctl', '--user', 'stop', 'x.scope'])
    b.stopCall()?.resolve()
    const ms = await timed(pb)
    expect(b.os.calls[0]).toBe('stop /usr/bin/systemctl --user stop x.scope')
    expect(signals(b.os.calls)).toEqual(['SIGTERM 5001002', 'SIGTERM 5001004', 'SIGKILL 5001002', 'SIGKILL 5001004'])
    expect(ms).toBeGreaterThanOrEqual(TERM_WAIT_MS)
    expect(ms).toBeLessThanOrEqual(TERM_WAIT_MS + LEFT_CHECK_MS + 200)

    // Nothing holds the marker: no signal, no line, no wait.
    const c = setup([{ pid: 5002000, ppid: 1, pgid: 5002000, start: 200 }])
    expect(await timed(c.ender.sweep(MARKER))).toBeLessThan(100)
    expect(signals(c.os.calls)).toEqual([])
    expect(c.log).not.toHaveBeenCalled()
  })

  test('windows', async () => {
    const order: string[] = []
    const jobs: JobControl = {
      assign: vi.fn(async () => true),
      close: vi.fn(async (id: string) => void order.push(`close ${id}`)),
      dispose: vi.fn(),
    }
    const a = setup([{ pid: 5004000, ppid: 1, pgid: 5004000, start: 1 }], { platform: 'win32', jobs })
    a.os.taskkill = vi.fn(async (pid: number) => {
      order.push(`taskkill ${pid}`)
      a.os.table.delete(pid)
    })
    await timed(a.ender.end(MARKER, 5004000, ['/usr/bin/systemctl']))
    expect(order).toEqual([`close ${MARKER}`, 'taskkill 5004000'])
    expect(a.os.calls.some((c) => c.startsWith('stop') || c === 'scan' || c.startsWith('SIG'))).toBe(false)
    expect(a.log).not.toHaveBeenCalled()

    // A survivor: taskkill ends nothing; one line after 3 s.
    const b = setup([{ pid: 5004001, ppid: 1, pgid: 5004001, start: 1 }], { platform: 'win32', jobs })
    b.os.taskkill = vi.fn(async () => {})
    const ms = await timed(b.ender.end(MARKER, 5004001))
    expect(ms).toBeGreaterThanOrEqual(WINDOWS_WAIT_MS)
    expect(ms).toBeLessThan(WINDOWS_WAIT_MS + 300)
    expect(b.log.mock.calls).toEqual([['openaflow desktop: session 6f1c2a9e left 1 processes']])

    // Pid 0 and a sweep only close the job; a hung taskkill still ends the wait at 3 s.
    order.length = 0
    const c = setup([], { platform: 'win32', jobs })
    await timed(c.ender.end(MARKER, 0))
    await timed(c.ender.sweep(MARKER))
    expect(order).toEqual([`close ${MARKER}`, `close ${MARKER}`])
    expect(c.os.taskkill).not.toHaveBeenCalled()
    const d = setup([{ pid: 5004002, ppid: 1, pgid: 5004002, start: 1 }], { platform: 'win32', jobs })
    d.os.taskkill = () => new Promise(() => {})
    expect(await timed(d.ender.end(MARKER, 5004002))).toBeLessThan(WINDOWS_WAIT_MS + 300)

    // A job close that fails logs one line and the taskkill goes on; a protected pid is never taken.
    const e = setup([{ pid: SERVER, ppid: 1, pgid: SERVER, start: 1 }], {
      platform: 'win32',
      jobs: { ...jobs, close: async () => Promise.reject(new Error('helper gone')) },
    })
    await timed(e.ender.end(MARKER, SERVER))
    expect(e.os.taskkill).not.toHaveBeenCalled()
    expect(e.log.mock.calls).toEqual([['openaflow desktop: session 6f1c2a9e job close failed: helper gone']])
  })
})

// ---- Real processes (Linux). Every process here is one this test started, in its own group and marked. ----

const SCRIPT = `
import { spawn } from 'node:child_process'
import { appendFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { fileURLToPath } from 'node:url'
const me = fileURLToPath(import.meta.url)
const [role, out, clear] = process.argv.slice(2)
const report = (o) => appendFileSync(out, JSON.stringify({ role, pid: process.pid, ...o }) + '\\n')
const listen = () => new Promise((r) => { const s = createServer((c) => c.end(out)); s.listen(0, '127.0.0.1', () => r(s.address().port)) })
const keep = () => setInterval(() => {}, 1000)
const env = clear === 'clear' ? {} : process.env
if (role === 'leader') {
  spawn(process.execPath, [me, 'child', out], { stdio: 'ignore', windowsHide: true })
  // In a scope, a child that ignores SIGTERM would hold \`systemctl stop\` past its limit.
  if (clear !== 'clear') spawn(process.execPath, [me, 'stubborn', out], { stdio: 'ignore', windowsHide: true })
  spawn(process.execPath, [me, 'launcher', out, clear ?? ''], { stdio: 'ignore', detached: true, env, windowsHide: true })
  report({}); keep()
} else if (role === 'stubborn') {
  process.on('SIGHUP', () => {}); process.on('SIGTERM', () => {})
  report({ port: await listen() }); keep()
} else if (role === 'launcher') {
  const c = spawn(process.execPath, [me, 'orphan', out], { stdio: 'ignore', detached: true, env, windowsHide: true })
  c.unref(); report({ orphan: c.pid }); process.exit(0)
} else if (role === 'orphan') {
  report({ port: await listen() }); keep()
} else { report({}); keep() }
`

type Line = { role: string; pid: number; port?: number }

const findOnPath = (name: string) => {
  for (const dir of (process.env.PATH ?? '').split(delimiter)) {
    if (!isAbsolute(dir)) continue
    try {
      accessSync(join(dir, name), constants.X_OK)
      return join(dir, name)
    } catch {
      // Not here.
    }
  }
  return undefined
}

/** §6's probe, here only to decide whether the scope case can run. */
function probeScope(): { ok: true; run: string; ctl: string } | { ok: false; reason: string } {
  if (process.platform !== 'linux') return { ok: false, reason: 'not Linux' }
  const run = findOnPath('systemd-run')
  const ctl = findOnPath('systemctl')
  const yes = findOnPath('true')
  if (!run || !ctl || !yes) return { ok: false, reason: 'systemd-run, systemctl, or true is not on PATH' }
  const r = spawnSync(run, ['--user', '--scope', '--quiet', yes], { timeout: 5_000, stdio: 'pipe', windowsHide: true })
  if (r.status !== 0) return { ok: false, reason: `the probe answered ${r.error?.message ?? `exit ${r.status}`}: ${String(r.stderr).trim()}` }
  return { ok: true, run, ctl }
}

/**
 * True when our listener on the port is gone: the connect is refused, or another program that took the port since
 * answers. Each fixture listener answers with its own out-file path, which no other program knows.
 */
const portClosed = (port: number, token: string) =>
  new Promise<boolean>((resolve) => {
    const s = connect(port, '127.0.0.1')
    let got = ''
    s.setEncoding('utf8')
    s.on('data', (d) => (got += d))
    s.setTimeout(2_000, () => s.destroy())
    s.once('close', () => resolve(got !== token))
    s.once('error', () => {})
  })

describe.runIf(process.platform === 'linux')('real processes', () => {
  let dir = ''
  let leader: ChildProcess | undefined
  /** pid → start time of every process the tree reported, for the cleanup. */
  const started = new Map<number, string>()
  const proc = procReader()

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'openaflow-ender-'))
    writeFileSync(join(dir, 'tree.mjs'), SCRIPT)
  })

  afterEach(() => {
    // Ends only what this test started and still runs with the same start time.
    for (const [pid, start] of started) {
      if (readStat(proc, pid)?.startTime === start) {
        try {
          process.kill(pid, 'SIGKILL')
        } catch {
          // Gone.
        }
      }
    }
    started.clear()
    leader = undefined
    rmSync(dir, { recursive: true, force: true })
  })

  const lines = (): Line[] => {
    try {
      return readFileSync(join(dir, 'out.jsonl'), 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l) as Line)
    } catch {
      return []
    }
  }

  /** Waits until each role has reported and the orphan's launcher is gone. */
  async function ready(roles: string[]) {
    const until = Date.now() + 15_000
    for (;;) {
      const got = lines()
      const launcher = got.find((l) => l.role === 'launcher')
      if (roles.every((r) => got.some((l) => l.role === r)) && (!launcher || readStat(proc, launcher.pid) === null)) {
        for (const l of got) {
          const s = readStat(proc, l.pid)
          if (s) started.set(l.pid, s.startTime)
        }
        return Object.fromEntries(got.map((l) => [l.role, l])) as Record<string, Line>
      }
      if (Date.now() > until) throw new Error(`the tree didn't start: ${JSON.stringify(got)}`)
      await new Promise((r) => setTimeout(r, 50))
    }
  }

  const gone = (pid: number) => readStat(proc, pid)?.startTime !== started.get(pid)

  // A test that times out never reaches its own clean-up of the clock.
  afterEach(() => vi.useRealTimers())

  test('real tree ends', async () => {
    const marker = randomUUID()
    leader = spawn(process.execPath, [join(dir, 'tree.mjs'), 'leader', join(dir, 'out.jsonl')], {
      stdio: 'ignore',
      windowsHide: true,
      detached: true,
      env: { ...process.env, OPENAFLOW_RUN: marker },
    })
    const t = await ready(['leader', 'child', 'stubborn', 'launcher', 'orphan'])
    expect(readStat(proc, t.orphan!.pid)?.ppid).not.toBe(t.leader!.pid)
    // The check sees our listeners while they run.
    expect(await portClosed(t.stubborn!.port!, join(dir, 'out.jsonl'))).toBe(false)
    expect(await portClosed(t.orphan!.port!, join(dir, 'out.jsonl'))).toBe(false)
    const os = realEnderOs()
    const sent: string[] = []
    const kill = os.kill
    os.kill = (pid, sig) => {
      sent.push(`${sig} ${pid}`)
      kill(pid, sig)
    }
    const log = vi.fn()
    // Ten times faster than the clock until the SIGKILL: what must happen by then is what the assertions check.
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() })
    const wait = async (ms: number) => {
      const killed = sent.some((s) => s.startsWith('SIGKILL'))
      await new Promise((r) => setTimeout(r, killed ? ms : ms / 10))
      vi.setSystemTime(Date.now() + ms)
    }
    const ender = createSessionEnder({ platform: 'linux', os, protectedPids: () => [], log, wait })
    await ender.end(marker, leader.pid!).finally(() => vi.useRealTimers())
    for (const role of ['leader', 'child', 'stubborn', 'orphan']) expect(gone(t[role]!.pid), role).toBe(true)
    expect(sent).toContain(`SIGHUP -${t.leader!.pid}`)
    expect(sent).toContain(`SIGKILL ${t.stubborn!.pid}`)
    expect(await portClosed(t.stubborn!.port!, join(dir, 'out.jsonl'))).toBe(true)
    expect(await portClosed(t.orphan!.port!, join(dir, 'out.jsonl'))).toBe(true)
    expect(log).not.toHaveBeenCalled()
  }, 30_000)

  test('stop command edges: the real runner', async () => {
    const os = realEnderOs()
    await expect(os.runStop([process.execPath, '-e', 'process.exit(0)'], 5_000)).resolves.toBeUndefined()
    await expect(os.runStop([process.execPath, '-e', 'process.exit(3)'], 5_000)).rejects.toThrow('exit 3')
    await expect(os.runStop([join(dir, 'missing')], 5_000)).rejects.toThrow('ENOENT')
    // A hung command is killed at its limit.
    const pidFile = join(dir, 'hung.pid')
    const hung = os.runStop([process.execPath, '-e', `require('fs').writeFileSync(${JSON.stringify(pidFile)}, String(process.pid)); setInterval(() => {}, 1000)`], 1_500)
    await expect(hung).rejects.toThrow('no exit in 1.5 s')
    const pid = Number(readFileSync(pidFile, 'utf8'))
    expect(pid).toBeGreaterThan(1)
    const until = Date.now() + 2_000
    while (readStat(proc, pid) && Date.now() < until) await new Promise((r) => setTimeout(r, 50))
    expect(readStat(proc, pid)).toBeNull()
  })

  const scope = probeScope()
  if (!scope.ok) console.log(`session-ender › real scope skipped: ${scope.reason}`)

  test.runIf(scope.ok)('real scope', async () => {
    if (!scope.ok) return
    const marker = randomUUID()
    const unit = `openaflow-run-${marker}.scope`
    try {
      leader = spawn(scope.run, ['--user', '--scope', '--quiet', `--unit=${unit}`, process.execPath, join(dir, 'tree.mjs'), 'leader', join(dir, 'out.jsonl'), 'clear'], {
        stdio: 'ignore',
        windowsHide: true,
        detached: true,
        env: { ...process.env, OPENAFLOW_RUN: marker },
      })
      const t = await ready(['leader', 'child', 'launcher', 'orphan'])
      // The orphan cleared its env and left the tree: only the scope still holds it.
      expect(readFileSync(`/proc/${t.orphan!.pid}/environ`, 'latin1')).not.toContain(marker)
      expect(readStat(proc, t.orphan!.pid)?.ppid).not.toBe(t.leader!.pid)
      const log = vi.fn()
      const ender = createSessionEnder({ platform: 'linux', os: realEnderOs(), protectedPids: () => [], log })
      await ender.end(marker, leader.pid!, [scope.ctl, '--user', 'stop', unit])
      const until = Date.now() + 2_000
      while (!gone(t.orphan!.pid) && Date.now() < until) await new Promise((r) => setTimeout(r, 50))
      for (const role of ['leader', 'child', 'orphan']) expect(gone(t[role]!.pid), role).toBe(true)
      expect(await portClosed(t.orphan!.port!, join(dir, 'out.jsonl'))).toBe(true)
      expect(log).not.toHaveBeenCalled()
    } finally {
      spawnSync(scope.ctl, ['--user', 'stop', unit], { timeout: 5_000, stdio: 'ignore', windowsHide: true })
    }
  }, 30_000)

  const gpg = ['git', 'gpg', 'gpgconf', 'gpg-connect-agent', 'sh'].every((name) => findOnPath(name))
  if (scope.ok && !gpg) console.log('session-ender › signed commits skipped: git or gpg is not on PATH')

  test.runIf(scope.ok && gpg)('signed commits: gpg-agent and its passphrase outlive the run, and a server of the run does not', async () => {
    if (!scope.ok) return
    const marker = randomUUID()
    const unit = `openaflow-run-${marker}.scope`
    // A GPG home and a Git config of the test's own. The path is short: a socket's path has a length limit.
    const home = mkdtempSync('/tmp/oaf-gpg-')
    const repo = join(dir, 'repo')
    const env = { ...process.env, HOME: dir, GNUPGHOME: home, GIT_CONFIG_GLOBAL: join(dir, 'gitconfig'), GIT_CONFIG_NOSYSTEM: '1' }
    const run = (file: string, args: string[]) => {
      const r = spawnSync(file, args, { env, cwd: dir, encoding: 'utf8', timeout: 20_000, windowsHide: true })
      return { ok: r.status === 0, out: `${r.stdout}${r.stderr}` }
    }
    const must = (file: string, args: string[]) => {
      const r = run(file, args)
      if (!r.ok) throw new Error(`${file} ${args.join(' ')}: ${r.out}`)
      return r.out
    }
    /** This home's agent, asked with no autostart; 0 when none runs. */
    const agent = () => Number(/^D (\d+)/m.exec(run('gpg-connect-agent', ['--no-autostart', 'GETINFO pid', '/bye']).out)?.[1] ?? 0)
    try {
      // `gpg` may never ask here. `typed` stands in for the user who types the passphrase.
      writeFileSync(join(home, 'gpg.conf'), 'batch\npinentry-mode error\n')
      writeFileSync(join(dir, 'typed'), '#!/bin/sh\nexec gpg --pinentry-mode loopback --passphrase secret "$@"\n', { mode: 0o755 })
      must('gpg', ['--pinentry-mode', 'loopback', '--passphrase', 'secret', '--quick-gen-key', 'Test <test@example.com>', 'default', 'default', 'never'])
      must('gpgconf', ['--kill', 'all'])
      writeFileSync(env.GIT_CONFIG_GLOBAL, '[user]\n\tname = Test\n\temail = test@example.com\n\tsigningkey = test@example.com\n[commit]\n\tgpgsign = true\n')
      must('git', ['init', '-q', repo])
      const commit = ['-C', repo, 'commit', '-q', '--allow-empty', '-m', 'x']
      expect(run('git', commit).ok, 'no passphrase is known yet').toBe(false)
      must('gpgconf', ['--kill', 'all'])

      // Two starts at once, from an app that itself started inside a run.
      const log = vi.fn()
      const launch = () => launchGpgAgent({ repo, env: { ...env, OPENAFLOW_RUN: marker }, platform: 'linux', scope: { on: true, systemdRun: scope.run, systemctl: scope.ctl }, log })
      await Promise.all([launch(), launch()])

      const done = join(dir, 'committed')
      const script = `git -c gpg.program="$1" -C "$2" commit -q --allow-empty -m x && echo yes > "$3"; exec "$4" "$5" leader "$6" clear`
      leader = spawn(scope.run, ['--user', '--scope', '--quiet', `--unit=${unit}`, 'sh', '-c', script, 'sh', join(dir, 'typed'), repo, done, process.execPath, join(dir, 'tree.mjs'), join(dir, 'out.jsonl')], {
        stdio: 'ignore',
        windowsHide: true,
        detached: true,
        env: { ...env, OPENAFLOW_RUN: marker },
      })
      const t = await ready(['leader', 'child', 'launcher', 'orphan'])
      expect(readFileSync(done, 'utf8')).toBe('yes\n')
      const pid = agent()
      expect(pid).toBeGreaterThan(1)

      const ender = createSessionEnder({ platform: 'linux', os: realEnderOs(), protectedPids: () => [], log })
      await ender.end(marker, leader.pid!, [scope.ctl, '--user', 'stop', unit])
      for (const role of ['leader', 'child', 'orphan']) expect(gone(t[role]!.pid), role).toBe(true)
      expect(agent(), 'the same agent still runs').toBe(pid)
      expect(readFileSync(`/proc/${pid}/environ`, 'latin1')).not.toContain('OPENAFLOW_RUN')
      // Not in this process's scope either: that one can be a run's.
      expect(readFileSync(`/proc/${pid}/cgroup`, 'utf8')).not.toBe(readFileSync('/proc/self/cgroup', 'utf8'))

      // The next session's launch leaves the agent alone, and the next commit needs no passphrase.
      await launch()
      expect(agent()).toBe(pid)
      expect(run('git', commit)).toEqual({ ok: true, out: '' })
      expect(log).not.toHaveBeenCalled()
    } finally {
      spawnSync(scope.ctl, ['--user', 'stop', unit], { timeout: 5_000, stdio: 'ignore', windowsHide: true })
      run('gpgconf', ['--kill', 'all'])
      rmSync(home, { recursive: true, force: true })
    }
  }, 60_000)
})
