// Whether a run's own Claude session works, asks, or stands still, from the turns of the sessions joined to the run.
// Run state, the flow, the Log, the wave board, the replies, the Next step card and the toasts all read this one rule.
// Pure. The shapes are sprint true-status's shared contract §4; the rules and why are in
// .openaflow/workflows/claude-pod/state/feature-details/runs-and-pipeline.md.
// It imports hosted.ts, which imports pipeline.ts, which imports this file: functions only, so the loop is safe. The join
// (`joinedRun`, `isRun`) must never read a run's turn, or the two would call each other for ever.

import type { BoardRepo, HostedSession, SessionTurn } from './board.ts'
import { joinedRun } from './hosted.ts'
import { runAgents } from './run-agents.ts'
import { rowOf } from './run-parts.ts'
import { turnNow } from './session-turn.ts'

/** Why a run's session stands still. `session-ended`: no session of the run is open any more. */
export type StopWhy = Extract<SessionTurn, { state: 'ended' }>['why'] | 'session-ended'
/** `session` is the one that asks or stopped: the newest turn of several. */
export type RunTurn = { state: 'working' } | { state: 'asks'; session: HostedSession } | { state: 'stopped'; why: StopWhy; session: HostedSession }

const turnAt = (s: HostedSession) => s.turn?.at ?? Number.NEGATIVE_INFINITY
const newest = <T>(items: readonly T[], at: (s: T) => number) =>
  items.reduce<T | undefined>((best, s) => (!best || at(s) >= at(best) ? s : best), undefined)

/** The newest session of the app that has, or had, the conversation `id`. */
export const holderOf = (repo: BoardRepo, id: string) => (id === '' ? undefined : newest((repo.hosted ?? []).filter((s) => s.sessions.includes(id)), (s) => s.startedAt))

/** The agent of the run that started last. */
const lastAgent = (repo: BoardRepo, run: string) => newest(runAgents(repo, run), (a) => a.startedAt ?? 0)

/**
 * The turn of a run whose session counts for another run by now, because it touched that one last. Only for a run whose newest
 * agent wrote no end: nothing else would say that it stands still. The session's work can be the other run's, and so can its question.
 */
function sharedTurn(repo: BoardRepo, run: string, now: number): RunTurn | undefined {
  const last = lastAgent(repo, run)
  const session = last && !last.ended ? holderOf(repo, last.session) : undefined
  if (!session) return undefined
  const isOpen = session.state === 'starting' || session.state === 'live'
  const turn = turnNow(repo, session, now)
  const asking = session.turn?.state === 'asks' ? session.turn.agents : undefined
  if (turn === 'asks' && runAgents(repo, run).some((a) => asking?.includes(a.id))) return { state: 'asks', session }
  if (turn !== 'stopped') return undefined
  return { state: 'stopped', why: isOpen && session.turn?.state === 'ended' ? session.turn.why : 'session-ended', session }
}

/** The run began: the marker of its newest agent's session, when the app has it. `undefined`: it has no agent. */
export function begunIn(repo: BoardRepo, run: string): { marker?: string } | undefined {
  const last = lastAgent(repo, run)
  if (!last) return undefined
  const marker = holderOf(repo, last.session)?.marker
  return marker === undefined ? {} : { marker }
}

/** The run's newest agent is of a session that stands still, also when that session counts for another run. */
export function isHolderStopped(repo: BoardRepo, run: string, now: number): boolean {
  const session = holderOf(repo, lastAgent(repo, run)?.session ?? '')
  return session !== undefined && turnNow(repo, session, now) === 'stopped'
}

function read(repo: BoardRepo, run: string, now: number): RunTurn | undefined {
  const joined = (repo.hosted ?? []).filter((s) => joinedRun(repo, s, now) === run)
  if (joined.length === 0) return sharedTurn(repo, run, now)
  const open = joined.filter((s) => s.state === 'starting' || s.state === 'live')
  if (open.length === 0) {
    const last = newest(joined, (s) => s.startedAt)
    return last && { state: 'stopped', why: 'session-ended', session: last }
  }
  const of = (state: ReturnType<typeof turnNow>) => open.filter((s) => turnNow(repo, s, now) === state)
  if (of('working').length > 0) return { state: 'working' }
  const asks = newest(of('asks'), turnAt)
  if (asks) return { state: 'asks', session: asks }
  const stopped = newest(of('stopped'), turnAt)
  return stopped?.turn?.state === 'ended' ? { state: 'stopped', why: stopped.turn.why, session: stopped } : undefined
}

/** The last answers per Board repo. Each view asks many times for one Board, and the join walks every plan and agent. */
const CACHE = new WeakMap<BoardRepo, { now: number; hosted: BoardRepo['hosted']; turns: Map<string, RunTurn | undefined> }>()

/**
 * What the run (a plan slug, or a one-off run's claim name) does at `now`, by its open sessions: any that works, else any
 * that asks, else any that stopped. None open: stopped, `session-ended`. `undefined`: no session joined it (but see `sharedTurn`), or none of the
 * open ones has a turn yet; the run then reads by its agents and docs alone.
 */
export function runTurn(repo: BoardRepo, name: string, now: number): RunTurn | undefined {
  if (!repo.hosted?.length) return undefined
  const run = rowOf(repo, name)
  let cached = CACHE.get(repo)
  if (!cached || cached.now !== now || cached.hosted !== repo.hosted) {
    cached = { now, hosted: repo.hosted, turns: new Map() }
    CACHE.set(repo, cached)
  }
  if (!cached.turns.has(run)) cached.turns.set(run, read(repo, run, now))
  return cached.turns.get(run)
}

/** The run's session stands still, so nothing of the run is at work, whatever its transcripts and docs say. */
export const isRunStopped = (repo: BoardRepo, run: string, now: number): boolean => runTurn(repo, run, now)?.state === 'stopped'

/** A session of the run works, and didn't stop since `at`. */
export const worksSince = (repo: BoardRepo, name: string, at: number, now: number): boolean =>
  runTurn(repo, name, now)?.state === 'working' &&
  (repo.hosted ?? []).some((s) => turnNow(repo, s, now) === 'working' && (s.stoppedAt ?? at) <= at && joinedRun(repo, s, now) === rowOf(repo, name))
