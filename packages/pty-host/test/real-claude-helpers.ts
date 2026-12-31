import { spawn } from 'node:child_process'
import { existsSync, readdirSync, readFileSync, realpathSync, rmSync, statSync } from 'node:fs'
import { createRequire } from 'node:module'
import { basename, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { Terminal } from '@xterm/headless'
import { envKey, type SessionCommand } from '@openaflow/server/testing'

// Shared parts of the real-`claude` tests: real-workflow-deny and real-workflow-resume, and `questionOn` for
// real-workflow-start. Not a test file, so importing it runs no suite. The gate is a copy of
// real-claude-start.test.ts's (decisions.md, 2026-11-19): it refuses the real `~/.claude`, the home folder, and the
// caller's own CLAUDE_CONFIG_DIR, and it only looks at paths.

export type Gate = { dir: string } | { skip: string }

export const SIGN_IN = 'sign in once with `CLAUDE_CONFIG_DIR=$HOME/.openaflow-test-claude claude`, then /login, then set OPENAFLOW_REAL_CLAUDE_CONFIG_DIR to that folder'

const realOr = (p: string): string => {
  try {
    return realpathSync(p)
  } catch {
    return resolve(p)
  }
}
const within = (child: string, parent: string): boolean => {
  const rel = relative(parent, child)
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel))
}
const isDir = (p: string): boolean => {
  try {
    return statSync(p).isDirectory()
  } catch {
    return false
  }
}

/** Whether the real run may start, and with which Claude Code config folder. */
export function realClaudeGate(env: NodeJS.ProcessEnv, home: string): Gate {
  if (envKey(env, 'OPENAFLOW_REAL_CLAUDE') !== '1') return { skip: 'OPENAFLOW_REAL_CLAUDE is not 1' }
  const raw = envKey(env, 'OPENAFLOW_REAL_CLAUDE_CONFIG_DIR') ?? ''
  if (raw === '') return { skip: `OPENAFLOW_REAL_CLAUDE_CONFIG_DIR is not set; ${SIGN_IN}` }
  if (!isAbsolute(raw)) return { skip: `OPENAFLOW_REAL_CLAUDE_CONFIG_DIR is not absolute: ${raw}` }
  const dir = realOr(raw)
  if (within(dir, realOr(join(home, '.claude')))) return { skip: `OPENAFLOW_REAL_CLAUDE_CONFIG_DIR is your real ~/.claude: ${raw}` }
  if (relative(realOr(home), dir) === '') return { skip: `OPENAFLOW_REAL_CLAUDE_CONFIG_DIR is your home folder, where claude would write ~/.claude.json: ${raw}` }
  const own = envKey(env, 'CLAUDE_CONFIG_DIR')
  if (own && within(dir, realOr(own))) return { skip: `OPENAFLOW_REAL_CLAUDE_CONFIG_DIR is your own CLAUDE_CONFIG_DIR: ${raw}` }
  if (!isDir(dir)) return { skip: `OPENAFLOW_REAL_CLAUDE_CONFIG_DIR is not a folder: ${raw}; ${SIGN_IN}` }
  return { dir }
}

/**
 * The gate for `name`'s suite, and the title that says why it skips. The stderr line shows only when one of the two
 * variables is set, so `pnpm test` stays quiet (on stderr: vitest drops a console line written while it collects
 * tests); the title shows the reason in `--reporter=verbose`.
 */
export function gateFor(name: string, env: NodeJS.ProcessEnv, home: string, say = (line: string) => void process.stderr.write(line)): { gate: Gate; title: string } {
  const gate = realClaudeGate(env, home)
  const asked = ['OPENAFLOW_REAL_CLAUDE', 'OPENAFLOW_REAL_CLAUDE_CONFIG_DIR'].some((k) => envKey(env, k))
  if ('skip' in gate && asked) say(`${name}: skipped, ${gate.skip}\n`)
  return { gate, title: 'skip' in gate ? `${name} (skipped: ${gate.skip})` : name }
}

/** A permission question on a terminal screen. */
export type Question = {
  /** The dialog's own text: from its top rule to the end of the screen. */
  dialog: string
  /** Whether the dialog names `folder`. */
  namesFolder: boolean
  /** Whether its marked option is the plain one-time Yes, so Enter answers it. */
  onYes: boolean
}

/**
 * The permission question that claude shows now, if any. A dialog begins at a full `─` rule and nothing but its own
 * text follows, so tool calls above it don't count. Claude wraps a long path anywhere, also inside a box, and may write
 * it from `~` or from the repo, so only the folder's last four parts must be there, with spaces and box sides left out.
 */
export function questionOn(screen: string, folder: string): Question | undefined {
  const lines = screen.split('\n')
  const top = lines.findLastIndex((l) => /^\s*─{20,}\s*$/.test(l))
  if (top < 0) return undefined
  const dialog = lines.slice(top + 1).join('\n').trimEnd()
  if (!/do you want to|allow reading from|adding a new directory/i.test(dialog)) return undefined
  const squash = (s: string) => s.replace(/[\s│┃]/g, '').replaceAll('\\', '/').toLowerCase()
  const tail = folder.split(/[\\/]/).slice(-4).join('/')
  return { dialog, namesFolder: squash(dialog).includes(squash(tail)), onYes: /^\s*❯\s*1\.\s*Yes\s*$/m.test(dialog) }
}

/** `args` with `extra` put in before the session flag (`--session-id` or `--resume`), so a shim's script stays first and the prompt last. */
export function withExtras(args: readonly string[], extra: readonly string[]): string[] {
  const at = args.findIndex((a) => a === '--session-id' || a === '--resume')
  if (at < 0) throw new Error(`no session flag in ${JSON.stringify(args)}`)
  return [...args.slice(0, at), ...extra, ...args.slice(at)]
}

/** One edit tool call on a file, from a `--output-format stream-json` run: its tool, and its result. */
export type EditTry = { tool: string; isError: boolean | undefined; result: string }

const EDIT_TOOLS = new Set(['Edit', 'MultiEdit', 'Write', 'NotebookEdit'])

/** The same file, in any slash or (on Windows) case. */
export const sameFile = (a: string, b: string, platform: NodeJS.Platform): boolean => {
  const norm = (p: string) => (platform === 'win32' ? p.replaceAll('/', '\\').toLowerCase() : p)
  return norm(a) === norm(b)
}

type Block = { type?: string; id?: string; name?: string; input?: { file_path?: unknown; notebook_path?: unknown }; tool_use_id?: string; is_error?: boolean; content?: unknown }

/** The blocks of every assistant or user message in a stream-json text; a line that doesn't parse is skipped. */
function blocks(stream: string): Block[] {
  return stream.split('\n').flatMap((l) => {
    try {
      const rec = JSON.parse(l) as { message?: { content?: unknown } }
      return Array.isArray(rec.message?.content) ? (rec.message.content as Block[]) : []
    } catch {
      return []
    }
  })
}

const text = (c: unknown): string => (typeof c === 'string' ? c : Array.isArray(c) ? c.map((x) => (x as { text?: string }).text ?? '').join('\n') : '')

/** Every edit tool call on `file` in a stream-json text, in order, with its result (empty and `undefined` when none came). */
export function editTries(stream: string, file: string, platform: NodeJS.Platform): EditTry[] {
  const all = blocks(stream)
  return all
    .filter((b) => b.type === 'tool_use' && EDIT_TOOLS.has(b.name ?? '') && [b.input?.file_path, b.input?.notebook_path].some((p) => typeof p === 'string' && sameFile(p, file, platform)))
    .map((b) => {
      const res = all.find((r) => r.type === 'tool_result' && r.tool_use_id === b.id)
      return { tool: b.name!, isError: res === undefined ? undefined : res.is_error === true, result: text(res?.content) }
    })
}

/** The model of every assistant message in a stream-json text or transcript, but Claude Code's own `<synthetic>` ones. */
export function models(lines: string): string[] {
  return lines.split('\n').flatMap((l) => {
    try {
      const rec = JSON.parse(l) as Rec
      const m = rec.type === 'assistant' ? rec.message?.model : undefined
      return m === undefined || m === '<synthetic>' ? [] : [m]
    } catch {
      return []
    }
  })
}

/** A stream-json text for a failure message: the init line (tools, plugins) left out, then its last `max` characters. */
export const streamTail = (stream: string, max = 8000): string =>
  stream
    .split('\n')
    .filter((l) => {
      try {
        const rec = JSON.parse(l) as { type?: string; subtype?: string }
        return !(rec.type === 'system' && rec.subtype === 'init')
      } catch {
        return true
      }
    })
    .join('\n')
    .slice(-max)

/** What a finished process wrote, and how it ended. */
export type Ran = { code: number | null; stdout: string; stderr: string; timedOut: boolean }

/** Ends the tree under a running child: `taskkill /T` on Windows, its process group elsewhere. */
const endTree = (pid: number) => {
  if (process.platform === 'win32') spawn('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true })
  else process.kill(-pid, 'SIGKILL')
}

/**
 * Runs `program` with stdin closed (an open pipe can keep `claude -p` waiting) and waits for it to end, at most
 * `timeoutMs`; then it ends the whole tree (a shim's `claude` is a grandchild). Only while the child runs: once it
 * has exited, its ID can go to another program, so the time limit ends with it. `kill` is for tests.
 */
export function run(program: string, args: readonly string[], o: { cwd: string; env: Record<string, string>; timeoutMs: number; kill?: (pid: number) => void }): Promise<Ran> {
  return new Promise((done) => {
    const child = spawn(program, args, { cwd: o.cwd, env: o.env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, detached: process.platform !== 'win32' })
    let stdout = ''
    let stderr = ''
    let timedOut = false
    child.stdout.setEncoding('utf8').on('data', (d: string) => (stdout += d))
    child.stderr.setEncoding('utf8').on('data', (d: string) => (stderr += d))
    const timer = setTimeout(() => {
      timedOut = true
      if (child.pid === undefined) return
      ;(o.kill ?? endTree)(child.pid)
    }, o.timeoutMs)
    let code: number | null = null
    const finish = () => {
      clearTimeout(timer)
      done({ code, stdout, stderr, timedOut })
    }
    child.on('error', (err) => {
      stderr += String(err)
      finish()
    })
    child.on('exit', (c) => {
      clearTimeout(timer)
      code = c
      // A grandchild may still hold the pipes; don't wait on it for long.
      setTimeout(finish, 5000)
    })
    child.on('close', finish)
  })
}

export type Hook = { at: number; payload: Record<string, unknown> | null }

/** The hook file's lines; a line that doesn't parse (one being written) is skipped. */
export const hookLines = (t: string): Hook[] =>
  t.split('\n').flatMap((l) => {
    try {
      return l.trim() ? [JSON.parse(l) as Hook] : []
    } catch {
      return []
    }
  })

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const require = createRequire(import.meta.url)

/** What one pty launch saw. */
export type PtyRun = { screen: string; hookText: string; trust: boolean; spawnedAt: number }

/**
 * Starts `cmd` in a pty, as the pty host does, and waits until `done(hooks)` holds, claude ends, or `timeoutMs`
 * passes. It answers the folder-trust prompt with "Yes" once, types `say` (then Enter) after the first SessionStart
 * line, and throws on a login or first-run screen: the test never types into one.
 */
export async function drivePty(cmd: SessionCommand, o: { hookFile: string; done: (hooks: Hook[]) => boolean; timeoutMs: number; say?: string; claudeDir: string }): Promise<PtyRun> {
  const hookText = () => (existsSync(o.hookFile) ? readFileSync(o.hookFile, 'utf8') : '')
  const term = new Terminal({ cols: 120, rows: 40, scrollback: 2000, allowProposedApi: true })
  const screen = () => {
    const b = term.buffer.active
    const out: string[] = []
    for (let i = 0; i < b.length; i++) out.push(b.getLine(i)?.translateToString(true) ?? '')
    return out.join('\n')
  }
  const spawnedAt = Date.now()
  const pty = (require('node-pty') as typeof import('node-pty')).spawn(cmd.program, cmd.args, { name: 'xterm-256color', cwd: cmd.cwd, env: cmd.env, cols: 120, rows: 40 })
  let exited = false
  pty.onData((d) => term.write(d))
  pty.onExit(() => {
    exited = true
  })
  let trust = false
  let said = o.say === undefined
  try {
    const end = Date.now() + o.timeoutMs
    while (!o.done(hookLines(hookText())) && !exited && Date.now() < end) {
      const t = screen()
      if (/select login method|please run \/login|invalid api key|choose the text style/i.test(t)) throw new Error(`${o.claudeDir} is not signed in; ${SIGN_IN}. Screen:\n${t}`)
      if (!trust && /trust/i.test(t) && /folder|files/i.test(t)) {
        trust = true
        // The highlighted default is "No, exit", and Enter there ends claude: move to "Yes" and check first.
        const selected = () => screen().split('\n').find((l) => /❯/.test(l) && /trust this folder|exit/i.test(l)) ?? ''
        for (const key of ['', '\u001b[B', '\u001b[A', '\u001b[A']) {
          if (key !== '') pty.write(key)
          await sleep(700)
          if (/yes/i.test(selected())) break
        }
        if (!/yes/i.test(selected())) throw new Error(`could not highlight "Yes" on the trust prompt:\n${screen()}`)
        pty.write('\r')
      }
      if (!said && hookLines(hookText()).some((h) => h.payload?.hook_event_name === 'SessionStart')) {
        await sleep(2000) // a moment for the input box
        pty.write(o.say!)
        await sleep(500)
        pty.write('\r')
        said = true
      }
      await sleep(250)
    }
    await sleep(1000) // the reply's last frame
  } finally {
    if (!exited) {
      pty.kill()
      const end = Date.now() + 5000
      while (!exited && Date.now() < end) await sleep(100)
      if (!exited) pty.kill(process.platform === 'win32' ? undefined : 'SIGKILL')
    }
  }
  return { screen: screen(), hookText: hookText(), trust, spawnedAt }
}

/** A transcript record: the fields the tests read. */
export type Rec = { type?: string; sessionId?: string; timestamp?: string; message?: { model?: string; content?: unknown } }

/** Every record in every transcript of the project folder that holds `<sessionId>.jsonl` (a resume may write a new file). */
export function projectRecords(claudeDir: string, sessionId: string): Rec[] {
  const projects = join(claudeDir, 'projects')
  const out: Rec[] = []
  for (const dir of existsSync(projects) ? readdirSync(projects) : []) {
    if (!existsSync(join(projects, dir, `${sessionId}.jsonl`))) continue
    for (const name of readdirSync(join(projects, dir)).filter((n) => n.endsWith('.jsonl'))) {
      for (const line of readFileSync(join(projects, dir, name), 'utf8').split('\n')) {
        try {
          if (line.trim()) out.push(JSON.parse(line) as Rec)
        } catch {
          // still being written
        }
      }
    }
  }
  return out
}

/** The text of a record's message. */
export const recText = (r: Rec): string => text(r.message?.content)

/**
 * Removes this run's transcript folders, and nothing else in the config folder: those whose name holds `root`'s own
 * temp-folder name (`oaf-real-<kind>-` and mkdtemp's 6 characters) as a whole word. claude names a project folder
 * after its path with every other character as `-`, so another run's folder, with other characters, stays. A `root`
 * with no such name throws: a bare prefix would remove every run's folders.
 */
export function removeTranscripts(claudeDir: string, root: string): void {
  const name = basename(root)
  if (!/^oaf-real-[a-z]+-[A-Za-z0-9]{6}$/.test(name)) throw new Error(`not a run's temp folder: ${JSON.stringify(root)}`)
  const projects = join(claudeDir, 'projects')
  for (const dir of existsSync(projects) ? readdirSync(projects) : []) {
    if (dir.endsWith(`-${name}`) || dir.includes(`-${name}-`)) rmSync(join(projects, dir), { recursive: true, force: true })
  }
}
