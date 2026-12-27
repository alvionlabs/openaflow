// The three versions of the app, and what the server keeps apart for each: its config folder, the port claims it
// reads, and its default port. The version decides these, not the user. The rules are in
// .openaflow/workflows/claude-pod/state/feature-details/server.md, under "Versions".

/** `dev`: a run from the project folder. `nightly`: a package of `main`. `release`: a tagged release. */
export type Channel = 'release' | 'nightly' | 'dev'

export type ChannelFacts = {
  /** The app's name, as the user reads it. */
  name: string
  /**
   * The server's config folder name. It must differ from each packaged app's name and product name: NSIS's
   * `--delete-app-data` removes `%APPDATA%\<each of them>`. build-config.test.ts checks it.
   */
  configDirName: string
  /** The port claims folder's name, in the temp folder. pod itself always writes to `pod-ports`. */
  portsDirName: string
  /** The production server's default port. One for each version, because the page keeps its theme, tab, and sidebar by origin. */
  port: number
}

export const CHANNELS: Record<Channel, ChannelFacts> = {
  release: { name: 'OpenAFlow', configDirName: 'openaflow-server', portsDirName: 'pod-ports', port: 47800 },
  nightly: { name: 'OpenAFlow Nightly', configDirName: 'openaflow-server-nightly', portsDirName: 'pod-ports', port: 47801 },
  // Its own claims: a claim puts its repo on the board, and Forget this run deletes one, so Dev must not see a real run's.
  dev: { name: 'OpenAFlow Dev', configDirName: 'openaflow-server-dev', portsDirName: 'pod-ports-dev', port: 47802 },
}

const CHANNEL_FLAG = '--channel='
const BUILD_FLAG = '--build='

export const isChannel = (value: unknown): value is Channel => typeof value === 'string' && Object.hasOwn(CHANNELS, value)

/** The arguments the desktop app starts its server with. `build`: the line that names a package's commit and date. */
export const serverArgs = (o: { channel: Channel; build?: string | undefined }): string[] => [
  `${CHANNEL_FLAG}${o.channel}`,
  ...(o.build === undefined ? [] : [`${BUILD_FLAG}${o.build}`]),
]

/**
 * The version a server process runs as. Only its own arguments say it, never its env: a terminal inside one version
 * passes that version's env on to whatever starts there. With no argument it is a run from the project folder, so `dev`.
 */
export function readServerArgs(argv: readonly string[]): { channel: Channel; build?: string } {
  let channel: Channel = 'dev'
  let build: string | undefined
  for (const arg of argv) {
    if (arg.startsWith(BUILD_FLAG)) build = arg.slice(BUILD_FLAG.length)
    else if (arg.startsWith('--channel')) {
      const value = arg.slice(CHANNEL_FLAG.length)
      if (!arg.startsWith(CHANNEL_FLAG) || !isChannel(value)) throw new Error(`bad ${arg}: use --channel=release, --channel=nightly, or --channel=dev`)
      channel = value
    }
  }
  return { channel, ...(build === undefined ? {} : { build }) }
}
