// What a hosted session's command needs to find and start `claude` (session-command.ts): the binary, the env it gets, and
// what a Windows shim runs. Nothing here starts a process.

import { readFileSync } from 'node:fs'
import path from 'node:path'
import { envKey, isAbsoluteFor, isFile, resolveBin, safeChildEnv } from '../tools/bin-path.ts'
import { envValue, type Env } from '../settings/config.ts'

const BASH_PATH_ENV = 'CLAUDE_CODE_GIT_BASH_PATH'
/**
 * Env names passed on although they match a dropped prefix, compared upper-cased. Exact names
 * only, never a prefix: `CLAUDE_CODE_*` also holds `CLAUDE_CODE_OAUTH_TOKEN` and session state.
 */
const KEPT_ENV = new Set(['CLAUDE_CONFIG_DIR', BASH_PATH_ENV, 'CLAUDE_CODE_MAX_OUTPUT_TOKENS'])
/** The claude binary: `OPENAFLOW_CLAUDE_BIN`, else `claude` (found on PATH). */
export function claudeBin(env: Env): string {
  return envValue(env, 'OPENAFLOW_CLAUDE_BIN') ?? 'claude'
}

/**
 * Whether a session gets the app's env variable `name` (any case). Every
 * `ANTHROPIC_*` variable (keys, tokens, base URL, model) and every `CLAUDE*` one (Claude
 * Code's own session state: `CLAUDECODE`, `CLAUDE_CODE_*`, `CLAUDE_PID`, `CLAUDE_EFFORT`,
 * the Bedrock and Vertex switches) is dropped, so the session uses the human's own login and
 * settings, not those of a session that happened to launch the app. `KEPT_ENV` names the
 * exceptions, which are machine settings and not credentials or session state:
 * `CLAUDE_CONFIG_DIR` names where the human's login and sessions live, the same folder the
 * app reads transcripts from, and without it `--resume` couldn't find the session;
 * `CLAUDE_CODE_GIT_BASH_PATH` and `CLAUDE_CODE_MAX_OUTPUT_TOKENS` may be set only in the
 * shell, and a session can fail to start without them on a machine that needs them.
 */
const passesOn = (name: string): boolean => {
  const u = name.toUpperCase()
  if (KEPT_ENV.has(u)) return true
  return !u.startsWith('ANTHROPIC_') && !u.startsWith('CLAUDE')
}

/** A relative bash path would resolve in the repo folder the session starts in, so a cloned repo could plant it. */
const safeValue = (name: string, value: string | undefined, win: boolean): boolean =>
  name.toUpperCase() !== BASH_PATH_ENV || isAbsoluteFor(value ?? '', win)

/**
 * The app's env for a session: see `passesOn`, then `safeChildEnv` (absolute PATH
 * entries only; on Windows no current-folder search, which a shim run through cmd.exe
 * needs). The app's own env is left alone.
 */
export function childEnv(env: NodeJS.ProcessEnv, platform: NodeJS.Platform = process.platform): NodeJS.ProcessEnv {
  const out: NodeJS.ProcessEnv = {}
  for (const [k, v] of Object.entries(env)) if (passesOn(k) && safeValue(k, v, platform === 'win32')) out[k] = v
  return safeChildEnv(out, platform)
}

/**
 * The absolute path of cmd.exe: `COMSPEC` when it's an absolute path to a file, else
 * `%SystemRoot%\System32\cmd.exe`, else `cmd.exe` on PATH (absolute entries only). Never a
 * bare name, which the OS could look up in the repo folder the session starts in.
 */
export function cmdPath(env: NodeJS.ProcessEnv): string | undefined {
  const drive = /^[A-Za-z]:[\\/]/
  const comspec = envKey(env, 'COMSPEC')
  if (comspec !== undefined && drive.test(comspec) && isFile(comspec)) return comspec
  const root = envKey(env, 'SYSTEMROOT')
  const system = root !== undefined && drive.test(root) ? path.win32.join(root, 'System32', 'cmd.exe') : undefined
  if (system !== undefined && isFile(system)) return system
  return resolveBin('cmd', env, 'win32', { exts: ['.exe'] })
}

type ShimRun = { file: string; pre: string[] }

/**
 * What an npm `.cmd` shim runs, read from its text: the last quoted `%dp0%\…` path before `%*`.
 * A native `.exe` runs as is; a script runs with the shim's own `node.exe`, else `node` on PATH, else the server's own
 * node, unless that is Electron, whose exe would open an app. With none of these, or any other text: `undefined`.
 */
export function shimTarget(file: string, env: NodeJS.ProcessEnv): ShimRun | undefined {
  let text: string
  try {
    text = readFileSync(file, 'utf8')
  } catch {
    return undefined
  }
  const hits = [...text.matchAll(/"%dp0%\\([^"%\r\n]+)"\s+%\*/gi)]
  const rel = hits.at(-1)?.[1]
  if (rel === undefined) return undefined
  const dir = path.win32.dirname(file)
  const target = path.win32.resolve(dir, rel)
  if (!isFile(target)) return undefined
  if (/\.exe$/i.test(target)) return { file: target, pre: [] }
  if (!/\.[cm]?js$/i.test(target)) return undefined
  const own = path.win32.join(dir, 'node.exe')
  const node = isFile(own) ? own : (resolveBin('node', env, 'win32') ?? (process.versions.electron ? undefined : process.execPath))
  return node === undefined ? undefined : { file: node, pre: [target] }
}
