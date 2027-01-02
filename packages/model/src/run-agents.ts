// Which agents belong to which run. The one place that answers it: every view and rule reads `runAgents`.
// An agent that a session of the app started belongs to that session's run (`ownAgents`), whatever its dispatch says. The
// names in a dispatch (`namesRun`) say which part of the run it works on (run-parts.ts), and place the work of another terminal.
// Pure. The rules and why are in .openaflow/workflows/claude-pod/state/feature-details/saved-runs.md, section "Whose agent".
// It imports fix-runs.ts and pipeline.ts, which import this file: functions only, so the loop is safe.

import type { AgentRun, BoardRepo, SavedRun } from './board.ts'
import { isOneOffReviewer, oneOffKind } from './fix-runs.ts'
import { isPlanAgent, isType, prByBranch, roleOf, type AgentRole } from './pipeline.ts'
import type { PlanModel } from './run-model.ts'
import { namesOf, rowOf, runParts, runWith } from './run-parts.ts'
import { holderOf } from './run-turn.ts'
import { turnNow } from './session-turn.ts'
import { agentState } from './transcript.ts'

const planOf = (repo: Pick<BoardRepo, 'model'>, ref: string) => repo.model.plans.find((p) => p.slug === ref)
const startOf = (a: Pick<AgentRun, 'startedAt' | 'lastAt'>) => a.startedAt ?? a.lastAt ?? Number.NEGATIVE_INFINITY

/** The agent's dispatch names this plan or branch: a plan by its slug, a sprint, or a slice, and a branch by its name or, for a reviewer, its PR. */
export function namesRun(repo: Pick<BoardRepo, 'model' | 'prs'>, a: AgentRun, ref: string): boolean {
  const plan = planOf(repo, ref)
  if (plan) return isPlanAgent(a, plan)
  // The plan's file is gone, and its agents still name it.
  if (oneOffKind(ref) === undefined && a.plan === ref) return true
  if (isType(a, 'engineer')) return a.branch === ref
  return isOneOffReviewer(a) && (a.branch === ref || (a.pr !== undefined && a.pr === prByBranch(repo, ref)?.number))
}

/** All agents of the run that has this plan or branch, in the order of the repo. */
export function runAgents(repo: Pick<BoardRepo, 'model' | 'prs' | 'agents' | 'saved'>, name: string): AgentRun[] {
  const id = runWith(repo, name)?.id
  return repo.agents.filter((a) => (a.runs ? id !== undefined && a.runs.includes(id) : namesRun(repo, a, name)))
}

/**
 * The agents of a plan, each with what it does there. For one of the plan's session whose dispatch names no part of the plan:
 * a reviewer reviews the plan, and an engineer fixes what that review found, once it began. The agents of its run that work
 * on another plan or branch aren't the plan's.
 */
export function planAgents(repo: BoardRepo, plan: PlanModel): { a: AgentRun; role: AgentRole }[] {
  const roleIn = (a: AgentRun): AgentRole => (a.runs && isType(a, 'reviewer') && !isOneOffReviewer(a) ? { kind: 'review' } : roleOf(a, plan))
  const row = rowOf(repo, plan.slug)
  const others = new Set(runParts(repo, row).flatMap((p) => p.agents))
  const otherPlans = repo.model.plans.filter((p) => p !== plan && namesOf(repo, row).includes(p.slug))
  const isOther = (a: AgentRun) => others.has(a) || (!isPlanAgent(a, plan) && otherPlans.some((p) => isPlanAgent(a, p)))
  const all = runAgents(repo, plan.slug).filter((a) => !isOther(a)).map((a) => ({ a, role: roleIn(a) }))
  const reviewed = Math.min(...all.filter((x) => x.role.kind === 'review').map((x) => x.a.startedAt ?? Number.POSITIVE_INFINITY))
  return all.map((x) => (x.role.kind === 'other' && isType(x.a, 'engineer') && startOf(x.a) > reviewed ? { a: x.a, role: { kind: 'fix-pass' } } : x))
}

/** What a card says of a PR that is ready, but that an engineer of the run can still change. */
export const AT_WORK = 'an engineer still works'

/**
 * An engineer of the run works now. Nobody can say for sure which PR it changes, so none on the run's branches is ready
 * meanwhile. One that ended, went quiet, or whose session stands still holds nothing.
 */
export function engineerWorks(repo: BoardRepo, ref: string, now: number): boolean {
  return runAgents(repo, ref).some((a) => {
    if (!isType(a, 'engineer') || agentState(a, now) !== 'running') return false
    const session = holderOf(repo, a.session)
    return session === undefined || turnNow(repo, session, now) !== 'stopped'
  })
}

/** What a card says of a PR that would wait on you, but that is still a draft: GitHub doesn't merge one. */
export const NOT_READY = 'not ready yet'

/** What a card says of a ready PR while pod waits for its checks, and while Claude works on for another reason. */
export const CHECKS_RUN = 'its checks still run'
export const NOT_HANDED = 'Claude still works on it'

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
    const holder = holderOf(repo, a.session)
    // Its folder isn't known, so it can work in another repo.
    return holder ? turnNow(repo, holder, now) !== 'stopped' : a.session !== '' && !a.sessionUnproven
  })
}

// ---- Whose agent ----

/** A saved run, live or not. `endedAt`: when it finished or was archived. `fromStart`: Start made it, so it began then. */
export type OwnedRun = Pick<SavedRun, 'id' | 'ref' | 'others' | 'sessions' | 'startedAt'> & { endedAt?: number; fromStart?: boolean }

/** Every plan and branch of a saved run. */
export const allNames = (run: Pick<OwnedRun, 'ref' | 'others'>): string[] => [...(run.ref === undefined ? [] : [run.ref]), ...(run.others ?? [])]

/** An ended run takes no work that began later, until its session goes on and it is live again. */
const takes = (run: OwnedRun, at: number) => run.endedAt === undefined || at <= run.endedAt

/** Of the runs with this name, one after the other, the one that had it at `at`. */
const holderAt = (runs: readonly OwnedRun[], name: string, at: number) =>
  runs.filter((r) => allNames(r).includes(name)).sort((x, y) => (x.endedAt ?? Number.POSITIVE_INFINITY) - (y.endedAt ?? Number.POSITIVE_INFINITY)).find((r) => takes(r, at))

/**
 * The run of a session that takes what begins at `at`. `runs`: those that have the session, oldest first. A session has one.
 * An older version could save several: then the newest one that is live and had begun by then takes it.
 */
export function homeRun<T extends OwnedRun>(runs: readonly T[], at: number): T | undefined {
  const live = runs.filter((r) => takes(r, at))
  return live.findLast((r) => r.startedAt <= at) ?? live[0] ?? runs.at(-1)
}

/**
 * The repo with `runs` set on each agent that a saved run has, or that one can't have. `runs`: every saved run of the repo,
 * oldest first, the archived ones too, so their agents never count for a live one. An agent that keeps no `runs` is placed by its names.
 */
export function ownAgents(board: BoardRepo, runs: readonly OwnedRun[]): BoardRepo {
  const repo = { ...board, agents: board.agents.map(({ runs: _, ...a }): AgentRun => a) }
  if (runs.length === 0) return repo
  const hosted = repo.hosted ?? []
  const names = [...new Set(runs.flatMap(allNames))]
  const namedBy = (a: AgentRun) => names.filter((name) => namesRun(repo, a, name))

  /** An agent of a session that a run has: its names only tell several runs of that session apart. */
  const ofSession = (a: AgentRun, mine: readonly OwnedRun[]): string[] => {
    const at = startOf(a)
    const named = mine.length > 1 ? namedBy(a).flatMap((name) => holderAt(mine, name, at) ?? mine.findLast((r) => allNames(r).includes(name)) ?? [])[0] : undefined
    return [(named ?? homeRun(mine, at))!.id]
  }

  /** An agent of no session that a run has: only its names say whose it is. Another session of the app is never in a run by a name. */
  const byName = (a: AgentRun, isHosted: boolean): string[] | undefined => {
    const own = namedBy(a)
    if (own.length === 0) return undefined
    if (isHosted) return []
    const at = startOf(a)
    return [...new Set(own.flatMap((name) => {
      const run = holderAt(runs, name, at)
      return run && isBefore(a, run, at) ? [run.id] : []
    }))]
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

  const ownersOf = (a: AgentRun): string[] | undefined => {
    const holders = a.session === '' ? [] : hosted.filter((s) => s.sessions.includes(a.session))
    const mine = holders.map((s) => runs.filter((r) => r.sessions.includes(s.marker))).findLast((own) => own.length > 0)
    return mine ? ofSession(a, mine) : byName(a, holders.length > 0)
  }

  return {
    ...repo,
    agents: repo.agents.map((a) => {
      const owners = ownersOf(a)
      return owners ? { ...a, runs: owners } : a
    }),
  }
}
