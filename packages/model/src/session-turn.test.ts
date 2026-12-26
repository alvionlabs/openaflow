import { describe, expect, test } from 'vitest'
import type { AgentRun, HostedSession, SessionTurn } from './board.ts'
import { STOP_QUIET_MS, turnNow } from './session-turn.ts'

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
    // The lists are not proved: a done turn needs 60 s with no hook line...
    expect(read(session(done), T + STOP_QUIET_MS - 1)).toBe('working')
    expect(read(session(done), T + STOP_QUIET_MS)).toBe('stopped')
    // ...and no write by an agent of any session it held. Another session's agent, or one with no time, doesn't count.
    const agents = [agent('A', T + 30_000), agent('B', T - 5), agent('Z', T + 50_000), agent('B')]
    expect(read(session(done), T + 30_000 + STOP_QUIET_MS - 1, agents)).toBe('working')
    expect(read(session(done), T + 30_000 + STOP_QUIET_MS, agents)).toBe('stopped')
    // A start with no prompt yet has nothing that could still run. After a /clear, work from before it can.
    const startOf = (atStart: 'startup' | 'resume' | 'clear'): SessionTurn => ({ ...done, atStart } as SessionTurn)
    for (const atStart of ['startup', 'resume'] as const) {
      expect(read(session(startOf(atStart), { prompted: false }), T, agents), atStart).toBe('stopped')
    }
    expect(read(session(startOf('clear')), T + STOP_QUIET_MS - 1)).toBe('working')
    expect(read(session(startOf('clear')), T + STOP_QUIET_MS)).toBe('stopped')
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
