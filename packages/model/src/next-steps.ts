// What needs you, for one run: the Next step card and everything else that waits on you. The web page's card and
// Waiting tab, and the desktop shell's toasts and tray dot, all read it, so the two never disagree. Picks from the
// model's rules only (the queue entries, waitingPrs, the reply panel), in the plan's order: blocked → merge → reply →
// pending → info, the pending tier sorted by stops first (`stopsRun`), then by kind (entry-kind.ts).
// An entry that doesn't stop the run wears the run's own status. An entry that joins no plan and names no listed one-off
// run is for the whole repo: only the repo's own row lists it (`waitingEntries`), so it shows, and toasts, once.
// Hosted sessions (terminal-tab N1): a repo row with no open session gets the start card (New session);
// a row whose shown session waits for you gets the waiting card (Open terminal), ranked as a pending entry pod goes on
// without, so it raises no toast and no urgent banner. Its session asking you something gives the same card, above all but a
// BLOCKED. A run whose session stopped (`runTurn`) gets the stop card (Open terminal) when nothing else says how to go on,
// in the reply tier, so it raises both. What moves a stopped run on is `runStep`'s (send.ts): the stop card and the reply
// carry it as `step`, and the page draws its button. A send that went wrong (`sendTrouble`) is the card, after a BLOCKED
// only, and takes the place of both. A repo row whose shown session is starting or live gets the
// running card (Open terminal), in the nothing tier as the start card; a hosted run's reply with no `step` says to type the word in the terminal.
// A saved run with no plan yet has no docs, PRs, or notes, so its card is about its session alone (`planlessCard`).
// Words only: the page adds its chips (web's next-step.ts).
// A finished plan with a report (sprint file-viewer §10): the card gets `report`, the viewer hash; the hand-back as the
// card reads "The plan is done". Nothing else changes, so toasts, the tray dot, and the banner stay as they are.

import type { RunPr } from './archive.ts'
import type { AutoToggleView, BoardRepo, HostedSession, SendTrouble, SessionTurn } from './board.ts'
import { entryKind, KIND_ORDER, type EntryKind } from './entry-kind.ts'
import { fixPrBusy, hasBranchesLeft, listedFixRuns, mergedPr, oneOffOf, reviewDoubt, workOf, type ReviewDoubt } from './fix-runs.ts'
import { autopilotStop, doorNote, planComplete, SUPPORTED_DOCS_VERSION } from './formats.ts'
import { endedTurn, isAppRun, LATE_PROMPT, NO_ANSWER, rowSessions, runSessions, sessionView, shownSession, stillRunning, terminalSession } from './hosted.ts'
import { checksWords, finalMerged, heldAutopilotStop, holdsRun, isAnsweredBlocked, isAutopilot, isHaltedNow, reviewStillFails, stopsRun, waveMergedPrs } from './pipeline.ts'
import { isAnswerable } from './queue-answer.ts'
import { triage } from './queue-triage.ts'
import { replyPanel, type ReplyPanelView } from './reply-panel.ts'
import { runReplies, type ReplySignal } from './replies.ts'
import { runFiles } from './run-files.ts'
import { hashFor } from './run-hash.ts'
import type { PlanModel, QueueItem } from './run-model.ts'
import { namesOf, rowOf, runWith } from './run-parts.ts'
import { AT_WORK } from './run-agents.ts'
import { begunIn, isRunStopped, runTurn } from './run-turn.ts'
import { isRepoRow, listRuns, unsupportedCase, type RunSummary } from './runs.ts'
import { autoWillSend, runStep, sendText, type RunStep } from './send.ts'
import { askWords, hasStartText, promptDueAt } from './session-turn.ts'
import { skillCommand } from './skills.ts'
import { FINISHES } from './steps.ts'
import { checkingPrs, draftPrs, prElsewhere, waitingPrs, type WaitingPr } from './waiting-prs.ts'

/** An answered entry's note, until pod reads the answer. */
export const ANSWER_WAITING = 'Waiting for pod to read it.'

/** A Waiting on you row in words; the page adds its chip (web's queue-view.ts). */
export type EntryRow = {
  /** Unique within the list, even when two lines read the same. */
  key: string
  /** The entry's whole line, its identity for the answer route. */
  line: string
  date?: string
  route: string
  /** The body as plain text: no bold, code ticks, or link syntax. */
  body: string
  /** The kind its body starts with (entry-kind.ts), and the words the row shows for it. */
  kind: EntryKind
  kindLabel: string
  /** `body` without its kind prefix: what the row shows. */
  text: string
  /** Shows the Answer button. */
  answerable: boolean
  /** The board reads the entry as settled: the reason, shown as `Done: <reason>` with Close. */
  done?: string
  /** The entry's value in use, shown as the default with Keep; never with `done`. */
  keep?: string
  /** `Your answer: <answer>` on an answered entry. */
  yourAnswer?: string
  waiting?: string
}

/** Markdown marks out, the words kept. */
const plain = (text: string) =>
  text
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[*`]/g, '')
    .replace(/\s+/g, ' ')
    .trim()

/**
 * The entries waiting on you for this row, in list order. A plan run has the ones that join its plan, and a one-off run
 * the ones that name it. The repo's own row has the rest: the notes for the whole repo, and those of a one-off run that
 * left the list. A run with no plan yet has none. So each entry shows in one place. A run from another terminal shows nowhere, and neither do its entries.
 */
export function waitingEntries(repo: BoardRepo | undefined, selected: RunSummary | undefined, now: number): QueueItem[] {
  if (!repo || !selected || selected.repoId !== repo.id) return []
  if (selected.plan === undefined && !isRepoRow(selected)) return []
  const plans = repo.model.plans
  const names = selected.plan === undefined ? [] : namesOf(repo, selected.plan)
  const own = selected.fix === undefined ? plans.filter((p) => names.includes(p.slug)).flatMap((p) => p.queue).filter((e) => e.needsYou) : []
  // The Board arrives as JSON, so entries match by line: a plan's join reads only the line.
  const joined = new Set(plans.flatMap((p) => p.queue.map((e) => e.line)))
  const listed = listedFixRuns(repo, now)
  const isListed = (name: string) => listed.includes(name) || runWith(repo, name) !== undefined
  const rest = repo.model.queue.filter((e) => {
    if (!e.needsYou || joined.has(e.line)) return false
    const name = oneOffOf(e)
    const work = workOf(e)
    if (selected.plan !== undefined) return work !== undefined && names.includes(work) && !plans.some((p) => p.slug === work) && isListed(work)
    if (work !== undefined && !plans.some((p) => p.slug === work) && runWith(repo, work)) return false
    return name === undefined || (isAppRun(repo, name) && !listed.includes(name))
  })
  return [...own, ...rest]
}

/** The rows of `waitingEntries`, one to one, so an entry and its row share an index. */
export function entryRows(repo: BoardRepo | undefined, selected: RunSummary | undefined, now: number): EntryRow[] {
  if (!repo) return []
  return waitingEntries(repo, selected, now).map((e, i) => {
    const body = plain(e.body)
    const kind = entryKind(body)
    const row: EntryRow = {
      key: `${i}:${e.line}`,
      line: e.line,
      route: e.route.trim(),
      body,
      kind: kind.kind,
      kindLabel: kind.label,
      text: kind.text,
      answerable: isAnswerable(e),
    }
    if (e.date !== undefined) row.date = e.date
    const t = triage(repo, e)
    if (t.done !== undefined) row.done = t.done
    if (t.keep !== undefined) row.keep = t.keep
    if (e.answer !== undefined) {
      row.yourAnswer = `Your answer: ${e.answer}`
      row.waiting = ANSWER_WAITING
    }
    return row
  })
}

/** A repo with no docs and no `.openaflow/`: New session offers the setup beside it (sprint default-workflow §9). */
export const NO_WORKFLOW = "This repo has no workflow yet. Set it up to use the app's claude-pod."

/** A set-up repo with no readable docs (a bare `.openaflow/`, or a workflow with no state yet): Map runs init. */
export const NO_STATE = "This repo's workflow has no docs yet. Press New session and pick Map to create them."

/** Why a run you know of can be missing from the list. */
export const ONLY_APP_RUNS = 'Only runs started in OpenAFlow show here, not runs from another terminal.'

/** Why a run has no pipeline, and what to do about it. `repo` gives an unsupported repo's docs version and its `.openaflow/`. */
export function emptyMessage(r: RunSummary, repo?: BoardRepo): string {
  if (r.plan === undefined && !isRepoRow(r)) return 'This run has no plan yet.'
  if (r.state === 'error') return `Can't read this repo: ${r.where}. Check that the folder still exists.`
  if (r.state === 'unsupported') {
    if (!repo) return "This repo's pod docs are from an older pod. Update pod in this repo to see its runs."
    const { version } = repo.model.docs
    // The same reason the run's chip names (`unsupportedCase`), so the two never disagree.
    switch (unsupportedCase(repo)) {
      case 'no-state':
        return NO_STATE
      case 'newer-state':
        return `This repo's workflow docs are version ${version}; OpenAFlow reads version 2. Update OpenAFlow to read them.`
      case 'old-state':
        return `This repo's workflow docs are version ${version}; OpenAFlow reads version 2. Press New session and pick Map to update them.`
      case 'old-pod':
        return `This repo's pod docs are version ${version}; OpenAFlow reads version 2. Update pod in this repo.`
      case 'no-workflow':
        return NO_WORKFLOW
    }
  }
  if (r.plan === undefined) return `No active plan in this repo. ${ONLY_APP_RUNS}`
  return `Can't find plan ${r.plan} in this repo's pod docs.`
}

export type NextStatus = 'blocked' | 'needs-you' | 'ready' | 'running' | 'idle' | 'merged' | 'finished'
export type NextAction =
  | { kind: 'answer'; repoId: string; line: string }
  | { kind: 'merge'; repoId: string; number: number }
  | { kind: 'reply'; panel: ReplyPanelView }
  /** The start card: a link to the New session page for this repo. */
  | { kind: 'new-session'; repoId: string }
  /** The waiting, stop, trouble, and running cards: Open terminal, on the session `marker` that the card talks about. */
  | { kind: 'open-terminal'; marker: string }
  /** The card of a finished run: start another, or open its PR. `prs`: all of them, when it has more than one. `terminal`: the marker of its session, only while that asks. */
  | { kind: 'finished'; repoId: string; pr?: RunPr; prs?: RunPr[]; terminal?: string }
  | { kind: 'none' }
export type NextStepItem = {
  /** Stable across Boards: `entry:<line>`, `pr:<number>`, `draft:<number>:<turn time>`, `reply:<run>`, `stop:<marker>:<turn time>`, `trouble:<marker>:<time>`; a repeated line gets `#2`, `#3`. */
  key: string
  tier: 'blocked' | 'trouble' | 'merge' | 'reply' | 'pending' | 'info' | 'nothing'
  status: NextStatus
  /** One short line. */
  title: string
  /** A part of `title` shown as a link. */
  titleLink?: { text: string; href: string }
  /** One short line. */
  detail?: string
  /** What to know before you merge this PR: plain sentences, one line each, under the detail. Never empty. */
  warnings?: string[]
  /** On the card: the background commands that still ran when Claude's turn ended. Nobody can say if they are a server or a long test. */
  still?: string
  /** The Finished card: what was left behind, in plain words. Never empty. */
  left?: string[]
  /** Merge is there, but it isn't the main button: the final review still fails. */
  mergeSecondary?: true
  /** Queue items: the Waiting on you row. The page adds its chip, and a kind chip to a pending or blocked one. */
  entry?: EntryRow
  /** A pending entry that doesn't stop the run (`stopsRun`), or that joins no plan: it raises no banner and ranks as nothing. */
  goesOn?: true
  action: NextAction
  /** On a stop or a reply: what the app can do to move the run on (`runStep`). Its button comes before Open terminal. */
  step?: RunStep
  /** The card of a finished plan with a report: the viewer hash of `reports/<slug>.html`. Never on `rest`. */
  report?: string
}
/** `card` is the first action item; `rest` is every other item (the Waiting tab's count is its length). */
export type NextStepItems = { card: NextStepItem; rest: NextStepItem[] }

export const NOTHING_TITLE = 'Nothing to do'
/** An idle run that began and didn't merge, and nothing says how it goes on. */
export const UNSURE_TITLE = 'Not sure if Claude still works on this'
const UNSURE_DETAIL = "The app can't see a session that works on it."
/** The run's PR is ready, but another run's agent works on its branch. */
export const elsewhereTitle = (pr: number) => `Another session works on PR #${pr}`
export const ELSEWHERE_DETAIL = 'You can merge it once that work is done.'
/** The run's PR is ready, but an engineer of the run works: the words of its Merge card. */
export const busyTitle = (pr: number) => `PR #${pr} · ${AT_WORK}`
/** The run's PR would wait for your merge, but it is a draft. */
export const draftTitle = (pr: number) => `PR #${pr} isn't ready yet`
/** Of a draft that you, or nobody that the app knows of, made: pod opens no wave PR and no PR from staging as a draft. */
export const DRAFT_DETAIL = 'It is a draft on GitHub. You can merge it once it is marked ready.'
/** pod marks its own PR ready, so these never tell you to. */
export const DRAFT_AT_WORK_DETAIL = 'It stays a draft until Claude is done with it.'
/** The run's PR merged, and nothing else is for you to do. */
export const mergedTitle = (pr: number) => `PR #${pr} merged`
export const BLOCKED_DETAIL = 'The run is stopped until you answer.'
/** The same for a stop on the repo's own page, where no run is meant. */
export const REPO_BLOCKED_DETAIL = 'Work in this repo waits for your answer.'
export const PENDING_DETAIL = 'pod goes on with the value in use until you answer.'
/** A plan-complete entry that holds nothing right now: pod works past it (`holdsRun`). */
export const AT_WORK_DETAIL = 'Pod is at work on this run. Answer when you can.'

/** The card of a run that finished. */
export const FINISHED_TITLE = 'Finished'
export const FINISHED_DETAIL = 'It moves to the Archive when you leave this page'

export const START_TITLE = 'No active plan'
export const START_DETAIL = ONLY_APP_RUNS
/** The start card on the page of a repo that has runs: "No active plan" would be false there. */
export const MORE_TITLE = 'Start more work in this repo'
export const MORE_DETAIL = 'Its runs are in the sidebar.'
export const WAITING_TITLE = 'Claude waits for you in the terminal'
/** The waiting card of a session with no signal yet: it may ask something, or only start slowly, so the card claims neither. */
export const SILENT_TITLE = 'Claude may wait for you in the terminal'
export const SILENT_DETAIL = "It hasn't started yet. It may ask you to trust this folder or to sign in. The app never answers for you."
/** The app's next start settles the session (`reconcileSessions`). */
export const NO_ANSWER_DETAIL = "Claude may still start. If it doesn't, quit OpenAFlow and start it again."
/** The app can't see what holds Claude up, such as a hook of the user's own. */
export const LATE_PROMPT_DETAIL = 'It may still be starting. Open the terminal to see what it does.'
export const RUNNING_TITLE = "A session runs in this repo's terminal"
/** The waiting card while Claude asks for something, and no hook line said what. */
export const ASKS_DETAIL = 'It has a question, a permission request, or a plan for you. The app never answers for you.'

// The stop card: a run whose session stopped, with nothing else on the board that says how to go on.
export const SESSION_ENDED_TITLE = "This run's Claude session has ended"
export const ERROR_TITLE = 'Claude stopped on an API error'
export const INTERRUPTED_TITLE = 'Claude was interrupted'
export const LIMIT_TITLE = 'Autopilot stopped at its limit'
/** The same, when pod's own note says why. */
export const AUTOPILOT_STOP_TITLE = 'Autopilot stopped'
export const READ_TERMINAL = 'Open the terminal and read its last message.'
/** A talk whose turn ended: nothing waits for you there. */
export const TALK_TITLE = 'Claude answered in the terminal'
export const FIRST_TITLE = 'Claude waits for your first message'
export const FIRST_DETAIL = 'Open the terminal and type it.'
/** The card of a start with a slash text (`startText`): Claude answers some commands with no signal, so the card claims only this. */
export const HAS_TEXT_TITLE = 'Claude has your text'
export const HAS_TEXT_DETAIL = 'Open the terminal to see what it does.'
/** What to type in a terminal that is still open. */
export const typeInTerminal = (word: string): string => `Open the terminal and type \`${word}\`.`
/** The same, when the app can send the word itself. It names no button: the browser build has none. */
const sendToGoOn = (word: string) => `Send \`${word}\` to go on.`
const resumeThenSend = (word: string) => `Resume it, then send \`${word}\`.`
const resumeThenType = (word: string) => `Resume it in the Terminal tab, then type \`${word}\`.`
/** The pod command that goes on with a plan, in its open session or a new one. */
const planCommand = (plan: PlanModel) => `/pod:${isAutopilot(plan) ? 'autopilot' : 'code'} ${plan.slug}`
const RESUME_HERE = 'Resume it in the Terminal tab to go on.'
/** Resume doesn't work: a plan goes on in a new session, because pod reads its place from the docs. */
const cannotResume = (plan: PlanModel | undefined) =>
  `Resume can't start it again: the Terminal tab says why.${plan ? ` To go on, press New session and enter \`${planCommand(plan)}\`.` : ''}`

/** A run's reply when its terminal has stopped and Resume doesn't work. */
export const hostedStopped = (plan: PlanModel | undefined): string => `This run's terminal has stopped. ${cannotResume(plan)}`
/** The same, when Resume works: `word` is what to type once the session is back. */
export const hostedResumable = (word: string): string => `This run's terminal has stopped. ${resumeThenType(word)}`

/** Auto-continue is due, and half-typed text holds it. The app can't see that text go, so sending from the terminal always works. */
export const DRAFT_HOLDS = "Auto-continue waits: there may be text in the terminal's input box. Send your reply there."

/** What a send that went wrong came to, as the title of its card. */
export const TROUBLE_TITLE: Readonly<Record<SendTrouble['outcome'], string>> = {
  left: "The reply isn't sent yet",
  differs: 'Claude received other text',
  unconfirmed: 'Claude may not have received the reply',
}
const TROUBLE_DETAIL: Readonly<Record<SendTrouble['outcome'], (text: string) => string>> = {
  left: (text) => `\`${text}\` is in the terminal's input box. Press Enter there to send it.`,
  differs: (text) => `The app typed \`${text}\`, and Claude got something else. Read the terminal before you go on.`,
  unconfirmed: (text) => `The app typed \`${text}\` and pressed Enter, and no answer came. Read the terminal before you send it again.`,
}
const AUTO_OFF = 'Auto-continue is off for this run.'

/** The plan-complete hand-back as the card, with a report to read. */
export const PLAN_DONE_TITLE = 'The plan is done'
export const PLAN_DONE_DETAIL = 'Read what it built.'

const TITLE_MAX = 80

/** The body as one short line: cut at a word under TITLE_MAX characters, with an ellipsis. */
function short(text: string): string {
  if ([...text].length <= TITLE_MAX) return text
  const cut = [...text].slice(0, TITLE_MAX - 1).join('')
  const space = cut.lastIndexOf(' ')
  return `${(space > TITLE_MAX / 2 ? cut.slice(0, space) : cut).trimEnd()}…`
}

const ACTION_TIERS = new Set<NextStepItem['tier']>(['blocked', 'trouble', 'merge', 'reply', 'pending'])
const TIER_ORDER: NextStepItem['tier'][] = ['blocked', 'trouble', 'merge', 'reply', 'pending', 'info']

/** Tier first; inside the pending tier, a stop first, then by the entry's kind (now → decision → before → other → someday). */
function byTier(a: NextStepItem, b: NextStepItem): number {
  const tier = TIER_ORDER.indexOf(a.tier) - TIER_ORDER.indexOf(b.tier)
  if (tier !== 0 || a.tier !== 'pending') return tier
  if (!a.goesOn !== !b.goesOn) return a.goesOn ? 1 : -1
  return KIND_ORDER.indexOf(a.entry?.kind ?? 'other') - KIND_ORDER.indexOf(b.entry?.kind ?? 'other')
}

/** Keys by line, a repeat numbered in list order, so a row's key never depends on where it sits. */
function entryKeys(rows: EntryRow[]): string[] {
  const seen = new Map<string, number>()
  return rows.map((r) => {
    const n = (seen.get(r.line) ?? 0) + 1
    seen.set(r.line, n)
    return n === 1 ? `entry:${r.line}` : `entry:${r.line}#${n}`
  })
}

function entryItem(e: QueueItem, row: EntryRow, key: string, repoId: string, stops: boolean, lifted: boolean, joined: boolean, run: RunSummary): NextStepItem {
  const answer: NextAction = { kind: 'answer', repoId, line: row.line }
  const blocked = e.type === 'BLOCKED'
  // The title is the body without its kind prefix; the page shows the kind as a dot and word, as on the rows.
  const title = short(row.text)
  const stopDetail = run.plan === undefined ? REPO_BLOCKED_DETAIL : BLOCKED_DETAIL
  if (isAnswerable(e)) {
    // A plan's own BLOCKED says what the run says (`planState`): blocked when halted, else needs you.
    if (blocked) return { key, tier: 'blocked', status: joined && run.state !== 'blocked' ? 'needs-you' : 'blocked', title, detail: stopDetail, entry: row, action: answer }
    if (!stops) return { key, tier: 'pending', status: runStatus(run), goesOn: true, title, detail: lifted ? AT_WORK_DETAIL : PENDING_DETAIL, entry: row, action: answer }
    return { key, tier: 'pending', status: 'needs-you', ...(joined ? {} : { goesOn: true as const }), title, detail: stopDetail, entry: row, action: answer }
  }
  return { key, tier: 'info', status: blocked && !isAnsweredBlocked(e) ? 'blocked' : 'idle', title, detail: row.yourAnswer ?? row.route, entry: row, action: { kind: 'none' } }
}

function prDetail(pr: WaitingPr, doubt: ReviewDoubt | undefined): string {
  if (pr.kind === 'wave') return `Wave ${pr.wave} of ${pr.sprint} is handed back to you.`
  if (pr.kind === 'final') return "The plan's final PR is reviewed and waits for you."
  if (pr.kind === 'staging') return 'The staging → main PR waits for you.'
  if (pr.reviewSkipped) return `The ${pr.kind} PR skipped review (--no-review) and waits for you.`
  return `The ${pr.kind} PR ${doubt ? '' : 'is reviewed and '}waits for you.`
}

export const CHECK_FAILED = 'A check failed.'
/** What a one-off run's review leaves open (`reviewDoubt`). */
const doubtSays = (d: ReviewDoubt): string =>
  d.is === 'failing' ? `The review still fails: ${d.found} ${d.found === 1 ? 'problem' : 'problems'} left.` : d.is === 'unchecked' ? 'Fixes not checked.' : "The app can't read what the review found."
export const REVIEW_FAILS = 'The final review still fails.'

const asSentence = (text: string) => (/[.!?]$/.test(text) ? text : `${text}.`)
const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1)

/** What to know before you merge PR `n`: its pending door entries, wherever they are in the queue, and a check gh says failed. */
function prWarnings(repo: BoardRepo, n: number): string[] {
  const doors = repo.model.queue.flatMap((e) => {
    const door = doorNote(e)
    return door?.pr === n ? [`One-way door: ${asSentence(door.text)}`] : []
  })
  const failed = repo.prs.some((p) => p.number === n && p.checks === 'fail')
  return [...new Set(doors), ...(failed ? [CHECK_FAILED] : [])]
}

/** While pod works on past the hand-back, the final PR can still be merged, and the item says what the run says: running. */
function prItem(pr: WaitingPr, repo: BoardRepo, plan: PlanModel | undefined, run: RunSummary, now: number): NextStepItem {
  const fails = pr.kind === 'final' && plan !== undefined && reviewStillFails(repo, plan)
  // One stop gives one card, so the PR's card says why autopilot didn't merge it, and what goes on without the merge.
  const noted = pr.kind === 'wave' && plan ? heldAutopilotStop(repo, plan, now) : undefined
  const why = noted && plan ? [`${AUTOPILOT_STOP_TITLE}: ${asSentence(noted.reason)} To resume it, send ${planCommand(plan)} in the terminal.`] : []
  const doubt = pr.kind === 'task' || pr.kind === 'fix' ? reviewDoubt(repo, pr.run, pr.number, now) : undefined
  const warnings = [...why, ...(doubt ? [doubtSays(doubt)] : []), ...(fails ? [REVIEW_FAILS] : []), ...prWarnings(repo, pr.number)]
  return {
    key: `pr:${pr.number}`,
    tier: 'merge',
    status: run.state === 'running' ? 'running' : 'needs-you',
    title: `Merge PR #${pr.number}`,
    detail: prDetail(pr, doubt),
    ...(warnings.length > 0 ? { warnings } : {}),
    ...(fails || doubt?.is === 'failing' ? { mergeSecondary: true as const } : {}),
    action: { kind: 'merge', repoId: repo.id, number: pr.number },
  }
}

const prLink = (pr: WaitingPr): Pick<NextStepItem, 'titleLink'> => (pr.url?.startsWith('https://') ? { titleLink: { text: `PR #${pr.number}`, href: pr.url } } : {})

/**
 * What a draft waits on. pod leaves its PR a draft when it needs your answer, when the review still fails, or on a conflict,
 * and only its last message says which. After an error, an interrupt, or the end of its session, it was only cut off.
 */
function draftDetail(pr: WaitingPr, repo: BoardRepo, plan: PlanModel | undefined, now: number): string {
  const turn = pr.kind === 'wave' || pr.kind === 'staging' ? undefined : runTurn(repo, pr.run, now)
  if (!turn) return DRAFT_DETAIL
  if (turn.state !== 'stopped') return DRAFT_AT_WORK_DETAIL
  if (turn.why === 'done') return `Claude left it as a draft. ${READ_TERMINAL}`
  if (turn.why === 'session-ended') return `${SESSION_ENDED_TITLE}. ${turn.session.resume === 'ok' ? RESUME_HERE : cannotResume(plan)}`
  return `${turn.why === 'error' ? ERROR_TITLE : INTERRUPTED_TITLE}. ${typeInTerminal('continue')}`
}

/** A draft in place of its merge, once the run stands still: it needs your answer, or somebody has to mark it ready. It keeps what to know before the merge. */
function draftItem(pr: WaitingPr, repo: BoardRepo, plan: PlanModel | undefined, run: RunSummary, now: number): NextStepItem {
  const { mergeSecondary: _, ...item } = prItem(pr, repo, plan, run, now)
  const turn = run.plan === undefined ? undefined : runTurn(repo, run.plan, now)
  const action: NextAction = turn && turn.state !== 'working' ? { kind: 'open-terminal', marker: turn.session.marker } : { kind: 'none' }
  // pod can stop more than once on the same draft, and each stop is news.
  const key = `draft:${pr.number}${turn?.state === 'stopped' ? `:${turn.session.turn?.at ?? 0}` : ''}`
  return { ...item, key, tier: 'reply', title: draftTitle(pr.number), ...prLink(pr), detail: draftDetail(pr, repo, plan, now), action }
}

/** A door entry whose PR gh doesn't say merged or closed: that PR is what you act on, so the entry never takes the card. */
function doorWaits(repo: BoardRepo, e: QueueItem): boolean {
  const door = doorNote(e)
  if (door === undefined) return false
  const state = repo.prs.find((p) => p.number === door.pr)?.state
  return state !== 'merged' && state !== 'closed'
}

/** What the app types for a step, as its words name it. */
const stepText = (step: RunStep, run: string): string => {
  const word = step.kind === 'send' ? step.send.word : step.word
  return sendText(word, run) ?? word
}

/**
 * One item for the whole panel, worded by its step's word, else its first row. A hosted run's with no step says to type
 * it in the terminal. It wears the run's state. `isMerged`: it goes on after a merge, so it says that first.
 */
function replyItem(panel: ReplyPanelView, plan: PlanModel | undefined, step: RunStep | undefined, summary: RunSummary, isMerged: boolean): NextStepItem | undefined {
  const [first] = panel.rows
  if (!first) return undefined
  const { run } = panel.target
  const item = (word: string, says: string): NextStepItem => ({
    key: `reply:${run}`,
    tier: 'reply',
    status: runStatus(summary),
    title: `Send ${word}`,
    detail: isMerged && !says.startsWith(first.why) ? `${first.why} ${says}` : says,
    action: { kind: 'reply', panel },
    ...(step ? { step } : {}),
  })
  if (step) {
    const text = stepText(step, run)
    return item(text, step.kind === 'resume' ? `This run's terminal has stopped. ${resumeThenSend(text)}` : (panel.rows.find((r) => r.word === text) ?? first).why)
  }
  if (!panel.hosted) return item(first.word, first.why)
  const { word, stopped, resumable } = panel.hosted
  return item(word, stopped ? (resumable ? hostedResumable(word) : hostedStopped(plan)) : typeInTerminal(word))
}

/** The sends into this run's sessions that went wrong. The run's own status stays: Claude can be at work on what it received. */
const troubleItems = (repo: BoardRepo, run: RunSummary): NextStepItem[] =>
  (repo.sendTrouble ?? [])
    .filter((t) => rowOf(repo, t.run) === run.plan)
    .map((t) => ({
      key: `trouble:${t.marker}:${t.at}`,
      tier: 'trouble',
      status: runStatus(run),
      title: TROUBLE_TITLE[t.outcome],
      detail: `${TROUBLE_DETAIL[t.outcome](sendText(t.word, t.run) ?? t.word)} ${AUTO_OFF}`,
      action: { kind: 'open-terminal', marker: t.marker },
    }))

/** What the run does, for a card that isn't asking you to stop anything. */
const runStatus = (run: RunSummary): NextStatus =>
  run.state === 'blocked' || run.state === 'needs-you' || run.state === 'running' ? run.state : run.merged === undefined ? 'idle' : 'merged'

/** Of a session that reads `waiting`. Silent: no signal came yet, so nothing says that Claude asks. */
const waitingTitle = (s: HostedSession) => (s.state === 'starting' ? NO_ANSWER : promptDueAt(s) !== undefined ? LATE_PROMPT : s.turn?.state === 'asks' ? WAITING_TITLE : SILENT_TITLE)

/** What the waiting card says: the words of the orange step, when the Board knows what Claude asks for. */
function waitingDetail(s: HostedSession): string {
  if (s.state === 'starting') return NO_ANSWER_DETAIL
  if (promptDueAt(s) !== undefined) return LATE_PROMPT_DETAIL
  if (s.turn?.state !== 'asks') return SILENT_DETAIL
  const words = askWords(s)
  return words ? `It ${words}. The app never answers for you.` : ASKS_DETAIL
}

/**
 * The waiting card: pending, but pod goes on without it, so it outranks nothing elsewhere and sends no toast. It needs
 * you, unless the run is blocked: then it wears Blocked, as the sidebar does (a waiting session never lowers a run).
 */
const waitingItem = (s: HostedSession, run: RunSummary): NextStepItem => ({
  key: `waiting:${s.marker}`,
  tier: 'pending',
  status: run.state === 'blocked' ? 'blocked' : 'needs-you',
  goesOn: true,
  title: waitingTitle(s),
  detail: waitingDetail(s),
  action: { kind: 'open-terminal', marker: s.marker },
})

/** The replies of a stop that your merge answered: pod hasn't gone on since. */
const MERGED_SIGNALS: ReadonlySet<ReplySignal> = new Set<ReplySignal>(['wave-merged', 'final-merged', 'fix-merged'])

/**
 * The stop card of a run whose session stopped (`runTurn`) before the run finished: why it stopped, and what moves it on
 * (`step`, else what to type). None when something else says how to go on: `held` (a BLOCKED, the reply to an answered one, a
 * plan-complete entry, or a PR handed back), a PR that merged (its reply), or, on a turn that ended normally, today's reply. Under autopilot, a
 * normal end that none of these explains is its safety limit, because pod writes nothing at one; a session that only just
 * came back or was cleared had no turn that could reach it, and one with a background command left may only wait for that. With a step, the card speaks for the step's session: the run's
 * open session can be an older one. The key names one stop, so it raises one toast. When pod noted the stop
 * (`heldAutopilotStop`), the card gives its reason, whatever the turn's own end was.
 */
function stopItem(repo: BoardRepo, run: RunSummary, plan: PlanModel | undefined, held: boolean, step: RunStep | undefined, now: number): NextStepItem | undefined {
  if (run.plan === undefined || held) return undefined
  const turn = runTurn(repo, run.plan, now)
  if (turn?.state !== 'stopped') return undefined
  if (plan ? finalMerged(repo, plan) && !hasBranchesLeft(repo, plan.slug) : mergedPr(repo, run.plan)) return undefined
  const replies = runReplies(repo, run.plan, now)
  if (replies.some((r) => MERGED_SIGNALS.has(r.signal))) return undefined
  const noted = plan && heldAutopilotStop(repo, plan, now)
  const autopilot = plan !== undefined && isAutopilot(plan)
  const marker = step?.kind === 'send' ? step.send.marker : step?.marker
  const session = repo.hosted?.find((s) => s.marker === marker) ?? turn.session
  const last = session.turn?.state === 'ended' ? session.turn : undefined
  const why = step ? (step.kind === 'resume' ? 'session-ended' : (last?.why ?? turn.why)) : turn.why
  const card = (title: string, detail: string): NextStepItem => ({
    key: `stop:${session.marker}:${session.turn?.at ?? 0}`,
    tier: 'reply',
    status: runStatus(run),
    title: noted ? AUTOPILOT_STOP_TITLE : title,
    detail: `${noted ? `${capital(asSentence(noted.reason))} ` : ''}${step?.kind === 'send' ? sendToGoOn(stepText(step, run.plan!)) : detail}`,
    action: { kind: 'open-terminal', marker: session.marker },
    ...(step ? { step } : {}),
  })
  if (why === 'session-ended') {
    if (step) return card(SESSION_ENDED_TITLE, resumeThenSend(stepText(step, run.plan)))
    const word = autopilot ? planCommand(plan) : (replies[0]?.reply ?? 'continue')
    return card(SESSION_ENDED_TITLE, session.resume === 'ok' ? resumeThenType(word) : cannotResume(plan))
  }
  if (noted) return card(AUTOPILOT_STOP_TITLE, typeInTerminal(planCommand(plan!)))
  if (why === 'error') return card(ERROR_TITLE, typeInTerminal('continue'))
  if (why === 'interrupted') return card(INTERRUPTED_TITLE, typeInTerminal('continue'))
  if (autopilot && last?.shells) return { ...card(WAITING_TITLE, READ_TERMINAL), detail: READ_TERMINAL }
  if (autopilot) return card(last?.atStart ? WAITING_TITLE : LIMIT_TITLE, typeInTerminal(planCommand(plan)))
  return replies.length > 0 ? undefined : card(WAITING_TITLE, READ_TERMINAL)
}

/** The card of an autopilot stop that pod noted, when no session says that it stopped. */
function notedItem(repo: BoardRepo, plan: PlanModel, run: RunSummary, now: number): NextStepItem | undefined {
  const noted = heldAutopilotStop(repo, plan, now)
  if (!noted) return undefined
  const detail = `${capital(asSentence(noted.reason))} ${typeInTerminal(planCommand(plan))}`
  return { key: `noted:${plan.slug}:${noted.reason}`, tier: 'reply', status: runStatus(run), title: AUTOPILOT_STOP_TITLE, detail, action: { kind: 'none' } }
}

/**
 * A repo a session can start in (the start card and the New session page): one the app reads. A repo without `.openaflow/` gets
 * it with docs or not (sprint default-workflow §9). A set-up repo does too, with no readable docs or older ones: init
 * writes or updates them, and the session loads the app's own workflow. Not one whose docs are newer than the app
 * reads: the app's pod is older than them.
 */
export const canOpenNewSession = (repo: BoardRepo): boolean =>
  repo.error === undefined && !(repo.model.openaflow === true && (repo.model.docs.version ?? 0) > SUPPORTED_DOCS_VERSION)

/**
 * A repo row New session can open in (`canOpenNewSession`) whose shown session isn't starting or live: the place to
 * start a new session, with readable docs or not.
 */
function canStart(run: RunSummary, repo: BoardRepo, shown: HostedSession | undefined): boolean {
  if (run.plan !== undefined || run.state === 'error' || !canOpenNewSession(repo)) return false
  return shown === undefined || (shown.state !== 'starting' && shown.state !== 'live')
}

/**
 * A repo row whose shown session is starting or live (not yet waiting): the sidebar reads Running, and so does this card.
 * Only a skill says how it started: a talk can have a text of the user's, and a start line still for you to type has its own line.
 */
const runningCard = (s: HostedSession, run: RunSummary): NextStepItem => {
  const command = skillCommand(s.skill)
  return {
    key: `running:${s.marker}`,
    tier: 'nothing',
    status: runStatus(run),
    title: RUNNING_TITLE,
    ...(command === undefined || (s.typeYourself && !s.prompted) ? {} : { detail: `It started with \`${command}\`.` }),
    action: { kind: 'open-terminal', marker: s.marker },
  }
}

/** An unsupported repo's start card keeps its empty message (the set-up line, or the docs version) as the detail. */
function startCard(run: RunSummary, repo: BoardRepo, now: number): NextStepItem {
  const more = listRuns({ generatedAt: now, gh: 'ok', repos: [repo] }, now).some((r) => !isRepoRow(r))
  return {
    key: 'new-session',
    tier: 'nothing',
    status: runStatus(run),
    title: more ? MORE_TITLE : START_TITLE,
    detail: run.state === 'unsupported' ? emptyMessage(run, repo) : more ? MORE_DETAIL : START_DETAIL,
    action: { kind: 'new-session', repoId: repo.id },
  }
}

/**
 * The card of a saved run with no plan yet, by its shown session: it waits for you, it runs, its turn ended, or it has
 * ended. It wears the run's state. None of these is a stop of pod's, so none raises a toast or a banner.
 */
function planlessCard(run: RunSummary, repo: BoardRepo, now: number): NextStepItem {
  const shown = shownSession(runSessions(repo, run, now))
  if (!shown) {
    // Another run has its session now. The Terminal tab here still shows it.
    const shared = terminalSession(repo, run, now)
    return { key: 'nothing', tier: 'nothing', status: runStatus(run), title: NOTHING_TITLE, detail: emptyMessage(run, repo), action: shared ? { kind: 'open-terminal', marker: shared.marker } : { kind: 'none' } }
  }
  const view = sessionView(shown, now)
  if (view === 'waiting') return waitingItem(shown, run)
  const turn = endedTurn(repo, shown, now)
  if (turn) return turnItem(shown, turn, run)
  if (view === 'starting' || view === 'live') return runningCard(shown, run)
  return {
    key: `ended:${shown.marker}`,
    tier: 'nothing',
    status: runStatus(run),
    title: SESSION_ENDED_TITLE,
    detail: shown.resume === 'ok' ? RESUME_HERE : cannotResume(undefined),
    action: { kind: 'open-terminal', marker: shown.marker },
  }
}

/** The turn of an open session ended, or no prompt came yet: why, and that Claude's last message says what is next. */
function turnItem(s: HostedSession, turn: Extract<SessionTurn, { state: 'ended' }>, run: RunSummary): NextStepItem {
  const isEmpty = turn.atStart === 'startup' || turn.atStart === 'clear'
  const hasText = hasStartText(s)
  const calm = hasText ? HAS_TEXT_TITLE : isEmpty ? FIRST_TITLE : run.state === 'idle' ? TALK_TITLE : WAITING_TITLE
  // A start line still for you to type: the card's Type line says what to do.
  const detail = hasText ? { detail: HAS_TEXT_DETAIL } : !isEmpty ? { detail: READ_TERMINAL } : s.typeYourself && !s.prompted ? {} : { detail: FIRST_DETAIL }
  return {
    key: `turn:${s.marker}:${turn.at}`,
    ...(run.state === 'needs-you' ? { tier: 'pending' as const, goesOn: true as const } : { tier: 'nothing' as const }),
    status: runStatus(run),
    title: turn.why === 'error' ? ERROR_TITLE : turn.why === 'interrupted' ? INTERRUPTED_TITLE : calm,
    ...detail,
    action: { kind: 'open-terminal', marker: s.marker },
  }
}

/** The number of a PR of the run that merged: its own, else that of a wave that pod didn't write down yet. */
function mergedOf(run: RunSummary, repo: BoardRepo): number | undefined {
  const plan = repo.model.plans.find((p) => p.slug === run.plan)
  const waves = plan?.sprints.find((s) => s.slug === plan.currentSprint)?.waves ?? []
  return run.merged ?? waves.flatMap((w) => waveMergedPrs(repo, w))[0]?.number
}

function nothingCard(run: RunSummary, repo: BoardRepo, elsewhere: number | undefined, busy: number | undefined, draft: WaitingPr | undefined, checking: WaitingPr | undefined, now: number): NextStepItem {
  const status = runStatus(run)
  if (elsewhere !== undefined) return { key: 'nothing', tier: 'nothing', status, title: elsewhereTitle(elsewhere), detail: ELSEWHERE_DETAIL, action: { kind: 'none' } }
  if (busy !== undefined) return { key: 'nothing', tier: 'nothing', status, title: busyTitle(busy), detail: ELSEWHERE_DETAIL, action: { kind: 'none' } }
  if (draft) return { key: 'nothing', tier: 'nothing', status, title: draftTitle(draft.number), ...prLink(draft), detail: draftDetail(draft, repo, repo.model.plans.find((p) => p.slug === draft.run), now), action: { kind: 'none' } }
  if (checking) return { key: 'nothing', tier: 'nothing', status, title: checksWords(repo, checking.number), ...prLink(checking), detail: ELSEWHERE_DETAIL, action: { kind: 'none' } }
  const merged = mergedOf(run, repo)
  if (merged !== undefined) return { key: 'nothing', tier: 'nothing', status, title: mergedTitle(merged), ...(run.state === 'running' ? { detail: FINISHES } : {}), action: { kind: 'none' } }
  const begun = run.plan !== undefined && run.state === 'idle' ? begunIn(repo, run.plan) : undefined
  if (begun) {
    const { marker } = begun
    return { key: 'unsure', tier: 'nothing', status, title: UNSURE_TITLE, detail: marker === undefined ? UNSURE_DETAIL : READ_TERMINAL, action: marker === undefined ? { kind: 'none' } : { kind: 'open-terminal', marker } }
  }
  const empty = run.state === 'error' || run.state === 'unsupported' || run.plan === undefined
  return { key: 'nothing', tier: 'nothing', status, title: NOTHING_TITLE, detail: empty ? emptyMessage(run, repo) : run.where, action: { kind: 'none' } }
}

/** The run's session that waits for you: any one that asks, not only the shown one. One that works leaves nothing to wait for. */
function waitsOf(repo: BoardRepo, run: RunSummary, shown: HostedSession | undefined, now: number): HostedSession | undefined {
  const turn = run.plan === undefined ? undefined : runTurn(repo, run.plan, now)
  if (turn?.state === 'asks') return turn.session
  return turn?.state !== 'working' && shown && sessionView(shown, now) === 'waiting' ? shown : undefined
}

/**
 * A finished run: its card, and the notes that it left open. None of them stops it, so the hand-back of a merged PR raises
 * no toast. There is no reply and no step: nothing goes into its session any more.
 */
function finishedItems(run: RunSummary, repo: BoardRepo, now: number): NextStepItems {
  const asks = waitsOf(repo, run, shownSession(rowSessions(repo, run.plan, now)), now)
  const card: NextStepItem = {
    key: `finished:${run.id}`,
    tier: 'nothing',
    status: 'finished',
    title: FINISHED_TITLE,
    detail: asks ? `${waitingTitle(asks)}. ${waitingDetail(asks)}` : FINISHED_DETAIL,
    ...(run.left && run.left.length > 0 ? { left: run.left } : {}),
    action: { kind: 'finished', repoId: repo.id, ...(run.pr ? { pr: run.pr } : {}), ...(run.prs ? { prs: run.prs } : {}), ...(asks ? { terminal: asks.marker } : {}) },
  }
  const rows = entryRows(repo, run, now)
  const keys = entryKeys(rows)
  const rest = waitingEntries(repo, run, now).map((e, i) => entryItem(e, rows[i]!, keys[i]!, repo.id, false, false, true, run))
  return { card, rest: rest.sort(byTier) }
}

/**
 * The selected run's Next step and the rest; undefined with no run or repo, or a run of another repo. `toggle`: the run's
 * Auto-continue, when it is on, so a stop that half-typed text holds says so.
 */
export function nextStepItems(run: RunSummary | undefined, repo: BoardRepo | undefined, now: number, toggle?: AutoToggleView): NextStepItems | undefined {
  const items = itemsOf(run, repo, now, toggle)
  const still = items && stillRunning(repo!, run!, now)
  return items && still !== undefined ? { ...items, card: { ...items.card, still } } : items
}

function itemsOf(run: RunSummary | undefined, repo: BoardRepo | undefined, now: number, toggle?: AutoToggleView): NextStepItems | undefined {
  if (!run || !repo || run.repoId !== repo.id) return undefined
  if (run.plan === undefined && !isRepoRow(run)) return { card: planlessCard(run, repo, now), rest: [] }
  if (run.finishedAt !== undefined) return finishedItems(run, repo, now)
  // entryRows maps waitingEntries one to one, so an entry and its row share an index.
  const entries = waitingEntries(repo, run, now)
  const rows = entryRows(repo, run, now)
  const keys = entryKeys(rows)
  const plan = run.fix === undefined ? repo.model.plans.find((p) => p.slug === run.plan) : undefined
  const joined = new Set(plan?.queue.map((e) => e.line))
  const own = (e: QueueItem) => (plan !== undefined && joined.has(e.line) ? plan : undefined)
  const stops = entries.map((e) => {
    const p = own(e)
    return p ? holdsRun(repo, p, e, now) : stopsRun(e)
  })
  // Pod's note of an autopilot stop is no question, and pod resolves it when it resumes: the stop's own card says it.
  const isNoted = (e: QueueItem) => own(e) !== undefined && autopilotStop(e) !== undefined
  const items: NextStepItem[] = entries.flatMap((e, i) =>
    isNoted(e) ? [] : [entryItem(e, rows[i]!, keys[i]!, repo.id, stops[i]!, !stops[i] && own(e) !== undefined && stopsRun(e, own(e)), joined.has(e.line), run)],
  )
  const elsewhere = run.plan === undefined ? undefined : prElsewhere(repo, run.plan, now)
  // Its session stands at a stop, while an engineer of a normal terminal works.
  const busy = run.plan !== undefined && isRunStopped(repo, run.plan, now) ? fixPrBusy(repo, run.plan, now) : undefined
  const drafts = run.plan === undefined ? [] : draftPrs(repo, now).filter((pr) => pr.run === run.plan)
  const checking = run.plan === undefined ? [] : checkingPrs(repo, now).filter((pr) => pr.run === run.plan)
  const draftFinal = drafts.find((pr) => pr.kind === 'final')
  const isHeldBack = elsewhere !== undefined || draftFinal !== undefined || checking.some((pr) => pr.kind === 'final')
  const isHandBack = (e: QueueItem) => plan !== undefined && planComplete(e)?.slug === plan.slug
  if (isHeldBack) {
    const late = new Set(entries.flatMap((e, i) => (isHandBack(e) ? [keys[i]!] : [])))
    for (const item of items) if (late.has(item.key)) item.detail = draftFinal && elsewhere === undefined ? draftDetail(draftFinal, repo, plan, now) : ELSEWHERE_DETAIL
  }
  // On a repo row or a one-off run, whose entries join no plan, only a real stop heads the card.
  const offCard = new Set(entries.flatMap((e, i) => ((joined.has(e.line) || stops[i]) && !doorWaits(repo, e) && !(isHeldBack && isHandBack(e)) ? [] : [keys[i]!])))
  // A repo row names no plan, so it has no PRs; a fix run's PRs carry its claim name.
  const prs = run.plan === undefined ? [] : waitingPrs(repo, now).filter((pr) => pr.run === run.plan)
  items.push(...prs.map((pr) => prItem(pr, repo, plan, run, now)))
  // While a session works or asks, that comes first, and it can still mark the PR ready.
  const turn = run.plan === undefined ? undefined : runTurn(repo, run.plan, now)?.state
  if ((run.state === 'needs-you' || run.state === 'blocked') && turn !== 'working' && turn !== 'asks') items.push(...drafts.map((pr) => draftItem(pr, repo, plan, run, now)))
  // An answered BLOCKED holds nothing, but pod reads the answer on its reply, so that reply says how to go on.
  const replied = entries.some((e) => joined.has(e.line) && isAnsweredBlocked(e)) && replyPanel(run, repo, now) !== undefined
  const held = prs.length > 0 || drafts.length > 0 || elsewhere !== undefined || busy !== undefined || replied || (plan !== undefined && isHaltedNow(plan)) || entries.some((e, i) => stops[i] && joined.has(e.line) && !isNoted(e))
  const trouble = run.plan === undefined ? [] : troubleItems(repo, run)
  if (trouble.length > 0) {
    // Nothing else offers a word then: a second one could follow the first into the terminal.
    items.push(...trouble)
  } else {
    const step = run.plan === undefined ? undefined : runStep(repo, run.plan, now)
    const stop = stopItem(repo, run, plan, held, step, now)
    const isMerged = run.plan !== undefined && runReplies(repo, run.plan, now).some((r) => MERGED_SIGNALS.has(r.signal))
    // Only the word for a merge goes out past a PR that an engineer holds (`choose` in send.ts).
    const panel = stop || (busy !== undefined && !isMerged) ? undefined : replyPanel(run, repo, now)
    const reply =
      stop ??
      (panel && replyItem(panel, plan, step, run, isMerged)) ??
      (plan && !held && runTurn(repo, plan.slug, now) === undefined ? notedItem(repo, plan, run, now) : undefined)
    if (reply) items.push(toggle?.blocked === 'draft' && autoWillSend(repo, toggle, now) ? { ...reply, detail: DRAFT_HOLDS } : reply)
  }
  const shown = shownSession(rowSessions(repo, run.plan, now))
  const waits = waitsOf(repo, run, shown, now)
  const waiting = waits && waitingItem(waits, run)
  if (waiting) items.push(waiting)
  // A stable sort: list order holds within a tier, and within a kind in the pending tier.
  const sorted = items.sort(byTier)
  const head = sorted.find((i) => !offCard.has(i.key))
  // Claude's question holds everything but a BLOCKED and a send that went wrong, so it is the card, before a PR or a note.
  const first = waiting && waits?.turn?.state === 'asks' && head?.tier !== 'blocked' && head?.tier !== 'trouble' ? waiting : head
  // The last plan-complete entry of the plan is its hand-back.
  const handBack = plan && entries.findLastIndex((e) => joined.has(e.line) && planComplete(e)?.slug === plan.slug)
  const done = (card: NextStepItem): NextStepItems['card'] => (plan && handBack !== undefined && handBack >= 0 ? withReport(card, run, repo, plan, keys[handBack]!) : card)
  if (first && ACTION_TIERS.has(first.tier)) return { card: done(first), rest: sorted.filter((i) => i !== first) }
  const view = shown && sessionView(shown, now)
  // A repo New session can open in: its live session gets the running card, as a start would.
  const readable = run.state !== 'error' && canOpenNewSession(repo)
  if (shown && readable && run.plan === undefined && (view === 'starting' || view === 'live')) return { card: runningCard(shown, run), rest: sorted }
  return { card: done(canStart(run, repo, shown) ? startCard(run, repo, now) : nothingCard(run, repo, elsewhere, busy, drafts[0], checking[0], now)), rest: sorted }
}

/** The card with the plan's report, when `runFiles` lists one; the hand-back itself (`handBackKey`) as the card reads done. */
function withReport(card: NextStepItem, run: RunSummary, repo: BoardRepo, plan: PlanModel, handBackKey: string): NextStepItem {
  const file = runFiles(repo.model, plan).find((f) => f.kind === 'report')
  if (!file) return card
  const report = hashFor(run, 'file', file.path)
  return card.key === handBackKey ? { ...card, title: PLAN_DONE_TITLE, detail: PLAN_DONE_DETAIL, report } : { ...card, report }
}
