import { appendFileSync, mkdirSync, mkdtempSync, realpathSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { buildRepoModel, repoPathKey, type AutoToggle, type AutoToggleView, type Board, type BoardRepo, type NewActionEntry, type PrStatus, type SendTrouble } from '@openaflow/model'
import { createAutoContinueStore, type AutoContinueStore } from '../src/auto-continue/auto-continue-store.ts'
import { createIdleCheck } from '../src/sessions/session-activity.ts'
import { projectDirName } from '../src/sessions/session-paths.ts'
import { createRestCheck } from '../src/sessions/session-rest.ts'
import { createHookReader, hostedSession, type StoredSession } from '../src/sessions/session-store.ts'
import type { Key } from '../src/sessions/terminal-channel.ts'

// One repo with a run in a live session, for the tests of a send: real hook files, transcripts, and toggle file in a temp
// folder, and a fake terminal host. Never a real claude.

export const NOW = Date.UTC(2026, 11, 26, 12)
export const MIN = 60_000
export const M = '11111111-1111-4111-8111-111111111111'
export const S = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
/** The key of a stop after PR 7's merge. */
export const MERGED = 'wave-merged:7'
export const PATH = '/r'
/** The payload of a `Stop` with no background work and no wake-up left. */
export const NOTHING_LEFT = { background_tasks: [], session_crons: [] }

type RepoOpts = { autopilot?: boolean; pr?: number; prState?: PrStatus['state']; fresh?: boolean; nextSprint?: boolean }

/** Plan alpha in sprint one, whose wave-1 PR merged. `fresh`: no sprint has started, so pod waits for `go`. `nextSprint`: sprint one is done, and two has no doc yet. */
export function planAlpha({ autopilot, pr = 7, prState = 'merged', fresh, nextSprint }: RepoOpts = {}): BoardRepo {
  const mark = autopilot ? ['<!-- autopilot-run: started=2026-12-26T00:00:00Z sprints=1 waves=1 -->', ''] : []
  const files: Record<string, string> = {
    'pod-docs/README.md': '# pod docs\n\npod docs: 2\n',
    'pod-docs/handoff-queue.md': '',
    'pod-docs/plans/alpha.md': ['# Plan: Alpha', '', '_Generated: 2026-12-01 · Status: active_', '', ...mark, '## Sprint sequence', '', '| Sprint | Goal | Status | Depends on |', '|---|---|---|---|', `| one | g | ${fresh ? 'planned' : nextSprint ? 'done' : 'active'} | — |`, ...(nextSprint ? ['| two | g | planned | one |'] : []), ''].join('\n'),
  }
  if (!fresh && !nextSprint) {
    const row = autopilot ? '| 1 | A1 | T | one-A1 | — | in progress | — |' : `| 1 | A1 | T | one-A1 | [#${pr}](https://github.com/o/r/pull/${pr}) | pushed | — |`
    files['pod-docs/sprints/one.md'] = ['# Sprint: one', '', '_From plan: pod-docs/plans/alpha.md · Slug: one · Status: active · Generated: 2026-12-01_', '', ...mark, '## Status board', '', '| Wave | Slice | Title | Branch | PR | Status | Depends on |', '|---|---|---|---|---|---|---|', row, ''].join('\n')
  }
  const prs: PrStatus[] = autopilot || fresh || nextSprint ? [] : [{ number: pr, state: prState, checks: 'pass', checkedAt: NOW }]
  return { id: 'id-r', name: 'r', path: PATH, source: 'registered', model: buildRepoModel(files), agents: [], prs, claims: [] }
}

/** The host's side of the input requests (service.ts of pty-host), with a log of what reaches Claude. */
function fakeHost() {
  const host = {
    keys: [] as Key[],
    seq: 0,
    /** What went into the terminal, one entry per write. */
    writes: [] as string[],
    held: undefined as string | undefined,
    /** Runs in place of an answer: throw to refuse, or wait. */
    on: {} as { keys?: () => Promise<void> | void; type?: () => Promise<void> | void; enter?: () => Promise<void> | void; release?: () => Promise<void> | void },
    /** What Claude does with the text once Enter came. */
    onSubmit: (_text: string): void => {},
    press(...keys: [at: number, kind: Key['kind']][]) {
      for (const [at, kind] of keys) host.keys.push({ at, kind })
      host.seq += keys.length
    },
  }
  const terminals = {
    async keys() {
      await host.on.keys?.()
      return { keys: [...host.keys], seq: host.seq }
    },
    async type(_id: string, text: string, seq: number) {
      await host.on.type?.()
      if (host.held !== undefined) throw new Error('busy')
      if (seq !== host.seq) throw new Error('typed')
      host.writes.push(text)
      host.held = text
    },
    async enter() {
      await host.on.enter?.()
      if (host.held === undefined) throw new Error('not held')
      const text = host.held
      host.writes.push('\r')
      host.held = undefined
      host.onSubmit(text)
    },
    async release() {
      await host.on.release?.()
      if (host.held === undefined) throw new Error('not held')
      host.held = undefined
      host.press([NOW, 'text'])
    },
  }
  return Object.assign(host, { terminals })
}

const blockedField = (blocked: AutoToggleView['blocked']) => (blocked ? { blocked } : {})

export type SendWorld = ReturnType<typeof sendWorld>

/** The world at a stop: the session got `/pod:code alpha`, and its turn ended 5 minutes ago with quiet transcripts. */
export function sendWorld(o: RepoOpts = {}) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'openaflow-send-')))
  const hooksDir = join(root, 'hooks')
  const claudeDir = join(root, 'claude')
  mkdirSync(hooksDir)
  const project = join(claudeDir, 'projects', projectDirName(PATH))
  mkdirSync(project, { recursive: true })
  const clock = { now: NOW }
  const now = () => clock.now
  const records: StoredSession[] = [{ marker: M, repoPath: PATH, sessionId: S, skill: 'plan', startedAt: NOW - 60 * MIN, state: 'live', pid: 5 }]
  const hooks = createHookReader(hooksDir)
  const toggleFile = join(root, 'auto-continue.json')
  const logged: NewActionEntry[] = []
  const host = fakeHost()

  const hookLine = (at: number, event: string, payload: Record<string, unknown> = {}, marker = M) =>
    appendFileSync(join(hooksDir, `${marker}.jsonl`), JSON.stringify({ v: 1, at, payload: { hook_event_name: event, session_id: S, ...payload } }) + '\n')
  const transcript = (at: number, session = S) => {
    const file = join(project, `${session}.jsonl`)
    writeFileSync(file, '{}\n')
    utimesSync(file, new Date(at), new Date(at))
  }
  /** The transcript of a subagent of the session, of no pod type, last written at `at`. */
  const subagent = (name: string, at: number, ended: boolean) => {
    const file = join(project, S, 'subagents', dirname(name), `agent-${name.split('/').at(-1)}.jsonl`)
    mkdirSync(dirname(file), { recursive: true })
    const last = { type: 'assistant', timestamp: new Date(at).toISOString(), message: { content: [], stop_reason: ended ? 'end_turn' : 'tool_use' } }
    writeFileSync(file, JSON.stringify(last) + '\n')
    utimesSync(file, new Date(at), new Date(at))
  }
  hookLine(NOW - 60 * MIN, 'SessionStart', { source: 'startup' })
  hookLine(NOW - 59 * MIN, 'UserPromptSubmit', { prompt: '/pod:code alpha' })
  hookLine(NOW - 5 * MIN, 'Stop')
  transcript(NOW - 5 * MIN)
  host.onSubmit = (text) => hookLine(NOW, 'UserPromptSubmit', { prompt: text })

  const world = {
    root,
    clock,
    records,
    hooks,
    host,
    logged,
    hookLine,
    transcript,
    subagent,
    toggleFile,
    store: createAutoContinueStore({ file: toggleFile }) as AutoContinueStore,
    /** The docs and PRs. A change shows on the Board after a `rebuild`, as in the app. */
    repo: planAlpha(o),
    board: undefined as unknown as Board,
    rebuilds: 0,
    subscribers: new Set<(b: Board) => void>(),
    /** What the send path and the check say of themselves on the Board. */
    troubles: async (): Promise<SendTrouble[]> => [],
    blockedOf: (_path: string, _run: string): AutoToggleView['blocked'] => undefined,
    toggles: undefined as (() => AutoToggle[]) | undefined,
    async rebuild() {
      world.rebuilds++
      const hosted = await Promise.all(records.map(async (r) => ({ ...hostedSession(r, await hooks.read(r.marker)), ...(r.state === 'live' ? {} : { resume: 'ok' as const }) })))
      const sendTrouble = await world.troubles()
      const repo: BoardRepo = { ...world.repo, hosted, ...(sendTrouble.length > 0 ? { sendTrouble } : {}) }
      const autoContinue = (world.toggles ?? world.store.list)().flatMap(({ path, ...t }) => (path === repoPathKey(repo) ? [{ repoId: repo.id, ...t, ...blockedField(world.blockedOf(path, t.run)) }] : []))
      world.board = { generatedAt: now(), gh: 'ok', repos: [repo], autoContinue }
      // oxlint-disable-next-line unicorn/no-useless-spread -- a snapshot, as the watcher's.
      for (const fn of [...world.subscribers]) fn(world.board)
    },
    /** What the gate and the send path read, as start-server.ts wires them. */
    deps: () => ({
      board: () => world.board,
      sessions: () => records,
      hooks,
      idle: createIdleCheck({ claudeDir, now }),
      rested: createRestCheck({ claudeDir, now }),
      now,
      terminals: host.terminals,
      rebuild: world.rebuild,
      log: { append: async (e: NewActionEntry) => (logged.push(e), true) },
      store: world.store,
      pauseMs: 5,
      confirmMs: 250,
    }),
    remove: () => rmSync(root, { recursive: true, force: true }),
  }
  return world
}
