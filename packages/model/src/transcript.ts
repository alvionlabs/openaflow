// One pod agent's transcript read into an AgentRun: who it is, where it works,
// when it ran, what it cost, and whether it ended. Pure: the server reads the
// files and hands their text in. No transcript text, tool input, tool output,
// or the meta file's description is ever kept, but for the name of an engineer's own worktree (own-worktree.ts). The rules and why are in .openaflow/workflows/claude-pod/state/feature-details/run-model.md.

import type { AgentRun, AgentState, AgentTurn } from './board.ts'
import { readDispatch } from './dispatch.ts'
import { ownWorktree, type ToolCall } from './own-worktree.ts'
import { turnTokens } from './pod-flow/model.ts'
import type { Usage } from './pod-flow/types.ts'

/** An agent that wrote nothing for this long, and didn't end, reads as stale. */
export const STALE_MS = 30 * 60 * 1000

/**
 * A gap between two records longer than this is idle, not work: it ends one active span. 15 minutes:
 * headroom over the longest a foreground tool call runs (the Bash tool's 10-minute limit; a call that
 * runs to it writes its result about 10.02 minutes later) and Claude Code's 600 s stall watchdog. A
 * laptop asleep leaves gaps of hours.
 */
export const IDLE_GAP_MS = 15 * 60 * 1000

/** A gap that ends in the result of a tool call the agent was waiting on counts as active up to this long. */
export const TOOL_GAP_MS = 30 * 60 * 1000

/** One agent's files, as text: `agent-<id>.meta.json` and `agent-<id>.jsonl`. */
export type AgentFile = { id: string; session: string; meta: string; jsonl: string }

type Json = Record<string, unknown>

const isObject = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v)
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0)

/** The agent's run, or undefined when it isn't a pod agent or its meta isn't JSON. Never throws. */
export function parseAgentTranscript({ id, session, meta, jsonl }: AgentFile): AgentRun | undefined {
  const info = parseJson(meta)
  if (!isObject(info) || typeof info.agentType !== 'string' || !info.agentType.startsWith('pod:')) return undefined

  let prompt: string | undefined
  let startedAt: number | undefined
  let lastAt: number | undefined
  let model: string | undefined
  const active: [number, number][] = []
  // Tool calls the agent waits on: their ids, from tool_use blocks, until a tool_result answers them.
  const calls = new Set<string>()
  // An engineer's own calls, only to read which worktree is its own.
  const isEngineer = info.agentType === 'pod:engineer'
  const made: ToolCall[] = []
  // A turn runs from a prompt to its hand-back (or end_turn); a prompt after that starts the next turn.
  let turn: Turn = { ended: false }
  const turns: Turn[] = [turn]
  // A message streams over several records with the same id; its last record has the final usage.
  const usageById = new Map<string, { tokens: number; turn: Turn }>()
  // A reviewer's report is read for its number of fixes. The text of its newest message can come in several records.
  const isReviewer = info.agentType === 'pod:reviewer'
  let said = { id: undefined as unknown, text: '' }

  for (const line of jsonl.split('\n')) {
    const record = parseJson(line)
    if (!isObject(record)) continue
    const message = isObject(record.message) ? record.message : undefined
    // A prompt after a hand-back: the agent works again. Only the coordinator's resume (SendMessage)
    // starts a new turn; a task notification or a nudge re-opens the turn it answers.
    if (record.type === 'user' && message && isPrompt(message.content) && turn.ended) {
      if (isObject(record.origin) && record.origin.kind === 'coordinator') turns.push((turn = { ended: false }))
      else turn = Object.assign(turn, { ended: false, endedAt: undefined })
    }
    // A queued command is stamped with when it was queued, and an agent's transcript can hold copies of
    // the parent session's, hours older than its own records: that stamp is no time of this agent.
    const queued = record.type === 'attachment' && isObject(record.attachment) && record.attachment.type === 'queued_command'
    const time = !queued && typeof record.timestamp === 'string' ? Date.parse(record.timestamp) : Number.NaN
    const answers = record.type === 'user' && message !== undefined && answersCall(message.content, calls)
    if (record.type === 'assistant' && message && Array.isArray(message.content)) {
      for (const b of message.content) {
        if (!isObject(b) || b.type !== 'tool_use') continue
        if (typeof b.id === 'string') calls.add(b.id)
        if (isEngineer && typeof b.name === 'string' && isObject(b.input) && typeof record.cwd === 'string') made.push({ name: b.name, input: b.input, cwd: record.cwd })
      }
    }
    if (Number.isFinite(time)) {
      startedAt ??= time
      const span = active.at(-1)
      if (span && time - span[1] <= (answers ? TOOL_GAP_MS : IDLE_GAP_MS)) span[1] = Math.max(span[1], time)
      else active.push([time, time])
      lastAt = time
      turn.startedAt ??= time
      turn.lastAt = time
    }
    if (!message) continue
    if (record.type === 'user') {
      prompt ??= promptText(message.content)
    } else if (record.type === 'assistant') {
      if (typeof message.model === 'string') model = message.model
      if (isReviewer && Array.isArray(message.content)) {
        if (message.id === undefined || message.id !== said.id) said = { id: message.id, text: '' }
        for (const b of message.content) {
          if (!isObject(b)) continue
          if (b.type === 'text' && typeof b.text === 'string') said.text += `${b.text}\n`
          else if (isHandback(b) && isObject(b.input) && typeof b.input.message === 'string') turn.handedBack = { fixes: countFixes(b.input.message) }
        }
        if (message.stop_reason === 'end_turn') turn.saidFixes = countFixes(said.text) ?? turn.saidFixes
      }
      if (message.stop_reason === 'end_turn' || (Array.isArray(message.content) && message.content.some(isHandback))) {
        turn.ended = true
        if (Number.isFinite(time)) turn.endedAt ??= time
      }
      if (typeof message.id === 'string' && isObject(message.usage)) usageById.set(message.id, { tokens: tokensOf(message.usage), turn })
    }
  }

  // Ended only when the last turn handed back: a resumed agent works again until it hands back again.
  const run: AgentRun = { id, session, type: info.agentType, tokens: 0, ended: turn.ended }
  for (const u of usageById.values()) {
    run.tokens += u.tokens
    u.turn.tokens = (u.turn.tokens ?? 0) + u.tokens
  }
  if (prompt !== undefined) {
    for (const [key, value] of Object.entries(readDispatch(prompt, info.agentType))) {
      if (value !== undefined) Object.assign(run, { [key]: value })
    }
  }
  // pod's `/pod:task` dispatch can name no branch.
  if (isEngineer && run.branch === undefined && run.sprint === undefined && run.slice === undefined) {
    const branch = ownWorktree(made)
    if (branch !== undefined) run.branch = branch
  }
  if (model !== undefined) run.model = model
  const fixes = fixesOf(turn)
  if (fixes !== undefined) run.fixes = fixes
  if (startedAt !== undefined) run.startedAt = startedAt
  if (lastAt !== undefined) run.lastAt = lastAt
  if (active.length > 0) run.active = active
  // Only a resumed agent gets its turns: one turn says nothing the run's own fields don't.
  const timed = turns.filter((t): t is Turn & { startedAt: number; lastAt: number } => t.startedAt !== undefined && t.lastAt !== undefined)
  if (timed.length > 1) {
    run.turns = timed.map((t) => {
      const out: AgentTurn = { startedAt: t.startedAt, lastAt: t.lastAt, tokens: t.tokens ?? 0 }
      if (t.endedAt !== undefined) out.endedAt = t.endedAt
      const fixes = fixesOf(t)
      if (fixes !== undefined) out.fixes = fixes
      return out
    })
    run.resumedAt = timed.at(-1)!.startedAt
  }
  return run
}

/** Whether an agent of any type ended, by its transcript alone: its last turn handed back, or ended by itself. */
export const hasTranscriptEnded = (jsonl: string): boolean => parseAgentTranscript({ id: '', session: '', meta: '{"agentType":"pod:any"}', jsonl })?.ended === true

type Turn = {
  ended: boolean
  startedAt?: number
  endedAt?: number
  lastAt?: number
  tokens?: number
  /** From the hand-back call. It wins over the text. */
  handedBack?: { fixes: number | undefined }
  /** From the text that ended the turn. */
  saidFixes?: number
}

const fixesOf = (t: Turn) => (t.handedBack ? t.handedBack.fixes : t.saidFixes)

/** A line's marks before its first word: a list mark or a heading, then bold or code. */
const MARKS = String.raw`^\s*(?:(?:[-*+]|#+|\d+[.)])\s+)?[*_\x60]*`
const VERDICT = new RegExp(`${MARKS}Verdict\\W*(pass|fix|incomplete)\\b`, 'im')
const FINDINGS = new RegExp(`${MARKS}Findings\\b`)
/** The report's parts that can follow Findings. */
const AFTER_FINDINGS = new RegExp(`${MARKS}(?:Dismissed|Ran|Coverage|Verdict|PR)[*_]*\\s*(?::|\\(|—|$)`)
const FIX_LINE = new RegExp(`${MARKS}\\[FIX\\]`)
/** The `Findings` label, with what stands before the first finding of its own line. */
const LABEL = /^.*?Findings[^[]*/

/**
 * How many `[FIX]` findings a reviewer's report holds. 0 only when the verdict is `pass`. Undefined without a verdict, since
 * nothing was reviewed then, and for a `fix` whose findings can't be read.
 */
function countFixes(report: string): number | undefined {
  const verdict = VERDICT.exec(report)?.[1]?.toLowerCase()
  if (verdict === 'pass') return 0
  if (verdict !== 'fix') return undefined
  let inFindings = false
  let fixes = 0
  for (let line of report.split('\n')) {
    if (FINDINGS.test(line)) {
      inFindings = true
      line = line.replace(LABEL, '')
    } else if (AFTER_FINDINGS.test(line)) inFindings = false
    if (inFindings && FIX_LINE.test(line)) fixes += 1
  }
  return fixes > 0 ? fixes : undefined
}

/** A user record that brings a prompt: text, and no tool result (a tool's answer is no prompt). */
function isPrompt(content: unknown): boolean {
  if (typeof content === 'string') return true
  return Array.isArray(content) && content.some((b) => isObject(b) && b.type === 'text') && !content.some((b) => isObject(b) && b.type === 'tool_result')
}

/** `ended` → ended; what its session says (`work`): listed → running, over → stale; written to within STALE_MS → running; else, or never written to, stale. */
export function agentState(a: AgentRun, now: number): AgentState {
  if (a.ended) return 'ended'
  if (a.work !== undefined) return a.work === 'on' ? 'running' : 'stale'
  return a.lastAt !== undefined && now - a.lastAt < STALE_MS ? 'running' : 'stale'
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}

/** A user message's prompt: its string content, or its first text block. */
function promptText(content: unknown): string | undefined {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return undefined
  const block = content.find((b) => isObject(b) && b.type === 'text' && typeof b.text === 'string')
  return block?.text as string | undefined
}

/** A user record's content answers a call in `calls`; the answered ids leave the set. */
function answersCall(content: unknown, calls: Set<string>): boolean {
  if (!Array.isArray(content)) return false
  let answered = false
  for (const b of content) {
    if (isObject(b) && b.type === 'tool_result' && typeof b.tool_use_id === 'string' && calls.delete(b.tool_use_id)) answered = true
  }
  return answered
}

const isHandback = (block: unknown) => isObject(block) && block.type === 'tool_use' && block.name === 'SubagentHandback'

/** A usage field that's missing or not a number counts as 0. */
function tokensOf(u: Json): number {
  const usage: Usage = {
    input_tokens: num(u.input_tokens),
    output_tokens: num(u.output_tokens),
    cache_creation_input_tokens: num(u.cache_creation_input_tokens),
    cache_read_input_tokens: num(u.cache_read_input_tokens),
  }
  return turnTokens(usage)
}
