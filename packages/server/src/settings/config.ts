import { existsSync, statSync } from 'node:fs'
import path from 'node:path'
import { CHANNELS, type Channel } from './channel.ts'

export type Env =Record<string, string | undefined>

export type ListenConfig = { hostname: '127.0.0.1'; port: number }

export const DEFAULT_API_PORT = 3000

/**
 * Reads a TCP port from `env[name]`. Unset or empty → `fallback`. Anything
 * other than a plain integer from 1 to 65535 throws an error naming the
 * variable, so a typo fails at start instead of binding somewhere odd.
 */
export function portFromEnv(env: Env, name: string, fallback: number): number {
  const raw = env[name]
  if (raw === undefined || raw === '') return fallback
  const port = /^[0-9]+$/.test(raw) ? Number(raw) : Number.NaN
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`${name} must be an integer from 1 to 65535, got ${JSON.stringify(raw)}`)
  }
  return port
}

/** Where the API server listens. Always loopback: the board reads local files. */
export function listenConfig(env: Env): ListenConfig {
  return { hostname: '127.0.0.1', port: portFromEnv(env, 'OPENAFLOW_API_PORT', DEFAULT_API_PORT) }
}

/** `env[name]`, with an empty value counted as unset. */
export function envValue(env: Env, name: string): string | undefined {
  const value = env[name]
  return value === undefined || value === '' ? undefined : value
}

/** The folder name before the rename to OpenAFlow. The release's first start copies it once (config-move.ts). */
const OLD_CONFIG_DIR_NAME = 'pod-board'

/** The folder that holds the server's own folders on `platform`, with that OS's separators. */
function configBase(env: Env, platform: NodeJS.Platform, home: string): { p: path.PlatformPath; base: string } {
  const p = platform === 'win32' ? path.win32 : path.posix
  if (platform === 'win32') return { p, base: envValue(env, 'APPDATA') ?? p.join(home, 'AppData', 'Roaming') }
  if (platform === 'darwin') return { p, base: p.join(home, 'Library', 'Application Support') }
  // The XDG spec says a relative XDG_CONFIG_HOME is invalid and must be ignored.
  const xdg = envValue(env, 'XDG_CONFIG_HOME')
  return { p, base: xdg && p.isAbsolute(xdg) ? xdg : p.join(home, '.config') }
}

/**
 * Where this version of the app keeps its config file, per OS. `OPENAFLOW_CONFIG_DIR` wins everywhere. Paths use the
 * separators of `platform`, so callers (and tests) can ask for any OS from any host.
 */
export function configPath(env: Env, platform: NodeJS.Platform, home: string, channel: Channel): string {
  const override = envValue(env, 'OPENAFLOW_CONFIG_DIR')
  const { p, base } = configBase(env, platform, home)
  if (override) return p.join(override, 'config.json')
  return p.join(base, CHANNELS[channel].configDirName, 'config.json')
}

/**
 * The config folder before the rename, beside the one `configPath` picks. It holds the release's data, so only the
 * release has one. None when `OPENAFLOW_CONFIG_DIR` is set: a temp folder never copies from the real one.
 */
export function oldConfigDir(env: Env, platform: NodeJS.Platform, home: string, channel: Channel): string | undefined {
  if (channel !== 'release' || envValue(env, 'OPENAFLOW_CONFIG_DIR')) return undefined
  const { p, base } = configBase(env, platform, home)
  return p.join(base, OLD_CONFIG_DIR_NAME)
}

/**
 * The config folder the server uses, after the one-time copy: the new folder, except while only the old folder
 * exists (a start whose copy failed runs there, and leaves the new one uncreated). The server and the Vite dev
 * server both ask here, so the dev page reads the token from the folder the server writes it to.
 */
export function liveConfigDir(env: Env, platform: NodeJS.Platform, home: string, channel: Channel): string {
  const dir = path.dirname(configPath(env, platform, home, channel))
  const old = oldConfigDir(env, platform, home, channel)
  if (old === undefined || existsSync(dir)) return dir
  return statSync(old, { throwIfNoEntry: false })?.isDirectory() ? old : dir
}
