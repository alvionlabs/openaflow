// Whether a session can end with nothing lost, read fresh from its hook file, its transcripts, and its terminal's keys.
// The parts are the send gate's (send-gate.ts), but this rule is stricter: a wrong send types a word, and a wrong `free`
// ends work. In doubt it is never `free`. The rules are sprint run-end's shared contract §5.

import type { HookState } from './hook-state.ts'
import { hasDraft, isAsking, promptedSessions, type SendGateDeps } from './send-gate.ts'
import type { SendPath } from './send-path.ts'
import type { StoredSession } from './session-store.ts'
import type { TerminalChannel } from './terminal-channel.ts'

/** Why a session can't just end. `unknown`: the app can't tell. */
export type SessionWhy = 'works' | 'asks' | 'text' | 'unknown'
/** `seq`: the keys' number that an `end` compares again. A `free` with none is a session that isn't open: there is nothing to end. */
export type SessionAnswer = { state: 'free'; seq?: number } | { state: SessionWhy }

/** How long after a program's start its first prompt can still come: the start itself may carry one. */
const FIRST_PROMPT_MS = 60_000

export type SessionCheckDeps = Pick<SendGateDeps, 'sessions' | 'hooks' | 'idle' | 'rested' | 'now'> & {
  terminals: Pick<TerminalChannel, 'keys'>
  send: Pick<SendPath, 'mayHoldWord'>
}
export type SessionCheck = { check(marker: string): Promise<SessionAnswer> }

export function createSessionCheck(d: SessionCheckDeps): SessionCheck {
  /** What may still run of each conversation of the terminal. The turn's own end isn't enough: a shell can outlive it. */
  function workLeft(record: StoredSession, hook: HookState): 'works' | 'unknown' | undefined {
    const repo = { path: record.repoPath }
    const left = [...promptedSessions({ liveSession: hook.live?.session ?? record.sessionId }, hook)].map((session) => {
      const rest = hook.rests?.[session]
      if (rest) return d.rested(repo, session, rest) ? undefined : 'works'
      // Nothing says what the last turn left. Quiet transcripts end the send gate's wait, but they show no shell in the background.
      return d.idle(repo, session) ? 'unknown' : 'works'
    })
    return left.find((x) => x === 'works') ?? left.find((x) => x !== undefined)
  }

  async function read(marker: string): Promise<SessionAnswer> {
    const record = d.sessions().find((r) => r.marker === marker)
    if (!record || record.state === 'ended' || record.state === 'stopped') return { state: 'free' }
    if (record.state === 'starting') return { state: 'unknown' }
    const [hook, { keys, seq }] = await Promise.all([d.hooks.read(marker), d.terminals.keys(marker)])
    if (!hook?.turn) return { state: 'unknown' }
    if (isAsking(hook)) return { state: 'asks' }
    if (hook.turn.state !== 'ended') return { state: 'works' }
    if (hook.turn.atStart === 'startup' && d.now() - hook.turn.at < FIRST_PROMPT_MS) return { state: 'unknown' }
    const left = workLeft(record, hook)
    if (left) return { state: left }
    if (hasDraft(keys, hook) || (await d.send.mayHoldWord(marker))) return { state: 'text' }
    return { state: 'free', seq }
  }

  return { check: (marker) => read(marker).catch(() => ({ state: 'unknown' })) }
}
