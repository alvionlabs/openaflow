// Archive this run by hand, from the header's ⋯ or the stop bar (sprint run-end §4 and §6): one press posts `archive-run`.
// When the server answers that a session of the run is at work, a dialog says why and asks first. A pure reducer (idle →
// posting → idle, or → asks → ending → idle), a small driver that sends the request, and the short message after it.

import type { RunSummary, SessionWhy } from '@openaflow/model'
import { UNREACHABLE } from '../../../actions-client.ts'
import { hashFor } from '../../../selection.ts'
import { postArchive, type ArchiveBody, type ArchiveReply } from '../terminal/archive-client.ts'
import { refusalText, warnUnknown, type ConfirmDialogView } from './remove-flow.ts'

/** The ⋯ menu's item. */
export const ARCHIVE_ITEM = 'Archive this run'

/** `from`: where a refusal shows. `returnTo`: the id of the button that gets the focus back when the dialog closes. */
export type ArchiveTarget = { repoId: string; id: string; name: string; from: 'menu' | 'bar'; returnTo: string }

/** `after`: the hash to go to once archived, planned at the press (`hashAfterArchive`). */
export type ArchiveState =
  | { kind: 'idle'; failed?: { target: ArchiveTarget; message: string } }
  | { kind: 'posting'; target: ArchiveTarget; after: string | undefined }
  | { kind: 'asks'; target: ArchiveTarget; why: SessionWhy; message?: string }
  | { kind: 'ending'; target: ArchiveTarget; why: SessionWhy; after: string | undefined }

export type ArchiveEvent =
  | { type: 'archive'; target: ArchiveTarget; after: string | undefined }
  | { type: 'confirm'; after: string | undefined }
  | { type: 'answered'; reply: ArchiveReply }
  | { type: 'cancel' }

export const INITIAL: ArchiveState = { kind: 'idle' }

/** One request is out at most, and only its answer ends `posting` and `ending`. */
export function reduce(s: ArchiveState, e: ArchiveEvent): ArchiveState {
  switch (e.type) {
    case 'archive':
      return s.kind === 'idle' ? { kind: 'posting', target: e.target, after: e.after } : s
    case 'confirm':
      return s.kind === 'asks' ? { kind: 'ending', target: s.target, why: s.why, after: e.after } : s
    case 'answered':
      if (s.kind !== 'posting' && s.kind !== 'ending') return s
      if (e.reply.ok) return INITIAL
      if (s.kind === 'ending') return { kind: 'asks', target: s.target, why: s.why, message: e.reply.message }
      if (e.reply.message === 'session at work') return { kind: 'asks', target: s.target, why: e.reply.why ?? 'unknown' }
      return { kind: 'idle', failed: { target: s.target, message: e.reply.message } }
    case 'cancel':
      return s.kind === 'asks' || (s.kind === 'idle' && s.failed) ? INITIAL : s
  }
}

export type ArchiveFlow = {
  state(): ArchiveState
  /** Posts once. A press while another request is out does nothing. */
  archive(target: ArchiveTarget, after: string | undefined): void
  /** End the session and archive. */
  confirm(after: string | undefined): void
  /** Closes the dialog, or a failure that shows. A request that is out goes on. */
  cancel(): void
}

/** Runs the reducer, sends `archive-run`, and calls `onArchived` after a success. */
export function createArchiveFlow(
  onChange: (s: ArchiveState) => void,
  onArchived: (target: ArchiveTarget, after: string | undefined) => void,
  post: (body: ArchiveBody) => Promise<ArchiveReply> = postArchive,
): ArchiveFlow {
  let state = INITIAL
  const dispatch = (e: ArchiveEvent) => {
    const prev = state
    state = reduce(state, e)
    if (state === prev) return
    onChange(state)
    if (e.type === 'answered') {
      if (e.reply.ok && 'after' in prev) onArchived(prev.target, prev.after)
      if (!e.reply.ok && e.reply.message !== 'session at work') warnUnknown('archive run', ARCHIVE_ERRORS, e.reply)
    }
    if (state.kind === 'posting' || state.kind === 'ending') {
      const { repoId, id } = state.target
      void post({ repoId, id, by: 'user', ...(state.kind === 'ending' ? { end: true } : {}) }).then((reply) => dispatch({ type: 'answered', reply }))
    }
  }
  return {
    state: () => state,
    archive: (target, after) => dispatch({ type: 'archive', target, after }),
    confirm: (after) => dispatch({ type: 'confirm', after }),
    cancel: () => dispatch({ type: 'cancel' }),
  }
}

/** The archive-run route's words. Short and warm, with no period at the end (DESIGN.md, "Forms and errors"). */
export const ARCHIVE_ERRORS: ReadonlyMap<string, string> = new Map([
  ['bad request', "Something's off. Please reload and try again"],
  ['not a run', "This run isn't in the sidebar anymore"],
  ['no run store', "The app can't save runs right now, so this run stays"],
  ['not saved', "Couldn't archive it. Please try again"],
  [UNREACHABLE, "Can't reach the board. Please try again"],
])

/** What a failed Archive says, where it was pressed: under the stop bar, or in the corner for the menu. The dialog has its own. */
export const archiveFailure = (s: ArchiveState, from: ArchiveTarget['from']): string | undefined =>
  s.kind === 'idle' && s.failed?.target.from === from ? refusalText(ARCHIVE_ERRORS, s.failed.message) : undefined

const WHY: Record<SessionWhy, string> = {
  works: 'Claude still works in this run.',
  command: 'A background command still runs in this run.',
  asks: 'Claude asks you something in this run.',
  text: "The terminal may have text that you didn't send, and it goes away with the session.",
  unknown: "The app can't tell what Claude does in this run right now.",
}

/** The dialog's words and state; undefined while it is closed. */
export function archiveView(s: ArchiveState): ConfirmDialogView | undefined {
  if (s.kind !== 'asks' && s.kind !== 'ending') return undefined
  return {
    heading: `Archive "${s.target.name}"?`,
    detail: `${WHY[s.why]} If you archive the run now, its Claude session ends. The run moves to the Archive, and nothing is deleted.`,
    confirmLabel: 'End the session and archive',
    busy: s.kind === 'ending',
    returnFocusTo: s.target.returnTo,
    ...(s.kind === 'ending' ? { status: 'Archiving…' } : {}),
    ...(s.kind === 'asks' && s.message !== undefined ? { error: refusalText(ARCHIVE_ERRORS, s.message) } : {}),
  }
}

const isTarget = (run: RunSummary, t: Pick<ArchiveTarget, 'id'>) => run.id === t.id || run.was?.includes(t.id) === true

/**
 * Where the page goes once the run is archived: the next run in the sidebar, else the one before it, else the page of its
 * repo. Undefined to stay, when the open run is another one.
 */
export function hashAfterArchive(runs: RunSummary[], selected: RunSummary | undefined, target: Pick<ArchiveTarget, 'id' | 'repoId'>): string | undefined {
  if (!selected || !isTarget(selected, target)) return undefined
  const at = runs.indexOf(selected)
  const others = (list: RunSummary[]) => list.filter((r) => !isTarget(r, target))
  const next = others(runs.slice(at + 1))[0] ?? others(runs.slice(0, Math.max(at, 0))).at(-1)
  return hashFor(next ?? { repoId: target.repoId })
}

/** Where the page goes when the answer comes: the planned hash, while the page shows the archived run, the planned one, or none. */
export function navigateAfterArchive(selected: RunSummary | undefined, target: Pick<ArchiveTarget, 'id'>, after: string | undefined): string | undefined {
  if (after === undefined) return undefined
  return !selected || isTarget(selected, target) || hashFor(selected) === after ? after : undefined
}

/** The message after Archive by hand: which run moved. */
export type Moved = { id: string; name: string }
/** How long the message stays. */
export const MESSAGE_MS = 8_000

export type MovedMessage = {
  /** Shows the message, in place of the one before it. */
  show(moved: Moved): void
  /** The pointer or the focus came on the message, or left it. It never ends while one of them is there. */
  hold(by: 'pointer' | 'focus', on: boolean): void
  close(): void
}

export function createMovedMessage(onChange: (m: Moved | undefined) => void, ms = MESSAGE_MS): MovedMessage {
  const held = new Set<'pointer' | 'focus'>()
  let isShown = false
  let timer: ReturnType<typeof setTimeout> | undefined
  const close = () => {
    clearTimeout(timer)
    // A message that is gone hears no pointer leave.
    held.clear()
    isShown = false
    onChange(undefined)
  }
  const wait = () => {
    clearTimeout(timer)
    if (isShown && held.size === 0) timer = setTimeout(close, ms)
  }
  return {
    show(moved) {
      isShown = true
      onChange(moved)
      wait()
    },
    hold(by, on) {
      if (on) held.add(by)
      else held.delete(by)
      wait()
    },
    close,
  }
}
