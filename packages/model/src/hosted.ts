// Hosted sessions: the sessions the app started in its terminal host, on the runs list.
// Which run a session joins, the one a row shows, and its view, word and dot.
// Pure. The shapes are sprint terminal-tab's shared contract §4 and session-life's §4; the rules and why are in
// .openaflow/workflows/claude-pod/state/feature-details/runs-and-pipeline.md.

import type { Board, BoardRepo, HostedSession, PrStatus, SavedRun, SessionTurn } from './board.ts'
import { goneRefs, isAppFixRun, listedFixRuns } from './fix-runs.ts'
import { START_ANSWER_MS, WAITING_AFTER_MS } from './intervals.ts'
import { hasRow, isAppPlan } from './pipeline.ts'
import { runAgents } from './run-agents.ts'
import { namesOf } from './run-parts.ts'
import type { RunState, RunSummary } from './runs.ts'
import { isPromptLate, promptDueAt, turnNow } from './session-turn.ts'

/** What a session shows: its stored state, with `live` read as `waiting` while Claude waits for you, or asks you something. */
export type SessionView = 'starting' | 'live' | 'waiting' | 'ended' | 'stopped'

/** What each view says of a start with no answer (`isUnanswered`). It claims nothing about Claude, which can still start. */
export const NO_ANSWER = "The terminal didn't answer"

/** What each view says of a start whose prompt is late (`isPromptLate`). */
export const LATE_PROMPT = "Claude hasn't taken your message yet"

/** The status dot of a view, as the runs list names them. */
export type SessionDot = 'run' | 'you' | 'idle'

/** `id` is a session the app hosts: one any hosted session held, in any state. */
export const isHostedSession = (repo: Pick<BoardRepo, 'hosted'>, id: string): boolean =>
  (repo.hosted ?? []).some((s) => s.sessions.includes(id))

/**
 * `run` (a plan slug, or a one-off run's `task-<slug>` or `fix-<slug>`) came from a session started in OpenAFlow: one in
 * `repo.hosted`, in any state, named the plan or holds the session of one of the run's agents. Any other run shows nowhere.
 */
export function isAppRun(repo: BoardRepo, run: string): boolean {
  const plan = repo.model.plans.find((p) => p.slug === run)
  return plan ? isAppPlan(repo, plan) : isAppFixRun(repo, run)
}

/** The runs a session can join: the ones the runs list shows, in its run order before sorting (plans, one-off runs, then plans whose file is gone). */
function listedRuns(repo: BoardRepo, now: number): string[] {
  if (!repo.refs && (repo.error !== undefined || !repo.model.docs.supported)) return []
  return [...repo.model.plans.filter((p) => hasRow(repo, p, now)).map((p) => p.slug), ...listedFixRuns(repo, now), ...goneRefs(repo)]
}

/**
 * When the session last touched the run: the newest `lastAt` (none is oldest) of the run's agents that hold one of its
 * `sessions`, or the time it named the run (`plans`). `undefined`: it never did.
 */
export function touchedAt(repo: BoardRepo, session: HostedSession, run: string): number | undefined {
  const names = namesOf(repo, run)
  const held = runAgents(repo, run).filter((a) => a.session !== '' && session.sessions.includes(a.session))
  const named = (session.plans ?? []).filter((p) => names.includes(p.slug))
  if (held.length === 0 && named.length === 0) return undefined
  return Math.max(...held.map((a) => a.lastAt ?? Number.NEGATIVE_INFINITY), ...named.map((p) => p.at))
}

/**
 * The plan or one-off run a session joins: the saved run that has it. Of several, which an older version saved, and of the
 * listed runs with no saved session, the one it touched last (`touchedAt`), then run order. `undefined`: the repo row.
 */
export function joinedRun(repo: BoardRepo, session: HostedSession, now: number): string | undefined {
  const mine = (repo.saved ?? []).flatMap((r) => (r.ref !== undefined && r.sessions.includes(session.marker) ? [r.ref] : []))
  const isSaved = (run: string) => repo.saved?.some((r) => r.ref === run && r.sessions.length > 0)
  const runs = listedRuns(repo, now).filter((run) => (mine.length > 0 ? mine.includes(run) : !isSaved(run)))
  if (runs.length === 1 && mine.length > 0) return runs[0]
  let best: { run: string; at: number } | undefined
  for (const run of runs) {
    const at = touchedAt(repo, session, run)
    if (at === undefined) continue
    if (!best || at > best.at) best = { run, at }
  }
  // Nothing says which one it touched, such as when its transcript is gone.
  return best?.run ?? runs.find((run) => run === mine.at(-1))
}

/** The saved run of a row, and `undefined` for the repo's own page or a run that isn't saved. */
export const savedRun = (repo: Pick<BoardRepo, 'saved'>, run: Pick<RunSummary, 'id'>): SavedRun | undefined =>
  run.id === undefined ? undefined : repo.saved?.find((r) => r.id === run.id)

/** The saved run with no plan yet that has the session. Of several, the newest one, so the session counts for one run. */
const planlessRun = (repo: BoardRepo, s: HostedSession): SavedRun | undefined => repo.saved?.findLast((r) => r.ref === undefined && r.sessions.includes(s.marker))

/**
 * The hosted sessions on one row, oldest first: a run's (`run` its plan slug or claim name), or the repo row's
 * (`undefined`), which leaves out those of a saved run with no plan yet. `runSessions` reads any row.
 */
export function rowSessions(repo: BoardRepo, run: string | undefined, now: number): HostedSession[] {
  return (repo.hosted ?? []).filter((s) => joinedRun(repo, s, now) === run && (run !== undefined || planlessRun(repo, s) === undefined))
}

/**
 * The sessions of any row, oldest first: a run with a plan, a saved run with no plan yet, or the repo's own page. A session
 * is on one row only: the listed run it touched last, else its run with no plan yet, else the repo's page.
 */
export function runSessions(repo: BoardRepo, run: Pick<RunSummary, 'plan' | 'id'>, now: number): HostedSession[] {
  if (run.plan !== undefined || run.id === undefined) return rowSessions(repo, run.plan, now)
  return (repo.hosted ?? []).filter((s) => planlessRun(repo, s)?.id === run.id && joinedRun(repo, s, now) === undefined)
}

/**
 * The session that the row's Terminal tab shows: its own (`runSessions`), else one that it shares with another run. A shared
 * one never counts for the row's state. `asked`: as in `shownSession`; it can name a shared one too, and on the repo's own
 * page any session of the repo (`sessionThatLeft`).
 */
export function terminalSession(repo: BoardRepo, run: Pick<RunSummary, 'plan' | 'id'>, now: number, asked?: string): HostedSession | undefined {
  const own = runSessions(repo, run, now)
  const markers = savedRun(repo, run)?.sessions ?? []
  const isRepoPage = run.plan === undefined && run.id === undefined
  const shared = (repo.hosted ?? []).filter((s) => (isRepoPage ? s.marker === asked : markers.includes(s.marker)) && !own.includes(s))
  return shared.find((s) => s.marker === asked) ?? shownSession(own, asked) ?? shownSession(shared)
}

/**
 * The session that the repo's own page showed, once a run has it: the user who looks at it there stays with it, also when it
 * goes on in a new one after a Resume. `undefined`: it is still the page's own, or it is gone.
 */
export function sessionThatLeft(repo: BoardRepo, shown: HostedSession, now: number): HostedSession | undefined {
  const all = repo.hosted ?? []
  const next = all.find((s) => s.marker === shown.marker) ?? all.find((s) => s.sessions.includes(shown.liveSession))
  return next && !rowSessions(repo, undefined, now).includes(next) ? next : undefined
}

/**
 * pod cleaned up after the merge of a PR of the run: its local branch is gone (`branch`, else the one that the run goes by), or a `continue` after the merge ended by
 * itself. `continue` counts only with the time of the merge. Branches that can't be read say nothing.
 */
export function isCleanedUp(repo: BoardRepo, run: string, pr: PrStatus | undefined, now: number, branch = run): boolean {
  if (pr?.state !== 'merged') return false
  if (repo.branches?.includes(branch) === false) return true
  const { mergedAt } = pr
  return mergedAt !== undefined && rowSessions(repo, run, now).some((s) => s.continuedAt !== undefined && s.continuedAt > mergedAt)
}

const isOpen = (s: HostedSession) => s.state === 'starting' || s.state === 'live'

/**
 * The session a row shows: the newest `starting` or `live` by `startedAt`, else the newest. A tie goes to the later record.
 * `asked`: the marker of the one the user asked for, which shows instead while the row still has it.
 */
export function shownSession(sessions: readonly HostedSession[], asked?: string): HostedSession | undefined {
  const wanted = asked === undefined ? undefined : sessions.find((s) => s.marker === asked)
  if (wanted) return wanted
  const newest = (xs: readonly HostedSession[]) => xs.reduce<HostedSession | undefined>((b, s) => (!b || s.startedAt >= b.startedAt ? s : b), undefined)
  return newest(sessions.filter(isOpen)) ?? newest(sessions)
}

/** The terminal gave no answer to the start in time. A late answer can still come, and makes the session live or takes it away. */
export const isUnanswered = (s: HostedSession, now: number): boolean => s.state === 'starting' && now - s.startedAt >= START_ANSWER_MS

/**
 * A live session waits for you when its turn asks (a question, a permission request, or a plan approval), or with no
 * `SessionStart` line `WAITING_AFTER_MS` after its start (a trust or sign-in prompt). One that is still `starting` waits
 * once the terminal's time to answer is over (`isUnanswered`), and one that didn't take its start's prompt in time too.
 */
export function sessionView(s: HostedSession, now: number): SessionView {
  if (isUnanswered(s, now) || isPromptLate(s, now) || (s.state === 'live' && s.turn?.state === 'asks')) return 'waiting'
  if (s.state === 'live' && !s.hooked && now - s.startedAt >= WAITING_AFTER_MS) return 'waiting'
  return s.state
}

/** When a session that gave no sign yet needs you. */
function silentAt(s: HostedSession): number | undefined {
  if (s.state === 'starting') return s.startedAt + START_ANSWER_MS
  return s.state === 'live' && !s.hooked ? s.startedAt + WAITING_AFTER_MS : promptDueAt(s)
}

/**
 * When the next open session with no sign from Claude, or from the terminal, needs you, or `undefined` when none is on the
 * way there. Only the clock tells, and no new Board comes, so a view wakes up at this time.
 */
export function nextSilentAt(board: Board, now: number): number | undefined {
  const limits = board.repos.flatMap((repo) => (repo.hosted ?? []).map(silentAt))
  const next = Math.min(...limits.filter((at): at is number => at !== undefined && at > now))
  return Number.isFinite(next) ? next : undefined
}

/** The session's status words. */
export function sessionWord(s: HostedSession, now: number): string {
  switch (sessionView(s, now)) {
    case 'starting':
      return 'Starting'
    case 'live':
      return 'Live'
    case 'waiting':
      return isUnanswered(s, now) ? NO_ANSWER : isPromptLate(s, now) ? LATE_PROMPT : 'Waiting for you'
    case 'ended':
      return s.exitCode !== undefined && s.exitCode !== 0 ? `Ended · Claude exited with code ${s.exitCode}` : 'Ended · Claude exited'
    case 'stopped':
      return s.stopReason ? `Stopped · ${s.stopReason}` : 'Stopped'
  }
}

const DOTS: Record<SessionView, SessionDot> = { starting: 'run', live: 'run', waiting: 'you', ended: 'idle', stopped: 'idle' }

export const sessionDot = (view: SessionView): SessionDot => DOTS[view]

const STATES: Record<SessionDot, RunState> = { run: 'running', you: 'needs-you', idle: 'idle' }

/** The state that its shown session gives the repo's own page. A run with no plan yet has its own rule (`planlessState`). */
export const sessionState = (s: HostedSession, now: number): RunState => STATES[sessionDot(sessionView(s, now))]

/**
 * A run with no plan yet: its shown session, and the state that it gives the run. The list and the run keeper both read this.
 * An open session whose turn ended needs you, except in a talk, where only an API error does. No session of its own: idle.
 */
export function planlessState(repo: BoardRepo, run: Pick<SavedRun, 'id' | 'kind'>, now: number): { state: RunState; session?: HostedSession } {
  const session = shownSession(runSessions(repo, { id: run.id }, now))
  if (!session) return { state: 'idle' }
  if (!isOpen(session)) return { state: 'idle', session }
  if (sessionView(session, now) === 'waiting') return { state: 'needs-you', session }
  const turn = endedTurn(repo, session, now)
  if (!turn) return { state: 'running', session }
  return { state: run.kind === 'talk' && turn.why !== 'error' ? 'idle' : 'needs-you', session }
}

/** The turn of a live session that stands still: it ended, or no prompt came yet. */
export const endedTurn = (repo: BoardRepo, s: HostedSession, now: number): Extract<SessionTurn, { state: 'ended' }> | undefined =>
  s.state === 'live' && s.turn?.state === 'ended' && turnNow(repo, s, now) === 'stopped' ? s.turn : undefined

/**
 * What still ran when the turns of the run's open sessions ended, in the words of the Next step card and of the flow's
 * card. Any newer turn, or the end of a session, takes it away.
 */
export function stillRunning(repo: BoardRepo, run: Pick<RunSummary, 'plan' | 'id'>, now: number): string | undefined {
  const n = runSessions(repo, run, now).reduce((sum, s) => sum + (endedTurn(repo, s, now)?.shells ?? 0), 0)
  return n > 0 ? `Still running: ${n} background ${n === 1 ? 'command' : 'commands'}` : undefined
}

/** The session's name in the quit dialog: `<repo name> · <joined run>`, or `<repo name> · no plan yet` on the repo row. */
export const sessionLabel = (repo: BoardRepo, session: HostedSession, now: number): string =>
  `${repo.name} · ${joinedRun(repo, session, now) ?? 'no plan yet'}`
