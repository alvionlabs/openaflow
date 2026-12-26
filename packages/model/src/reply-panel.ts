// The Reply panel's rows and words: which reply pod waits for, and the chat to paste it in.
// Session ids and commands only, never prompt text. The page's panel and the desktop shell's toasts read it.

import { sendableReply } from './auto-continue.ts'
import type { BoardRepo } from './board.ts'
import { rowSessions, sessionView, shownSession } from './hosted.ts'
import { replySession, runReplies, type ReplyWord } from './replies.ts'
import { runTurn } from './run-turn.ts'
import type { RunSummary } from './runs.ts'

export const NO_SESSION = 'No pod session found for this run. Paste it in the chat that runs it.'
/** A hosted run's chat is the app's own terminal: no `claude --resume` to copy (sprint terminal-tab §6). */
export const HOSTED_CHAT = "This run's session is in the Terminal tab. Type the reply there."

/**
 * A session id the runner resumes: `^[A-Za-z0-9-]{1,64}$` with no leading `-`, the same rule as
 * the server's claude runner. Any other id, or no session, and a send could only fail.
 */
const SENDABLE_SESSION = /^[A-Za-z0-9][A-Za-z0-9-]{0,63}$/

/**
 * `send`: the word the row's Continue or Go button sends, only where sendableReply allows it and
 * the run has a session id the runner accepts. Without it the row keeps only Copy.
 */
export type ReplyRowView = { key: string; word: ReplyWord; why: string; send?: 'continue' | 'go' }
/** `cd`: absent for a Windows path no one quoting keeps safe (see `cdCommand`); the panel then shows `path` alone. */
export type ReplySessionView = { line: string; time?: string; path: string; cd?: string; resume?: string }
/**
 * `hosted`: the run's session is one the app hosts (`isHostedSession`), so no row sends (the server refuses it) and the
 * card says to type `word` in the terminal; `stopped` when the row's shown session ended or stopped; `resumable`
 * only then, when the session's `resume` is `ok` (the Terminal tab's Resume works).
 */
export type ReplyPanelView = {
  target: { repoId: string; run: string }
  rows: ReplyRowView[]
  session?: ReplySessionView
  noSession?: string
  hosted?: { word: ReplyWord; stopped: boolean; resumable?: true }
}

/** Local `HH:MM`. */
const clock = (ms: number) => {
  const d = new Date(ms)
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

/**
 * What a shell can act on inside `"<path>"`: `$`, `(`, `)` and a backtick in PowerShell or Git Bash,
 * and the curly double quotes, which PowerShell reads as closing the string. No one quoting is
 * safe in cmd.exe, PowerShell and bash at once. `%NAME%` isn't here: cmd.exe puts the variable's
 * value in, so the `cd` can fail or land elsewhere, but a folder name can't make it run a command.
 */
const WINDOWS_UNSAFE = /[$()`\u201C\u201D\u201E]/

/**
 * The `cd` line to copy. A POSIX path (starts with `/`) goes in single quotes, each `'` written
 * `'\''`, so a shell runs no `$(...)` or backtick in it. A Windows path keeps `cd "<path>"`: it
 * can't hold a `"`. With a WINDOWS_UNSAFE character it gets no line at all.
 */
function cdCommand(repoPath: string): string | undefined {
  if (repoPath.startsWith('/')) return `cd '${repoPath.replaceAll("'", "'\\''")}'`
  return WINDOWS_UNSAFE.test(repoPath) ? undefined : `cd "${repoPath}"`
}

/** The panel for the selected plan or fix run, when pod waits for a reply; undefined for a repo row or no reply. */
export function replyPanel(run: RunSummary | undefined, repo: BoardRepo | undefined, now: number): ReplyPanelView | undefined {
  if (!run || !repo || run.plan === undefined) return undefined
  const replies = runReplies(repo, run.plan, now)
  if (replies.length === 0) return undefined
  const plan = run.plan
  const s = replySession(repo, plan, now)
  const canSend = s?.resume !== undefined && SENDABLE_SESSION.test(s.id)
  const rows = replies.map((r): ReplyRowView => {
    const row: ReplyRowView = { key: r.reply, word: r.reply, why: r.why }
    if (canSend && r.reply !== 'try' && sendableReply(repo, plan, r.reply, now)?.key === r.key) row.send = r.reply
    return row
  })
  const target = { repoId: repo.id, run: plan }
  const holder = s && (repo.hosted ?? []).find((h) => h.sessions.includes(s.id))
  const shown = shownSession(rowSessions(repo, plan, now))
  // No agent yet, but the run's own session stopped in the app's terminal: that is the chat.
  const hosting = holder ? (shown ?? holder) : !s && runTurn(repo, plan, now) ? shown : undefined
  if (hosting) {
    const view = sessionView(hosting, now)
    const stopped = view === 'ended' || view === 'stopped'
    const word = (rows.find((r) => r.send !== undefined) ?? rows[0]!).word
    const copyOnly = rows.map(({ send: _send, ...r }): ReplyRowView => r)
    return { target, rows: copyOnly, noSession: HOSTED_CHAT, hosted: { word, stopped, ...(stopped && hosting.resume === 'ok' ? { resumable: true as const } : {}) } }
  }
  if (!s) return { target, rows, noSession: NO_SESSION }
  const session: ReplySessionView = { line: `Session ${s.id}`, path: s.repoPath }
  const cd = cdCommand(s.repoPath)
  if (cd !== undefined) session.cd = cd
  if (s.startedAt !== undefined) session.time = `first agent ${clock(s.startedAt)}`
  if (s.resume !== undefined) session.resume = s.resume
  return { target, rows, session }
}
