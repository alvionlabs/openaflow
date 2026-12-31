// The rounds of a review, and the turns of the agents in them. pod reviews a one-off PR and a plan's final PR the same way:
// a review that finds problems sends the work back, and the next round checks the fixes. fix-runs.ts, pipeline.ts, and
// run-cards.ts read the rounds from here, so they never disagree. Pure.

import type { AgentRun, AgentState } from './board.ts'
import { agentState } from './transcript.ts'

/**
 * By itself, pod reviews at most this many times, so after the last one only the user sends work back. pod before 0.28.0
 * reviewed twice. No file says which pod made a run, so a run of that pod reads as one that can go back until its session stops.
 */
export const MAX_ROUNDS = 3

export type Turn = { a: AgentRun; turn?: number; state: AgentState }

/**
 * An agent's turns, each as the agent with that turn's start, last write, tokens, and fixes. An agent
 * resumed after a hand-back (SendMessage) has several; earlier turns ended at their hand-back.
 */
export function turnsOf(a: AgentRun, now: number): Turn[] {
  const turns = a.turns
  if (!turns || turns.length < 2) return [{ a, state: agentState(a, now) }]
  return turns.map((t, i) => ({
    a: { ...a, startedAt: t.startedAt, lastAt: t.lastAt, tokens: t.tokens, ...clipActive(a, t.startedAt, t.lastAt) },
    turn: i,
    state: i === turns.length - 1 ? agentState(a, now) : 'ended',
  }))
}

/** The agent's active spans cut to one turn, so the time between turns never counts. */
function clipActive(a: AgentRun, from: number, to: number): Pick<AgentRun, 'active'> {
  if (!a.active) return {}
  const active = a.active.filter(([x, y]) => y >= from && x <= to).map(([x, y]): [number, number] => [Math.max(x, from), Math.min(y, to)])
  return { active }
}

type Review = Pick<Turn, 'a' | 'turn'>
const startOf = (x: Review) => x.a.startedAt ?? 0

/** How many problems this turn of a reviewer found. 0 only when it passed. Missing: no number that the app can say. */
export const foundBy = (x: Review | undefined): number | undefined => (x?.turn === undefined ? x?.a.fixes : x.a.turns?.[x.turn]?.fixes)

/**
 * The round of each review, oldest first: the reviewer's own field, which only its first turn has. Else one more than the
 * review before it when that one asked for fixes, got a fix pass (`fixes`), or was the same agent's earlier turn. One that
 * replaces a review that died, or that said nothing, is the same round. After a pass, a new review starts at 1 again.
 */
export function roundsOf(reviews: readonly Review[], fixes: readonly Review[]): number[] {
  const rounds: number[] = []
  reviews.forEach((x, i) => {
    const last = reviews[i - 1]
    const field = x.turn === undefined || x.turn === 0 ? x.a.round : undefined
    const next = () => {
      if (!last || foundBy(last) === 0) return 1
      const isNext = (foundBy(last) ?? 0) > 0 || (x.turn ?? 0) > 0 || fixes.some((f) => startOf(f) > startOf(last) && startOf(f) < startOf(x))
      return rounds.at(-1)! + (isNext ? 1 : 0)
    }
    rounds.push(field ?? next())
  })
  return rounds
}
