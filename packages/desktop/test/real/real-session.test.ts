import { appendFileSync, chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { START_TEXT_MAX, type HostedSession, type SavedRun } from '@openaflow/model'
import { describe, expect, test } from 'vitest'
import { writeAppSession } from '@openaflow/model/testing'
import { editDenyRule, readAllowRule, projectDirName, signalOwned, tempToken } from '@openaflow/server/testing'
import { DESKTOP, endLifeProcesses, getBoard, harnessDir, hostedOf, killOurs, LAUNCH_MS, launchHarness, launchLife, lifeChildrenUp, lifeDetails, lifeRepo, lifeSession, lifeStarts, lifeUntil, makeLifeWorld, packagedApp, pageRequest, portOpen, postAction, removeWithRetry, type Harness } from '../electron-harness.ts'
import { stillRuns, type KnownProcess } from '../known-process.ts'
import { hooksPluginDir, workflowsRoot } from '../../src/terminal/pty-host-launch.ts'
import type { TestQuit, TestTerminals } from '../../src/app/test-hooks-main.ts'

// Hosted sessions through the product path, in the real Electron app: the New session route, the
// server's session store, main's terminal link, and the pty host, with test/fixtures/fake-session-claude.mjs as
// `claude` (OPENAFLOW_CLAUDE_BIN). The fake writes one line per start beside its own copy, and its `SessionStart`
// hook line only once the test makes a gate file there. Temp folders only; never the real `claude`.
// With OPENAFLOW_PACKAGED_APP, only the new session and the Windows shims run, on that build.
// `pnpm test:electron real-session` runs this after `pnpm build`. The rules are in .openaflow/workflows/claude-pod/state/sprints/archive/terminal-tab.md.

const WIN = process.platform === 'win32'
const PACKAGED = packagedApp() !== undefined
/** One launch, then the test's own work. */
const RUN_MS = LAUNCH_MS + 120_000
/** Two launches (an app restart), then the same work. */
const RESTART_MS = 2 * LAUNCH_MS + 120_000
const FIXTURE = join(DESKTOP, 'test', 'fixtures', 'fake-session-claude.mjs')
/** Wide, so a printed arg never wraps. */
const SIZE = { cols: 400, rows: 30 }
/** A space and an `&`: whole in argv only if no cmd.exe read it. */
const TEXT = 'hello & world'
const PROMPT = `/pod:task ${TEXT}`

type Hooked = typeof globalThis & { __openaflowTest?: { terminals?: TestTerminals; quit?: TestQuit } }
type Start = KnownProcess & { execPath: string; args: string[] }
type Answer = { status: number; body: Record<string, unknown> }

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

const planDoc = ['# Plan: alpha', '', '_Generated: 2026-11-01 · Status: active_', '', '## Sprint sequence', '', '| Sprint | Goal | Status | Depends on |', '|---|---|---|---|', '| one | goal | done | — |', '| two | goal | planned | — |', ''].join('\n')
const sprintDoc = ['# Sprint: one', '', '_From plan: pod-docs/plans/alpha.md · Slug: one · Status: active · Generated: 2026-11-01_', '', '## Status board', '', '| Wave | Slice | Title | Branch | PR | Status | Confidence | Depends on |', '|---|---|---|---|---|---|---|---|', '| 1 | A1 | a | one-A1 | merged | done | high | — |', ''].join('\n')

/** One test's folders: the harness's, a registered repo with a stopped plan `alpha`, and the fake `claude`. */
type World = { dir: string; cfg: string; repo: string; bin: string; claude: string }

function makeWorld(): World {
  const dir = harnessDir()
  const cfg = join(dir, 'cfg')
  const repo = join(dir, 'repos', 'alpha-repo')
  const bin = join(dir, 'bin')
  for (const d of [cfg, bin, join(repo, 'pod-docs', 'plans'), join(repo, 'pod-docs', 'sprints')]) mkdirSync(d, { recursive: true })
  writeFileSync(join(repo, 'pod-docs', 'README.md'), '# pod docs\n\npod docs: 2\n')
  writeFileSync(join(repo, 'pod-docs', 'handoff-queue.md'), '# Handoff Queue\n')
  writeFileSync(join(repo, 'pod-docs', 'plans', 'alpha.md'), planDoc)
  writeFileSync(join(repo, 'pod-docs', 'sprints', 'one.md'), sprintDoc)
  writeFileSync(join(cfg, 'config.json'), JSON.stringify({ version: 1, repos: [{ path: repo }] }))
  let claude: string
  if (WIN) {
    // The npm shim form `shimTarget` reads, with its own node.exe: `sessionCommand` runs node plus the script.
    copyFileSync(FIXTURE, join(bin, 'fake-session-claude.mjs'))
    copyFileSync(process.execPath, join(bin, 'node.exe'))
    claude = join(bin, 'claude.cmd')
    writeNpmShim(claude)
  } else {
    claude = join(bin, 'claude')
    copyFileSync(FIXTURE, claude)
    chmodSync(claude, 0o755)
    // An extensionless copy: this tells node it is a module.
    writeFileSync(join(bin, 'package.json'), '{"type":"module"}\n')
  }
  return { dir, cfg, repo, bin, claude }
}

const writeNpmShim = (file: string) => writeFileSync(file, ['@ECHO off', 'SET dp0=%~dp0', '"%dp0%\\fake-session-claude.mjs" %*', ''].join('\r\n'))
/** No `"%dp0%\…" %*` line, so the server can't read it and runs it through cmd.exe. */
const writeOpaqueShim = (w: World) => writeFileSync(w.claude, ['@ECHO off', `"${join(w.bin, 'node.exe')}" "${join(w.bin, 'fake-session-claude.mjs')}" %*`, ''].join('\r\n'))

/** Each start of the fake, in order. */
const starts = (w: World): Start[] => {
  const file = join(w.bin, 'starts.jsonl')
  return existsSync(file) ? readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l) as Start) : []
}
/** The fake writes its `SessionStart` line once this file is there. */
const openGate = (w: World) => writeFileSync(join(w.bin, 'hook-gate'), '')
/** Ends each start of the fake that still runs and is still this world's: its script is in `w.bin`. */
const endFakes = (w: World) => void signalOwned(starts(w).map((s) => s.pid), tempToken(w.dir))

/** `gh`: a folder with a fake `gh`, first on the app's PATH. */
const launch = (w: World, gh?: string) => launchHarness({ dir: w.dir, env: { OPENAFLOW_CLAUDE_BIN: w.claude, ...(gh === undefined ? {} : { PATH: `${gh}:${process.env.PATH ?? ''}` }) } })

/** A `gh` that is logged in and lists the PRs of `prs.json`, once a test writes it there. */
function fakeGh(w: World): string {
  const dir = join(w.dir, 'gh-bin')
  mkdirSync(dir)
  writeFileSync(join(dir, 'gh'), `#!/bin/sh\n[ "$1 $2" = "pr list" ] && [ -f "${dir}/prs.json" ] && cat "${dir}/prs.json"\nexit 0\n`)
  chmodSync(join(dir, 'gh'), 0o755)
  return dir
}

// --- The server, as the page talks to it ---

const base = (h: Harness) => `http://127.0.0.1:${h.port}`
const board = (h: Harness) => getBoard(h)
const post = (h: Harness, route: string, body: unknown): Promise<Answer> => postAction(h, route, body)

const health = async (h: Harness) => {
  try {
    const res = await fetch(`${base(h)}/api/health`, { signal: AbortSignal.timeout(2_000) })
    return res.status === 200
  } catch {
    return false
  }
}

const repoOf = async (h: Harness, w: World) => (await board(h)).repos.find((r) => r.path === w.repo || r.name === 'alpha-repo')
const hosted = async (h: Harness, w: World, marker: string): Promise<HostedSession | undefined> => (await repoOf(h, w))?.hosted?.find((s) => s.marker === marker)

const hooks = (h: Harness) => ({
  ready: () => h.app.evaluate(() => (globalThis as Hooked).__openaflowTest?.terminals !== undefined),
  list: () => h.app.evaluate(() => (globalThis as Hooked).__openaflowTest!.terminals!.list()),
  kill: (id: string) => h.app.evaluate((_e, id) => (globalThis as Hooked).__openaflowTest!.terminals!.kill(id), id),
  snapshot: (id: string) => h.app.evaluate((_e, id) => (globalThis as Hooked).__openaflowTest!.terminals!.snapshot(id), id),
  hostPid: () => h.app.evaluate(() => (globalThis as Hooked).__openaflowTest!.terminals!.hostPid()),
})

const readText = (file: string) => (existsSync(file) ? readFileSync(file, 'utf8') : '(none)')

/** Every failed wait shows the logs, the store, the fake's starts, and each screen, so one CI run shows it all. */
async function details(h: Harness, w: World): Promise<string> {
  const screens: string[] = []
  try {
    for (const s of await hooks(h).list()) screens.push(`--- ${s.id} (pid ${s.pid}, live ${s.live}):\n${(await hooks(h).snapshot(s.id)) ?? '(none)'}`)
  } catch (err) {
    screens.push(`(no screens: ${String(err)})`)
  }
  return [
    `starts: ${JSON.stringify(starts(w))}`,
    `sessions.json: ${readText(join(w.cfg, 'sessions.json'))}`,
    `actions.jsonl: ${readText(join(w.cfg, 'actions.jsonl')).slice(-2_000)}`,
    `screens:\n${screens.join('\n')}`,
    `desktop.log:\n${readText(join(w.dir, 'shell', 'desktop.log')).slice(-6_000)}`,
  ].join('\n')
}

async function until(what: string, ok: () => boolean | Promise<boolean>, ms: number, h: Harness, w: World): Promise<void> {
  const end = Date.now() + ms
  for (;;) {
    try {
      if (await ok()) return
    } catch {
      // A fetch while the server restarts; try again.
    }
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}\n${await details(h, w)}`)
    await sleep(200)
  }
}

/** The repo on the Board and the test hook in main, then a New session through the route. */
async function newSession(h: Harness, w: World): Promise<{ answer: Answer; repoId: string }> {
  await until('the repo on the Board', async () => (await repoOf(h, w)) !== undefined, 60_000, h, w)
  await until('the test hook (is this a --test-hooks build?)', () => hooks(h).ready(), 60_000, h, w)
  const repoId = (await repoOf(h, w))!.id
  const answer = await post(h, 'new-session', { repoId, skill: 'task', text: TEXT, ...SIZE })
  return { answer, repoId }
}

/** The plugin folder main gives the server, for this build. Unpackaged, the harness names the desktop package as the app's folder. */
async function pluginDir(h: Harness): Promise<string> {
  const place = await h.app.evaluate(({ app }) => ({ packaged: app.isPackaged, resourcesPath: process.resourcesPath }))
  const dir = hooksPluginDir({ ...place, appPath: DESKTOP })
  expect(existsSync(join(dir, '.claude-plugin', 'plugin.json')), dir).toBe(true)
  return dir
}

/** The bundled workflow folder main names in OPENAFLOW_WORKFLOWS_DIR, for this build (`pnpm build` makes it). */
async function workflowDir(h: Harness): Promise<string> {
  const place = await h.app.evaluate(({ app }) => ({ packaged: app.isPackaged, resourcesPath: process.resourcesPath }))
  const dir = join(workflowsRoot({ ...place, appPath: DESKTOP }), 'claude-pod')
  expect(existsSync(join(dir, '.claude-plugin', 'plugin.json')), dir).toBe(true)
  return dir
}

/** Makes the world's repo a set-up repo: `.openaflow/workflows/claude-pod/` with its `workflow.json` and state folder. */
function setUpRepo(w: World): void {
  const folder = join(w.repo, '.openaflow', 'workflows', 'claude-pod')
  mkdirSync(join(folder, 'state'), { recursive: true })
  writeFileSync(join(folder, 'workflow.json'), JSON.stringify({ source: 'claude-pod', version: '0.11.10' }, null, 2) + '\n')
}

/** A started session, live and then hooked on the Board. Answers its marker and its record's pid. */
async function liveSession(h: Harness, w: World): Promise<{ marker: string; repoId: string; sessionId: string }> {
  const { answer, repoId } = await newSession(h, w)
  expect(answer, await details(h, w)).toMatchObject({ status: 200, body: { outcome: 'started', logged: true } })
  const marker = answer.body.marker as string
  await until('the session live', async () => (await hosted(h, w, marker))?.state === 'live', 15_000, h, w)
  openGate(w)
  await until('the session hooked', async () => (await hosted(h, w, marker))?.hooked === true, 15_000, h, w)
  return { marker, repoId, sessionId: (await hosted(h, w, marker))!.sessionId }
}

/** A transcript that joins `session` to plan `alpha`: its sprint stopped, with one engineer, quiet for two hours. */
function joinToRun(w: World, session: string): void {
  const project = join(w.dir, 'claude', 'projects', projectDirName(w.repo))
  const sub = join(project, session, 'subagents')
  mkdirSync(sub, { recursive: true })
  const old = new Date(Date.now() - 7_200_000)
  const at = old.toISOString()
  const mainFile = join(project, `${session}.jsonl`)
  writeFileSync(mainFile, JSON.stringify({ type: 'user', cwd: w.repo, message: { role: 'user', content: 'go' } }) + '\n')
  const meta = join(sub, 'agent-eng1.meta.json')
  writeFileSync(meta, JSON.stringify({ agentType: 'pod:engineer', description: 'Build A1' }))
  const agent = join(sub, 'agent-eng1.jsonl')
  const lines = [
    { type: 'user', cwd: w.repo, timestamp: at, message: { role: 'user', content: '- **sprint slug:** one\n- **slice code:** A1\n- **branch name:** one-A1\n' } },
    { type: 'assistant', cwd: w.repo, timestamp: at, message: { id: 'm1', role: 'assistant', content: [{ type: 'tool_use', id: 't1', name: 'Read', input: { file_path: 'x.ts' } }] } },
  ]
  writeFileSync(agent, lines.map((l) => JSON.stringify(l)).join('\n') + '\n')
  for (const p of [mainFile, meta, agent, sub, join(project, session)]) utimesSync(p, old, old)
}

// --- The checks ---

async function productPathCheck(h: Harness, w: World): Promise<void> {
  // With OPENAFLOW_PACKAGED_APP, the packaged build answers, not Electron's own binary on the bundles.
  expect(await h.app.evaluate(({ app }) => app.isPackaged)).toBe(PACKAGED)
  const { answer, repoId } = await newSession(h, w)
  expect(answer, await details(h, w)).toMatchObject({ status: 200, body: { outcome: 'started', logged: true } })
  expect(answer.body.typeYourself).toBeUndefined()
  const marker = answer.body.marker as string

  // The Board was rebuilt before the answer: live, and no hook line yet (the gate is shut).
  const first = await hosted(h, w, marker)
  expect(first, await details(h, w)).toMatchObject({ marker, skill: 'task', state: 'live', hooked: false })
  const sessionId = first!.sessionId

  // The spec's args: the session id, the plugin folder, and the prompt last, whole. The pid comes at the spawn,
  // so the fake may not have written its line yet.
  await until('the fake to start', () => starts(w).length > 0, 15_000, h, w)
  expect(starts(w)).toHaveLength(1)
  expect(starts(w)[0]!.args).toEqual(['--session-id', sessionId, '--plugin-dir', await pluginDir(h), PROMPT])
  await until('the args on the screen', async () => ((await hooks(h).snapshot(marker)) ?? '').includes(`arg 4: ${PROMPT}`), 15_000, h, w)

  openGate(w)
  await until('the session hooked', async () => (await hosted(h, w, marker))?.hooked === true, 15_000, h, w)
  expect(await hosted(h, w, marker)).toMatchObject({ state: 'live', liveSession: sessionId, sessions: [sessionId] })

  // A run joins the session: the automatic check leaves this stop to you, for its turn stopped on an API error.
  const stop = { hook_event_name: 'StopFailure', session_id: sessionId, error: 'rate_limit' }
  appendFileSync(join(w.cfg, 'hooks', `${marker}.jsonl`), JSON.stringify({ v: 1, at: Date.now(), payload: stop }) + '\n')
  await until('the turn stopped', async () => {
    const turn = (await hosted(h, w, marker))?.turn
    return turn?.state === 'ended' && turn.why === 'error'
  }, 15_000, h, w)
  joinToRun(w, sessionId)
  await until('plan alpha on the Board', async () => ((await repoOf(h, w))?.agents ?? []).some((a) => a.session === sessionId), 30_000, h, w)
  expect(await post(h, 'auto-continue', { repoId, run: 'alpha', on: true })).toEqual({ status: 200, body: { on: true } })
  // The toggle wakes the check at once; give it time to act.
  await sleep(5_000)
  expect(starts(w)).toHaveLength(1)
  expect(readText(join(w.cfg, 'actions.jsonl'))).not.toContain('"action":"resume"')

  // The program ends: the Board reads ended.
  await hooks(h).kill(marker)
  await until('the session ended', async () => (await hosted(h, w, marker))?.state === 'ended', 15_000, h, w)

  // The run stays on the Board with the toggle on, and Auto-continue still starts no `claude`: it types only into a live
  // session. The Board changed, so it checked.
  expect((await board(h)).autoContinue).toEqual([{ repoId, run: 'alpha' }])
  await sleep(5_000)
  expect(starts(w)).toHaveLength(1)
  expect(readText(join(w.cfg, 'actions.jsonl'))).not.toMatch(/"action":"(?:resume|send)"/)
}

/**
 * A claude that sends no signal reads running for 10 s, then orange, on the card and in the sidebar: not before, and not only
 * at the page's next clock tick. A press on the card opens the terminal, and the first signal takes the orange away.
 */
async function silentCheck(h: Harness, w: World): Promise<void> {
  const { run } = await startOnPage(h, w, 'Task', TEXT)
  const marker = run.sessions[0]!
  const shows = async () => [(await h.page.locator('[data-slot="flow-card"]').allInnerTexts()).join('|').includes('needs you'), ((await h.page.getByRole('list', { name: 'Runs in alpha-repo' }).getByRole('link').first().getAttribute('aria-label')) ?? '').endsWith(', needs you')]
  const { startedAt } = (await hosted(h, w, marker))!
  while (Date.now() < startedAt + 9_000) {
    expect(await shows()).toEqual([false, false])
    await sleep(500)
  }
  await until('the orange card and row', async () => (await shows()).every(Boolean), Math.max(0, startedAt + 13_000 - Date.now()), h, w)

  await h.page.getByRole('button', { name: 'Close the terminal' }).click()
  await until('the terminal closed', async () => !(await inTerminal(h)), 5_000, h, w)
  await h.page.getByRole('button', { name: /opens its terminal$/ }).click()
  await until('focus in the terminal', () => inTerminal(h), 15_000, h, w)

  // Claude starts late, and takes the prompt that it started with a moment later. Between the two it reads running.
  await h.page.evaluate(() => {
    const seen: string[] = []
    const look = () => {
      const text = (document.querySelector('[data-slot="flow-card"]') as HTMLElement | null)?.innerText.replaceAll('\n', ' ') ?? ''
      if (seen.at(-1) !== text) seen.push(text)
      requestAnimationFrame(look)
    }
    look()
    Object.assign(window, { cardsSeen: seen })
  })
  openGate(w)
  await until('the first signal', () => existsSync(join(w.cfg, 'hooks', `${marker}.jsonl`)), 15_000, h, w)
  await sleep(1_000)
  const prompt = { hook_event_name: 'UserPromptSubmit', session_id: (await hosted(h, w, marker))!.sessionId, prompt: PROMPT }
  appendFileSync(join(w.cfg, 'hooks', `${marker}.jsonl`), JSON.stringify({ v: 1, at: Date.now(), payload: prompt }) + '\n')
  await until('the prompt on the Board', async () => (await hosted(h, w, marker))?.prompted === true, 15_000, h, w)
  await until('the orange gone', async () => (await shows()).every((orange) => !orange), 15_000, h, w)
  const cards = await h.page.evaluate(() => (window as unknown as { cardsSeen: string[] }).cardsSeen)
  expect(cards.map((text) => text.includes('needs you'))).toEqual([true, ...cards.slice(1).map(() => false)])
}

/**
 * The terminal host gives no answer to a start: running until the answer limit, then a card that says so. A press shows the
 * terminal's place with the same words, and a late answer brings the terminal there.
 */
async function noAnswerCheck(h: Harness, w: World): Promise<void> {
  await until('the repo on the Board', async () => (await repoOf(h, w)) !== undefined, 60_000, h, w)
  await until('the test hook', () => hooks(h).ready(), 60_000, h, w)
  const host = (await hooks(h).hostPid())!
  const card = h.page.locator('[data-slot="flow-card"]')
  killOurs(h, host, 'SIGSTOP')
  try {
    await h.page.evaluate((hash) => (location.hash = hash), `#new/${(await repoOf(h, w))!.id}`)
    await h.page.locator('main form').getByRole('textbox').fill(TEXT)
    await h.page.locator('main form').getByRole('button', { name: 'Start' }).click()
    const run = h.page.getByRole('list', { name: 'Runs in alpha-repo' }).getByRole('link', { name: TEXT })
    await until('the run in the sidebar', async () => (await run.count()) === 1, 15_000, h, w)
    await run.click()
    await until('the card that runs', async () => (await card.allInnerTexts()).join().includes('running'), 15_000, h, w)
    await until('the card with no answer', async () => (await card.allInnerTexts()).join().includes("needs you)\nClaude\nthe terminal didn't answer"), 40_000, h, w)
    await h.page.getByRole('button', { name: /opens its terminal$/ }).click()
    await until('the line in the panel', async () => (await h.page.locator('[data-slot="terminal-panel"]').getByRole('status').innerText()).startsWith("The terminal didn't answer."), 15_000, h, w)
  } finally {
    killOurs(h, host, 'SIGCONT')
  }
  await until('the late terminal', async () => (await drawn(h)).includes('fake claude'), 30_000, h, w)
  expect(await h.page.locator('[data-slot="terminal-panel"]').getByRole('status').count()).toBe(0)
}

/** A set-up repo's new session loads the hooks plugin, then the bundled workflow, then the prompt. */
async function twoPluginDirsCheck(h: Harness, w: World): Promise<void> {
  const { answer } = await newSession(h, w)
  expect(answer, await details(h, w)).toMatchObject({ status: 200, body: { outcome: 'started', logged: true } })
  const marker = answer.body.marker as string
  const sessionId = (await hosted(h, w, marker))!.sessionId
  await until('the fake to start', () => starts(w).length > 0, 15_000, h, w)
  expect(starts(w)[0]!.args).toEqual(['--session-id', sessionId, '--plugin-dir', await pluginDir(h), '--allowedTools', readAllowRule(await workflowDir(h), process.platform), '--disallowedTools', editDenyRule(await workflowDir(h), process.platform), '--plugin-dir', await workflowDir(h), PROMPT])
  // The Board names the bundle's version, read from its plugin.json.
  const version = (JSON.parse(readFileSync(join(await workflowDir(h), '.claude-plugin', 'plugin.json'), 'utf8')) as { version: string }).version
  expect((await board(h)).workflow).toEqual({ source: 'claude-pod', version })
  await hooks(h).kill(marker)
  await until('the session ended', async () => (await hosted(h, w, marker))?.state === 'ended', 15_000, h, w)
}

async function windowsShimsCheck(h: Harness, w: World): Promise<void> {
  // A readable npm shim: node plus the script, with the prompt whole.
  const npm = await newSession(h, w)
  expect(npm.answer, await details(h, w)).toMatchObject({ status: 200, body: { outcome: 'started' } })
  expect(npm.answer.body.typeYourself).toBeUndefined()
  const npmMarker = npm.answer.body.marker as string
  await until('the npm shim session live', async () => (await hosted(h, w, npmMarker))?.state === 'live', 15_000, h, w)
  await until('the npm shim to start the fake', () => starts(w).length > 0, 15_000, h, w)
  const viaNode = starts(w)[0]!
  expect(viaNode.execPath.toLowerCase()).toBe(join(w.bin, 'node.exe').toLowerCase())
  expect(viaNode.args).toEqual(['--session-id', (await hosted(h, w, npmMarker))!.sessionId, '--plugin-dir', await pluginDir(h), PROMPT])
  openGate(w)
  await until('the npm shim session hooked', async () => (await hosted(h, w, npmMarker))?.hooked === true, 15_000, h, w)

  // A shim only cmd.exe can read: no prompt in the args, and the answer hands it back to type.
  writeOpaqueShim(w)
  const cmd = await post(h, 'new-session', { repoId: npm.repoId, skill: 'task', text: TEXT, ...SIZE })
  expect(cmd, await details(h, w)).toMatchObject({ status: 200, body: { outcome: 'started', typeYourself: PROMPT } })
  const cmdMarker = cmd.body.marker as string
  await until('the cmd.exe session live', async () => (await hosted(h, w, cmdMarker))?.state === 'live', 15_000, h, w)
  await until('the cmd.exe route to start the fake', () => starts(w).length === 2, 15_000, h, w)
  const viaCmd = starts(w)[1]!
  const session = (await hosted(h, w, cmdMarker))!
  expect(viaCmd.args).toEqual(['--session-id', session.sessionId, '--plugin-dir', await pluginDir(h)])
  expect(session.typeYourself).toBe(true)
  await until('the cmd.exe session hooked', async () => (await hosted(h, w, cmdMarker))?.hooked === true, 15_000, h, w)

  for (const marker of [npmMarker, cmdMarker]) await hooks(h).kill(marker)
  for (const marker of [npmMarker, cmdMarker]) await until(`${marker} ended`, async () => (await hosted(h, w, marker))?.state === 'ended', 15_000, h, w)
}

/**
 * The app made its run store, and left it whole and closed: it opens here, with no journal beside it. It holds the run of
 * plan `alpha`, which the first start took over, and the run of the new session, folded into it once the session joined.
 */
function runStoreCheck(w: World): void {
  const file = join(w.cfg, 'runs.db')
  expect(existsSync(file), readText(join(w.dir, 'shell', 'desktop.log')).slice(-6_000)).toBe(true)
  expect(existsSync(`${file}-journal`)).toBe(false)
  const db = new DatabaseSync(file, { readOnly: true })
  try {
    expect(db.prepare('PRAGMA integrity_check').all()).toEqual([{ integrity_check: 'ok' }])
    expect(db.prepare('SELECT ref, name, name_from, from_start FROM runs WHERE folded_into IS NULL').all()).toEqual([{ ref: 'alpha', name: null, name_from: null, from_start: 0 }])
    expect(db.prepare('SELECT ref, from_start FROM runs WHERE folded_into = (SELECT id FROM runs WHERE ref = ?)').all('alpha')).toEqual([{ ref: null, from_start: 1 }])
  } finally {
    db.close()
  }
}

/** The runs in the sidebar, from top to bottom: each link's name, without its status, and its hash. */
const sidebarRuns = (h: Harness) =>
  h.page.getByRole('list', { name: 'Runs in alpha-repo' }).getByRole('link').evaluateAll((links) => links.map((a) => [(a.getAttribute('aria-label') ?? '').replace(/, [^,]*$/, ''), a.getAttribute('href')]))
const heading = (h: Harness) => h.page.locator('main h1').innerText()
const inTerminal = (h: Harness) => h.page.evaluate(() => document.activeElement?.matches('[data-slot="term"]:not([data-faded]) textarea.xterm-helper-textarea') === true)
const drawn = (h: Harness) => h.page.evaluate(() => [...document.querySelectorAll('[data-slot="term"] .xterm-rows > div')].map((r) => (r.textContent ?? '').trimEnd()).join(''))

/** Start on the New session page, as a user does. Answers the run that the page opened. */
async function startOnPage(h: Harness, w: World, skill: string | undefined, text: string, name = text): Promise<{ run: SavedRun; repoId: string }> {
  await until('the repo on the Board', async () => (await repoOf(h, w)) !== undefined, 60_000, h, w)
  const repoId = (await repoOf(h, w))!.id
  await h.page.evaluate((hash) => (location.hash = hash), `#new/${repoId}`)
  const form = h.page.locator('main form')
  // The text of the last start is gone.
  expect(await form.getByRole('textbox').inputValue()).toBe('')
  if (skill !== undefined) await form.getByRole('button', { name: skill }).click()
  await form.getByRole('textbox').fill(text)
  await form.getByRole('button', { name: 'Start' }).click()
  await until(`the page of the run "${name}"`, async () => (await heading(h)) === name, 30_000, h, w)
  const run = (await repoOf(h, w))!.saved!.find((r) => r.name === name)!
  expect(await h.page.evaluate(() => location.hash)).toBe(`#/${repoId}/run/${run.id}`)
  await until('focus in the terminal', () => inTerminal(h), 30_000, h, w)
  return { run, repoId }
}

/** A run opens at once by its name. It keeps its place when it gets a plan, and both runs are there after a restart. */
async function restartCheck(w: World): Promise<void> {
  // The longest text that the page takes. An emoji and a quote are the characters that take the most room on a command line.
  const talk = 'why is the build slow…'
  const longest = 'why is the build slow '.padEnd(START_TEXT_MAX / 2, '"') + '🙂'.repeat(START_TEXT_MAX / 2)
  let runs: string[][] = []
  await withApp(w, async (h) => {
    const { run, repoId } = await startOnPage(h, w, 'Task', TEXT)
    // The flow is there before any agent, and before Claude's first hook line (the gate is shut).
    const cards = () => h.page.locator('[data-slot="flow-card"]').allTextContents()
    await until('the flow of the new run', async () => (await cards()).length > 0, 15_000, h, w)
    expect(await cards()).toEqual([expect.stringMatching(/^Start \((running|needs you)\)/)])
    openGate(w)
    const marker = run.sessions[0]!
    await until('the session hooked', async () => (await hosted(h, w, marker))?.hooked === true, 15_000, h, w)
    await h.page.keyboard.type('before')
    await h.page.keyboard.press('Enter')
    await until('the answer', async () => (await drawn(h)).includes('got:before'), 15_000, h, w)

    // Its session dispatches plan alpha: the hash follows, and the same terminal keeps the focus and the keys.
    await h.page.evaluate(() => document.querySelector('[data-slot="term"]')!.setAttribute('data-same', ''))
    joinToRun(w, (await hosted(h, w, marker))!.sessionId)
    await until('the hash of plan alpha', async () => (await h.page.evaluate(() => location.hash)) === `#/${repoId}/alpha`, 30_000, h, w)
    await until('the flow of the plan', async () => (await cards()).length > 1, 15_000, h, w)
    expect([await heading(h), await inTerminal(h), await h.page.locator('[data-slot="term"][data-same]').count()]).toEqual([TEXT, true, 1])
    await h.page.keyboard.type('after')
    await h.page.keyboard.press('Enter')
    await until('the answer after the plan', async () => (await drawn(h)).includes('got:after'), 15_000, h, w)

    const second = await startOnPage(h, w, undefined, longest, talk)
    // The page's terminal has the focus before the fake's Node has written its line.
    await until('the fake to start with the whole text', () => starts(w).at(-1)!.args.at(-1) === longest, 15_000, h, w)
    runs = [[talk, `#/${repoId}/run/${second.run.id}`], [TEXT, `#/${repoId}/alpha`]]
    await until('both runs in the sidebar', async () => JSON.stringify(await sidebarRuns(h)) === JSON.stringify(runs), 15_000, h, w)
  })
  await withApp(w, async (h) => {
    await until('both runs after the restart', async () => JSON.stringify(await sidebarRuns(h)) === JSON.stringify(runs), 60_000, h, w)
    await h.page.getByRole('link', { name: talk }).click()
    await until('the page of the run', async () => (await heading(h)) === talk, 15_000, h, w)
    expect(await h.page.evaluate(() => location.hash)).toBe(runs[0]![1])
    // Its last session is there to resume. Archive moves the run away, and the next run shows, with the focus on its title.
    if ((await h.page.getByRole('tab', { name: 'Terminal' }).getAttribute('aria-selected')) !== 'true') await h.page.getByRole('tab', { name: 'Terminal' }).click()
    await h.page.locator('[data-slot="stop-bar"]').getByRole('button', { name: 'Archive' }).click()
    await until('the page of the next run', async () => (await heading(h)) === TEXT, 15_000, h, w)
    await until('focus on the title', () => h.page.evaluate(() => document.activeElement?.matches('main h1') === true), 5_000, h, w)
    expect(await sidebarRuns(h)).toEqual([runs[1]])
  })
}

/** A task of the page goes on to a merged PR and pod's cleanup, moves to the Archive when the user leaves, and is all there after a restart. */
async function finishCheck(w: World): Promise<void> {
  const gh = fakeGh(w)
  const branch = join(w.repo, '.git', 'refs', 'heads', 'task-clock')
  mkdirSync(join(w.repo, '.git', 'refs', 'heads'), { recursive: true })
  writeFileSync(branch, `${'a'.repeat(40)}\n`)
  openGate(w)
  let id = ''
  await withApp(w, async (h) => {
    const { run, repoId } = await startOnPage(h, w, 'Task', TEXT)
    id = run.id
    const marker = run.sessions[0]!
    await until('the session hooked', async () => (await hosted(h, w, marker))?.hooked === true, 15_000, h, w)
    const session = (await hosted(h, w, marker))!.sessionId

    // Its engineer builds the branch, and the PR merges.
    const sub = join(w.dir, 'claude', 'projects', projectDirName(w.repo), session, 'subagents')
    mkdirSync(sub, { recursive: true })
    const line = (type: string, message: object) => JSON.stringify({ type, cwd: w.repo, timestamp: new Date().toISOString(), message }) + '\n'
    writeFileSync(join(sub, 'agent-e1.meta.json'), JSON.stringify({ agentType: 'pod:engineer', description: 'Build the clock' }))
    const handBack = { id: 'm1', role: 'assistant', content: [{ type: 'tool_use', id: 't1', name: 'SubagentHandback', input: { message: 'done' } }], stop_reason: 'end_turn' }
    writeFileSync(join(sub, 'agent-e1.jsonl'), line('user', { role: 'user', content: '- **branch name:** task-clock' }) + line('assistant', handBack))
    const at = new Date().toISOString()
    writeFileSync(join(gh, 'prs.json'), JSON.stringify([{ number: 7, state: 'MERGED', url: 'https://github.com/o/r/pull/7', headRefName: 'task-clock', mergedAt: at, createdAt: at }]))
    const hook = (event: string, more: object) =>
      appendFileSync(join(w.cfg, 'hooks', `${marker}.jsonl`), JSON.stringify({ v: 1, at: Date.now(), payload: { hook_event_name: event, session_id: session, ...more } }) + '\n')
    hook('UserPromptSubmit', { prompt: PROMPT })
    await until('the merged PR on the Board', async () => (await repoOf(h, w))!.prs.some((p) => p.number === 7 && p.state === 'merged'), 90_000, h, w)

    // Pod cleans up, and its turn ends: the run is finished, and its page stays.
    rmSync(branch)
    hook('Stop', { background_tasks: [], session_crons: [] })
    const card = h.page.locator('[data-slot="next-step"]')
    await until('the Finished card', () => card.getByRole('heading', { name: 'Finished' }).isVisible(), 60_000, h, w)
    expect(await card.getByRole('link').evaluateAll((links) => links.map((a) => [a.textContent, a.getAttribute('href')]))).toEqual([['Start another', `#new/${repoId}`], ['Open PR', 'https://github.com/o/r/pull/7']])
    await sleep(3_000)
    expect([await heading(h), (await board(h)).archive]).toEqual([TEXT, []])
    await h.page.getByRole('button', { name: 'Settings' }).click()
    await until('the run in the Archive', async () => (await board(h)).archive?.[0]?.id === id, 15_000, h, w)
    expect(await sidebarRuns(h).catch(() => [])).toEqual([])
  }, gh)
  await withApp(w, async (h) => {
    await until('the Archive with one new run', async () => (await h.page.getByRole('link', { name: 'Archive, 1 new run' }).count()) === 1, 60_000, h, w)
    await h.page.getByRole('link', { name: 'Archive, 1 new run' }).click()
    await h.page.getByRole('link', { name: TEXT }).click()
    await until('the page of the archived run', async () => (await heading(h)) === TEXT, 15_000, h, w)
    const main = h.page.locator('main')
    expect(await main.getByRole('link', { name: 'PR #7' }).getAttribute('href')).toBe('https://github.com/o/r/pull/7')
    expect(await main.locator('[data-slot="flow-card"]').count()).toBeGreaterThan(1)
    await until('its last screen', async () => (await main.locator('pre').innerText()).includes(PROMPT), 15_000, h, w)
    expect(await main.getByRole('button', { name: 'Restore' }).count()).toBe(0)
  }, gh)
}

async function withApp(w: World, run: (h: Harness) => Promise<void>, gh?: string): Promise<void> {
  const h = await launch(w, gh)
  try {
    await run(h)
  } finally {
    await h.close()
  }
}

/**
 * Runs `check` on a new world (changed by `prepare` before the launch) and app, and always ends the app, the fakes, and
 * the folders. `after` runs once the app has quit, before the folders go.
 */
async function inWorld(check: (h: Harness, w: World) => Promise<void>, prepare: (w: World) => void = () => {}, after: (w: World) => void = () => {}): Promise<void> {
  const w = makeWorld()
  prepare(w)
  try {
    const h = await launch(w)
    try {
      await check(h, w)
    } finally {
      await h.close()
    }
    after(w)
  } finally {
    endFakes(w)
    await removeWithRetry(w.dir)
  }
}

describe.runIf(process.env.OPENAFLOW_REAL_ELECTRON === '1' && (process.platform === 'linux' || WIN))(`real session (${PACKAGED ? 'packaged' : 'unpackaged'})`, () => {
  test('a new session through the product path', async () => {
    // An earlier app session named the plan, so its run is on the Board before the new session joins it.
    await inWorld(productPathCheck, (w) => writeAppSession(w.cfg, w.repo, ['alpha']), runStoreCheck)
  }, RUN_MS)

  // The test above runs in a repo with pod-docs/ and no .openaflow/: it starts with the hooks plugin only (§6).
  test('two plugin dirs', async () => {
    await inWorld(twoPluginDirsCheck, setUpRepo)
  }, RUN_MS)

  test.runIf(!PACKAGED)('a silent session', async () => {
    await inWorld(silentCheck)
  }, RUN_MS)

  // Only Linux can hold a process still.
  test.runIf(!PACKAGED && !WIN)('a start that the terminal does not answer', async () => {
    await inWorld(noAnswerCheck)
  }, RUN_MS)

  test.runIf(!PACKAGED)('server crash', async () => {
    await inWorld(async (h, w) => {
      const { marker } = await liveSession(h, w)
      const listed = (await hooks(h).list()).find((s) => s.id === marker)!
      const hostPid = await hooks(h).hostPid()

      const owner = join(w.cfg, 'auto-continue-owner.json')
      await until('the owner file', () => existsSync(owner), 15_000, h, w)
      const server = (JSON.parse(readFileSync(owner, 'utf8')) as { pid: number }).pid
      expect(server).not.toBe(h.app.process().pid)
      killOurs(h, server)
      await until('/api/health to go', async () => !(await health(h)), 15_000, h, w)
      await until('/api/health to come back', () => health(h), 60_000, h, w)

      // The new server's reconcile finds the session in the host: still live, with the same program.
      await until('the Board back with the session', async () => (await hosted(h, w, marker)) !== undefined, 30_000, h, w)
      expect(await hosted(h, w, marker)).toMatchObject({ state: 'live', hooked: true })
      expect(await hooks(h).hostPid()).toBe(hostPid)
      expect((await hooks(h).list()).find((s) => s.id === marker)).toMatchObject({ pid: listed.pid, live: true })
      // A moment later too, after the reconcile's answer.
      await sleep(3_000)
      expect(await hosted(h, w, marker)).toMatchObject({ state: 'live' })
      expect(starts(w)).toHaveLength(1)
    })
  }, RUN_MS)

  test.runIf(!PACKAGED)('host crash', async () => {
    await inWorld(async (h, w) => {
      const { marker } = await liveSession(h, w)
      const old = await hooks(h).hostPid()
      expect(old).toBeGreaterThan(0)
      killOurs(h, old!)

      await until('stopped · terminals restarted', async () => (await hosted(h, w, marker))?.state === 'stopped', 30_000, h, w)
      expect(await hosted(h, w, marker)).toMatchObject({ state: 'stopped', stopReason: 'terminals restarted' })
      await until('a new host process', async () => ((await hooks(h).hostPid()) ?? old) !== old, 30_000, h, w)
      expect(starts(w)).toHaveLength(1)
    })
  }, RUN_MS)

  test.runIf(!PACKAGED)('app restart', async () => {
    const w = makeWorld()
    try {
      const first = await launch(w)
      let marker: string
      try {
        ;({ marker } = await liveSession(first, w))
      } finally {
        await first.close()
      }
      // The quit asked about the live session; the test-hooks build answers end with no native box, so the close
      // quits. The session's program is gone before the next start.
      const log = readText(join(w.dir, 'shell', 'desktop.log'))
      expect(log).toContain('openaflow desktop: quit asked about 1 sessions: end')
      expect(starts(w).every((s) => !stillRuns(s)), log.slice(-4_000)).toBe(true)
      const second = await launch(w)
      try {
        await until('the repo on the Board', async () => (await repoOf(second, w)) !== undefined, 60_000, second, w)
        await until('stopped · app closed', async () => (await hosted(second, w, marker))?.state === 'stopped', 60_000, second, w)
        expect(await hosted(second, w, marker)).toMatchObject({ state: 'stopped', stopReason: 'app closed' })
        // Nothing started again: one start of the fake, and the new host holds no session.
        expect(starts(w)).toHaveLength(1)
        await until('the test hook', () => hooks(second).ready(), 60_000, second, w)
        expect(await hooks(second).list()).toEqual([])
      } finally {
        await second.close()
      }
      expect(starts(w).every((s) => !stillRuns(s))).toBe(true)
    } finally {
      endFakes(w)
      await removeWithRetry(w.dir)
    }
  }, RESTART_MS)

  test.runIf(!PACKAGED)('a started run survives a restart', async () => {
    const w = makeWorld()
    try {
      await restartCheck(w)
    } finally {
      endFakes(w)
      await removeWithRetry(w.dir)
    }
  }, RESTART_MS)

  test.runIf(!PACKAGED && !WIN)('a task from Start to the Archive', async () => {
    const w = makeWorld()
    try {
      await finishCheck(w)
    } finally {
      endFakes(w)
      await removeWithRetry(w.dir)
    }
  }, RESTART_MS)

  test('an archived run ends its session', async () => {
    const w = makeLifeWorld()
    try {
      const first = await launchLife(w)
      let id: string
      let marker: string
      try {
        ;({ marker } = await lifeSession(first, w))
        const [child] = await lifeChildrenUp(w, ['detached'])
        const fake = lifeStarts(w)[0]!
        const repo = (await lifeRepo(first, w))!
        id = repo.saved!.find((r) => r.sessions.includes(marker))!.id
        // Claude answered a prompt, and left nothing at work.
        const hook = (event: string, more: object) => appendFileSync(join(w.cfg, 'hooks', `${marker}.jsonl`), JSON.stringify({ v: 1, at: Date.now(), payload: { hook_event_name: event, session_id: repo.hosted!.find((x) => x.marker === marker)!.sessionId, ...more } }) + '\n')
        const ask = (more: object = {}) => postAction(first, 'archive-run', { repoId: repo.id, id, by: 'user', ...more })
        hook('UserPromptSubmit', { prompt: 'x' })
        expect(await ask()).toEqual({ status: 409, body: { error: 'session at work', why: 'works' } })
        expect([stillRuns(fake), stillRuns(child!)]).toEqual([true, true])
        hook('Stop', { background_tasks: [], session_crons: [] })
        expect(await ask(), lifeDetails(w)).toEqual({ status: 200, body: { outcome: 'archived', logged: true } })
        await lifeUntil('the fake claude and its child ended', async () => !stillRuns(fake) && !stillRuns(child!) && !(await portOpen(child!.port)), 30_000, w)
        await lifeUntil('its session off the Board', async () => (await hostedOf(first, w, marker)) === undefined, 15_000, w)
        expect((await getBoard(first)).archive).toEqual([expect.objectContaining({ id, by: 'user', canRestore: true })])
      } finally {
        await first.close()
      }
      const second = await launchLife(w)
      try {
        await lifeUntil('the repo on the Board', async () => (await lifeRepo(second, w)) !== undefined, 60_000, w)
        const board = await getBoard(second)
        expect(board.archive!.map((r) => r.id)).toEqual([id])
        expect((await lifeRepo(second, w))!.saved).toBeUndefined()
        expect((await pageRequest(second.page, { path: `/api/sessions/${marker}/screen` })).body).toContain('life-claude args')
        // It comes back stopped, with its session.
        expect(await postAction(second, 'restore-run', { id })).toEqual({ status: 200, body: { outcome: 'restored', logged: true } })
        expect((await lifeRepo(second, w))!.saved!.map((r) => [r.id, r.sessions])).toEqual([[id, [marker]]])
        expect(await hostedOf(second, w, marker)).toMatchObject({ state: 'ended' })
        expect(lifeStarts(w)).toHaveLength(1)
      } finally {
        await second.close()
      }
    } finally {
      await endLifeProcesses(w)
      await removeWithRetry(w.dir)
    }
  }, RESTART_MS)

  test.runIf(!PACKAGED)('cancel at quit leaves the app as it was', async () => {
    const w = makeWorld()
    const log = join(w.dir, 'shell', 'desktop.log')
    try {
      const h = await launch(w)
      try {
        const { marker } = await liveSession(h, w)
        const visible = () => h.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().map((x) => x.isVisible()))
        await until('the window visible', async () => (await visible()).includes(true), 30_000, h, w)

        await h.app.evaluate(() => (globalThis as Hooked).__openaflowTest!.quit!.answer('cancel'))
        await h.app.evaluate(({ app }) => app.quit())
        await until('the quit answered cancel', () => readText(log).includes('quit asked about 1 sessions: cancel'), 15_000, h, w)

        // The tray's Open (and a second launch) still shows a hidden window.
        await h.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.hide())
        await until('the window hidden', async () => !(await visible()).includes(true), 15_000, h, w)
        await h.app.evaluate(({ app }) => void app.emit('second-instance'))
        await until('the window shown after the cancel', async () => (await visible()).includes(true), 15_000, h, w)
        expect(await health(h)).toBe(true)
        expect(await hosted(h, w, marker)).toMatchObject({ state: 'live' })
      } finally {
        await h.close()
      }
      // The harness's close() answers end: that quit ends the session.
      expect(readText(log)).toContain('quit asked about 1 sessions: end')
      expect(starts(w).every((s) => !stillRuns(s))).toBe(true)
    } finally {
      endFakes(w)
      await removeWithRetry(w.dir)
    }
  }, RUN_MS)

  test.runIf(WIN)('windows shims', async () => {
    await inWorld(windowsShimsCheck)
  }, RUN_MS)
})
