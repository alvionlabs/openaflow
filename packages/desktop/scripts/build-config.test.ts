import { readdirSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, test } from 'vitest'
import { appImageName, buildConfig, builderOptions, checkVersion, EXE_NAME, LINUX_UPDATE_FILE, packageTarget, parsePackageArgs, requireWorkflowDist, UPDATER_CACHE_DIR } from './build-config.ts'
import { hooksPluginDir, workflowsRoot } from '../src/terminal/pty-host-launch.ts'
import { CHANNELS } from '@openaflow/server/link'
import { APP_ID, APP_NAME } from '../src/app/shell-config.ts'
import { RELEASES_URL } from '../src/updates/update-sequence.ts'

const pkg = join(dirname(fileURLToPath(import.meta.url)), '..')
type Manifest = { version: string; dependencies?: Record<string, string>; devDependencies: Record<string, string> }
const manifest = () => JSON.parse(readFileSync(join(pkg, 'package.json'), 'utf8')) as Manifest
const NOTICES = 'C:\\tmp\\THIRD-PARTY-NOTICES.txt'
const NODE_PTY = join('C:', 'repo', 'node_modules', '.pnpm', 'node-pty@1.2.0-beta.18', 'node_modules', 'node-pty')
const config = (o: { version?: string; output?: string; platform?: 'win32' | 'linux' } = {}) => buildConfig({ noticesFile: NOTICES, nodePtyDir: NODE_PTY, ...o })

describe('electron-builder config', () => {
  test("per-user NSIS with the shell's identity", () => {
    const c = config()
    expect(c.appId).toBe(APP_ID)
    expect(c.productName).toBe(APP_NAME)
    expect(c.electronVersion).toBe(manifest().devDependencies.electron)
    expect(c.electronVersion).toMatch(/^\d+\.\d+\.\d+$/)
    expect(c.win?.target).toEqual([{ target: 'nsis', arch: ['x64'] }])
    expect(c.win?.icon).toBe('assets/icon.ico')
    const n = c.nsis!
    expect(n.oneClick).toBe(true)
    expect(n.perMachine).toBe(false)
    expect(n.createDesktopShortcut).toBe(false)
    expect(n.createStartMenuShortcut).toBe(true)
    expect(n.shortcutName).toBe(APP_NAME)
    expect(n.runAfterFinish).toBe(true)
    expect(n.deleteAppDataOnUninstall).toBe(false)
    expect(n.include).toBe('build/installer.nsh')
  })

  test("the app's file name is never the server's config folder", () => {
    // NSIS's `--delete-app-data` removes %APPDATA%\<this name> and %APPDATA%\<product name>. Windows folder names
    // ignore case.
    const name = config().extraMetadata?.name as string
    expect(name.toLowerCase()).not.toBe(CHANNELS.release.configDirName.toLowerCase())
    expect(APP_NAME.toLowerCase()).not.toBe(CHANNELS.release.configDirName.toLowerCase())
    expect(name).not.toMatch(/[@/\s]/)
    expect(UPDATER_CACHE_DIR).toBe(`${name}-updater`)
  })

  test('the install folder, the updater cache, and the exe carry the app name', () => {
    // %LOCALAPPDATA%\Programs\openaflow and %LOCALAPPDATA%\openaflow-updater.
    expect(config().extraMetadata?.name).toBe('openaflow')
    expect(UPDATER_CACHE_DIR).toBe('openaflow-updater')
    expect(EXE_NAME).toBe('OpenAFlow.exe')
  })

  test('the desktop package has no production dependency for the packager to collect', () => {
    expect(manifest().dependencies ?? {}).toEqual({})
    for (const name of ['electron-builder', 'electron-updater', '@electron/asar', 'yaml']) {
      expect(manifest().devDependencies[name], name).toMatch(/^\d+\.\d+\.\d+$/)
    }
    expect(manifest().version).toBe('0.1.0')
  })

  test('files', () => {
    // The two bundles, the main process and the window's preload. Everything else is inside them.
    expect(config().files).toEqual(['dist/main.cjs', 'dist/preload.cjs', 'assets/**/*', 'package.json', '!node_modules/**/*'])
  })

  test('server in extraResources, no node_modules', () => {
    const c = config()
    expect(c.extraResources).toContainEqual({ from: '../server/dist/app', to: 'server' })
    expect(c.extraResources).toContainEqual({ from: NOTICES, to: 'THIRD-PARTY-NOTICES.txt' })
    expect(c.npmRebuild).toBe(false)
    expect(c.nodeGypRebuild).toBe(false)
  })

  test('node-pty and the pty host sit outside the asar', () => {
    // A native .node file can't load from inside an asar. The host's bundle and node-pty sit in resources/pty-host,
    // so the bundle's require('node-pty') finds node_modules/node-pty beside it.
    for (const [platform, prebuilds] of [['win32', 'win32-x64'], ['linux', 'linux-x64']] as const) {
      const c = config({ platform })
      expect(c.extraResources).toContainEqual({ from: '../pty-host/dist/pty-host.cjs', to: 'pty-host/pty-host.cjs' })
      const pty = (c.extraResources as { from: string; to: string; filter?: string[] }[]).find((r) => r.to === 'pty-host/node_modules/node-pty')
      expect(pty?.from, platform).toBe(NODE_PTY)
      // Its package.json, its JavaScript (with lib/worker, which Windows uses), its licence, and this platform's prebuilt binaries.
      expect(pty?.filter, platform).toEqual(['package.json', 'LICENSE', 'lib/**/*.js', '!lib/**/*.test.js', `prebuilds/${prebuilds}/**/*`, '!**/*.pdb'])
      expect(c.files, platform).not.toContainEqual(expect.stringContaining('pty-host'))
      expect(c.asarUnpack, platform).toBeUndefined()
    }
    // By default, pnpm's link resolved to the real folder, which holds the pinned version.
    const real = (buildConfig({ noticesFile: NOTICES }).extraResources as { from: string; to: string }[]).find((r) => r.to === 'pty-host/node_modules/node-pty')!.from
    expect(real).not.toContain(`pty-host${sep}node_modules`)
    expect((JSON.parse(readFileSync(join(real, 'package.json'), 'utf8')) as { version: string }).version).toBe('1.2.0-beta.18')
  })

  test('Linux builds one x64 AppImage', () => {
    const c = config({ platform: 'linux' })
    expect(c.linux?.target).toEqual([{ target: 'AppImage', arch: ['x64'] }])
    expect(c.linux?.executableName).toBe('openaflow')
    // One name for every x64 build: electron-builder's ${arch} would say x64 in some places and x86_64 in others.
    const name = c.appImage?.artifactName
    for (const version of ['0.1.0', '1.2.3', '10.20.30']) {
      expect(name?.replace('${version}', version).replace('${ext}', 'AppImage')).toBe(`openaflow-${version}-x86_64.AppImage`)
      expect(appImageName(version)).toBe(`openaflow-${version}-x86_64.AppImage`)
    }
    expect(name).not.toMatch(/\s/)
    // electron-builder writes latest-linux.yml beside the AppImage when the config has a publish provider.
    expect(LINUX_UPDATE_FILE).toBe('latest-linux.yml')
    expect((c.publish as { provider?: string }).provider).toBe('github')
  })

  test('the Linux window and its .desktop file share one name', () => {
    // package.json's own desktopName is Dev's, so a run from source doesn't show as the installed app.
    expect((manifest() as Manifest & { desktopName?: string }).desktopName).toBe('openaflow-dev.desktop')
    expect(config({ platform: 'linux' }).extraMetadata?.desktopName).toBe('openaflow.desktop')
    expect(config({ platform: 'linux' }).linux?.syncDesktopName).toBe(true)
  })

  test('package target per platform', () => {
    expect(packageTarget('win32')).toEqual({ platform: 'win32', target: 'nsis' })
    expect(packageTarget('linux')).toEqual({ platform: 'linux', target: 'AppImage' })
    // Each target is the one the config names for that system.
    expect(config({ platform: 'win32' }).win?.target).toEqual([{ target: packageTarget('win32').target, arch: ['x64'] }])
    expect(config({ platform: 'linux' }).linux?.icon).toBe('build/icons')
    expect(config({ platform: 'linux' }).linux?.target).toEqual([{ target: packageTarget('linux').target, arch: ['x64'] }])
    for (const other of ['darwin', 'freebsd', 'aix'] as const) {
      expect(() => packageTarget(other), other).toThrow(new RegExp(`Windows and Linux only, not ${other}`))
    }
  })

  test('the hooks plugin sits outside the asar', () => {
    for (const platform of ['win32', 'linux'] as const) {
      const c = config({ platform })
      const plugin = (c.extraResources as { from: string; to: string }[]).find((r) => r.to === 'hooks-plugin')
      expect(plugin, platform).toEqual({ from: '../hooks-plugin/plugin', to: 'hooks-plugin' })
      expect(c.files, platform).not.toContainEqual(expect.stringContaining('hooks-plugin'))
      // The folder the app looks in, dev and packaged, is the one the build copies.
      expect(hooksPluginDir({ packaged: true, appPath: 'unused', resourcesPath: join('R', 'resources') })).toBe(join('R', 'resources', plugin!.to))
      expect(hooksPluginDir({ packaged: false, appPath: pkg, resourcesPath: 'unused' })).toBe(join(pkg, plugin!.from))
    }
    // The folder exists and holds the plugin's hooks and its script.
    const dir = join(pkg, '..', 'hooks-plugin', 'plugin')
    expect(readdirSync(join(dir, 'hooks'))).toContain('hooks.json')
    expect(readdirSync(join(dir, 'scripts'))).toContain('record.sh')
  })

  test('ships the workflow', () => {
    for (const platform of ['win32', 'linux'] as const) {
      const c = config({ platform })
      const flow = (c.extraResources as { from: string; to: string; filter?: string[] }[]).find((r) => r.to === 'workflows/claude-pod')
      expect(flow, platform).toMatchObject({ from: '../workflow/dist/claude-pod', to: 'workflows/claude-pod' })
      // Dot folders (.claude-plugin, the template's .openaflow) must be kept.
      expect(flow!.filter, platform).toEqual(expect.arrayContaining(['**/*', '**/.*', '**/.*/**/*']))
      expect(flow!.filter!.some((f) => f.startsWith('!')), platform).toBe(false)
      expect(c.files, platform).not.toContainEqual(expect.stringContaining('workflow'))
      expect(workflowsRoot({ packaged: true, appPath: 'unused', resourcesPath: join('R', 'resources') })).toBe(join('R', 'resources', 'workflows'))
      expect(join(pkg, flow!.from)).toBe(join(workflowsRoot({ packaged: false, appPath: pkg, resourcesPath: 'unused' }), 'claude-pod'))
    }
  })

  test('requireWorkflowDist stops with the pnpm build message when the folder is missing', () => {
    const dist = join(pkg, '..', 'workflow', 'dist', 'claude-pod')
    expect(() => requireWorkflowDist(join(pkg, 'no-such-folder'))).toThrow('run pnpm build first: packages/workflow/dist/claude-pod is missing')
    expect(() => requireWorkflowDist(pkg)).not.toThrow()
    expect(dist).toContain('claude-pod')
  })

  test('artifact names have no spaces', () => {
    const name = config().nsis!.artifactName!
    for (const version of ['0.1.0', '1.2.3', '10.20.30']) {
      for (const ext of ['exe', 'exe.blockmap']) {
        expect(name.replace('${version}', version).replace('${ext}', ext)).toBe(`openaflow-setup-${version}.${ext}`)
      }
    }
  })

  test('publish config', () => {
    const c = config()
    expect(c.publish).toEqual({ provider: 'github', owner: 'alvionlabs', repo: 'openaflow', releaseType: 'release' })
    expect(c.win?.verifyUpdateCodeSignature).toBe(false)
  })

  test("the error box's Releases link names the repo that publishes", () => {
    const publish = config().publish as { owner: string; repo: string }
    expect(RELEASES_URL).toBe(`https://github.com/${publish.owner}/${publish.repo}/releases`)
  })

  test('a local build never publishes and never signs', () => {
    const o = builderOptions({ noticesFile: NOTICES, nodePtyDir: NODE_PTY, version: '1.2.3', output: 'C:\\tmp\\out' })
    expect(o.publish).toBe('never')
    expect(o.projectDir).toBe(pkg)
    expect(o.config.forceCodeSigning).toBe(false)
  })

  test('version override', () => {
    const before = readFileSync(join(pkg, 'package.json'), 'utf8')
    expect(config({ version: '9.8.7' }).extraMetadata?.version).toBe('9.8.7')
    expect(config().extraMetadata?.version).toBe(manifest().version)
    expect(readFileSync(join(pkg, 'package.json'), 'utf8')).toBe(before)

    for (const bad of ['1.2', '1.2.3-beta', 'v1.2.3', '01.2.3', '1.02.3', '1.2.3 ', '', 'x']) {
      expect(() => checkVersion(bad), JSON.stringify(bad)).toThrow(/version/)
      expect(() => config({ version: bad }), JSON.stringify(bad)).toThrow(/version/)
    }
    expect(() => checkVersion('0.0.0')).not.toThrow()
  })

  test('the output folder goes in the config, and defaults to release', () => {
    expect(config({ output: 'C:\\tmp\\out' }).directories?.output).toBe('C:\\tmp\\out')
    expect(config().directories?.output).toBe('release')
  })

  test('the flags of pnpm package', () => {
    expect(parsePackageArgs([])).toEqual({})
    expect(parsePackageArgs(['--version=1.2.3', '--output=C:\\o'])).toEqual({ version: '1.2.3', output: 'C:\\o' })
    // pnpm passes a separator through from `pnpm package -- --version=...`.
    expect(parsePackageArgs(['--', '--version=1.2.3'])).toEqual({ version: '1.2.3' })
    expect(parsePackageArgs(['--test-feed'])).toEqual({ testFeed: true })
    expect(parsePackageArgs(['--test-hooks'])).toEqual({ testHooks: true })
    expect(parsePackageArgs(['--test-hooks', '--test-feed'])).toEqual({ testHooks: true, testFeed: true })
    expect(() => parsePackageArgs(['--test-hooks=1'])).toThrow(/--test-hooks=1/)
    // oxlint-disable-next-line no-useless-escape -- in JS, 'C:\o' is the string 'C:o'. Changing it changes the test input.
    expect(parsePackageArgs(['--version=1.2.3', '--test-feed', '--output=C:\o'])).toEqual({ version: '1.2.3', output: 'C:\o', testFeed: true })
    expect(() => parsePackageArgs(['--test-feed=1'])).toThrow(/--test-feed=1/)
    expect(() => parsePackageArgs(['--version=1.2'])).toThrow(/version/)
    expect(() => parsePackageArgs(['--output='])).toThrow(/output/)
    expect(() => parsePackageArgs(['--nope'])).toThrow(/--nope/)
  })

  test('the app opens after a normal install, and a silent install stays closed', () => {
    // An install proof runs silent. The update path runs silent too, with --force-run, which starts the one new copy.
    const builder = createRequire(join(pkg, 'package.json')).resolve('electron-builder')
    const lib = dirname(createRequire(builder).resolve('app-builder-lib/package.json'))
    const section = readFileSync(join(lib, 'templates', 'nsis', 'installSection.nsh'), 'utf8')
    expect(section).toMatch(/!ifdef RUN_AFTER_FINISH\s+\$\{ifNot\} \$\{Silent\}\s+\$\{orIf\} \$\{isForceRun\}\s+!insertmacro doStartApp/)
    const target = readFileSync(join(lib, 'out', 'targets', 'nsis', 'NsisTarget.js'), 'utf8')
    expect(target).toMatch(/runAfterFinish !== false\) \{\s+defines\.RUN_AFTER_FINISH = null/)
  })

  test('the installed NSIS templates hold no tree kill', () => {
    // A tree kill from the installer would reach a detached `claude`. This fails when an electron-builder bump adds one.
    const builder = createRequire(join(pkg, 'package.json')).resolve('electron-builder')
    const lib = dirname(createRequire(builder).resolve('app-builder-lib/package.json'))
    const dir = join(lib, 'templates', 'nsis')
    const files = readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile() && /\.ns[hi]$/.test(e.name))
    expect(files.length).toBeGreaterThan(5)
    const offenders = files.map((e) => join(e.parentPath, e.name)).filter((file) => /taskkill[^\n`]*\s\/t\b/i.test(readFileSync(file, 'utf8')))
    expect(offenders).toEqual([])
    // The ways it ends an app today: each process by its ID, or by image name.
    const check = readFileSync(join(dir, 'include', 'allowOnlyOneInstallerInstance.nsh'), 'utf8')
    expect(check).toContain('Stop-Process -Id')
    expect(check).toContain('taskkill')
  })
})
