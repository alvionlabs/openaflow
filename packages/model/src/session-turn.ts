// Reads a hosted session's turn at a time: does it work, ask, or stand still?
// Pure. The turn itself comes from the hook file (server's hook-state.ts).

import type { BoardRepo, HostedSession } from './board.ts'

/**
 * Whether a real session proved that a `Stop` line lists the background work and wake-ups that are left. Until then a
 * turn that ended normally also needs `STOP_QUIET_MS` with no activity before it reads stopped.
 */
export const STOP_LISTS_PROVED: boolean = false
export const STOP_QUIET_MS = 60_000

export type TurnNow = 'working' | 'asks' | 'stopped'

/** What the session's turn reads at `now`. `undefined`: an open session with no hook line yet. */
export function turnNow(repo: Pick<BoardRepo, 'agents'>, s: HostedSession, now: number): TurnNow | undefined {
  if (s.state === 'ended' || s.state === 'stopped') return 'stopped'
  if (!s.turn) return undefined
  if (s.turn.state !== 'ended') return s.turn.state
  if (s.turn.why !== 'done' || STOP_LISTS_PROVED) return 'stopped'
  // A program that got no prompt has nothing that could still run.
  if (s.turn.atStart && !s.prompted) return 'stopped'
  const writes = repo.agents.flatMap((a) => (a.lastAt !== undefined && s.sessions.includes(a.session) ? [a.lastAt] : []))
  return now - Math.max(s.turn.at, ...writes) < STOP_QUIET_MS ? 'working' : 'stopped'
}
