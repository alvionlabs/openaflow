// Reads a run's hook-state file (the plugin's `record.sh` writes it; the line format is in
// pod-docs/sprints/host-core.md, shared contract 8). Pure: the caller reads the file and passes the text.

import { createHash } from 'node:crypto'
import type { SessionTurn } from '@openaflow/model'

export type HookEvent = {
  at: number
  event: string
  session: string
  source?: string
  /** The `notification_type` of a Notification. */
  kind?: string
  /** The `tool_name` of a tool event. */
  tool?: string
  /** SHA-256 hex of the prompt. The prompt text itself never leaves this reader. */
  promptHash?: string
  /** The line was over 64 KB, so the plugin kept only the event name and the session. */
  cut?: boolean
}

export type HookState = {
  /** The session of the newest `SessionStart`; `cause` is its `source`. */
  live?: { session: string; cause: string; at: number }
  events: HookEvent[]
  /** How the live session's turn stands. */
  turn?: SessionTurn
  /** Every plan a line named, in time order: the slug, and which session said it. Missing when none did. */
  plans?: { slug: string; session: string; at: number }[]
}

/** One line with what the turn and the plans need. It stays in this file: it holds a path. */
type Line = {
  event: HookEvent
  /** The subagent it came from; none is the main agent. */
  agent?: string
  /** A `Stop` that still has background work or a wake-up. */
  workLeft: boolean
  /** The working folder of a `SessionStart`. */
  cwd?: string
  /** The plan of a pod command. */
  command?: string
  /** The plan file of a `Write` or `Edit`, and the folder its state folder is in. */
  file?: { slug: string; root: string }
}

/** Events with the same name, session, source, kind, and tool this close count once. */
const DUPLICATE_WINDOW_MS = 2000

const str = (value: unknown): string | undefined => (typeof value === 'string' ? value : undefined)

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)

/** `/pod:code`, `/pod:autopilot`, or `/pod:sprint`, and the plan's slug. A first word that starts with `--` is none. */
const PLAN_COMMAND = /^\/pod:(?:code|autopilot|sprint)[ \t]+(?!--)([\w-]+)(?=\s|$)/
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

const hasItems = (value: unknown): boolean => Array.isArray(value) && value.length > 0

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
    return { event: out, agent: str(row.agent), workLeft: false }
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
  const input = isRecord(payload.tool_input) ? payload.tool_input : {}
  const file = event === 'PreToolUse' && (tool === 'Write' || tool === 'Edit') ? str(input.file_path) : undefined
  return {
    event: out,
    agent: str(payload.agent_id),
    workLeft: hasItems(payload.background_tasks) || hasItems(payload.session_crons),
    cwd: event === 'SessionStart' ? str(payload.cwd) : undefined,
    command: event === 'UserPromptSubmit' && prompt !== undefined ? PLAN_COMMAND.exec(prompt)?.[1] : undefined,
    file: file === undefined ? undefined : planFile(file),
  }
}

/** The tools that ask you something: the call itself is the question. */
const ASKING_TOOLS = new Set(['AskUserQuestion', 'ExitPlanMode'])
const MAIN = ''

/**
 * The turn after one session's lines, in time order: the newest line that says something wins. `at` is the newest line's
 * time while the turn is open. Once it ended, `at` stays the end's own time until a line changes the state, because it
 * names that stop: a late line, or the same end again, is no new one.
 */
function readTurn(lines: readonly Line[]): SessionTurn | undefined {
  let at: number | undefined
  let ended: 'done' | 'error' | 'interrupted' | undefined = 'done'
  // The agents that wait for an answer. An agent's own next line ends its question; the turn's end ends them all.
  const asking = new Set<string>()
  const end = (why: typeof ended) => {
    ended = why
    asking.clear()
  }
  const apply = ({ event: e, agent = MAIN, workLeft }: Line) => {
    // It names no agent, so it ends no question.
    if (e.event === 'Notification') return
    // A compact can come in the middle of a turn.
    if (e.event === 'SessionStart' && e.source === 'compact') return
    asking.delete(agent)
    if (e.event === 'SessionStart') end('done')
    else if (e.event === 'UserPromptSubmit') ended = undefined
    else if (e.event === 'PermissionRequest' || e.event === 'PreToolUse') {
      ended = undefined
      if (e.event === 'PermissionRequest' || ASKING_TOOLS.has(e.tool ?? '')) asking.add(agent)
    } else if (agent !== MAIN) return // A subagent's end isn't the turn's.
    else if (e.event === 'Stop' && workLeft) ended = undefined
    else if (e.event === 'Stop') end('done')
    else if (e.event === 'StopFailure') end('error')
    else if (e.event === 'Interrupt') end('interrupted')
  }
  for (const line of lines) {
    const { event: e } = line
    // Claude Code writes this note after a minute with no activity, so it is no activity itself. Nor is the close.
    if ((e.event === 'Notification' && e.kind === 'idle_prompt') || e.event === 'SessionEnd') continue
    const before: typeof ended = ended
    apply(line)
    if (at === undefined || ended === undefined || ended !== before) at = e.at
  }
  if (at === undefined) return undefined
  if (asking.size > 0) return { state: 'asks', at }
  return ended ? { state: 'ended', why: ended, at } : { state: 'working', at }
}

/** The plans the lines named. A plan file counts only in the repo: the folder the file's first session started in. */
function readPlans(lines: readonly Line[]): NonNullable<HookState['plans']> {
  const cwd = lines.find((l) => l.cwd !== undefined)?.cwd
  const repo = cwd === undefined ? undefined : folderKey(cwd)
  return lines.flatMap(({ event, command, file }) => {
    const slug = command ?? (file && file.root === repo ? file.slug : undefined)
    return slug === undefined ? [] : [{ slug, session: event.session, at: event.at }]
  })
}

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
  return { ...(live ? { live } : {}), events, ...(turn ? { turn } : {}), ...(plans.length > 0 ? { plans } : {}) }
}
