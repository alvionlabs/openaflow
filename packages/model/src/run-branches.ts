// The branches of a run. Its `ref` names it for good, and its work can move to other branches (`SavedRun.branches`).
// Each place that needs a branch or a PR of a run asks here, and never takes the `ref` for the branch.
// Pure. The rules and why are in .openaflow/workflows/claude-pod/state/feature-details/saved-runs.md, section "Branches of a run".

import type { BoardRepo, PrStatus, SavedRun } from './board.ts'
import { prByBranch } from './pipeline.ts'

/** Every name that the run has: its `ref` and its branches. The last one is where the work is now. */
export const namesOf = ({ ref, branches = [] }: Pick<SavedRun, 'ref' | 'branches'>): string[] =>
  ref === undefined ? [] : branches.includes(ref) ? branches : [ref, ...branches]

/** The `ref` of the run that has this branch, else the name itself. */
export function refOf(repo: Pick<BoardRepo, 'saved'>, name: string): string {
  if (repo.saved?.some((r) => r.ref === name)) return name
  return repo.saved?.find((r) => namesOf(r).includes(name))?.ref ?? name
}

/** The branches of the run with this `ref`, the one where the work is now last. One that isn't saved has only its `ref`. */
export function branchesOf(repo: Pick<BoardRepo, 'saved'>, ref: string): string[] {
  const run = repo.saved?.find((r) => r.ref === ref)
  return run ? namesOf(run) : [ref]
}

/**
 * The PR of a one-off run: the one on the branch where the work is now. When gh says that this branch has none, one that
 * is open or merged on an earlier branch, the newest branch first. Before gh answered, none.
 */
export function branchPr(repo: Pick<BoardRepo, 'prs' | 'saved' | 'ghReads'>, ref: string): PrStatus | undefined {
  const [now, ...earlier] = [...branchesOf(repo, ref)].reverse()
  const pr = prByBranch(repo, now!)
  if (pr || earlier.length === 0 || repo.ghReads?.some((ask) => 'branch' in ask && ask.branch === now && !ask.read)) return pr
  return earlier.map((branch) => prByBranch(repo, branch)).find((p) => p !== undefined && p.state !== 'closed')
}
