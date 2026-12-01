import { randomUUID } from 'node:crypto'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { resolveBin } from '../../server/src/bin-path.ts'
import { createClaudeRunner, type StartResult } from '../../server/src/claude-runner.ts'
import { readHookState } from '../../server/src/hook-state.ts'
import { resumeCommand, sessionCommand, type SessionCommand } from '../../server/src/session-command.ts'
import { editDenyRule } from '../../server/src/workflow-flags.ts'
import { drivePty, gateFor, hookLines, projectRecords, recText, removeTranscripts, type PtyRun, type Rec } from './real-claude-helpers.ts'

// Both Resume orders with real `claude` in a set-up repo with the bundled workflow (`packages/workflow/dist/claude-pod`,
// made by `pnpm build`): one hosted start, then the runner's `claude -p … --add-dir <wf> --disallowedTools <rule>
// --plugin-dir <wf> --resume <id> continue` (claude-runner.ts, run by the runner itself), then the hosted Resume's
// `--resume <id> --plugin-dir <hooks> --add-dir <wf> --disallowedTools <rule> --plugin-dir <wf>` (`resumeCommand`) in a
// pty, as the pty host runs it. Each must resume the same session with no argument error. Never in `pnpm verify` or CI:
// it runs only with OPENAFLOW_REAL_CLAUDE=1 and OPENAFLOW_REAL_CLAUDE_CONFIG_DIR (see real-claude-start.test.ts). The
// model is haiku, set in the temp repo's settings; the repo path holds a space.
//
// Windows:  pnpm build; $env:OPENAFLOW_REAL_CLAUDE='1'; $env:OPENAFLOW_REAL_CLAUDE_CONFIG_DIR="$HOME\.openaflow-test-claude"; pnpm vitest run --reporter=verbose packages/pty-host/test/real-workflow-resume.test.ts
// Linux:    pnpm build && OPENAFLOW_REAL_CLAUDE=1 OPENAFLOW_REAL_CLAUDE_CONFIG_DIR=$HOME/.openaflow-test-claude pnpm vitest run --reporter=verbose packages/pty-host/test/real-workflow-resume.test.ts

const { gate: GATE, title: TITLE } = gateFor('real-workflow-resume', process.env, homedir())
const here = dirname(fileURLToPath(import.meta.url))
const HOOKS_PLUGIN = join(here, '..', '..', 'hooks-plugin', 'plugin')
const WORKFLOW = join(here, '..', '..', 'workflow', 'dist', 'claude-pod')
const STATE = join('.openaflow', 'workflows', 'claude-pod', 'state')
const TEMPLATE = join(WORKFLOW, 'skills', 'init', 'scaffold', STATE)
/** The temp folder's prefix, which also marks this run's transcript folders. Letters and hyphens only. */
const MARKER = 'oaf-real-resume-'
const TOKEN = 'RESUME-PROOF-6203'
const FIRST = `Reply with the token ${TOKEN} only. Use no tools.`
/** The question the hosted Resume asks: only the first turn's reply holds the answer. */
const RECALL = 'What exact token did you reply with earlier in this conversation? Answer with that token only.'
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
/** The hosted Resume's flags with the workflow, in order: what `resumeCommand` must end with. */
const resumeFlags = (sessionId: string) => ['--resume', sessionId, '--plugin-dir', HOOKS_PLUGIN, '--add-dir', WORKFLOW, '--disallowedTools', editDenyRule(WORKFLOW, process.platform), '--plugin-dir', WORKFLOW]
/** The end of a Resume command's args, as long as `resumeFlags`. */
const resumeTail = (args: readonly string[]) => args.slice(-10)

describe('resume args (no claude)', () => {
  test('the hosted Resume ends with the session and the workflow flags', () => {
    const sessionId = randomUUID()
    const fake = join(tmpdir(), process.platform === 'win32' ? 'claude.exe' : 'claude')
    const cmd = resumeCommand({ claude: fake, repo: tmpdir(), sessionId, runMarker: randomUUID(), pluginDir: HOOKS_PLUGIN, workflowDir: WORKFLOW, configDir: join(tmpdir(), 'cfg'), env: {}, platform: process.platform })
    if (typeof cmd === 'string') throw new Error(cmd)
    expect(cmd.args).toEqual(resumeFlags(sessionId))
    expect(resumeTail(cmd.args)).toEqual(resumeFlags(sessionId))
  })
})

const seen = {
  sessionId: '',
  start: undefined as PtyRun | undefined,
  continueAt: 0,
  continued: undefined as StartResult | undefined,
  stillRunning: false,
  continueLog: '',
  resumeCmd: undefined as SessionCommand | undefined,
  resume: undefined as PtyRun | undefined,
  records: [] as Rec[],
}

describe.runIf('dir' in GATE)(TITLE, () => {
  const claudeDir = 'dir' in GATE ? GATE.dir : ''
  let root = ''

  beforeAll(async () => {
    if (!existsSync(join(WORKFLOW, '.claude-plugin', 'plugin.json'))) throw new Error(`no bundled workflow at ${WORKFLOW}; run pnpm build first`)
    const claude = resolveBin('claude', process.env)
    if (claude === undefined) throw new Error('no claude on PATH')
    root = mkdtempSync(join(realpathSync(tmpdir()), MARKER))
    const repo = join(root, 'with space', 'repo')
    // A set-up repo, as setup makes it: workflow.json and a copy of the template state.
    const version = (JSON.parse(readFileSync(join(WORKFLOW, '.claude-plugin', 'plugin.json'), 'utf8')) as { version: string }).version
    mkdirSync(join(repo, STATE), { recursive: true })
    cpSync(TEMPLATE, join(repo, STATE), { recursive: true })
    writeFileSync(join(repo, '.openaflow', 'workflows', 'claude-pod', 'workflow.json'), JSON.stringify({ source: 'claude-pod', version }, null, 2) + '\n')
    mkdirSync(join(repo, '.claude'))
    writeFileSync(join(repo, '.claude', 'settings.json'), JSON.stringify({ model: 'haiku' }))
    const configDir = join(root, 'with space', 'cfg')
    const env = { ...process.env, CLAUDE_CONFIG_DIR: claudeDir }
    seen.sessionId = randomUUID()
    const base = { claude, repo, sessionId: seen.sessionId, pluginDir: HOOKS_PLUGIN, workflowDir: WORKFLOW, configDir, env, platform: process.platform }
    const hookFile = (marker: string) => join(configDir, 'hooks', `${marker}.jsonl`)
    const stopped = (hooks: ReturnType<typeof hookLines>) => hooks.some((h) => h.payload?.hook_event_name === 'Stop')

    // 1. The hosted start: one short turn. A new temp folder, so the trust prompt shows; drivePty answers it.
    const startMarker = randomUUID()
    const start = sessionCommand({ ...base, runMarker: startMarker, skill: 'plain', text: FIRST })
    if (typeof start === 'string') throw new Error(`the command builder refused the start: ${start}`)
    if (start.env.CLAUDE_CONFIG_DIR !== claudeDir) throw new Error(`the launch would not use ${claudeDir}`)
    seen.start = await drivePty(start, { hookFile: hookFile(startMarker), done: stopped, timeoutMs: 150_000, claudeDir })

    // 2. Continue: the runner itself, as auto-continue.ts calls it. The window outlasts the run, so the result is the
    //    exit: `started` for exit 0, `failed` with the log's tail for an argument error.
    const logDir = join(root, 'with space', 'logs')
    const runner = createClaudeRunner({ bin: () => claude, logDir, env, windowMs: 240_000 })
    seen.continueAt = Date.now()
    seen.continued = await runner.start({ session: seen.sessionId, word: 'continue', cwd: repo, plugins: [HOOKS_PLUGIN], workflowDir: WORKFLOW })
    const end = Date.now() + 30_000
    while (runner.isRunning(seen.sessionId) && Date.now() < end) await sleep(500)
    seen.stillRunning = runner.isRunning(seen.sessionId)
    seen.continueLog = existsSync(logDir) ? readdirSync(logDir).map((n) => readFileSync(join(logDir, n), 'utf8')).join('\n') : ''

    // 3. The hosted Resume, in a pty: once the session is up, one question about the first turn.
    const resumeMarker = randomUUID()
    const resume = resumeCommand({ ...base, runMarker: resumeMarker })
    if (typeof resume === 'string') throw new Error(`the command builder refused the resume: ${resume}`)
    seen.resumeCmd = resume
    seen.resume = await drivePty(resume, { hookFile: hookFile(resumeMarker), done: stopped, timeoutMs: 150_000, say: RECALL, claudeDir })

    seen.records = projectRecords(claudeDir, seen.sessionId)
  }, 600_000)

  afterAll(() => {
    if (!root) return
    rmSync(root, { recursive: true, force: true })
    removeTranscripts(claudeDir, root)
  })

  /** This session's records written at or after `at`, of `type`. */
  const after = (at: number, type: string) => seen.records.filter((r) => r.type === type && r.sessionId === seen.sessionId && r.timestamp !== undefined && Date.parse(r.timestamp) >= at - 1000)
  const replies = (at: number, before = Infinity) =>
    after(at, 'assistant')
      .filter((r) => Date.parse(r.timestamp!) < before)
      .map(recText)
      .join('\n')

  /** The session ids and models of every record written at or after `at`, for a failure message. */
  const ids = (at = 0) => {
    const recent = seen.records.filter((r) => r.timestamp !== undefined && Date.parse(r.timestamp) >= at - 1000)
    const set = (f: (r: Rec) => string | undefined) => [...new Set(recent.map(f).filter((x) => x !== undefined))].join(', ')
    return `want session ${seen.sessionId}; records since then: sessions ${set((r) => r.sessionId)}; models ${set((r) => r.message?.model)}`
  }

  test('the hosted start ran its first turn', () => {
    expect(replies(seen.start!.spawnedAt, seen.continueAt),`screen:\n${seen.start!.screen}`).toContain(TOKEN)
    const used = [...new Set(after(0, 'assistant').map((r) => r.message?.model ?? '').filter((m) => m !== '' && m !== '<synthetic>'))]
    expect(used.length, `no reply in this session's transcript. ${ids()}`).toBeGreaterThan(0)
    expect(used.every((m) => /haiku/i.test(m)), `models: ${used.join(', ')}`).toBe(true)
  })

  test('claude accepts the runner\'s -p … --resume <id> continue', () => {
    const said = `result: ${JSON.stringify(seen.continued)}; ${ids(seen.continueAt)}\nlog:\n${seen.continueLog}`
    expect(seen.continued, said).toEqual({ outcome: 'started' })
    expect(seen.stillRunning, `the run was still going 30 s after the window. ${said}`).toBe(false)
    expect(seen.continueLog, said).not.toMatch(/unknown option|too many arguments|unexpected argument/i)
    // The same session took the word and answered it.
    expect(after(seen.continueAt, 'user').some((r) => recText(r).trim() === 'continue'), said).toBe(true)
    expect(after(seen.continueAt, 'assistant').length, said).toBeGreaterThan(0)
  })

  test('claude accepts the hosted Resume with the workflow flags', () => {
    const r = seen.resume!
    expect(resumeTail(seen.resumeCmd!.args)).toEqual(resumeFlags(seen.sessionId))
    expect(r.screen, 'an argument error on the screen').not.toMatch(/unknown option|too many arguments|unexpected argument/i)
    expect(readHookState(r.hookText).live, `screen:\n${r.screen}`).toMatchObject({ session: seen.sessionId, cause: 'resume' })
    const submit = hookLines(r.hookText).find((h) => h.payload?.hook_event_name === 'UserPromptSubmit')
    expect(submit?.payload?.prompt, `screen:\n${r.screen}`).toBe(RECALL)
    // The first turn's token comes back in this session's reply written after the resume.
    expect(replies(r.spawnedAt), `${ids(r.spawnedAt)}\nscreen:\n${r.screen}`).toContain(TOKEN)
  })
})
