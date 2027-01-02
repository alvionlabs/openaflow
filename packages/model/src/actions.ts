// Board actions: the shapes the merge routes send and the action log keeps. Types only;
// times are epoch ms. The shapes are the sprint's shared contract (.openaflow/workflows/claude-pod/state/sprints/archive/merge-actions.md).

import type { PrStatus } from './board.ts'
import type { SendWord } from './send.ts'

/** A fresh read of a waiting PR, shown before you confirm a merge. */
export type MergePreview = {
  number: number
  url: string
  title: string
  headSha: string
  state: PrStatus['state']
  checks: PrStatus['checks']
  mergeable: 'mergeable' | 'conflicting' | 'unknown'
  mergeState: string
  /** Only on an open draft: GitHub merges none. */
  isDraft?: true
}

export type MergeOutcome = 'merged' | 'queued' | 'auto-merge' | 'stale' | 'failed' | 'unconfirmed'

/** `merged` only ever comes from re-reading the PR after the merge call. */
export type MergeResult = { outcome: MergeOutcome; number: number; message?: string; headSha?: string; logged: boolean }

export type AnswerOutcome = 'answered' | 'changed' | 'failed'

/** What the answer route sends back. */
export type AnswerResult = { outcome: AnswerOutcome; message?: string; logged: boolean }

/** Close or Keep: the entry's `**Resolution:** pending` rewritten (`closed`, `kept`), or why not. */
export type ResolveOutcome = 'closed' | 'kept' | 'changed' | 'failed'

/** What the resolve route sends back. */
export type ResolveResult = { outcome: ResolveOutcome; message?: string; logged: boolean }

/** An old log's `resume` entry: a word sent with `claude -p --resume`. Only read now: a `send` entry took its place. */
export type ResumeOutcome = 'started' | 'failed'

/**
 * What came of one send into a live session. `sent`: Claude received exactly the word. `blocked`: nothing was typed.
 * `left`: the word is in the input box, with no Enter. `differs`: Claude received another text, or a line that was cut.
 * `unconfirmed`: no prompt line came.
 */
export type SendOutcome = 'sent' | 'blocked' | 'left' | 'differs' | 'unconfirmed'

/** Why a send was blocked: the first check that failed, in this order. `typing`: an automatic send only. */
export type SendBlock = 'unavailable' | 'closed' | 'asks' | 'busy' | 'changed' | 'draft' | 'typing'

/** What the send route sends back. `reason` only with `blocked`. */
export type SendResult = { outcome: SendOutcome; reason?: SendBlock; logged: boolean }

export type RemoveRepoOutcome = 'removed' | 'failed'

/** What the remove-repo route sends back on success: the path taken out of the board's config. */
export type RemoveRepoResult = { outcome: 'removed'; path: string; logged: boolean }

/** An old log's `forget-run` entry: a port claim file that the user deleted. Only read now. */
export type ForgetRunOutcome = 'removed' | 'failed'

export type NewSessionOutcome = 'started' | 'failed'

/**
 * What the new-session route sends back on success. `typeYourself`: the line to type in the terminal yourself.
 * `run`: the id of the saved run it made; missing when the server saved none.
 */
export type NewSessionResult = { outcome: 'started'; marker: string; logged: boolean; typeYourself?: string; run?: string }

/** An old log's `dismiss-session` entry: a session's record that the user deleted. Only read now. */
export type DismissSessionOutcome = 'dismissed' | 'failed'

export type ResumeSessionOutcome = 'started' | 'failed'

/** What the resume-session route sends back on success: the new session's marker. */
export type ResumeSessionResult = { outcome: 'started'; marker: string; logged: boolean }

/** What the rename-run route sends back on success: the name as it was saved. It writes no action log line. */
export type RenameRunResult = { outcome: 'renamed'; name: string }

export type ArchiveRunOutcome = 'archived' | 'failed'

/** What the archive-run route sends back on success. A repeat answers the same, and changes nothing. */
export type ArchiveRunResult = { outcome: 'archived'; logged: boolean }

export type RestoreRunOutcome = 'restored' | 'failed'

/** What the restore-run route sends back on success. A repeat answers the same, and changes nothing. */
export type RestoreRunResult = { outcome: 'restored'; logged: boolean }

/**
 * Why a session can't end without asking the user: Claude works or asks, a
 * background command still runs, text may be in the input box and not sent, or
 * the app can't tell.
 */
export type SessionWhy = 'works' | 'command' | 'asks' | 'text' | 'unknown'

export type SetupWorkflowOutcome = 'created' | 'failed'

/** What the setup-workflow route sends back on success: the repo's `.openaflow/` was created. */
export type SetupWorkflowResult = { outcome: 'created'; logged: boolean }

export type UseWorkflowVersionOutcome = 'updated' | 'failed'

/** What the use-workflow-version route sends back on success: the workflow's `version` now is the bundled one. */
export type UseWorkflowVersionResult = { outcome: 'updated'; logged: boolean }

/**
 * One logged action. A merge's `target` is `PR #N`; an answer's is the queue entry's
 * `<date> · <TYPE> · <from → to>`, never the answer text or the body; a resolve's (Close or Keep) the same. An old resume's is
 * `<run> · <word>`; `auto` marks one the automatic check sent, a send's too. A remove-repo's is the repo's path, and its `message` names the port claims that went, or that couldn't be deleted.
 * A send's is `<run> · <text>`, the app's own text and never the one Claude received; its `message` is a block's reason.
 * An old forget-run's is `<run> · port base <N>`.
 * An archive-run's and a restore-run's is `<ref, or the kind of a run with none> · <first 8 of the run's id>`, never its name.
 * A new-session's and an old dismiss-session's is `<skill command or plain> · <marker first 8>`, never the text.
 * A resume-session's is the same, with the new session's marker.
 * A setup-workflow's is `.openaflow/workflows/claude-pod · <bundled version>`. A use-workflow-version's is
 * `.openaflow/workflows/<name> · <old version> → <bundled version>`.
 */
export type ActionEntry = { at: number; repoId: string; repo: string; target: string; message?: string } & (
  | { action: 'merge'; result: MergeOutcome }
  | { action: 'answer'; result: AnswerOutcome }
  | { action: 'resolve'; result: ResolveOutcome }
  | { action: 'resume'; result: ResumeOutcome; reply: 'continue' | 'go'; auto: boolean }
  | { action: 'send'; result: SendOutcome; word: SendWord; auto: boolean }
  | { action: 'remove-repo'; result: RemoveRepoOutcome }
  | { action: 'forget-run'; result: ForgetRunOutcome }
  | { action: 'archive-run'; result: ArchiveRunOutcome }
  | { action: 'restore-run'; result: RestoreRunOutcome }
  | { action: 'new-session'; result: NewSessionOutcome }
  | { action: 'dismiss-session'; result: DismissSessionOutcome }
  | { action: 'resume-session'; result: ResumeSessionOutcome }
  | { action: 'setup-workflow'; result: SetupWorkflowOutcome }
  | { action: 'use-workflow-version'; result: UseWorkflowVersionOutcome }
)

/** An entry before the log stamps its time. Omit spreads over the union, so `action` and `result` stay paired. */
export type NewActionEntry = ActionEntry extends infer E ? (E extends ActionEntry ? Omit<E, 'at'> : never) : never
