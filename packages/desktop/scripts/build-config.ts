// What `pnpm package` asks electron-builder for. The rules are in .openaflow/workflows/claude-pod/state/sprints/archive/installer-and-updates.md and
// .openaflow/workflows/claude-pod/state/feature-details/desktop.md. No `electron` import: this runs under Node.

import { existsSync, realpathSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Channel } from '@openaflow/server/link'
import type { Configuration } from 'electron-builder'
import manifest from '../package.json' with { type: 'json' }
import { APP_NAME, IDENTITIES, type BuildInfo, type PackagedField } from '../src/app/shell-config.ts'
import { RELEASE_REPO } from '../src/updates/update-sequence.ts'

const PACKAGE_DIR = join(dirname(fileURLToPath(import.meta.url)), '..')
const NODE_PTY_LINK = join(PACKAGE_DIR, '..', 'pty-host', 'node_modules', 'node-pty')

/** The versions that are packaged. Dev runs from the project folder. */
export type PackagedChannel = Exclude<Channel, 'dev'>

/**
 * Each packaged app's `name`. It sets the install folder and the updater's cache folder, and NSIS's
 * `--delete-app-data` removes `%APPDATA%\<name>`, so it must never be a server's config folder, such as `openaflow-server`.
 * Neither may start with the other: the NSIS templates end every process whose path starts with the install folder, so
 * with `openaflow-nightly`, an install of the release would end a running Nightly.
 */
const PACKAGED_NAMES: Record<PackagedChannel, string> = { release: 'openaflow', nightly: 'nightly-openaflow' }

/** electron-builder derives the cache folder's name from the packaged name. */
export const UPDATER_CACHE_DIR = `${PACKAGED_NAMES.release}-updater`
export const EXE_NAME = `${APP_NAME}.exe`
/** electron-builder writes it beside the AppImage, because the config has a publish provider. The updater reads it. */
export const LINUX_UPDATE_FILE = 'latest-linux.yml'
/** x64 only, so the name says x86_64, as AppImage names do. */
export const appImageName = (version: string): string => `${IDENTITIES.release.fileName}-${version}-x86_64.AppImage`

export type PackageTarget = { platform: 'win32'; target: 'nsis' } | { platform: 'linux'; target: 'AppImage' }

/** What `pnpm package` builds on this system. Any system but Windows and Linux stops here, before anything builds. */
export function packageTarget(platform: NodeJS.Platform): PackageTarget {
  if (platform === 'win32') return { platform, target: 'nsis' }
  if (platform === 'linux') return { platform, target: 'AppImage' }
  throw new Error(`pnpm package builds on Windows and Linux only, not ${platform}`)
}

/** `pnpm package` stops here, before electron-builder, when the workflow build has not run. */
export function requireWorkflowDist(dir: string): void {
  if (!existsSync(dir)) throw new Error('run pnpm build first: packages/workflow/dist/claude-pod is missing')
}

/** The workflow plugin's files: dot folders (`.claude-plugin`, the template's `.openaflow`) are kept on purpose. */
const WORKFLOW_FILTER = ['**/*', '**/.*', '**/.*/**/*']

export type BuildOptions = {
  /** The generated THIRD-PARTY-NOTICES.txt. */
  noticesFile: string
  /** Default: the release. */
  channel?: PackagedChannel
  /** What a Nightly is made from. The release has none: its tag says it. */
  build?: BuildInfo
  /** Default: `version` in the desktop package.json. Edits no file. */
  version?: string
  /** Default: `release` in the desktop package, which git ignores. A Nightly: `release/nightly`. */
  output?: string
  /** node-pty's real folder, which electron-builder copies. Default: the real path of the pty host's node_modules/node-pty, which pnpm links. */
  nodePtyDir?: string
  /** Default: this machine's. */
  platform?: 'win32' | 'linux'
}

const VERSION = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/

export function checkVersion(version: string): void {
  if (!VERSION.test(version)) throw new Error(`bad version ${JSON.stringify(version)}: use <major>.<minor>.<patch>, digits only, with no leading zero`)
}

export type PackageArgs = { channel?: PackagedChannel; version?: string; output?: string; testFeed?: true; testHooks?: true }

export function parsePackageArgs(argv: string[]): PackageArgs {
  const out: PackageArgs = {}
  for (const arg of argv) {
    if (arg === '--') continue
    if (arg.startsWith('--version=')) {
      out.version = arg.slice('--version='.length)
      checkVersion(out.version)
    } else if (arg.startsWith('--channel')) {
      const channel = arg.slice('--channel='.length)
      if (!arg.startsWith('--channel=') || !(channel === 'release' || channel === 'nightly')) {
        throw new Error(`bad ${arg}: use --channel=nightly, or --channel=release, which is the default`)
      }
      out.channel = channel
    } else if (arg.startsWith('--output=')) {
      out.output = arg.slice('--output='.length)
      if (out.output === '') throw new Error('--output needs a folder')
    } else if (arg === '--test-feed') {
      out.testFeed = true
    } else if (arg === '--test-hooks') {
      out.testHooks = true
    } else {
      throw new Error(`unknown flag ${arg}: pnpm package takes --channel=nightly, --version=<x.y.z>, --output=<dir>, --test-feed, and --test-hooks`)
    }
  }
  return out
}

/** node-pty's files in the package: no build sources, no other platform's binaries, no debug symbols. */
function nodePtyFilter(platform: 'win32' | 'linux'): string[] {
  return ['package.json', 'LICENSE', 'lib/**/*.js', '!lib/**/*.test.js', `prebuilds/${platform}-x64/**/*`, '!**/*.pdb']
}

/** What only a Nightly has: its build in package.json, the commit in its file names, and its own output folder. */
function nightlyParts(build: BuildInfo | undefined) {
  if (build === undefined) throw new Error('a Nightly package needs its build info: the commit and the date')
  const metadata: Required<PackagedField> = { openaflow: { channel: 'nightly', ...build } }
  // The commit in the name keeps the last good file beside the new one.
  const suffix = build.commit === undefined ? '-no-commit' : `-${build.commit.slice(0, 12)}${build.dirty ? '-changed' : ''}`
  return { metadata, suffix, output: 'release/nightly' }
}

export function buildConfig(o: BuildOptions): Configuration {
  const version = o.version ?? manifest.version
  checkVersion(version)
  const platform = o.platform ?? packageTarget(process.platform).platform
  const channel = o.channel ?? 'release'
  const app = IDENTITIES[channel]
  const nightly = channel === 'nightly' ? nightlyParts(o.build) : undefined
  const icon = `${app.icons}/icon.ico`
  return {
    appId: app.appId,
    productName: app.name,
    electronVersion: manifest.devDependencies.electron,
    directories: { output: o.output ?? nightly?.output ?? 'release', buildResources: 'build' },
    // package.json's own desktopName is Dev's.
    extraMetadata: { name: PACKAGED_NAMES[channel], version, main: 'dist/main.cjs', desktopName: `${app.fileName}.desktop`, ...nightly?.metadata },
    // The app holds no node_modules: every dependency is inside a bundle. The preload is the window's, beside main.cjs.
    files: ['dist/main.cjs', 'dist/preload.cjs', `${app.icons}/**/*`, 'package.json', '!node_modules/**/*'],
    extraResources: [
      { from: '../server/dist/app', to: 'server' },
      { from: o.noticesFile, to: 'THIRD-PARTY-NOTICES.txt' },
      // Outside the asar: a native .node file can't load from inside one. The bundle finds node_modules/node-pty beside it.
      { from: '../pty-host/dist/pty-host.cjs', to: 'pty-host/pty-host.cjs' },
      { from: o.nodePtyDir ?? realpathSync.native(NODE_PTY_LINK), to: 'pty-host/node_modules/node-pty', filter: nodePtyFilter(platform) },
      // Outside the asar: claude reads the plugin folder, and runs its script, by path.
      { from: '../hooks-plugin/plugin', to: 'hooks-plugin' },
      // Outside the asar: claude reads the plugin folder by path (--plugin-dir). Built by `pnpm build` (packages/workflow).
      { from: '../workflow/dist/claude-pod', to: 'workflows/claude-pod', filter: WORKFLOW_FILTER },
    ],
    npmRebuild: false,
    nodeGypRebuild: false,
    forceCodeSigning: false,
    win: {
      target: [{ target: packageTarget('win32').target, arch: ['x64'] }],
      icon,
      // Unsigned on purpose: the GitHub account is the trust boundary.
      verifyUpdateCodeSignature: false,
    },
    // The window's app ID is package.json's desktopName, and syncDesktopName gives the .desktop file the same name, so a
    // Linux desktop links the window to its icon. electron-builder fills release/linux-unpacked first, then makes the AppImage from it. The pty proof uses the folder.
    linux: { target: [{ target: packageTarget('linux').target, arch: ['x64'] }], executableName: app.fileName, category: 'Development', icon: nightly ? 'build/icons-nightly' : 'build/icons', syncDesktopName: true },
    // The static AppImage runtime. The default one needs libfuse.so.2, which new systems such as Fedora and Ubuntu 24.04 don't
    // install: a plain start fails there, and so does Open at login.
    toolsets: { appimage: '1.0.3' },
    appImage: { artifactName: `${app.fileName}-\${version}${nightly?.suffix ?? ''}-x86_64.\${ext}` },
    nsis: {
      oneClick: true,
      perMachine: false,
      createDesktopShortcut: false,
      createStartMenuShortcut: true,
      shortcutName: app.name,
      // A normal install opens the app. A silent one (an install proof, which has temp env only for its own start) doesn't,
      // and the update path's silent install starts its one new copy through --force-run. build-config.test.ts holds this.
      runAfterFinish: true,
      deleteAppDataOnUninstall: false,
      installerIcon: icon,
      uninstallerIcon: icon,
      // No spaces: GitHub rewrites them in asset names, which would break latest.yml.
      artifactName: `${app.fileName}-setup-\${version}${nightly?.suffix ?? ''}.\${ext}`,
      include: 'build/installer.nsh',
    },
    // With no feed, a Nightly package has no app-update.yml, and the build writes no update file.
    publish: nightly ? null : { provider: 'github', owner: RELEASE_REPO.owner, repo: RELEASE_REPO.repo, releaseType: 'release' },
  }
}

export function builderOptions(o: BuildOptions): { projectDir: string; publish: 'never'; config: Configuration } {
  return { projectDir: PACKAGE_DIR, publish: 'never', config: buildConfig(o) }
}
