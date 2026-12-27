// The server's public door, `@openaflow/server/link`: what the desktop shell and web's dev server use to find, start,
// stop, and link to the server process. Exactly what other packages' app code imports, nothing more. A new name here
// is a new contract with the shell, so add one on purpose. The only other door is `./testing` (testing.ts), for other
// packages' tests only. The boundary test lets no other server subpath out.

export { CHANNELS, isChannel, serverArgs, type Channel } from './settings/channel.ts'
export { DEFAULT_API_PORT, configPath, envValue, liveConfigDir, portFromEnv, type Env } from './settings/config.ts'
export { STOP_MESSAGE, processAlive } from './lifecycle/parent-link.ts'
export { DRAIN_CAP_MS } from './lifecycle/shutdown.ts'
export { tokenMetaPlugin } from './http/session-token.ts'
