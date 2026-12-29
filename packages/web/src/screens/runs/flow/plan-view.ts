// The run header: the title, the meta line, the progress strip's segments, and `Wave N of M`. Pure; RunHeader only renders
// them. The run flow is in card-view.ts.

import { fixRunAgents, isPlanAgent, isRepoRow, oneOffKind, rowSessions, runCards, runName, savedRun, sessionName, shownSession, type BoardRepo, type OneOffKind, type RunSummary } from '@openaflow/model'
import { cardSegments, type Segment } from './card-view.ts'

// The name lives in the model, so the desktop shell's toasts name a run as the page does.
export { runName, sessionName }

/**
 * `meta`: `<repo> · <Plan|Task|Fix> · started <when>`, unknown parts left out; a repo's own page, whose title is the repo,
 * names its session. `quiet`: the title is the user's own text, until Claude's title or a rename takes its place.
 * `rename`: on each saved run, what the rename needs; `name` is the title that shows.
 */
export type RunHeader = { title: string; quiet?: true; meta: string; segments: Segment[]; wave?: string; rename?: { repoId: string; id: string; name: string } }

/** `Wave N of M`, by runs.ts's rule (N is the current wave, else the last), for a current sprint with a doc and waves. */
function waveText(run: RunSummary, repo: BoardRepo): string | undefined {
  const plan = repo.model.plans.find((p) => p.slug === run.plan)
  const sprint = plan?.sprints.find((s) => s.slug === plan.currentSprint)
  const last = sprint?.waves.at(-1)
  if (!sprint?.hasDoc || !last) return undefined
  return `Wave ${sprint.currentWave ?? last.wave} of ${last.wave}`
}

/** OPENAFLOW_TRANSCRIPT_DAYS when the Board doesn't say. */
export const TRANSCRIPT_DAYS = 30

/**
 * The header above the flow; undefined with no run or repo, or a run of another repo. `transcriptDays`:
 * the Board's transcript window, which decides whether the earliest agent start can be trusted.
 */
export function runHeader(run: RunSummary | undefined, repo: BoardRepo | undefined, now: number, transcriptDays = TRANSCRIPT_DAYS): RunHeader | undefined {
  if (!run || !repo || run.repoId !== repo.id) return undefined
  const title = runName(run, repo)
  const header: RunHeader = { title, meta: runMeta(run, repo, now, transcriptDays), segments: cardSegments(runCards(repo, run, now)) }
  const wave = run.fix === undefined && run.plan !== undefined ? waveText(run, repo) : undefined
  if (wave !== undefined) header.wave = wave
  if (run.name && run.nameFrom === 'text') header.quiet = true
  if (run.id !== undefined) header.rename = { repoId: run.repoId, id: run.id, name: title }
  return header
}

/** A one-off run's tag: `task` for a /pod:task run (`task-<slug>`), `fix` for an older /pod:fix run; undefined for any other run. */
export const runTag = (run: Pick<RunSummary, 'plan' | 'fix'>): OneOffKind | undefined =>
  run.fix === undefined || run.plan === undefined ? undefined : (oneOffKind(run.plan) ?? 'fix')

const TAG_WORD: Record<OneOffKind, string> = { task: 'Task', fix: 'Fix' }

/**
 * `<repo> · <Plan|Task|Fix> · started <when>`; a part that isn't known is left out. A plan with another name adds its own
 * title after `Plan`. A run with no plan yet has its kind of work there, unless that is its name.
 */
function runMeta(run: RunSummary, repo: BoardRepo, now: number, transcriptDays: number): string {
  if (isRepoRow(run)) {
    // Beside the sidebar's own name for the session, so the two agree.
    const session = shownSession(rowSessions(repo, undefined, now))
    return session ? sessionName(session) : ''
  }
  const started = startedText(run, repo, now, transcriptDays)
  return [run.repo, ...kindParts(run, repo), started === undefined ? undefined : `started ${started}`].filter((x) => x !== undefined).join(' · ')
}

function kindParts(run: RunSummary, repo: BoardRepo): string[] {
  const { name, ...unnamed } = run
  const own = runName(unnamed, repo)
  if (run.plan === undefined) return name && name !== own ? [own] : []
  const tag = runTag(run)
  if (tag !== undefined) return [TAG_WORD[tag]]
  return name && name !== own ? ['Plan', own] : ['Plan']
}

const MIN = 60_000
const HOUR = 60 * MIN
const DAY = 24 * HOUR

/**
 * An agent start this close to the window's far edge isn't trusted: the plan's earlier agents may have
 * aged out of the window, so the earliest one left would read later than the plan really started.
 */
const EDGE = DAY

/**
 * When the run started, as words: the earlier of its saved start and what the board knows. A run with no plan yet has only the
 * first. A fix run: its earliest agent (engineers and reviewers), else nothing.
 * A plan: the earliest of these candidates: the autopilot stamp (if any) and every read agent's start;
 * with no stamp and no agent clearly inside the window (none at all, or the earliest near or past its
 * edge, so older agents may be unread), the `Generated:` day too. A time more than a day inside the
 * transcript window reads `N ago`; any other reads as a date (a time's local day, the `Generated:` day as written).
 */
function startedText(run: RunSummary, repo: BoardRepo, now: number, transcriptDays: number): string | undefined {
  const savedAt = savedRun(repo, run)?.startedAt
  if (run.fix !== undefined || run.plan === undefined) {
    const at = earliest([...(run.plan === undefined ? [] : fixRunAgents(repo, run.plan)), { startedAt: savedAt }])
    return at === undefined ? undefined : startedAgo(at, now)
  }
  const plan = repo.model.plans.find((p) => p.slug === run.plan)
  if (!plan) return undefined
  const inside = (at: number) => now - at < transcriptDays * DAY - EDGE
  const agent = earliest(repo.agents.filter((a) => isPlanAgent(a, plan)))
  const times = [plan.autopilotStartedAt, agent, savedAt].filter((x) => x !== undefined)
  const time = times.length > 0 ? Math.min(...times) : undefined
  const generated = plan.autopilotStartedAt === undefined && (agent === undefined || !inside(agent)) ? plan.generated : undefined
  const day = generated === undefined ? undefined : localDay(generated)
  // On the plan's own day, the saved time says more than the day does.
  const isSavedDay = savedAt !== undefined && day !== undefined && new Date(savedAt).setHours(0, 0, 0, 0) <= day
  if (generated !== undefined && day !== undefined && !isSavedDay && (time === undefined || day <= time)) return dayText(generated, now)
  if (time === undefined) return undefined
  return inside(time) ? startedAgo(time, now) : dateText(time, now)
}

/** A `YYYY-MM-DD` day's local midnight, to compare with a time. */
function localDay(day: string): number | undefined {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day)
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])).getTime() : undefined
}

const earliest = (agents: { startedAt?: number | undefined }[]): number | undefined => {
  const starts = agents.flatMap((a) => (a.startedAt === undefined ? [] : [a.startedAt]))
  return starts.length > 0 ? Math.min(...starts) : undefined
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/** A time as its local day: `Oct 2`, with `, 2025` when it isn't now's year. */
function dateText(at: number, now: number): string {
  const d = new Date(at)
  const text = `${MONTHS[d.getMonth()]} ${d.getDate()}`
  return d.getFullYear() === new Date(now).getFullYear() ? text : `${text}, ${d.getFullYear()}`
}

/**
 * A `YYYY-MM-DD` day as `Oct 12`, with `, 2025` when it isn't now's year. Read from the text, not through
 * `Date`, so the day never shifts with the time zone.
 */
function dayText(day: string, now: number): string | undefined {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day)
  const month = m && MONTHS[Number(m[2]) - 1]
  if (!m || !month) return undefined
  const text = `${month} ${Number(m[3])}`
  return Number(m[1]) === new Date(now).getFullYear() ? text : `${text}, ${m[1]}`
}

/** `just now` (under a minute, or ahead of now), `N min ago`, `N h ago`, or `N day(s) ago`, rounded down. */
export function startedAgo(at: number, now: number): string {
  const ago = now - at
  if (ago < MIN) return 'just now'
  if (ago < HOUR) return `${Math.floor(ago / MIN)} min ago`
  if (ago < DAY) return `${Math.floor(ago / HOUR)} h ago`
  const days = Math.floor(ago / DAY)
  return `${days} ${days === 1 ? 'day' : 'days'} ago`
}
