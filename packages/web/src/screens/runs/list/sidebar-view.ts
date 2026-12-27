// The sidebar as repos with their runs under them. Repos keep the Board's order (by name, then path, set by the server),
// so no activity, state, or pick moves one. Inside a repo, the newest activity is first. Pure; RunsList.tsx draws it.

import {
  rowSessions,
  runActivity,
  runName,
  sessionDot,
  sessionView,
  shownSession,
  waitingEntries,
  type BoardRepo,
  type HostedSession,
  type RunState,
  type RunSummary,
  type SessionDot,
  type Unsupported,
} from '@openaflow/model'
import { hashFor } from '../../../selection.ts'
import { sessionName } from '../flow/plan-view.ts'
import { repoHints } from '../repo-hints.ts'
import { runChip } from '../runs-view.ts'

/** A run's status as a shape: a turning ring, a solid dot, a dot with an exclamation mark, and a hollow circle. */
export type Sign = 'running' | 'needs-you' | 'blocked' | 'idle'

/** One run, or the repo's session that joins no run. `word`: its status in words, for hover and screen readers. */
export type SidebarRun = { run: RunSummary; href: string; name: string; sign: Sign; word: string }

export type RepoGroup = {
  repo: BoardRepo
  /** The repo's own row: its page is `href`. */
  row: RunSummary
  href: string
  /** What tells it from another repo of the same name. */
  hint?: string
  runs: SidebarRun[]
  /** Why the app can't show its runs, in a few words. */
  trouble?: string
  /** How many notes for the whole repo wait on you. */
  notes: number
  /** One of its runs needs you, or is blocked: a folded repo shows a dot. */
  needsYou: boolean
}

const SIGNS: Record<RunState, Sign> = { running: 'running', 'needs-you': 'needs-you', blocked: 'blocked', idle: 'idle', error: 'blocked', unsupported: 'needs-you' }
const SESSION_STATE: Record<SessionDot, RunState> = { run: 'running', you: 'needs-you', idle: 'idle' }

/** The state of a session that joins no run. The repo's row can say something else: that its docs can't be read. */
export const sessionState = (s: HostedSession, now: number): RunState => SESSION_STATE[sessionDot(sessionView(s, now))]

const TROUBLE: Record<Unsupported, string> = {
  'no-state': 'No docs yet: start with Map',
  'old-state': 'Old docs: start with Map',
  'newer-state': 'Update OpenAFlow to see its runs',
  'old-pod': 'Update pod to see its runs',
  'no-workflow': 'Not set up yet',
}

const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)

function troubleOf(row: RunSummary): string | undefined {
  if (row.state === 'error') return capital(row.where)
  return row.state === 'unsupported' && row.unsupported !== undefined ? TROUBLE[row.unsupported] : undefined
}

/** Whether a row is this repo's. Board ids are unique; if two repos ever share one, the name tells them apart. */
const isOf = (repo: BoardRepo) => (r: RunSummary) => r.repoId === repo.id && r.repo === repo.name

/**
 * When a session last did something you would look for: its start, its end, or the turn that ended or asks you. A turn at
 * work doesn't count: each of its steps would swap two busy runs under the pointer.
 */
const sessionAt = (s: HostedSession) => Math.max(s.startedAt, s.endedAt ?? 0, s.turn && s.turn.state !== 'working' ? s.turn.at : 0)

/** Every repo on the Board, with its runs. `rows`: `listRows`, newest first, which gives the order of runs with the same time. */
export function repoGroups(repos: readonly BoardRepo[], rows: readonly RunSummary[], now: number): RepoGroup[] {
  const hints = repoHints(repos)
  return repos.map((repo) => {
    const mine = rows.filter(isOf(repo))
    const row = mine.find((r) => r.plan === undefined) ?? { repoId: repo.id, repo: repo.name, where: '', state: 'idle' as const }
    const entry = (run: RunSummary, name: string, state: RunState): SidebarRun => ({ run, href: hashFor(run), name, sign: SIGNS[state], word: runChip(state).label })
    const timed = mine.filter((r) => r.plan !== undefined).map((r) => ({ at: Math.max(runActivity(repo, r) ?? 0, ...rowSessions(repo, r.plan, now).map(sessionAt)), item: entry(r, runName(r, repo), r.state) }))
    // A session shows also in a repo whose docs can't be read: you can talk in any repo.
    const session = shownSession(rowSessions(repo, undefined, now))
    if (session) timed.push({ at: sessionAt(session), item: entry(row, sessionName(session), sessionState(session, now)) })
    const runs = timed.sort((a, b) => b.at - a.at).map((t) => t.item)
    const hint = hints.get(repo.path)
    const trouble = troubleOf(row)
    return {
      repo,
      row,
      href: hashFor(row),
      ...(hint === undefined ? {} : { hint }),
      runs,
      ...(trouble === undefined ? {} : { trouble }),
      notes: waitingEntries(repo, row, now).length,
      needsYou: runs.some((r) => r.sign === 'needs-you' || r.sign === 'blocked'),
    }
  })
}

/**
 * The sidebar from top to bottom, for where the page goes when a run or a repo leaves: each repo's runs, or its own page
 * when it has none. The open page (`selected`) is always there, so that "the next one" has a place to count from.
 */
export const sidebarOrder = (groups: readonly RepoGroup[], selected: RunSummary | undefined): RunSummary[] =>
  groups.flatMap((g) => {
    const runs = g.runs.map((r) => r.run)
    return runs.length === 0 || (g.row === selected && !runs.includes(g.row)) ? [g.row, ...runs] : runs
  })
