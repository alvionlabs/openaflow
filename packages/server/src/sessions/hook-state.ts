// Reads a run's hook-state file (the plugin's `record.sh` writes it; the line format is in
// .openaflow/workflows/claude-pod/state/sprints/archive/host-core.md, shared contract 8). Pure: the caller reads the file and passes the text.

import { createHash } from 'node:crypto'
import type { AgentRun, AskKind, SessionJob, SessionTurn, TurnStart } from '@openaflow/model'

export type HookEvent = {
  at: number
  event: string
  session: string
  source?: string
  /** The `notification_type` of a Notification. */
  kind?: string
  /** The `tool_name` of a tool event. */
  tool?: string
  /** SHA-256 hex of the prompt. Its text leaves this file only through `promptText`. */
  promptHash?: string
  /** Claude Code wrote the prompt itself (`BY_CLAUDE`). */
  byClaude?: true
  /** The line was over 64 KB, so the plugin kept only the event name and the session. */
  cut?: boolean
}

export type Prompt = {
  at: number
  session: string
  /** Missing: the line was cut. */
  hash?: string
  /** Claude Code wrote it itself, when background work ended or reported. Nobody pressed Enter for it. */
  byClaude?: true
  /**
   * An Enter before this time didn't send it. A prompt goes out at its Enter, or waits for the end of the turn that runs
   * then. So a wake-up, whose line looks like any other, explains no Enter from long before it.
   */
  enterFrom: number
}

export type HookState = {
  /** The session of the newest `SessionStart`; `cause` is its `source`. */
  live?: { session: string; cause: string; at: number }
  events: HookEvent[]
  /** How the live session's turn stands. */
  turn?: SessionTurn
  /** Every plan a line named, in time order: the slug, and which session said it. Missing when none did. */
  plans?: { slug: string; session: string; at: number }[]
  /** When each job began, by a pod command, in time order. Missing when none did. */
  jobs?: SessionJob[]
  /** Every prompt of the file, in time order, with no duplicate rule. */
  prompts: Prompt[]
  /** Each question Claude asked, in time order: until its agent's next line, or the end of the turn or session. No `to`: still open. */
  questions: { from: number; to?: number }[]
  /** By session: its newest line ends its turn, and nothing it wrote says that work is left. Missing: no session stands so. */
  rests?: Record<string, Rest>
  /** The sessions whose background commands may still run: a list named one, or one was started, and nothing says that it ended. Never empty. */
  commands?: string[]
  /** What the lines say of the agents (`agentWork` reads it). Missing: nothing. */
  agents?: AgentLines
  /** The newest `continue` whose turn then ended by itself with no work left, by the prompt's time. */
  continuedAt?: number
  /** When Claude last stopped, in any session of the file. A start counts: it stands still until a prompt. Missing: no line says so. */
  stoppedAt?: number
}

/**
 * `listed`: the agents that the newest list of the terminal still names. `over`: when a newer list left one out, or Claude Code's own note said
 * that it ended. `noneAt`: by session, the newest end of its turn with no agent left at all. `seenAt`: each agent's own newest line.
 */
export type AgentLines = { listed: string[]; over: Record<string, number>; noneAt: Record<string, number>; seenAt: Record<string, number> }

/**
 * A session whose turn ended. `shells`: as `listed`, but background commands still run. `listed`: its `Stop`, or the end of a subagent since, listed no background work and no
 * wake-up, so nothing runs. `unlisted`: an
 * API error or an Esc, which lists nothing, so an agent may still be at work. `agentAt`: the newest line of an agent that
 * hasn't stopped since. `launchedAt`: when Claude last started one.
 */
export type Rest = { why: 'listed' | 'shells' } | { why: 'unlisted'; agentAt?: number; launchedAt?: number }

/** One line with what the turn and the plans need. It stays in this file: it holds a path. */
type Line = {
  event: HookEvent
  /** The subagent it came from; none is the main agent. */
  agent?: string
  /** What a `Stop` or a `SubagentStop` still lists. Missing: a cut line, or an older Claude Code, which has no lists. */
  left?: Left
  /** Starts a command in the background. */
  launches?: true
  /** The background task that Claude Code's own note says ended. */
  endedTask?: string
  /** The prompt starts with `continue`. */
  goesOn?: true
  /** The working folder of a `SessionStart`. */
  cwd?: string
  /** Starts a job of pod's. */
  job?: 'new' | 'maybe'
  /** The plan of a pod command. */
  command?: string
  /** The plan file of a `Write` or `Edit`, and the folder its state folder is in. */
  file?: { slug: string; root: string }
}

/**
 * What is left, by the lists of a line. `work`: an agent, a wake-up, or anything that the app doesn't know. `shells`: the
 * commands in the background, which can be a server or a long test, so they are no work and no rest. `tasks`: all other
 * tasks. `isWhole`: both lists came.
 */
type Left = { work: boolean; shells: string[]; tasks: string[]; isWhole: boolean }

/** How a prompt starts that Claude Code writes itself. A scheduled wake-up has no such mark. */
const BY_CLAUDE = /^<(?:task-notification>|agent-message from=)/
/** How long after an Enter, or after the turn that a prompt waited for, its line can come. */
export const PROMPT_LINE_MS = 15_000

/** Events with the same name, session, source, kind, and tool this close count once. */
const DUPLICATE_WINDOW_MS = 2000

const str = (value: unknown): string | undefined => (typeof value === 'string' ? value : undefined)

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)

/** `/pod:code`, `/pod:autopilot`, or `/pod:sprint`, and the plan's slug. A first word that starts with `--` is none. */
const PLAN_COMMAND = /^\/pod:(?:code|autopilot|sprint)[ \t]+(?!--)([\w-]+)(?=\s|$)/
/** The commands of the user that begin new work, and those that can go on with a plan. */
const NEW_JOB = /^\/pod:(?:task|fix|plan|ship|research)(?=\s|$)/
const GOES_ON_JOB = /^\/pod:(?:code|autopilot|sprint)(?=\s|$)/
/** The same as skills. Claude loads one for new work, and also for one more change to the work it has. */
const JOB_SKILL = /^pod:(?:task|fix|plan|ship|research|code|autopilot|sprint)$/
const PLAN_FILE = /^(.*)\/(?:pod-docs|\.openaflow\/workflows\/[^/]+\/state)\/plans\/([\w-]+)\.md$/

/** A folder as one key: forward slashes, no slash at the end, and no case on a path with a drive letter. */
const folderKey = (dir: string): string => {
  const slashed = dir.replaceAll('\\', '/').replace(/\/+$/, '')
  return /^[a-z]:/i.test(slashed) ? slashed.toLowerCase() : slashed
}

const planFile = (file: string): Line['file'] => {
  const [, root, slug] = PLAN_FILE.exec(file.replaceAll('\\', '/')) ?? []
  return root !== undefined && slug !== undefined ? { slug, root: folderKey(root) } : undefined
}

/**
 * The lists of a line. Claude Code 2.1.358 sends a command as `{ id, type: 'shell', status, description, command }`, an agent
 * as `{ id, type: 'subagent', status, description, agent_type }`, whose id names its transcript, and a wake-up as `{ id,
 * schedule, recurring, prompt, next_fire_at }`. Only a `shell` is no work: any other type can be.
 */
function leftOf({ background_tasks: tasks, session_crons: crons }: Record<string, unknown>): Left | undefined {
  if (!Array.isArray(tasks) && !Array.isArray(crons)) return undefined
  const all = (Array.isArray(tasks) ? tasks : []).map((t: unknown, i) => (isRecord(t) ? { id: str(t.id) ?? `#${i}`, isShell: t.type === 'shell' } : { id: `#${i}`, isShell: false }))
  const ids = (isShell: boolean) => all.filter((t) => t.isShell === isShell).map((t) => t.id)
  const others = ids(false)
  return { work: others.length > 0 || (Array.isArray(crons) && crons.length > 0), shells: ids(true), tasks: others, isWhole: Array.isArray(tasks) && Array.isArray(crons) }
}
/** Claude Code's note that a background task ended, by itself or because it was stopped. */
const TASK_NOTE = /^<task-notification>\s*<task-id>([^<]+)<\/task-id>/
/** The tools that start a subagent. */
const AGENT_TOOLS = new Set(['Agent', 'Task'])
/** The word that tells pod to go on, which also starts its cleanup after a merge. */
const GO_ON = /^\s*continue\b/i

/** One line to one event, or `undefined` for a line that holds none (bad JSON, no time, no event name, empty payload). */
const parseLine = (line: string): Line | undefined => {
  let row: unknown
  try {
    row = JSON.parse(line)
  } catch {
    return undefined
  }
  if (!isRecord(row) || typeof row.at !== 'number' || !Number.isFinite(row.at)) return undefined
  if (row.cut === true) {
    const event = str(row.event)
    if (!event) return undefined
    const out: HookEvent = { at: row.at, event, session: str(row.session) ?? '', cut: true }
    const tool = str(row.tool)
    if (tool !== undefined) out.tool = tool
    return { event: out, agent: str(row.agent) }
  }
  const payload = row.payload
  if (!isRecord(payload)) return undefined
  const event = str(payload.hook_event_name)
  if (!event) return undefined
  const out: HookEvent = { at: row.at, event, session: str(payload.session_id) ?? '' }
  const source = str(payload.source)
  if (source !== undefined) out.source = source
  const kind = str(payload.notification_type)
  if (kind !== undefined) out.kind = kind
  const tool = str(payload.tool_name)
  if (tool !== undefined) out.tool = tool
  const prompt = str(payload.prompt)
  if (prompt !== undefined) out.promptHash = createHash('sha256').update(prompt).digest('hex')
  if (event === 'UserPromptSubmit' && prompt !== undefined && BY_CLAUDE.test(prompt)) out.byClaude = true
  const input = isRecord(payload.tool_input) ? payload.tool_input : {}
  const file = event === 'PreToolUse' && (tool === 'Write' || tool === 'Edit') ? str(input.file_path) : undefined
  const said = event === 'UserPromptSubmit' ? (prompt ?? '') : ''
  const isSkill = event === 'PreToolUse' && tool === 'Skill' && payload.agent_id === undefined && JOB_SKILL.test(str(input.skill) ?? '')
  const job = NEW_JOB.test(said) ? 'new' : isSkill || GOES_ON_JOB.test(said) ? 'maybe' : undefined
  const left = event === 'Stop' || event === 'SubagentStop' ? leftOf(payload) : undefined
  const endedTask = event === 'UserPromptSubmit' && prompt !== undefined ? TASK_NOTE.exec(prompt)?.[1]?.trim() : undefined
  return {
    event: out,
    agent: str(payload.agent_id),
    ...(left ? { left } : {}),
    ...(event === 'PreToolUse' && input.run_in_background === true && !AGENT_TOOLS.has(tool ?? '') ? { launches: true as const } : {}),
    ...(endedTask === undefined ? {} : { endedTask }),
    ...(event === 'UserPromptSubmit' && prompt !== undefined && GO_ON.test(prompt) ? { goesOn: true as const } : {}),
    ...(job ? { job } : {}),
    cwd: event === 'SessionStart' ? str(payload.cwd) : undefined,
    command: event === 'UserPromptSubmit' && prompt !== undefined ? PLAN_COMMAND.exec(prompt)?.[1] : undefined,
    file: file === undefined ? undefined : planFile(file),
  }
}

/** The tools that ask you something: the call itself is the question. */
const ASKING_TOOLS = new Map<string, AskKind>([['AskUserQuestion', 'question'], ['ExitPlanMode', 'plan']])
const asks = (e: HookEvent) => e.event === 'PermissionRequest' || (e.event === 'PreToolUse' && ASKING_TOOLS.has(e.tool ?? ''))
/** What a line that asks is for. An asking tool can raise a `PermissionRequest` too, so the tool decides; with none, nobody knows. */
const askKind = ({ tool }: HookEvent): AskKind | undefined => (tool === undefined ? undefined : (ASKING_TOOLS.get(tool) ?? 'permission'))
/** A line that says nothing about its agent: a note names none, and a compact can come in the middle of a turn. */
const saysNothing = (e: HookEvent) => e.event === 'Notification' || (e.event === 'SessionStart' && e.source === 'compact')
const MAIN = ''
/** The form of an agent's id that goes to the Board. It names the agent's transcript file. */
const AGENT_ID = /^[A-Za-z0-9_-]{1,64}$/

const STARTS = new Set<unknown>(['startup', 'resume', 'clear'] satisfies TurnStart[])
/** A source the app doesn't know reads as a new session: the kind that gets the fewest words typed. */
const startOf = (e: HookEvent): TurnStart => (STARTS.has(e.source) ? (e.source as TurnStart) : 'startup')

/**
 * The turn after one session's lines, in time order: the newest line that says something wins. `at` is the newest line's
 * time while the turn is open. Once it ended, `at` stays the end's own time until a line changes the state, because it
 * names that stop: a late line, or the same end again, is no new one. `shells` is the number of the newest list since the end.
 */
function readTurn(lines: readonly Line[]): SessionTurn | undefined {
  let at: number | undefined
  let ended: 'done' | 'error' | 'interrupted' | undefined = 'done'
  // Set from a session's start until a prompt or work comes after it.
  let atStart: TurnStart | undefined
  let shells = 0
  // The agents that wait for an answer, oldest first. An agent's own next line ends its question; the turn's end ends them all.
  const asking = new Map<string, AskKind | undefined>()
  const end = (why: typeof ended, left?: Left) => {
    ended = why
    shells = left?.shells.length ?? 0
    asking.clear()
  }
  const apply = ({ event: e, agent = MAIN, left }: Line) => {
    if (saysNothing(e)) return
    asking.delete(agent)
    if (e.event === 'SubagentStop' && left) shells = left.shells.length
    if (e.event === 'SessionStart') {
      end('done')
      atStart = startOf(e)
    } else if (e.event === 'UserPromptSubmit') ended = undefined
    else if (e.event === 'PermissionRequest' || e.event === 'PreToolUse') {
      ended = undefined
      if (asks(e)) asking.set(agent, askKind(e))
    } else if (agent !== MAIN) return // A subagent's end isn't the turn's.
    else if (e.event === 'Stop' && left?.work) ended = undefined
    else if (e.event === 'Stop') end('done', left)
    else if (e.event === 'StopFailure') end('error')
    else if (e.event === 'Interrupt') end('interrupted')
  }
  for (const line of lines) {
    const { event: e } = line
    // Claude Code writes this note after a minute with no activity, so it is no activity itself. Nor is the close.
    if ((e.event === 'Notification' && e.kind === 'idle_prompt') || e.event === 'SessionEnd') continue
    const before: typeof ended = ended
    apply(line)
    if (ended === undefined) atStart = undefined
    if (at === undefined || ended === undefined || ended !== before) at = e.at
  }
  if (at === undefined) return undefined
  if (asking.size > 0) {
    // The oldest one: the prompt that came first is most likely the one on the screen.
    const [kind] = asking.values()
    const agents = [...asking.keys()].filter((id) => AGENT_ID.test(id))
    return { state: 'asks', at, ...(kind && { kind }), ...(agents.length > 0 && { agents }) }
  }
  return ended ? { state: 'ended', why: ended, at, ...(atStart ? { atStart } : {}), ...(shells > 0 ? { shells } : {}) } : { state: 'working', at }
}

/** The turn is over: it stopped with no work left, or a session started. A compact comes in the middle of one. */
const endsTurn = ({ event: e, agent, left }: Line): boolean =>
  e.event === 'SessionStart' ? e.source !== 'compact' : !agent && (e.event === 'StopFailure' || e.event === 'Interrupt' || (e.event === 'Stop' && !left?.work))

/** The questions of every session of the file, from its lines in time order. */
function readQuestions(lines: readonly Line[]): HookState['questions'] {
  const all: HookState['questions'] = []
  const open = new Map<string, HookState['questions'][number]>()
  for (const line of lines) {
    const { event: e, agent = MAIN } = line
    if (saysNothing(e)) continue
    const endsAll = e.event === 'SessionEnd' || endsTurn(line)
    for (const [of, question] of open) {
      if (!endsAll && of !== agent) continue
      question.to = e.at
      open.delete(of)
    }
    if (!asks(e)) continue
    const question = { from: e.at }
    all.push(question)
    open.set(agent, question)
  }
  return all
}

const TURN_WORK = new Set(['UserPromptSubmit', 'PreToolUse', 'PermissionRequest'])
const TURN_ENDS = new Set(['Stop', 'StopFailure', 'Interrupt', 'SessionStart'])

function readPrompts(lines: readonly Line[]): Prompt[] {
  const all: Prompt[] = []
  // The main agent's newest turn. With no `to` it runs. Work left in the background doesn't hold a prompt back.
  let turn: { from: number; to?: number } | undefined
  for (const { event: e, agent = MAIN } of lines) {
    if (agent !== MAIN || saysNothing(e)) continue
    if (e.event === 'UserPromptSubmit') {
      const waited = turn && (turn.to === undefined || e.at - turn.to <= PROMPT_LINE_MS) ? turn.from : Number.POSITIVE_INFINITY
      const prompt: Prompt = { at: e.at, session: e.session, enterFrom: Math.min(e.at - PROMPT_LINE_MS, waited) }
      if (e.promptHash !== undefined) prompt.hash = e.promptHash
      if (e.byClaude) prompt.byClaude = true
      all.push(prompt)
    }
    if (TURN_ENDS.has(e.event)) {
      if (turn) turn.to ??= e.at
    } else if (TURN_WORK.has(e.event) && (!turn || turn.to !== undefined)) turn = { from: e.at }
  }
  return all
}

/**
 * How each session rests, from its lines in time order. In doubt a session has no rest: any line after the turn's end
 * takes it away, but for the idle note and the close, which say nothing of work, and the end of a subagent that lists
 * nothing. Claude Code runs short agents of its own after a turn, and an Esc ends the ones that Claude waited for.
 */
function readRests(lines: readonly Line[]): Record<string, Rest> {
  const rests = new Map<string, Rest>()
  /**
   * By session. `isOver`: its turn ended, and only ends of subagents came since. `isLeft`: its last `Stop` listed anything, or
   * no list came. `agents`: the newest line of each that hasn't stopped since.
   */
  const work = new Map<string, { isOver: boolean; isLeft: boolean; launchedAt?: number; agents: Map<string, number> }>()
  const restOf = (left: Left | undefined): Rest | undefined => (!left?.isWhole || left.work ? undefined : { why: left.shells.length > 0 ? 'shells' : 'listed' })
  for (const { event: e, agent, left } of lines) {
    if ((e.event === 'Notification' && e.kind === 'idle_prompt') || e.event === 'SessionEnd') continue
    const rest = restOf(left)
    // A line with no session can be of any.
    if (e.session === '') {
      rests.clear()
      for (const w of work.values()) w.isOver = false
      continue
    }
    let w = work.get(e.session)
    if (!w) work.set(e.session, (w = { isOver: false, isLeft: false, agents: new Map() }))
    rests.delete(e.session)
    if (e.event === 'SubagentStop') {
      if (agent !== undefined) w.agents.delete(agent)
      if (w.isOver && rest) rests.set(e.session, rest)
      continue
    }
    if (agent !== undefined) w.agents.set(agent, e.at)
    if (e.event === 'PreToolUse' && AGENT_TOOLS.has(e.tool ?? '')) w.launchedAt = e.at
    const isCut = e.event === 'StopFailure' || e.event === 'Interrupt'
    w.isOver = agent === undefined && (isCut || e.event === 'Stop')
    if (!w.isOver) continue
    if (!isCut) {
      w.isLeft = rest?.why !== 'listed'
      if (rest) rests.set(e.session, rest)
    } else if (!w.isLeft) {
      const agentAt = w.agents.size > 0 ? Math.max(...w.agents.values()) : undefined
      rests.set(e.session, { why: 'unlisted', ...(agentAt === undefined ? {} : { agentAt }), ...(w.launchedAt === undefined ? {} : { launchedAt: w.launchedAt }) })
    }
  }
  return Object.fromEntries(rests)
}

/**
 * The sessions whose background commands may still run. What lists nothing (Esc, an error, a cut line, a `/clear`) ends none:
 * only a newer list of the same session does, or Claude Code's note, which can come in the conversation after a `/clear`.
 */
function readCommands(lines: readonly Line[]): string[] {
  const of = new Map<string, Set<string>>()
  for (const { event: e, left, launches, endedTask } of lines) {
    if (endedTask !== undefined) for (const ids of of.values()) ids.delete(endedTask)
    // The start line has no id: the next list gives it.
    if (launches) of.set(e.session, new Set([...(of.get(e.session) ?? []), 'started']))
    if (left) of.set(e.session, new Set(left.shells))
  }
  return [...of].flatMap(([session, ids]) => (ids.size > 0 ? [session] : []))
}

function readAgents(lines: readonly Line[]): AgentLines | undefined {
  /** Each listed agent, with the session of its list. */
  const listed = new Map<string, string>()
  const over = new Map<string, number>()
  const noneAt = new Map<string, number>()
  const seenAt = new Map<string, number>()
  const isOver = (id: string, at: number) => {
    listed.delete(id)
    over.set(id, at)
  }
  for (const { event: e, agent, left, endedTask } of lines) {
    if (endedTask !== undefined) isOver(endedTask, e.at)
    if (agent !== undefined) seenAt.set(agent, e.at)
    // Its own end still lists it.
    if (e.event === 'SubagentStop' && agent !== undefined) listed.delete(agent)
    if (!left) continue
    for (const [id, session] of listed) {
      if (left.tasks.includes(id)) continue
      if (session === e.session) isOver(id, e.at)
      // After a `/clear`: nobody recorded if the new conversation lists the old one's agents, so this list proves no end.
      else if (left.isWhole) listed.delete(id)
    }
    for (const id of left.tasks) {
      if (id === agent) continue
      listed.set(id, e.session)
      over.delete(id)
    }
    // An agent that is left can have agents of its own, which no list names. So can a task of a type that the app doesn't know.
    if (e.event === 'Stop' && agent === undefined && left.tasks.length === 0) noneAt.set(e.session, e.at)
  }
  if (listed.size + over.size + noneAt.size === 0) return undefined
  return { listed: [...listed.keys()], over: Object.fromEntries(over), noneAt: Object.fromEntries(noneAt), seenAt: Object.fromEntries(seenAt) }
}

/** An agent's last write can land this long after the line that says that it is over. */
const LAST_WRITE_MS = 2_000

/**
 * What the lines say of an agent that wrote no end. A stopped one never does: Claude Code writes no `SubagentStop` for it, and
 * its transcript ends in the middle. `on`: the newest list names it. `over`: it is known to run no more, and it wrote nothing
 * since. `undefined`: the lines don't say, so only its transcript does.
 */
export function agentWork(hook: Pick<HookState, 'agents'>, { id, session, lastAt }: Pick<AgentRun, 'id' | 'session' | 'lastAt'>): AgentRun['work'] {
  const { agents } = hook
  if (!agents) return undefined
  if (agents.listed.includes(id)) return 'on'
  const at = Math.max(agents.over[id] ?? Number.NEGATIVE_INFINITY, agents.noneAt[session] ?? Number.NEGATIVE_INFINITY)
  if (at === Number.NEGATIVE_INFINITY || (agents.seenAt[id] ?? at) > at) return undefined
  return (lastAt ?? at) <= at + LAST_WRITE_MS ? 'over' : undefined
}

/**
 * The newest `continue` that a normal end with nothing left came after, in its own session, with no Esc or error between. A
 * background command counts too: it can be the cleanup itself, and a run that finished stays finished.
 */
function readContinued(lines: readonly Line[]): number | undefined {
  const asked = new Map<string, number>()
  let at: number | undefined
  for (const { event: e, agent, left, goesOn } of lines) {
    if (agent !== undefined || saysNothing(e)) continue
    if (goesOn) asked.set(e.session, e.at)
    const since = asked.get(e.session)
    if (since === undefined || !TURN_ENDS.has(e.event) || (e.event === 'Stop' && (left?.work || left?.shells.length))) continue
    asked.delete(e.session)
    if (e.event === 'Stop' && !e.cut) at = Math.max(since, at ?? since)
  }
  return at
}

/** The text of the prompt whose line came at `at`: it names a run, as the text of a Start does. `undefined`: no such line, or it was cut. */
export function promptText(text: string, at: number): string | undefined {
  for (const line of text.split('\n')) {
    if (!line.includes('"UserPromptSubmit"') || !line.includes(String(at))) continue
    try {
      const row = JSON.parse(line) as { at?: unknown; payload?: { hook_event_name?: unknown; prompt?: unknown } } | null
      if (row?.at === at && row.payload?.hook_event_name === 'UserPromptSubmit') return str(row.payload.prompt)
    } catch {
      // A line that was cut short.
    }
  }
  return undefined
}

/** The prompts that you or the app sent. Only these say what became of the text in the input box. */
export const sentPrompts = (hook: Pick<HookState, 'prompts'>): Prompt[] => hook.prompts.filter((p) => !p.byClaude)

/** The plans the lines named. A plan file counts only in the repo: the folder the file's first session started in. */
function readPlans(lines: readonly Line[]): NonNullable<HookState['plans']> {
  const cwd = lines.find((l) => l.cwd !== undefined)?.cwd
  const repo = cwd === undefined ? undefined : folderKey(cwd)
  return lines.flatMap(({ event, command, file }) => {
    const slug = command ?? (file && file.root === repo ? file.slug : undefined)
    return slug === undefined ? [] : [{ slug, session: event.session, at: event.at }]
  })
}

const readJobs = (lines: readonly Line[]): SessionJob[] => lines.flatMap(({ event: { at }, job }) => (job ? [{ at, ...(job === 'maybe' ? { maybe: true as const } : {}) }] : []))

const keyOf = (e: HookEvent): string => JSON.stringify([e.event, e.session, e.source, e.kind, e.tool])

export const readHookState = (text: string): HookState => {
  const events: HookEvent[] = []
  const lines: Line[] = []
  const lastKept = new Map<string, number>()
  let live: HookState['live']
  for (const line of text.split('\n')) {
    if (line.trim() === '') continue
    const parsed = parseLine(line)
    if (!parsed) continue
    lines.push(parsed)
    const { event } = parsed
    if (event.event === 'SessionStart' && event.session !== '' && (!live || event.at >= live.at)) {
      live = { session: event.session, cause: event.source ?? 'unknown', at: event.at }
    }
    const key = keyOf(event)
    const previous = lastKept.get(key)
    if (previous !== undefined && Math.abs(event.at - previous) <= DUPLICATE_WINDOW_MS) continue
    lastKept.set(key, event.at)
    events.push(event)
  }
  // Hooks run side by side, so lines can land out of order. The sort keeps the file order of equal times.
  lines.sort((a, b) => a.event.at - b.event.at)
  const session = live?.session
  const turn = session === undefined ? undefined : readTurn(lines.filter((l) => l.event.session === session))
  const plans = readPlans(lines)
  const jobs = readJobs(lines)
  const rests = readRests(lines)
  const commands = readCommands(lines)
  const agents = readAgents(lines)
  const continuedAt = readContinued(lines)
  const stoppedAt = lines.findLast(endsTurn)?.event.at
  return {
    ...(live ? { live } : {}),
    events,
    ...(turn ? { turn } : {}),
    ...(plans.length > 0 ? { plans } : {}),
    ...(jobs.length > 0 ? { jobs } : {}),
    prompts: readPrompts(lines),
    questions: readQuestions(lines),
    ...(Object.keys(rests).length > 0 ? { rests } : {}),
    ...(commands.length > 0 ? { commands } : {}),
    ...(agents ? { agents } : {}),
    ...(continuedAt === undefined ? {} : { continuedAt }),
    ...(stoppedAt === undefined ? {} : { stoppedAt }),
  }
}
