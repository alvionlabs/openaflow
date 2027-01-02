// The words the app types into a run's own live session, and which one a run gets now. The Next step card, the send route,
// and Auto-continue all read this one rule. Pure. The rule is sprint card-actions's shared contract §1 to §3.

import { autoMaySend, sendableFrom } from './auto-continue.ts'
import type { AutoToggleView, Board, BoardRepo, HostedSession, SessionTurn } from './board.ts'
import { branchPrs, fixPrBusy, hasBranchesLeft, mergedPr, workOf } from './fix-runs.ts'
import { rowSessions, touchedAt } from './hosted.ts'
import { finalMerged, heldAutopilotStop, isAutopilot, isFinishedRun, isHalted, stopsRun } from './pipeline.ts'
import { runReplies, type ReplySignal, type RunReply } from './replies.ts'
import type { PlanModel, QueueItem } from './run-model.ts'
import { namesOf } from './run-parts.ts'
import { runTurn } from './run-turn.ts'
import { draftPrs, prElsewhere, waitingPrs } from './waiting-prs.ts'

/** What the app may type: a reply to pod, or the run's `/pod:autopilot` command. */
export type SendWord = 'continue' | 'go' | 'autopilot'

/** A run name that can stand in the command: nothing that could end the line, or read as a flag. */
const RUN_NAME = /^[A-Za-z0-9_][\w-]{0,99}$/

/** The exact text of a word: the only three the app ever types. `undefined`: the run's name doesn't fit in the command. */
export function sendText(word: SendWord, run: string): string | undefined {
  if (word === 'continue' || word === 'go') return word
  return word === 'autopilot' && RUN_NAME.test(run) ? `/pod:autopilot ${run}` : undefined
}

/** `key` names the stop it answers: the reply's key, `stop:<marker>:<turn time>`, or `limit:<marker>:<turn time>`. */
export type RunSend = { word: SendWord; key: string; marker: string }
/** The word moves an interrupted or failed turn on: it answers no reply of pod's, so a toggle doesn't remember the key. */
export const isTurnKey = (key: string): boolean => key.startsWith('stop:')
/** `resume`: the session has closed; `word` is what it gets once it is back, by a press of its own. */
export type RunStep = { kind: 'send'; send: RunSend } | { kind: 'resume'; marker: string; word: SendWord }

type Ended = Extract<SessionTurn, { state: 'ended' }>
/** `reply`: the reply of pod's that the word gives, when it is one. */
type Choice = { word: SendWord; key: string; reply?: RunReply }

const isOpen = (s: HostedSession) => s.state === 'starting' || s.state === 'live'

/** The run's session that touched it last (`touchedAt`), so a word never goes to its planning session. A tie: the open one, then the newest. */
function targetOf(repo: BoardRepo, run: string, now: number): HostedSession | undefined {
  const at = (s: HostedSession) => touchedAt(repo, s, run) ?? Number.NEGATIVE_INFINITY
  const rank = (s: HostedSession) => [at(s), isOpen(s) ? 1 : 0, s.startedAt]
  const isBefore = (a: number[], b: number[]) => {
    const i = a.findIndex((n, j) => n !== b[j])
    return i >= 0 && a[i]! < b[i]!
  }
  return rowSessions(repo, run, now).reduce<HostedSession | undefined>((best, s) => (best && isBefore(rank(s), rank(best)) ? best : s), undefined)
}

const isBlocked = (e: QueueItem) => e.type.trim().toUpperCase() === 'BLOCKED' && (stopsRun(e) || isHalted({ queue: [e] }))

/** The queue entries of the run: a plan's own, and those that name one of its branches. */
function entriesOf(repo: BoardRepo, run: string, plan: PlanModel | undefined): QueueItem[] {
  const names = namesOf(repo, run).filter((name) => name !== plan?.slug)
  return [...(plan?.queue ?? []), ...repo.model.queue.filter((e) => names.includes(workOf(e) ?? ''))]
}

/** The replies of a stop that your merge answered: pod hasn't gone on since. */
const MERGED: ReadonlySet<ReplySignal> = new Set<ReplySignal>(['wave-merged', 'final-merged', 'fix-merged'])

/** What to type into the run's session `marker`, whose turn ended as `turn` says. First match wins. */
function choose(repo: BoardRepo, run: string, marker: string, turn: Ended, now: number): Choice | undefined {
  const plan = repo.model.plans.find((p) => p.slug === run)
  const blocked = entriesOf(repo, run, plan).filter(isBlocked)
  // The plan-complete entry counts through its PR, which waits on you until gh says it merged. A PR that an agent holds is
  // yours once that work is done, and a draft once it is ready, so nothing goes out past them either.
  const isHeld = blocked.some((e) => e.answer === undefined) || [...waitingPrs(repo, now), ...draftPrs(repo, now)].some((pr) => pr.run === run) || prElsewhere(repo, run, now) !== undefined || fixPrBusy(repo, run, now) !== undefined
  const isFinished = plan ? finalMerged(repo, plan) && !hasBranchesLeft(repo, run) : mergedPr(repo, run) !== undefined
  // Pod's own note of the stop names the command, whatever ended the turn after it.
  const isNoted = plan !== undefined && heldAutopilotStop(repo, plan, now) !== undefined
  const autopilot = plan !== undefined && isAutopilot(plan)
  const limit: Choice = { word: 'autopilot', key: `limit:${marker}:${turn.at}` }
  const stop: Choice = { word: 'continue', key: `stop:${marker}:${turn.at}` }

  // An empty conversation knows no run, so a reply says nothing there. The command finds its place in the docs.
  if (turn.atStart === 'startup' || turn.atStart === 'clear') return autopilot && !isFinished && !isHeld ? limit : undefined

  const replies = runReplies(repo, run, now)
  const reply = (word: 'continue' | 'go'): Choice | undefined => {
    const r = sendableFrom(replies, word)
    return r && { word, key: r.key, reply: r }
  }
  if (replies.some((r) => MERGED.has(r.signal))) return reply('continue')
  if (isHeld) return undefined
  if (blocked.length > 0) return reply('continue')
  if (isFinished) return undefined
  if (turn.why !== 'done' && !isNoted) return stop
  if (autopilot) return limit
  return reply('continue') ?? reply('go') ?? (turn.atStart === 'resume' ? stop : undefined)
}

type Decision = { kind: 'send'; send: RunSend; turn: Ended; reply?: RunReply } | Extract<RunStep, { kind: 'resume' }>

function decide(repo: BoardRepo, run: string, now: number): Decision | undefined {
  if (isFinishedRun(repo, run)) return undefined
  // A session of the run that works or asks, or one that says nothing yet: not a stop.
  if (runTurn(repo, run, now)?.state !== 'stopped') return undefined
  const target = targetOf(repo, run, now)
  if (!target) return undefined
  const { marker } = target
  const typed = (turn: Ended) => {
    const choice = choose(repo, run, marker, turn, now)
    return choice && sendText(choice.word, run) !== undefined ? choice : undefined
  }
  if (!isOpen(target)) {
    if (target.resume !== 'ok') return undefined
    // The turn it has once it is back. With nothing to type then, there is nothing to bring it back for.
    const next = typed({ state: 'ended', why: 'done', at: 0, atStart: 'resume' })
    return next && { kind: 'resume', marker, word: next.word }
  }
  const { turn } = target
  if (turn?.state !== 'ended') return undefined
  const choice = typed(turn)
  return choice && { kind: 'send', send: { word: choice.word, key: choice.key, marker }, turn, ...(choice.reply ? { reply: choice.reply } : {}) }
}

/** What moves a stopped run on: a word for its session, or Resume first. `undefined`: nothing the app can send. */
export function runStep(repo: BoardRepo, run: string, now: number): RunStep | undefined {
  const d = decide(repo, run, now)
  return d?.kind === 'send' ? { kind: 'send', send: d.send } : d
}

/**
 * pod waits for this merge of a branch's PR. The newest merge only, so an older one never goes out after it. While the run has
 * other work left, only a merge that came after the turn ended: pod's last words were of that other work otherwise. Not in
 * the middle of a plan, where the same word moves the plan on.
 */
function isAwaited(repo: BoardRepo, run: string, reply: RunReply, turn: Ended): boolean {
  if (reply.signal !== 'fix-merged') return true
  const plan = repo.model.plans.find((p) => p.slug === run)
  if (plan && !finalMerged(repo, plan)) return false
  const at = (n: number | undefined) => repo.prs.find((p) => p.number === n)?.mergedAt ?? Number.NEGATIVE_INFINITY
  const mergedAt = at(reply.pr)
  if (branchPrs(repo, run).some((pr) => pr.state === 'merged' && at(pr.number) > mergedAt)) return false
  return !hasBranchesLeft(repo, run) || mergedAt >= turn.at
}

/**
 * What Auto-continue sends for this toggle's run now: only `continue` for a reply pod waits for (`autoMaySend`), after a
 * turn that ended by itself, once per stop. An error, an interrupt, a Resume, a `/clear`, and autopilot's limit are yours.
 */
export function autoWillSend(repo: BoardRepo, toggle: AutoToggleView, now: number): RunSend | undefined {
  const d = decide(repo, toggle.run, now)
  if (d?.kind !== 'send' || d.send.word !== 'continue' || !d.reply) return undefined
  if (d.turn.why !== 'done' || d.turn.atStart || !autoMaySend(repo, d.reply, now) || !isAwaited(repo, toggle.run, d.reply, d.turn)) return undefined
  return d.send.key === toggle.lastKey || toggle.answeredKeys?.includes(d.send.key) ? undefined : d.send
}

/** The automatic sends due now, one per toggle at most, in the toggles' order. */
export function autoDue(board: Board, now: number): (RunSend & { repoId: string; run: string })[] {
  return (board.autoContinue ?? []).flatMap((toggle) => {
    const repo = board.repos.find((r) => r.id === toggle.repoId)
    const send = repo && autoWillSend(repo, toggle, now)
    return send ? [{ ...send, repoId: toggle.repoId, run: toggle.run }] : []
  })
}
