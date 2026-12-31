// Starts the user's `gpg-agent` before a session does (issue #340). It remembers the passphrase of signed commits. If
// the first signed commit of a run starts it, it belongs to the run, and the run's end closes it.

import { execFile } from 'node:child_process'
import { resolveBin } from '../tools/bin-path.ts'
import type { ScopeProbe } from './run-wrapper.ts'
import { sessionBaseEnv } from './session-command.ts'

/** The most a start waits for all of it: the Git settings, then the launch. */
export const GPG_AGENT_MS = 3_000

export type GpgAgentInput = {
  /** The session's folder: Git's settings are read as the session's own Git reads them. */
  repo: string
  /** The server's own env. The agent gets a session's env (so the same `GNUPGHOME`) with no run mark. */
  env: NodeJS.ProcessEnv
  platform: NodeJS.Platform
  /** On: the agent gets a systemd scope of its own, since the app itself may sit in a run's scope. */
  scope: ScopeProbe
  log: (line: string) => void
  /** Tests only. Left out: `GPG_AGENT_MS`. */
  timeoutMs?: number
}

/**
 * Makes sure `gpg-agent` runs outside the session that starts next, when Git signs this repo's commits with GPG.
 * `gpgconf --launch` leaves an agent that already runs alone, needs no passphrase, and locks out a second launch.
 * Never rejects: on any failure the session starts without it, with one log line.
 */
export async function launchGpgAgent(o: GpgAgentInput): Promise<void> {
  try {
    const env = sessionBaseEnv(o.env, o.platform)
    const find = (name: string) => resolveBin(name, env, o.platform, { exts: ['.exe'] })
    const git = find('git')
    if (git === undefined) return
    const signal = AbortSignal.timeout(o.timeoutMs ?? GPG_AGENT_MS)
    const run = (file: string, args: string[]) => output(file, args, { cwd: o.repo, env, signal })
    // Git exits with 1 for a key that isn't set.
    const config = (...args: string[]) => run(git, ['config', ...args]).catch((err) => (err.code === 1 ? undefined : Promise.reject(err)))
    // Git parses its own values: `yes`, `1`, and a bare key are all `true`.
    const [signs, format] = await Promise.all([config('--bool', '--get', 'commit.gpgsign'), config('--get', 'gpg.format')])
    if (signs !== 'true' || (format ?? 'openpgp') !== 'openpgp') return
    const gpgconf = find('gpgconf')
    if (gpgconf === undefined) throw new Error('gpgconf not found')
    const launch = [gpgconf, '--launch', 'gpg-agent']
    const [file, ...args] = o.scope.on ? [o.scope.systemdRun, '--user', '--scope', '--quiet', ...launch] : launch
    await run(file!, args)
  } catch (err) {
    o.log(`openaflow: gpg-agent not started before the session: ${reason(err)}`)
  }
}

const reason = (err: unknown): string => {
  if (!(err instanceof Error)) return String(err)
  return err.name === 'AbortError' ? 'no answer in time' : err.message.trim().replaceAll(/\s*\n\s*/g, ': ').slice(0, 200)
}

/** The trimmed stdout of an exit 0; anything else rejects. The signal ends the wait at once. */
function output(file: string, args: string[], opts: { cwd: string; env: Record<string, string>; signal: AbortSignal }): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(file, args, { ...opts, killSignal: 'SIGKILL', windowsHide: true }, (err, stdout) => {
      if (err) reject(err)
      else resolve(stdout.trim())
    })
  })
}
