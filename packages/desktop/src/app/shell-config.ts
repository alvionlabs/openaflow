// The identity of each version of the app, and the shell's own data folder. The rules are in
// .openaflow/workflows/claude-pod/state/feature-details/desktop.md, under "Versions". No `electron` import: build-config.ts runs this under Node.

import { CHANNELS, envValue, isChannel, type Channel, type Env } from '@openaflow/server/link'

export type AppIdentity = {
  channel: Channel
  /** In the window, the tray, the dialogs, and the menus. Electron's data folder, and so the one-copy lock, has it too. */
  name: string
  /** Windows keys toasts, the Start-menu shortcut, and the Open at login value by it. */
  appId: string
  /** The base name of its files on Linux: the program, the `.desktop` file (and so the window's class), and the autostart entry. */
  fileName: string
  /** The folder of its icons, in the app folder. */
  icons: string
}

/** The human's choice at the rename to OpenAFlow. */
export const APP_ID = 'com.alvionlabs.openaflow'

export const IDENTITIES: Record<Channel, AppIdentity> = {
  release: { channel: 'release', name: CHANNELS.release.name, appId: APP_ID, fileName: 'openaflow', icons: 'assets' },
  nightly: { channel: 'nightly', name: CHANNELS.nightly.name, appId: `${APP_ID}.nightly`, fileName: 'openaflow-nightly', icons: 'channel-icons/nightly' },
  dev: { channel: 'dev', name: CHANNELS.dev.name, appId: `${APP_ID}.dev`, fileName: 'openaflow-dev', icons: 'channel-icons/dev' },
}
export const APP_NAME = IDENTITIES.release.name

/** What a Nightly package is made from, fixed when it is packaged. */
export type BuildInfo = {
  /** Undefined when git couldn't say. */
  commit?: string
  /** The packaged files had changes that no commit holds. */
  dirty?: true
  /** When it was packaged, as an ISO time. */
  date: string
}

/** The field of the packaged package.json that names the version. Only a Nightly package has it. */
export type PackagedField = { openaflow?: { channel: Channel } & BuildInfo }

/**
 * The version this run is. A run from the project folder is always Dev, whatever its files or its env say. A package
 * with no field is the release. Any other value throws: a guess could open another version's data.
 */
export function readIdentity(o: { packaged: boolean; manifest: () => unknown }): { app: AppIdentity; build?: string } {
  if (!o.packaged) return { app: IDENTITIES.dev }
  const manifest = o.manifest() as { version: string } & PackagedField
  const field = manifest.openaflow
  if (field === undefined) return { app: IDENTITIES.release }
  if (!isChannel(field.channel) || field.channel === 'dev') throw new Error(`this package names no version of the app: ${JSON.stringify(field.channel)}`)
  const app = IDENTITIES[field.channel]
  return { app, build: buildLine(app.name, manifest.version, field) }
}

/** One line to copy into a bug report. It says so when the commit alone doesn't tell what is in the package. */
export function buildLine(name: string, version: string, build: BuildInfo): string {
  const commit = build.commit === undefined ? 'commit unknown' : `commit ${build.commit.slice(0, 12)}${build.dirty ? ' with uncommitted changes' : ''}`
  return `${name} ${version}, ${commit}, packaged ${build.date.slice(0, 16).replace('T', ' ')} UTC`
}

/** A child process's name in Task Manager. */
export const serviceName = (appName: string, part: 'server' | 'terminal host'): string => `${appName} ${part}`

/** `OPENAFLOW_DESKTOP_DATA_DIR`. Unset or empty: Electron's own folder. Never the server's config folder. */
export function dataDirOverride(env: Env): string | undefined {
  return envValue(env, 'OPENAFLOW_DESKTOP_DATA_DIR')
}
