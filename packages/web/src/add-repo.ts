// Adding a repo: the error word as a sentence, and the lines the Add repo flow shows. The POST is in
// add-repo-client.ts; the Add repo flow (screens/runs/repo-actions/add-repo-flow.ts) drives them.

import { NEED_RELOAD, RELOAD, RESTARTED } from './actions-client.ts'

/**
 * `openaflow` and `podDocs`: the 201's fields, each set only when the server sent a boolean (false: the repo has no
 * `.openaflow/`, or no `pod-docs/`).
 */
export type AddResult = { status: number; error?: string; openaflow?: boolean; podDocs?: boolean }

// Short and warm, with no period at the end (DESIGN.md, "Forms and errors"). Remove repo and Archive use the last two too.
export const ADD_ALREADY = 'This repo is already here'
export const ADD_BAD_PATH = "That path doesn't look right"
export const TRY_AGAIN = 'Something went wrong. Please try again'
/** A stale or missing token: the failed action's short line (actions-client.ts). */
export { RELOAD }

/** What the dialog says after a refused add. `pathError`: the same path would fail again, so Add waits for a change. */
export type AddError = { message: string; pathError: boolean }

const BAD_PATH = new Set(['not absolute', 'not a local path', 'not a directory'])

/**
 * Three messages, by what you can do next: change the path, reload, or try again. The exact cause goes to the
 * console, so a bug report can still name it.
 */
export function addError(r: AddResult): AddError {
  const word = r.error?.trim()
  if (word === 'already registered') return { message: ADD_ALREADY, pathError: true }
  if (word !== undefined && BAD_PATH.has(word)) return { message: ADD_BAD_PATH, pathError: true }
  if (word === RESTARTED || word === NEED_RELOAD) return { message: RELOAD, pathError: false }
  console.warn(`openaflow: add repo failed (HTTP ${r.status}${word ? `: ${word}` : ''})`)
  return { message: TRY_AGAIN, pathError: false }
}

// The setup step's lines (the server's words are in routes: `setup-workflow`). Same style as above.
export const SETUP_ALREADY = 'This repo already has a .openaflow file or folder'
export const SETUP_MISSING = "The app has no workflow to set up. Please reinstall it"
export const SETUP_BUSY = 'Setup is already running. Please wait'
export const SETUP_FAILED = 'Setup failed. Please try again'
/** After Add repo set a repo up with no question. */
export const CREATED_LINE = 'Created .openaflow/workflows/claude-pod/'
/** Under a setup question for a repo with `pod-docs/` (Add repo's confirm, New session's offer): setup hides those runs. */
export const PODDOCS_WARNING = 'Its pod-docs/ runs will no longer show on the board.'

/**
 * The line for a failed `setup-workflow` (the action client's message): the server's word, in plain words. A stale
 * token keeps the reload line; anything else reads as try again. The exact cause goes to the console.
 */
export function setupError(message: string): string {
  const word = message.trim()
  if (word === 'already set up') return SETUP_ALREADY
  if (word === 'workflow missing') return SETUP_MISSING
  if (word === 'setup in progress') return SETUP_BUSY
  if (word.startsWith('setup failed')) {
    console.warn(`openaflow: setup failed (${word})`)
    return SETUP_FAILED
  }
  if (word === RELOAD) return RELOAD
  console.warn(`openaflow: setup failed (${word})`)
  return TRY_AGAIN
}
