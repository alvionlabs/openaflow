import { spawn, spawnSync, type ChildProcess } from 'node:child_process'
import { EventEmitter } from 'node:events'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { connect } from 'node:net'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { afterAll, afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { ANSWER_MS, BIRTH_SLACK_MS, CLOSE_MS, createJobControl, helperCommand, type HelperChild, type SpawnHelper } from './windows-jobs.ts'

// A type check only: Node's own spawn, which main passes in, fits SpawnHelper. The `_` name says nothing reads it.
const _realSpawn: SpawnHelper = spawn

class FakeStream extends EventEmitter {
  written: string[] = []
  ended = false
  write(text: string): boolean {
    this.written.push(text)
    return true
  }
  end(): void {
    this.ended = true
  }
}

class FakeHelper extends EventEmitter {
  stdin = new FakeStream()
  stdout = new FakeStream()
  stderr = new FakeStream()
  killed = false
  kill(): boolean {
    this.killed = true
    return true
  }
  /** What the helper prints. */
  say(text: string): void {
    this.stdout.emit('data', Buffer.from(text))
  }
  /** The lines main wrote to the helper. */
  lines(): string[] {
    return this.stdin.written.join('').split('\n').filter(Boolean)
  }
}

function setup(platform: NodeJS.Platform = 'win32') {
  const helpers: FakeHelper[] = []
  const calls: { file: string; args: string[]; options: unknown }[] = []
  const log = vi.fn<(line: string) => void>()
  const fakeSpawn: SpawnHelper = (file, args, options) => {
    calls.push({ file, args, options })
    const h = new FakeHelper()
    helpers.push(h)
    return h as unknown as HelperChild
  }
  const jobs = createJobControl({ spawn: fakeSpawn, log, platform })
  return { jobs, helpers, calls, log }
}

/** Lets pending promise callbacks run. */
const settle = async () => {
  for (let i = 0; i < 5; i++) await Promise.resolve()
}

/** Tracks a promise's result without awaiting it. */
function track<T>(p: Promise<T>) {
  const t: { done: boolean; value?: T } = { done: false }
  void p.then((v) => {
    t.done = true
    t.value = v
  })
  return t
}

describe('helper protocol', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  test('assign writes one line and answers true at ok, false at fail with one log line', async () => {
    const { jobs, helpers, log } = setup()
    const a = track(jobs.assign('s-1', 4242))
    expect(helpers).toHaveLength(1)
    expect(helpers[0]!.lines()).toEqual(['assign s-1 4242'])
    helpers[0]!.say('ok s-1\r\n')
    await settle()
    expect(a).toEqual({ done: true, value: true })
    expect(log.mock.calls).toEqual([['openaflow desktop: session s-1 in a job after 0 ms']])
    log.mockClear()

    const b = track(jobs.assign('s-2', 77))
    expect(helpers).toHaveLength(1)
    helpers[0]!.say('fail s-2 5\r\n')
    await settle()
    expect(b).toEqual({ done: true, value: false })
    expect(log).toHaveBeenCalledOnce()
    expect(log.mock.calls[0]![0]).toMatch(/^openaflow desktop: session s-2 not in a job: error 5$/)
  })

  test('an ok logs how long the assign took and how many processes the session started before it joined too', async () => {
    const { jobs, helpers, log } = setup()
    const a = track(jobs.assign('s-1', 10))
    await vi.advanceTimersByTimeAsync(1_250)
    helpers[0]!.say('ok s-1 2\r\n')
    await settle()
    expect(a.value).toBe(true)
    const b = track(jobs.assign('s-2', 20))
    helpers[0]!.say('ok s-2 0\r\n')
    await settle()
    expect(b.value).toBe(true)
    expect(log.mock.calls).toEqual([
      ['openaflow desktop: session s-1 in a job after 1250 ms; 2 processes it started before joined too'],
      ['openaflow desktop: session s-2 in a job after 0 ms'],
    ])
  })

  test('an assign sends when its session started, less the birth slack; with no start time it sends none', async () => {
    const { jobs, helpers } = setup()
    const since = 1_794_788_430_229
    void jobs.assign('s-1', 4242, since)
    void jobs.assign('s-2', 77)
    void jobs.assign('s-3', 78, Number.NaN)
    void jobs.assign('s-4', 79, -5)
    expect(BIRTH_SLACK_MS).toBe(1_000)
    expect(helpers[0]!.lines()).toEqual([`assign s-1 4242 ${since - BIRTH_SLACK_MS}`, 'assign s-2 77', 'assign s-3 78', 'assign s-4 79'])
  })

  test('a fail names the call that failed, and how many processes the program started joined its job anyway', async () => {
    const { jobs, helpers, log } = setup()
    const a = track(jobs.assign('s-1', 7932, 1_000_000))
    helpers[0]!.say('fail s-1 87 OpenProcess 1\r\n')
    await settle()
    expect(a).toEqual({ done: true, value: false })
    const b = track(jobs.assign('s-2', 77))
    helpers[0]!.say('fail s-2 5 AssignProcessToJobObject 0\r\n')
    await settle()
    expect(b).toEqual({ done: true, value: false })
    expect(log.mock.calls).toEqual([
      ['openaflow desktop: session s-1 not in a job: error 87 at OpenProcess; 1 processes it started joined its job'],
      ['openaflow desktop: session s-2 not in a job: error 5 at AssignProcessToJobObject'],
    ])
  })

  test('close writes one line and resolves at closed', async () => {
    const { jobs, helpers } = setup()
    const a = track(jobs.assign('s-1', 10))
    helpers[0]!.say('ok s-1\n')
    await settle()
    expect(a.value).toBe(true)
    const c = track(jobs.close('s-1'))
    expect(helpers[0]!.lines()).toEqual(['assign s-1 10', 'close s-1'])
    await settle()
    expect(c.done).toBe(false)
    helpers[0]!.say('closed s-1\r\n')
    await settle()
    expect(c.done).toBe(true)
  })

  test('answers split across chunks, and two at once, reach the right waiters in order', async () => {
    const { jobs, helpers } = setup()
    const a = track(jobs.assign('s-1', 10))
    const b = track(jobs.assign('s-2', 20))
    const c = track(jobs.close('s-1'))
    helpers[0]!.say('ok s')
    await settle()
    expect(a.done).toBe(false)
    helpers[0]!.say('-1\r\nfail s-2 87\r\ncl')
    await settle()
    expect(a.value).toBe(true)
    expect(b.value).toBe(false)
    expect(c.done).toBe(false)
    helpers[0]!.say('osed s-1\r\n')
    await settle()
    expect(c.done).toBe(true)
  })

  test('a 10 s silence makes assign false; the late answer does not answer the next assign', async () => {
    const { jobs, helpers, log } = setup()
    const a = track(jobs.assign('s-1', 10))
    await vi.advanceTimersByTimeAsync(ANSWER_MS - 1)
    expect(a.done).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    expect(a).toEqual({ done: true, value: false })
    expect(log).toHaveBeenCalledOnce()
    expect(log.mock.calls[0]![0]).toBe('openaflow desktop: session s-1 not in a job: no answer in 10 s')
    // The helper is slow, not dead: it stays, and no new one starts.
    expect(helpers[0]!.killed).toBe(false)

    const b = track(jobs.assign('s-1', 11))
    expect(helpers).toHaveLength(1)
    helpers[0]!.say('fail s-1 5\n') // the answer to the first line
    await settle()
    expect(b.done).toBe(false)
    helpers[0]!.say('ok s-1\n')
    await settle()
    expect(b.value).toBe(true)
  })

  test('a silent close resolves after its limit and never hangs', async () => {
    const { jobs, helpers } = setup()
    const a = track(jobs.assign('s-1', 10))
    helpers[0]!.say('ok s-1\n')
    await settle()
    expect(a.value).toBe(true)
    const c = track(jobs.close('s-1'))
    await vi.advanceTimersByTimeAsync(CLOSE_MS - 1)
    expect(c.done).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    expect(c.done).toBe(true)
  })

  test('a dead helper logs one line, settles its waiters at once, and the next assign starts a new one', async () => {
    const { jobs, helpers, log } = setup()
    const a = track(jobs.assign('s-1', 10))
    const c = track(jobs.close('s-0'))
    helpers[0]!.stderr.emit('data', Buffer.from('Add-Type : Cannot add type.\r\nAt line:1\r\n'))
    helpers[0]!.emit('exit', 1, null)
    helpers[0]!.emit('close', 1, null)
    await settle()
    expect(a).toEqual({ done: true, value: false })
    expect(c.done).toBe(true)
    expect(log).toHaveBeenCalledOnce()
    expect(log.mock.calls[0]![0]).toBe('openaflow desktop: job helper exited (code 1): Add-Type : Cannot add type. At line:1')

    // A close with no live helper starts none.
    const c2 = track(jobs.close('s-1'))
    await settle()
    expect(c2.done).toBe(true)
    expect(helpers).toHaveLength(1)

    const b = track(jobs.assign('s-2', 20))
    expect(helpers).toHaveLength(2)
    expect(helpers[1]!.lines()).toEqual(['assign s-2 20'])
    helpers[1]!.say('ok s-2\n')
    await settle()
    expect(b.value).toBe(true)
  })

  test('a helper that cannot start logs one line and answers false', async () => {
    const { jobs, helpers, log } = setup()
    const a = track(jobs.assign('s-1', 10))
    const err = Object.assign(new Error('spawn powershell.exe ENOENT'), { code: 'ENOENT' })
    helpers[0]!.emit('error', err)
    helpers[0]!.emit('exit', -4058, null)
    await settle()
    expect(a).toEqual({ done: true, value: false })
    expect(log).toHaveBeenCalledOnce()
    expect(log.mock.calls[0]![0]).toBe('openaflow desktop: job helper exited: spawn powershell.exe ENOENT')

    const throwing = vi.fn<(line: string) => void>()
    const jobs2 = createJobControl({
      spawn: () => {
        throw new Error('EPERM')
      },
      log: throwing,
      platform: 'win32',
    })
    expect(await jobs2.assign('s-1', 10)).toBe(false)
    expect(throwing).toHaveBeenCalledWith('openaflow desktop: job helper exited: EPERM')
  })

  test('a broken pipe to the helper never throws', async () => {
    const { jobs, helpers } = setup()
    const a = track(jobs.assign('s-1', 10))
    expect(() => helpers[0]!.stdin.emit('error', new Error('write EPIPE'))).not.toThrow()
    helpers[0]!.emit('exit', 1, null)
    await settle()
    expect(a.value).toBe(false)
  })

  test('a bad id or pid answers false and writes nothing', async () => {
    const { jobs, helpers } = setup()
    for (const [id, pid] of [
      ['', 10],
      ['a b', 10],
      ['a\nclose b', 10],
      ['x'.repeat(129), 10],
      ['s-1', 0],
      ['s-1', -3],
      ['s-1', 1.5],
      ['s-1', Number.NaN],
      ['s-1', 2 ** 32],
    ] as const) {
      expect(await jobs.assign(id, pid)).toBe(false)
    }
    await jobs.close('a b')
    expect(helpers).toHaveLength(0)
  })

  test('dispose ends the helper input, settles what waits, and later calls start nothing', async () => {
    const { jobs, helpers } = setup()
    const a = track(jobs.assign('s-1', 10))
    const c = track(jobs.close('s-0'))
    jobs.dispose()
    await settle()
    expect(helpers[0]!.stdin.ended).toBe(true)
    expect(a).toEqual({ done: true, value: false })
    expect(c.done).toBe(true)
    expect(await jobs.assign('s-2', 20)).toBe(false)
    await jobs.close('s-2')
    expect(helpers).toHaveLength(1)
    expect(() => jobs.dispose()).not.toThrow()
  })
})

describe('the app job (the pty host)', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  test('hold writes one line and answers true at held, with one log line', async () => {
    const { jobs, helpers, log } = setup()
    const a = track(jobs.hold(4242))
    expect(helpers[0]!.lines()).toEqual(['hold 4242'])
    await vi.advanceTimersByTimeAsync(30)
    helpers[0]!.say('held host\r\n')
    await settle()
    expect(a).toEqual({ done: true, value: true })
    expect(log.mock.calls).toEqual([['openaflow desktop: terminal host 4242 in the app job after 30 ms']])
  })

  test('a failed hold answers false and names the call; the helper stays for sessions', async () => {
    const { jobs, helpers, log } = setup()
    const a = track(jobs.hold(4242))
    helpers[0]!.say('fail host 5 AssignProcessToJobObject 0\n')
    await settle()
    expect(a).toEqual({ done: true, value: false })
    expect(log.mock.calls).toEqual([['openaflow desktop: terminal host 4242 not in the app job: error 5 at AssignProcessToJobObject']])
    const b = track(jobs.assign('s-1', 10))
    helpers[0]!.say('ok s-1 0\n')
    await settle()
    expect(b.value).toBe(true)
    expect(helpers).toHaveLength(1)
  })

  test('a hold and an assign at once get their own answers, in order', async () => {
    const { jobs, helpers } = setup()
    const a = track(jobs.hold(1))
    const b = track(jobs.assign('s-1', 2))
    helpers[0]!.say('held host\nok s-1 0\n')
    await settle()
    expect([a.value, b.value]).toEqual([true, true])
  })

  test('a silent helper makes hold false after the answer limit', async () => {
    const { jobs, log } = setup()
    const a = track(jobs.hold(7))
    await vi.advanceTimersByTimeAsync(ANSWER_MS)
    expect(a).toEqual({ done: true, value: false })
    expect(log.mock.calls).toEqual([[`openaflow desktop: terminal host 7 not in the app job: no answer in ${ANSWER_MS / 1000} s`]])
  })

  test('a dead helper settles a hold false at once', async () => {
    const { jobs, helpers } = setup()
    const a = track(jobs.hold(7))
    helpers[0]!.emit('exit', 1, null)
    await settle()
    expect(a).toEqual({ done: true, value: false })
  })

  test('a bad pid answers false and writes nothing; off Windows hold is false and starts nothing', async () => {
    const { jobs, helpers } = setup()
    for (const pid of [0, -1, 1.5, Number.NaN, 0x1_0000_0000]) expect(await jobs.hold(pid)).toBe(false)
    expect(helpers).toHaveLength(0)
    const linux = setup('linux')
    expect(await linux.jobs.hold(10)).toBe(false)
    linux.jobs.warm()
    expect(linux.calls).toHaveLength(0)
  })

  test('warm starts the helper once, before any hold or assign; they use it', async () => {
    const { jobs, helpers, calls } = setup()
    jobs.warm()
    jobs.warm()
    expect(calls).toHaveLength(1)
    expect(helpers[0]!.lines()).toEqual([])
    const a = track(jobs.hold(5))
    expect(helpers).toHaveLength(1)
    expect(helpers[0]!.lines()).toEqual(['hold 5'])
    helpers[0]!.say('held host\n')
    await settle()
    expect(a.value).toBe(true)
  })

  test('the app job kills on close and allows no breakaway', () => {
    const script = Buffer.from(helperCommand('C:\\Windows').args[3]!, 'base64').toString('utf16le')
    // Its only flag is KILL_ON_JOB_CLOSE: no BREAKAWAY_OK or SILENT_BREAKAWAY_OK. The real test proves error 5.
    expect(script).not.toMatch(/BREAKAWAY/)
    expect(script).toMatch(/static string Hold\(/)
  })
})

describe('hidden and Windows only', () => {
  test('on Windows the helper starts at the first assign, hidden, as one PowerShell for all sessions', async () => {
    const { jobs, helpers, calls } = setup('win32')
    expect(calls).toHaveLength(0)
    const a = jobs.assign('s-1', 10)
    const b = jobs.assign('s-2', 20)
    expect(calls).toHaveLength(1)
    const { file, args, options } = calls[0]!
    expect(file).toMatch(/\\System32\\WindowsPowerShell\\v1\.0\\powershell\.exe$/i)
    expect(args.slice(0, 3)).toEqual(['-NoProfile', '-NonInteractive', '-EncodedCommand'])
    expect(args).toHaveLength(4)
    expect(options).toEqual({ stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true })
    const script = Buffer.from(args[3]!, 'base64').toString('utf16le')
    expect(script).toContain('Add-Type')
    expect(script).toContain('CreateJobObject')
    expect(script).toContain('AssignProcessToJobObject')
    expect(script).toMatch(/0x2000/) // JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
    helpers[0]!.say('ok s-1\nok s-2\n')
    expect(await a).toBe(true)
    expect(await b).toBe(true)
  })

  test('the helper command line fits Windows with room to spare, and carries no C# comments', () => {
    const { file, args } = helperCommand('C:\\Windows')
    // CreateProcess refuses a command line over 32,767 characters: spawn ENAMETOOLONG (CI, settings W1-fix round 2).
    expect([file, ...args].join(' ').length).toBeLessThanOrEqual(24_000)
    const script = Buffer.from(args[3]!, 'base64').toString('utf16le')
    expect(script).not.toMatch(/^\s*\/\//m)
    expect(script).toContain('JoinEarlier(record.Handle, record.Root, record.Born)')
  })

  test.each(['linux', 'darwin'] as const)('on %s nothing starts: assign is false, close and dispose do nothing', async (platform) => {
    const { jobs, calls, log } = setup(platform)
    expect(await jobs.assign('s-1', 10)).toBe(false)
    await jobs.close('s-1')
    jobs.dispose()
    expect(calls).toHaveLength(0)
    expect(log).not.toHaveBeenCalled()
  })
})

// Real processes on Windows: `unit (windows-latest)` runs these. A "session" is a node process with a port; on
// "go" it starts a detached child with its own port. The child starts after the assign, so it is born in the job.
const VICTIM = `
import { createServer } from 'node:net'
import { spawn } from 'node:child_process'
import { writeFileSync } from 'node:fs'
const [, script, out, role] = process.argv
const server = createServer((s) => s.end()).listen(0, '127.0.0.1', () => {
  const me = JSON.stringify({ pid: process.pid, port: server.address().port })
  if (role === 'child') return writeFileSync(out, me)
  process.stdout.write(me + '\\n')
  process.stdin.once('data', () => {
    spawn(process.execPath, [script, out, 'child'], { detached: true, stdio: 'ignore', windowsHide: true }).unref()
  })
})
`

type Proc = { pid: number; port: number }

// A stand-in for the pty host: each JSON line on its input is `[file, ...args]`, answered with its pid. Node is
// started detached (no libuv job, as ConPTY starts a session program); anything else plainly, since PowerShell with
// no console at all ends at once.
const HOST = `
import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
process.stdout.write(JSON.stringify({ pid: process.pid }) + '\\n')
createInterface({ input: process.stdin }).on('line', (line) => {
  const [file, ...args] = JSON.parse(line)
  const c = spawn(file, args, { detached: file === process.execPath, stdio: 'ignore', windowsHide: true })
  c.unref()
  process.stdout.write(JSON.stringify({ pid: c.pid }) + '\\n')
})
`

// A program with a port that writes {pid, port} to <out>. With <child>, it then starts a detached copy that writes
// to <child>; with `orphan`, it ends once that copy is up, so the copy's parent is gone.
const PORTED = `
import { createServer } from 'node:net'
import { spawn } from 'node:child_process'
import { existsSync, writeFileSync } from 'node:fs'
const [, script, out, child, mode] = process.argv
const server = createServer((s) => s.end()).listen(0, '127.0.0.1', () => {
  writeFileSync(out, JSON.stringify({ pid: process.pid, port: server.address().port }))
  if (!child) return
  spawn(process.execPath, [script, child], { detached: true, stdio: 'ignore', windowsHide: true }).unref()
  if (mode === 'orphan') setInterval(() => existsSync(child) && process.exit(0), 20)
})
`

// Once <Go> exists (when given), starts a 60 s PING with CREATE_BREAKAWAY_FROM_JOB (0x01000000) and
// CREATE_NO_WINDOW (0x08000000), and writes `failed <win32 error>` or `started <pid>` to <Out>.
// <Wait> is PING's reply timeout: any number works on 127.0.0.1, so each test passes its own, which marks the PING as
// its own for the cleanup.
const BREAKAWAY = String.raw`param([string]$Out, [string]$Go, [string]$Wait = '1000')
while ($Go -and -not (Test-Path $Go)) { Start-Sleep -Milliseconds 50 }
trap { Set-Content -Path $Out -Value "error $_"; exit 1 }
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class Brk
{
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    public struct SI { public int cb; public string r; public string d; public string t; public int x, y, xs, ys, xc, yc, fill, flags; public short show, r2; public IntPtr r3, i, o, e; }
    [StructLayout(LayoutKind.Sequential)]
    public struct PI { public IntPtr hp, ht; public int pid, tid; }
    [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    static extern bool CreateProcessW(string app, System.Text.StringBuilder cmd, IntPtr pa, IntPtr ta, bool inh, uint flags, IntPtr env, string cwd, ref SI si, out PI pi);
    [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr h);
    public static string Try(string cmd)
    {
        SI si = new SI(); si.cb = Marshal.SizeOf(typeof(SI)); PI pi;
        bool ok = CreateProcessW(null, new System.Text.StringBuilder(cmd), IntPtr.Zero, IntPtr.Zero, false, 0x01000000 | 0x08000000, IntPtr.Zero, null, ref si, out pi);
        if (!ok) return "failed " + Marshal.GetLastWin32Error();
        CloseHandle(pi.hp); CloseHandle(pi.ht);
        return "started " + pi.pid;
    }
}
'@
Set-Content -Path $Out -Value ([Brk]::Try("$env:SystemRoot\System32\PING.EXE -n 60 -w $Wait 127.0.0.1"))
`

describe.runIf(process.platform === 'win32')('real jobs on Windows', () => {
  let dir = ''
  /** Programs this test started and holds a handle for: ended through the handle, and only while they run. */
  const handles: ChildProcess[] = []
  /**
   * Programs this test knows only by ID (detached children, what the stand-in host starts), each with a text that
   * its command line must hold to be still ours: the test's temp folder name, or its PING's reply timeout.
   */
  const recorded: { pid: number; mark: string }[] = []
  const record = (pid: number, mark = basename(dir)) => void recorded.push({ pid, mark })
  /** Every mark of every test: no process may still hold one once the file ends. */
  const marks: string[] = []
  let pingWait = ''
  const log: string[] = []
  const helpers: ChildProcess[] = []
  const spawnHelper: SpawnHelper = (file, args, options) => {
    const c = spawn(file, args, { ...options, windowsHide: true })
    // All of it: the module keeps only the tail, which may miss a compiler error.
    c.stderr.on('data', (d: Buffer) => process.stderr.write(`windows-jobs helper stderr: ${d.toString()}`))
    helpers.push(c)
    return c
  }
  /** The log less the line each successful assign writes. */
  const problems = () => log.filter((l) => !/ in a job after \d+ ms/.test(l))

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'oaf-jobs-'))
    pingWait = String(1000 + Math.floor(Math.random() * 900_000))
    marks.push(basename(dir), ` -w ${pingWait} `)
    writeFileSync(join(dir, 'victim.mjs'), VICTIM)
    writeFileSync(join(dir, 'host.mjs'), HOST)
    writeFileSync(join(dir, 'ported.mjs'), PORTED)
    writeFileSync(join(dir, 'breakaway.ps1'), BREAKAWAY)
  })
  /**
   * The command line of each running process, by ID: only the given IDs, or every process. One hidden CIM query.
   * The same rule as `packages/server/test/owned-pids.ts`, which this package can't import.
   */
  const commandLines = (pids?: number[]): Map<number, string> => {
    const filter = pids ? ` -Filter '${pids.map((pid) => `ProcessId=${Math.trunc(pid)}`).join(' OR ')}'` : ''
    const script = `[Console]::OutputEncoding = [Text.Encoding]::UTF8; Get-CimInstance Win32_Process${filter} | ForEach-Object { [string]$_.ProcessId + [char]9 + $_.CommandLine }`
    const ps = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
    const r = spawnSync(ps, ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')], { encoding: 'utf8', windowsHide: true, timeout: 60_000 })
    if (r.status !== 0) throw new Error(`could not read command lines: ${r.error?.message ?? r.stderr}`)
    const lines = new Map<number, string>()
    for (const line of r.stdout.split(/\r?\n/)) {
      const at = line.indexOf('\t')
      if (at > 0) lines.set(Number(line.slice(0, at)), line.slice(at + 1))
    }
    return lines
  }
  /**
   * The recorded programs that run now and are still ours. Once a program ends, Windows can give its ID to another
   * program; a kill on that ID ends the other program with exit code 1. So a recorded ID is ours only while its
   * command line holds its mark.
   */
  const owned = (list: { pid: number; mark: string }[]) => {
    const live = list.filter((r) => alive(r.pid))
    if (live.length === 0) return []
    const lines = commandLines(live.map((r) => r.pid))
    return live.filter((r) => lines.get(r.pid)?.includes(r.mark))
  }

  /** The cleanup: ends what this test started and still runs, and waits for it to end. */
  const stopTestProcesses = async () => {
    const ending = handles.splice(0).filter((c) => c.exitCode === null && c.signalCode === null)
    for (const c of ending) c.kill()
    const mine = owned(recorded.splice(0))
    for (const r of mine) {
      try {
        process.kill(r.pid)
      } catch {
        // Ended in between.
      }
    }
    for (const h of helpers.splice(0)) h.kill()
    await waitFor(() => ending.every((c) => c.exitCode !== null || c.signalCode !== null) && owned(mine).length === 0, 'the test programs end')
  }
  afterEach(async () => {
    await stopTestProcesses()
    log.length = 0
    rmSync(dir, { recursive: true, force: true })
  })
  afterAll(async () => {
    // Polled for a few seconds: a program can end a moment after the last cleanup.
    const left = () => [...commandLines()].filter(([, line]) => marks.some((m) => line.includes(m)))
    await waitFor(() => left().length === 0, 'no program of this file runs', 5_000).catch(() => {})
    expect(left()).toEqual([])
  })

  // A test's program ended (a close, a helper exit, or the test's own kill), and Windows gave its ID to another
  // program. A stand-in this test holds plays that program.
  test('the cleanup leaves alone a program that took a recorded ID', async () => {
    const other = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore', windowsHide: true })
    const end = () =>
      Promise.race([
        new Promise<string>((resolve) => other.once('exit', (code, signal) => resolve(`exit ${code}, signal ${signal}`))),
        new Promise<string>((resolve) => setTimeout(() => resolve('running'), 1_000)),
      ])
    try {
      await waitFor(() => alive(other.pid!), 'the stand-in starts')
      record(other.pid!)
      await stopTestProcesses()
      expect(await end()).toBe('running')
    } finally {
      other.kill()
    }
  })

  const alive = (pid: number) => {
    try {
      process.kill(pid, 0)
      return true
    } catch {
      return false
    }
  }
  const portOpen = (port: number) =>
    new Promise<boolean>((resolve) => {
      const s = connect(port, '127.0.0.1')
      s.once('connect', () => {
        s.destroy()
        resolve(true)
      })
      s.once('error', () => resolve(false))
    })
  async function waitFor(check: () => Promise<boolean> | boolean, what: string, ms = 10_000) {
    const end = Date.now() + ms
    while (Date.now() < end) {
      if (await check()) return
      await new Promise((r) => setTimeout(r, 100))
    }
    throw new Error(`timed out: ${what}`)
  }
  async function gone(p: Proc, what: string) {
    await waitFor(async () => !alive(p.pid) && !(await portOpen(p.port)), `${what} (pid ${p.pid}, port ${p.port}) ends`)
  }

  /** Starts a session process; `go()` makes it start its detached child and resolves with the child. */
  async function startSession(name: string) {
    const out = join(dir, `${name}.json`)
    const proc = spawn(process.execPath, [join(dir, 'victim.mjs'), out], { stdio: ['pipe', 'pipe', 'inherit'], windowsHide: true })
    const self = await new Promise<Proc>((resolve, reject) => {
      let text = ''
      proc.stdout.on('data', (c: Buffer) => {
        text += c.toString()
        if (text.includes('\n')) resolve(JSON.parse(text.split('\n')[0]!) as Proc)
      })
      proc.once('exit', (code) => reject(new Error(`session ${name} exited early: ${code}`)))
    })
    handles.push(proc)
    const go = async () => {
      proc.stdin.write('go\n')
      await waitFor(() => existsSync(out) && readFileSync(out, 'utf8').endsWith('}'), `${name} child starts`)
      const child = JSON.parse(readFileSync(out, 'utf8')) as Proc
      record(child.pid)
      return child
    }
    return { self, proc, go }
  }

  async function assignTimed(jobs: ReturnType<typeof createJobControl>, id: string, pid: number) {
    const t0 = Date.now()
    const ok = await jobs.assign(id, pid)
    console.log(`windows-jobs: assign ${id} took ${Date.now() - t0} ms: ${ok} (${log.at(-1) ?? 'no log'})`)
    expect(ok, `assign ${id} failed. Log:\n${log.join('\n')}`).toBe(true)
  }

  test('close ends the job', async () => {
    const jobs = createJobControl({ spawn: spawnHelper, log: (l) => log.push(l) })
    const a = await startSession('a')
    const other = await startSession('other')
    await assignTimed(jobs, 'a', a.self.pid)
    const aChild = await a.go()
    const otherChild = await other.go()
    expect(alive(aChild.pid) && (await portOpen(aChild.port))).toBe(true)

    await jobs.close('a')
    await gone(a.self, 'the assigned process')
    await gone(aChild, 'its detached child')
    // Only that job: a session that isn't in it still runs.
    expect(alive(other.self.pid) && alive(otherChild.pid)).toBe(true)
    expect(await portOpen(otherChild.port)).toBe(true)
    jobs.dispose()
    expect(problems()).toEqual([])
  }, 60_000)

  test('close ends a child started before the assign', async () => {
    const jobs = createJobControl({ spawn: spawnHelper, log: (l) => log.push(l) })
    const a = await startSession('a')
    // The session's program starts a child before main's assign lands, as with a cold helper.
    const early = await a.go()
    await assignTimed(jobs, 'a', a.self.pid)
    expect(alive(early.pid) && (await portOpen(early.port))).toBe(true)

    await jobs.close('a')
    await gone(a.self, 'the assigned process')
    await gone(early, 'the child it started before the assign')
    jobs.dispose()
  }, 60_000)

  test('helper exit ends a child started before the assign', async () => {
    const jobs = createJobControl({ spawn: spawnHelper, log: (l) => log.push(l) })
    const a = await startSession('a')
    const early = await a.go()
    await assignTimed(jobs, 'a', a.self.pid)

    // Main's crash: the helper ends, and Windows ends what is in the job.
    helpers[0]!.kill()
    await gone(a.self, 'the assigned process')
    await gone(early, 'the child it started before the assign')
  }, 60_000)

  /** Starts a session that starts its child, then ends the session's program: the child's parent is gone. */
  async function goneSession(name: string) {
    const since = Date.now()
    const a = await startSession(name)
    const child = await a.go()
    a.proc.kill()
    await waitFor(() => a.proc.exitCode !== null || a.proc.signalCode !== null, `${name} ends`)
    expect(alive(child.pid) && (await portOpen(child.port))).toBe(true)
    return { since, pid: a.self.pid, child }
  }

  test('a program gone before its assign: close still ends the child it started', async () => {
    const jobs = createJobControl({ spawn: spawnHelper, log: (l) => log.push(l) })
    // As in CI (real-quit, host crash): the program ends before the cold helper's first assign lands.
    const a = await goneSession('a')
    expect(await jobs.assign('a', a.pid, a.since)).toBe(false)
    console.log(`windows-jobs: assign of a gone program: ${log.at(-1) ?? 'no log'}`)
    await jobs.close('a')
    await gone(a.child, `the child of the gone program. Log:\n${log.join('\n')}`)
    expect(log).toEqual([`openaflow desktop: session a not in a job: error 87 at OpenProcess; 1 processes it started joined its job`])
    jobs.dispose()
  }, 60_000)

  test('a program gone before its assign: helper exit ends the child it started', async () => {
    const jobs = createJobControl({ spawn: spawnHelper, log: (l) => log.push(l) })
    const a = await goneSession('a')
    expect(await jobs.assign('a', a.pid, a.since)).toBe(false)
    helpers[0]!.kill()
    await gone(a.child, `the child of the gone program. Log:\n${log.join('\n')}`)
  }, 60_000)

  test('a gone program never pulls in a process born before its session', async () => {
    const jobs = createJobControl({ spawn: spawnHelper, log: (l) => log.push(l) })
    const a = await goneSession('a')
    // A later session that the OS gave the same pid: what the old holder started is older than it.
    await new Promise((r) => setTimeout(r, BIRTH_SLACK_MS + 500))
    expect(await jobs.assign('later', a.pid, Date.now())).toBe(false)
    expect(log).toEqual([`openaflow desktop: session later not in a job: error 87 at OpenProcess`])
    await jobs.close('later')
    helpers[0]!.kill()
    await new Promise((r) => setTimeout(r, 1_000))
    expect(alive(a.child.pid) && (await portOpen(a.child.port))).toBe(true)
  }, 60_000)

  test('a failed assign answers false and keeps the helper for the next session', async () => {
    const jobs = createJobControl({ spawn: spawnHelper, log: (l) => log.push(l) })
    const done = spawn(process.execPath, ['-e', ''], { stdio: 'ignore', windowsHide: true })
    const pid = done.pid!
    await new Promise((r) => done.once('exit', r))
    expect(await jobs.assign('gone', pid)).toBe(false)
    expect(log).toHaveLength(1)
    expect(log[0]).toMatch(/^openaflow desktop: session gone not in a job: error \d+ at OpenProcess$/)

    const a = await startSession('a')
    await assignTimed(jobs, 'a', a.self.pid)
    expect(helpers).toHaveLength(1)
    await jobs.close('a')
    await gone(a.self, 'the assigned process')
    jobs.dispose()
  }, 60_000)

  test('helper exit ends the jobs', async () => {
    const jobs = createJobControl({ spawn: spawnHelper, log: (l) => log.push(l) })
    const a = await startSession('a')
    const b = await startSession('b')
    await assignTimed(jobs, 'a', a.self.pid)
    await assignTimed(jobs, 'b', b.self.pid)
    const aChild = await a.go()
    const bChild = await b.go()
    expect(helpers).toHaveLength(1)

    helpers[0]!.kill()
    for (const [p, what] of [
      [a.self, 'session a'],
      [aChild, "a's child"],
      [b.self, 'session b'],
      [bChild, "b's child"],
    ] as const) {
      await gone(p, what)
    }
    await waitFor(() => problems().length > 0, 'the helper exit is logged')
    expect(problems()).toHaveLength(1)
    expect(problems()[0]).toMatch(/^openaflow desktop: job helper exited/)

    // The next assign starts a new helper.
    const c = await startSession('c')
    await assignTimed(jobs, 'c', c.self.pid)
    expect(helpers).toHaveLength(2)
    jobs.dispose()
    await gone(c.self, 'session c after dispose')
  }, 90_000)

  /** Starts the stand-in host; `run` has it start a detached program and answers that program's pid. */
  async function startHost() {
    const proc = spawn(process.execPath, [join(dir, 'host.mjs')], { stdio: ['pipe', 'pipe', 'inherit'], windowsHide: true })
    const answers: ((pid: number) => void)[] = []
    let text = ''
    proc.stdout.on('data', (c: Buffer) => {
      text += c.toString()
      let nl: number
      while ((nl = text.indexOf('\n')) >= 0) {
        const line = text.slice(0, nl)
        text = text.slice(nl + 1)
        answers.shift()?.((JSON.parse(line) as { pid: number }).pid)
      }
    })
    const pid = await new Promise<number>((resolve) => answers.push(resolve))
    handles.push(proc)
    const run = async (file: string, ...args: string[]) => {
      const p = new Promise<number>((resolve) => answers.push(resolve))
      proc.stdin.write(JSON.stringify([file, ...args]) + '\n')
      const started = await p
      record(started)
      return started
    }
    return { pid, run }
  }
  /** The {pid, port} a ported program wrote. */
  async function ported(out: string, what: string) {
    await waitFor(() => existsSync(out) && readFileSync(out, 'utf8').endsWith('}'), `${what} is up`)
    const p = JSON.parse(readFileSync(out, 'utf8')) as Proc
    record(p.pid)
    return p
  }

  test('helper exit ends a program whose parent ended before any session job: it was born in the app job', async () => {
    const jobs = createJobControl({ spawn: spawnHelper, log: (l) => log.push(l) })
    jobs.warm()
    const host = await startHost()
    expect(await jobs.hold(host.pid), log.join('\n')).toBe(true)
    const [parentOut, orphanOut] = [join(dir, 'parent.json'), join(dir, 'orphan.json')]
    // As a session's program would in its first 0.5 s: its child starts a grandchild, then ends. No assign at all.
    const middle = await host.run(process.execPath, join(dir, 'ported.mjs'), parentOut, orphanOut, 'orphan')
    const orphan = await ported(orphanOut, 'the orphan')
    await waitFor(() => !alive(middle), 'its parent ends')
    expect(alive(orphan.pid) && (await portOpen(orphan.port))).toBe(true)

    helpers[0]!.kill()
    await gone(orphan, 'the orphan')
    await waitFor(() => !alive(host.pid), 'the held host ends')
    expect(log[0]).toMatch(/^openaflow desktop: terminal host \d+ in the app job after \d+ ms$/)
  }, 60_000)

  const ps = `${process.env.SystemRoot ?? 'C:\\Windows'}\\System32\\WindowsPowerShell\\v1.0\\powershell.exe`
  const psArgs = (out: string, go?: string) => ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', join(dir, 'breakaway.ps1'), out, go ?? '', pingWait]
  /** The breakaway script's answer; a started PING is left to the cleanup. */
  async function breakawayAnswer(out: string) {
    // PowerShell's Set-Content holds the file locked while it writes: a read then fails with EBUSY, so poll again.
    const read = () => {
      try {
        return existsSync(out) ? readFileSync(out, 'utf8').trim() : ''
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code === 'EBUSY') return ''
        throw err
      }
    }
    let answer = ''
    await waitFor(() => (answer = read()) !== '', 'the breakaway try', 30_000)
    const started = /^started (\d+)$/.exec(answer)
    if (started) record(Number(started[1]), ` -w ${pingWait} `)
    return { answer, pid: started ? Number(started[1]) : 0 }
  }

  test('a program held in the app job cannot break away from it: error 5', async () => {
    const jobs = createJobControl({ spawn: spawnHelper, log: (l) => log.push(l) })
    const [out, go] = [join(dir, 'breakaway.txt'), join(dir, 'go')]
    const held = spawn(ps, psArgs(out, go), { stdio: 'ignore', windowsHide: true })
    handles.push(held)
    expect(await jobs.hold(held.pid!), log.join('\n')).toBe(true)
    writeFileSync(go, '')
    expect((await breakawayAnswer(out)).answer).toBe('failed 5')
    jobs.dispose()
  }, 60_000)

  test("a breakaway that a child's own job allows still stays in the app job: the helper exit ends it", async () => {
    // A plain child of Node sits in libuv's job, which allows breakaway: CreateProcess succeeds, but the new process
    // only leaves the jobs up to the first one that forbids it, the app job.
    const jobs = createJobControl({ spawn: spawnHelper, log: (l) => log.push(l) })
    const host = await startHost()
    expect(await jobs.hold(host.pid), log.join('\n')).toBe(true)
    const out = join(dir, 'breakaway.txt')
    await host.run(ps, ...psArgs(out))
    const { answer, pid } = await breakawayAnswer(out)
    if (pid === 0) expect(answer).toBe('failed 5')
    else {
      expect(alive(pid)).toBe(true)
      helpers[0]!.kill()
      await waitFor(() => !alive(pid), `the PING that broke away from libuv's job (pid ${pid}) ends`)
    }
    await waitFor(() => !alive(host.pid), 'the held host ends')
  }, 60_000)

  test('session jobs nest in the app job: closing one ends only its programs; the helper exit ends the rest', async () => {
    const jobs = createJobControl({ spawn: spawnHelper, log: (l) => log.push(l) })
    const host = await startHost()
    expect(await jobs.hold(host.pid), log.join('\n')).toBe(true)
    const sessions: Record<'a' | 'b', { self: Proc; child: Proc }> = {} as never
    for (const name of ['a', 'b'] as const) {
      const [out, childOut] = [join(dir, `${name}.json`), join(dir, `${name}-child.json`)]
      const pid = await host.run(process.execPath, join(dir, 'ported.mjs'), out, childOut)
      await assignTimed(jobs, name, pid)
      sessions[name] = { self: await ported(out, name), child: await ported(childOut, `${name}'s child`) }
    }

    await jobs.close('a')
    await gone(sessions.a.self, 'session a')
    await gone(sessions.a.child, "a's child")
    for (const p of [sessions.b.self, sessions.b.child]) expect(alive(p.pid) && (await portOpen(p.port))).toBe(true)
    expect(alive(host.pid)).toBe(true)

    helpers[0]!.kill()
    await gone(sessions.b.self, 'session b')
    await gone(sessions.b.child, "b's child")
    await waitFor(() => !alive(host.pid), 'the held host ends')
  }, 60_000)
})
