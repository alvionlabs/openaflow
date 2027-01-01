// The names of a run, and the parts of its work. A run has one row, which goes by `SavedRun.ref`. Its session can work on more
// plans and branches than that one (`SavedRun.others`). A part is one branch of the run that is no plan, with its agents and
// its PR: each PR has its own review, and its own Merge.
// Pure. The rules and why are in .openaflow/workflows/claude-pod/state/feature-details/saved-runs.md, section "Whose agent".
// It imports pipeline.ts, fix-runs.ts, and run-agents.ts, which import this file: functions only, so the loop is safe.

import type { AgentRun, BoardRepo, PrStatus, SavedRun } from './board.ts'
import { isOneOffReviewer } from './fix-runs.ts'
import { isType, prByBranch } from './pipeline.ts'
import { namesRun, runAgents } from './run-agents.ts'

type Names = Pick<BoardRepo, 'model' | 'saved'>

/** The saved run that has the plan or branch, as its `ref` or beside it. */
export const runWith = (repo: Pick<BoardRepo, 'saved'>, name: string): SavedRun | undefined =>
  repo.saved?.find((r) => r.ref === name) ?? repo.saved?.find((r) => r.others?.includes(name))

/** What the row of the run with this plan or branch goes by. */
export const rowOf = (repo: Pick<BoardRepo, 'saved'>, name: string): string => runWith(repo, name)?.ref ?? name

/** Every plan and branch of the run that goes by `ref`, that one first. */
export const namesOf = (repo: Pick<BoardRepo, 'saved'>, ref: string): string[] => [ref, ...(repo.saved?.find((r) => r.ref === ref)?.others ?? [])]

const isPlan = (repo: Names, name: string) => repo.model.plans.some((p) => p.slug === name)

/** The branches of the run that are no plan. */
export const branchesOf = (repo: Names, ref: string): string[] => namesOf(repo, ref).filter((name) => !isPlan(repo, name))

/**
 * `name`: its branch. Missing: new work whose branch no agent named yet. `agents`: those that work on it, each in one part.
 * `unsure`: agents shown elsewhere in the run that name no branch, so they can have worked on this one too.
 */
export type RunPart = { name?: string; pr?: PrStatus; agents: AgentRun[]; unsure: AgentRun[] }

const startOf = (a: AgentRun) => a.startedAt ?? a.lastAt ?? Number.NEGATIVE_INFINITY
const isBuilder = (a: AgentRun) => isType(a, 'engineer')
const isReview = (a: AgentRun) => isOneOffReviewer(a)

/**
 * The parts of the run that goes by `ref`, in the order of its branches. The agents of a plan, and those that only it can
 * have, are in none.
 * 1. An agent is of the branch that it names.
 * 2. pod builds before it reviews. So a part with a review and no engineer takes the last one that began before that review
 *    and names no branch, or one with no PR and no review: the work moved, and that branch is no part of its own.
 * 3. Any other agent with no branch is of the part that the run worked on last. When you began a new task since, by its
 *    command, it is of a part with no name yet. Else it can be of any part, so each one reads it (`unsure`).
 */
export function runParts(repo: Pick<BoardRepo, 'model' | 'prs' | 'agents' | 'saved' | 'hosted'>, ref: string): RunPart[] {
  const names = branchesOf(repo, ref)
  // A review of a branch that is none of the run's says nothing of its PRs.
  const own = runAgents(repo, ref).filter((a) => !isReview(a) || a.branch === undefined || names.some((name) => namesRun(repo, a, name)))
  const plans = namesOf(repo, ref).filter((name) => isPlan(repo, name))
  const onlyPlans = names.length === 0
  if (onlyPlans && !hasNewTask(repo, own, plans)) return []
  if (names.length === 1 && plans.length === 0 && !hasNewTask(repo, own, names)) return [partOf(repo, names[0]!, own)]

  const marks: { at: number; name: string }[] = []
  const parts = new Map(names.map((name) => [name, partOf(repo, name, [])]))
  const free: AgentRun[] = []
  for (const a of [...own].sort((x, y) => startOf(x) - startOf(y))) {
    const name = names.find((n) => namesRun(repo, a, n))
    const plan = name === undefined ? plans.find((p) => namesRun(repo, a, p)) : undefined
    if (name !== undefined) parts.get(name)!.agents.push(a)
    else if (plan === undefined && (isBuilder(a) || isReview(a))) free.push(a)
    const mark = name ?? plan
    if (mark !== undefined) marks.push({ at: startOf(a), name: mark })
  }

  const firstReview = (p: RunPart) => Math.min(...p.agents.filter(isReview).map(startOf))
  for (const part of [...parts.values()].sort((x, y) => firstReview(x) - firstReview(y))) {
    const at = firstReview(part)
    if (!Number.isFinite(at) || part.agents.some(isBuilder)) continue
    const moved = [...parts.values()].filter((p) => !p.pr && p.agents.length > 0 && p.agents.every(isBuilder))
    const lastOf = (agents: readonly AgentRun[]) => agents.filter((a) => isBuilder(a) && startOf(a) <= at).sort((x, y) => startOf(x) - startOf(y)).at(-1)
    const builder = lastOf(free) ?? lastOf(moved.flatMap((p) => p.agents))
    if (!builder) continue
    const from = moved.find((p) => p.agents.includes(builder))
    if (from) parts.delete(from.name!)
    else free.splice(free.indexOf(builder), 1)
    part.agents.push(...(from?.agents ?? [builder]))
  }

  const fresh: RunPart = { agents: [], unsure: [] }
  const unsure: AgentRun[] = []
  for (const a of free) {
    const mark = marks.findLast((m) => m.at <= startOf(a))
    if (isNewTask(repo, a, mark?.at)) {
      fresh.agents.push(a)
      continue
    }
    const last = mark?.name ?? namesOf(repo, ref)[0]!
    if (!plans.includes(last)) (parts.get(last) ?? [...parts.values()][0])?.agents.push(a)
    unsure.push(a)
  }
  const all = [...parts.values()].map((p) => ({ ...p, agents: p.agents.sort((x, y) => startOf(x) - startOf(y)), unsure: unsure.filter((a) => !p.agents.includes(a) && startOf(a) > Math.min(...p.agents.map(startOf))) }))
  return fresh.agents.length > 0 ? [...all, fresh] : all
}

const partOf = (repo: Pick<BoardRepo, 'prs'>, name: string, agents: AgentRun[]): RunPart => {
  const pr = prByBranch(repo, name)
  return { name, ...(pr ? { pr } : {}), agents, unsure: [] }
}

/** You typed the command of a new task in the agent's session, after the run's work that is known (`since`) and before the agent. */
const isNewTask = (repo: Pick<BoardRepo, 'hosted'>, a: AgentRun, since: number | undefined): boolean =>
  since !== undefined && (repo.hosted ?? []).some((s) => a.session !== '' && s.sessions.includes(a.session) && s.jobs?.some((j) => !j.maybe && j.at > since && j.at <= startOf(a)))

/** An agent that names nothing of the run began in a new task. */
function hasNewTask(repo: Pick<BoardRepo, 'model' | 'prs' | 'hosted'>, own: readonly AgentRun[], names: readonly string[]): boolean {
  const isNamed = (a: AgentRun) => names.some((name) => namesRun(repo, a, name))
  return own.some((a) => {
    const before = own.filter((x) => isNamed(x) && startOf(x) <= startOf(a)).map(startOf)
    return (isBuilder(a) || isReview(a)) && !isNamed(a) && before.length > 0 && isNewTask(repo, a, Math.max(...before))
  })
}

/**
 * Whether something of the part is still to do: its PR is open, or it has none yet. A branch that is gone with no PR is given up.
 * `branches` and `ghReads` in doubt: it is still to do.
 */
export function isLeft(repo: Pick<BoardRepo, 'branches' | 'ghReads'>, { name, pr }: RunPart): boolean {
  if (pr) return pr.state === 'open'
  const isAsked = (repo.ghReads ?? []).some((ask) => 'branch' in ask && ask.branch === name && !ask.read)
  return name === undefined || isAsked || repo.branches?.includes(name) !== false
}
