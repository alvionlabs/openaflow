// The server's one public door, `@openaflow/server/link`: what the desktop shell and web's dev server use to find,
// start, stop, and link to the server process. Exactly what other packages import, nothing more. A new name here is a
// new contract with the shell, so add one on purpose. The boundary test lets no other server subpath out.

export { CONFIG_DIR_NAME, DEFAULT_API_PORT, configPath, envValue, liveConfigDir, portFromEnv, type Env } from './config.ts'
export { STOP_MESSAGE, processAlive } from './parent-link.ts'
export { DRAIN_CAP_MS } from './shutdown.ts'
export { tokenMetaPlugin } from './session-token.ts'
