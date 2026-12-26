// The cleanup that ends the processes a test started but holds no handle for: fakes that a runner or a server
// started, and their children. A test knows only their process IDs.
//
// Why a recorded ID is not enough: once a process ends, Windows soon gives its ID to the next program that starts.
// `process.kill` on that ID then ends the other program, with exit code 1 and no signal. Under a full test run that
// program can be a vitest worker, another test's server, or the user's installed app.
//
// The rule: a recorded process is still ours only while its command line holds the test's token, a string no other
// program has, such as the test's own temp folder name. The cleanup reads the command lines just before it signals.
// A process with a handle (a `ChildProcess`) needs none of this: end it through the handle, and only while
// `exitCode` and `signalCode` are both null.

import { spawnSync } from 'node:child_process'
import { realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'

/** Whether a process with this ID runs now. `EPERM`: it runs, and it isn't ours to signal. */
export const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0)
    return true
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === 'EPERM'
  }
}

/** The command line of each running process, by ID: only the given IDs, or every process when none are given. */
export function commandLines(pids?: number[]): Map<number, string> {
  if (pids?.length === 0) return new Map()
  const all = process.platform === 'win32' ? windowsLines(pids) : posixLines()
  if (!pids) return all
  return new Map(pids.flatMap((pid) => (all.has(pid) ? [[pid, all.get(pid)!] as const] : [])))
}

function windowsLines(pids?: number[]): Map<number, string> {
  const filter = pids ? ` -Filter '${pids.map((pid) => `ProcessId=${Math.trunc(pid)}`).join(' OR ')}'` : ''
  const script = [
    '[Console]::OutputEncoding = [Text.Encoding]::UTF8',
    `Get-CimInstance Win32_Process${filter} | ForEach-Object { [string]$_.ProcessId + [char]9 + $_.CommandLine }`,
  ].join('; ')
  const ps = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
  const r = spawnSync(ps, ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')], {
    encoding: 'utf8',
    windowsHide: true,
    timeout: 60_000,
  })
  if (r.status !== 0) throw new Error(`could not read command lines: ${r.error?.message ?? r.stderr}`)
  return parseLines(r.stdout, '\t')
}

function posixLines(): Map<number, string> {
  // `ww`: no width limit. procps (Linux) and BSD (macOS) ps both take these.
  const r = spawnSync('ps', ['-axww', '-o', 'pid=', '-o', 'args='], { encoding: 'utf8', windowsHide: true })
  if (r.status !== 0) throw new Error(`could not read command lines: ${r.error?.message ?? r.stderr}`)
  return parseLines(r.stdout, ' ')
}

/** `<pid><sep><command line>` lines; a process with no readable command line gets an empty one. */
export function parseLines(text: string, sep: string): Map<number, string> {
  const lines = new Map<number, string>()
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trimStart()
    const at = line.indexOf(sep)
    const pid = Number(at < 0 ? line : line.slice(0, at))
    if (line !== '' && Number.isInteger(pid) && pid > 0) lines.set(pid, at < 0 ? '' : line.slice(at + 1).trim())
  }
  return lines
}

/** The two reads of the rule: whether an ID runs, and the command lines. The tests of the rule give a made-up list. */
export type Processes = { alive: typeof alive; commandLines: typeof commandLines }
const REAL: Processes = { alive, commandLines }

/**
 * The token of a folder from `mkdtemp`: its own name, which ends in 6 random characters, directly in the OS temp
 * folder. No other program's command line holds it, the user's installed app included. Throws for any other folder:
 * a real folder can have such a name too, such as the server's config folder `openaflow-server`. The check compares
 * strings and reads no disk, so it works on a folder that is already removed. The temp folder counts in both its
 * spellings, as `TEMP` gives it and as its real path, because Windows CI's `TEMP` can be an 8.3 path.
 */
export function tempToken(dir: string): string {
  const name = basename(dir)
  const key = (path: string) => (process.platform === 'win32' ? resolve(path).toLowerCase() : resolve(path))
  const temps = [tmpdir()]
  try {
    temps.push(realpathSync.native(tmpdir()))
  } catch {
    // No temp folder on disk: its spelling from the env is enough.
  }
  const inTemp = dir !== '' && temps.map(key).includes(key(dirname(dir)))
  if (!inTemp || !/^[\w.-]+-[A-Za-z0-9]{6}$/.test(name)) throw new Error(`${dir} is not a mkdtemp folder in ${tmpdir()}, so its name is no token`)
  return name
}

/** The given IDs whose process runs now and is still ours. */
export function ownedPids(pids: number[], token: string, os = REAL): number[] {
  const live = [...new Set(pids)].filter(os.alive)
  if (token === '' || live.length === 0) return []
  const lines = os.commandLines(live)
  return live.filter((pid) => lines.get(pid)?.includes(token))
}

/** Every running process whose command line holds one of the tokens: what a test left behind. */
export function runningWith(tokens: string[], os = REAL): number[] {
  const real = tokens.filter(Boolean)
  if (real.length === 0) return []
  return [...os.commandLines()].filter(([pid, line]) => pid !== process.pid && real.some((t) => line.includes(t))).map(([pid]) => pid)
}

/**
 * Waits up to `ms` until no running process holds one of the tokens, and returns those still left. A one-time look
 * would race a wrapper that ends a moment after its fake, such as the `cmd.exe` that ran a shim.
 */
export async function leftRunning(tokens: string[], ms = 5_000, os = REAL): Promise<number[]> {
  const end = Date.now() + ms
  for (;;) {
    const left = runningWith(tokens, os)
    if (left.length === 0 || Date.now() > end) return left
    await new Promise((r) => setTimeout(r, 250))
  }
}

export type StopOptions = {
  /** How long to wait for the signalled processes to end. */
  ms?: number
  /** Ends one process. Default: `process.kill`, which on Windows ends it at once. */
  kill?: (pid: number) => void
  /** The running processes. Default: the real ones. */
  os?: Processes
}

/** Signals each recorded process that is still ours, at once, and answers the IDs it signalled. It doesn't wait. */
export function signalOwned(pids: number[], token: string, kill: (pid: number) => void = (pid) => process.kill(pid), os = REAL): number[] {
  const signalled = ownedPids(pids, token, os)
  for (const pid of signalled) {
    try {
      kill(pid)
    } catch {
      // Gone already.
    }
  }
  return signalled
}

/**
 * A test's own kill of one process, such as the crash it causes: it signals only while the process runs and is
 * still ours, and throws otherwise, so a test never goes on as if its kill happened.
 */
export function killOwned(pid: number, token: string, kill: (pid: number) => void = (pid) => process.kill(pid), os = REAL): void {
  if (signalOwned([pid], token, kill, os).length === 0) throw new Error(`process ${pid} is not this test's: it ended, or its command line lacks ${token}`)
}

/**
 * Ends each recorded process that is still ours, then waits until none of them is both running and ours. Resolves
 * with the IDs it signalled; rejects, naming them, if some still run after `ms`.
 */
export async function stopOwned(pids: number[], token: string, o: StopOptions = {}): Promise<number[]> {
  const { ms = 20_000, kill = (pid: number) => process.kill(pid), os = REAL } = o
  const signalled = signalOwned(pids, token, kill, os)
  // Wait on the same rule: a signalled ID that a new program took at once is not ours to wait for. Reading command
  // lines costs a process start, so only every 20th poll (about a second) reads them again.
  const end = Date.now() + ms
  let left = signalled
  for (let poll = 1; (left = left.filter(os.alive)).length > 0; poll++) {
    if (poll % 20 === 0) left = ownedPids(left, token, os)
    if (left.length === 0) break
    if (Date.now() > end) throw new Error(`test processes still running after ${ms} ms: ${left.join(', ')}`)
    await new Promise((r) => setTimeout(r, 50))
  }
  return signalled
}
