// A run's human name, the same in the page's run header, its place in the sidebar, and the desktop shell's toasts.

import type { BoardRepo } from './board.ts'
import { fixPr } from './fix-runs.ts'
import type { RunSummary } from './runs.ts'

/** A conventional-commit prefix: a known type, an optional `(scope)`, an optional `!`, then `:`. */
const COMMIT_PREFIX = /^(feat|fix|docs|style|refactor|perf|test|build|ci|chore|revert)(\([^)]*\))?!?:\s*/i

const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)

/** `sprint-column` → `Sprint column`. */
const readable = (slug: string) => capital(slug.replace(/[-_]+/g, ' ').trim())

/**
 * The run's human name, the same in the run header and its place in the sidebar: the plan's title; a fix run's
 * PR title without its prefix, kept as written, else its slug made readable; a repo row's repo. With no
 * repo (not on the Board yet), what the run summary alone says.
 */
export function runName(run: RunSummary, repo: BoardRepo | undefined): string {
  if (run.fix !== undefined) {
    const pr = repo && run.plan !== undefined ? fixPr(repo, run.plan)?.title?.replace(COMMIT_PREFIX, '').trim() : undefined
    return pr || readable(run.fix)
  }
  if (run.plan === undefined) return run.repo
  return run.title ?? repo?.model.plans.find((p) => p.slug === run.plan)?.title ?? readable(run.plan)
}
