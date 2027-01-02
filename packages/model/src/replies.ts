// Replies: which reply pod waits for on a run, and the chat to paste it in.
// Pure. The rules and why are in .openaflow/workflows/claude-pod/state/feature-details/queue-and-replies.md.

import type { BoardRepo } from './board.ts'
import { branchPrs, fixAgents, fixWaitingPrs, listedFixRuns } from './fix-runs.ts'
import { isCleanedUp } from './hosted.ts'
import { autopilotHoldsPushed, finalMerged, finalPr, handBackPr, isAutopilot, isBlockedSlice, isFinishedPlan, isFinishedRun, isHalted, isRun, isSliceDone, pendingHandBack, planAgentRunning, planDraftPr, planPrElsewhere, stopsRun, waitsOnWave, waveWaitingPr } from './pipeline.ts'
import { asksYou } from './queue-answer.ts'
import { runAgents } from './run-agents.ts'
import type { PlanModel } from './run-model.ts'
import { isRunStopped, runTurn } from './run-turn.ts'

export type ReplyWord = 'continue' | 'go' | 'try'
export type ReplySignal =
  | 'wave-waiting'
  | 'wave-merged'
  | 'sprint-done'
  | 'final-waiting'
  | 'final-merged'
  | 'fix-waiting'
  | 'fix-merged'
  | 'not-started'
  | 'answered'
/**
 * `key` names one pod stop, so a stop gets one automatic send: `<signal>:<pr>` when `pr` is set,
 * `sprint-done:<done sprint slug>`, `not-started:<plan slug>`, `try:<plan slug>`, or
 * `answered:<plan slug>:<count>:<hash of the answered lines>`. Never built from `why`.
 */
export type RunReply = { reply: ReplyWord; signal: ReplySignal; why: string; pr?: number; key: string }
export type ReplySession = { id: string; startedAt?: number; repoPath: string; resume?: string }

/**
 * The signals where pod already waits for `continue`, or where you answered what it stopped on. The
 * `*-waiting` ones need your merge first; `not-started` is never a send signal.
 */
export const SEND_SIGNALS: ReadonlySet<ReplySignal> = new Set<ReplySignal>(['wave-merged', 'sprint-done', 'final-merged', 'fix-merged', 'answered'])

/** A queue route addressed to you: `… → human` or `… -> human`. */
const TO_HUMAN = /(?:→|->)\s*human\s*$/i

/** A session id safe to put in a shell command. */
const SESSION_ID = /^[A-Za-z0-9-]{1,64}$/

const mergeFirst = (signal: ReplySignal, n: number): RunReply => ({ reply: 'continue', signal, why: `Merge PR #${n}, then reply continue.`, pr: n, key: `${signal}:${n}` })
const merged = (signal: ReplySignal, n: number, why = `PR #${n} merged.`): RunReply => ({ reply: 'continue', signal, why, pr: n, key: `${signal}:${n}` })

/**
 * The replies pod waits for on a run (a plan slug, or a one-off run's `task-<slug>` or `fix-<slug>`), at most one per word.
 * None on a finished run, none while pod works or its session asks you something (the reply would answer that), and none on a run from another terminal. A one-off run of either kind gives `fix-waiting` and `fix-merged`: the names are stored in
 * auto-continue toggles (`lastKey`), so they stay as they are.
 */
export function runReplies(repo: BoardRepo, run: string, now: number): RunReply[] {
  if (isFinishedRun(repo, run)) return []
  const turn = runTurn(repo, run, now)?.state
  if (turn === 'working' || turn === 'asks') return []
  const plan = repo.model.plans.find((p) => p.slug === run)
  if (plan) {
    // Pod waits for the merge of a draft, so nothing else that `continue` would go out for counts, such as a slice of its wave
    // that merged. Only the answer to a halt moves pod on.
    if (!isHalted(plan) && planDraftPr(repo, plan, now) !== undefined) return []
    const own = planReplies(repo, plan, now)
    // A question of the plan, or its next step, comes first: pod would read the word as the answer to that.
    return own.length > 0 || !isRun(repo, plan, now) || plan.queue.some((e) => stopsRun(e, plan)) ? own : branchReplies(repo, run, now)
  }
  if (listedFixRuns(repo, now).includes(run)) return branchReplies(repo, run, now)
  return []
}

function planReplies(repo: BoardRepo, plan: PlanModel, now: number): RunReply[] {
  if (!isRun(repo, plan, now)) return []
  if ((!isRunStopped(repo, plan.slug, now) && planAgentRunning(repo, plan, now)) || waitsOnWave(repo, plan, now) || autopilotHoldsPushed(repo, plan, now)) return []
  // A halt hides the stop replies: only answering it moves pod on. Any stop reply wins over answered.
  const stop = isHalted(plan) ? [] : stopReplies(repo, plan, now)
  if (stop.length > 0) return stop
  const done = answeredReply(plan)
  return done ? [done] : []
}

/**
 * `continue` once you answered at least one pending PENDING or BLOCKED of the plan routed `→ human` and no
 * pending BLOCKED of it routed to you is unanswered: pod reads the answers
 * only when it resumes. A BLOCKED halts pod; an open PENDING only defers (pod uses the value in use), so it
 * doesn't hold the reply back. N and the key are the answered entries.
 */
function answeredReply(plan: PlanModel): RunReply | undefined {
  // Routed to you only: `needsYou` counts every BLOCKED, but an engineer's BLOCKED to the orchestrator
  // (gate 1, beside the halt you answer) is pod's to resolve, not yours.
  const asks = plan.queue.filter((e) => asksYou(e) && TO_HUMAN.test(e.route))
  if (asks.some((e) => e.type === 'BLOCKED' && e.answer === undefined)) return undefined
  const answered = asks.filter((e) => e.answer !== undefined)
  const n = answered.length
  if (n === 0) return undefined
  const why = n === 1 ? 'You answered 1 entry: reply continue so pod reads it.' : `You answered ${n} entries: reply continue so pod reads them.`
  return { reply: 'continue', signal: 'answered', why, key: `answered:${plan.slug}:${n}:${fnv1a(answered.map((e) => e.line).join('\n'))}` }
}

/** FNV-1a, 32-bit, as 8 hex digits. A stable name for a set of lines, not a secret. */
function fnv1a(text: string): string {
  let h = 0x811c9dc5
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i)
    h = Math.imul(h, 0x01000193) >>> 0
  }
  return h.toString(16).padStart(8, '0')
}

function stopReplies(repo: BoardRepo, plan: PlanModel, now: number): RunReply[] {
  // Another run's agent works on the PR that you would merge next.
  if (planPrElsewhere(repo, plan, now) !== undefined) return []
  const waiting = pendingHandBack(repo, plan)
  if (waiting !== undefined) return [mergeFirst('final-waiting', waiting), { reply: 'try', signal: 'final-waiting', why: 'Starts the app so you can try it.', key: `try:${plan.slug}` }]
  // handBackPr reads only pending entries, so a merged PR here is a hand-back pod hasn't resolved yet.
  const handed = handBackPr(plan)
  // A run stays in the list after the cleanup, while its staging PR waits: a second `continue` has nothing to do.
  const isOver = isCleanedUp(repo, plan.slug, finalPr(repo, plan), now)
  if (handed !== undefined) return isOver ? [] : [merged('final-merged', handed, `PR #${handed} merged: pod cleans up.`)]
  // The entry was closed after the merge, or never came.
  const final = isOver || !isFinishedPlan(plan) || !finalMerged(repo, plan) ? undefined : finalPr(repo, plan)
  if (final) return [merged('final-merged', final.number, `PR #${final.number} merged: pod cleans up.`)]
  // Autopilot merges its waves and drafts the next sprint by itself: it waits for no continue between them. Once its
  // session stopped, a wave PR that merged is the one thing `continue` moves on.
  const autopilot = isAutopilot(plan)
  if (autopilot && !isRunStopped(repo, plan.slug, now)) return []

  const index = plan.sprints.findIndex((s) => s.slug === plan.currentSprint)
  const current = plan.sprints[index]
  if (current) {
    for (const w of autopilot ? [] : current.waves) {
      const n = waveWaitingPr(repo, plan, current, w, now)
      if (n !== undefined) return [mergeFirst('wave-waiting', n)]
    }
    for (const w of current.waves) {
      if (w.slices.some(isBlockedSlice) || w.slices.every(isSliceDone)) continue
      const open = w.slices.filter((x) => !isSliceDone(x))
      if (!open.every((x) => x.status.trim().toLowerCase() === 'pushed')) continue
      // Unknown gh state (not on prs) is not merged.
      const n = open.map((x) => x.pr.number).find((k) => k !== undefined && repo.prs.find((p) => p.number === k)?.state === 'merged')
      if (n !== undefined) return [merged('wave-merged', n)]
    }
    if (autopilot) return []
    const done = plan.sprints.slice(0, index).findLast((s) => s.status === 'done')
    if (!current.hasDoc && done) return [{ reply: 'continue', signal: 'sprint-done', why: `Sprint ${done.slug} is done.`, key: `sprint-done:${done.slug}` }]
  }

  const fresh = !autopilot && plan.status !== 'archived' && plan.sprints.length > 0 && plan.sprints.every((s) => s.status === 'planned' && !s.hasDoc)
  return fresh ? [{ reply: 'go', signal: 'not-started', why: 'Only if pod asked for go.', key: `not-started:${plan.slug}` }] : []
}

/**
 * What pod waits for on the branches of a run. Of several PRs that merged, the newest one that pod didn't clean up after: one
 * word covers all that merged before it. It comes before a PR that still waits for its merge.
 */
function branchReplies(repo: BoardRepo, run: string, now: number): RunReply[] {
  if (fixAgents(repo, run, now).some((x) => x.state === 'running')) return []
  const left = branchPrs(repo, run).filter((pr) => pr.state === 'merged' && !isCleanedUp(repo, run, pr, now, pr.branch))
  const newest = left.sort((x, y) => (y.mergedAt ?? 0) - (x.mergedAt ?? 0))[0]
  if (newest) return [merged('fix-merged', newest.number)]
  const [waiting] = fixWaitingPrs(repo, run, now)
  return waiting ? [mergeFirst('fix-waiting', waiting.pr.number)] : []
}

/**
 * The chat to paste a reply in: the session of the run's agent that wrote last (ties: the newer
 * start, then the smaller agent id). Its start is the earliest of any repo agent in that session;
 * the main chat is never read. `resume` only for an id safe in a shell command and a session that is provably this repo's.
 */
export function replySession(repo: BoardRepo, run: string, _now?: number): ReplySession | undefined {
  const newest = runAgents(repo, run)
    .filter((a) => a.lastAt !== undefined && a.session !== '')
    .sort((x, y) => (y.lastAt ?? 0) - (x.lastAt ?? 0) || (y.startedAt ?? -Infinity) - (x.startedAt ?? -Infinity) || (x.id < y.id ? -1 : x.id > y.id ? 1 : 0))[0]
  if (!newest) return undefined
  const id = newest.session
  const out: ReplySession = { id, repoPath: repo.path }
  const starts = repo.agents.filter((a) => a.session === id && a.startedAt !== undefined).map((a) => a.startedAt!)
  if (starts.length > 0) out.startedAt = Math.min(...starts)
  if (SESSION_ID.test(id) && !newest.sessionUnproven) out.resume = `claude --resume ${id}`
  return out
}
