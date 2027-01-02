// The board the server sends to the web app: every repo with its run model,
// its pod agents, its PRs, and its port claims. Types only; times are epoch ms.
// The shapes are the sprint's shared contract (.openaflow/workflows/claude-pod/state/sprints/archive/server-runs.md).

import type { ActionEntry, SendOutcome } from './actions.ts'
import type { ArchivedRun, RunPr } from './archive.ts'
import type { AutoToggle } from './auto-continue.ts'
import type { RepoModel } from './run-model.ts'
import type { SendWord } from './send.ts'
import type { SkillId } from './skills.ts'

/** One pod agent, read from its transcript. Never holds transcript text, tool input, or tool output. */
export type AgentRun = {
  id: string
  session: string
  type: string
  /**
   * Set when its session's own file doesn't show the session started in this repo: no readable `cwd`, or one
   * outside the repo. The agent stays listed, but the board offers no send on its session (`replySession`).
   */
  sessionUnproven?: true
  /**
   * Never set: the dispatcher's Task description is assistant-written text, and no page shows it,
   * so it stays off the Board. Optional only until the test helpers that still write it drop it.
   */
  description?: string
  sprint?: string
  slice?: string
  branch?: string
  plan?: string
  round?: number
  /** A reviewer's `kind` field: `plan` or `fix`. */
  kind?: string
  /** A reviewer's PR number, from its `PR URL` or `PR` field's GitHub pull URL. */
  pr?: number
  model?: string
  startedAt?: number
  lastAt?: number
  /**
   * When it was active: `[from, to]` spans, oldest first, split wherever two records are more than
   * IDLE_GAP_MS apart (the laptop asleep, a run left waiting). Times only. Missing on an agent with no timed record.
   */
  active?: [number, number][]
  tokens: number
  /**
   * The ids of the saved runs that it belongs to, by the session that started it (`ownAgents`). Empty: no run has it, and its
   * names don't count. Missing: its names in the dispatch say whose it is. An id can be of an archived run, which isn't on the Board.
   */
  runs?: string[]
  /** Its last turn handed back (or ended its turn) after its last prompt. */
  ended: boolean
  /**
   * What its session's hook lines say, for one that wrote no end: a stopped agent never does. `on`: Claude Code lists it as
   * running, however long it is quiet. `over`: it runs no more. Missing: only its own writes say how it stands.
   */
  work?: 'on' | 'over'
  /** Set only on an agent resumed after a hand-back (SendMessage): when its last turn's prompt came. A time only. */
  resumedAt?: number
  /**
   * A `pod:reviewer`'s: how many `[FIX]` findings its last turn handed back. Only a verdict `pass` gives 0. Missing
   * with no hand-back yet, one with no verdict, or a `fix` whose findings can't be read. Only the number leaves the transcript.
   */
  fixes?: number
  /** Set only with `resumedAt`: each turn, from its prompt to its hand-back (absent while it works). Times and tokens only. */
  turns?: AgentTurn[]
}

/** One turn of a continued agent. `lastAt` is its last record; `tokens` the messages that finished in it. */
export type AgentTurn = { startedAt: number; endedAt?: number; lastAt: number; tokens: number; fixes?: number }

export type AgentState = 'running' | 'ended' | 'stale'

export type PrStatus = {
  number: number
  state: 'open' | 'merged' | 'closed'
  checks: 'pass' | 'fail' | 'pending' | 'none'
  url?: string
  /** Only on an open draft. GitHub merges none, so nothing offers its merge. */
  isDraft?: true
  /**
   * Only on an open PR that is ready now: when this server last asked about it and it was still a draft. pod 0.33 marks its
   * PR ready as its last step, before it waits for the checks.
   */
  draftAt?: number
  checkedAt: number
  /** The head branch, set when the PR was found by its branch (a one-off run's `task-<slug>` or `fix-<slug>`, or a plan's final PR on `<plan-slug>`). */
  branch?: string
  /** The base branch gh reports (`baseRefName`), when it reports one. */
  base?: string
  /** When it merged (ms since epoch), from gh's `mergedAt`; only on a merged PR gh gave a time for. */
  mergedAt?: number
  /** The PR's title as gh gives it; only on a PR found by its branch. */
  title?: string
  /** When it opened (ms since epoch), from gh's `createdAt`; unset when gh gave no usable time. */
  openedAt?: number
  /**
   * Only on a PR found by its branch whose body holds `skipped (--no-review)`: pod's PR template
   * writes it for a `/pod:task --no-review` PR. The body itself is never kept.
   */
  reviewSkipped?: true
}

export type GhStatus = 'ok' | 'missing' | 'logged-out' | 'unknown'

/** `leftover`: proved to be of a run that is over, so Remove repo deletes its file. Missing: a run may still hold it. `unread`: the app can't read the repo's docs, so it can't tell. */
export type Claim = { portBase: number; repoPath: string; plan: string; leftover?: true; unread?: true }

/**
 * One PR the server asks gh about, by number or by head branch, and whether gh has answered that ask once.
 * A failed read isn't one. A branch with no PR is. `staging`: the ask comes from another PR's base, so
 * a PR read can bring it. How the toasts use it is in .openaflow/workflows/claude-pod/state/feature-details/toasts.md.
 */
export type GhRead = { pr: number; read: boolean } | { branch: string; staging?: true; read: boolean }

/** A session record's state in `<config dir>/sessions.json` (sprint terminal-tab §3). */
export type StoredSessionState = 'starting' | 'live' | 'ended' | 'stopped'

/** Why a stopped session stopped: the terminal host crashed, or the app closed while it ran. */
export type StopReason = 'terminals restarted' | 'app closed'

/**
 * What a session's newest hook lines say about its turn. `at`: when its newest line came. Turned into what it reads now
 * by `turnNow` (session-turn.ts).
 */
export type SessionTurn =
  | { state: 'working'; at: number }
  /** `agents`: the ids of the subagents with an open question, oldest first. The main Claude is not in it. Missing: none. */
  | { state: 'asks'; at: number; kind?: AskKind; agents?: string[] }
  /** `shells`: how many background commands still ran at the end, by the newest list. Missing: none, or no list came. */
  | { state: 'ended'; why: 'done' | 'error' | 'interrupted'; at: number; atStart?: TurnStart; shells?: number }

/** What Claude asks for: a permission, an answer to its question, or a go for its plan. Missing: the hook line didn't say. */
export type AskKind = 'permission' | 'question' | 'plan'

/** What Claude does with the text of a start: see `HostedSession.startText`. */
export type StartText = 'prompt' | 'slash'

/** The turn is a session's start, and no prompt came after it: a new session, a resumed one, or an empty one after `/clear`. */
export type TurnStart = 'startup' | 'resume' | 'clear'

/**
 * One session the app started in its terminal host, from the session store and its hook state file.
 * `marker` is the run marker (the host's session id); `sessionId` the id it started with.
 * `sessions`: `sessionId` first, then those that the sessions it resumes held, then every other `SessionStart` session
 * (after `/clear`), once each.
 * `liveSession`: the newest `SessionStart`'s session, else `sessionId`. Never holds prompt text.
 * The rules that read it are in hosted.ts.
 */
export type HostedSession = {
  marker: string
  sessionId: string
  liveSession: string
  sessions: string[]
  skill: SkillId
  startedAt: number
  state: StoredSessionState
  /** Only with state `stopped`. */
  stopReason?: StopReason
  endedAt?: number
  exitCode?: number
  /** A `SessionStart` line exists. */
  hooked: boolean
  /** A `UserPromptSubmit` line exists. */
  prompted: boolean
  /** The start line went to the user to type; the text is never stored. */
  typeYourself?: true
  /**
   * The start carried a text of the user's, never stored here. `prompt`: Claude sends a `UserPromptSubmit` line for it, right
   * after `SessionStart`. `slash`: it starts with a slash, and only Claude knows if a line comes. Missing: it had no text, the
   * user types it (`typeYourself`), it is a Resume, or the record is older than this field.
   */
  startText?: StartText
  /** Whether Resume can start this session again, and why not. Only with state `ended` or `stopped`. */
  resume?: SessionResume
  /** The scrollback its start used (100 to 100,000). Absent on a session started before the setting. */
  scrollback?: number
  /** Claude Code refused the plugins the start loaded: the org's `disableSideloadFlags` managed setting. Only with state `ended`. */
  blocked?: 'sideload'
  /** How the live session's turn stands. Absent: no hook line yet. */
  turn?: SessionTurn
  /** When Claude last stopped in it, or it started: no turn that runs now began before that. Missing: no hook line says so. */
  stoppedAt?: number
  /** The plans this session named, by a pod command or a plan file, each once with its newest time, oldest first. */
  plans?: { slug: string; at: number }[]
  /** When each job began in it, by a pod command, oldest first. Missing: none that the app knows of. */
  jobs?: SessionJob[]
  /** When you, or the app, last told pod `continue` in a turn that then ended by itself with nothing left to do. */
  continuedAt?: number
}

/** `maybe`: it can also go on with the job before it: Claude itself loaded the skill, or you typed a command that goes on with a plan. */
export type SessionJob = { at: number; maybe?: true }

/**
 * Whether a hosted session can resume. First match: the repo path isn't a folder (`no folder`); its transcript
 * file is gone (`no conversation`); a `starting` or `live` record holds its live session (`in use`); else `ok`.
 */
export type SessionResume = 'ok' | 'no folder' | 'no conversation' | 'in use'

/**
 * One run the app keeps in its run store. It is there before it has a plan, and its id never changes.
 * The shape is sprint saved-runs' shared contract (.openaflow/workflows/claude-pod/state/sprints/saved-runs.md).
 */
export type SavedRun = {
  /** A UUID v4. */
  id: string
  /** `talk`: a session with no skill, until it gets a `ref`. */
  kind: 'talk' | 'work'
  /** Missing: the page shows the name it makes itself (`runName`). */
  name?: string
  /** Who gave the name: the first line of the user's text, Claude's title, or the user's rename. */
  nameFrom?: 'text' | 'claude' | 'user'
  startedAt: number
  /** The plan or branch that the run goes by: a plan slug, or the branch of a one-off run. */
  ref?: string
  /** The other plans and branches of the run, in the order they came. Never empty. */
  others?: string[]
  /** `ref` is a branch, and its name doesn't say so. */
  isBranch?: true
  /** The markers of its sessions, in the order they joined the run. */
  sessions: string[]
  /** The ids of the runs that were folded into this one. */
  was?: string[]
  /** When the run finished (`RunWork.isFinished`). Missing: it didn't, or the user went on in its session. */
  finishedAt?: number
  /** Only on a finished run: what was left behind, in plain words. */
  left?: string[]
  /** Only on a finished run: its PR. */
  pr?: RunPr
  /** Only on a finished run with more than one PR: all of them, a merged one first. */
  prs?: RunPr[]
}

export type BoardRepo = {
  id: string
  name: string
  path: string
  /** Set when the repo's file system ignores case: `repoPathKey` folds the path, as `sameRepoPath` does. */
  caseless?: true
  source: 'registered' | 'claim' | 'both'
  error?: string
  model: RepoModel
  agents: AgentRun[]
  prs: PrStatus[]
  /** The other PRs on those branches: a newer one took their place, or the run's work began after they merged. Only a run's record reads them. */
  earlierPrs?: PrStatus[]
  claims: Claim[]
  /** The local git branches that have the name of a plan or a one-off run. Missing when the repo's git folder can't be read. */
  branches?: string[]
  /** Each PR the server asks gh about. Missing when it asks about none. */
  ghReads?: GhRead[]
  /** The repo's hosted sessions, oldest first. Missing when it has none. */
  hosted?: HostedSession[]
  /** The sends that went wrong, each while its session is open and got no prompt since. Missing when there are none. */
  sendTrouble?: SendTrouble[]
  /** The repo's saved runs, oldest first. Missing when it has none, or the server has no run store. */
  saved?: SavedRun[]
  /**
   * The plans and one-off runs that show: the `ref` of each live saved run, and each found one that no saved run holds
   * (`RunWork.found`). The runs list has exactly these. Missing: the server has no run store, and the files alone decide.
   */
  refs?: string[]
}

/** A send into the run's session `marker` that Claude didn't receive as the app typed it, or may not have. */
export type SendTrouble = { run: string; marker: string; at: number; word: SendWord; outcome: Extract<SendOutcome, 'left' | 'differs' | 'unconfirmed'> }

/**
 * A run whose auto-continue toggle is on, as the Board shows it. `blocked: 'draft'`: a send is due, and half-typed text
 * in the terminal holds it. `'no sender'`: this server sends nothing by itself, now or at all.
 */
export type AutoToggleView = { repoId: string; blocked?: 'draft' | 'no sender' } & Pick<AutoToggle, 'run' | 'lastKey' | 'answeredKeys'>

export type Board = {
  generatedAt: number
  gh: GhStatus
  ghCheckedAt?: number
  /** Set on every build where the config file exists but can't be read; the last repo list is still used. */
  configError?: 'config unreadable'
  repos: BoardRepo[]
  /** The action log, newest first, at most 50. */
  actions?: ActionEntry[]
  /** The runs whose auto-continue toggle is on. Missing means all off. */
  autoContinue?: AutoToggleView[]
  /** OPENAFLOW_TRANSCRIPT_DAYS: agents come only from transcripts written in this many days. Missing on older Boards (read as 30). */
  transcriptDays?: number
  /** The workflow bundled with the app. Missing when the app has no bundle. */
  workflow?: { source: 'claude-pod'; version: string }
  /**
   * Set when the run store isn't as the user left it. `replaced`: it was damaged, so a new one was started, and `file` is
   * the path of the old one. `unavailable`: runs aren't saved now. Missing: all is well.
   */
  runStore?: { state: 'replaced'; file: string } | { state: 'unavailable' }
  /** The archived runs of all repos, also removed ones, newest first. Missing: the server has no run store. */
  archive?: ArchivedRun[]
}
