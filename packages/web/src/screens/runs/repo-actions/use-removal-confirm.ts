import { useEffect, useMemo, useRef, useState } from 'react'
import type { RunSummary } from '@openaflow/model'
import { returnFocus } from '../../../components/dialog-focus.ts'
import { moveAfterRemoval } from '../../../selection.ts'
import { MENU_TRIGGER_ID } from '../header/HeaderMenu.tsx'
import {
  INITIAL as ARCHIVE_IDLE,
  archiveFailure,
  archiveView,
  createArchiveFlow,
  createMovedMessage,
  hashAfterArchive,
  navigateAfterArchive,
  type ArchiveState,
  type ArchiveTarget,
  type Moved,
  type MovedMessage,
} from './archive-flow.ts'
import {
  INITIAL as REMOVE_IDLE,
  confirmView as removeView,
  createRemoveFlow,
  hashAfterRemove,
  navigateAfterRemove,
  type ConfirmDialogView,
  type RemoveState,
  type RemoveTarget,
} from './remove-flow.ts'

type Page = {
  runs: RunSummary[]
  selected: RunSummary | undefined
  /** The open run's key on the page (`useRunKey`): another one closes the dialog. */
  runKey: string
  /** The settings page, the New session page, or the Archive is open: a removal doesn't move the page off it. */
  showsNoRun: boolean
  /** Sets the run the page falls back to while a removal is in flight; undefined clears it. */
  planFallback?: ((hash: string | undefined) => void) | undefined
  navigate?: ((hash: string) => void) | undefined
  /** After Archive, once the page moved: the button that was pressed left with its run. */
  onArchived: () => void
}

export type RemovalConfirm = {
  openRemove: (target: RemoveTarget) => void
  /** Archive this run, from the header's ⋯ or the stop bar. */
  archive: {
    press: (target: ArchiveTarget) => void
    /** Its request is out. */
    busy: boolean
    /** Why the last press on that place failed. */
    failure: (from: ArchiveTarget['from']) => string | undefined
    clearFailure: () => void
    /** The run that the last press moved, while the message about it shows. */
    moved: Moved | undefined
    message: MovedMessage
  }
  /** What the open confirm dialog shows and does; undefined while none is open. */
  dialog: { key: string; view: ConfirmDialogView; onConfirm: () => void; onCancel: () => void } | undefined
}

/**
 * Remove repo and Archive this run on the page: the two flows (remove-flow.ts, archive-flow.ts), the one confirm dialog
 * they share, where the page goes after them, the message after Archive, and where focus goes when the dialog closes.
 */
export function useRemovalConfirm({ runs, selected, runKey, showsNoRun, planFallback, navigate, onArchived }: Page): RemovalConfirm {
  const latest = useRef({ planFallback, navigate, onArchived, selected, showsNoRun })
  latest.current = { planFallback, navigate, onArchived, selected, showsNoRun }

  // Remove repo, from the header's ⋯ or a repo row's ⋯. After a removal the page moves on when the open run's repo left.
  const [removeState, setRemoveState] = useState<RemoveState>(REMOVE_IDLE)
  const removeFlow = useMemo(
    () =>
      createRemoveFlow(setRemoveState, (target, after) => {
        // `after` was planned when Remove was pressed: the new Board may have reached the page first, and
        // the user may have opened another run meanwhile, which stays.
        const go = moveAfterRemoval(navigateAfterRemove(latest.current.selected, target, after), latest.current.showsNoRun)
        if (go !== undefined) latest.current.navigate?.(go)
        latest.current.planFallback?.(undefined)
      }),
    [],
  )
  useEffect(() => removeFlow.cancel(), [runKey, removeFlow])
  // A failed or cancelled remove leaves no fallback behind.
  useEffect(() => {
    if (removeState.kind !== 'removing') latest.current.planFallback?.(undefined)
  }, [removeState.kind])
  /** Remove pressed: plan where the page goes from the runs and the selection now, before the Board changes. */
  const pressRemove = () => {
    if (removeState.kind !== 'confirm' && removeState.kind !== 'error') return
    const after = hashAfterRemove(runs, selected, removeState.target)
    planFallback?.(after)
    removeFlow.remove(after)
  }

  // Archive this run, from the header's ⋯ or the stop bar.
  const [archiveState, setArchiveState] = useState<ArchiveState>(ARCHIVE_IDLE)
  const [moved, setMoved] = useState<Moved>()
  const message = useMemo(() => createMovedMessage(setMoved), [])
  // The file viewer takes this screen's place: an answer that comes then moves no page.
  const isHere = useRef(false)
  useEffect(() => {
    isHere.current = true
    return () => {
      isHere.current = false
      message.close()
    }
  }, [message])
  const archiveFlow = useMemo(
    () =>
      createArchiveFlow(setArchiveState, (target, after) => {
        if (isHere.current) {
          const go = moveAfterRemoval(navigateAfterArchive(latest.current.selected, target, after), latest.current.showsNoRun)
          if (go !== undefined) latest.current.navigate?.(go)
          message.show({ id: target.id, name: target.name })
          latest.current.onArchived()
        }
        latest.current.planFallback?.(undefined)
      }),
    [message],
  )
  // Another run closes the dialog and the failure of the last one. A request that is out goes on.
  useEffect(() => archiveFlow.cancel(), [runKey, archiveFlow])
  const isArchiving = archiveState.kind === 'posting' || archiveState.kind === 'ending'
  useEffect(() => {
    if (!isArchiving) latest.current.planFallback?.(undefined)
  }, [isArchiving])
  const pressArchive = (target: ArchiveTarget) => {
    if (isArchiving) return
    const after = hashAfterArchive(runs, selected, target)
    planFallback?.(after)
    message.close()
    archiveFlow.archive(target, after)
  }
  const confirmArchive = () => {
    if (archiveState.kind !== 'asks') return
    const after = hashAfterArchive(runs, selected, archiveState.target)
    planFallback?.(after)
    archiveFlow.confirm(after)
  }

  // One confirm dialog on the screen: at most one of the two is open, since the dialog makes the page inert.
  const removing = removeView(removeState)
  const archiving = archiveView(archiveState)
  const dialog = removing
    ? { key: 'remove', view: removing, onConfirm: pressRemove, onCancel: () => removeFlow.cancel() }
    : archiving
      ? { key: 'archive', view: archiving, onConfirm: confirmArchive, onCancel: () => archiveFlow.cancel() }
      : undefined
  // The dialog sends focus to its ⋯ button; when that left with its card, focus falls to the header's ⋯.
  const dialogOpen = dialog !== undefined
  const wasOpen = useRef(false)
  useEffect(() => {
    if (wasOpen.current && !dialogOpen) setTimeout(() => returnFocus(MENU_TRIGGER_ID, document), 0)
    wasOpen.current = dialogOpen
  }, [dialogOpen])

  return {
    openRemove: removeFlow.open,
    archive: { press: pressArchive, busy: isArchiving, failure: (from) => archiveFailure(archiveState, from), clearFailure: archiveFlow.cancel, moved, message },
    dialog,
  }
}
