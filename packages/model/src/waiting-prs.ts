// PRs waiting on you: the one rule for which PRs the human merges from the board.
// The final PR (a pending hand-back), the staging → main PR once the final PR merged, a reviewed fix
// PR, and a wave handed back.
// Imports only pipeline.ts and fix-runs.ts, so runs.ts can use the same rules without a cycle.
// Pure. The rules and why are in .openaflow/workflows/claude-pod/state/feature-details/runs-and-pipeline.md.

import type { BoardRepo } from './board.ts'
import { fixCheckingPrs, fixDraftPrs, fixPrElsewhere, fixWaitingPrs, goneRefs, listedFixRuns, oneOffKind } from './fix-runs.ts'
import { finalCheckingPr, finalDraftPr, finalWaitingPr, hasRow, isRun, planPrElsewhere, stagingDraftPr, stagingWaitingPr, waveDraftPr, waveWaitingPr } from './pipeline.ts'
import type { PlanModel } from './run-model.ts'
import { namesOf, rowOf } from './run-parts.ts'

/**
 * `run`: what the row of the run goes by, a plan slug or a branch. `kind`: of the work, `task` or `fix` for a branch.
 * `reviewSkipped` only on a one-off PR that waits with no review: `--no-review`, and no reviewer joined.
 */
export type WaitingPr = { kind: 'wave' | 'fix' | 'task' | 'final' | 'staging'; number: number; url?: string; run: string; sprint?: string; wave?: number; reviewSkipped?: true }

/** Where each kind of PR is read. */
type Reads = { wave: typeof waveWaitingPr; final: typeof finalWaitingPr; staging: typeof stagingWaitingPr; branch: typeof fixWaitingPrs }
const WAITING: Reads = { wave: waveWaitingPr, final: finalWaitingPr, staging: stagingWaitingPr, branch: fixWaitingPrs }
const DRAFTS: Reads = { wave: waveDraftPr, final: finalDraftPr, staging: stagingDraftPr, branch: fixDraftPrs }
const none = () => undefined
const CHECKING: Reads = { wave: none, final: finalCheckingPr, staging: none, branch: fixCheckingPrs }

/**
 * Every PR of the repo waiting on you to merge: for each listed plan in model order, its current
 * sprint's handed-back waves in wave order, then its final PR, then its staging branch's open PR to main
 * (several plans that share one staging branch each list it); then each reviewed PR on another branch of
 * a listed run (not while pod still works on the fixes its review asked for). `url` only when gh knows it.
 */
export const waitingPrs = (repo: BoardRepo, now: number): WaitingPr[] => handedPrs(repo, now, WAITING)

/** The PRs that would wait on you, but that are drafts on GitHub. Nothing offers their merge. */
export const draftPrs = (repo: BoardRepo, now: number): WaitingPr[] => handedPrs(repo, now, DRAFTS)

/** The PRs that would wait on you, but that pod waits for the checks of. Nothing offers their merge. */
export const checkingPrs = (repo: BoardRepo, now: number): WaitingPr[] => handedPrs(repo, now, CHECKING)

function handedPrs(repo: BoardRepo, now: number, reads: Reads): WaitingPr[] {
  const out: WaitingPr[] = []
  const add = (pr: WaitingPr) => {
    const url = repo.prs.find((p) => p.number === pr.number)?.url
    out.push(url === undefined ? pr : { ...pr, url })
  }
  for (const plan of repo.model.plans) for (const pr of planHandedPrs(repo, plan, now, reads)) add(pr)
  const withPlan = repo.saved ? [...repo.model.plans.filter((p) => hasRow(repo, p, now)).map((p) => p.slug), ...goneRefs(repo)] : []
  for (const run of [...withPlan, ...listedFixRuns(repo, now)]) {
    for (const { pr, isUnreviewed } of reads.branch(repo, run, now)) {
      // Any reviewer brings back the reviewed rule (fix-runs.ts), so the flag alone isn't enough.
      const skipped = pr.reviewSkipped === true && isUnreviewed
      // A PR has one Merge, also when two branches of the run were found with it.
      if (!out.some((p) => p.number === pr.number)) add({ kind: oneOffKind(pr.branch ?? run) ?? 'task', number: pr.number, run, ...(skipped ? { reviewSkipped: true as const } : {}) })
    }
  }
  return out
}

/** Those of one plan, when it is a run in the list, or beside the one that the run goes by. */
export const planWaitingPrs = (repo: BoardRepo, plan: PlanModel, now: number): WaitingPr[] => planHandedPrs(repo, plan, now, WAITING)

/** The same of one plan, for its drafts. */
export const planDraftPrs = (repo: BoardRepo, plan: PlanModel, now: number): WaitingPr[] => planHandedPrs(repo, plan, now, DRAFTS)

function planHandedPrs(repo: BoardRepo, plan: PlanModel, now: number, reads: Reads): WaitingPr[] {
  if (!isRun(repo, plan, now)) return []
  const run = rowOf(repo, plan.slug)
  const sprint = plan.sprints.find((s) => s.slug === plan.currentSprint)
  const waves = (sprint?.waves ?? []).flatMap((w): WaitingPr[] => {
    const number = reads.wave(repo, plan, sprint!, w, now)
    return number === undefined ? [] : [{ kind: 'wave', number, run, sprint: sprint!.slug, wave: w.wave }]
  })
  const final = reads.final(repo, plan, now)
  const staging = reads.staging(repo, plan, now)
  return [...waves, ...(final === undefined ? [] : [{ kind: 'final' as const, number: final, run }]), ...(staging === undefined ? [] : [{ kind: 'staging' as const, number: staging, run }])]
}

/** The PR of the run that would wait on you, but an agent of another run works on its branch. Nothing offers it meanwhile. */
export function prElsewhere(repo: BoardRepo, run: string, now: number): number | undefined {
  const names = namesOf(repo, run)
  const plan = repo.model.plans.filter((p) => names.includes(p.slug)).map((p) => planPrElsewhere(repo, p, now)).find((n) => n !== undefined)
  return plan ?? fixPrElsewhere(repo, run, now)
}
