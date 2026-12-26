import { describe, expect, test } from 'vitest'
import type { AgentRun, HostedSession, SessionTurn } from './board.ts'
import { turnNow } from './session-turn.ts'

const T = 1_000_000
const session = (turn?: SessionTurn, over: Partial<HostedSession> = {}): HostedSession => ({
  marker: 'm', sessionId: 'A', liveSession: 'B', sessions: ['A', 'B'], skill: 'plan', startedAt: 0, state: 'live', hooked: true, prompted: true,
  ...(turn ? { turn } : {}),
  ...over,
})
const agent = (of: string, lastAt?: number): AgentRun => ({ id: of, session: of, type: 'pod:engineer', tokens: 0, ended: false, ...(lastAt === undefined ? {} : { lastAt }) })
const done: SessionTurn = { state: 'ended', why: 'done', at: T }

describe('turnNow', () => {
  test('when a turn reads stopped', () => {
    const read = (s: HostedSession, now: number, agents: AgentRun[] = []) => turnNow({ agents }, s, now)
    // A done turn stops at once: a `Stop` with work left reads working (hook-state.ts), so nothing runs, whatever an
    // agent's transcript says.
    const agents = [agent('A', T + 30_000), agent('B')]
    expect(read(session(done), T)).toBe('stopped')
    expect(read(session(done), T + 30_000, agents)).toBe('stopped')
    // So does a start, with a prompt before it or none.
    const startOf = (atStart: 'startup' | 'resume' | 'clear'): SessionTurn => ({ ...done, atStart } as SessionTurn)
    for (const atStart of ['startup', 'resume'] as const) {
      expect(read(session(startOf(atStart), { prompted: false }), T, agents), atStart).toBe('stopped')
    }
    expect(read(session(startOf('clear')), T)).toBe('stopped')
    // An error and an interrupt stop at once, also with an agent at work.
    expect(read(session({ state: 'ended', why: 'error', at: T }), T, agents)).toBe('stopped')
    expect(read(session({ state: 'ended', why: 'interrupted', at: T }), T, agents)).toBe('stopped')
    // A closed session is stopped, whatever its turn says.
    for (const state of ['ended', 'stopped'] as const) {
      expect(read(session({ state: 'working', at: T }, { state }), T)).toBe('stopped')
      expect(read(session(undefined, { state }), T)).toBe('stopped')
    }
    // Work and a question last until a newer line; no line yet says nothing.
    expect(read(session({ state: 'working', at: T }), T + 9_999_999)).toBe('working')
    expect(read(session({ state: 'asks', at: T }), T + 9_999_999)).toBe('asks')
    expect(read(session(), T)).toBeUndefined()
  })
})
