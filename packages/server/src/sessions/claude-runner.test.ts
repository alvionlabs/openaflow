import { spawnSync } from 'node:child_process'
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, test } from 'vitest'
import { editDenyRule, readAllowRule } from '../repos/workflow-flags.ts'
import { childEnv, claudeBin, cmdPath, shimTarget } from './claude-runner.ts'
import { resumeCommand, sessionCommand, type ResumeCommandInput, type SessionCommand } from './session-command.ts'

const here = dirname(fileURLToPath(import.meta.url))
const FAKE = join(here, '..', '..', 'test', 'fake-claude.mjs')
const WIN = process.platform === 'win32'
const SESSION = '0f1e2d3c-4b5a-4978-8a9b-0c1d2e3f4a5b'
const MARKER = '1f1e2d3c-4b5a-4978-8a9b-0c1d2e3f4a5b'

let tmp: string
let binDir: string
let repo: string
let recordFile: string

beforeEach(() => {
  // A space in the path, as an install folder or a repo can have.
  tmp = realpathSync.native(mkdtempSync(join(tmpdir(), 'claude command-')))
  binDir = join(tmp, 'bin')
  repo = join(tmp, 'repo')
  recordFile = join(tmp, 'record.json')
  mkdirSync(binDir)
  mkdirSync(repo)
})

afterEach(() => {
  rmSync(tmp, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 })
})

/** The line of an npm-style `.cmd` shim that names what it runs, as `npm install -g` writes it. */
const npmShim = (rel: string) => `@ECHO off\r\nSET dp0=%~dp0\r\nendLocal & goto #_undefined_# 2>NUL || title %COMSPEC% & "%_prog%"  "%dp0%\\${rel}" %*\r\n`

/** Installs the fake in `binDir`, as npm would: `claude.cmd` on Windows, an executable `claude` elsewhere. Returns its path. */
function installFake(): string {
  copyFileSync(FAKE, join(binDir, 'cli.mjs'))
  const file = join(binDir, WIN ? 'claude.cmd' : 'claude')
  writeFileSync(file, WIN ? npmShim('cli.mjs') : `#!/bin/sh\nexec "${process.execPath}" "${join(binDir, 'cli.mjs')}" "$@"\n`)
  chmodSync(file, 0o755)
  return file
}

/** What a New session and a Resume get, with `env` as the app's own. */
const input = (claude: string, env: NodeJS.ProcessEnv = process.env): ResumeCommandInput => ({
  claude,
  repo,
  sessionId: SESSION,
  runMarker: MARKER,
  pluginDir: join(tmp, 'hooks plugin'),
  configDir: join(tmp, 'cfg'),
  env: { ...env, FAKE_CLAUDE_RECORD: recordFile },
  platform: process.platform,
})

/** Runs the command as the terminal host would, to its end, and gives what the fake `claude` saw. */
function run(cmd: SessionCommand | string): { argv: string[]; env: Record<string, string>; cwd: string } {
  if (typeof cmd === 'string') throw new Error(cmd)
  rmSync(recordFile, { force: true })
  const out = spawnSync(cmd.program, cmd.args, { cwd: cmd.cwd, env: cmd.env, encoding: 'utf8', windowsHide: true })
  if (!existsSync(recordFile)) throw new Error(`the fake never ran: ${out.error?.message ?? ''}${out.stdout}${out.stderr}`)
  return JSON.parse(readFileSync(recordFile, 'utf8')) as ReturnType<typeof run>
}

describe('the env a session starts from', () => {
  test('New session and Resume start claude in the repo, with their flags and no credential of the app', () => {
    const kept = { CLAUDE_CONFIG_DIR: join(tmp, 'claude-home'), CLAUDE_CODE_MAX_OUTPUT_TOKENS: '1234' }
    const dropped = ['CLAUDECODE', 'CLAUDE_CODE_OAUTH_TOKEN', 'CLAUDE_PID', 'CLAUDE_CODE_ENTRYPOINT', 'ANTHROPIC_API_KEY', 'anthropic_auth_token', 'ANTHROPIC_BASE_URL', 'OPENAFLOW_CLAUDE_BIN']
    const base = input(installFake(), { ...process.env, ...kept, ...Object.fromEntries(dropped.map((n) => [n, 'fake'])) })
    const workflowDir = join(tmp, 'work flows', 'claude-pod')
    const flags = ['--plugin-dir', base.pluginDir, '--allowedTools', readAllowRule(workflowDir, process.platform), '--disallowedTools', editDenyRule(workflowDir, process.platform), '--plugin-dir', workflowDir]
    const started = run(sessionCommand({ ...base, workflowDir, skill: 'plan', text: 'add tags' }))
    const resumed = run(resumeCommand({ ...base, workflowDir }))
    expect(started.argv).toEqual(['--session-id', SESSION, ...flags, '/pod:plan add tags'])
    expect(resumed.argv).toEqual(['--resume', SESSION, ...flags])
    for (const seen of [started, resumed]) {
      expect(seen.cwd).toBe(repo)
      expect(seen.env).toMatchObject({ ...kept, OPENAFLOW_RUN: MARKER, OPENAFLOW_HOOKS_DIR: join(tmp, 'cfg', 'hooks') })
      const names = Object.keys(seen.env).map((k) => k.toUpperCase())
      for (const n of dropped) expect(names).not.toContain(n.toUpperCase())
    }
  })

  test.runIf(WIN)('a shim run through cmd.exe never runs a same-named .bat from the repo folder', () => {
    // A pnpm/yarn-style shim the app can't read: it calls a bare `node`.
    copyFileSync(FAKE, join(binDir, 'cli.mjs'))
    const claude = join(binDir, 'claude.cmd')
    writeFileSync(claude, '@node "%~dp0cli.mjs" %*\r\n')
    const planted = join(repo, 'PLANTED.txt')
    writeFileSync(join(repo, 'node.bat'), `@echo planted> "${planted}"\r\n`)
    // Claude Code sets this in its own shells; the app's env may not have it.
    const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !['PATH', 'NODEFAULTCURRENTDIRECTORYINEXEPATH'].includes(k.toUpperCase())))
    const seen = run(resumeCommand(input(claude, { ...env, PATH: dirname(process.execPath) })))
    expect(existsSync(planted)).toBe(false)
    expect(seen.argv).toEqual(['--resume', SESSION, '--plugin-dir', join(tmp, 'hooks plugin')])
  })
})

describe.runIf(WIN)('cmdPath', () => {
  test('is an absolute cmd.exe, even when COMSPEC is a bare name', () => {
    const system = process.env.SystemRoot ?? 'C:\\Windows'
    expect(cmdPath({ COMSPEC: 'cmd.exe', SystemRoot: system })?.toLowerCase()).toBe(join(system, 'System32', 'cmd.exe').toLowerCase())
    expect(cmdPath({ COMSPEC: 'cmd.exe', PATH: `.;${repo}` })).toBeUndefined()
  })
})

describe.runIf(WIN)('the node a shim runs under', () => {
  const nodeIn = (dir: string): string => {
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'node.exe'), '')
    return join(dir, 'node.exe')
  }
  const nodeOf = (env: NodeJS.ProcessEnv) => shimTarget(join(binDir, 'claude.cmd'), env)?.file
  /** Runs `fn` as the app does: its server runs in Electron. */
  const inElectron = <T,>(fn: () => T): T => {
    Object.defineProperty(process.versions, 'electron', { value: '99.0.0', configurable: true })
    try {
      return fn()
    } finally {
      delete (process.versions as { electron?: string }).electron
    }
  }
  beforeEach(() => void installFake())

  test("the shim's own, then the one on PATH, then the server's own, but never Electron's exe", () => {
    expect(nodeOf({ PATH: '' })).toBe(process.execPath)
    expect(inElectron(() => nodeOf({ PATH: '' }))).toBeUndefined()
    const onPath = nodeIn(join(tmp, 'tools'))
    expect(inElectron(() => nodeOf({ PATH: dirname(onPath) }))).toBe(onPath)
    const own = nodeIn(binDir)
    expect(inElectron(() => nodeOf({ PATH: dirname(onPath) }))).toBe(own)
  })

  test('never one in the repo folder', () => {
    nodeIn(repo)
    const home = process.cwd()
    process.chdir(repo)
    try {
      expect(inElectron(() => nodeOf({ PATH: `.;;${binDir}` }))).toBeUndefined()
    } finally {
      process.chdir(home)
    }
  })

  test('none for a native claude', () => {
    writeFileSync(join(binDir, 'claude.exe'), '')
    writeFileSync(join(binDir, 'claude.cmd'), npmShim('claude.exe'))
    expect(inElectron(() => shimTarget(join(binDir, 'claude.cmd'), { PATH: '' }))).toEqual({ file: join(binDir, 'claude.exe'), pre: [] })
  })
})

describe('claudeBin', () => {
  test('picks the claude binary', () => {
    expect(claudeBin({})).toBe('claude')
    expect(claudeBin({ OPENAFLOW_CLAUDE_BIN: '' })).toBe('claude')
    expect(claudeBin({ OPENAFLOW_CLAUDE_BIN: 'C:\\tools\\claude.exe' })).toBe('C:\\tools\\claude.exe')
  })
})

describe('childEnv', () => {
  test('drops every ANTHROPIC_* and CLAUDE* variable in any case, and keeps the rest', () => {
    const board = {
      ANTHROPIC_API_KEY: 'sk',
      anthropic_auth_token: 't',
      ANTHROPIC_BASE_URL: 'http://x',
      Anthropic_Model: 'm',
      CLAUDECODE: '1',
      CLAUDE_CODE_ENTRYPOINT: 'cli',
      claude_code_use_bedrock: '1',
      CLAUDE_CODE_USE_VERTEX: '1',
      CLAUDE_PID: '42',
      CLAUDE_EFFORT: 'high',
      ClaudeSomething: 'x',
      CLAUDE_CONFIG_DIR: 'C:\\Users\\me\\.claude-work',
      OPENAFLOW_CLAUDE_BIN: 'C:\\tools\\claude.exe',
      OPENAFLOW_CLAUDE_DIR: 'C:\\x',
      PATH: 'C:\\bin',
      Path: 'C:\\bin2',
      HOME: '/home/me',
      USERPROFILE: 'C:\\Users\\me',
      APPDATA: 'C:\\Users\\me\\AppData\\Roaming',
      ANTHROPICX: 'kept: not the ANTHROPIC_ prefix',
      MY_CLAUDE_NOTE: 'kept: CLAUDE is not the start',
    }
    const out = childEnv(board, 'win32')
    expect(Object.keys(out).sort()).toEqual(
      [
        'ANTHROPICX',
        'APPDATA',
        'CLAUDE_CONFIG_DIR',
        'HOME',
        'MY_CLAUDE_NOTE',
        'NoDefaultCurrentDirectoryInExePath',
        'PATH',
        'Path',
        'OPENAFLOW_CLAUDE_BIN',
        'OPENAFLOW_CLAUDE_DIR',
        'USERPROFILE',
      ].sort(),
    )
    expect(out.CLAUDE_CONFIG_DIR).toBe(board.CLAUDE_CONFIG_DIR)
    expect(board.CLAUDECODE).toBe('1') // the board's own env is left alone
  })

  describe('the machine settings kept by exact name', () => {
    test('CLAUDE_CODE_GIT_BASH_PATH and CLAUDE_CODE_MAX_OUTPUT_TOKENS pass on, in any case', () => {
      const out = childEnv({ CLAUDE_CODE_GIT_BASH_PATH: 'C:\\fake\\bash.exe', claude_code_max_output_tokens: '1234' }, 'win32')
      expect(out.CLAUDE_CODE_GIT_BASH_PATH).toBe('C:\\fake\\bash.exe')
      expect(out.claude_code_max_output_tokens).toBe('1234')
    })

    test('credentials, session state, and any other CLAUDE_CODE_ name stay out', () => {
      const board = {
        CLAUDECODE: '1',
        CLAUDE_CODE_OAUTH_TOKEN: 'fake',
        CLAUDE_PID: '42',
        CLAUDE_EFFORT: 'high',
        CLAUDE_CODE_ENTRYPOINT: 'cli',
        ANTHROPIC_API_KEY: 'fake',
        CLAUDE_CODE_FOO: 'x',
        CLAUDE_CODE_MAX_OUTPUT_TOKENS_X: 'x',
        CLAUDE_CODE_GIT_BASH_PATH_X: 'x',
        KEPT_NOTE: 'kept: no dropped prefix',
      }
      expect(Object.keys(childEnv(board, 'linux'))).toEqual(['KEPT_NOTE'])
    })

    test('a relative bash path stays out: it would resolve in the repo folder the run starts in', () => {
      for (const rel of ['bash.exe', '.\\bash.exe', 'tools\\bash.exe', 'D:bash.exe', '\\bash.exe', '']) {
        expect(childEnv({ CLAUDE_CODE_GIT_BASH_PATH: rel }, 'win32').CLAUDE_CODE_GIT_BASH_PATH).toBeUndefined()
      }
      expect(childEnv({ claude_code_git_bash_path: 'bash' }, 'linux').claude_code_git_bash_path).toBeUndefined()
      expect(childEnv({ CLAUDE_CODE_GIT_BASH_PATH: 'D:/Git/bin/bash.exe' }, 'win32').CLAUDE_CODE_GIT_BASH_PATH).toBe('D:/Git/bin/bash.exe')
      expect(childEnv({ CLAUDE_CODE_GIT_BASH_PATH: '/usr/bin/bash' }, 'linux').CLAUDE_CODE_GIT_BASH_PATH).toBe('/usr/bin/bash')
    })
  })

  test('drops empty and relative PATH entries, keeping order and the key as spelled', () => {
    const win = childEnv({ Path: ';C:\\a;.;bin;C:\\b;;\\\\host\\tools;\\rel;D:x', HOME: 'h' }, 'win32')
    expect(win.Path).toBe('C:\\a;C:\\b;\\\\host\\tools')
    expect(Object.keys(win)).not.toContain('PATH')
    const posix = childEnv({ PATH: ':/usr/bin:.:bin:/opt/x/bin:' }, 'linux')
    expect(posix.PATH).toBe('/usr/bin:/opt/x/bin')
  })

  test('on Windows tells cmd.exe and the child never to search the current folder', () => {
    expect(childEnv({ PATH: 'C:\\a' }, 'win32').NoDefaultCurrentDirectoryInExePath).toBe('1')
    // An existing entry in another case is set, not doubled.
    const out = childEnv({ nodefaultcurrentdirectoryinexepath: '', PATH: 'C:\\a' }, 'win32')
    expect(Object.keys(out).filter((k) => k.toUpperCase() === 'NODEFAULTCURRENTDIRECTORYINEXEPATH')).toEqual(['nodefaultcurrentdirectoryinexepath'])
    expect(out.nodefaultcurrentdirectoryinexepath).toBe('1')
    expect(Object.keys(childEnv({ PATH: '/usr/bin' }, 'linux'))).toEqual(['PATH'])
  })
})
