import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { BoardRepo, HostedSession } from '../src/board.ts'

/** Repo-relative path → file text, as the Shared contract's Repo snapshot. */
export type RepoFiles = Record<string, string>

const FIXTURES = join(dirname(fileURLToPath(import.meta.url)), '..', 'fixtures')

/** The fixture repos: each folder directly under `fixtures/`. */
function fixtureNames(): string[] {
  return readdirSync(FIXTURES, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
}

function filesUnder(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = join(dir, entry.name)
    return entry.isDirectory() ? filesUnder(full) : [full]
  })
}

/** One fixture repo's files, keyed by path from the repo root with `/` on every OS. */
export function loadFixture(name: string): RepoFiles {
  // Only a folder name listed under fixtures/ counts, so `../x` or `a/b` can't reach elsewhere.
  if (!fixtureNames().includes(name)) {
    throw new Error(`unknown fixture "${name}"; known: ${fixtureNames().join(', ')}`)
  }
  const root = join(FIXTURES, name)
  const files: RepoFiles = {}
  for (const file of filesUnder(root).sort()) {
    if (!statSync(file).isFile()) continue
    files[relative(root, file).split(/[\\/]/).join('/')] = readFileSync(file, 'utf8')
  }
  return files
}

/** A test session's times: older than any agent, so it never decides which run another session joins. */
const APP_SESSION_AT = 1

/**
 * The repo with one more session of the app: live, hooked, prompted, and it named `run` (a plan slug, or a one-off run's
 * claim name), so the run shows on the board. It holds no agent and has no `turn`.
 */
export function withAppSession(repo: BoardRepo, run: string, over: Partial<HostedSession> = {}): BoardRepo {
  const sessionId = over.sessionId ?? `app-${run}`
  const session: HostedSession = {
    marker: `mark-${run}`,
    sessionId,
    liveSession: sessionId,
    sessions: [sessionId],
    skill: 'plan',
    startedAt: APP_SESSION_AT,
    state: 'live',
    hooked: true,
    prompted: true,
    plans: [{ slug: run, at: APP_SESSION_AT }],
    ...over,
  }
  return { ...repo, hosted: [...(repo.hosted ?? []), session] }
}

/**
 * `withAppSession` with one session for the whole repo: it named every plan and every claim, so each one can show. A repo
 * whose test sets `hosted` itself stays as it is; `hosted: []` gives runs from another terminal.
 */
export function withAppRuns(repo: BoardRepo): BoardRepo {
  const runs = new Set([...repo.model.plans.map((p) => p.slug), ...repo.claims.map((c) => c.plan)])
  if (repo.hosted !== undefined || runs.size === 0) return repo
  return withAppSession(repo, 'every-run', { plans: [...runs].map((slug) => ({ slug, at: APP_SESSION_AT })) })
}

/**
 * The files of one ended app session for each of `plans`, in a test's own config folder: the records in `sessions.json`
 * and the hook lines. A server that starts on that folder lists those runs: one session is one run. Write it before the
 * start: a desktop server reads `sessions.json` once.
 */
export function writeAppSession(configDir: string, repoPath: string, plans: string[]): void {
  mkdirSync(join(configDir, 'hooks'), { recursive: true })
  const sessions = plans.map((plan, i) => {
    const end = String(i).padStart(2, '0')
    const marker = `0a0a0a0a-0a0a-4a0a-8a0a-0a0a0a0a0a${end}`
    const sessionId = `0b0b0b0b-0b0b-4b0b-8b0b-0b0b0b0b0b${end}`
    const payloads = [
      { hook_event_name: 'SessionStart', session_id: sessionId, source: 'startup' },
      { hook_event_name: 'UserPromptSubmit', session_id: sessionId, prompt: `/pod:code ${plan}` },
      { hook_event_name: 'Stop', session_id: sessionId, background_tasks: [], session_crons: [] },
    ]
    writeFileSync(join(configDir, 'hooks', `${marker}.jsonl`), payloads.map((payload) => JSON.stringify({ v: 1, at: APP_SESSION_AT, payload })).join('\n') + '\n')
    return { marker, repoPath, sessionId, skill: 'plan', startedAt: APP_SESSION_AT, state: 'ended', endedAt: APP_SESSION_AT + 1 }
  })
  writeFileSync(join(configDir, 'sessions.json'), JSON.stringify({ v: 1, sessions }))
}
