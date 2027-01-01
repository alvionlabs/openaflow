// A run's human name, the same in the page's run header, its place in the sidebar, and the desktop shell's toasts.

import type { BoardRepo, HostedSession } from './board.ts'
import { savedRun } from './hosted.ts'
import { runParts } from './run-parts.ts'
import { isRepoRow, type RunSummary } from './runs.ts'
import { SKILLS } from './skills.ts'

/** A conventional-commit prefix: a known type, an optional `(scope)`, an optional `!`, then `:`. */
const COMMIT_PREFIX = /^(feat|fix|docs|style|refactor|perf|test|build|ci|chore|revert)(\([^)]*\))?!?:\s*/i

const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)

/** `sprint-column` → `Sprint column`. */
const readable = (slug: string) => capital(slug.replace(/[-_]+/g, ' ').trim())

/** The name of a session by the kind of work it started with: `Talk`, or `Plan session`. */
export function sessionName(session: Pick<HostedSession, 'skill'>): string {
  const label = SKILLS.find((s) => s.id === session.skill)?.label
  return session.skill === 'plain' || label === undefined ? (label ?? 'Session') : `${label} session`
}

/** The kind of work that a run with no plan yet started with: its first session that the app still has a record of. */
function workName(run: RunSummary, repo: BoardRepo | undefined): string {
  const saved = repo && savedRun(repo, run)
  const first = saved?.sessions.map((marker) => repo?.hosted?.find((s) => s.marker === marker)).find((s) => s !== undefined)
  if (first) return sessionName(first)
  return saved?.kind === 'talk' ? sessionName({ skill: 'plain' }) : 'Session'
}

/**
 * The run's human name, the same in the run header and its place in the sidebar: its saved name; else the plan's title; a fix run's
 * PR title without its prefix, kept as written, else its slug made readable; a run with no plan yet, its
 * kind of work; a repo row's repo. With no
 * repo (not on the Board yet), what the run summary alone says.
 */
export function runName(run: RunSummary, repo: BoardRepo | undefined): string {
  if (run.name) return run.name
  if (run.fix !== undefined) {
    const pr = repo && run.plan !== undefined ? runParts(repo, run.plan).find((p) => p.pr)?.pr?.title?.replace(COMMIT_PREFIX, '').trim() : undefined
    return pr || readable(run.fix)
  }
  if (isRepoRow(run)) return run.repo
  if (run.plan === undefined) return workName(run, repo)
  return run.title ?? repo?.model.plans.find((p) => p.slug === run.plan)?.title ?? readable(run.plan)
}
