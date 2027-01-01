// Remove a repo from the board: the header's or a repo row's ⋯ item opens the shared confirm dialog.
// A pure reducer (idle → confirm → removing → idle on success, or → error; cancel → idle) and a
// small driver that sends the request. Every reply carries the number of the request it answers,
// so a reply that arrives after a cancel or another open is dropped.

import { oneOffKind, refOf, runName, type BoardRepo, type Claim, type RemoveRepoResult, type RunSummary } from '@openaflow/model'
import { NEED_RELOAD, postAction, RESTARTED, type ActionReply } from '../../../actions-client.ts'
import { RELOAD, TRY_AGAIN } from '../../../add-repo.ts'
import type { ConfirmDialogProps } from '../../../components/ConfirmDialog.tsx'
import { hashFor } from '../../../selection.ts'

/** A port claim in the dialog. `name`: its run's. */
export type ClaimRow = { portBase: number; name: string }

/**
 * The repo to remove. `isRegistered`: the config has it, and not only port claims. `goes`: the claims of runs that are over,
 * which go with it. `stays`: those that a run may still hold. One keeps the repo on the board. `unread`: the app can't read the
 * repo's docs, so it can't tell which runs are over. `runs`: how many
 * sidebar runs are its own. `returnTo`: the id of the ⋯ button that gets focus back when the dialog closes.
 */
export type RemoveTarget = { repoId: string; name: string; path: string; isRegistered: boolean; goes: ClaimRow[]; stays: ClaimRow[]; unread?: true; runs: number; returnTo: string }

/** What the shared confirm dialog shows: all of `ConfirmDialog`'s props but its two handlers. */
export type ConfirmDialogView = Omit<ConfirmDialogProps, 'onConfirm' | 'onCancel'>

/** The ⋯ menus' item. The confirm names the repo. */
export const REMOVE_ITEM = 'Remove repo'

/** The id of the ⋯ button on a repo's row in the sidebar. */
export const moreButtonId = (repo: Pick<BoardRepo, 'path'>) => `repo-more-${repo.path}`
export type Post = <T>(path: string, body: object) => Promise<ActionReply<T>>

export type RemoveState =
  | { kind: 'idle'; seq: number }
  | { kind: 'confirm'; seq: number; target: RemoveTarget }
  | { kind: 'removing'; seq: number; target: RemoveTarget; after?: string | undefined }
  | { kind: 'error'; seq: number; target: RemoveTarget; message: string }

export type RemoveEvent =
  | { type: 'open'; target: RemoveTarget }
  | { type: 'remove'; after?: string | undefined }
  | { type: 'removed'; seq: number; reply: ActionReply<RemoveRepoResult> }
  | { type: 'cancel' }

export const INITIAL: RemoveState = { kind: 'idle', seq: 0 }

export function reduce(s: RemoveState, e: RemoveEvent): RemoveState {
  switch (e.type) {
    case 'open':
      return s.kind === 'removing' ? s : { kind: 'confirm', seq: s.seq, target: e.target }
    case 'remove':
      return s.kind === 'confirm' || s.kind === 'error' ? { kind: 'removing', seq: s.seq + 1, target: s.target, after: e.after } : s
    case 'removed':
      if (s.kind !== 'removing' || e.seq !== s.seq) return s
      return e.reply.ok ? { kind: 'idle', seq: s.seq } : { kind: 'error', seq: s.seq, target: s.target, message: e.reply.message }
    case 'cancel':
      return s.kind === 'idle' || s.kind === 'removing' ? s : { kind: 'idle', seq: s.seq }
  }
}

export type RemoveFlow = {
  state(): RemoveState
  open(target: RemoveTarget): void
  /** `after`: the hash to go to once removed, planned now from the runs and the selection (`hashAfterRemove`). */
  remove(after?: string): void
  /** Cancel, Escape, or a backdrop press; nothing while the remove runs. */
  cancel(): void
}

/**
 * Runs the reducer, sends `remove-repo` as it moves to removing, and calls `onRemoved` after a removal with
 * the hash planned at Remove: by then the new Board may already have moved the selection.
 */
export function createRemoveFlow(
  onChange: (s: RemoveState) => void,
  onRemoved: (target: RemoveTarget, after: string | undefined) => void,
  post: Post = (path, body) => postAction(path, body),
): RemoveFlow {
  let state = INITIAL
  const dispatch = (e: RemoveEvent) => {
    const prev = state
    state = reduce(state, e)
    if (state === prev) return
    onChange(state)
    if (prev.kind === 'removing' && state.kind === 'idle') onRemoved(prev.target, prev.after)
    if (state.kind === 'error' && e.type === 'removed' && !e.reply.ok) warnUnknown('remove repo', REMOVE_ERRORS, e.reply)
    const s = state
    if (s.kind === 'removing') {
      const { repoId, path, goes, stays } = s.target
      const claims = { claims: goes.map((c) => c.portBase), kept: stays.map((c) => c.portBase) }
      void post<RemoveRepoResult>('remove-repo', { repoId, path, ...claims }).then((reply) => dispatch({ type: 'removed', seq: s.seq, reply }))
    }
  }
  return {
    state: () => state,
    open: (target) => dispatch({ type: 'open', target }),
    remove: (after) => dispatch({ type: 'remove', after }),
    cancel: () => dispatch({ type: 'cancel' }),
  }
}


/**
 * The Board repo a run belongs to. Board ids are unique; if two repos ever share one, the run's
 * repo name picks between them.
 */
export function repoOfRun(repos: BoardRepo[], run: RunSummary | undefined): BoardRepo | undefined {
  if (!run) return undefined
  const withId = repos.filter((r) => r.id === run.repoId)
  return withId.length > 1 ? (withId.find((r) => r.name === run.repo) ?? withId[0]) : withId[0]
}

/**
 * What Remove acts on, or, as a safety check, undefined for a repo whose id another Board repo shares (the page couldn't
 * tell them apart).
 */
export function removeTarget(
  repo: BoardRepo | undefined,
  ctx: { repos: BoardRepo[]; runs: RunSummary[]; returnTo: string },
): RemoveTarget | undefined {
  if (!repo) return undefined
  if (ctx.repos.filter((r) => r.id === repo.id).length > 1) return undefined
  const runs = ctx.runs.filter((r) => isRunOf(r, repo.id, repo.name)).length
  const rows = (claims: Claim[]) => claims.map((c) => ({ portBase: c.portBase, name: claimName(repo, c, ctx.runs) }))
  const [goes, stays] = [rows(repo.claims.filter((c) => c.leftover)), rows(repo.claims.filter((c) => !c.leftover))]
  return { repoId: repo.id, name: repo.name, path: repo.path, isRegistered: repo.source !== 'claim', goes, stays, ...(repo.claims.some((c) => c.unread) ? { unread: true as const } : {}), runs, returnTo: ctx.returnTo }
}

/** The name of a claim's run: as the sidebar has it, else from its plan or its slug. */
function claimName(repo: BoardRepo, { plan }: Claim, runs: RunSummary[]): string {
  const listed = runs.find((r) => isRunOf(r, repo.id, repo.name) && r.plan === refOf(repo, plan))
  const isOneOff = oneOffKind(plan) !== undefined && !repo.model.plans.some((p) => p.slug === plan)
  return runName(listed ?? { repoId: repo.id, repo: repo.name, plan, where: '', state: 'idle', ...(isOneOff ? { fix: plan.slice(plan.indexOf('-') + 1) } : {}) }, repo)
}

/** Whether a run is this repo's: its id and, as a safety check, its name. */
const isRunOf = (run: RunSummary, repoId: string, name: string) => run.repoId === repoId && run.repo === name

const DETAIL = 'The board stops watching this folder. No files change.'
const DETAIL_CLAIMS = 'The board stops watching this folder. No files in it change.'
const ONLY_CLAIMS = 'This repo is here only because of the port claims of its runs. No files in the folder change.'

/** Why the repo stays. The app can't see a pod run in another terminal, so it says `may`. */
function staysNote(stays: ClaimRow[], unread: boolean): string {
  const [first, ...more] = stays
  const rows = stays.map((c) => `"${c.name}" (port ${c.portBase})`)
  const names = [rows.slice(0, -1).join(', '), rows.at(-1)].filter(Boolean).join(' and ')
  if (unread) return `The app can't read the pod docs of this repo, so it can't tell if ${names} ${stays.length === 1 ? 'is' : 'are'} over. This repo stays in the sidebar.`
  if (first && more.length === 0) return `"${first.name}" may still use port ${first.portBase}, so this repo stays in the sidebar until that run is over.`
  return `${names} may still use their ports, so this repo stays in the sidebar until those runs are over.`
}

/** The remove-repo route's words. Short and warm, with no period at the end (DESIGN.md, "Forms and errors"). */
export const REMOVE_ERRORS: ReadonlyMap<string, string> = new Map([
  ['not registered', 'This repo is already gone'],
  ['not on the board', 'This repo is already gone'],
  ['config unreadable', "Can't read config.json. Please fix it and try again"],
  ['config unwritable', "Couldn't save that. Please try again"],
  ['ambiguous repo', 'Two repos share this id, so nothing changed'],
  ['claims changed', 'Its port claims changed just now. Please cancel and try again'],
  ['claims unwritable', "Couldn't delete a port claim. Please cancel and try again"],
])

/**
 * A refusal's text: the route word's own, the reload text for a dead or missing token, or else the try-again text.
 * No raw server word reaches the screen.
 */
export function refusalText(errors: ReadonlyMap<string, string>, word: string): string {
  if (word === RESTARTED || word === NEED_RELOAD) return RELOAD
  return errors.get(word) ?? TRY_AGAIN
}

/** For the try-again text only: the exact cause goes to the console, once per reply, so a bug report can name it. */
export function warnUnknown(action: string, errors: ReadonlyMap<string, string>, reply: { status: number; message: string }): void {
  if (refusalText(errors, reply.message) !== TRY_AGAIN) return
  console.warn(`openaflow: ${action} failed (HTTP ${reply.status}: ${reply.message})`)
}

/** The dialog's words and state; undefined while closed. The path tells apart two repos with one name. */
export function confirmView(s: RemoveState): ConfirmDialogView | undefined {
  if (s.kind === 'idle') return undefined
  const { name, path, isRegistered, goes, stays, unread } = s.target
  const canRemove = isRegistered || goes.length > 0
  const v: ConfirmDialogView = {
    heading: canRemove ? `Remove ${name}?` : `${name} can't be removed yet`,
    detail: !isRegistered ? ONLY_CLAIMS : goes.length > 0 ? DETAIL_CLAIMS : DETAIL,
    details: [{ label: 'Folder', value: path }, ...goes.map((c) => ({ label: `Old port claim ${c.portBase}`, value: c.name }))],
    ...(canRemove ? { confirmLabel: 'Remove' } : {}),
    busy: s.kind === 'removing',
    returnFocusTo: s.target.returnTo,
  }
  const notes = [
    ...(goes.length > 0 ? [`${goes.length === 1 ? 'The old port claim is' : 'The old port claims are'} deleted too.`] : []),
    ...(stays.length > 0 ? [staysNote(stays, unread === true)] : []),
  ]
  if (notes.length > 0) v.notes = notes
  if (s.kind === 'removing') v.status = 'Removing…'
  if (s.kind === 'error') v.error = refusalText(REMOVE_ERRORS, s.message)
  return v
}

/**
 * Where the page goes after a removal: the next run of another repo after the selected one, else the
 * nearest one before it; `''` when no run is left (the empty state); undefined to stay, when a claim
 * keeps the repo on the board or the open run is another repo's (a remove from the sidebar).
 */
export function hashAfterRemove(runs: RunSummary[], selected: RunSummary | undefined, target: RemoveTarget): string | undefined {
  if (target.stays.length > 0) return undefined
  if (selected && !isRunOf(selected, target.repoId, target.name)) return undefined
  const at = selected ? runs.indexOf(selected) : -1
  // A run whose repo shares the id but not the name is a sibling repo's, and stays.
  const others = (list: RunSummary[]) => list.filter((r) => !isRunOf(r, target.repoId, target.name))
  const next = others(runs.slice(at + 1))[0] ?? others(runs.slice(0, Math.max(at, 0))).at(-1)
  return next ? hashFor(next) : ''
}


/**
 * Where the page goes when the remove succeeds: the hash planned at Remove, but only while the page still
 * shows the removed repo's run, the planned run (the new Board came first), or no run. A run the user
 * opened during the request stays.
 */
export function navigateAfterRemove(selected: RunSummary | undefined, target: RemoveTarget, after: string | undefined): string | undefined {
  if (after === undefined) return undefined
  if (!selected || isRunOf(selected, target.repoId, target.name) || hashFor(selected) === after) return after
  return undefined
}
