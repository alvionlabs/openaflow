import { spawnSync } from 'node:child_process'
import { cpSync, mkdirSync, writeFileSync } from 'node:fs'
import { appendFile, mkdir, mkdtemp, readdir, readFile, rm, stat, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
// oxlint-disable-next-line no-restricted-imports -- only to make a file as the version before left it, which no store can.
import { DatabaseSync } from 'node:sqlite'
import { fileURLToPath } from 'node:url'
import type { Board } from '@openaflow/model'
import * as model from '@openaflow/model'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { withAppRuns } from '@openaflow/model/testing'
import { createAutoContinueStore } from '../auto-continue/auto-continue-store.ts'
import { createBoardService, finalPrBranches, livePrNumbers, type BoardServiceDeps } from './board-service.ts'
import { createGhReader, PR_CACHE_MS, type GhExec, type GhReader, type GhStatus, type PrStatus } from '../github/gh.ts'
import { createBranchReader } from '../repos/local-branches.ts'
import { normalizeRepoPath, repoId } from '../repos/repo-paths.ts'
import { blocksSideload } from '../settings/managed-settings.ts'
import { createRunKeeper } from '../runs/run-keeper.ts'
import { openRunStore } from '../runs/run-store.ts'
import { createTitleReader } from '../sessions/session-title.ts'
import { createHookReader, createSessionStore, type StoredSession } from '../sessions/session-store.ts'
import { projectDirName } from '../sessions/session-paths.ts'
import { boardSignature, createBoardWatcher } from './watcher.ts'

// The model as is, with handBackPr and parseAgentTranscript watched, so the test can see the
// server uses the model's rule and parses only the transcripts that changed.
vi.mock('@openaflow/model', async (original) => {
  const actual = await original<typeof import('@openaflow/model')>()
  return { ...actual, handBackPr: vi.fn(actual.handBackPr), parseAgentTranscript: vi.fn(actual.parseAgentTranscript) }
})

const platform = process.platform
const caseless = platform === 'win32' || platform === 'darwin'
const FIXTURE = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'model', 'fixtures', 'chess-web')
const NOW = Date.parse('2026-10-18T12:00:00Z')

let root: string
let configFile: string
let portsDir: string
let claudeDir: string

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'openaflow-a1-svc-'))
  configFile = join(root, 'config', 'config.json')
  portsDir = join(root, 'ports')
  claudeDir = join(root, 'claude')
  await mkdir(portsDir)
})

afterEach(async () => {
  await rm(root, { recursive: true, force: true })
})

/** A copy of a model fixture (chess-web by default) at `<root>/repos/<name>`. */
function copyFixture(name = 'chess-web', fixture = 'chess-web'): string {
  const repo = join(root, 'repos', name)
  cpSync(join(dirname(FIXTURE), fixture), repo, { recursive: true })
  return repo
}

/**
 * chess-web with only the plan and the sprint that the transcripts here name, for a test with many builds. A build reads
 * every doc of the repo, one after another, so on a busy machine the docs are most of the test's time.
 */
function smallRepo(name = 'chess-web'): string {
  const repo = join(root, 'repos', name)
  for (const doc of ['README.md', 'plans/sparring-ladder.md', 'sprints/ladder.md']) cpSync(join(FIXTURE, 'pod-docs', doc), join(repo, 'pod-docs', doc))
  return repo
}

async function register(...paths: string[]): Promise<void> {
  await mkdir(dirname(configFile), { recursive: true })
  await writeFile(configFile, JSON.stringify({ version: 1, repos: paths.map((path) => ({ path })) }))
}

async function claim(port: number, repoPath: string, plan: string): Promise<void> {
  await writeFile(join(portsDir, String(port)), `${repoPath} ${plan}\n`)
}

const ts = (min: number) => new Date(NOW - 10 * 60_000 + min * 60_000).toISOString()

const subagentsOf = (repoPath: string) => join(claudeDir, 'projects', projectDirName(repoPath), 'session-1', 'subagents')

async function transcript(repoPath: string, id: string, agentType: string, prompt: string, description = `Build ${id}`): Promise<void> {
  const sub = subagentsOf(repoPath)
  await mkdir(sub, { recursive: true })
  await writeFile(join(sub, `agent-${id}.meta.json`), JSON.stringify({ agentType, description }))
  const lines = [
    { type: 'user', timestamp: ts(0), message: { role: 'user', content: prompt } },
    {
      type: 'assistant',
      timestamp: ts(2),
      message: { id: 'm1', model: 'claude-opus-5-5', usage: { input_tokens: 100, output_tokens: 50 }, content: [] },
    },
  ]
  await writeFile(join(sub, `agent-${id}.jsonl`), lines.map((l) => JSON.stringify(l)).join('\n') + '\n')
}

type FakeGh = GhReader & { refreshed: { repoPath: string; numbers: number[]; branches?: string[]; staging?: string[] }[]; asked: number[] }

function fakeGh(prs: Record<number, PrStatus['state']> = {}, status: GhStatus = 'ok', byBranch: Record<string, PrStatus> = {}): FakeGh {
  const refreshed: FakeGh['refreshed'] = []
  const asked: number[] = []
  return {
    refreshed,
    asked,
    status: () => status,
    checkedAt: () => NOW,
    get(_repoPath, n) {
      asked.push(n)
      const state = prs[n]
      return state ? { number: n, state, checks: 'pass', checkedAt: NOW } : undefined
    },
    getBranch: (_repoPath, branch) => byBranch[branch],
    async refresh(repoPath, numbers, branches = [], staging = []) {
      refreshed.push({
        repoPath,
        numbers: [...numbers],
        ...(branches.length > 0 ? { branches: [...branches] } : {}),
        ...(staging.length > 0 ? { staging: [...staging] } : {}),
      })
      return false
    },
  }
}

function deps(gh: GhReader = fakeGh()): BoardServiceDeps {
  return { configFile, portsDir, claudeDir, transcriptDays: 30, platform, gh, now: () => NOW }
}

/** The deps with an app session in `repoPath` that named these plans and one-off runs. */
function withRuns(repoPath: string, slugs: string[], gh?: GhReader): BoardServiceDeps {
  const record: StoredSession = { marker: '11111111-1111-4111-8111-111111111111', repoPath, sessionId: 'session-1', skill: 'plan', startedAt: NOW - 60 * 60_000, state: 'live', plans: slugs.map((slug) => ({ slug, at: 1 })) }
  // Claude took a prompt an hour ago, and works.
  const hook = (event: string) => JSON.stringify({ v: 1, at: record.startedAt, payload: { hook_event_name: event, session_id: record.sessionId } }) + '\n'
  mkdirSync(join(root, 'hooks'), { recursive: true })
  writeFileSync(join(root, 'hooks', `${record.marker}.jsonl`), hook('SessionStart') + hook('UserPromptSubmit'))
  return { ...deps(gh), hosted: { list: () => [record], hooks: createHookReader(join(root, 'hooks')) } }
}

const ENGINEER_PROMPT = '- **sprint slug:** ladder\n- **slice code:** T1\n- **branch name:** ladder-T1\n'

/** The last two cards of plan ui-polish, as its page shows them: the final PR, and the PR to main. */
function mergeCards(board: model.Board): string[][] {
  const repo = board.repos[0]!
  const { slots } = model.runCards(repo, { repoId: repo.id, repo: repo.name, plan: 'ui-polish', where: '', state: 'needs-you' }, NOW)
  return slots.filter((s) => s.key === 'merge' || s.key === 'main').flatMap((s) => s.cards.map((c) => [c.label, c.state, c.detail]))
}

describe('board service', () => {
  test('builds the board', async () => {
    const repo = copyFixture()
    await register(repo)
    // The claim names the repo with forward slashes and a trailing one, as pod writes it.
    await claim(3100, repo.replaceAll('\\', '/') + '/', 'sparring-ladder')
    await transcript(repo, 'eng1', 'pod:engineer', ENGINEER_PROMPT)
    await transcript(repo, 'other', 'general-purpose', 'not a pod agent')

    const board = await createBoardService(deps()).build()
    const path = normalizeRepoPath(repo, platform)

    expect(board.generatedAt).toBe(NOW)
    expect(board.gh).toBe('ok')
    expect(board.ghCheckedAt).toBe(NOW)
    // The transcript day window, so the page knows which agent starts it can trust.
    expect(board.transcriptDays).toBe(30)
    expect(board.repos).toHaveLength(1)
    const [r] = board.repos
    expect(r).toMatchObject({ id: repoId(path, platform, caseless), name: 'chess-web', path, source: 'both' })
    expect(r!.error).toBeUndefined()
    expect(r!.model.docs.supported).toBe(true)
    expect(r!.model.plans.map((p) => p.slug)).toContain('sparring-ladder')
    expect(r!.agents).toHaveLength(1)
    expect(r!.agents[0]).toMatchObject({ id: 'eng1', type: 'pod:engineer', sprint: 'ladder', slice: 'T1', tokens: 150 })
    expect(r!.claims).toEqual([{ portBase: 3100, repoPath: path, plan: 'sparring-ladder' }])
    expect(r!.prs).toEqual([])
  })

  test('board carries the action log', async () => {
    const entries = [
      { at: NOW - 1, action: 'merge', repoId: 'id-r', repo: 'r', target: 'PR #8', result: 'merged' },
      { at: NOW - 2, action: 'merge', repoId: 'id-r', repo: 'r', target: 'PR #7', result: 'stale', message: 'head now bbbbbbb' },
    ] as const
    let list: model.ActionEntry[] = []
    const withLog = createBoardService({ ...deps(), actions: () => list })
    expect((await withLog.build()).actions).toEqual([])
    list = [...entries]
    // Read on every build, so a new entry is on the next Board.
    expect((await withLog.build()).actions).toEqual(entries)
    expect(await createBoardService(deps()).build()).not.toHaveProperty('actions')
  })

  test('carries auto-continue toggles', async () => {
    let toggles: model.AutoToggle[] = []
    let key = ''
    const withToggles = createBoardService({ ...deps(), autoContinue: () => toggles, blockedOf: (path, run) => (path === key && run === 'fix-scroll' ? 'draft' : undefined) })
    expect((await withToggles.build()).autoContinue).toEqual([])
    const repo = copyFixture()
    await register(repo)
    key = model.repoPathKey({ path: normalizeRepoPath(repo, platform), caseless })
    toggles = [{ path: key, run: 'alpha', lastKey: 'sprint-done:one', answeredKeys: ['answered:alpha:1:x'] }, { path: key, run: 'fix-scroll', lastKey: 'fix-merged:36' }, { path: '/not/on/the/board', run: 'alpha' }]
    // Read on every build, under the repo's id now, with the stop it last sent. A repo that isn't on the Board reads off.
    const id = repoId(repo, platform, caseless)
    expect((await withToggles.build()).autoContinue).toEqual([
      { repoId: id, run: 'alpha', lastKey: 'sprint-done:one', answeredKeys: ['answered:alpha:1:x'] },
      { repoId: id, run: 'fix-scroll', lastKey: 'fix-merged:36', blocked: 'draft' },
    ])
    expect(await createBoardService(deps()).build()).not.toHaveProperty('autoContinue')
  })

  // A toggle saved before keys upper-cased the drive letter reads on through the store, in a caseless folder and in a
  // case-sensitive one (.openaflow/workflows/claude-pod/state/known-issues/drive-letter-case.md).
  test.runIf(platform === 'win32')('a toggle saved with a lower-case drive letter reads on', async (ctx) => {
    const caselessRepo = copyFixture()
    const sensitive = join(root, 'cs')
    await mkdir(sensitive)
    if (spawnSync('fsutil', ['file', 'setCaseSensitiveInfo', sensitive, 'enable'], { windowsHide: true }).status !== 0) ctx.skip()
    const sensitiveRepo = join(sensitive, 'Repo')
    cpSync(FIXTURE, sensitiveRepo, { recursive: true })
    await register(caselessRepo, sensitiveRepo)
    const lowerDrive = (p: string) => p[0]!.toLowerCase() + p.slice(1)
    const toggleFile = join(root, 'config', 'auto-continue.json')
    await writeFile(
      toggleFile,
      JSON.stringify({
        runs: [
          { path: lowerDrive(normalizeRepoPath(caselessRepo, platform).toLowerCase()), run: 'alpha' },
          { path: lowerDrive(normalizeRepoPath(sensitiveRepo, platform)), run: 'alpha' },
        ],
      }),
    )
    const store = createAutoContinueStore({ file: toggleFile })
    const board = await createBoardService({ ...deps(), autoContinue: () => store.list() }).build()
    expect(board.repos.map((r) => r.caseless === true)).toEqual([true, false])
    expect(board.autoContinue).toEqual(board.repos.map((r) => ({ repoId: r.id, run: 'alpha' })))
  })

  test('hosted sessions', async () => {
    const a = copyFixture('a')
    const b = copyFixture('b')
    const missing = join(root, 'repos', 'gone')
    await register(a, b, missing)
    const hooks = join(root, 'config', 'hooks')
    await mkdir(hooks, { recursive: true })
    const M1 = '11111111-1111-4111-8111-111111111111'
    const M2 = '22222222-2222-4222-8222-222222222222'
    const M3 = '33333333-3333-4333-8333-333333333333'
    const M4 = '44444444-4444-4444-8444-444444444444'
    const S = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
    const B2 = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
    const rec = (marker: string, repoPath: string, over: Partial<StoredSession> = {}): StoredSession => ({
      marker,
      repoPath: normalizeRepoPath(repoPath, platform),
      sessionId: S,
      skill: 'plan',
      startedAt: 1000,
      state: 'live',
      pid: 5,
      ...over,
    })
    // Stored newest first here, to show the Board lists them oldest first.
    const sessionsFile = join(root, 'config', 'sessions.json')
    const records = [rec(M1, a, { startedAt: 3000 }), rec(M2, a, { startedAt: 2000, state: 'ended', exitCode: 1, endedAt: 2500 }), rec(M3, '/not/on/the/board'), rec(M4, missing)]
    await writeFile(sessionsFile, JSON.stringify({ v: 1, sessions: records }))
    const row = (at: number, payload: Record<string, unknown>) => JSON.stringify({ v: 1, at, payload })
    await writeFile(
      join(hooks, `${M1}.jsonl`),
      [
        row(1, { hook_event_name: 'SessionStart', session_id: S, source: 'startup' }),
        row(2, { hook_event_name: 'UserPromptSubmit', session_id: S, prompt: 'build the zq-hidden-prompt ladder' }),
        row(3, { hook_event_name: 'SessionStart', session_id: B2, source: 'clear' }),
      ].join('\n') + '\n',
    )
    const store = createSessionStore({ file: sessionsFile, writable: false, now: () => NOW, log: () => {} })
    const service = createBoardService({ ...deps(), hosted: { list: store.list, hooks: createHookReader(hooks) } })
    const board = await service.build()
    const byName = (n: string) => board.repos.find((r) => r.name === n)!
    expect(byName('a').hosted).toEqual([
      { marker: M2, sessionId: S, liveSession: S, sessions: [S], skill: 'plan', startedAt: 2000, state: 'ended', exitCode: 1, endedAt: 2500, hooked: false, prompted: false, resume: 'no conversation' },
      { marker: M1, sessionId: S, liveSession: B2, sessions: [S, B2], skill: 'plan', startedAt: 3000, state: 'live', hooked: true, prompted: true, turn: { state: 'ended', why: 'done', at: 3, atStart: 'clear' } },
    ])
    // A repo with none has no field; a repo whose folder is gone still lists its sessions, so they can be dismissed.
    expect(byName('b')).not.toHaveProperty('hosted')
    expect(byName('gone').error).toBe('repo folder not found')
    expect(byName('gone').hosted?.map((h) => h.marker)).toEqual([M4])
    expect(JSON.stringify(board)).not.toContain('zq-hidden-prompt')
    // No pid on the Board: it is the store's, not the page's.
    expect(JSON.stringify(board)).not.toContain('"pid"')
    // A new hook line is on the next build.
    await appendFile(join(hooks, `${M2}.jsonl`), row(4, { hook_event_name: 'SessionStart', session_id: S, source: 'startup' }) + '\n')
    expect((await service.build()).repos.find((r) => r.name === 'a')!.hosted![0]!.hooked).toBe(true)
    // A send that went wrong is on the repo of its session only, and leaves the Board with it.
    let troubles: model.SendTrouble[] = [{ run: 'alpha', marker: M1, at: NOW, word: 'continue', outcome: 'left' }]
    const sends = createBoardService({ ...deps(), hosted: { list: store.list, hooks: createHookReader(hooks) }, sendTroubles: async () => troubles })
    expect((await sends.build()).repos.map((r) => [r.name, r.sendTrouble])).toEqual([['a', troubles], ['b', undefined], ['gone', undefined]])
    troubles = []
    expect((await sends.build()).repos.some((r) => 'sendTrouble' in r)).toBe(false)
    // With no store, no repo has the field.
    expect((await createBoardService(deps()).build()).repos.every((r) => !('hosted' in r))).toBe(true)
  })

  test('board workflow', async () => {
    const a = copyFixture('a')
    await register(a)
    const bundle = { source: 'claude-pod' as const, version: '0.11.10', dir: '/opt/w/claude-pod', template: '/opt/w/claude-pod/t' }
    let current: typeof bundle | undefined = bundle
    const service = createBoardService({ ...deps(), workflow: () => current })
    // The bundle's source and version only: never its folders.
    const board = await service.build()
    expect(board.workflow).toEqual({ source: 'claude-pod', version: '0.11.10' })
    expect(JSON.stringify(board)).not.toContain('/opt/w')
    // No bundle: no field. Read at each build.
    current = undefined
    expect(await service.build()).not.toHaveProperty('workflow')
    // No dep: no field.
    expect(await createBoardService(deps()).build()).not.toHaveProperty('workflow')
  })

  describe('sideload', () => {
    const M1 = '11111111-1111-4111-8111-111111111111'
    const M2 = '22222222-2222-4222-8222-222222222222'
    const M3 = '33333333-3333-4333-8333-333333333333'
    const S = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
    const ENDED = { state: 'ended', exitCode: 1, endedAt: 2500 } as const
    let a: string
    let hooks: string
    let sessionsFile: string
    const rec = (marker: string, over: Partial<StoredSession> = {}): StoredSession => ({
      marker,
      repoPath: normalizeRepoPath(a, platform),
      sessionId: S,
      skill: 'plan',
      startedAt: 1000,
      state: 'live',
      pid: 5,
      ...over,
    })
    const hookLine = (marker: string, event: string) =>
      appendFile(join(hooks, `${marker}.jsonl`), JSON.stringify({ v: 1, at: 1, payload: { hook_event_name: event, session_id: S, source: 'startup' } }) + '\n')
    /** The managed settings file the real reader reads: `text`, or none. */
    const managed = async (text: string | undefined) => {
      const file = join(root, 'managed-settings.json')
      await rm(file, { recursive: true, force: true })
      if (text !== undefined) await writeFile(file, text)
      return () => blocksSideload(file)
    }
    const ON = JSON.stringify({ disableSideloadFlags: true })
    /** A service over `records`, with a managed settings reader (the real one over a file that turns sideloading off by default), and a count of its reads. */
    const serviceOf = async (records: StoredSession[], read?: () => Promise<boolean>) => {
      const blocks = read ?? (await managed(ON))
      await writeFile(sessionsFile, JSON.stringify({ v: 1, sessions: records }))
      const store = createSessionStore({ file: sessionsFile, writable: false, now: () => NOW, log: () => {} })
      const reads = { n: 0 }
      const service = createBoardService({
        ...deps(),
        hosted: { list: store.list, hooks: createHookReader(hooks) },
        sideload: () => {
          reads.n++
          return blocks()
        },
      })
      const hosted = async () => (await service.build()).repos.find((r) => r.name === 'a')!.hosted!
      return { service, reads, hosted }
    }

    beforeEach(async () => {
      a = smallRepo('a')
      await register(a)
      hooks = join(root, 'config', 'hooks')
      sessionsFile = join(root, 'config', 'sessions.json')
      await mkdir(hooks, { recursive: true })
    })

    test('sideload blocked', async () => {
      // Two ended sessions that never hooked or prompted: both blocked, from one read.
      const s = await serviceOf([rec(M1, { ...ENDED }), rec(M2, { ...ENDED, startedAt: 2000 })])
      const hosted = await s.hosted()
      expect(hosted.map((h) => [h.marker, h.blocked])).toEqual([
        [M1, 'sideload'],
        [M2, 'sideload'],
      ])
      expect(s.reads.n).toBe(1)
      // Read again at each build: a fixed file clears it.
      await managed(JSON.stringify({ disableSideloadFlags: false }))
      expect((await s.hosted()).map((h) => h.blocked)).toEqual([undefined, undefined])
      expect(s.reads.n).toBe(2)
    })

    test('sideload edges', async () => {
      // A missing, invalid, or false setting: no blocked.
      for (const text of [undefined, '{', 'null', JSON.stringify({ disableSideloadFlags: false }), JSON.stringify({ disableSideloadFlags: 'true' })]) {
        const no = await serviceOf([rec(M1, { ...ENDED })], await managed(text))
        expect((await no.hosted())[0], String(text)).not.toHaveProperty('blocked')
        expect(no.reads.n, String(text)).toBe(1)
      }
      // A reader that throws counts as no.
      const throws = await serviceOf([rec(M1, { ...ENDED })], async () => Promise.reject(new Error('EACCES')))
      expect((await throws.hosted())[0]).not.toHaveProperty('blocked')

      // A live, starting, or stopped session, or an ended one that hooked or prompted: no blocked, and no read.
      await hookLine(M2, 'SessionStart')
      await hookLine(M3, 'UserPromptSubmit')
      const none = await serviceOf([
        rec('44444444-4444-4444-8444-444444444444'),
        rec('55555555-5555-4555-8555-555555555555', { state: 'starting' }),
        rec('66666666-6666-4666-8666-666666666666', { state: 'stopped', stopReason: 'app closed' }),
        rec(M2, { ...ENDED }),
        rec(M3, { ...ENDED }),
      ])
      const hosted = await none.hosted()
      expect(hosted).toHaveLength(5)
      for (const h of hosted) expect(h, h.marker).not.toHaveProperty('blocked')
      expect(none.reads.n).toBe(0)

      // With one that qualifies among them: only that one, from one read.
      const mixed = await serviceOf([rec(M1, { ...ENDED }), rec(M2, { ...ENDED }), rec(M3, { ...ENDED, startedAt: 3000 })])
      expect((await mixed.hosted()).map((h) => [h.marker, h.blocked])).toEqual([
        [M1, 'sideload'],
        [M2, undefined],
        [M3, undefined],
      ])
      expect(mixed.reads.n).toBe(1)

      // No sessions, or no dep: no read and no field.
      const empty = await serviceOf([])
      await empty.service.build()
      expect(empty.reads.n).toBe(0)
      await writeFile(sessionsFile, JSON.stringify({ v: 1, sessions: [rec(M1, { ...ENDED })] }))
      const store = createSessionStore({ file: sessionsFile, writable: false, now: () => NOW, log: () => {} })
      const plain = await createBoardService({ ...deps(), hosted: { list: store.list, hooks: createHookReader(hooks) } }).build()
      expect(plain.repos[0]!.hosted![0]).not.toHaveProperty('blocked')
    })
  })

  test('resume check', async () => {
    const a = copyFixture('a')
    const b = copyFixture('b')
    const gone = join(root, 'repos', 'gone')
    await register(a, b, gone)
    const hooks = join(root, 'config', 'hooks')
    await mkdir(hooks, { recursive: true })
    const id = (n: number, c: string) => `${String(n).repeat(8)}-${c.repeat(4)}-4${c.repeat(3)}-8${c.repeat(3)}-${c.repeat(12)}`
    const nine = (c: string) => [1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => id(n, c)) as [string, string, string, string, string, string, string, string, string]
    const [S1, L1, S2, L2, S3, S4, S5, S6, S7] = nine('a')
    const [R1, R2, R3, R4, R5, R6, R7, R8, R9] = nine('c')
    const conversation = async (repo: string, session: string) => {
      const dir = join(claudeDir, 'projects', projectDirName(repo))
      await mkdir(dir, { recursive: true })
      await writeFile(join(dir, `${session}.jsonl`), '{}\n')
    }
    const rec = (marker: string, repoPath: string, sessionId: string, state: StoredSession['state'], over: Partial<StoredSession> = {}): StoredSession => ({
      marker,
      repoPath: normalizeRepoPath(repoPath, platform),
      sessionId,
      skill: 'plan',
      startedAt: 1000,
      state,
      ...over,
    })
    const startLine = (session: string) => JSON.stringify({ v: 1, at: 1, payload: { hook_event_name: 'SessionStart', session_id: session, source: 'clear' } }) + '\n'
    // R1: its live session is L1 (from the hook file), and L1's conversation is there: ok.
    await writeFile(join(hooks, `${R1}.jsonl`), startLine(L1))
    await conversation(a, L1)
    // R2: its start id has a conversation, but its live session L2 has none: no conversation.
    await writeFile(join(hooks, `${R2}.jsonl`), startLine(L2))
    await conversation(a, S2)
    // R3: the repo folder is gone, though its conversation is there and an open record holds it: no folder first.
    await conversation(gone, S3)
    // R4: an open record in another repo holds S4 through its hook file: in use.
    await conversation(a, S4)
    await writeFile(join(hooks, `${R5}.jsonl`), startLine(S4))
    // R6: a starting record off the Board starts with S6 (a Resume of it): in use.
    await conversation(a, S6)
    // R8: an ended record holding S7 doesn't make R9 in use.
    await conversation(b, S7)
    const records = [
      rec(R1, a, S1, 'ended', { exitCode: 0 }),
      rec(R2, a, S2, 'stopped', { stopReason: 'app closed' }),
      rec(R3, gone, S3, 'ended'),
      rec(R4, a, S4, 'stopped', { stopReason: 'terminals restarted' }),
      rec(R5, b, S5, 'live', { pid: 7 }),
      rec(R6, a, S6, 'ended'),
      rec(R7, '/not/on/the/board', S6, 'starting', { resumedFrom: R6 }),
      rec(R8, b, S7, 'ended'),
      rec(R9, b, S7, 'ended', { startedAt: 2000 }),
      rec(id(1, 'd'), gone, S3, 'live', { pid: 8 }),
    ]
    const sessionsFile = join(root, 'config', 'sessions.json')
    await writeFile(sessionsFile, JSON.stringify({ v: 1, sessions: records }))
    const store = createSessionStore({ file: sessionsFile, writable: false, now: () => NOW, log: () => {} })
    const board = await createBoardService({ ...deps(), hosted: { list: store.list, hooks: createHookReader(hooks) } }).build()
    const resumeOf = Object.fromEntries(board.repos.flatMap((r) => r.hosted ?? []).map((h) => [h.marker, h.resume]))
    expect(resumeOf).toEqual({
      [R1]: 'ok',
      [R2]: 'no conversation',
      [R3]: 'no folder',
      [R4]: 'in use',
      [R5]: undefined,
      [R6]: 'in use',
      [R8]: 'ok',
      [R9]: 'ok',
      [id(1, 'd')]: undefined,
    })
    // Only ended and stopped sessions carry the field.
    for (const h of board.repos.flatMap((r) => r.hosted ?? [])) expect('resume' in h).toBe(h.state === 'ended' || h.state === 'stopped')
  })

  test("an agent of an app session carries what the session's hook lines say of it", async () => {
    const repo = smallRepo()
    await register(repo)
    for (const id of ['a1', 'a2', 'a3']) await transcript(repo, id, 'pod:engineer', 'Sprint slug: ladder')
    const hooks = join(root, 'config', 'hooks')
    await mkdir(hooks, { recursive: true })
    const M1 = '11111111-1111-4111-8111-111111111111'
    const agent = (id: string) => ({ id, type: 'subagent', status: 'running', description: 'd', agent_type: 'pod:engineer' })
    const line = (at: number, payload: Record<string, unknown>) => JSON.stringify({ v: 1, at, payload: { session_id: 'session-1', ...payload } })
    const wrote = Date.parse(ts(2))
    const stop = (at: number, ...tasks: unknown[]) => line(at, { hook_event_name: 'Stop', background_tasks: tasks, session_crons: [] })
    const lines = [line(1, { hook_event_name: 'SessionStart', source: 'startup' }), stop(wrote - 1000, agent('a1'), agent('a2')), stop(wrote + 5000, agent('a2'))]
    await writeFile(join(hooks, `${M1}.jsonl`), lines.join('\n') + '\n')
    const record: StoredSession = { marker: M1, repoPath: repo, sessionId: '22222222-2222-4222-8222-222222222222', skill: 'plain', startedAt: 1, state: 'live' }
    const work = async (over: Partial<StoredSession> = {}) => {
      const board = await createBoardService({ ...deps(), hosted: { list: () => [{ ...record, ...over }], hooks: createHookReader(hooks) } }).build()
      expect(board.repos[0]!.agents.every((a) => a.work === 'over' || a.overAt === undefined)).toBe(true)
      overAt = board.repos[0]!.agents[0]!.overAt
      return board.repos[0]!.agents.map((a) => [a.id, a.work])
    }
    /** Since when `a1` is known to run no more. */
    let overAt: number | undefined
    expect(await work()).toEqual([['a1', 'over'], ['a2', 'on'], ['a3', undefined]])
    expect(overAt).toBe(wrote + 5000)
    // Its session closed, or a newer program has it: the program that ran the agent is gone. One that wrote since runs elsewhere.
    const all = (w: string | undefined) => ['a1', 'a2', 'a3'].map((id) => [id, w])
    expect(await work({ state: 'stopped', stopReason: 'app closed' })).toEqual(all('over'))
    expect(overAt).toBeUndefined()
    expect(await work({ state: 'ended', endedAt: wrote + 1 })).toEqual(all('over'))
    expect(overAt).toBe(wrote + 1)
    expect(await work({ startedAt: wrote + 60_000 })).toEqual(all('over'))
    expect(overAt).toBe(wrote + 60_000)
    expect(await work({ state: 'ended', endedAt: wrote - 60_000 })).toEqual(all(undefined))
  })

  test("without saved runs, a run shows while a session that named it is there", async () => {
    const a = copyFixture('a')
    await register(a)
    // The engineer ran in `session-1`, which no app session holds: only the plan file it wrote names the run.
    await transcript(a, 'eng1', 'pod:engineer', ENGINEER_PROMPT)
    const hooks = join(root, 'config', 'hooks')
    await mkdir(hooks, { recursive: true })
    const id = (n: number) => `${n}${'1'.repeat(7)}-1111-4111-8111-111111111111`
    const start = async (n: number) => {
      const session = `${n}${'a'.repeat(7)}-aaaa-4aaa-8aaa-aaaaaaaaaaaa`
      const rows = [
        { hook_event_name: 'SessionStart', session_id: session, source: 'startup' },
        { hook_event_name: 'UserPromptSubmit', session_id: session, prompt: '/pod:autopilot sparring-ladder' },
      ]
      await writeFile(join(hooks, `${id(n)}.jsonl`), rows.map((payload, i) => JSON.stringify({ v: 1, at: NOW - 1000 + i, payload })).join('\n') + '\n')
      await store.add({ marker: id(n), repoPath: normalizeRepoPath(a, platform), sessionId: session, skill: 'plan', startedAt: NOW - 1000, state: 'live' })
    }
    const store = createSessionStore({ file: join(root, 'config', 'sessions.json'), writable: true, now: () => NOW, log: () => {} })
    const service = createBoardService({ ...deps(), hosted: { list: store.list, hooks: createHookReader(hooks) } })
    const runs = async () => model.listRuns(await service.build(), NOW).map((r) => r.plan)
    expect(await runs()).toEqual([undefined])
    await start(1)
    await start(2)
    expect(await runs()).toEqual(['sparring-ladder'])
    // Another app session of the same run keeps it.
    await store.remove(id(1))
    expect(await runs()).toEqual(['sparring-ladder'])
    await store.remove(id(2))
    expect(await runs()).toEqual([undefined])
  })

  describe('saved runs', () => {
    const id = (n: number) => `${n}${'1'.repeat(7)}-1111-4111-8111-111111111111`
    const conversation = (n: number) => `${n}${'a'.repeat(7)}-aaaa-4aaa-8aaa-aaaaaaaaaaaa`
    /** The files that the version before leaves: sessions and hook lines in every kind of repo, and no saved runs. */
    async function oldFiles() {
      const [a, b, gone] = [smallRepo('a'), join(root, 'repos', 'b'), join(root, 'repos', 'gone')]
      await mkdir(b)
      await register(a, b, gone)
      await claim(3100, a, 'task-quick')
      // Cleaned up: every sprint is done and its branch is gone. Only the claims still list it and the task.
      await writeFile(join(a, 'pod-docs', 'plans', 'old-plan.md'), '# Plan: Old plan\n\n_Generated: 2026-10-01 · Status: active_\n\n## Sprint sequence\n\n| Sprint | Goal | Status | Depends on |\n|---|---|---|---|\n| past | g | done | — |\n')
      await claim(3200, a, 'old-plan')
      await mkdir(join(a, '.git', 'refs', 'heads'), { recursive: true })
      const configDir = dirname(configFile)
      await mkdir(join(configDir, 'hooks'), { recursive: true })
      const rec = (n: number, repo: string, state: StoredSession['state']): StoredSession => ({
        marker: id(n),
        repoPath: normalizeRepoPath(repo, platform),
        sessionId: conversation(n),
        skill: n === 2 ? 'plain' : 'plan',
        startedAt: NOW - 10_000 + n,
        state,
      })
      const records = [rec(1, a, 'ended'), rec(2, a, 'live'), rec(3, a, 'ended'), rec(4, b, 'live'), rec(5, b, 'live'), rec(6, b, 'ended'), rec(7, gone, 'ended')]
      await writeFile(join(configDir, 'sessions.json'), JSON.stringify({ v: 1, sessions: records }))
      const rows = [
        { hook_event_name: 'SessionStart', session_id: conversation(1), source: 'startup' },
        { hook_event_name: 'UserPromptSubmit', session_id: conversation(1), prompt: '/pod:autopilot sparring-ladder' },
        { hook_event_name: 'UserPromptSubmit', session_id: conversation(1), prompt: '/pod:code task-quick' },
        { hook_event_name: 'UserPromptSubmit', session_id: conversation(1), prompt: '/pod:code old-plan' },
      ]
      await writeFile(join(configDir, 'hooks', `${id(1)}.jsonl`), rows.map((payload, i) => JSON.stringify({ v: 1, at: NOW - 5000 + i, payload })).join('\n') + '\n')
      const store = createSessionStore({ file: join(configDir, 'sessions.json'), writable: true, now: () => NOW, log: () => {} })
      const hosted = { list: store.list, hooks: createHookReader(join(configDir, 'hooks')) }
      const openKeeper = async () =>
        createRunKeeper({ store: await openRunStore({ configDir, writable: true, log: () => {} }), writable: true, platform, claudeDir, titles: createTitleReader(), work: model.podWork })
      return { store, hosted, openKeeper, rec, a, configDir }
    }
    /** The runs of the list in the repo, and the session that the repo's page shows. */
    const shownOn = (r: model.BoardRepo) => ({
      refs: model.listRuns({ generatedAt: NOW, gh: 'ok', repos: [r] }, NOW).flatMap((x) => x.plan ?? []).sort(),
      page: model.shownSession(model.rowSessions(r, undefined, NOW))?.marker,
    })

    const rowsOf = (b: Board) => b.repos.map((r) => (r.saved ?? []).map((s) => [s.ref ?? s.kind, s.sessions]))

    test('the first start with saved runs', async () => {
      const { store, hosted, openKeeper, rec, a, configDir } = await oldFiles()
      const today = await createBoardService({ ...deps(), hosted }).build()
      expect(today.repos.map(shownOn)).toEqual([
        { refs: ['sparring-ladder'], page: id(2) },
        { refs: [], page: id(5) },
        { refs: [], page: id(7) },
      ])

      // A config file that can't be read at that moment: no repo is on the Board, and the first start isn't over.
      const config = await readFile(configFile, 'utf8')
      for (const port of ['3100', '3200']) await rm(join(portsDir, port))
      await writeFile(configFile, '{ half')
      let keeper = await openKeeper()
      const half = await createBoardService({ ...deps(), hosted, runs: keeper }).build()
      expect([half.configError, half.repos, half.archive]).toEqual(['config unreadable', [], []])
      await writeFile(configFile, config)
      await claim(3100, a, 'task-quick')
      await claim(3200, a, 'old-plan')

      const board = await createBoardService({ ...deps(), hosted, runs: keeper }).build()
      // Nothing that showed is gone, also what only a port claim listed. Session 3 and 6 didn't show.
      expect(board.repos.map(({ saved: _, refs: _refs, ...r }) => r)).toEqual(today.repos)
      expect(board.repos.map(shownOn).map((r) => r.refs)).toEqual([['old-plan', 'sparring-ladder', 'task-quick'], [], []])
      expect(rowsOf(board)).toEqual([
        [['talk', [id(2)]], ['sparring-ladder', [id(1)]], ['task-quick', [id(1)]], ['old-plan', [id(1)]]],
        [['work', [id(4)]], ['work', [id(5)]]],
        [['work', [id(7)]]],
      ])
      expect(board.archive).toEqual([])
      expect(board).not.toHaveProperty('runStore')
      await keeper.close()

      // A second start adds none, also not for a session that is new since then, and with the claims gone.
      keeper = await openKeeper()
      await store.add(rec(8, a, 'live'))
      for (const port of ['3100', '3200']) await rm(join(portsDir, port))
      const again = await createBoardService({ ...deps(), hosted, runs: keeper }).build()
      expect(again.repos.map((r) => r.saved)).toEqual(board.repos.map((r) => r.saved))
      expect(shownOn(again.repos[0]!).refs).toEqual(['old-plan', 'sparring-ladder', 'task-quick'])
      await keeper.close()

      // The file of the version with saved runs: it has two runs that no list showed any more, and no word of an end.
      const run = (n: number, more: object) => ({ id: `${n}${'0'.repeat(7)}-0000-4000-8000-000000000000`, repoPath: normalizeRepoPath(a, platform), kind: 'work' as const, startedAt: n, ...more })
      const old = await openRunStore({ configDir, writable: true, log: () => {} })
      const gone = { ...run(6, { sessions: [id(9)], name: 'dismissed there' }), repoPath: join(root, 'removed') }
      await old.apply([run(3, { sessions: [id(9)], ref: 'task-past' }), run(4, { sessions: [id(9)], name: 'dismissed' }), gone, run(5, { sessions: [id(3)] })].map((r) => ({ do: 'add' as const, run: r as never })))
      await old.close()
      const db = new DatabaseSync(join(configDir, 'runs.db'))
      db.exec('DROP TABLE run_ends; DROP TABLE first_start')
      db.close()
      const reader = createRunKeeper({ store: await openRunStore({ configDir, writable: false, log: () => {} }), writable: false, platform, claudeDir, titles: createTitleReader(), work: model.podWork })
      const read = await createBoardService({ ...deps(), hosted, runs: reader }).build()
      expect([shownOn(read.repos[0]!).refs, read.archive]).toEqual([['old-plan', 'sparring-ladder', 'task-past', 'task-quick'], []])
      await reader.close()
      for (const start of ['first', 'second']) {
        keeper = await openKeeper()
        const next = await createBoardService({ ...deps(), hosted, runs: keeper }).build()
        expect(rowsOf(next)[0], start).toEqual([['task-past', [id(9)]], ['work', [id(3)]], rowsOf(board)[0]![0], ['work', [id(8)]], ...rowsOf(board)[0]!.slice(1)])
        expect(shownOn(next.repos[0]!).refs).toEqual(['old-plan', 'sparring-ladder', 'task-past', 'task-quick'])
        // What was dismissed is in the Archive, also from a repo that isn't on the Board. Nothing is left to bring back.
        expect(next.archive!.map(({ id: _, ...r }) => r).sort((x, y) => (x.name < y.name ? -1 : 1))).toEqual([
          { repo: 'a', name: 'dismissed', about: 'Session', endedAt: NOW, by: 'user' },
          { repo: 'removed', name: 'dismissed there', about: 'Session', endedAt: NOW, by: 'user' },
        ])
        await keeper.close()
      }
    })

    test('the first start with a session list that cannot be read', async () => {
      const { store, openKeeper, rec, a, configDir } = await oldFiles()
      const file = join(configDir, 'sessions.json')
      const good = await readFile(file, 'utf8')
      // A talk whose session is there, and one that was dismissed before.
      const old = await openRunStore({ configDir, writable: true, log: () => {} })
      const talk = (n: number, name: string) => ({ do: 'add' as const, run: { id: `${n}${'0'.repeat(7)}-0000-4000-8000-000000000000`, repoPath: normalizeRepoPath(a, platform), kind: 'talk' as const, startedAt: n, sessions: [id(n)], name } })
      await old.apply([talk(2, 'why is it slow'), talk(9, 'dismissed')])
      await old.close()
      /** The app starts, and makes two Boards. */
      const start = async (during?: (s: typeof store) => Promise<void>) => {
        const sessions = createSessionStore({ file, writable: true, now: () => NOW, log: () => {} })
        const keeper = await openKeeper()
        const hosted = { list: sessions.list, gap: sessions.gap, hooks: createHookReader(join(configDir, 'hooks')) }
        const service = createBoardService({ ...deps(), hosted, runs: keeper })
        await service.build()
        await during?.(sessions)
        const board = await service.build()
        await keeper.close()
        return { talks: (board.repos[0]!.saved ?? []).flatMap((r) => r.name ?? []), archive: board.archive!.map((r) => r.name) }
      }
      const both = { talks: ['why is it slow', 'dismissed'], archive: [] }
      await writeFile(file, good.slice(0, good.length / 2))
      expect(await start()).toEqual(both)
      // It can be read again: only now the first start is over.
      await writeFile(file, good)
      expect(await start()).toEqual({ talks: ['why is it slow'], archive: ['dismissed'] })

      // A new session writes the list anew, without the ones that could not be read. They are still not dismissed ones.
      await rm(join(configDir, 'runs.db'))
      const again = await openRunStore({ configDir, writable: true, log: () => {} })
      await again.apply([talk(2, 'why is it slow'), talk(9, 'dismissed')])
      await again.close()
      await writeFile(file, '{ half')
      expect(await start(async (sessions) => sessions.add(rec(8, a, 'live')))).toEqual(both)
      const next = await start()
      expect(next).toEqual(both)
      expect(JSON.parse(await readFile(file, 'utf8')).sessions).toHaveLength(1)
      // That start was whole, and is over.
      const db = new DatabaseSync(join(configDir, 'runs.db'), { readOnly: true })
      expect(db.prepare('SELECT done FROM first_start').all()).toHaveLength(1)
      db.close()
    })

    test('a run finishes', async () => {
      const { hosted, openKeeper, a } = await oldFiles()
      const branch = join(a, '.git', 'refs', 'heads', 'task-quick')
      await writeFile(branch, `${'a'.repeat(40)}\n`)
      const byBranch: Record<string, PrStatus> = {}
      const gh = fakeGh({}, 'ok', byBranch)
      const keeper = await openKeeper()
      const service = createBoardService({ ...deps(gh), hosted, runs: keeper })
      await service.build()
      // From here on, no port claim says that a run is there.
      for (const port of ['3100', '3200']) await rm(join(portsDir, port))
      const step = async () => {
        gh.refreshed.length = 0
        const board = await service.build()
        await service.refreshGh(board)
        const { finishedAt, left, pr } = board.repos[0]!.saved!.find((r) => r.ref === 'task-quick')!
        return { asked: gh.refreshed[0]!.branches?.includes('task-quick'), finishedAt, left, pr }
      }
      const open = { asked: true, finishedAt: undefined, left: undefined, pr: undefined }
      expect(await step()).toEqual(open)
      const pr: PrStatus = { number: 7, url: 'https://github.com/o/r/pull/7', state: 'merged', checks: 'pass', checkedAt: NOW, branch: 'task-quick', mergedAt: NOW - 1000 }
      byBranch['task-quick'] = pr
      expect(await step()).toEqual(open)
      // The branch goes before gh says that the PR merged: gh is still asked, and the run stays.
      delete byBranch['task-quick']
      await rm(branch)
      expect(await step()).toEqual(open)
      byBranch['task-quick'] = pr
      const done = { asked: true, finishedAt: NOW, left: undefined, pr: { number: 7, url: pr.url } }
      expect(await step()).toEqual(done)
      // It is never taken back.
      delete byBranch['task-quick']
      await writeFile(branch, `${'a'.repeat(40)}\n`)
      expect(await step()).toEqual(done)

      // A plan whose file is gone: gh is asked by its branch, and the branch is still read.
      await writeFile(join(a, '.git', 'refs', 'heads', 'old-plan'), `${'a'.repeat(40)}\n`)
      await rm(join(a, 'pod-docs', 'plans', 'old-plan.md'))
      byBranch['old-plan'] = { ...pr, number: 8, branch: 'old-plan' }
      gh.refreshed.length = 0
      const board = await service.build()
      await service.refreshGh(board)
      expect(gh.refreshed[0]!.branches).toContain('old-plan')
      expect(board.repos[0]!.saved!.find((r) => r.ref === 'old-plan')).not.toHaveProperty('finishedAt')
      await keeper.close()
    })

    test.each([
      ['its PR is the one of the run', false],
      ['a PR of the first branch that gh tells of while the Board is made keeps them apart', true],
    ])('the work moves to another branch: gh is asked about it, and %s', async (_what, isTwo) => {
      const a = smallRepo('a')
      await register(a)
      const heads = join(a, '.git', 'refs', 'heads')
      await mkdir(heads, { recursive: true })
      const has = (branch: string) => writeFile(join(heads, branch), `${'a'.repeat(40)}\n`)
      const configDir = dirname(configFile)
      await mkdir(join(configDir, 'hooks'))
      const record: StoredSession = { marker: id(1), repoPath: normalizeRepoPath(a, platform), sessionId: 'session-1', skill: 'task', startedAt: NOW - 20 * 60_000, state: 'live' }
      const lines = [['SessionStart', {}], ['UserPromptSubmit', { prompt: '/pod:task a clock' }]] as const
      await writeFile(join(configDir, 'hooks', `${id(1)}.jsonl`), lines.map(([hook_event_name, more]) => JSON.stringify({ v: 1, at: record.startedAt, payload: { hook_event_name, session_id: 'session-1', ...more } })).join('\n') + '\n')
      const agent = async (name: string, type: string, branch: string, min: number) => {
        await transcript(a, name, type, type === 'pod:engineer' ? `- **branch name:** ${branch}\n` : `- **kind:** task\n- **branch:** ${branch}\n`)
        const rows = [{ type: 'user', timestamp: ts(min), message: { role: 'user', content: type === 'pod:engineer' ? `- **branch name:** ${branch}\n` : `- **kind:** task\n- **branch:** ${branch}\n` } }, { type: 'assistant', timestamp: ts(min + 1), message: { id: name, stop_reason: 'end_turn', content: [] } }]
        await writeFile(join(subagentsOf(a), `agent-${name}.jsonl`), rows.map((row) => JSON.stringify(row)).join('\n') + '\n')
      }
      // gh says nothing of a PR on the first branch, and its answer is from before the work went to the second one.
      let now = NOW - 9 * 60_000
      const asked: string[] = []
      const exec: GhExec = async (args) => {
        const head = args[args.indexOf('--head') + 1]!
        if (args[0] !== 'auth') asked.push(head)
        const pr = { number: 7, state: 'OPEN', headRefName: 'task-clock-2', createdAt: ts(4) }
        const first = isTwo && now === NOW ? [{ ...pr, number: 6, headRefName: 'task-clock', createdAt: ts(1) }] : []
        return { status: 'ok', stdout: JSON.stringify(head === 'task-clock-2' ? [pr] : first) }
      }
      const gh = createGhReader({ exec, now: () => now })
      const open = async () => createRunKeeper({ store: await openRunStore({ configDir, writable: true, log: () => {} }), writable: true, platform, claudeDir, titles: createTitleReader(), work: model.podWork })
      let keeper = await open()
      const hosted = { list: () => [record], hooks: createHookReader(join(configDir, 'hooks')) }
      let last: Board | undefined
      /** A Board, and then the answers of gh, or `between`: they come after the Board read those of before. */
      const step = async (between = false) => {
        const service = createBoardService({ ...deps(gh), hosted, runs: keeper })
        const sync: typeof keeper.sync = async (...args) => {
          await service.refreshGh(last!)
          return keeper.sync(...args)
        }
        const board = await (between ? createBoardService({ ...deps(gh), hosted, runs: { ...keeper, sync } }) : service).build()
        if (!between) await service.refreshGh(board)
        last = board
        const repo = board.repos[0]!
        return { runs: repo.saved!.map((x) => [x.ref, x.branches]), rows: model.listRuns(board, NOW).filter((x) => x.plan?.startsWith('task-')).map((x) => x.plan), pr: model.fixPr(repo, 'task-clock')?.number, branches: repo.branches }
      }
      await has('task-clock')
      await agent('one', 'pod:engineer', 'task-clock', 0)
      expect(await step()).toMatchObject({ runs: [['task-clock', undefined]], pr: undefined })
      await has('task-clock-2')
      await agent('two', 'pod:engineer', 'task-clock-2', 2)
      await agent('rev', 'pod:reviewer', 'task-clock-2', 5)
      expect(await step()).toMatchObject({ runs: [['task-clock', undefined]], rows: ['task-clock'] })
      expect(asked).toContain('task-clock-2')
      now = NOW
      expect(await step(isTwo)).toMatchObject({ runs: [['task-clock', undefined]], rows: ['task-clock'] })
      if (isTwo) {
        expect(await step()).toMatchObject({ runs: [['task-clock', undefined], ['task-clock-2', undefined]], pr: 6 })
        return keeper.close()
      }
      const attached = { runs: [['task-clock', ['task-clock-2']]], rows: ['task-clock'], pr: 7, branches: ['task-clock', 'task-clock-2'] }
      expect(await step()).toEqual(attached)
      // No transcript names the branch any more, and the server started again.
      await keeper.close()
      await rm(subagentsOf(a), { recursive: true })
      keeper = await open()
      expect(await step()).toEqual(attached)
      await keeper.close()
    })

    test('an archived run leaves the Board with its closed session, whose hook file is not read', async () => {
      const { hosted, openKeeper } = await oldFiles()
      const keeper = await openKeeper()
      const read = vi.fn(hosted.hooks.read)
      const byBranch: Record<string, PrStatus> = { 'task-quick': { number: 7, state: 'merged', checks: 'pass', checkedAt: NOW, branch: 'task-quick', mergedAt: NOW - 1000 } }
      const gh = fakeGh({}, 'ok', byBranch)
      const service = createBoardService({ ...deps(gh), hosted: { ...hosted, hooks: { read } }, runs: keeper })
      let board = await service.build()
      const markers = () => board.repos[0]!.hosted!.map((h) => h.marker)
      for (const [i, run] of board.repos[0]!.saved!.filter((r) => r.ref !== undefined).entries()) {
        expect(await keeper.archive(board.repos[0]!, run.id, 'user', NOW + i)).toBe('archived')
        board = await service.build()
        // It stays as long as a live run has it.
        expect(markers().includes(id(1))).toBe(i < 2)
      }
      expect(shownOn(board.repos[0]!)).toEqual({ refs: [], page: id(3) })
      expect(board.archive!.map((r) => r.name)).toHaveLength(3)
      read.mockClear()
      await service.build()
      expect(read).not.toHaveBeenCalledWith(id(1))
      expect(read).toHaveBeenCalledWith(id(2))

      // The name again, for new work: gh is asked about the branch as one that is used again, or its new PR never shows.
      await appendFile(join(root, 'config', 'hooks', `${id(2)}.jsonl`), [
        { hook_event_name: 'SessionStart', session_id: conversation(2), source: 'startup' },
        { hook_event_name: 'UserPromptSubmit', session_id: conversation(2), prompt: '/pod:code task-quick' },
      ].map((payload, i) => JSON.stringify({ v: 1, at: NOW + 1000 + i, payload })).join('\n') + '\n')
      await writeFile(join(root, 'repos', 'a', '.git', 'refs', 'heads', 'task-quick'), `${'a'.repeat(40)}\n`)
      await claim(3300, join(root, 'repos', 'a'), 'task-quick')
      board = await service.build()
      expect(shownOn(board.repos[0]!).refs).toEqual(['task-quick'])
      expect(board.repos[0]!.prs).toEqual([])
      gh.refreshed.length = 0
      await service.refreshGh(board)
      expect(gh.refreshed[0]).toMatchObject({ staging: ['task-quick'] })
      await keeper.close()
    })

    test('a broken run store hides nothing', async () => {
      const { hosted, openKeeper, a } = await oldFiles()
      // The task merged 8 days ago, and its branch is still there. The old plan was cleaned up.
      await writeFile(join(a, '.git', 'refs', 'heads', 'task-quick'), `${'a'.repeat(40)}\n`)
      const gh = () => fakeGh({}, 'ok', { 'task-quick': { number: 7, state: 'merged', checks: 'pass', checkedAt: NOW, branch: 'task-quick', mergedAt: NOW - 8 * 24 * 60 * 60_000 } })
      const today = await createBoardService({ ...deps(gh()), hosted }).build()
      expect(shownOn(today.repos[0]!).refs).toEqual(['sparring-ladder', 'task-quick'])
      const lines: string[] = []
      const log = (l: string) => void lines.push(l)
      const keeper = await openKeeper()
      const service = createBoardService({ ...deps(gh()), hosted, runs: keeper, log })
      expect((await service.build()).repos[0]!.saved).toHaveLength(4)
      // Every later call of the store fails.
      await keeper.close()
      expect(await service.build()).toEqual(today)
      await service.build()
      expect(lines).toHaveLength(1)
      // Whatever goes wrong, at either step, and with a name in the error.
      const fail = () => Promise.reject(new TypeError('my secret name'))
      const before = async () => ({ hidden: new Set<string>(), refsOf: () => ['sparring-ladder'], headsOf: () => [] })
      const status = () => ({ state: 'unavailable' as const })
      for (const runs of [{ before: fail, sync: fail, status }, { before, sync: fail, status }]) {
        lines.length = 0
        const { repos, ...rest } = await createBoardService({ ...deps(gh()), hosted, runs, log }).build()
        expect(rest).toEqual({ ...today, repos: undefined, runStore: { state: 'unavailable' } })
        expect(repos.map(shownOn)).toEqual(today.repos.map(shownOn))
        expect(repos.some((r) => 'refs' in r)).toBe(false)
        expect(lines).toHaveLength(1)
        expect(lines.join('')).not.toContain('secret')
      }
    })
  })

  test('labels', async () => {
    const a = copyFixture('a')
    const b = copyFixture('b')
    await register(a, b)
    const hooks = join(root, 'config', 'hooks')
    const M1 = '11111111-1111-4111-8111-111111111111'
    const M2 = '22222222-2222-4222-8222-222222222222'
    const M3 = '33333333-3333-4333-8333-333333333333'
    const M4 = '44444444-4444-4444-8444-444444444444'
    const S = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
    const rec = (marker: string, repoPath: string, state: StoredSession['state'], startedAt: number): StoredSession => ({
      marker,
      repoPath: normalizeRepoPath(repoPath, platform),
      sessionId: S,
      skill: 'plan',
      startedAt,
      state,
      ...(state === 'live' ? { pid: 3 } : {}),
    })
    const sessionsFile = join(root, 'config', 'sessions.json')
    const seed = async (records: StoredSession[]) => writeFile(sessionsFile, JSON.stringify({ v: 1, sessions: records }))
    await seed([])
    const sent: unknown[] = []
    const store = createSessionStore({ file: sessionsFile, writable: false, now: () => NOW, log: () => {} })
    const service = createBoardService({ ...deps(), hosted: { list: store.list, hooks: createHookReader(hooks), labels: (l) => void sent.push(l) } })
    // At start: the list goes even when it is empty, so main drops a list from before.
    await service.build()
    expect(sent).toEqual([[]])
    await service.build()
    expect(sent).toHaveLength(1)
    // Open sessions in Board order, oldest first; ended ones and ones off the Board have none.
    await seed([rec(M1, b, 'starting', 2000), rec(M2, a, 'live', 3000), rec(M3, a, 'ended', 1000), rec(M4, '/not/on/the/board', 'live', 1000)])
    await service.build()
    expect(sent.at(-1)).toEqual([
      { id: M2, label: 'a · no plan yet' },
      { id: M1, label: 'b · no plan yet' },
    ])
    // The same list again: nothing goes.
    await service.build()
    expect(sent).toHaveLength(2)
    // One ends: the shorter list goes.
    await seed([rec(M1, b, 'starting', 2000), rec(M2, a, 'ended', 3000)])
    await service.build()
    expect(sent.at(-1)).toEqual([{ id: M1, label: 'b · no plan yet' }])
    expect(sent).toHaveLength(3)
  })

  test('serves no agent description, so a secret in the meta file appears nowhere on the Board', async () => {
    const repo = copyFixture()
    await register(repo)
    const secret = `desc-secret-${Math.random().toString(36).slice(2)}`
    await transcript(repo, 'eng1', 'pod:engineer', ENGINEER_PROMPT, secret)
    await transcript(repo, 'rev1', 'pod:reviewer', '- **plan:** sparring-ladder\n- **round:** 1\n', `Review ${secret}`)

    const board = await createBoardService(deps()).build()
    const agents = board.repos.flatMap((r) => r.agents)
    expect(agents.map((a) => a.id).sort()).toEqual(['eng1', 'rev1'])
    for (const a of agents) expect(a).not.toHaveProperty('description')
    expect(JSON.stringify(board)).not.toContain(secret)
  })

  test('a claim alone gives a claim repo; a registered repo alone a registered one; sorted by name', async () => {
    const a = copyFixture('zeta')
    const b = copyFixture('alpha')
    await register(a)
    await claim(3200, b, 'sparring-ladder')
    await claim(3300, b, 'board-feel')
    const board = await createBoardService(deps()).build()
    expect(board.repos.map((r) => [r.name, r.source])).toEqual([
      ['alpha', 'claim'],
      ['zeta', 'registered'],
    ])
    expect(board.repos[0]!.claims.map((c) => c.portBase)).toEqual([3200, 3300])
  })

  test('the same repo listed twice in the config, by other slashes, is one repo', async () => {
    const repo = copyFixture()
    await register(repo, repo.replaceAll('\\', '/') + '/')
    const board = await createBoardService(deps()).build()
    expect(board.repos).toHaveLength(1)
  })

  test('a missing repo fails soft', async () => {
    const repo = copyFixture()
    const gone = join(root, 'repos', 'gone-repo')
    await register(gone, repo)
    const board = await createBoardService(deps()).build()
    expect(board.repos.map((r) => r.name)).toEqual(['chess-web', 'gone-repo'])
    const [ok, missing] = board.repos
    expect(ok!.error).toBeUndefined()
    expect(ok!.model.plans.length).toBeGreaterThan(0)
    expect(missing!.error).toBeTruthy()
    expect(missing!.model.docs.supported).toBe(false)
    expect(missing!.model.plans).toEqual([])
    expect(missing!.agents).toEqual([])
  })

  test('config error on the board', async () => {
    const repo = copyFixture()
    const service = createBoardService(deps())
    // No config file: never an error.
    const none = await service.build()
    expect(none.configError).toBeUndefined()
    expect('configError' in none).toBe(false)

    // Unreadable on the first read: an error, and no registered repos.
    await mkdir(dirname(configFile), { recursive: true })
    await writeFile(configFile, '{ not json')
    const first = await service.build()
    expect(first.configError).toBe('config unreadable')
    expect(first.repos).toEqual([])

    await register(repo)
    const ok = await service.build()
    expect(ok.configError).toBeUndefined()
    expect(ok.repos.map((r) => r.name)).toEqual(['chess-web'])

    // Corrupt again: set on every build, and the last list stays.
    await writeFile(configFile, '{ not json')
    for (let i = 0; i < 2; i++) {
      const bad = await service.build()
      expect(bad.configError).toBe('config unreadable')
      expect(bad.repos.map((r) => r.name)).toEqual(['chess-web'])
    }

    // A newer config version is unreadable too, never overwritten.
    await writeFile(configFile, JSON.stringify({ version: 2, repos: [] }))
    expect((await service.build()).configError).toBe('config unreadable')

    // Fixed: cleared.
    await register(repo)
    expect((await service.build()).configError).toBeUndefined()

    // Deleted: a missing file is no error.
    await rm(configFile)
    const gone = await service.build()
    expect(gone.configError).toBeUndefined()
    expect(gone.repos).toEqual([])
  })

  test('asks gh only for live PRs', async () => {
    const repo = join(root, 'repos', 'live')
    const docs = join(repo, 'pod-docs')
    await mkdir(join(docs, 'plans'), { recursive: true })
    await mkdir(join(docs, 'sprints'), { recursive: true })
    await writeFile(join(docs, 'README.md'), '# pod docs\n\npod docs: 2\n')
    await writeFile(
      join(docs, 'plans', 'p.md'),
      [
        '# Plan: P',
        '',
        '_Generated: 2026-10-01 · Status: active_',
        '',
        '## Sprint sequence',
        '',
        '| Sprint | Goal | Status | Depends on |',
        '|---|---|---|---|',
        '| s1 | first | done | — |',
        '| s2 | second | active | — |',
        '',
      ].join('\n'),
    )
    const board = (slug: string, status: string, rows: string[]) =>
      [
        `# Sprint: ${slug}`,
        '',
        `_From plan: pod-docs/plans/p.md · Slug: ${slug} · Status: ${status} · Generated: 2026-10-01_`,
        '',
        '## Status board',
        '',
        '| Wave | Slice | Title | Branch | PR | Status | Confidence | Depends on |',
        '|---|---|---|---|---|---|---|---|',
        ...rows,
        '',
      ].join('\n')
    await mkdir(join(docs, 'sprints', 'archive'), { recursive: true })
    // A done sprint's open PR is not asked about.
    await writeFile(
      join(docs, 'sprints', 'archive', 's1.md'),
      board('s1', 'done', ['| 1 | A1 | a | s1-A1 | [#5](https://github.com/o/r/pull/5) open | pushed | high | — |']),
    )
    await writeFile(
      join(docs, 'sprints', 's2.md'),
      board('s2', 'active', [
        '| 1 | B1 | b | s2-B1 | [#10](https://github.com/o/r/pull/10) merged | done | high | — |',
        '| 2 | B2 | c | s2-B2 | [#11](https://github.com/o/r/pull/11) open | pushed | high | — |',
        '| 2 | B3 | d | s2-B3 | — | pending | — | — |',
      ]),
    )
    // An archived plan's open PR is not asked about.
    await writeFile(
      join(docs, 'plans', 'old.md'),
      [
        '# Plan: Old',
        '',
        '_Generated: 2026-09-01 · Status: archived_',
        '',
        '## Sprint sequence',
        '',
        '| Sprint | Goal | Status | Depends on |',
        '|---|---|---|---|',
        '| o1 | old | active | — |',
        '',
      ].join('\n'),
    )
    await writeFile(
      join(docs, 'sprints', 'o1.md'),
      [
        '# Sprint: o1',
        '',
        '_From plan: pod-docs/plans/old.md · Slug: o1 · Status: active · Generated: 2026-09-01_',
        '',
        '## Status board',
        '',
        '| Wave | Slice | Title | Branch | PR | Status | Confidence | Depends on |',
        '|---|---|---|---|---|---|---|---|',
        '| 1 | C1 | e | o1-C1 | [#13](https://github.com/o/r/pull/13) open | pushed | high | — |',
        '',
      ].join('\n'),
    )
    await writeFile(
      join(docs, 'handoff-queue.md'),
      [
        '# Handoff Queue',
        '',
        // Resolved: not the hand-back.
        '- `[2026-10-02 · PENDING · orchestrator → human · plan: p]` Final PR https://github.com/o/r/pull/30 awaiting you. **Resolution:** done',
        // The last pending orchestrator hand-back wins.
        '- `[2026-10-03 · PENDING · orchestrator → human · plan: p]` plan p complete — final PR https://github.com/o/r/pull/20, review pass, 0 open entries. **Resolution:** pending',
        // Not from the orchestrator.
        '- `[2026-10-04 · PENDING · engineer → orchestrator · plan: p]` See https://github.com/o/r/pull/40 hand-back. **Resolution:** pending',
        // From the orchestrator but no plan-complete entry.
        '- `[2026-10-04 · PENDING · orchestrator → human · plan: p]` Look at https://github.com/o/r/pull/41 when free. **Resolution:** pending',
        '',
      ].join('\n'),
    )
    await register(repo)
    const gh = fakeGh({ 11: 'open', 20: 'open' })
    const service = createBoardService(deps(gh))

    const first = await service.build()
    expect(first.repos[0]!.model.plans.find((p) => p.slug === 'p')?.currentSprint).toBe('s2')
    await service.refreshGh(first)
    const path = normalizeRepoPath(repo, platform)
    expect(gh.refreshed).toEqual([{ repoPath: path, numbers: [11, 20] }])

    const second = await service.build()
    expect(second.repos[0]!.prs.map((p) => p.number)).toEqual([11, 20])
    expect(new Set(gh.asked)).toEqual(new Set([11, 20]))
    // The hand-back PR comes from the model's rule, not a copy.
    expect(vi.mocked(model.handBackPr)).toHaveBeenCalledWith(expect.objectContaining({ slug: 'p' }))
  })

  test("refreshGh asks about an archived plan's final PR while its entry is pending, claimed or not", async () => {
    // chess-web's ui-polish close-out: archived, its hand-back links PR #91.
    const repo = copyFixture('chess-web', 'chess-web-ui-polish')
    await register(repo)
    const path = normalizeRepoPath(repo, platform)

    const unclaimed = fakeGh()
    const before = createBoardService(deps(unclaimed))
    await before.refreshGh(await before.build())
    expect(unclaimed.refreshed).toEqual([{ repoPath: path, numbers: [91] }])

    await claim(3200, repo, 'ui-polish')
    const gh = fakeGh({ 91: 'merged' })
    const service = createBoardService(deps(gh))
    await service.refreshGh(await service.build())
    expect(gh.refreshed).toEqual([{ repoPath: path, numbers: [91] }])
    expect((await service.build()).repos[0]!.prs.map((p) => [p.number, p.state])).toEqual([[91, 'merged']])
  })

  test('refreshGh asks for every readable repo, even with no PRs, so gh status is known; it skips repos with an error', async () => {
    const repo = copyFixture()
    await register(join(root, 'repos', 'gone'), repo)
    const gh = fakeGh()
    const service = createBoardService(deps(gh))
    expect(await service.refreshGh(await service.build())).toBe(false)
    expect(gh.refreshed).toEqual([{ repoPath: normalizeRepoPath(repo, platform), numbers: [] }])
  })

  test('a fix run: refreshGh asks gh for its branch; the Board has its branch PR and its agents', async () => {
    const repo = copyFixture()
    const path = normalizeRepoPath(repo, platform)
    await claim(3200, repo, 'fix-clock')
    // A claim asks gh for no branch, whatever it names.
    await claim(3300, repo, 'sparring-ladder')
    await claim(3400, repo, 'fix-other')
    await transcript(repo, 'eng1', 'pod:engineer', 'Standalone /pod:fix slice. Parent repo: E:/r. Merge-target: main. Branch: fix-clock. Ports: 3210/3211.')
    await transcript(repo, 'rev1', 'pod:reviewer', 'kind: fix. Task as given: x.\nPR: https://github.com/o/r/pull/95. Branch: fix-clock. Merge-target: main.')

    const gh = fakeGh({}, 'ok', { 'fix-clock': { number: 95, state: 'open', checks: 'none', checkedAt: NOW, branch: 'fix-clock' } })
    const service = createBoardService(withRuns(repo, [], gh))
    const board = await service.build()
    await service.refreshGh(board)
    expect(gh.refreshed).toEqual([{ repoPath: path, numbers: [], branches: ['fix-clock'] }])
    const r = board.repos[0]!
    expect(r.prs).toEqual([{ number: 95, state: 'open', checks: 'none', checkedAt: NOW, branch: 'fix-clock' }])
    expect(r.agents.map((a) => [a.id, a.branch, a.kind, a.pr])).toEqual([
      ['eng1', 'fix-clock', undefined, undefined],
      ['rev1', 'fix-clock', 'fix', 95],
    ])
    expect(model.listRuns(board, NOW).find((x) => x.fix === 'clock')).toMatchObject({ plan: 'fix-clock', where: 'review', state: 'running', portBase: 3200 })
  })

  test('a /pod:task run: refreshGh asks gh for its branch; the Board has its branch PR, its agents, and a task run', async () => {
    const repo = copyFixture()
    const path = normalizeRepoPath(repo, platform)
    await claim(3200, repo, 'task-clock')
    // pod 0.10.12's dispatch shapes: the engineer's `branch name`, the reviewer's `kind`, `PR URL`, and `branch` fields.
    await transcript(repo, 'eng1', 'pod:engineer', 'Standalone /pod:task dispatch (no sprint slug).\n\n- **task:** make the clock test use fake timers.\n- **branch name:** task-clock\n- **merge-target branch:** main')
    await transcript(repo, 'rev1', 'pod:reviewer', '- **kind:** task\n- **PR URL:** https://github.com/o/r/pull/95\n- **merge-target:** main\n- **task:**\n  make the clock test use fake timers.\n- **branch:** task-clock\n- **round:** 1')

    const gh = fakeGh({}, 'ok', { 'task-clock': { number: 95, state: 'open', checks: 'none', checkedAt: NOW, branch: 'task-clock' } })
    const service = createBoardService(withRuns(repo, [], gh))
    const board = await service.build()
    await service.refreshGh(board)
    expect(gh.refreshed).toEqual([{ repoPath: path, numbers: [], branches: ['task-clock'] }])
    const r = board.repos[0]!
    expect(r.prs).toEqual([{ number: 95, state: 'open', checks: 'none', checkedAt: NOW, branch: 'task-clock' }])
    expect(r.agents.map((a) => [a.id, a.branch, a.kind, a.pr])).toEqual([
      ['eng1', 'task-clock', undefined, undefined],
      ['rev1', 'task-clock', 'task', 95],
    ])
    expect(model.listRuns(board, NOW).find((x) => x.fix === 'clock')).toMatchObject({ plan: 'task-clock', where: 'review', state: 'running', portBase: 3200 })
    expect(model.oneOffKind('task-clock')).toBe('task')
  })

  test('app runs with no claim: gh is asked about each until pod deletes its branch, and then the run leaves', async () => {
    const repo = copyFixture('chess-web', 'chess-web-ui-polish')
    await writeFile(join(repo, 'pod-docs', 'handoff-queue.md'), '# Handoff Queue\n')
    await register(repo)
    const git = (...args: string[]) => {
      const r = spawnSync('git', ['-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { encoding: 'utf8', windowsHide: true })
      expect(r.status, r.stderr).toBe(0)
    }
    git('init', '-q', '-b', 'main')
    git('commit', '-q', '--allow-empty', '-m', 'x')
    for (const branch of ['ui-polish', 'task-clock', 'task-packed', 'mine']) git('branch', branch)
    git('pack-refs', '--all')
    git('branch', 'feature/deep')
    const dispatch = (branch: string) => `Standalone /pod:task dispatch.\n\n- **task:** x.\n- **branch name:** ${branch}\n- **merge-target branch:** main`
    for (const name of ['clock', 'old']) await transcript(repo, name, 'pod:engineer', dispatch(`task-${name}`))
    // A dispatch with no branch field.
    await transcript(repo, 'packed', 'pod:engineer', 'Standalone `/pod:task` dispatch.\n\n- **Slug / branch:** `task-packed`\n- **merge-target branch:** `main`')
    // An old one: its engineer ended, and pod deleted its branch.
    await appendFile(join(subagentsOf(repo), 'agent-old.jsonl'), JSON.stringify({ type: 'assistant', timestamp: ts(3), message: { id: 'm2', stop_reason: 'end_turn', content: [] } }) + '\n')

    const record: StoredSession = { marker: '1'.repeat(8) + '-1111-4111-8111-111111111111', repoPath: repo, sessionId: 'session-1', skill: 'plan', startedAt: NOW, state: 'starting', plans: [{ slug: 'ui-polish', at: 1 }] }
    const list = vi.fn(() => [record])
    const byBranch: Record<string, PrStatus> = {}
    const gh = fakeGh({}, 'ok', byBranch)
    const service = createBoardService({ ...deps(gh), hosted: { list, hooks: createHookReader(join(root, 'hooks')) } })
    const step = async () => {
      gh.refreshed.length = 0
      const board = await service.build()
      await service.refreshGh(board)
      return { runs: model.listRuns(board, NOW).map((r) => r.plan).sort(), asked: gh.refreshed[0]!.branches, branches: board.repos[0]!.branches }
    }
    const pr = (branch: string, number: number, state: PrStatus['state']): PrStatus => ({ number, state, checks: 'pass', checkedAt: NOW, branch, mergedAt: NOW - 1000 })
    byBranch['ui-polish'] = pr('ui-polish', 91, 'open')
    // Only the branches of the repo's runs are on the Board.
    expect(await step()).toEqual({ runs: ['task-clock', 'task-packed', 'ui-polish'], asked: ['task-clock', 'task-packed', 'ui-polish'], branches: ['ui-polish', 'task-clock', 'task-packed'] })
    // Merged, and pod deleted two of the branches.
    for (const [i, branch] of ['ui-polish', 'task-clock', 'task-packed'].entries()) byBranch[branch] = pr(branch, 91 + i, 'merged')
    for (const name of ['clock', 'packed']) await appendFile(join(subagentsOf(repo), `agent-${name}.jsonl`), JSON.stringify({ type: 'assistant', timestamp: ts(3), message: { id: 'm2', stop_reason: 'end_turn', content: [] } }) + '\n')
    git('branch', '-D', 'ui-polish', 'task-packed')
    expect(await step()).toEqual({ runs: ['task-clock'], asked: ['task-clock'], branches: ['task-clock'] })
    // The same repo from one of its worktrees, where `.git` is a file.
    const worktree = join(root, 'repos', 'wt')
    git('worktree', 'add', '-q', worktree, 'mine')
    expect(await createBranchReader()(worktree, ['task-clock', 'task-packed', 'mine', 'feature/deep', 'mine/deep'])).toEqual(['task-clock', 'mine', 'feature/deep'])
    expect(await createBranchReader()(join(root, 'repos'), ['mine'])).toBeUndefined()
  })

  test('a closed hand-back entry of an app plan: its PR is still asked by number, until pod deletes the branch', async () => {
    const repo = copyFixture('chess-web', 'chess-web-ui-polish')
    await register(repo)
    const queue = join(repo, 'pod-docs', 'handoff-queue.md')
    // As pod writes it now, with its plan.
    const pending = (await readFile(queue, 'utf8')).replace('→ human]`', '→ human · plan: ui-polish]`')
    await writeFile(queue, pending)
    const heads = join(repo, '.git', 'refs', 'heads')
    await mkdir(heads, { recursive: true })
    await writeFile(join(heads, 'ui-polish'), `${'a'.repeat(40)}\n`)
    const record: StoredSession = { marker: '1'.repeat(8) + '-1111-4111-8111-111111111111', repoPath: repo, sessionId: 'session-1', skill: 'plan', startedAt: NOW, state: 'starting', plans: [{ slug: 'ui-polish', at: 1 }] }
    // Only the ask by number has an answer yet.
    const gh = fakeGh()
    gh.get = (_repoPath, number) => (number === 91 ? { number, state: 'merged', checks: 'pass', checkedAt: NOW, mergedAt: NOW - 1000 } : undefined)
    const service = createBoardService({ ...deps(gh), hosted: { list: () => [record], hooks: createHookReader(join(root, 'hooks')) } })
    const step = async () => {
      gh.refreshed.length = 0
      const board = await service.build()
      await service.refreshGh(board)
      return [model.listRuns(board, NOW)[0]!.plan, gh.refreshed[0]!.numbers]
    }
    expect(await step()).toEqual(['ui-polish', [91]])
    await writeFile(queue, pending.replace('**Resolution:** pending', '**Resolution:** 2026-10-18 — final PR merged'))
    expect(await step()).toEqual(['ui-polish', [91]])
    await rm(join(heads, 'ui-polish'))
    expect(await step()).toEqual([undefined, []])
  })

  test("an archived plan with no hand-back yet: refreshGh asks gh for the plan's branch; the Board has its final PR", async () => {
    // chess-web's ui-polish close-out before pod writes the hand-back: the final PR is open on `ui-polish`.
    const repo = copyFixture('chess-web', 'chess-web-ui-polish')
    await writeFile(join(repo, 'pod-docs', 'handoff-queue.md'), '# Handoff Queue\n')
    await claim(3200, repo, 'ui-polish')
    const path = normalizeRepoPath(repo, platform)
    const pr: PrStatus = { number: 91, state: 'open', checks: 'pass', checkedAt: NOW, branch: 'ui-polish' }
    const gh = fakeGh({}, 'ok', { 'ui-polish': pr })
    const service = createBoardService(withRuns(repo, ['ui-polish'], gh))
    const board = await service.build()
    await service.refreshGh(board)
    expect(gh.refreshed).toEqual([{ repoPath: path, numbers: [], branches: ['ui-polish'] }])
    expect(board.repos[0]!.prs).toEqual([pr])
    const ship = model.buildPipeline(board.repos[0]!, 'ui-polish', NOW)?.stages.find((s) => s.key === 'ship')?.steps
    expect(ship).toEqual([{ key: 'final-pr', label: 'Final PR', state: 'wait', detail: 'PR #91 · after review' }])
  })

  test('every sprint done in a repo with a staging decision: 6 hours cost 288 asks per branch, with a real gh reader', async () => {
    const repo = join(root, 'repos', 'done-plan')
    await mkdir(join(repo, 'pod-docs', 'plans'), { recursive: true })
    await mkdir(join(repo, 'pod-docs', 'sprints'), { recursive: true })
    await writeFile(join(repo, 'pod-docs', 'README.md'), '# pod docs\n\npod docs: 2\n')
    await writeFile(join(repo, 'pod-docs', 'decisions.md'), '# Decisions\n\n## 2026-10-18 — merge target: staging\n\nLand on `pod-staging`.\n')
    await writeFile(
      join(repo, 'pod-docs', 'plans', 'alpha.md'),
      '# Plan: alpha\n\n_Generated: 2026-10-21 · Status: active · Grilled-with: grilling_\n\n## Sprint sequence\n\n| Sprint | Goal | Status | Depends on |\n|--------|------|--------|------------|\n| one | goal | done | — |\n',
    )
    await register(repo)
    let t = NOW
    const asks = new Map<string, number>()
    const exec: GhExec = async (args) => {
      if (args[0] === 'auth') return { status: 'ok', stdout: '' }
      const head = args[3] ?? ''
      asks.set(head, (asks.get(head) ?? 0) + 1)
      const stdout = head === 'pod-staging' ? JSON.stringify([{ number: 5, state: 'MERGED', url: 'https://github.com/o/r/pull/5', statusCheckRollup: [], headRefName: head }]) : '[]'
      return { status: 'ok', stdout }
    }
    const service = createBoardService(deps(createGhReader({ exec, now: () => t })))
    const board = await service.build()
    for (let tick = 0; tick < 720; tick++) {
      await service.refreshGh(board)
      t += PR_CACHE_MS
    }
    expect(Object.fromEntries(asks)).toEqual({ alpha: 288, 'pod-staging': 288 })
  })

  test("a final PR into a staging branch: refreshGh asks gh for that branch too, and the Board has its PR", async () => {
    // ui-polish's final PR #91 merged into `ui-polish-staging`; the staging PR #95 to main is open.
    const repo = copyFixture('chess-web', 'chess-web-ui-polish')
    await writeFile(join(repo, 'pod-docs', 'handoff-queue.md'), '# Handoff Queue\n')
    await claim(3200, repo, 'ui-polish')
    const path = normalizeRepoPath(repo, platform)
    const final: PrStatus = { number: 91, state: 'merged', checks: 'pass', checkedAt: NOW, branch: 'ui-polish', base: 'ui-polish-staging' }
    const staging: PrStatus = { number: 95, state: 'open', checks: 'pass', checkedAt: NOW, branch: 'ui-polish-staging', base: 'main' }
    const gh = fakeGh({}, 'ok', { 'ui-polish': final, 'ui-polish-staging': staging })
    const service = createBoardService(withRuns(repo, ['ui-polish'], gh))
    const board = await service.build()
    await service.refreshGh(board)
    expect(gh.refreshed).toEqual([{ repoPath: path, numbers: [], branches: ['ui-polish'], staging: ['ui-polish-staging'] }])
    expect(board.repos[0]!.prs).toEqual([final, staging])
    expect(mergeCards(board)).toEqual([
      ['Merge', 'done', 'merged PR #91'],
      ['Merge to main', 'you', 'PR #95 · you merge'],
    ])
  })

  test('a pending door entry naming the staging PR keeps it found by branch: the staging Merge stays', async () => {
    // As above, plus a door entry on #95, which makes the server ask gh about #95 by number too.
    const repo = copyFixture('chess-web', 'chess-web-ui-polish')
    const door = '- `[2026-10-28 · PENDING · orchestrator → human · plan: ui-polish]` one-way door in PR #95 — ships the new store, undo: none. **Resolution:** pending'
    const complete = '- `[2026-10-28 · PENDING · orchestrator → human · plan: ui-polish]` plan ui-polish complete — final PR https://github.com/o/r/pull/91, review pass **Resolution:** pending'
    await writeFile(join(repo, 'pod-docs', 'handoff-queue.md'), `# Handoff Queue\n\n${complete}\n${door}\n`)
    await claim(3200, repo, 'ui-polish')
    const final: PrStatus = { number: 91, state: 'merged', checks: 'pass', checkedAt: NOW, branch: 'ui-polish', base: 'ui-polish-staging' }
    const staging: PrStatus = { number: 95, state: 'open', checks: 'pass', checkedAt: NOW, branch: 'ui-polish-staging', base: 'main' }
    // gh by number gives no branch: #91 (the hand-back) with its base, #95 bare.
    const byNumber: Record<number, PrStatus> = {
      91: { number: 91, state: 'merged', checks: 'pass', checkedAt: NOW, base: 'ui-polish-staging' },
      95: { number: 95, state: 'open', checks: 'pass', checkedAt: NOW, base: 'main' },
    }
    const asked: number[] = []
    const gh: GhReader = { ...fakeGh({}, 'ok', { 'ui-polish': final, 'ui-polish-staging': staging }), get: (_p, n) => (asked.push(n), byNumber[n]) }
    const board = await createBoardService(deps(gh)).build()
    expect(asked).toContain(95)
    const r = board.repos[0]!
    // #95 once, the copy found by branch (it carries the branch the staging rule looks for).
    expect(r.prs.filter((p) => p.number === 95)).toEqual([staging])
    const plan = r.model.plans.find((p) => p.slug === 'ui-polish')!
    expect(model.stagingPr(r, plan)).toBe(95)
    expect(mergeCards(board)).toContainEqual(['Merge to main', 'you', 'PR #95 · you merge'])
  })

  describe('gh reads on the Board', () => {
    const noPrs: GhExec = async (args) => (args[0] === 'auth' ? { status: 'ok', stdout: '' } : { status: 'ok', stdout: '[]' })

    test('each ask says whether its first read is done', async () => {
      const repo = copyFixture()
      await claim(3200, repo, 'fix-clock')
      const service = createBoardService(withRuns(repo, ['fix-clock'], createGhReader({ exec: noPrs, now: () => NOW })))
      const first = await service.build()
      expect(first.repos[0]!.ghReads).toContainEqual({ branch: 'fix-clock', read: false })
      await service.refreshGh(first)
      expect((await service.build()).repos[0]!.ghReads).toContainEqual({ branch: 'fix-clock', read: true })
    })

    test('a read that finds nothing still reaches the subscribers', async () => {
      // No PR changed, so only this field can tell the notifier that the read is done.
      const repo = copyFixture()
      await claim(3200, repo, 'fix-clock')
      let t = NOW
      let answers = false
      const exec: GhExec = async (args) => (args[0] === 'auth' || answers ? noPrs(args, '') : { status: 'failed', stdout: '' })
      const service = createBoardService(withRuns(repo, ['fix-clock'], createGhReader({ exec, now: () => t })))
      const board = await service.build()
      await service.refreshGh(board)
      // gh is ok by now and its first read failed, so nothing else can change from here.
      const before = boardSignature(await service.build())
      answers = true
      t += PR_CACHE_MS
      await service.refreshGh(board)
      expect(boardSignature(await service.build())).not.toBe(before)
    })

    test('a failed read stays unread, and a PR number is asked by number', async () => {
      const repo = copyFixture()
      const queue = join(repo, 'pod-docs', 'handoff-queue.md')
      const handBack = '- `[2026-10-20 · PENDING · orchestrator → human · plan: sparring-ladder]` plan sparring-ladder complete — final PR https://github.com/o/r/pull/77 **Resolution:** pending'
      await writeFile(queue, `${await readFile(queue, 'utf8')}\n${handBack}\n`)
      await register(repo)
      const failing: GhExec = async (args) => (args[0] === 'auth' ? { status: 'ok', stdout: '' } : { status: 'failed', stdout: '' })
      const service = createBoardService(deps(createGhReader({ exec: failing, now: () => NOW })))
      await service.refreshGh(await service.build())
      expect((await service.build()).repos[0]!.ghReads).toContainEqual({ pr: 77, read: false })
    })

    test('a staging ask is marked, because a PR read can bring it', async () => {
      const repo = copyFixture('chess-web', 'chess-web-ui-polish')
      await writeFile(join(repo, 'pod-docs', 'handoff-queue.md'), '# Handoff Queue\n')
      await claim(3200, repo, 'ui-polish')
      const final: PrStatus = { number: 91, state: 'merged', checks: 'pass', checkedAt: NOW, branch: 'ui-polish', base: 'ui-polish-staging' }
      const gh: GhReader = { ...fakeGh({}, 'ok', { 'ui-polish': final }), prRead: () => false, branchRead: (_p, b) => b === 'ui-polish' }
      const board = await createBoardService(withRuns(repo, ['ui-polish'], gh)).build()
      expect(board.repos[0]!.ghReads).toEqual(expect.arrayContaining([{ branch: 'ui-polish', read: true }, { branch: 'ui-polish-staging', staging: true, read: false }]))
    })

    test('a repo that asks for nothing adds no field, and neither does a bad repo', async () => {
      const bare = join(root, 'bare')
      await mkdir(join(bare, 'pod-docs'), { recursive: true })
      await register(bare)
      const service = createBoardService(deps(createGhReader({ exec: noPrs, now: () => NOW })))
      expect((await service.build()).repos[0]).not.toHaveProperty('ghReads')

      await rm(bare, { recursive: true, force: true })
      const gone = (await service.build()).repos[0]!
      expect(gone.error).toBeDefined()
      expect(gone).not.toHaveProperty('ghReads')
    })
  })

  test('a PR found by branch that is also a numbered live PR is on the Board once', async () => {
    const repo = copyFixture()
    // A hand-back linking #77 makes #77 a live PR by number too.
    const queue = join(repo, 'pod-docs', 'handoff-queue.md')
    const handBack = '- `[2026-10-20 · PENDING · orchestrator → human · plan: sparring-ladder]` plan sparring-ladder complete — final PR https://github.com/o/r/pull/77 **Resolution:** pending'
    await writeFile(queue, `${await readFile(queue, 'utf8')}\n${handBack}\n`)
    await claim(3200, repo, 'fix-clock')
    const pr: PrStatus = { number: 77, state: 'open', checks: 'none', checkedAt: NOW, branch: 'fix-clock' }
    const gh = fakeGh({ 77: 'open' }, 'ok', { 'fix-clock': pr })
    const board = await createBoardService(withRuns(repo, ['fix-clock'], gh)).build()
    expect(gh.asked).toContain(77)
    expect(board.repos[0]!.prs.filter((p) => p.number === 77)).toEqual([pr])
  })

  test('never writes into a repo', async () => {
    const repo = copyFixture()
    await register(repo)
    await transcript(repo, 'eng1', 'pod:engineer', ENGINEER_PROMPT)
    const before = await snapshot(repo)

    const service = createBoardService(deps())
    await service.build()
    const watcher = createBoardWatcher({ service, configFile, portsDir, claudeDir })
    await watcher.start()
    const changed = new Promise<Board>((resolve) => watcher.subscribe(resolve))
    // A new claim outside the repo makes one watch cycle.
    await claim(3100, repo, 'sparring-ladder')
    const next = await withTimeout(changed, 20_000)
    expect(next.repos[0]!.claims).toHaveLength(1)
    await watcher.close()

    expect(await snapshot(repo)).toEqual(before)
  })
})

/** Every file and folder under `dir` with its bytes and mtime. */
async function snapshot(dir: string): Promise<Record<string, { bytes?: string; mtimeMs: number }>> {
  const out: Record<string, { bytes?: string; mtimeMs: number }> = {}
  for (const entry of await readdir(dir, { recursive: true, withFileTypes: true })) {
    const full = join(entry.parentPath, entry.name)
    const info = await stat(full)
    out[full] = entry.isFile()
      ? { bytes: (await readFile(full)).toString('base64'), mtimeMs: info.mtimeMs }
      : { mtimeMs: info.mtimeMs }
  }
  return out
}

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return Promise.race([p, new Promise<T>((_, reject) => setTimeout(() => reject(new Error(`timed out after ${ms} ms`)), ms))])
}

describe('repo ids', () => {
  const idsByPath = (board: Board) => Object.fromEntries(board.repos.map((r) => [r.path, r.id]))

  test('a config repo and a claim repo that clash get distinct ids', async () => {
    const hyphen = copyFixture('chess-web')
    const underscore = copyFixture('chess_web')
    await register(hyphen)
    await claim(3100, underscore, 'sparring-ladder')
    const board = await createBoardService(deps()).build()
    expect(board.repos.map((r) => [r.name, r.source])).toEqual([['chess-web', 'registered'], ['chess_web', 'claim']])
    const [a, b] = board.repos.map((r) => r.id)
    expect(a).not.toBe(b)
    expect(a).toMatch(/-[0-9a-f]{6}$/)
    expect(b).toMatch(/-[0-9a-f]{6}$/)
  })

  test('a repo with no clash has today’s id, byte for byte', async () => {
    const repo = copyFixture('chess-web')
    const other = copyFixture('plain')
    const underscore = copyFixture('plain_two')
    const hyphen = copyFixture('plain-two')
    await register(repo, other, underscore, hyphen)
    const ids = idsByPath(await createBoardService(deps()).build())
    expect(ids[normalizeRepoPath(repo, platform)]).toBe(repoId(repo, platform, caseless))
    expect(ids[normalizeRepoPath(other, platform)]).toBe(repoId(other, platform, caseless))
  })

  test('ids do not change when the config is reordered', async () => {
    const paths = [copyFixture('chess-web'), copyFixture('chess_web'), copyFixture('plain')]
    await register(...paths)
    const before = idsByPath(await createBoardService(deps()).build())
    expect(new Set(Object.values(before)).size).toBe(3)
    await register(...[...paths].reverse())
    expect(idsByPath(await createBoardService(deps()).build())).toEqual(before)
  })

  // Linux skips it: the claim reader stats the other spelling, and a case-sensitive file system has no such folder.
  // .openaflow/workflows/claude-pod/state/known-issues/caseless-repo-test-skips-on-linux.md
  test.skipIf(platform === 'linux')('two spellings of one repo on a file system that ignores case are one repo, with no suffix', async () => {
    const repo = copyFixture('chess-web')
    await register(repo)
    await claim(3100, repo.toUpperCase(), 'sparring-ladder')
    const board = await createBoardService({ ...deps(), ignoresCase: async () => true }).build()
    expect(board.repos.map((r) => r.source)).toEqual(['both'])
    expect(board.repos[0]!.id).toBe(repoId(repo, platform, true))
  })
})

describe('transcript cache', () => {
  const parsed = vi.mocked(model.parseAgentTranscript)
  const jsonlOf = (repo: string, id: string) => join(subagentsOf(repo), `agent-${id}.jsonl`)
  const metaOf = (repo: string, id: string) => join(subagentsOf(repo), `agent-${id}.meta.json`)
  const line = (r: unknown) => JSON.stringify(r) + '\n'
  const usage = (min: number, id: string, tokens: number, extra: Record<string, unknown> = {}) =>
    line({ type: 'assistant', timestamp: ts(min), message: { id, model: 'claude-opus-5-5', usage: { input_tokens: tokens, output_tokens: 0 }, content: [], ...extra } })
  const json = (b: Board) => JSON.stringify(b)
  /** The ids of the agents parsed since the last call. */
  const parsedIds = () => {
    const ids = parsed.mock.calls.map(([f]) => f.id).sort()
    parsed.mockClear()
    return ids
  }

  // A block body: a function returned from beforeEach runs as its cleanup.
  beforeEach(() => {
    parsed.mockClear()
  })

  test('a second build with no file changed parses no transcript, across every repo', async () => {
    const a = copyFixture('alpha')
    const b = copyFixture('beta')
    await register(a, b)
    await transcript(a, 'eng1', 'pod:engineer', ENGINEER_PROMPT)
    await transcript(b, 'eng2', 'pod:engineer', ENGINEER_PROMPT)
    await transcript(b, 'other', 'general-purpose', 'not a pod agent')
    const service = createBoardService(deps())
    const first = await service.build()
    expect(parsedIds()).toEqual(['eng1', 'eng2', 'other'])
    const second = await service.build()
    expect(parsedIds()).toEqual([])
    expect(json(second)).toBe(json(first))
  })

  test('only the transcript that grew, or whose meta changed, is parsed again', async () => {
    const repo = copyFixture()
    await register(repo)
    await transcript(repo, 'eng1', 'pod:engineer', ENGINEER_PROMPT)
    await transcript(repo, 'rev1', 'general-purpose', '- **plan:** sparring-ladder\n- **round:** 1\n')
    const service = createBoardService(deps())
    await service.build()
    parsedIds()

    await appendFile(jsonlOf(repo, 'eng1'), usage(5, 'm2', 1000))
    const grown = await service.build()
    expect(parsedIds()).toEqual(['eng1'])
    expect(grown.repos[0]!.agents[0]).toMatchObject({ id: 'eng1', tokens: 1150, lastAt: Date.parse(ts(5)) })

    await writeFile(metaOf(repo, 'rev1'), JSON.stringify({ agentType: 'pod:reviewer' }))
    const meta = await service.build()
    expect(parsedIds()).toEqual(['rev1'])
    expect(meta.repos[0]!.agents.map((x) => x.id)).toEqual(['eng1', 'rev1'])
  })

  test('a transcript that leaves the listing is forgotten, and parsed again when it comes back', async () => {
    const repo = copyFixture()
    await register(repo)
    await transcript(repo, 'eng1', 'pod:engineer', ENGINEER_PROMPT)
    const service = createBoardService(deps())
    await service.build()
    parsedIds()

    // The session is older than the 30-day window: off the listing and the Board.
    const old = new Date(NOW - 40 * 24 * 60 * 60_000)
    const session = dirname(subagentsOf(repo))
    await utimes(subagentsOf(repo), old, old)
    await utimes(session, old, old)
    expect((await service.build()).repos[0]!.agents).toEqual([])
    expect(parsedIds()).toEqual([])

    const back = new Date(NOW)
    await utimes(subagentsOf(repo), back, back)
    await utimes(session, back, back)
    expect((await service.build()).repos[0]!.agents.map((x) => x.id)).toEqual(['eng1'])
    expect(parsedIds()).toEqual(['eng1'])
  })

  test('a session past the window stays off the Board, whatever run a session named', async () => {
    const repo = copyFixture()
    await register(repo)
    // A plan's reviewer, whose prompt only mentions the fix run in a sentence.
    await transcript(repo, 'rev1', 'pod:reviewer', '- **plan:** sparring-ladder\nThis follows fix-old.\n')
    const old = new Date(NOW - 40 * 24 * 60 * 60_000)
    const session = dirname(subagentsOf(repo))
    await utimes(subagentsOf(repo), old, old)
    await utimes(session, old, old)

    const board = await createBoardService(withRuns(repo, ['fix-old'])).build()
    const onBoard = board.repos[0]!
    expect(onBoard.agents).toEqual([])
    // The plan gets no session from it.
    expect(model.replySession(onBoard, 'sparring-ladder', NOW)).toBeUndefined()
    // The fix run stays listed, with no session either.
    expect(model.listRuns(board, NOW).map((r) => r.plan)).toContain('fix-old')
    expect(model.replySession(onBoard, 'fix-old', NOW)).toBeUndefined()
  })

  // Each step builds the whole Board twice, so these tests use the small repo and one chain of steps per file they change.
  describe('the Board built from the cache is byte for byte the Board built fresh', () => {
    /** Three agents, so each step also compares the ones it leaves alone. */
    const threeAgents = async (repo: string) => {
      await transcript(repo, 'eng1', 'pod:engineer', ENGINEER_PROMPT)
      await transcript(repo, 'rev1', 'pod:reviewer', '- **plan:** sparring-ladder\n- **round:** 1\n')
      await transcript(repo, 'other', 'general-purpose', 'not a pod agent')
    }
    /** One live service for every step of a test, compared each time with a new one. */
    const comparer = () => {
      const cached = createBoardService(deps())
      return async (step: string) => {
        const fromCache = json(await cached.build())
        expect(fromCache, step).toBe(json(await createBoardService(deps()).build()))
      }
    }

    test('through appends, a half record, a resume, and a shorter rewrite of one transcript', async () => {
      const repo = smallRepo()
      await register(repo)
      await threeAgents(repo)
      const same = comparer()
      await same('start')

      await appendFile(jsonlOf(repo, 'eng1'), usage(3, 'm2', 500))
      await same('appended')

      // A record half written: skipped until it's whole, both ways.
      const record = usage(4, 'm3', 70, { content: [{ type: 'tool_use', id: 'h1', name: 'SubagentHandback', input: {} }] })
      await appendFile(jsonlOf(repo, 'eng1'), record.slice(0, 40))
      await same('half a record')
      await appendFile(jsonlOf(repo, 'eng1'), record.slice(40))
      await same('the record finished: handed back')

      // The coordinator resumes it (SendMessage): a second turn, then a second hand-back.
      await appendFile(
        jsonlOf(repo, 'eng1'),
        line({ type: 'user', timestamp: ts(6), origin: { kind: 'coordinator' }, message: { role: 'user', content: 'fix pass' } }) +
          usage(7, 'm4', 30),
      )
      await same('resumed')
      await appendFile(jsonlOf(repo, 'eng1'), usage(8, 'm5', 9, { stop_reason: 'end_turn' }))
      await same('handed back again')

      await writeFile(jsonlOf(repo, 'eng1'), line({ type: 'user', timestamp: ts(1), message: { role: 'user', content: ENGINEER_PROMPT } }))
      await same('rewritten shorter')
    })

    test('through an empty folder, a streamed message, and a transcript that goes and comes back', async () => {
      const repo = smallRepo()
      await register(repo)
      await mkdir(subagentsOf(repo), { recursive: true })
      const same = comparer()
      await same('an empty transcript folder')
      await threeAgents(repo)
      await same('the first transcripts')

      // The same message streamed again with its final usage replaces its first count.
      await appendFile(jsonlOf(repo, 'rev1'), usage(5, 'm1', 999))
      await same('a streamed message')

      const text = await readFile(jsonlOf(repo, 'rev1'), 'utf8')
      await rm(jsonlOf(repo, 'rev1'))
      await same('deleted')
      await writeFile(jsonlOf(repo, 'rev1'), text)
      await same('back')
    })

    test('through a meta file that changes and turns unreadable', async () => {
      const repo = smallRepo()
      await register(repo)
      await threeAgents(repo)
      const same = comparer()
      await same('start')

      await writeFile(metaOf(repo, 'other'), JSON.stringify({ agentType: 'pod:engineer' }))
      await same('meta now a pod agent')
      await writeFile(metaOf(repo, 'other'), 'not json')
      await same('meta unreadable')
    })

    test('through a second repo', async () => {
      const repo = smallRepo()
      await register(repo)
      await threeAgents(repo)
      const same = comparer()
      await same('start')

      const second = smallRepo('second')
      await register(repo, second)
      await transcript(second, 'eng9', 'pod:engineer', ENGINEER_PROMPT)
      await same('a second repo')
    })
  })
})

describe('finalPrBranches', () => {
  const README = '# pod docs\n\npod docs: 2\n'
  const plan = (slug: string, status: string, sprints: [string, string][]) =>
    [
      `# Plan: ${slug}`,
      '',
      `_Generated: 2026-10-18 · Status: ${status} · Grilled-with: grilling_`,
      '',
      '## Sprint sequence',
      '',
      '| Sprint | Goal | Status | Depends on |',
      '|--------|------|--------|------------|',
      ...sprints.map(([s, st]) => `| ${s} | goal | ${st} | — |`),
      '',
    ].join('\n')
  const handBack = (slug: string, pending = true) =>
    `- \`[2026-10-20 · PENDING · orchestrator → human · plan: ${slug}]\` plan ${slug} complete — final PR https://github.com/o/r/pull/9 **Resolution:** ${pending ? 'pending' : '2026-10-20 — merged'}`
  const branches = (plans: Record<string, string>, queue: string[] = []) => finalPrBranches(repoOf(plans, queue), NOW)
  const repoOf = (plans: Record<string, string>, queue: string[] = []): model.BoardRepo => ({
    id: 'r', name: 'r', path: '/r', source: 'registered', agents: [], prs: [],
    model: model.buildRepoModel({
      'pod-docs/README.md': README,
      'pod-docs/handoff-queue.md': ['# Handoff Queue', '', ...queue, ''].join('\n'),
      ...Object.fromEntries(Object.entries(plans).map(([slug, doc]) => [`pod-docs/plans/${slug}.md`, doc])),
    }),
    claims: [],
  })

  test('a plan with every sprint done (final review, close-out) gives its slug; one mid-sprint gives none', () => {
    expect(branches({ alpha: plan('alpha', 'active', [['one', 'done'], ['two', 'done']]) })).toEqual(['alpha'])
    expect(branches({ alpha: plan('alpha', 'active', [['one', 'done'], ['two', 'active']]) })).toEqual([])
    // No sprints yet is not close-out.
    expect(branches({ alpha: plan('alpha', 'active', []) })).toEqual([])
  })

  test('an archived or done plan only while an app session named it and its branch is there, claimed or not', () => {
    const plans = { alpha: plan('alpha', 'archived', [['one', 'done']]), beta: plan('beta', 'done', [['b', 'done']]) }
    expect(branches(plans)).toEqual([])
    const claims = ['alpha', 'beta'].map((plan) => ({ portBase: 3100, repoPath: '/r', plan }))
    expect(finalPrBranches({ ...repoOf(plans), claims }, NOW)).toEqual([])
    for (const over of [{}, { claims }]) expect(finalPrBranches({ ...withAppRuns(repoOf(plans)), branches: ['alpha'], ...over }, NOW)).toEqual(['alpha'])
  })

  test('a pending hand-back is asked by number, not by branch; a resolved one is no hand-back', () => {
    const plans = { alpha: plan('alpha', 'active', [['one', 'done']]) }
    expect(branches(plans, [handBack('alpha')])).toEqual([])
    expect(branches(plans, [handBack('alpha', false)])).toEqual(['alpha'])
  })
})

describe('livePrNumbers: the PR a pending entry waits on', () => {
  const README = '# pod docs\n\npod docs: 2\n'
  const archived = ['# Plan: old', '', '_Generated: 2026-10-18 · Status: archived_', '', '## Sprint sequence', '', '| Sprint | Goal | Status | Depends on |', '|---|---|---|---|', '| one | goal | done | — |', ''].join('\n')
  const note = (body: string, resolution = 'pending', plan = ' · plan: old') => `- \`[2026-10-20 · PENDING · orchestrator → human${plan}]\` ${body} **Resolution:** ${resolution}`
  const COMPLETE = 'plan old complete — final PR https://github.com/o/r/pull/20, review pass, 0 open entries sorted in the hand-back'
  const DOOR = 'one-way door in PR #21 — drops the old table, undo: restore the dump'
  const numbers = (queue: string[]) =>
    livePrNumbers(
      model.buildRepoModel({ 'pod-docs/README.md': README, 'pod-docs/plans/archive/old.md': archived, 'pod-docs/handoff-queue.md': ['# Handoff Queue', '', ...queue, ''].join('\n') }),
    )

  test('the final PR and the door PR are asked by number while the entry is pending, whatever the plan, once', () => {
    // The archived plan gives nothing else.
    expect(numbers([note(COMPLETE), note(DOOR)])).toEqual([20, 21])
    expect(numbers([note(DOOR, 'pending', ''), note(DOOR)])).toEqual([21])
  })

  test('not once resolved, nor for a PR another note names', () => {
    expect(numbers([note(COMPLETE, '2026-10-21 — final PR merged'), note(DOOR, '2026-10-21 — accepted, PR #21 merged')])).toEqual([])
    expect(numbers([note('gate 7 (plan-complete): merge the staging PR https://github.com/o/r/pull/22'), note('PR #23 waits')])).toEqual([])
  })
})
