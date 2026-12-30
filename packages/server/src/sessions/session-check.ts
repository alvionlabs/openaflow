// Whether a session can end with nothing lost, read fresh from its hook file, its transcripts, and its terminal's keys.
// The parts are the send gate's (send-gate.ts), but this rule is stricter: a wrong send types a word, and a wrong `free`
// ends work. In doubt it is never `free`. The rules are sprint run-end's shared contract §5.

import path from 'node:path'
import { isRepoRow, listRuns, runName, runSessions, sessionName, type Board, type HostedSession, type SessionWhy } from '@openaflow/model'
import type { HookState } from './hook-state.ts'
import { hasDraft, isAsking, promptedSessions, withFreshSessions, type SendGateDeps } from './send-gate.ts'
import type { SendPath } from './send-path.ts'
import { hostedSession, type StoredSession } from './session-store.ts'
import type { QuitState, TerminalChannel } from './terminal-channel.ts'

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
  /** What may still run of each conversation of the terminal. The turn's own end isn't enough: a background command can outlive it, and ends with the session. */
  function workLeft(record: StoredSession, hook: HookState): 'works' | 'command' | 'unknown' | undefined {
    const repo = { path: record.repoPath }
    const left = [...promptedSessions({ liveSession: hook.live?.session ?? record.sessionId }, hook)].map((session) => {
      const rest = hook.rests?.[session]
      if (rest?.why === 'shells') return 'command'
      if (rest && !d.rested(repo, session, rest)) return 'works'
      if (rest) return hook.commands?.includes(session) ? 'unknown' : undefined
      // Nothing says what the last turn left. Quiet transcripts end the send gate's wait, but they show no shell in the background.
      return d.idle(repo, session) ? 'unknown' : 'works'
    })
    return (['works', 'command', 'unknown'] as const).find((x) => left.includes(x))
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

/**
 * What each open session does, oldest first, for the quit. The run's name and whether it needs the user come from the
 * Board, with each session read again. A run that is finished reads `idle`, so its session is `done`.
 */
export function createQuitStates(d: Pick<SessionCheckDeps, 'sessions' | 'hooks' | 'now'> & SessionCheck & { board(): Board }): () => Promise<QuitState[]> {
  return async () => {
    const records = d.sessions()
    const open = records.filter((r) => r.state === 'starting' || r.state === 'live')
    const answers = await Promise.all(open.map((r) => d.check(r.marker)))
    const board = d.board()
    const markers = new Set([...open.map((r) => r.marker), ...board.repos.flatMap((r) => (r.hosted ?? []).map((h) => h.marker))])
    const hooks = new Map(await Promise.all([...markers].map(async (m) => [m, await d.hooks.read(m)] as const)))
    const now = d.now()
    const repos = board.repos.map((r) => withFreshSessions(r, records, hooks))
    const rows = listRuns({ ...board, repos }, now)

    /** The session's repo, and its run: the one that it touched last. A repo that left the Board has only the folder's name. */
    const placeOf = (record: StoredSession) => {
      const has = (s: HostedSession) => s.marker === record.marker
      const repo = repos.find((r) => r.hosted?.some(has))
      const run = repo && rows.find((r) => r.repoId === repo.id && !isRepoRow(r) && runSessions(repo, r, now).some(has))
      const name = run ? runName(run, repo) : sessionName(hostedSession(record, undefined))
      return { run, label: `${repo?.name ?? path.basename(record.repoPath)} · ${name}` }
    }
    return open.map((record, i) => {
      const { run, label } = placeOf(record)
      const { state } = answers[i]!
      const needsUser = run?.state === 'needs-you' || run?.state === 'blocked'
      return { id: record.marker, label, state: state !== 'free' ? state : needsUser ? 'waits' : 'done' }
    })
  }
}
