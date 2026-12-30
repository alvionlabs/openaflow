// What screen 1 shows for each state: chip classes and labels, the bar's connection
// status, the runs list's labels, the Next step card's status, the slice log's
// figures, a fix run's agent log, the Other activity strip, and the message for a
// run with no pipeline. Components only render these.

import {
  formatTokens,
  type AgentState,
  type Board,
  type FixLogRow,
  type LogGroup,
  type LogRow,
  type OtherAgent,
  type RunState,
  type RunSummary,
  type Unsupported,
} from '@openaflow/model'
import type { StreamState } from '../../board-stream.ts'
import { hashFor, type View } from '../../selection.ts'
import type { NextStatus } from './flow/next-step.ts'
import { toggleTab, type Tab } from './tab-memory.ts'

export type ChipClass = 's-run' | 's-ok' | 's-you' | 's-bad' | 's-idle'
export type Chip = { cls: ChipClass; label: string }

/** The status of a run as the page shows it: its state, `merged` once nothing works or waits after the merge, or `finished` once it has `finishedAt`. */
export type ShownStatus = RunState | 'merged' | 'finished'
export const runStatus = (run: Pick<RunSummary, 'state' | 'finishedAt' | 'merged'>): ShownStatus =>
  run.finishedAt !== undefined ? 'finished' : run.state === 'idle' && run.merged !== undefined ? 'merged' : run.state

const RUN_CHIPS: Record<Exclude<ShownStatus, 'unsupported'>, Chip> = {
  blocked: { cls: 's-bad', label: 'blocked' },
  'needs-you': { cls: 's-you', label: 'needs you' },
  running: { cls: 's-run', label: 'running' },
  idle: { cls: 's-idle', label: 'idle' },
  error: { cls: 's-bad', label: 'error' },
  merged: { cls: 's-ok', label: 'merged' },
  finished: { cls: 's-ok', label: 'finished' },
}

/** An unsupported run's chip names the fix its card gives (`emptyMessage`): never `update pod` for a set-up repo. */
const UNSUPPORTED_LABELS: Record<Unsupported, string> = {
  'no-state': 'needs map',
  'old-state': 'needs map',
  'newer-state': 'update app',
  'old-pod': 'update pod',
  'no-workflow': 'set up',
}

/** A run's chip. An unsupported run reads its reason (`RunSummary.unsupported`); with none, `update pod` as before. */
export const runChip = (s: ShownStatus, why?: Unsupported): Chip =>
  s === 'unsupported' ? { cls: 's-you', label: why === undefined ? 'update pod' : UNSUPPORTED_LABELS[why] } : RUN_CHIPS[s]

const LOST: Chip = { cls: 's-bad', label: 'lost · retrying' }

/**
 * The sidebar's connection status: only while the stream is lost; nothing while live or connecting. One word, so it fits
 * beside the logo at the default sidebar width.
 */
export const connectionStatus = (s: StreamState): Chip | undefined => (s === 'lost' ? { cls: LOST.cls, label: 'retrying' } : undefined)

const NEXT_STATUS: Record<NextStatus, Chip> = {
  blocked: { cls: 's-bad', label: 'Blocked' },
  'needs-you': { cls: 's-you', label: 'Needs you' },
  ready: { cls: 's-ok', label: 'Ready' },
  running: { cls: 's-run', label: 'Running' },
  idle: { cls: 's-idle', label: 'Idle' },
  merged: { cls: 's-ok', label: 'Merged' },
  finished: { cls: 's-ok', label: 'Finished' },
}

/** The Next step card's status: its dot class and word. */
export const nextStatus = (s: NextStatus): Chip => NEXT_STATUS[s]

/** A slice log group's status (`merged PR #N`, `PR #N open`, `running`, `needs you`, `blocked`, `waiting`, `planned`). */
export function groupChip(status: string): Chip {
  const cls: ChipClass = status.startsWith('merged')
    ? 's-ok'
    : status === 'blocked'
      ? 's-bad'
      : status.endsWith(' open') || status === 'needs you'
        ? 's-you'
        : status === 'running'
          ? 's-run'
          : 's-idle'
  return { cls, label: status }
}

/** The current sprint's chip in the Log: the run's own chip, except an idle run reads `waiting`. */
export const logRunChip = (state: RunState): Chip => (state === 'idle' ? { cls: 's-idle', label: 'waiting' } : runChip(state))

/** One wave of a sprint's log block: `Wave N`, its status, and its slices. */
export type LogWave = { key: string; label: string; chip: Chip; rows: LogRow[] }
/** One sprint's log block: `Sprint N · <slug>`, its state when the plan knows the sprint, and its waves. */
export type LogBlock = { key: string; title: string; chip?: Chip; waves: LogWave[] }

/**
 * The slice log as one block per sprint, in log order, each holding its waves. The sprint's number
 * comes from the plan (a sprint with no doc has no log, so numbers can skip); its state is done, the
 * run's own chip for the current sprint (`current`, so the Log never disagrees with the runs list), or
 * waiting. A sprint the plan doesn't list keeps its slug alone.
 */
export function logBlocks(log: LogGroup[], sprints: { slug: string; status: string }[], current: { slug: string; chip: Chip } | undefined): LogBlock[] {
  const blocks: LogBlock[] = []
  for (const g of log) {
    let block = blocks.at(-1)
    if (block?.key !== g.sprint) {
      const at = sprints.findIndex((s) => s.slug === g.sprint)
      const sprint = sprints[at]
      block = { key: g.sprint, title: sprint ? `Sprint ${at + 1} · ${g.sprint}` : g.sprint, waves: [] }
      if (sprint) {
        block.chip =
          sprint.status === 'done' ? { cls: 's-ok', label: 'done' } : sprint.slug === current?.slug ? current.chip : { cls: 's-idle', label: 'waiting' }
      }
      blocks.push(block)
    }
    block.waves.push({ key: `${g.sprint}/${g.wave}`, label: `Wave ${g.wave}`, chip: groupChip(g.status), rows: g.rows })
  }
  return blocks
}

/** A slice's confidence as a tag after its title (`high confidence`); none when the board has none. */
export const confidenceTag = (row: LogRow): string | undefined => (row.confidence ? `${row.confidence.toLowerCase()} confidence` : undefined)

/** `22 min · 248k tok`, leaving out what isn't known. Zero tokens never show. Confidence is a tag (`confidenceTag`). */
export function rowFigures(row: LogRow): string {
  const parts: string[] = []
  if (row.minutes !== undefined) parts.push(`${row.minutes} min`)
  if (row.tokens) parts.push(`${formatTokens(row.tokens)} tok`)
  return parts.join(' · ')
}

// Why a run has no pipeline lives in the model, since the Next step card's words come from there too.
export { emptyMessage, NO_STATE, NO_WORKFLOW } from '@openaflow/model'

export type Banner = { chip: Chip; text: string }

const GH_BANNERS: Partial<Record<Board['gh'], Banner>> = {
  missing: { chip: { cls: 's-you', label: 'gh missing' }, text: "gh isn't installed, so PR states aren't checked." },
  'logged-out': {
    chip: { cls: 's-you', label: 'gh logged out' },
    text: "gh isn't logged in, so PR states may be out of date. Run gh auth login.",
  },
}

/** Local `HH:MM`. */
const clock = (ms: number) => {
  const d = new Date(ms)
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

function storeBanner(store: NonNullable<Board['runStore']>): Banner {
  if (store.state === 'unavailable') return { chip: { cls: 's-you', label: 'runs not saved' }, text: "Runs can't be saved now. Your sessions still work, but the names of new runs are not kept." }
  return { chip: { cls: 's-you', label: 'new runs list' }, text: `The saved runs couldn't be read, so the app started a new list. The old file is ${store.file}` }
}

/** What's wrong above the main view, in order: the lost stream, the config error, the run store, then gh. Each has a chip. */
export function banners(board: Board | undefined, stream: StreamState): Banner[] {
  const out: Banner[] = []
  if (stream === 'lost') out.push({ chip: LOST, text: 'Lost the connection to the server. Showing the last board; retrying.' })
  if (!board) return out
  if (board.configError !== undefined) {
    out.push({
      chip: { cls: 's-bad', label: 'config unreadable' },
      text: "The board's config file can't be read, so the repo list may be out of date. The board never overwrites it.",
    })
  }
  if (board.runStore) out.push(storeBanner(board.runStore))
  const gh = GH_BANNERS[board.gh]
  if (gh) out.push(board.ghCheckedAt === undefined ? gh : { ...gh, text: `${gh.text} Last checked ${clock(board.ghCheckedAt)}.` })
  return out
}

export type TitlePart = { text: string; code: boolean }

/**
 * A doc title split into plain text and Markdown code spans, for rendering as
 * text and inline code. A backtick run closes only on a run of the same
 * length; one with no match stays as text.
 */
export function titleParts(text: string): TitlePart[] {
  const parts: TitlePart[] = []
  const push = (t: string, code: boolean) => {
    if (t === '') return
    const last = parts.at(-1)
    if (last && !last.code && !code) last.text += t
    else parts.push({ text: t, code })
  }
  const runs = /`+/g
  let at = 0
  let open: RegExpExecArray | null
  while ((open = runs.exec(text)) !== null) {
    const fence = open[0]
    let close: RegExpExecArray | null
    while ((close = runs.exec(text)) !== null && close[0].length !== fence.length);
    if (close === null) {
      // No closing run: this one is text; look for spans after it.
      runs.lastIndex = open.index + fence.length
      continue
    }
    push(text.slice(at, open.index), false)
    push(text.slice(open.index + fence.length, close.index), true)
    at = close.index + close[0].length
  }
  push(text.slice(at), false)
  return parts
}

// ---- Fix runs and other activity ----

const AGENT_CHIPS: Record<AgentState, Chip> = {
  running: { cls: 's-run', label: 'running' },
  ended: { cls: 's-ok', label: 'ended' },
  stale: { cls: 's-idle', label: 'stale' },
}

export const agentChip = (s: AgentState): Chip => AGENT_CHIPS[s]

/** One row per agent turn: `key` is unique (agent, then turn for a resumed agent); `agentId` the agent the row opens. */
export type AgentLogView = { key: string; agentId: string; label: string; time: string; chip: Chip; href?: string }

/** The fix run's agent log: role and round, `HH:MM → HH:MM` (or `→ now` while running), and a link to each engineer's view. */
export function agentLogRows(run: RunSummary, log: FixLogRow[]): AgentLogView[] {
  return log.map((x) => {
    const label = x.round === undefined ? x.role : `${x.role} · round ${x.round}`
    const end = x.endedAt !== undefined ? clock(x.endedAt) : x.state === 'running' ? 'now' : undefined
    const time = x.startedAt === undefined ? '—' : `${clock(x.startedAt)} → ${end ?? '—'}`
    const key = x.turn === undefined ? x.agentId : `${x.agentId}:${x.turn}`
    const row: AgentLogView = { key, agentId: x.agentId, label, time, chip: agentChip(x.state) }
    if (x.engineer) row.href = hashFor(run, 'agent', x.agentId)
    return row
  })
}

export type OtherView = { key: string; text: string; time: string; chip: Chip }

/** The Other activity strip: `<role> · <field>`, the last write as `HH:MM`, and a state chip. */
export function otherRows(list: OtherAgent[]): OtherView[] {
  return list.map((x) => ({
    key: x.id,
    text: x.detail === undefined ? x.role : `${x.role} · ${x.detail}`,
    time: x.lastAt === undefined ? '—' : clock(x.lastAt),
    chip: agentChip(x.state),
  }))
}

/** A tab press: the tab to store, and whether to leave the engineer's view (it lives in Log, so any press leaves it). */
export function tabPress(shown: Tab | undefined, clicked: Tab, view: View): { save: Tab | undefined; leave: boolean } {
  return { save: toggleTab(shown, clicked), leave: view === 'agent' }
}
