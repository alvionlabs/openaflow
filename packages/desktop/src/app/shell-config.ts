// The app's identity and its own data folder. The rules are in pod-docs/feature-details/desktop.md.

import { envValue, type Env } from '@openaflow/server/link'

export const APP_NAME = 'OpenAFlow'
/** The human's choice at the rename to OpenAFlow; installer-and-updates uses this exact value. */
export const APP_ID = 'com.alvionlabs.openaflow'
/**
 * An unpackaged run's AppUserModelID. Its toasts make an `Electron.lnk` and a CLSID key that name a dev `electron.exe`:
 * on the installed app's ID, they could take that app's toast clicks.
 */
export const DEV_APP_ID = `${APP_ID}.dev`

/** The AppUserModelID for this run: the installed app's only when packaged. */
export function appIdFor(isPackaged: boolean): string {
  return isPackaged ? APP_ID : DEV_APP_ID
}
/** The server process's name in Task Manager. */
export const SERVER_SERVICE_NAME = `${APP_NAME} server`

/** `OPENAFLOW_DESKTOP_DATA_DIR`. Unset or empty: Electron's own folder. Never the server's config folder. */
export function dataDirOverride(env: Env): string | undefined {
  return envValue(env, 'OPENAFLOW_DESKTOP_DATA_DIR')
}
/** The pty host's process name in Task Manager. */
export const PTY_HOST_SERVICE_NAME = `${APP_NAME} terminal host`
