import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { spawn } from 'node:child_process'
import {
  APPIMAGE_ROOT_PREFIX,
  appImagePlace,
  checkReleaseFolders,
  launchAppImage,
  requireTempHome,
  createRealConfigReader,
  endAppImage,
  checkNoPodDocs,
  checkWorkflowCopy,
  compareTrees,
  missingParts,
  processesUnder,
  proofPlace,
  refuseRealInstall,
  stateDiff,
  withInstallLock,
  type MachineState,
} from './install-check.ts'

let dir: string

const TEMPLATE_README = 'workflows/claude-pod/skills/init/scaffold/.openaflow/workflows/claude-pod/state/README.md'
const WORKFLOW_PARTS = ['workflows/claude-pod/.claude-plugin/plugin.json', 'workflows/claude-pod/LICENSE', TEMPLATE_README]

beforeEach(() => {
  dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'openaflow-install-check-')))
})
afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
})

const clean = (): MachineState => ({ uninstallKeys: [], runValue: null, startMenu: [], apps: [], updaterCache: false, realConfig: ['config.json 1'] })
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

/** A process ID that has already ended. */
/** A pid no process can have: the largest one `process.kill` takes. The pid of an ended child can be reused while the suite runs. */
const DEAD_PID = 2147483647

describe('stateDiff', () => {
  test('stateDiff names each leftover', () => {
    expect(stateDiff(clean(), clean())).toEqual([])

    const cases: [Partial<MachineState>, RegExp][] = [
      [{ uninstallKeys: ['HKEY_CURRENT_USER\\key-a'] }, /uninstall key.*key-a/],
      [{ runValue: '"x.exe" --hidden' }, /Run value.*x\.exe/],
      [{ startMenu: ['C:\\sm\\OpenAFlow.lnk'] }, /Start-menu.*OpenAFlow\.lnk/],
      [{ apps: [4242] }, /app process.*4242/],
      [{ updaterCache: true }, /updater cache/],
      [{ realConfig: ['config.json 1', 'new.json 5'] }, /real config.*new\.json/],
      [{ realConfig: ['config.json 2'] }, /real config.*config\.json/],
      [{ realConfig: [] }, /real config.*config\.json/],
    ]
    for (const [change, line] of cases) {
      const diff = stateDiff(clean(), { ...clean(), ...change })
      expect(diff, String(line)).toHaveLength(1)
      expect(diff[0]).toMatch(line)
    }
  })

  test('a folder that first appears during the proof is a leftover', () => {
    expect(stateDiff({ ...clean(), realConfig: null }, { ...clean(), realConfig: ['config.json 3'] })[0]).toMatch(/real config.*config\.json/)
    expect(stateDiff({ ...clean(), realConfig: null }, { ...clean(), realConfig: null })).toEqual([])
  })

  test('what was there before is no leftover', () => {
    const before = { ...clean(), apps: [7], runValue: 'x', updaterCache: true }
    expect(stateDiff(before, { ...before })).toEqual([])
  })

  test('every leftover gets its own line', () => {
    expect(stateDiff(clean(), { ...clean(), uninstallKeys: ['a', 'b'], apps: [1, 2] })).toHaveLength(4)
  })
})

describe('the real config folder', () => {
  const owner = (pid: number) => writeFileSync(join(dir, 'auto-continue-owner.json'), JSON.stringify({ pid, id: 'x' }))

  test("a live server's folder is left out", () => {
    writeFileSync(join(dir, 'config.json'), '{}')

    owner(process.pid)
    expect(createRealConfigReader(dir)()).toEqual({ files: null, held: true })

    owner(DEAD_PID)
    const stale = createRealConfigReader(dir)()
    expect(stale.held).toBe(false)
    expect(stale.files?.map((f) => f.split(' ')[0]).sort()).toEqual(['auto-continue-owner.json', 'config.json'])

    writeFileSync(join(dir, 'auto-continue-owner.json'), 'not json')
    expect(createRealConfigReader(dir)().held).toBe(false)
  })

  test('the first read decides for the whole proof', () => {
    writeFileSync(join(dir, 'config.json'), '{}')
    owner(process.pid)
    const read = createRealConfigReader(dir)
    expect(read().files).toBeNull()
    // The server ends during the proof. Both states still read null, so the diff can't name its files.
    owner(DEAD_PID)
    expect(read()).toEqual({ files: null, held: true })
  })

  test('no folder reads null, and is not held', () => {
    expect(createRealConfigReader(join(dir, 'no-such-folder'))()).toEqual({ files: null, held: false })
  })

  test("a file carries its modified time, a subfolder's files included", () => {
    mkdirSync(join(dir, 'resume-logs'))
    writeFileSync(join(dir, 'resume-logs', 'a.log'), 'x')
    writeFileSync(join(dir, 'config.json'), '{}')
    const read = createRealConfigReader(dir)
    const before = read().files!
    expect(before.some((f) => f.startsWith('resume-logs/a.log '))).toBe(true)
    utimesSync(join(dir, 'config.json'), new Date(1000), new Date(1000))
    expect(read().files).not.toEqual(before)
  })
})

describe('refuseRealInstall', () => {
  test('refuses a real install', () => {
    expect(() => refuseRealInstall(clean())).not.toThrow()
    expect(() => refuseRealInstall({ ...clean(), realConfig: null, updaterCache: true })).not.toThrow()
    expect(() => refuseRealInstall({ ...clean(), uninstallKeys: ['HKEY_CURRENT_USER\\the-key'] })).toThrow(/the-key/)
    expect(() => refuseRealInstall({ ...clean(), startMenu: ['C:\\sm\\OpenAFlow.lnk'] })).toThrow(/OpenAFlow\.lnk/)
    expect(() => refuseRealInstall({ ...clean(), runValue: '"C:\\real\\OpenAFlow.exe" --hidden' })).toThrow(/Run value/)
    expect(() => refuseRealInstall({ ...clean(), apps: [99] })).toThrow(/99/)
  })
})

describe('proofPlace', () => {
  test('its folders sit inside one temp root, and the env points at them', () => {
    const place = proofPlace(3110)
    try {
      expect(basename(place.root)).toMatch(/^openaflow-install-proof-/)
      expect(realpathSync.native(place.root)).toBe(place.root)
      expect(place.port).toBe(3110)
      expect(place.installDir.startsWith(place.root)).toBe(true)
      for (const name of ['OPENAFLOW_PORTS_DIR', 'OPENAFLOW_CLAUDE_DIR']) {
        expect(place.env[name]?.startsWith(place.root), name).toBe(true)
        expect(existsSync(place.env[name]!), name).toBe(true)
      }
      expect(place.env.OPENAFLOW_API_PORT).toBe('3110')
      // Never the real claude: this path has no file.
      expect(place.env.OPENAFLOW_CLAUDE_BIN?.startsWith(place.root)).toBe(true)
      expect(existsSync(place.env.OPENAFLOW_CLAUDE_BIN!)).toBe(false)
      expect(place.env.SystemRoot ?? place.env.SYSTEMROOT).toBeTruthy()
      expect(place.env.ELECTRON_RUN_AS_NODE).toBeUndefined()
      expect(Object.keys(place.env).filter((k) => k.toUpperCase().startsWith('VITEST'))).toEqual([])
    } finally {
      rmSync(place.root, { recursive: true, force: true })
    }
  })
})

describe('withInstallLock', () => {
  const opts = () => ({ path: join(dir, 'lock'), pollMs: 10, waitMs: 5000 })

  /** Runs `count` jobs at once and answers the most holders seen at one time. */
  const contend = async (count: number) => {
    let holders = 0
    let most = 0
    const job = () =>
      withInstallLock(async () => {
        holders++
        most = Math.max(most, holders)
        await sleep(25)
        holders--
      }, opts())
    await Promise.all(Array.from({ length: count }, job))
    return most
  }

  test('install lock', async () => {
    // One holder at a time.
    expect(await contend(3)).toBe(1)
    expect(existsSync(opts().path)).toBe(false)

    // A stale holder is taken over.
    writeFileSync(opts().path, String(DEAD_PID))
    await expect(withInstallLock(async () => 'took over', opts())).resolves.toBe('took over')

    // A throw frees it, and the error comes through.
    await expect(withInstallLock(() => Promise.reject(new Error('boom')), opts())).rejects.toThrow('boom')
    expect(existsSync(opts().path)).toBe(false)
    await expect(withInstallLock(async () => 'free', opts())).resolves.toBe('free')
  })

  test('a live holder is waited for, up to the limit', async () => {
    writeFileSync(opts().path, String(process.pid))
    await expect(withInstallLock(async () => 'never', { ...opts(), waitMs: 60 })).rejects.toThrow(new RegExp(String(process.pid)))
    // The live holder's lock stays.
    expect(existsSync(opts().path)).toBe(true)
  })

  test('waiters on one stale lock give one holder at a time', async () => {
    writeFileSync(opts().path, String(DEAD_PID))
    expect(await contend(4)).toBe(1)
    expect(readdirSync(dir)).toEqual([])
  })

  test('a lock with no process ID is stale only once it is old', async () => {
    writeFileSync(opts().path, '')
    await expect(withInstallLock(async () => 'x', { ...opts(), waitMs: 60 })).rejects.toThrow(/lock/)
    utimesSync(opts().path, new Date(Date.now() - 120_000), new Date(Date.now() - 120_000))
    await expect(withInstallLock(async () => 'old', opts())).resolves.toBe('old')
  })
})

// Linux only: the place is the Linux release check's.
describe.runIf(process.platform === 'linux')('appImagePlace', () => {
  test('a temp home, temp folders, the system PATH, and no FUSE', async () => {
    vi.stubEnv('HOME', '/home/real')
    vi.stubEnv('XDG_CONFIG_HOME', '/home/real/.config')
    vi.stubEnv('APPIMAGE', '/home/real/Apps/other.AppImage')
    vi.stubEnv('OPENAFLOW_CONFIG_DIR', '/home/real/.config/openaflow-server')
    vi.stubEnv('CLAUDE_CONFIG_DIR', '/home/real/.claude')
    const place = appImagePlace(8450)
    try {
      expect(basename(place.root).startsWith(APPIMAGE_ROOT_PREFIX)).toBe(true)
      expect(realpathSync.native(place.root)).toBe(place.root)
      expect(place.installDir.startsWith(`${place.root}/`)).toBe(true)
      for (const name of ['HOME', 'TMPDIR', 'XDG_CONFIG_HOME', 'XDG_CACHE_HOME', 'XDG_DATA_HOME', 'OPENAFLOW_PORTS_DIR', 'OPENAFLOW_CLAUDE_DIR']) {
        expect(place.env[name]?.startsWith(`${place.root}/`), name).toBe(true)
      }
      for (const name of ['HOME', 'TMPDIR', 'OPENAFLOW_PORTS_DIR', 'OPENAFLOW_CLAUDE_DIR']) expect(existsSync(place.env[name]!), name).toBe(true)
      // The app picks its own folders, as for a user, so the check sees which version it is.
      expect(place.env.OPENAFLOW_CONFIG_DIR).toBeUndefined()
      expect(place.env.OPENAFLOW_DESKTOP_DATA_DIR).toBeUndefined()
      expect(() => requireTempHome(place)).not.toThrow()
      // With no override, only these keep the app off the real home folder. One that is unset or outside stops the launch.
      for (const name of ['HOME', 'XDG_CONFIG_HOME', 'XDG_CACHE_HOME', 'XDG_DATA_HOME', 'TMPDIR']) {
        for (const value of [undefined, '', '/home/real', `${place.root}-other`, `${place.root}/../x`]) {
          const bad = { ...place, env: { ...place.env, [name]: value } }
          expect(() => requireTempHome(bad), `${name}=${value}`).toThrow(new RegExp(name))
          await expect(launchAppImage('/bin/true', bad), `${name}=${value}`).rejects.toThrow(new RegExp(name))
        }
      }
      expect(place.env.APPIMAGE_EXTRACT_AND_RUN).toBe('1')
      expect(place.env.PATH).toBe('/usr/local/bin:/usr/bin:/bin')
      expect(place.env.OPENAFLOW_API_PORT).toBe('8450')
      expect(place.env.OPENAFLOW_CLAUDE_BIN?.startsWith(place.root)).toBe(true)
      expect(existsSync(place.env.OPENAFLOW_CLAUDE_BIN!)).toBe(false)
      // Nothing of the caller's: not another AppImage, not a CLAUDE variable, not Electron or Vitest.
      expect(place.env.APPIMAGE).toBeUndefined()
      expect(place.env.CLAUDE_CONFIG_DIR).toBeUndefined()
      expect(Object.keys(place.env).filter((k) => /^(VITEST|ELECTRON_|NODE_)/i.test(k))).toEqual([])
    } finally {
      vi.unstubAllEnvs()
      rmSync(place.root, { recursive: true, force: true })
    }
  })
})

describe('checkReleaseFolders', () => {
  test("passes only the release's own two folders", () => {
    const at = (...names: string[]) => {
      const base = join(dir, names.join('+') || 'none')
      mkdirSync(base)
      for (const name of names) mkdirSync(join(base, name))
      return () => checkReleaseFolders(base)
    }
    expect(at('OpenAFlow', 'openaflow-server', 'dconf')).not.toThrow()
    // The server lost its version: it runs as Dev. The shell lost its name.
    expect(at('OpenAFlow', 'openaflow-server-dev')).toThrow(/openaflow-server-dev/)
    expect(at('OpenAFlow', 'openaflow-server', 'OpenAFlow Dev')).toThrow(/OpenAFlow Dev/)
    expect(at('openaflow-server')).toThrow(/OpenAFlow/)
    expect(at()).toThrow(/openaflow-server/)
  })
})

describe('missingParts', () => {
  test('names each part the AppImage lacks outside its asar', () => {
    const parts = ['app.asar', 'server/server.mjs', 'THIRD-PARTY-NOTICES.txt', 'pty-host/pty-host.cjs', 'pty-host/node_modules/node-pty/package.json', 'pty-host/node_modules/node-pty/prebuilds/linux-x64/pty.node', 'hooks-plugin/.claude-plugin/plugin.json', 'hooks-plugin/hooks/hooks.json', 'hooks-plugin/scripts/record.sh', ...WORKFLOW_PARTS]
    for (const part of parts) {
      mkdirSync(join(dir, part, '..'), { recursive: true })
      writeFileSync(join(dir, part), '')
    }
    expect(missingParts(dir)).toEqual([])
    rmSync(join(dir, 'hooks-plugin', '.claude-plugin'), { recursive: true })
    rmSync(join(dir, 'pty-host', 'node_modules', 'node-pty', 'prebuilds'), { recursive: true })
    expect(missingParts(dir)).toEqual(['pty-host/node_modules/node-pty/prebuilds/linux-x64', 'hooks-plugin/.claude-plugin/plugin.json'])
  })
})

describe.runIf(process.platform === 'linux')('endAppImage', () => {
  /** A stand-in for the AppImage runtime: a shell in its own process group, whose child is the app. */
  const startGroup = async (script: string) => {
    const child = spawn('sh', ['-c', script], { detached: true, stdio: 'ignore', windowsHide: true })
    await new Promise<void>((resolve) => child.once('spawn', resolve))
    // Its child has started once the shell has one.
    await sleep(200)
    return child.pid!
  }
  const groupGone = (pgid: number) => {
    try {
      process.kill(-pgid, 0)
      return false
    } catch {
      return true
    }
  }

  test('an app that ends on SIGTERM leaves nothing, and nothing is reported', async () => {
    const pid = await startGroup('sleep 30; true')
    const place = { root: dir, installDir: dir, env: {}, port: 0 }
    expect(await endAppImage(pid, place, { endMs: 5_000 })).toEqual([])
    expect(groupGone(pid)).toBe(true)
  })

  test('an app that ignores SIGTERM is reported, then killed', async () => {
    const pid = await startGroup('trap "" TERM; sleep 30; true')
    const place = { root: dir, installDir: dir, env: {}, port: 0 }
    const started = Date.now()
    const left = await endAppImage(pid, place, { endMs: 500 })
    expect(left).toContain(pid)
    expect(Date.now() - started).toBeLessThan(5_000)
    expect(groupGone(pid)).toBe(true)
  })

  test('processesUnder finds a process by its executable path, and only by it', async () => {
    const bin = join(dir, 'bin')
    mkdirSync(bin)
    const copy = join(bin, 'node-copy')
    // A copy of Node inside the folder stands in for the unpacked Electron. (A copy of sleep can be a multi-call binary
    // that ends at once under another name.)
    writeFileSync(copy, readFileSync(process.execPath), { mode: 0o755 })
    const child = spawn(copy, ['-e', 'setTimeout(() => {}, 30000)'], { stdio: 'ignore', windowsHide: true })
    await new Promise<void>((resolve) => child.once('spawn', resolve))
    try {
      let found: number[] = []
      for (let i = 0; i < 50 && found.length === 0; i++) {
        found = await processesUnder(`${dir}/`)
        if (found.length === 0) await sleep(50)
      }
      expect(found).toEqual([child.pid])
      expect(await processesUnder(`${join(dir, 'other')}/`)).toEqual([])
    } finally {
      child.kill('SIGKILL')
    }
  })
})


const plantFile = (rel: string, text = '') => {
  mkdirSync(join(dir, rel, '..'), { recursive: true })
  writeFileSync(join(dir, rel), text)
}

describe('workflow parts', () => {
  test('missingParts names workflows/claude-pod/.claude-plugin/plugin.json, its LICENSE, and the template README when absent', () => {
    expect(missingParts(dir)).toEqual(expect.arrayContaining(WORKFLOW_PARTS))
    for (const part of WORKFLOW_PARTS) {
      plantFile(part)
      expect(missingParts(dir), part).not.toContain(part)
    }
    // Each one alone is named when it is the one that is absent.
    for (const part of WORKFLOW_PARTS) {
      rmSync(join(dir, part))
      expect(missingParts(dir).filter((p) => p.startsWith('workflows/')), part).toEqual([part])
      plantFile(part)
    }
  })
})

describe('leftover pod-docs', () => {
  test('leftover pod-docs fails', () => {
    for (const part of WORKFLOW_PARTS) plantFile(part, 'clean')
    expect(() => checkNoPodDocs(dir)).not.toThrow()
    // A name with pod-docs in a path.
    plantFile('workflows/claude-pod/skills/init/scaffold/pod-docs/README.md', 'clean')
    expect(() => checkNoPodDocs(dir)).toThrow(/pod-docs[\\/]README\.md/)
    rmSync(join(dir, 'workflows/claude-pod/skills/init/scaffold/pod-docs'), { recursive: true })
    // Text in a file, in a dot folder.
    plantFile('workflows/claude-pod/.claude-plugin/x.json', 'see pod-docs/plans')
    expect(() => checkNoPodDocs(dir)).toThrow(/\.claude-plugin[\\/]x\.json/)
    rmSync(join(dir, 'workflows/claude-pod/.claude-plugin/x.json'))
    expect(() => checkNoPodDocs(dir)).not.toThrow()
    // Other places under resources may say pod-docs; only workflows/ is checked. No workflows folder is fine here (missingParts names it).
    plantFile('server/server.mjs', 'pod-docs')
    expect(() => checkNoPodDocs(dir)).not.toThrow()
    rmSync(join(dir, 'workflows'), { recursive: true })
    expect(() => checkNoPodDocs(dir)).not.toThrow()
  })
})

describe('packaged workflow copy', () => {
  const STATE = 'skills/init/scaffold/.openaflow/workflows/claude-pod/state'
  /** The built workflow: its README, a file in a dot folder, and the template's empty folders, each held by a `.gitkeep`. */
  const plantSource = (root: string) => {
    const put = (rel: string, text = '') => {
      mkdirSync(join(root, rel, '..'), { recursive: true })
      writeFileSync(join(root, rel), text)
    }
    put('.claude-plugin/plugin.json', '{"version":"0.11.10"}')
    put(`${STATE}/README.md`, '# pod docs\n\npod docs: 2\n')
    put(`${STATE}/handoff-queue.md`, '# Handoff Queue\n')
    for (const d of ['plans', 'sprints/archive', 'ideas', 'known-issues', 'feature-details']) put(`${STATE}/${d}/.gitkeep`)
    return put
  }

  test('the same tree matches, a dropped .gitkeep and its empty folder count as the same, and every other difference is named', () => {
    const source = join(dir, 'source')
    const packaged = join(dir, 'packaged')
    plantSource(source)
    const put = plantSource(packaged)
    expect(compareTrees(packaged, source)).toEqual([])

    // What electron-builder does: every .gitkeep gone, so the empty folders are gone too. Setup makes those folders.
    for (const d of ['plans', 'sprints', 'ideas', 'known-issues', 'feature-details']) rmSync(join(packaged, STATE, d), { recursive: true })
    expect(compareTrees(packaged, source)).toEqual([])
    // An empty folder, or one that holds only .gitkeep files, in the copy only: the same.
    mkdirSync(join(packaged, 'empty', 'deeper'), { recursive: true })
    put('kept/.gitkeep')
    expect(compareTrees(packaged, source)).toEqual([])

    // A missing file, a changed file, an extra file, and a folder with a real file in it.
    rmSync(join(packaged, STATE, 'README.md'))
    put('.claude-plugin/plugin.json', '{"version":"0.11.9"}')
    put('extra.txt', 'x')
    put('kept/notes.md', 'x')
    expect(compareTrees(packaged, source)).toEqual([
      'differs .claude-plugin/plugin.json',
      'extra extra.txt',
      'extra kept',
      'extra kept/notes.md',
      `missing ${STATE}/README.md`,
    ])
  })

  test('checkWorkflowCopy reads resources/workflows/claude-pod, and names the step and each difference', () => {
    const source = join(dir, 'dist', 'claude-pod')
    plantSource(source)
    const copy = join(dir, 'resources', 'workflows', 'claude-pod')
    plantSource(copy)
    expect(() => checkWorkflowCopy(join(dir, 'resources'), source)).not.toThrow()
    // A dropped .gitkeep is not a difference: setup makes the folder.
    rmSync(join(copy, STATE, 'plans'), { recursive: true })
    expect(() => checkWorkflowCopy(join(dir, 'resources'), source)).not.toThrow()
    rmSync(join(copy, STATE, 'README.md'))
    expect(() => checkWorkflowCopy(join(dir, 'resources'), source)).toThrow(`the packaged workflow differs from dist/claude-pod: missing ${STATE}/README.md`)
    // No packaged copy at all: one line, not a list of every file.
    rmSync(join(dir, 'resources'), { recursive: true })
    expect(() => checkWorkflowCopy(join(dir, 'resources'), source)).toThrow('the packaged workflow is missing: resources/workflows/claude-pod')
  })
})
