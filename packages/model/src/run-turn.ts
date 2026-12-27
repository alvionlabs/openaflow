// Whether a run's own Claude session works, asks, or stands still, from the turns of the sessions joined to the run.
// Run state, the flow, the Log, the wave board, the replies, the Next step card and the toasts all read this one rule.
// Pure. The shapes are sprint true-status's shared contract §4; the rules and why are in
// .openaflow/workflows/claude-pod/state/feature-details/runs-and-pipeline.md.
// It imports hosted.ts, which imports pipeline.ts, which imports this file: functions only, so the loop is safe. The join
// (`joinedRun`, `isRun`) must never read a run's turn, or the two would call each other for ever.

import type { BoardRepo, HostedSession, SessionTurn } from './board.ts'
import { joinedRun } from './hosted.ts'
import { turnNow } from './session-turn.ts'

/** Why a run's session stands still. `session-ended`: no session of the run is open any more. */
export type StopWhy = Extract<SessionTurn, { state: 'ended' }>['why'] | 'session-ended'
/** `session` is the one that asks or stopped: the newest turn of several. */
export type RunTurn = { state: 'working' } | { state: 'asks'; session: HostedSession } | { state: 'stopped'; why: StopWhy; session: HostedSession }

const turnAt = (s: HostedSession) => s.turn?.at ?? Number.NEGATIVE_INFINITY
const newest = (sessions: HostedSession[], at: (s: HostedSession) => number) =>
  sessions.reduce<HostedSession | undefined>((best, s) => (!best || at(s) >= at(best) ? s : best), undefined)

function read(repo: BoardRepo, run: string, now: number): RunTurn | undefined {
  const joined = (repo.hosted ?? []).filter((s) => joinedRun(repo, s, now) === run)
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
 * that asks, else any that stopped. None open: stopped, `session-ended`. `undefined`: no session joined it, or none of the
 * open ones has a turn yet; the run then reads by its agents and docs alone.
 */
export function runTurn(repo: BoardRepo, run: string, now: number): RunTurn | undefined {
  if (!repo.hosted?.length) return undefined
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
