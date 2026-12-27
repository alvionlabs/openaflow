// How long a finished run of the app stays on the board when no port claim names it. pod's claim says so when the app can
// read one; else the run's PR and what pod's cleanup leaves behind say it. Plans (pipeline.ts) and one-off runs
// (fix-runs.ts) share this one rule, and the server asks gh only about the runs it can list.
// Pure. The rules and why are in .openaflow/workflows/claude-pod/state/feature-details/runs-and-pipeline.md.

import type { AgentRun, BoardRepo, HostedSession, PrStatus } from './board.ts'

/** The longest a finished run with no claim stays after its last activity, when nothing says that pod cleaned up. */
export const LEFTOVER_MS = 7 * 24 * 60 * 60 * 1000

/** What the rule needs to know of one run. `branch`: its head branch, which is its name. */
export type UnclaimedRun = {
  branch: string
  pr: PrStatus | undefined
  /** An agent of the run runs now. */
  working: boolean
  /** The run's own agents. */
  agents: readonly AgentRun[]
  /** The app's sessions that named the run or hold one of its agents. */
  sessions: readonly HostedSession[]
  /** Any other time the run did something. */
  times?: readonly (number | undefined)[]
}

/** The app's sessions, in any state, that named `run` or hold the session of one of its agents (`isOwn`). */
export function appSessionsOf(repo: Pick<BoardRepo, 'hosted' | 'agents'>, run: string, isOwn: (a: AgentRun) => boolean): HostedSession[] {
  const held = new Set(repo.agents.filter((a) => a.session !== '' && isOwn(a)).map((a) => a.session))
  return (repo.hosted ?? []).filter((s) => s.plans?.some((p) => p.slug === run) || s.sessions.some((id) => held.has(id)))
}

/** The newest of the times that are known. */
const newest = (times: readonly (number | undefined)[]): number | undefined => {
  const known = times.filter((t): t is number => t !== undefined && Number.isFinite(t))
  return known.length > 0 ? Math.max(...known) : undefined
}

/**
 * Whether the run can still be on the board, whatever its PR says. pod's cleanup deletes the local branch, so a run with
 * no branch is over, unless an agent of it runs: a new engineer makes the branch a moment after its start. A repo whose
 * branches can't be read gives no answer, so its runs can still be there.
 */
export const canStay = (repo: Pick<BoardRepo, 'branches'>, run: Pick<UnclaimedRun, 'branch' | 'working'>): boolean =>
  run.working || repo.branches === undefined || repo.branches.includes(run.branch)

/**
 * Whether a finished run that no claim names stays on the board. First match wins:
 * - pod cleaned up (`canStay`): gone.
 * - Its PR is open, or an agent of it runs: stays.
 * - You told pod to go on after the merge, and that turn ended (`continuedAt`): gone, because pod did what it could. While
 *   gh hasn't said how the PR stands, a `continue` after the run's last agent counts the same.
 * - It did something in the last LEFTOVER_MS: stays. So a cleanup that never comes, or a gh that never answers, ends too.
 */
export function staysUnclaimed(repo: Pick<BoardRepo, 'branches' | 'ghReads'>, run: UnclaimedRun, now: number): boolean {
  const { pr, working, agents, sessions, times = [] } = run
  if (!canStay(repo, run) || (working && pr?.state === 'merged' && repo.branches?.includes(run.branch) === false)) return false
  if (pr?.state === 'open' || working) return true
  const lastAgent = newest(agents.map((a) => a.lastAt))
  const hasNoPr = !pr && (repo.ghReads ?? []).some((ask) => 'branch' in ask && ask.branch === run.branch && ask.read)
  const continued = newest(sessions.map((s) => s.continuedAt))
  if (!hasNoPr && continued !== undefined && continued > (pr?.mergedAt ?? lastAgent ?? Number.NEGATIVE_INFINITY)) return false
  const last = newest([lastAgent, pr?.openedAt, pr?.mergedAt, ...times])
  return last !== undefined && now - last < LEFTOVER_MS
}
