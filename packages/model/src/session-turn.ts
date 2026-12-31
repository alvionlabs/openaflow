// Reads a hosted session's turn at a time: does it work, ask, or stand still?
// Pure. The turn itself comes from the hook file (server's hook-state.ts).

import type { AskKind, BoardRepo, HostedSession } from './board.ts'
import { WAITING_AFTER_MS } from './intervals.ts'

/**
 * A real session proved it on 2026-12-26, with Claude Code 2.1.358: a `Stop` line lists the background shells, the
 * background subagents, and the wake-ups that are left, so a turn that ended normally reads stopped at once. `false` for a
 * version that lists less: such a turn then also needs `STOP_QUIET_MS` with no activity. The send gate has its own quiet
 * check, with both values.
 */
export const STOP_LISTS_PROVED: boolean = true
export const STOP_QUIET_MS = 60_000

const ASK_WORDS: Record<AskKind, string> = {
  permission: 'asks for permission',
  question: 'has a question',
  plan: 'has a plan for you to approve',
}

/** What the session's open question is for, in words that follow "it". The step and the Next step card both say it. */
export const askWords = ({ turn }: Pick<HostedSession, 'turn'>): string | undefined =>
  turn?.state === 'asks' && turn.kind ? ASK_WORDS[turn.kind] : undefined

export type TurnNow = 'working' | 'asks' | 'stopped'

/**
 * Until when the prompt that the start carried can still come: Claude sends its first signal, and takes the prompt a moment
 * later. `undefined`: no prompt is on its way, or it came. Counted from the signal, since a question can hold back the start.
 */
export function promptDueAt({ state, startText, prompted, turn }: HostedSession): number | undefined {
  const isAtStart = turn?.state === 'ended' && turn.why === 'done' && turn.atStart === 'startup'
  return state === 'live' && startText === 'prompt' && !prompted && isAtStart ? turn.at + WAITING_AFTER_MS : undefined
}

/** Claude has the text of its start, and gave no sign yet of what it does with it. Nothing may ask for a first message then. */
export const hasStartText = ({ startText, prompted, turn }: HostedSession): boolean =>
  startText !== undefined && !prompted && turn?.state === 'ended' && turn.atStart === 'startup'

/**
 * The start's prompt is late: hooks of the user's own can hold it back, before Claude takes it. The app can't tell why, so
 * nothing may ask the user to type the message again.
 */
export function isPromptLate(s: HostedSession, now: number): boolean {
  const due = promptDueAt(s)
  return due !== undefined && now >= due
}

/** What the session's turn reads at `now`. `undefined`: an open session with no hook line yet, or whose start's prompt is late. */
export function turnNow(repo: Pick<BoardRepo, 'agents'>, s: HostedSession, now: number): TurnNow | undefined {
  if (s.state === 'ended' || s.state === 'stopped') return 'stopped'
  if (!s.turn) return undefined
  if (s.turn.state !== 'ended') return s.turn.state
  const due = promptDueAt(s)
  if (due !== undefined) return now < due ? 'working' : undefined
  if (s.turn.why !== 'done' || STOP_LISTS_PROVED) return 'stopped'
  // A program that got no prompt has nothing that could still run.
  if (s.turn.atStart && !s.prompted) return 'stopped'
  const writes = repo.agents.flatMap((a) => (a.lastAt !== undefined && s.sessions.includes(a.session) ? [a.lastAt] : []))
  return now - Math.max(s.turn.at, ...writes) < STOP_QUIET_MS ? 'working' : 'stopped'
}
