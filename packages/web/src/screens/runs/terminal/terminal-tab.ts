// The Terminal tab (sprint terminal-tab T1, §7 and §8): when a row has it, its dot, and what it draws for the row's
// shown session: the live terminal, or the stop bar over the faded last screen. Also the browser build's note in
// place of the tab. Pure; TerminalTab.tsx and TerminalView.tsx are the glue.

import {
  finalPr,
  handBackPr,
  isCleanedUp,
  isDraftPr,
  isFinishedPlan,
  isLeft,
  isRepoRow,
  isUnanswered,
  listRuns,
  NO_ANSWER,
  NO_ANSWER_DETAIL,
  podWork,
  rowSessions,
  runName,
  runParts,
  sessionDot,
  sessionName,
  sessionView,
  sessionWord,
  stagingPr,
  type ArchivedRun,
  type BoardRepo,
  type HostedSession,
  type PrStatus,
  type RunPart,
  type RunSummary,
  type SessionDot,
  type SessionResume,
} from '@openaflow/model'
import { hashFor, namesRun, parseHash } from '../../../selection.ts'
import { dateTimeOf } from '../../archive/archive-view.ts'
import type { TerminalHandlers } from '../../../terminal-link.ts'
import { DESKTOP_TERMINAL } from '../flow/next-step.ts'
import type { ITerminalOptions } from '@xterm/xterm'
import type { TerminalLook } from '../../../theme/terminal-theme.ts'
import type { ChipClass } from '../runs-view.ts'

/** A live session's terminal that the host can't give: it has no such session, or the host can't be used. */
export const UNAVAILABLE = 'This terminal is not available.'
/** The end line when the record has no end time (`stopped · app closed`, and reconcile's `ended`). */
export const ENDED_NO_TIME = 'The terminal has ended.'

/** What the stop bar's buttons do. */
export const RESUME_LINE = 'Resume goes on with the same conversation.'
export const ARCHIVE_LINE = 'Archive moves this run out of the sidebar, and deletes nothing.'
/** The page of a repo keeps a session that is in no run, so there is nothing to archive. */
export const NO_RUN = 'In no run'
export const CANT_RESUME = "Can't resume"
/** Why Resume can't start the session again: the stop bar's line, and the alert's words for `can't resume: <reason>`. */
export const RESUME_BLOCKED: Readonly<Record<Exclude<SessionResume, 'ok'>, string>> = {
  'no folder': 'The repo folder is gone.',
  'no conversation': 'The session file is gone.',
  'in use': 'Another terminal holds this session.',
}

/** The sideload stop line (§7), and the word the page draws in mono. */
export const SIDELOAD_FLAG = 'disableSideloadFlags'
export const SIDELOAD_LINE = `Claude couldn't start. Your organization's ${SIDELOAD_FLAG} setting blocks the plugins OpenAFlow loads.`

/**
 * How the session stands on the stop bar: its word, and when it stopped. `resume`: the bar offers Resume. `cant`: why it
 * doesn't, when the app knows. `sideload`: `cant` is the sideload stop line, with `SIDELOAD_FLAG` in mono.
 */
export type StopBar = { dot: ChipClass; word: string; line: string; resume: boolean; cant?: string; sideload?: true }
/** Which work the stop bar is about. `about`: its kind. `finish`: whether it is finished; none for a session in no run. */
export type StopWork = { name: string; about: string; finish?: string }
export type TerminalBody = { kind: 'terminal' } | { kind: 'stopped'; bar: StopBar }
export type BrowserView = Pick<StopBar, 'dot' | 'word' | 'line'> & { note: string }

const DOT_CLASS: Record<SessionDot, ChipClass> = { run: 's-run', you: 's-you', idle: 's-idle' }

/** The Terminal tab shows only in the desktop app (its terminal bridge) and only on a row with a hosted session. */
export const hasTerminalTab = (terminals: boolean, shown: HostedSession | undefined): boolean => terminals && shown !== undefined

/** A local time as HH:MM. */
export function clock(ms: number): string {
  const d = new Date(ms)
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

/** `14:02` on the same day, else `Dec 27, 14:02`, with the year when it isn't this one. */
function whenOf(at: number, now: number): string {
  if (new Date(at).toDateString() === new Date(now).toDateString()) return clock(at)
  return dateTimeOf(at, now)
}

const isOpen = (s: HostedSession, now: number) => {
  const v = sessionView(s, now)
  return v === 'starting' || v === 'live' || v === 'waiting'
}

/**
 * The tab's dot class, from the session's dot (§4): the run dot while the shown session is starting or live, the
 * needs-you dot while it waits for you (as the sidebar's row). None once it ended or stopped, or with no session.
 */
export const tabDot = (s: HostedSession | undefined, now: number): ChipClass | undefined =>
  s !== undefined && isOpen(s, now) ? DOT_CLASS[sessionDot(sessionView(s, now))] : undefined

const endLine = (s: HostedSession, now: number) => (s.endedAt === undefined ? ENDED_NO_TIME : `The terminal ended at ${whenOf(s.endedAt, now)}.`)

/** When the Claude session stopped. With no end time, the last thing that its turn did says about when. */
function stoppedLine(s: HostedSession, now: number): string {
  if (s.endedAt !== undefined) return `Its Claude session stopped at ${whenOf(s.endedAt, now)}.`
  return s.turn === undefined ? 'Its Claude session stopped.' : `Its Claude session stopped. It was last active at ${whenOf(s.turn.at, now)}.`
}

const status = (s: HostedSession, now: number) => ({ dot: DOT_CLASS[sessionDot(sessionView(s, now))], word: sessionWord(s, now) })

/**
 * The stop bar of an ended or stopped session: why and when it stopped, and whether Resume can start it again. `terminals`
 * false (the browser build): never Resume.
 */
export function stopBar(s: HostedSession, now: number, terminals: boolean): StopBar {
  const bar: StopBar = { ...status(s, now), line: stoppedLine(s, now), resume: false }
  // The server says why (§7); the page never reads Claude's text. No Resume, whatever `resume` says.
  if (s.blocked === 'sideload') return { ...bar, cant: SIDELOAD_LINE, sideload: true }
  if (!terminals || s.resume === undefined) return bar
  if (s.resume === 'ok') return { ...bar, resume: true }
  // A word this page doesn't know (a newer server): no Resume, and no reason.
  const why = (RESUME_BLOCKED as Record<string, string | undefined>)[s.resume]
  return why === undefined ? bar : { ...bar, cant: `${CANT_RESUME}. ${why}` }
}

const ONLY_YOU = 'only you can say if it is finished'
const notYet = (what: string) => `Not finished yet: ${what}.`
const openPr = ({ number, isDraft }: Pick<PrStatus, 'number' | 'isDraft'>) => notYet(isDraft ? `PR #${number} is a draft` : `PR #${number} waits for its merge`)

/** Whether the run is finished: what it still waits for, or that only the user can say so. */
export function finishLine(repo: BoardRepo, run: RunSummary, now: number): string {
  if (run.finishedAt !== undefined) return 'Finished.'
  if (run.state === 'blocked') return notYet('a question waits for your answer')
  const plan = repo.model.plans.find((p) => p.slug === run.plan)
  if (plan && !isFinishedPlan(plan)) return notYet('its plan still has work to do')
  const pr = plan && finalPr(repo, plan)
  const number = pr?.number ?? (plan && handBackPr(plan))
  const parts = run.plan === undefined ? [] : runParts(repo, run.plan)
  if (number === undefined) return branchLine(repo, run, parts, now) ?? `It has no PR, so ${ONLY_YOU}.`
  if (pr === undefined) return notYet(`the app can't see if PR #${number} merged`)
  if (pr.state === 'open') return openPr(pr)
  if (pr.state !== 'merged') return `PR #${number} was closed without a merge, so ${ONLY_YOU}.`
  const staging = plan && stagingPr(repo, plan)
  if (staging !== undefined) return notYet(`PR #${staging} from staging ${isDraftPr(repo, staging) ? 'is a draft' : 'waits for its merge'}`)
  if (run.plan !== undefined && !isCleanedUp(repo, run.plan, pr, now)) return notYet(`PR #${number} merged, but Claude didn't clean up after it`)
  return branchLine(repo, run, parts, now) ?? notYet('something of it is still open')
}

/** The same for the branches of the run that are no plan. `undefined`: none of them has a PR. */
function branchLine(repo: BoardRepo, run: RunSummary, parts: readonly RunPart[], now: number): string | undefined {
  const prs = parts.flatMap(({ pr, name }) => (pr ? [{ ...pr, name }] : []))
  const open = prs.find((pr) => pr.state === 'open')
  if (open) return openPr(open)
  if (prs.length === 0) return undefined
  const next = parts.find((part) => isLeft(repo, part))
  if (next) return notYet(next.name === undefined ? 'its newest work has no PR yet' : `its branch ${next.name} has no PR yet`)
  const merged = prs.filter((pr) => pr.state === 'merged')
  if (merged.length === 0) return `PR #${prs[0]!.number} was closed without a merge, so ${ONLY_YOU}.`
  const dirty = merged.find((pr) => !isCleanedUp(repo, run.plan!, pr, now, pr.name))
  return notYet(dirty ? `PR #${dirty.number} merged, but Claude didn't clean up after it` : 'something of it is still open')
}

/** The work that the stop bar names: the run of the page, or on a repo's own page the session's run, else the session itself. */
export function stopWork(repo: BoardRepo, run: RunSummary, session: HostedSession, now: number): StopWork {
  if (isRepoRow(run)) {
    const saved = ownRun(repo, session.marker)
    const own = saved && listRuns({ generatedAt: now, gh: 'unknown', repos: [repo] }, now).find((r) => r.id === saved.id)
    return own ? stopWork(repo, own, session, now) : { name: sessionName(session), about: NO_RUN }
  }
  return { name: runName(run, repo), about: podWork.record(repo, run, now).about, finish: finishLine(repo, run, now) }
}

/** The live run that has the session. Of several, the newest one. */
const ownRun = (repo: BoardRepo, marker: string) => repo.saved?.findLast((r) => r.sessions.includes(marker))

/** One session to pick on the page of a repo. `name`: that of its run. */
export type PageSession = { marker: string; name: string; started: string }

/**
 * The sessions that the page of a repo can show, newest first: each open one that is in no live run, since an archived run
 * can leave its own open, and the one that shows (`shown`). None on the page of a run.
 */
export function pageSessions(repo: BoardRepo, run: RunSummary, shown: string, archive: readonly ArchivedRun[], now: number): PageSession[] {
  if (!isRepoRow(run)) return []
  const own = rowSessions(repo, undefined, now)
  return (repo.hosted ?? [])
    .filter((s) => s.marker === shown || (own.includes(s) && isOpen(s, now)))
    .sort((a, b) => b.startedAt - a.startedAt)
    .map((s) => ({ marker: s.marker, name: ownRun(repo, s.marker)?.name ?? archive.find((r) => r.openSessions?.includes(s.marker))?.name ?? sessionName(s), started: whenOf(s.startedAt, now) }))
}

/**
 * The stop bar's busy button and its one alert box: busy while Resume or Archive runs; the error of the button pressed last,
 * but no Resume error once the bar offers no Resume (`offers`), so one error shows in one place.
 */
export function barStatus(o: { archiving: boolean; archiveError?: string | undefined; resuming: boolean; offers: boolean; resumeError?: string | undefined; last: 'resume' | 'archive' }): { busy?: 'resume' | 'archive'; error?: string } {
  const busy = o.resuming ? 'resume' : o.archiving ? 'archive' : undefined
  // A Resume refusal once the bar no longer offers Resume (the Board says why it can't): the bar says it, once.
  const error = o.last === 'resume' ? (o.offers ? o.resumeError : undefined) : o.archiveError
  return { ...(busy ? { busy } : {}), ...(error ? { error } : {}) }
}

/** Starting, live, and waiting draw the terminal; ended and stopped draw the stop bar. */
export const terminalBody = (s: HostedSession, now: number, terminals: boolean): TerminalBody => (isOpen(s, now) ? { kind: 'terminal' } : { kind: 'stopped', bar: stopBar(s, now, terminals) })

/** The browser build (no terminal bridge): the session's dot, word, and one line, with the desktop note in place of buttons. */
export function browserView(s: HostedSession, now: number): BrowserView {
  const line = noAnswerLine(s, now) ?? (isOpen(s, now) ? `The terminal started at ${whenOf(s.startedAt, now)}.` : endLine(s, now))
  return { ...status(s, now), line, note: DESKTOP_TERMINAL }
}

/**
 * Open terminal, and the move to the tab after a New session, ask for focus in the live terminal. `take` it once the
 * view is attached, `wait` while it attaches, or `drop` the request on a screen that can't take keys (ended, stopped,
 * not available), so it never fires later.
 */
export type FocusMove = 'take' | 'drop' | 'wait'

/**
 * The run a focus request is for, as its hash (`hashFor`): the run the page's hash names, since
 * a started New session moves the page in the same tick, before the screen shows it; else (no hash, or junk) the shown run.
 */
export function focusRun(hash: string, shown: string): string {
  const route = parseHash(hash)
  return route === undefined ? shown : hashFor({ repoId: route.repoId, plan: route.plan, id: route.id })
}

/** Whether a focus request is for the run that shows. A run keeps it when it gets a plan. On any other run it is dropped, so it never takes focus there. */
export const asksFocusOn = (ask: string | undefined, shown: RunSummary | undefined): boolean => ask !== undefined && namesRun(parseHash(ask), shown)

export function focusMove(v: { attached: boolean; ended: boolean; lost: boolean }): FocusMove {
  if (v.ended || v.lost) return 'drop'
  return v.attached ? 'take' : 'wait'
}

/** Why the host can't give a session's screen: it has no such session (`gone`), or it can't be used (`unavailable`). */
export type Lost = 'gone' | 'unavailable' | undefined

/** A `starting` session holds its attach until it is live: the host may not hold it yet, and an early attach would read as gone. */
export const canAttach = (s: HostedSession): boolean => s.state !== 'starting'

/** The line over the empty terminal of a start that got no answer. It goes away when a late answer makes the session live. */
export const noAnswerLine = (s: HostedSession, now: number): string | undefined => (isUnanswered(s, now) ? `${NO_ANSWER}. ${NO_ANSWER_DETAIL}` : undefined)

/** The parts of an xterm that `screenHandlers` uses. */
type Screen = { reset(): void; write(data: string, done?: () => void): void; resize(cols: number, rows: number): void; options: Pick<ITerminalOptions, 'windowsPty'> }

/** The view's handlers on the terminal link: a replay draws the whole screen again and brings the terminal back. */
export function screenHandlers(t: Screen, setLost: (l: Lost) => void, refit: () => void = () => {}): TerminalHandlers & { hostSizes(): boolean } {
  let hostSizes = false
  return {
    /** Whether the terminal takes its sizes from the host. If so, the view only asks for one. */
    hostSizes: () => hostSizes,
    replay(data, host) {
      hostSizes = host !== undefined
      if (host !== undefined) {
        t.options.windowsPty = host.windowsPty
        t.resize(host.cols, host.rows)
      }
      // A replay after the host restarted draws the whole screen again.
      t.reset()
      t.write(data)
      setLost(undefined)
    },
    size({ cols, rows, row }) {
      t.write(`\x1b[${row}d`, () => t.resize(cols, rows))
    },
    data(data, written) {
      t.write(data, written)
    },
    exit() {
      // The Board says it ended; the stop bar comes from there. The host sends no more sizes.
      if (!hostSizes) return
      hostSizes = false
      t.write('', refit)
    },
    gone: () => setLost('gone'),
    unavailable: () => setLost('unavailable'),
  }
}

/** The saved screen is asked for once the host lacks an ended session. */
export const wantSaved = (v: { ended: boolean; lost: Lost }): boolean => v.ended && v.lost !== undefined

/**
 * What the view draws (session-life §9). A live session: the terminal, or the unavailable line once the host lacks it.
 * Under the stop bar: the host's replay while it holds the session; else the saved screen; else nothing.
 */
export function screenUnder(v: { ended: boolean; lost: Lost; saved: string | undefined }): { show: 'terminal' | 'saved' | 'none'; line?: string } {
  if (v.lost === undefined) return { show: 'terminal' }
  if (!v.ended) return { show: 'none', line: UNAVAILABLE }
  return { show: v.saved === undefined ? 'none' : 'saved' }
}

/** Lines a terminal view keeps above its screen when the session has no `scrollback` (an older record). xterm's own default is 1,000. */
export const DEFAULT_SCROLLBACK = 5_000

/** The xterm options for one session's view: the page's look, 4.5:1 for every colour, and the session's own scrollback. */
export function terminalOptions(o: { look: TerminalLook; scrollback: number | undefined; ended: boolean }): ITerminalOptions {
  // 4.5:1 for every colour: xterm's own ANSI green is about 2.5:1 on the light --card.
  return { ...o.look, minimumContrastRatio: 4.5, cursorBlink: true, disableStdin: o.ended, scrollback: o.scrollback ?? DEFAULT_SCROLLBACK }
}
