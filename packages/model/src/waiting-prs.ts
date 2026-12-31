// PRs waiting on you: the one rule for which PRs the human merges from the board.
// The final PR (a pending hand-back), the staging → main PR once the final PR merged, a reviewed fix
// PR, and a wave handed back.
// Imports only pipeline.ts and fix-runs.ts, so runs.ts can use the same rules without a cycle.
// Pure. The rules and why are in .openaflow/workflows/claude-pod/state/feature-details/runs-and-pipeline.md.

import type { BoardRepo } from './board.ts'
import { fixPrElsewhere, fixRunAgents, fixWaitingPr, listedFixRuns, oneOffKind } from './fix-runs.ts'
import { finalWaitingPr, isRun, planPrElsewhere, stagingWaitingPr, waveWaitingPr } from './pipeline.ts'

/**
 * `run` is the plan slug, or a one-off run's claim name (`task-<slug>` or `fix-<slug>`); `kind` is then that run's kind.
 * `reviewSkipped` only on a one-off PR that waits with no review: `--no-review`, and no reviewer joined.
 */
export type WaitingPr = { kind: 'wave' | 'fix' | 'task' | 'final' | 'staging'; number: number; url?: string; run: string; sprint?: string; wave?: number; reviewSkipped?: true }

/**
 * Every PR of the repo waiting on you to merge: for each listed plan in model order, its current
 * sprint's handed-back waves in wave order, then its final PR, then its staging branch's open PR to main
 * (several plans that share one staging branch each list it); then each listed fix run's reviewed
 * PR (not while pod still works on the fixes its review asked for). `url` only when gh knows it.
 */
export function waitingPrs(repo: BoardRepo, now: number): WaitingPr[] {
  const out: WaitingPr[] = []
  const add = (pr: WaitingPr) => {
    const url = repo.prs.find((p) => p.number === pr.number)?.url
    out.push(url === undefined ? pr : { ...pr, url })
  }
  for (const plan of repo.model.plans) {
    if (!isRun(repo, plan, now)) continue
    const sprint = plan.sprints.find((s) => s.slug === plan.currentSprint)
    for (const w of sprint?.waves ?? []) {
      const n = waveWaitingPr(repo, plan, sprint!, w, now)
      if (n !== undefined) add({ kind: 'wave', number: n, run: plan.slug, sprint: sprint!.slug, wave: w.wave })
    }
    const final = finalWaitingPr(repo, plan, now)
    if (final !== undefined) add({ kind: 'final', number: final, run: plan.slug })
    const staging = stagingWaitingPr(repo, plan, now)
    if (staging !== undefined) add({ kind: 'staging', number: staging, run: plan.slug })
  }
  for (const name of listedFixRuns(repo, now)) {
    const pr = fixWaitingPr(repo, name, now)
    if (!pr) continue
    // Any reviewer brings back the reviewed rule (fix-runs.ts), so the flag alone isn't enough.
    const skipped = pr.reviewSkipped === true && !fixRunAgents(repo, name).some((a) => /(^|:)reviewer$/.test(a.type))
    add({ kind: oneOffKind(name) ?? 'fix', number: pr.number, run: name, ...(skipped ? { reviewSkipped: true as const } : {}) })
  }
  return out
}

/** The PR of the run that would wait on you, but an agent of another run works on its branch. Nothing offers it meanwhile. */
export function prElsewhere(repo: BoardRepo, run: string, now: number): number | undefined {
  const plan = repo.model.plans.find((p) => p.slug === run)
  if (plan) return planPrElsewhere(repo, plan, now)
  return oneOffKind(run) === undefined ? undefined : fixPrElsewhere(repo, run, now)
}
