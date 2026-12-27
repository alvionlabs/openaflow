import { chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync, utimesSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { runStep, type RunSend } from '@openaflow/model'
import { projectDirName } from '@openaflow/server/testing'
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'vitest'
import {
  DESKTOP,
  endLifeProcesses,
  hostedOf,
  LAUNCH_MS,
  launchLife,
  LIFE_SIZE,
  lifeRepo,
  lifeStarts,
  lifeUntil,
  makeLifeWorld,
  packagedApp,
  postAction,
  removeWithRetry,
  writeLifeTranscript,
  type Harness,
  type LifeWorld,
} from '../electron-harness.ts'

// The app types a word into a live session, in the real Electron app (sprint card-actions): the card's buttons, the send
// route, and Auto-continue, through the server and the terminal host to a fake `claude` (test/fixtures/send-claude.mjs)
// that records what it reads. The fake's hook lines and the transcripts have old times, so no test waits a minute for a
// quiet session. A press needs no quiet minute, so its transcripts are new. All tests but the resume one share an app and a repo, each with its own plans. Unpackaged only.
// Temp folders only; never the real `claude`. `pnpm test:electron real-send` runs this after `pnpm build`.

const WIN = process.platform === 'win32'
const RUN_MS = LAUNCH_MS + 60_000
const QUIET_MS = 5 * 60_000

// --- The repo ---

/** `answered`: a BLOCKED of the plan that you answered. `fresh`: no sprint has started, so pod waits for `go`. */
type PlanKind = 'open' | 'answered' | 'autopilot' | 'fresh'

const planTitle = (slug: string) => `The ${slug} plan`

function writePlan(w: LifeWorld, slug: string, kind: PlanKind): void {
  const docs = join(w.repo, 'pod-docs')
  const mark = kind === 'autopilot' ? ['<!-- autopilot-run: started=2026-12-26T00:00:00Z sprints=1 waves=1 -->', ''] : []
  const status = kind === 'fresh' ? 'planned' : 'active'
  mkdirSync(join(docs, 'plans'), { recursive: true })
  mkdirSync(join(docs, 'sprints'), { recursive: true })
  writeFileSync(
    join(docs, 'plans', `${slug}.md`),
    [`# Plan: ${planTitle(slug)}`, '', '_Generated: 2026-12-01 · Status: active_', '', ...mark, '## Sprint sequence', '', '| Sprint | Goal | Status | Depends on |', '|---|---|---|---|', `| ${slug}-one | g | ${status} | — |`, ''].join('\n'),
  )
  if (kind === 'fresh') return
  writeFileSync(
    join(docs, 'sprints', `${slug}-one.md`),
    [`# Sprint: ${slug}-one`, '', `_From plan: pod-docs/plans/${slug}.md · Slug: ${slug}-one · Status: active · Generated: 2026-12-01_`, '', ...mark, '## Status board', '', '| Wave | Slice | Title | Branch | PR | Status | Depends on |', '|---|---|---|---|---|---|---|', `| 1 | A1 | T | ${slug}-one-A1 | — | in progress | — |`, ''].join('\n'),
  )
}

function makeSendWorld(plans: Record<string, PlanKind>): LifeWorld {
  const w = makeLifeWorld()
  copyFileSync(join(DESKTOP, 'test', 'fixtures', 'send-claude.mjs'), WIN ? join(w.bin, 'life-claude.mjs') : w.claude)
  // The copy takes the fixture's mode, which is not executable in git.
  chmodSync(w.claude, 0o755)
  for (const [slug, kind] of Object.entries(plans)) writePlan(w, slug, kind)
  const answered = Object.keys(plans).filter((slug) => plans[slug] === 'answered')
  const lines = answered.map((slug) => `- \`[2026-12-26 · BLOCKED · orchestrator → human · plan: ${slug}]\` Halted at gate 1. **Resolution:** pending **Answer (human):** retry`)
  writeFileSync(join(w.repo, 'pod-docs', 'handoff-queue.md'), ['# Handoff Queue', '', ...lines, ''].join('\n'))
  return w
}

async function endWorld(w: LifeWorld): Promise<void> {
  endLifeProcesses(w)
  await removeWithRetry(w.dir)
}

// --- The session ---

type HookLine = { skip?: number; payload: Record<string, unknown> }
const line = (hook_event_name: string, payload: Record<string, unknown> = {}): HookLine => ({ payload: { hook_event_name, ...payload } })
const DONE = line('Stop', { background_tasks: [], session_crons: [] })
const API_ERROR = line('StopFailure')

/** The fake writes these hook lines. Resolves once the last one is in the file. */
async function hookLines(w: LifeWorld, marker: string, ...lines: HookLine[]): Promise<void> {
  const file = join(w.cfg, 'hooks', `${marker}.jsonl`)
  const count = () => (existsSync(file) ? readFileSync(file, 'utf8').split('\n').length - 1 : 0)
  await lifeUntil('the SessionStart line', () => count() > 0, 15_000, w)
  const before = count()
  writeFileSync(join(w.bin, `lines-${marker}`), JSON.stringify(lines))
  await lifeUntil('the hook lines', () => count() === before + lines.length, 15_000, w)
}

/** What reached Claude: every character the session read, in order. */
const received = (w: LifeWorld, marker: string): string => {
  const file = join(w.bin, 'input.jsonl')
  if (!existsSync(file)) return ''
  const chunks = readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l) as { run: string; data: string })
  return chunks.filter((c) => c.run === marker).map((c) => c.data).join('')
}

/** The session's transcript, last written `ago` ms before now. */
async function transcript(h: Harness, w: LifeWorld, session: string, ago: number): Promise<void> {
  const { path } = (await lifeRepo(h, w))!
  writeLifeTranscript(w, path, session)
  const at = new Date(Date.now() - ago)
  utimesSync(join(w.dir, 'claude', 'projects', projectDirName(path), `${session}.jsonl`), at, at)
}

type Session = { marker: string; sessionId: string }

/** A New session that got `prompt`, and whose turn then ended with `end`. */
async function session(h: Harness, w: LifeWorld, prompt: string, end: HookLine): Promise<Session> {
  await lifeUntil('the repo on the Board', async () => (await lifeRepo(h, w)) !== undefined, 60_000, w)
  const answer = await postAction(h, 'new-session', { repoId: (await lifeRepo(h, w))!.id, skill: 'plain', text: '', ...LIFE_SIZE })
  expect(answer.status, JSON.stringify(answer)).toBe(200)
  const marker = answer.body.marker as string
  await lifeUntil('the session live', async () => (await hostedOf(h, w, marker))?.state === 'live', 15_000, w)
  const { sessionId } = (await hostedOf(h, w, marker))!
  await transcript(h, w, sessionId, QUIET_MS)
  await hookLines(w, marker, line('UserPromptSubmit', { prompt }), end)
  return { marker, sessionId }
}

/** The send the Board gives the run, once there is one. */
async function sendOf(h: Harness, w: LifeWorld, run: string): Promise<RunSend> {
  let send: RunSend | undefined
  await lifeUntil(`a send for ${run}`, async () => {
    const step = runStep((await lifeRepo(h, w))!, run, Date.now())
    send = step?.kind === 'send' ? step.send : undefined
    return send !== undefined
  }, 15_000, w)
  return send!
}

const press = async (h: Harness, w: LifeWorld, run: string, { word, key }: RunSend) => postAction(h, 'send', { repoId: (await lifeRepo(h, w))!.id, run, word, key })
const setAuto = async (h: Harness, w: LifeWorld, run: string) => expect((await postAction(h, 'auto-continue', { repoId: (await lifeRepo(h, w))!.id, run, on: true })).status).toBe(200)

type LogLine = { action: string; target: string; result: string; auto?: boolean }
const sendsOf = (w: LifeWorld, run: string): LogLine[] => {
  const file = join(w.cfg, 'actions.jsonl')
  const all = existsSync(file) ? readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l) as LogLine) : []
  return all.filter((l) => l.action === 'send' && l.target.startsWith(`${run} · `))
}
const isSent = (w: LifeWorld, run: string) => sendsOf(w, run).some((l) => l.result === 'sent')

// --- The page ---

const card = (h: Harness) => h.page.locator('[data-slot="next-step"]')
const cardButton = (h: Harness, name: string) => card(h).getByRole('button', { name, exact: true })
const xterm = (h: Harness) => h.page.locator('[data-slot="term"]:not([data-saved])')

/**
 * The run's page. The plan's title and its card draw together, so the card is this run's. Until the page has the run, it goes
 * to another one, so each try asks again.
 */
async function openRun(h: Harness, w: LifeWorld, run: string): Promise<void> {
  const { id } = (await lifeRepo(h, w))!
  await lifeUntil(`the page of ${run}`, async () => {
    await h.page.evaluate((hash) => (location.hash = hash), `#/${id}/${run}`)
    return (await h.page.getByRole('heading', { level: 1 }).innerText()).includes(planTitle(run))
  }, 15_000, w)
}

async function pressCard(h: Harness, w: LifeWorld, run: string, name: string): Promise<void> {
  await openRun(h, w, run)
  await lifeUntil(`the ${name} button of ${run}`, async () => (await cardButton(h, name).count()) === 1 && (await cardButton(h, name).isEnabled()), 15_000, w)
  await cardButton(h, name).click()
}

/** Open terminal on the run's card shows the session: its whole box is in the window, and so xterm, which draws only in view, draws it. */
async function openTerminal(h: Harness, w: LifeWorld, run: string, marker: string): Promise<void> {
  await openRun(h, w, run)
  await lifeUntil('Open terminal', async () => (await cardButton(h, 'Open terminal').count()) === 1, 15_000, w)
  await cardButton(h, 'Open terminal').click()
  const inView = () => xterm(h).evaluate((el) => el.getBoundingClientRect().top >= 0 && el.getBoundingClientRect().bottom <= window.innerHeight)
  await lifeUntil(`the terminal of ${run} in view`, inView, 15_000, w)
  await lifeUntil(`the session's screen of ${run}`, async () => (await xterm(h).innerText()).includes(marker), 15_000, w)
}

describe.runIf(process.env.OPENAFLOW_REAL_ELECTRON === '1' && packagedApp() === undefined && (process.platform === 'linux' || WIN))('real send (unpackaged)', () => {
  describe('one app', () => {
    let w: LifeWorld
    let h: Harness

    beforeAll(async () => {
      w = makeSendWorld({
        stopped: 'open',
        fresh: 'fresh',
        limit: 'autopilot',
        question: 'open',
        permission: 'open',
        tasks: 'open',
        writing: 'open',
        draft: 'open',
        'auto-one': 'answered',
        'auto-two': 'answered',
        'auto-limit': 'autopilot',
        other: 'open',
      })
      h = await launchLife(w)
      await h.page.setViewportSize({ width: 1280, height: 900 }).catch(() => {})
    }, RUN_MS)

    // A repo holds 8 open sessions at most.
    afterEach(async () => {
      endLifeProcesses(w)
      await lifeUntil("the test's sessions ended", async () => (await lifeRepo(h, w))!.hosted?.every((s) => s.state === 'ended') === true, 15_000, w)
    }, 30_000)

    afterAll(async () => {
      await h?.close()
      if (w) await endWorld(w)
    }, RUN_MS)

    test('each button sends its word once', async () => {
      const builds = await session(h, w, '/pod:code stopped', API_ERROR)
      const fresh = await session(h, w, '/pod:code fresh', DONE)
      const limit = await session(h, w, '/pod:autopilot limit', DONE)
      // Claude Code runs a short agent of its own after a turn.
      await hookLines(w, fresh.marker, line('SubagentStop', { agent_id: 'a1', agent_type: '', background_tasks: [], session_crons: [] }))
      // Each stopped this moment, and nothing of it runs: a press goes out at once.
      for (const { sessionId } of [builds, fresh, limit]) await transcript(h, w, sessionId, 0)
      // A second open session of the run, newer than the one that works on it.
      const newer = await session(h, w, '/pod:sprint stopped', DONE)
      await hookLines(w, builds.marker, { ...line('UserPromptSubmit', { prompt: '/pod:code stopped' }), skip: 60_000 }, API_ERROR)
      await lifeUntil('the send for the session that builds', async () => (await sendOf(h, w, 'stopped')).marker === builds.marker, 15_000, w)

      // Open terminal shows the session that the card talks about, not the newest one.
      await openTerminal(h, w, 'stopped', builds.marker)

      for (const [run, name, to, text] of [
        ['stopped', 'Continue', builds, 'continue\r'],
        ['fresh', 'Go', fresh, 'go\r'],
        ['limit', 'Resume autopilot', limit, '/pod:autopilot limit\r'],
      ] as const) {
        const send = await sendOf(h, w, run)
        await pressCard(h, w, run, name)
        await lifeUntil(`${name} sent`, () => isSent(w, run), 30_000, w)
        await lifeUntil('the button gone', async () => (await cardButton(h, name).count()) === 0, 15_000, w)
        // The same press again, from a page that is a moment old.
        expect(await press(h, w, run, send)).toEqual({ status: 404, body: { error: 'not waiting on you' } })
        expect(received(w, to.marker)).toBe(text)
      }
      expect(received(w, newer.marker)).toBe('')
    }, RUN_MS)

    test("a send that isn't safe doesn't happen", async () => {
      // Each of these takes the button away. The press comes from a page that still has it.
      for (const [run, unsafe, reason] of [
        ['question', line('PreToolUse', { tool_name: 'AskUserQuestion' }), 'asks'],
        ['permission', line('PermissionRequest', { tool_name: 'Bash' }), 'asks'],
        ['tasks', line('Stop', { background_tasks: [{ id: 't1' }], session_crons: [] }), 'busy'],
      ] as const) {
        const { marker } = await session(h, w, `/pod:code ${run}`, API_ERROR)
        const send = await sendOf(h, w, run)
        await hookLines(w, marker, unsafe)
        const early = await press(h, w, run, send)
        // The Board has seen the new line, or the gate reads it from disk.
        if (early.status === 200) expect(early.body).toMatchObject({ outcome: 'blocked', reason })
        else expect(early).toEqual({ status: 404, body: { error: 'not waiting on you' } })
        await openRun(h, w, run)
        await lifeUntil(`no Continue on ${run}`, async () => (await cardButton(h, 'Continue').count()) === 0, 15_000, w)
        expect(await press(h, w, run, send)).toEqual({ status: 404, body: { error: 'not waiting on you' } })
        expect(received(w, marker), run).toBe('')
      }

      // A subagent of no pod type still writes: only its transcript says so, so the button is there.
      const writing = await session(h, w, '/pod:code writing', API_ERROR)
      const agents = join(w.dir, 'claude', 'projects', projectDirName((await lifeRepo(h, w))!.path), writing.sessionId, 'subagents')
      mkdirSync(agents, { recursive: true })
      writeFileSync(join(agents, 'agent-x.jsonl'), JSON.stringify({ type: 'assistant', message: { content: [], stop_reason: 'tool_use' } }) + '\n')
      await pressCard(h, w, 'writing', 'Continue')
      await lifeUntil('why nothing was sent', async () => (await card(h).getByRole('alert').innerText()).includes('Claude may still be working'), 15_000, w)
      expect(received(w, writing.marker)).toBe('')

      const draft = await session(h, w, '/pod:code draft', API_ERROR)
      await openTerminal(h, w, 'draft', draft.marker)
      await xterm(h).click()
      await h.page.keyboard.type('half a rep')
      await lifeUntil('the half-typed text', () => received(w, draft.marker) === 'half a rep', 15_000, w)
      await pressCard(h, w, 'draft', 'Continue')
      await lifeUntil('why nothing was sent', async () => (await card(h).getByRole('alert').innerText()).includes("There may be text in the terminal's input box"), 15_000, w)
      expect(received(w, draft.marker)).toBe('half a rep')
    }, RUN_MS)

    test('Auto-continue', async () => {
      const one = await session(h, w, '/pod:code auto-one', DONE)
      const two = await session(h, w, '/pod:code auto-two', DONE)
      const limit = await session(h, w, '/pod:autopilot auto-limit', DONE)
      expect((await sendOf(h, w, 'auto-limit')).word).toBe('autopilot')
      await setAuto(h, w, 'auto-limit')
      await setAuto(h, w, 'auto-one')
      await lifeUntil('one continue', () => isSent(w, 'auto-one'), 30_000, w)
      expect(received(w, one.marker)).toBe('continue\r')

      // Pod stops again, and the answer it got still stands in the queue: a press could send, Auto-continue doesn't.
      await hookLines(w, one.marker, DONE)
      expect((await sendOf(h, w, 'auto-one')).word).toBe('continue')
      // Each check looks at all toggles, so the one that sends for auto-two has passed over the other two.
      await setAuto(h, w, 'auto-two')
      await lifeUntil('the continue of auto-two', () => isSent(w, 'auto-two'), 30_000, w)
      expect(received(w, two.marker)).toBe('continue\r')
      expect(received(w, one.marker)).toBe('continue\r')
      expect(received(w, limit.marker)).toBe('')
      expect(sendsOf(w, 'auto-one')).toMatchObject([{ result: 'sent', auto: true }])
      expect(sendsOf(w, 'auto-limit')).toEqual([])
    }, RUN_MS)

    test('another text was received', async () => {
      const { marker } = await session(h, w, '/pod:code other', API_ERROR)
      await openRun(h, w, 'other')
      const auto = h.page.getByRole('switch', { name: 'Auto-continue' })
      await auto.click()
      await lifeUntil('Auto-continue on', async () => (await lifeRepo(h, w)) !== undefined && (await auto.getAttribute('aria-checked')) === 'true' && (await auto.getAttribute('aria-disabled')) !== 'true', 15_000, w)
      // Claude Code brings back text that the app never saw typed.
      writeFileSync(join(w.bin, `box-${marker}`), 'don’t ')
      await pressCard(h, w, 'other', 'Continue')
      await lifeUntil('the trouble card', async () => (await card(h).innerText()).includes('Claude received other text'), 30_000, w)
      expect(await card(h).innerText()).toContain('Auto-continue is off for this run.')
      await lifeUntil('Auto-continue off', async () => (await auto.getAttribute('aria-checked')) === 'false', 15_000, w)
      expect(await cardButton(h, 'Continue').count()).toBe(0)
      expect(sendsOf(w, 'other')).toMatchObject([{ result: 'differs' }])
      expect(received(w, marker)).toBe('continue\r')
      expect(readFileSync(join(w.cfg, 'auto-continue.json'), 'utf8')).not.toContain('"other"')
    }, RUN_MS)
  })

  test('resume first, then the word', async () => {
    const w = makeSendWorld({ closed: 'answered' })
    const withApp = async (run: (h: Harness) => Promise<void>) => {
      const h = await launchLife(w)
      try {
        await run(h)
      } finally {
        await h.close()
      }
    }
    try {
      let old: Session | undefined
      await withApp(async (h) => {
        old = await session(h, w, '/pod:code closed', DONE)
      })
      await withApp(async (h) => {
        const { marker, sessionId } = old!
        await lifeUntil('the session, stopped by the restart', async () => (await hostedOf(h, w, marker))?.stopReason === 'app closed', 60_000, w)
        await pressCard(h, w, 'closed', 'Resume')
        // The same button comes back with the word, and the resume alone sends nothing.
        await lifeUntil('Continue on the card', async () => (await cardButton(h, 'Continue').count()) === 1, 30_000, w)
        expect(lifeStarts(w).at(-1)!.args.slice(0, 2)).toEqual(['--resume', sessionId])
        const next = await sendOf(h, w, 'closed')
        expect(next.marker).not.toBe(marker)
        expect(received(w, next.marker)).toBe('')
        await pressCard(h, w, 'closed', 'Continue')
        await lifeUntil('the word sent', () => isSent(w, 'closed'), 30_000, w)
        expect(received(w, next.marker)).toBe('continue\r')
        expect(received(w, marker)).toBe('')
      })
    } finally {
      await endWorld(w)
    }
  }, 2 * LAUNCH_MS + 60_000)
})
