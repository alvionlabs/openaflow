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

/** An engineer of a plan, by its dispatch, also while the plan's file is gone and nothing else says so. */
const isOfPlan = (a: AgentRun) => a.slice !== undefined || a.sprint !== undefined

/** When its first turn was over. A reviewer that began before then didn't check this work. */
const doneAt = (a: AgentRun) => a.turns?.[0]?.lastAt ?? a.lastAt ?? startOf(a)
const byStart = (x: AgentRun, y: AgentRun) => startOf(x) - startOf(y)

/**
 * The parts of the run that goes by `ref`, in the order of its branches. The agents of a plan, and those that only it can
 * have, are in none.
 * 1. An agent is of the branch that it names.
 * 2. pod builds before it reviews. So a review takes the engineers with no branch that built what it checks, when no engineer
 *    of its branch wrote since the last one. Of several tasks that wait for a review, that is the one you gave first. Else its
 *    work moved: it takes the agents of a branch with no PR, which is no part of its own then.
 * 3. An engineer with no branch that began after you typed the command of a new task is of a part with no name yet, until such
 *    a review.
 * 4. Any other engineer with no branch goes on with the part that the run worked on last. Unless a review shows which one it
 *    worked on, it can be of any part, so each one reads it (`unsure`).
 */
export function runParts(repo: Pick<BoardRepo, 'model' | 'prs' | 'agents' | 'saved' | 'hosted' | 'ghReads'>, ref: string): RunPart[] {
  const names = branchesOf(repo, ref)
  // A review of a branch that is none of the run's says nothing of its PRs.
  const own = runAgents(repo, ref).filter((a) => !isReview(a) || a.branch === undefined || names.some((name) => namesRun(repo, a, name))).sort(byStart)
  const plans = namesOf(repo, ref).filter((name) => isPlan(repo, name))

  const marks: { at: number; name: string }[] = []
  const parts = new Map(names.map((name) => [name, partOf(repo, name, [])]))
  const free: AgentRun[] = []
  for (const a of own) {
    const name = names.find((n) => namesRun(repo, a, n))
    const plan = name === undefined ? plans.find((p) => namesRun(repo, a, p)) : undefined
    if (name !== undefined) parts.get(name)!.agents.push(a)
    else if (plan === undefined && ((isBuilder(a) && !isOfPlan(a)) || isReview(a))) free.push(a)
    const mark = name ?? plan
    if (mark !== undefined) marks.push({ at: startOf(a), name: mark })
  }
  const markBefore = (at: number) => marks.findLast((m) => m.at <= at)
  const reviews = [...parts.values()].flatMap((part) => part.agents.filter(isReview).map((a) => ({ at: startOf(a), part }))).sort((x, y) => x.at - y.at)

  // The tasks that an engineer with no branch began: `since` is when you typed the command, and missing for the first one.
  const tasks: { since?: number; agents: AgentRun[] }[] = []
  for (const a of free.filter(isBuilder)) {
    const mark = markBefore(startOf(a))
    const since = typedBetween(repo, a, mark?.at ?? startOf(own.find((x) => isBuilder(x) || isReview(x))!), startOf(a))
    // Before anything has a name, the next name says if it is a plan's.
    const isFirst = mark === undefined && !plans.includes(marks[0]?.name ?? '')
    if (since === undefined && !isFirst) continue
    const task = tasks.find((t) => t.since === since)
    if (task) task.agents.push(a)
    else tasks.push({ ...(since === undefined ? {} : { since }), agents: [a] })
  }

  const placed = new Set<AgentRun>()
  const unsure: AgentRun[] = []
  const place = (part: RunPart, agents: readonly AgentRun[]) => {
    for (const a of agents) placed.add(a)
    part.agents.push(...agents)
  }
  /** It wrote after the review at `from`, and began before the one at `to`. */
  const builtIn = (a: AgentRun, from: number, to: number) => (a.turns ?? [{ startedAt: startOf(a), lastAt: doneAt(a) }]).some((t) => t.lastAt > from && t.startedAt <= to)
  const isDead = (a: AgentRun) => !a.ended && a.turns === undefined
  /** The last one, and those right before it that never handed back: it took over from them. */
  const lastWithDead = (agents: readonly AgentRun[]) => agents.slice(agents.slice(0, -1).findLastIndex((a) => !isDead(a)) + 1)
  /** No command of a new task came between an agent and `to`. */
  const isSameTask = (a: AgentRun, to: number) => typedBetween(repo, a, startOf(a), to) === undefined
  const reviewedBefore = (part: RunPart | undefined, at: number) => reviews.findLast((r) => r.part === part && r.at < at)?.at
  for (const { at, part } of reviews) {
    const before = reviewedBefore(part, at) ?? Number.NEGATIVE_INFINITY
    // An engineer of the branch built what it checks.
    if (part.agents.some((a) => isBuilder(a) && builtIn(a, before, at))) continue
    const loose = free.filter((a) => isBuilder(a) && !placed.has(a) && !tasks.some((t) => t.agents.includes(a)) && builtIn(a, before, at) && isSameTask(a, at))
    // Of several tasks, the one that you gave first.
    const ready = tasks.map((t) => t.agents.filter((a) => !placed.has(a) && doneAt(a) > before && doneAt(a) <= at)).filter((agents) => agents.length > 0)
    const [built] = ready
    if (built) {
      place(part, built.every(isDead) && loose.length > 0 ? [...built, ...lastWithDead(loose)] : built)
      // The order alone says which one it is, so one that still works can be of each part.
      if (ready.length > 1) unsure.push(...ready.flat().filter((a) => !a.ended))
      continue
    }
    if (Number.isFinite(before)) continue
    if (loose.length > 0) {
      place(part, lastWithDead(loose))
      continue
    }
    // All of that branch came before. An earlier review can have named it too, before the work moved.
    const from = [...parts.values()].findLast((p) => p !== part && !p.pr && !isUnread(repo, p.name) && p.agents.some(isBuilder) && p.agents.every((a) => startOf(a) <= at))
    if (!from) continue
    parts.delete(from.name!)
    part.agents.push(...from.agents)
  }

  const fresh: RunPart = { agents: [], unsure: [] }
  for (const a of free) {
    if (placed.has(a)) continue
    const at = startOf(a)
    const task = tasks.find((t) => t.agents.includes(a))
    const next = reviews.find((r) => r.at >= doneAt(a))
    const isNext = next !== undefined && isSameTask(a, next.at)
    if (task?.since !== undefined) {
      // One more engineer of a task that was reviewed, or one that never handed back before you went on.
      if (next && (isNext || isDead(a))) next.part.agents.push(a)
      else fresh.agents.push(a)
      continue
    }
    const mark = markBefore(at)
    if (isReview(a) && typedBetween(repo, a, mark?.at ?? at, at) !== undefined) {
      fresh.agents.push(a)
      continue
    }
    const last = mark?.name ?? namesOf(repo, ref)[0]!
    const lastPart = parts.get(last) ?? [...parts.values()][0]
    // It fixes what the same branch's next review checks.
    if (isBuilder(a) && isNext && !plans.includes(last) && reviewedBefore(next.part, at) !== undefined) {
      next.part.agents.push(a)
      continue
    }
    if (!plans.includes(last)) lastPart?.agents.push(a)
    unsure.push(a)
  }
  const all = [...parts.values()].map((p) => ({ ...p, agents: p.agents.sort(byStart), unsure: unsure.filter((a) => !p.agents.includes(a) && startOf(a) > Math.min(...p.agents.map(startOf))) }))
  return fresh.agents.length > 0 ? [...all, fresh] : all
}

/** When you last typed the command of a new task in the agent's session, after `from` and up to `to`. */
function typedBetween(repo: Pick<BoardRepo, 'hosted'>, a: AgentRun, from: number, to: number): number | undefined {
  const jobs = (repo.hosted ?? []).filter((s) => a.session !== '' && s.sessions.includes(a.session)).flatMap((s) => s.jobs ?? [])
  const times = jobs.filter((j) => !j.maybe && j.at > from && j.at <= to).map((j) => j.at)
  return times.length > 0 ? Math.max(...times) : undefined
}

const partOf = (repo: Pick<BoardRepo, 'prs'>, name: string, agents: AgentRun[]): RunPart => {
  const pr = prByBranch(repo, name)
  return { name, ...(pr ? { pr } : {}), agents, unsure: [] }
}

/**
 * The branches with a merged PR where a live run went on since, so a second PR can be there: an agent of the branch wrote
 * after the merge, or the branch is still there and the run's session did something.
 */
export function branchesAfterMerge(repo: BoardRepo): string[] {
  return (repo.saved ?? []).flatMap((run) => {
    if (run.ref === undefined || run.finishedAt !== undefined) return []
    const turnAt = Math.max(...(repo.hosted ?? []).filter((s) => run.sessions.includes(s.marker)).map((s) => s.turn?.at ?? Number.NEGATIVE_INFINITY))
    return runParts(repo, run.ref).flatMap(({ name, pr, agents, unsure }) => {
      const at = pr?.state === 'merged' ? pr.mergedAt : undefined
      if (name === undefined || at === undefined) return []
      return [...agents, ...unsure].some((a) => (a.lastAt ?? 0) > at) || (repo.branches?.includes(name) && turnAt > at) ? [name] : []
    })
  })
}

/** The branch got work after its PR merged, and gh was not asked since: a second PR can be there. */
export const isAskDue = ({ pr, agents, unsure }: RunPart): boolean =>
  pr?.mergedAt !== undefined && [...agents, ...unsure].some((a) => (a.lastAt ?? 0) > Math.max(pr.mergedAt!, pr.checkedAt))

/** gh has not answered yet about the PR on this branch. */
const isUnread = (repo: Pick<BoardRepo, 'ghReads'>, name: string | undefined): boolean => (repo.ghReads ?? []).some((ask) => 'branch' in ask && ask.branch === name && !ask.read)

/**
 * Whether something of the part is still to do: its PR is open, or it has none yet. A branch that is gone with no PR is given up.
 * `branches` and `ghReads` in doubt: it is still to do.
 */
export function isLeft(repo: Pick<BoardRepo, 'branches' | 'ghReads'>, { name, pr }: RunPart): boolean {
  if (pr) return pr.state === 'open'
  return name === undefined || isUnread(repo, name) || repo.branches?.includes(name) !== false
}
