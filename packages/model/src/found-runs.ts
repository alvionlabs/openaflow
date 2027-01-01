// What the found runs share, plans (pipeline.ts) and one-off runs (fix-runs.ts): which sessions of the app are theirs, and
// whether pod cleaned one up.
// Pure. The rules and why are in .openaflow/workflows/claude-pod/state/feature-details/runs-and-pipeline.md.

import type { AgentRun, BoardRepo, HostedSession } from './board.ts'
import { branchesOf } from './run-branches.ts'

/** The app's sessions, in any state, that named `run` or hold the session of one of its agents (`isOwn`). */
export function appSessionsOf(repo: Pick<BoardRepo, 'hosted' | 'agents' | 'saved'>, run: string, isOwn: (a: AgentRun) => boolean): HostedSession[] {
  const held = new Set(repo.agents.filter((a) => a.session !== '' && isOwn(a)).map((a) => a.session))
  const names = branchesOf(repo, run)
  return (repo.hosted ?? []).filter((s) => s.plans?.some((p) => names.includes(p.slug)) || s.sessions.some((id) => held.has(id)))
}

/**
 * The run can still be there. pod's cleanup deletes the local branch, so a run with no branch is over, unless an agent of
 * it runs: a new engineer makes the branch a moment after its start. A repo whose branches can't be read gives no answer,
 * so its runs can still be there. `branch`: the run's head branch, which is its name.
 */
export const canStay = (repo: Pick<BoardRepo, 'branches'>, run: { branch: string; working: boolean }): boolean =>
  run.working || repo.branches === undefined || repo.branches.includes(run.branch)
