// Which agents belong to which run. The one place that answers it: every view and rule reads `runAgents`.
// An agent that a session of the app started belongs to that session's run (`ownAgents`), whatever its dispatch says. The
// names in a dispatch (`namesRun`) only tell two runs of one session apart, and place the work of another terminal.
// Pure. The rules and why are in .openaflow/workflows/claude-pod/state/feature-details/saved-runs.md, section "Whose agent".
// It imports fix-runs.ts and pipeline.ts, which import this file: functions only, so the loop is safe.

import type { AgentRun, BoardRepo, HostedSession, SavedRun, SessionJob } from './board.ts'
import { isOneOffReviewer, oneOffKind } from './fix-runs.ts'
import { branchesOf, branchPr, namesOf } from './run-branches.ts'
import { finalPr, isPlanAgent, isType, prByBranch, roleOf, type AgentRole } from './pipeline.ts'
import type { PlanModel } from './run-model.ts'
import { turnNow } from './session-turn.ts'
import { agentState } from './transcript.ts'

const planOf = (repo: Pick<BoardRepo, 'model'>, ref: string) => repo.model.plans.find((p) => p.slug === ref)
const startOf = (a: Pick<AgentRun, 'startedAt' | 'lastAt'>) => a.startedAt ?? a.lastAt ?? Number.NEGATIVE_INFINITY

/** The dispatch of a one-off run's agent names one of these branches or, for a reviewer, a PR on one. */
const namesBranch = (repo: Pick<BoardRepo, 'prs'>, a: AgentRun, branches: readonly string[]): boolean =>
  (isType(a, 'engineer') || isOneOffReviewer(a)) &&
  ((a.branch !== undefined && branches.includes(a.branch)) ||
    (!isType(a, 'engineer') && a.pr !== undefined && repo.prs.some((p) => p.number === a.pr && p.branch !== undefined && branches.includes(p.branch))))

/** The agent's dispatch names the run: a plan by its slug, a sprint, or a slice, and a one-off run by a branch of it or, for a reviewer, its PR. */
export function namesRun(repo: Pick<BoardRepo, 'model' | 'prs' | 'saved'>, a: AgentRun, ref: string): boolean {
  const plan = planOf(repo, ref)
  if (plan) return isPlanAgent(a, plan)
  // The plan's file is gone, and its agents still name it.
  if (oneOffKind(ref) === undefined) return a.plan === ref
  return namesBranch(repo, a, branchesOf(repo, ref))
}

/** The agents of a run (a plan slug, or a one-off run's `task-<slug>` or `fix-<slug>`), in the order of the repo. */
export function runAgents(repo: Pick<BoardRepo, 'model' | 'prs' | 'agents' | 'saved'>, ref: string): AgentRun[] {
  const id = repo.saved?.find((r) => r.ref === ref)?.id
  return repo.agents.filter((a) => (a.runs ? id !== undefined && a.runs.includes(id) : namesRun(repo, a, ref)))
}

/** The agents of a run that make its session count for it: work that moved to another branch counts for the run of that branch. */
export function mainAgents(repo: Pick<BoardRepo, 'model' | 'prs' | 'agents' | 'saved'>, ref: string): AgentRun[] {
  const id = repo.saved?.find((r) => r.ref === ref)?.id
  return runAgents(repo, ref).filter((a) => !a.runs || a.runs[0] === id)
}

/**
 * The agents of a plan, each with what it does there. For one of the plan's session whose dispatch names no part of the plan:
 * a reviewer reviews the plan, and an engineer fixes what that review found, once it began.
 */
export function planAgents(repo: BoardRepo, plan: PlanModel): { a: AgentRun; role: AgentRole }[] {
  const roleIn = (a: AgentRun): AgentRole => (a.runs && isType(a, 'reviewer') && !isOneOffReviewer(a) ? { kind: 'review' } : roleOf(a, plan))
  const all = runAgents(repo, plan.slug).map((a) => ({ a, role: roleIn(a) }))
  const reviewed = Math.min(...all.filter((x) => x.role.kind === 'review').map((x) => x.a.startedAt ?? Number.POSITIVE_INFINITY))
  return all.map((x) => (x.role.kind === 'other' && isType(x.a, 'engineer') && startOf(x.a) > reviewed ? { a: x.a, role: { kind: 'fix-pass' } } : x))
}

/** What a card says of a PR that is ready, but whose branch an agent of another run works on. */
export const ELSEWHERE = 'another session works on it'

/**
 * An agent that isn't the run's works now on what `isOn` says, such as the branch of the run's PR: the PR isn't ready then.
 * Any session of this repo counts, also one of a normal terminal. One that ended, went quiet, or whose session stands still
 * doesn't, as with the run's own agents.
 */
export function worksElsewhere(repo: BoardRepo, ref: string, now: number, isOn: (a: AgentRun) => boolean): boolean {
  const busy = repo.agents.filter((a) => agentState(a, now) === 'running' && isOn(a))
  if (busy.length === 0) return false
  const own = new Set(runAgents(repo, ref))
  return busy.some((a) => {
    if (own.has(a)) return false
    const holder = (repo.hosted ?? []).filter((s) => a.session !== '' && s.sessions.includes(a.session)).sort((x, y) => x.startedAt - y.startedAt).at(-1)
    // Its folder isn't known, so it can work in another repo.
    return holder ? turnNow(repo, holder, now) !== 'stopped' : a.session !== '' && !a.sessionUnproven
  })
}

// ---- The jobs of a session ----

/**
 * When each job of the session began. pod's own call of a skill right after the user's command, before any agent, is the same job.
 */
function jobsOf(s: Pick<HostedSession, 'jobs'>, starts: readonly number[]): SessionJob[] {
  const jobs: SessionJob[] = []
  for (const job of s.jobs ?? []) {
    const last = jobs.at(-1)
    if (last && job.maybe && !starts.some((at) => at >= last.at && at < job.at)) continue
    jobs.push(job)
  }
  return jobs
}

const jobAt = (jobs: readonly SessionJob[], at: number): number => jobs.findLastIndex((j) => j.at <= at)

/** The number of the session's job at a time. `undefined`: before the first one that the app knows of. */
export function sessionJob(repo: Pick<BoardRepo, 'agents'>, s: HostedSession, at: number): number | undefined {
  const job = jobAt(jobsOf(s, repo.agents.filter((a) => a.session !== '' && s.sessions.includes(a.session)).map(startOf)), at)
  return job < 0 ? undefined : job
}

// ---- Whose agent ----

/** A saved run, live or not. `endedAt`: when it finished or was archived. `fromStart`: Start made it, so it began then. */
export type OwnedRun = Pick<SavedRun, 'id' | 'ref' | 'branches' | 'sessions' | 'startedAt'> & { endedAt?: number; fromStart?: boolean }

/** A session at work: the runs that have it, its agents and jobs, and when each of the runs was named there, oldest first. */
type Place = { runs: OwnedRun[]; agents: AgentRun[]; jobs: SessionJob[]; marks: { at: number; job: number; run: OwnedRun; isReview: boolean }[] }

/** It was in the middle of a turn at `at`. */
const worksAt = (a: AgentRun, at: number) => (a.turns ?? [{ startedAt: startOf(a), lastAt: a.lastAt ?? at }]).some((t) => t.startedAt < at && t.lastAt > at)

/** An ended run takes no new work. */
const takes = (run: OwnedRun, at: number) => run.endedAt === undefined || at <= run.endedAt

/** Of the runs with this name, one after the other, the one that had it at `at`. */
const holderAt = (runs: readonly OwnedRun[], ref: string, at: number) =>
  runs.filter((r) => namesOf(r).includes(ref)).sort((x, y) => (x.endedAt ?? Number.POSITIVE_INFINITY) - (y.endedAt ?? Number.POSITIVE_INFINITY)).find((r) => takes(r, at))

/** What the sessions of the repo say about its saved runs. `repo`: with no `runs` on its agents, and no saved run. */
function readSessions(repo: BoardRepo, runs: readonly OwnedRun[]) {
  const hosted = repo.hosted ?? []
  const refs = new Set(runs.flatMap((r) => r.ref ?? []))
  const names = [...new Set(runs.flatMap(namesOf))]
  const namedBy = new Map(repo.agents.map((a) => [a, names.filter((name) => (refs.has(name) ? namesRun(repo, a, name) : namesBranch(repo, a, [name])))]))
  const places = new Map<HostedSession, Place>()

  const placeOf = (s: HostedSession): Place => {
    const known = places.get(s)
    if (known) return known
    const mine = runs.filter((r) => r.sessions.includes(s.marker))
    const agents = repo.agents.filter((a) => a.session !== '' && s.sessions.includes(a.session))
    const jobs = jobsOf(s, agents.map(startOf))
    const names = [...agents.flatMap((a) => namedBy.get(a)!.map((ref) => ({ ref, at: startOf(a), isReview: isType(a, 'reviewer') }))), ...(s.plans ?? []).map((p) => ({ ref: p.slug, at: p.at, isReview: false }))]
    const marks = names.flatMap(({ ref, at, isReview }) => {
      const run = holderAt(mine, ref, at)
      return run ? [{ at, job: jobAt(jobs, at), run, isReview }] : []
    })
    const place = { runs: mine, agents, jobs, marks: marks.sort((x, y) => x.at - y.at) }
    places.set(s, place)
    return place
  }

  /** The run's PR merged before `at`, so new work with no name isn't the run's. Not a PR from before the run. */
  const isMerged = (run: OwnedRun, at: number): boolean => {
    const plan = run.ref === undefined ? undefined : planOf(repo, run.ref)
    const pr = run.ref === undefined ? undefined : plan ? finalPr(repo, plan) : branchPr({ ...repo, saved: [{ ...run, kind: 'work' }] }, run.ref)
    return pr?.state === 'merged' && pr.mergedAt !== undefined && pr.mergedAt <= at && run.startedAt < pr.mergedAt
  }

  /**
   * pod builds before it reviews. So when the first word of a task is its review, the last engineer before it that names no
   * run built that task, also when plain words began the job.
   */
  const builtBy = ({ agents, jobs, marks }: Place, a: AgentRun, at: number): OwnedRun | undefined => {
    const next = marks.find((m) => m.at > at)
    if (!isType(a, 'engineer') || !next?.isReview || next.job !== jobAt(jobs, at) || marks.find((m) => m.run === next.run) !== next) return undefined
    const isLast = !agents.some((x) => isType(x, 'engineer') && namedBy.get(x)!.length === 0 && startOf(x) > at && startOf(x) < next.at)
    return isLast ? next.run : undefined
  }

  /** The run that the session worked on when it started an agent that names none. */
  const runAt = ({ runs: mine, jobs, marks }: Place, at: number): OwnedRun | undefined => {
    const isOpen = (run: OwnedRun) => takes(run, at) && !isMerged(run, at)
    const job = jobAt(jobs, at)
    const open = marks.filter((m) => isOpen(m.run))
    const inJob = open.filter((m) => m.job === job)
    const near = inJob.findLast((m) => m.at <= at) ?? inJob[0]
    if (near) return near.run
    const unnamed = mine.filter((r) => r.ref === undefined && takes(r, at))
    if (unnamed.length > 0) return unnamed.findLast((r) => r.startedAt <= at) ?? unnamed[0]
    const before = open.findLast((m) => m.at <= at)
    // A new job that nothing named yet: no work of the job before it. When it may be the same job, it is, until it has a name.
    if (before) return jobs[job]?.maybe ? before.run : undefined
    const first = mine.filter(isOpen).sort((x, y) => x.startedAt - y.startedAt)[0]
    return first && first.startedAt <= at ? first : undefined
  }

  /** A PR on a branch of the run. Not one from before the run. */
  const hasPr = (run: OwnedRun): boolean =>
    repo.prs.some((p) => p.branch !== undefined && namesOf(run).includes(p.branch) && (p.mergedAt ?? p.openedAt ?? Number.POSITIVE_INFINITY) >= run.startedAt)

  /**
   * The task whose work moved to another branch, `to`, in the middle of the job: it is still that task's. Not one that has a PR
   * on a branch of its own, or that was being built when the other branch began: those are two tasks.
   */
  const movedFrom = ({ agents, jobs, marks }: Place, at: number, to: OwnedRun | undefined): OwnedRun | undefined => {
    const job = jobAt(jobs, at)
    const first = job < 0 ? undefined : marks.find((m) => m.job === job)
    if (!first || first.at > at || first.run === to) return undefined
    const { ref } = first.run
    if (ref === undefined || oneOffKind(ref) === undefined || !takes(first.run, at) || hasPr(first.run)) return undefined
    const began = marks.find((m) => m.run === to)?.at ?? at
    const isBuilt = agents.some((x) => isType(x, 'engineer') && worksAt(x, began) && !(to && namedBy.get(x)!.some((name) => namesOf(to).includes(name))))
    return isBuilt ? undefined : first.run
  }

  const ofSession = (a: AgentRun, place: Place): string[] | undefined => {
    const at = startOf(a)
    const names = namedBy.get(a)!
    const own = names.filter((ref) => place.runs.some((r) => namesOf(r).includes(ref)))
    const isTask = (isType(a, 'engineer') || isOneOffReviewer(a)) && a.branch !== undefined && oneOffKind(a.branch) !== undefined
    /** It names work that no saved run has. */
    const isElsewhere = names.length === 0 && (isTask || repo.model.plans.some((p) => isPlanAgent(a, p)))
    const named = own.map((ref) => holderAt(place.runs, ref, at)).find((r) => r !== undefined)
    // A name of this session's own run that ended by then is no other run's work.
    const run = named ?? (own.length > 0 || isElsewhere ? undefined : (builtBy(place, a, at) ?? runAt(place, at)))
    const isMoved = run ? run.ref !== undefined && oneOffKind(run.ref) !== undefined : isElsewhere && isTask
    const from = isMoved ? movedFrom(place, at, run) : undefined
    const all = [...new Set([run, from].flatMap((r) => r?.id ?? []))]
    return all.length === 0 && isElsewhere ? undefined : all
  }

  /** An agent of no session that a run has: only its names say whose it is. */
  const byName = (a: AgentRun, isHosted: boolean): string[] | undefined => {
    const names = namedBy.get(a)!
    if (names.length === 0) return undefined
    const at = startOf(a)
    return names.flatMap((ref) => {
      const run = holderAt(runs, ref, at)
      if (!run || (!isHosted && !isBefore(a, run, at))) return []
      return run.id
    })
  }

  /** Another terminal began the run, and the app went on with it: only what started before that is the run's. */
  const isBefore = (a: AgentRun, run: OwnedRun, at: number): boolean => {
    if (a.session === '' || a.sessionUnproven) return false
    const sessions = hosted.filter((s) => run.sessions.includes(s.marker))
    // No record of its sessions is left, so nothing but the names tells.
    if (sessions.length === 0) return true
    const held = new Set(sessions.flatMap((s) => s.sessions))
    return at < Math.min(...(run.fromStart ? [run.startedAt] : []), ...sessions.map((s) => s.startedAt), ...repo.agents.filter((x) => held.has(x.session)).map(startOf))
  }

  /** The sessions that hold the agent, and the last one's place where a run is. */
  const holdersOf = (a: AgentRun): { holders: HostedSession[]; place?: Place } => {
    const holders = a.session === '' ? [] : hosted.filter((s) => s.sessions.includes(a.session))
    const place = holders.map(placeOf).findLast((p) => p.runs.length > 0)
    return { holders, ...(place ? { place } : {}) }
  }

  const ownersOf = (a: AgentRun): string[] | undefined => {
    const { holders, place } = holdersOf(a)
    return place ? ofSession(a, place) : byName(a, holders.length > 0)
  }

  return { ownersOf, holdersOf, movedFrom }
}

const unowned = ({ saved: _, ...board }: BoardRepo): BoardRepo => ({ ...board, agents: board.agents.map(({ runs: _runs, ...a }): AgentRun => a) })

/**
 * The repo with `runs` set on each agent that a saved run has, or that one can't have. `runs`: every saved run of the repo,
 * the archived ones too, so their agents never count for a live one. An agent that keeps no `runs` is placed by its names.
 */
export function ownAgents(board: BoardRepo, runs: readonly OwnedRun[]): BoardRepo {
  const repo = unowned(board)
  const kept = board.saved ? { saved: board.saved } : {}
  if (runs.length === 0) return { ...repo, ...kept }
  const { ownersOf } = readSessions(repo, runs)
  return {
    ...repo,
    ...kept,
    agents: repo.agents.map((a) => {
      const owners = ownersOf(a)
      return owners ? { ...a, runs: owners } : a
    }),
  }
}
