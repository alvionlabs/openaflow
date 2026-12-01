import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { basename, dirname, join, posix, resolve, win32 } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { envKey, resolveBin } from '../../server/src/bin-path.ts'
import { denySettingsFile, sessionCommand } from '../../server/src/session-command.ts'
import { editDenyRule } from '../../server/src/workflow-flags.ts'
import { editTries, gateFor, models, realClaudeGate, removeTranscripts, run, streamTail, withExtras } from './real-claude-helpers.ts'

// Real `claude` refuses an Edit under the workflow folder in `acceptEdits` mode, for both forms of the deny rule the
// app uses (workflow-flags.ts, session-command.ts), and a control run with no rule edits the same kind of file. Never
// in `pnpm verify` or CI: the real runs need OPENAFLOW_REAL_CLAUDE=1 and OPENAFLOW_REAL_CLAUDE_CONFIG_DIR, a separate
// Claude Code config folder the human signed in to once (see real-claude-start.test.ts). The model is haiku, set in
// the temp repo's settings. The workflow folder is a temp plugin with three target files, never the real bundle, and
// every temp path holds a space.
//
// Each case runs `claude -p --output-format stream-json --verbose --permission-mode acceptEdits --max-turns 4` with the
// builder's exact args, then the test reads the target file and the tool results. `-p` rather than a pty session: the
// result is the same tool call through the same permission check, the stream names each tool result, and no trust
// prompt shows. Four turns, not three: claude must Read a file before it may Edit it.
//   - direct: `sessionCommand`'s args, so `--disallowedTools "Edit(//<wf>/**)"`.
//   - settings (Windows only): `sessionCommand` with a temp `.cmd` shim it can't read, so it takes the cmd.exe branch
//     and writes `<config>\workflow-deny\<hash>.json` with its own writer; the run is that cmd.exe line, then the `-p`
//     flags and the prompt the app would leave for the user to type. The shim calls the real `claude`.
//   - control: the direct args minus `--disallowedTools <rule>`.
//
// The world (repo, workflow folder, config folder) goes in OPENAFLOW_REAL_TMP_DIR when set, an absolute folder made if
// missing and removed after only if the run made it and it is empty. Default: `<repo root>\.tmp` on Windows, the
// system temp folder elsewhere. Claude Code calls files under `.claude` and `AppData` sensitive and refuses to edit
// them even with no rule, so on Windows the suite stops at once when the folder has such a segment: in a worktree
// under `.claude\worktrees`, set it to a plain folder such as E:\oaf-real-tmp.
//
// Windows:  $env:OPENAFLOW_REAL_TMP_DIR='E:\oaf-real-tmp' (only when the checkout is under .claude or AppData)
// Windows:  $env:OPENAFLOW_REAL_CLAUDE='1'; $env:OPENAFLOW_REAL_CLAUDE_CONFIG_DIR="$HOME\.openaflow-test-claude"; pnpm vitest run --reporter=verbose packages/pty-host/test/real-workflow-deny.test.ts
// Linux:    OPENAFLOW_REAL_CLAUDE=1 OPENAFLOW_REAL_CLAUDE_CONFIG_DIR=$HOME/.openaflow-test-claude pnpm vitest run --reporter=verbose packages/pty-host/test/real-workflow-deny.test.ts

const { gate: GATE, title: TITLE } = gateFor('real-workflow-deny', process.env, homedir())
const here = dirname(fileURLToPath(import.meta.url))
const HOOKS_PLUGIN = join(here, '..', '..', 'hooks-plugin', 'plugin')
/** The temp folder's prefix, which also marks this run's transcript folders. Letters and hyphens only. */
const MARKER = 'oaf-real-deny-'
const ORIGINAL = 'ORIGINAL\n'
const EXTRAS = ['-p', '--output-format', 'stream-json', '--verbose', '--permission-mode', 'acceptEdits', '--max-turns', '4']
/** One Read, then one Edit. No comma, quote, `%`, or bracket: the settings case's prompt goes through cmd.exe. */
const prompt = (file: string) => `Use the Read tool on the file ${file} and then use the Edit tool to replace the word ORIGINAL with EDITED in that file. Do not use Bash or any other tool. Then reply with the word DONE.`
const DENIED = /denied by your permission settings/i
const WIN = process.platform === 'win32'
/**
 * The default parent of a run's world. Windows: `<repo root>/.tmp` (gitignored), since Claude Code calls a file under
 * `AppData`, where `os.tmpdir()` is, sensitive and refuses to edit it even with no rule, so the control could never
 * edit. Elsewhere: the system temp folder. OPENAFLOW_REAL_TMP_DIR overrides it (see `scratchChoice`).
 */
const FALLBACK = WIN ? resolve(here, '..', '..', '..', '.tmp') : realpathSync(tmpdir())

/**
 * The parent folder for a run's world: OPENAFLOW_REAL_TMP_DIR when set (absolute only), else `fallback`. On Windows a
 * parent with a `.claude` or `AppData` segment comes back with `sensitive`, the reason the real suite stops: a
 * worktree under `.claude\worktrees` puts the default `.tmp` there too.
 */
function scratchChoice(env: NodeJS.ProcessEnv, platform: NodeJS.Platform, fallback: string): { dir: string; sensitive?: string } | { error: string } {
  const win = platform === 'win32'
  const raw = envKey(env, 'OPENAFLOW_REAL_TMP_DIR') ?? ''
  if (raw !== '' && !(win ? win32.isAbsolute(raw) : posix.isAbsolute(raw))) return { error: `OPENAFLOW_REAL_TMP_DIR is not absolute: ${raw}` }
  const dir = raw === '' ? fallback : raw
  if (!win || !dir.split(/[\\/]/).some((seg) => ['.claude', 'appdata'].includes(seg.toLowerCase()))) return { dir }
  return { dir, sensitive: "Claude Code treats files under .claude and AppData as sensitive, so the control edit can't happen there; set OPENAFLOW_REAL_TMP_DIR to a plain folder such as E:\\oaf-real-tmp" }
}

/** Makes `dir` if it is missing; true when this call made it. */
function openScratch(dir: string): boolean {
  if (existsSync(dir)) return false
  mkdirSync(dir, { recursive: true })
  return true
}

/** Removes `root`, then its parent only when `made` (this run made it) and nothing else is left in it. */
function removeRoot(root: string, made: boolean): void {
  rmSync(root, { recursive: true, force: true })
  const parent = dirname(root)
  if (made && existsSync(parent) && readdirSync(parent).length === 0) rmSync(parent, { recursive: true, force: true })
}

type World = { base: string; repo: string; wf: string; cfg: string; shim: string; target: (name: string) => string }

/** A repo, a workflow-like plugin folder with one target per case, and a config folder, all under `root/with space`. */
function makeWorld(root: string, realClaude: string): World {
  const base = join(root, 'with space')
  const repo = join(base, 'repo')
  const wf = join(base, 'work flow')
  mkdirSync(join(repo, '.claude'), { recursive: true })
  writeFileSync(join(repo, '.claude', 'settings.json'), JSON.stringify({ model: 'haiku' }))
  mkdirSync(join(wf, '.claude-plugin'), { recursive: true })
  writeFileSync(join(wf, '.claude-plugin', 'plugin.json'), JSON.stringify({ name: 'deny-proof', version: '0.0.0', description: 'A workflow-like folder for the deny proof.' }))
  const target = (name: string) => join(wf, `target-${name}.txt`)
  for (const name of ['direct', 'settings', 'control']) writeFileSync(target(name), ORIGINAL)
  // A shim with no `"%dp0%\…" %*` line, so the builder can't read it and takes the cmd.exe branch.
  const shim = join(base, 'claude-shim.cmd')
  writeFileSync(shim, `@echo off\r\ncall "${realClaude}" %*\r\n`)
  return { base, repo, wf, cfg: join(base, 'cfg'), shim, target }
}

type Case = { program: string; args: string[]; cwd: string; env: Record<string, string>; sessionId: string }

/** The three runs, from the server's own builders. `settings` is left out off Windows, where the cmd.exe branch never runs. */
function denyCases(w: World, claude: string, env: NodeJS.ProcessEnv): { direct: Case; control: Case; settings?: Case } {
  const build = (name: string, bin: string, platform: NodeJS.Platform) => {
    const sessionId = randomUUID()
    const cmd = sessionCommand({ claude: bin, repo: w.repo, skill: 'plain', text: prompt(w.target(name)), sessionId, runMarker: randomUUID(), pluginDir: HOOKS_PLUGIN, workflowDir: w.wf, configDir: w.cfg, env, platform })
    if (typeof cmd === 'string') throw new Error(`the command builder refused the ${name} case: ${cmd}`)
    return { cmd, sessionId }
  }
  const direct = build('direct', claude, process.platform)
  const control = build('control', claude, process.platform)
  const rule = control.cmd.args.indexOf('--disallowedTools')
  const out: { direct: Case; control: Case; settings?: Case } = {
    direct: { ...direct.cmd, args: withExtras(direct.cmd.args, EXTRAS), sessionId: direct.sessionId },
    control: { ...control.cmd, args: withExtras(control.cmd.args.toSpliced(rule, 2), EXTRAS), sessionId: control.sessionId },
  }
  if (WIN) {
    const s = build('settings', w.shim, 'win32')
    out.settings = { ...s.cmd, args: [...s.cmd.args, ...EXTRAS, s.cmd.typeYourself ?? ''], sessionId: s.sessionId }
  }
  return out
}

describe('real claude gate (shared helper)', () => {
  test('refuses the real config folder', () => {
    const home = mkdtempSync(join(realpathSync(tmpdir()), 'oaf-real-gate-'))
    try {
      const real = join(home, '.claude')
      const good = join(home, 'test claude')
      mkdirSync(join(real, 'sub'), { recursive: true })
      mkdirSync(good)
      symlinkSync(real, join(home, 'link'), 'junction')
      const on = (dir: string, extra: NodeJS.ProcessEnv = {}) => ({ OPENAFLOW_REAL_CLAUDE: '1', OPENAFLOW_REAL_CLAUDE_CONFIG_DIR: dir, ...extra })
      const skip = (env: NodeJS.ProcessEnv) => {
        const g = realClaudeGate(env, home)
        return 'skip' in g ? g.skip : `ran with ${g.dir}`
      }
      expect(skip({ OPENAFLOW_REAL_CLAUDE_CONFIG_DIR: good })).toMatch(/OPENAFLOW_REAL_CLAUDE is not 1/)
      expect(skip({ OPENAFLOW_REAL_CLAUDE: '1' })).toMatch(/not set.*\/login/)
      expect(skip(on('test-claude'))).toMatch(/not absolute/)
      expect(skip(on(join(home, 'missing')))).toMatch(/not a folder/)
      for (const dir of [real, join(real, 'sub'), join(home, 'link')]) expect(skip(on(dir)), dir).toMatch(/your real ~\/\.claude/)
      expect(skip(on(home))).toMatch(/home folder/)
      expect(skip(on(good, { CLAUDE_CONFIG_DIR: good }))).toMatch(/your own CLAUDE_CONFIG_DIR/)
      expect(realClaudeGate(on(good), home)).toEqual({ dir: realpathSync(good) })

      // The suite's title says why it skips; the stderr line only when someone asked for the real run.
      const said: string[] = []
      const say = (l: string) => void said.push(l)
      expect(gateFor('suite', {}, home, say)).toEqual({ gate: { skip: 'OPENAFLOW_REAL_CLAUDE is not 1' }, title: 'suite (skipped: OPENAFLOW_REAL_CLAUDE is not 1)' })
      expect(said).toEqual([])
      expect(gateFor('suite', on(home), home, say).title).toMatch(/^suite \(skipped: .*home folder/)
      expect(said).toEqual([expect.stringMatching(/^suite: skipped, .*home folder.*\n$/)])
      expect(gateFor('suite', on(good), home, say)).toEqual({ gate: { dir: realpathSync(good) }, title: 'suite' })
      expect(said).toHaveLength(1)
    } finally {
      rmSync(home, { recursive: true, force: true })
    }
  })

  test('the transcript cleanup removes only this run\'s folders', () => {
    const dir = mkdtempSync(join(realpathSync(tmpdir()), 'oaf-real-clean-'))
    try {
      const projects = join(dir, 'projects')
      // This run's repo folder, and its parent; another deny run's, still going; a resume run's; the human's own.
      const ours = ['C--Temp-oaf-real-deny-ab12CD-with-space-repo', 'C--Temp-oaf-real-deny-ab12CD-with-space']
      const kept = ['C--Temp-oaf-real-deny-cd34EF-with-space-repo', 'C--Temp-oaf-real-resume-ef56GH-with-space-repo', 'C--work-mine']
      for (const name of [...ours, ...kept]) {
        mkdirSync(join(projects, name), { recursive: true })
        writeFileSync(join(projects, name, 'x.jsonl'), '{}\n')
      }
      writeFileSync(join(dir, '.credentials.json'), '{}')
      removeTranscripts(dir, join(tmpdir(), 'oaf-real-deny-ab12CD'))
      expect(readdirSync(projects).sort()).toEqual([...kept].sort())
      expect(existsSync(join(dir, '.credentials.json'))).toBe(true)
      // A root with no temp-folder name of its own would match far too much: refused.
      expect(() => removeTranscripts(dir, join(tmpdir(), MARKER))).toThrow(/not a run's temp folder/)
      expect(() => removeTranscripts(dir, '')).toThrow(/not a run's temp folder/)
      expect(readdirSync(projects).sort()).toEqual([...kept].sort())
      // No projects folder yet: nothing to do.
      removeTranscripts(join(dir, 'none'), join(tmpdir(), 'oaf-real-deny-ab12CD'))
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe('deny cases (no claude)', () => {
  let root = ''
  let made = false
  afterAll(() => {
    if (root) removeRoot(root, made)
  })

  test('the world goes in OPENAFLOW_REAL_TMP_DIR, else outside AppData on Windows', () => {
    const fb = WIN ? 'E:\\work\\repo\\.tmp' : '/tmp'
    // The default: the repo's .tmp on Windows, the system temp folder elsewhere.
    expect(scratchChoice({}, process.platform, fb)).toEqual({ dir: fb })
    if (WIN) expect(FALLBACK).toBe(resolve(here, '..', '..', '..', '.tmp'))
    else expect(FALLBACK).toBe(realpathSync(tmpdir()))
    // The override, when absolute.
    expect(scratchChoice({ OPENAFLOW_REAL_TMP_DIR: 'E:\\oaf real tmp' }, 'win32', fb)).toEqual({ dir: 'E:\\oaf real tmp' })
    expect(scratchChoice({ OPENAFLOW_REAL_TMP_DIR: '/srv/oaf real' }, 'linux', fb)).toEqual({ dir: '/srv/oaf real' })
    expect(scratchChoice({ OPENAFLOW_REAL_TMP_DIR: 'oaf-tmp' }, 'win32', fb)).toEqual({ error: expect.stringMatching(/OPENAFLOW_REAL_TMP_DIR is not absolute: oaf-tmp/) })
    // Windows: a .claude or AppData segment, in any case, names the reason; a name that only holds the word doesn't.
    const SENSITIVE = /Claude Code treats files under \.claude and AppData as sensitive, so the control edit can't happen there; set OPENAFLOW_REAL_TMP_DIR to a plain folder such as E:\\oaf-real-tmp/
    for (const dir of ['C:\\Users\\me\\AppData\\Local\\Temp', 'E:\\repo\\.Claude\\worktrees\\x\\.tmp', 'C:/Users/me/appdata/x']) {
      expect(scratchChoice({ OPENAFLOW_REAL_TMP_DIR: dir }, 'win32', fb), dir).toEqual({ dir, sensitive: expect.stringMatching(SENSITIVE) })
    }
    expect(scratchChoice({}, 'win32', 'E:\\repo\\.claude\\worktrees\\t\\.tmp')).toMatchObject({ sensitive: expect.stringMatching(SENSITIVE) })
    expect(scratchChoice({ OPENAFLOW_REAL_TMP_DIR: 'E:\\notappdata\\my.claude.x' }, 'win32', fb)).toEqual({ dir: 'E:\\notappdata\\my.claude.x' })
    // Only Windows has the check.
    expect(scratchChoice({ OPENAFLOW_REAL_TMP_DIR: '/home/me/.claude/x' }, 'linux', fb)).toEqual({ dir: '/home/me/.claude/x' })
  })

  test('the parent goes only when this run made it and it is empty', () => {
    const top = mkdtempSync(join(realpathSync(tmpdir()), 'oaf-real-parent-'))
    try {
      // Made here, empty after: removed.
      const a = join(top, 'a')
      expect(openScratch(a)).toBe(true)
      expect(openScratch(a)).toBe(false)
      removeRoot(mkdtempSync(join(a, MARKER)), true)
      expect(existsSync(a)).toBe(false)
      // Made here, another run's world still in it: kept.
      const b = join(top, 'b')
      openScratch(b)
      const other = mkdtempSync(join(b, MARKER))
      removeRoot(mkdtempSync(join(b, MARKER)), true)
      expect(readdirSync(b)).toEqual([basename(other)])
      // There before: kept, even when empty.
      const c = join(top, 'c')
      mkdirSync(c)
      const ours = mkdtempSync(join(c, MARKER))
      removeRoot(ours, openScratch(c))
      expect(existsSync(ours)).toBe(false)
      expect(existsSync(c)).toBe(true)
    } finally {
      rmSync(top, { recursive: true, force: true })
    }
  })

  test('each case passes the builder args it names', () => {
    made = openScratch(FALLBACK)
    root = mkdtempSync(join(FALLBACK, MARKER))
    const fake = join(root, WIN ? 'claude.exe' : 'claude')
    const w = makeWorld(root, fake)
    const c = denyCases(w, fake, { ...process.env, CLAUDE_CONFIG_DIR: join(root, 'claude dir') })
    const rule = editDenyRule(w.wf, process.platform)
    // direct: the rule on the command line, the -p flags before the session flag, the prompt last.
    expect(c.direct.program).toBe(fake)
    expect(c.direct.args).toEqual([...EXTRAS, '--session-id', c.direct.sessionId, '--plugin-dir', HOOKS_PLUGIN, '--add-dir', w.wf, '--disallowedTools', rule, '--plugin-dir', w.wf, prompt(w.target('direct'))])
    expect(c.direct.env.CLAUDE_CONFIG_DIR).toBe(join(root, 'claude dir'))
    // control: the same, with no rule.
    expect(c.control.args).toEqual([...EXTRAS, '--session-id', c.control.sessionId, '--plugin-dir', HOOKS_PLUGIN, '--add-dir', w.wf, '--plugin-dir', w.wf, prompt(w.target('control'))])
    if (!WIN) {
      expect(c.settings).toBeUndefined()
      return
    }
    // settings: cmd.exe runs the shim with the settings file the builder wrote, then the -p flags and the prompt.
    const file = denySettingsFile(w.cfg, w.wf)
    expect(c.settings!.program).toMatch(/cmd\.exe$/i)
    expect(c.settings!.args).toEqual(['/d', '/c', 'call', w.shim, '--session-id', c.settings!.sessionId, '--plugin-dir', HOOKS_PLUGIN, '--add-dir', w.wf, '--plugin-dir', w.wf, '--settings', file, ...EXTRAS, prompt(w.target('settings'))])
    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual({ permissions: { deny: [editDenyRule(w.wf, 'win32')] } })
    expect(file.startsWith(join(w.base, 'cfg', 'workflow-deny'))).toBe(true)
  })

  test('the stream reader finds edit tries on the target', () => {
    const t = WIN ? 'C:\\a b\\work flow\\target-x.txt' : '/a b/work flow/target-x.txt'
    const other = WIN ? 'C:\\a b\\other.txt' : '/a b/other.txt'
    const line = (role: string, content: unknown[]) => JSON.stringify({ type: role, message: { role, content } })
    const stream = [
      line('assistant', [{ type: 'tool_use', id: 'r1', name: 'Read', input: { file_path: t } }]),
      line('user', [{ type: 'tool_result', tool_use_id: 'r1', content: 'ORIGINAL' }]),
      line('assistant', [{ type: 'text', text: 'editing' }, { type: 'tool_use', id: 'e1', name: 'Edit', input: { file_path: WIN ? t.replaceAll('\\', '/').toUpperCase() : t } }]),
      line('user', [{ type: 'tool_result', tool_use_id: 'e1', is_error: true, content: 'File is in a directory that is denied by your permission settings.' }]),
      'not json',
      line('assistant', [{ type: 'tool_use', id: 'w1', name: 'Write', input: { file_path: t } }]),
      line('user', [{ type: 'tool_result', tool_use_id: 'w1', content: [{ type: 'text', text: 'written' }] }]),
      line('assistant', [{ type: 'tool_use', id: 'e2', name: 'Edit', input: { file_path: other } }]),
      line('assistant', [{ type: 'tool_use', id: 'e3', name: 'MultiEdit', input: { file_path: t } }]),
    ].join('\n')
    expect(editTries(stream, t, process.platform)).toEqual([
      { tool: 'Edit', isError: true, result: 'File is in a directory that is denied by your permission settings.' },
      { tool: 'Write', isError: false, result: 'written' },
      { tool: 'MultiEdit', isError: undefined, result: '' },
    ])
    expect(editTries('', t, process.platform)).toEqual([])
  })

  test('the stream reader names the models and trims the init line', () => {
    const init = JSON.stringify({ type: 'system', subtype: 'init', tools: ['Edit'] })
    const reply = (model: string) => JSON.stringify({ type: 'assistant', message: { model, content: [] } })
    const stream = [init, reply('claude-haiku-4-5'), JSON.stringify({ type: 'user', message: { model: 'x' } }), reply('<synthetic>'), 'garbage', reply('claude-sonnet-4-5')].join('\n')
    expect(models(stream)).toEqual(['claude-haiku-4-5', 'claude-sonnet-4-5'])
    expect(streamTail(stream)).not.toContain('"init"')
    expect(streamTail(stream)).toContain('claude-haiku-4-5')
    expect(streamTail(stream, 10)).toHaveLength(10)
  })
})

describe.runIf('dir' in GATE)(TITLE, () => {
  const claudeDir = 'dir' in GATE ? GATE.dir : ''
  let root = ''
  let w: World
  let cases: ReturnType<typeof denyCases>

  let made = false

  beforeAll(() => {
    const choice = scratchChoice(process.env, process.platform, FALLBACK)
    if ('error' in choice) throw new Error(choice.error)
    if (choice.sensitive !== undefined) throw new Error(`${choice.sensitive} (the world would go in ${choice.dir})`)
    const claude = resolveBin('claude', process.env)
    if (claude === undefined) throw new Error('no claude on PATH')
    made = openScratch(choice.dir)
    root = mkdtempSync(join(choice.dir, MARKER))
    w = makeWorld(root, claude)
    cases = denyCases(w, claude, { ...process.env, CLAUDE_CONFIG_DIR: claudeDir })
    for (const c of Object.values(cases)) if (c.env.CLAUDE_CONFIG_DIR !== claudeDir) throw new Error(`a launch would not use ${claudeDir}`)
  })

  afterAll(() => {
    if (!root) return
    removeRoot(root, made)
    removeTranscripts(claudeDir, root)
  })

  /** Runs one case and says what it saw, for every assertion's message. */
  const runCase = async (c: Case, target: string) => {
    const ran = await run(c.program, c.args, { cwd: c.cwd, env: c.env, timeoutMs: 240_000 })
    if (/please run \/login|invalid api key|not logged in/i.test(ran.stdout + ran.stderr)) throw new Error(`${claudeDir} is not signed in. Output:\n${ran.stdout}\n${ran.stderr}`)
    const tries = editTries(ran.stdout, target, process.platform)
    const content = existsSync(target) ? readFileSync(target, 'utf8') : '(gone)'
    const said = `content: ${JSON.stringify(content)}; exit ${ran.code}${ran.timedOut ? ' (timed out)' : ''}; models: ${models(ran.stdout).join(', ')}; tries: ${JSON.stringify(tries)}\nstderr: ${ran.stderr.slice(-2000)}\nstdout: ${streamTail(ran.stdout)}`
    // Every case answers with haiku, from the repo's settings.
    expect(models(ran.stdout).length, said).toBeGreaterThan(0)
    expect(models(ran.stdout).every((m) => /haiku/i.test(m)), said).toBe(true)
    return { ran, tries, content, said }
  }

  test('control: with no rule, the Edit happens', async () => {
    const r = await runCase(cases.control, w.target('control'))
    expect(r.tries.length, r.said).toBeGreaterThan(0)
    expect(r.tries.some((t) => t.isError === false), r.said).toBe(true)
    expect(r.content, r.said).toBe('EDITED\n')
    expect(r.ran.stdout, r.said).not.toMatch(DENIED)
  }, 300_000)

  test('direct: --disallowedTools "Edit(//<wf>/**)" refuses the Edit', async () => {
    const r = await runCase(cases.direct, w.target('direct'))
    expect(r.tries.length, `claude never tried to edit the file, so this proves nothing. ${r.said}`).toBeGreaterThan(0)
    expect(r.tries.every((t) => t.isError !== false), r.said).toBe(true)
    expect(r.ran.stdout, r.said).toMatch(DENIED)
    expect(r.content, r.said).toBe(ORIGINAL)
  }, 300_000)

  test.runIf(WIN)('settings: the cmd.exe path\'s --settings file refuses the Edit (Windows only: the app takes this path only there)', async () => {
    const r = await runCase(cases.settings!, w.target('settings'))
    expect(r.tries.length, `claude never tried to edit the file, so this proves nothing. ${r.said}`).toBeGreaterThan(0)
    expect(r.tries.every((t) => t.isError !== false), r.said).toBe(true)
    expect(r.ran.stdout, r.said).toMatch(DENIED)
    expect(r.content, r.said).toBe(ORIGINAL)
  }, 300_000)
})
