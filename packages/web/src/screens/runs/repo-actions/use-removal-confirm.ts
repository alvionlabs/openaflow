import { useEffect, useMemo, useRef, useState } from 'react'
import type { RunSummary } from '@openaflow/model'
import { returnFocus } from '../../../components/dialog-focus.ts'
import { moveAfterRemoval } from '../../../selection.ts'
import { MENU_TRIGGER_ID } from '../header/HeaderMenu.tsx'
import { INITIAL as FORGET_IDLE, createForgetFlow, forgetView, hashAfterForget, navigateAfterForget, type ForgetState, type ForgetTarget } from './forget-flow.ts'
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
  /** The settings page or the New session page is open: a removal doesn't move the page off it. */
  showsNoRun: boolean
  /** Sets the run the page falls back to while a removal is in flight; undefined clears it. */
  planFallback?: ((hash: string | undefined) => void) | undefined
  navigate?: ((hash: string) => void) | undefined
}

export type RemovalConfirm = {
  openRemove: (target: RemoveTarget) => void
  openForget: (target: ForgetTarget) => void
  /** What the open confirm dialog shows and does; undefined while none is open. */
  dialog: { key: string; view: ConfirmDialogView; onConfirm: () => void; onCancel: () => void } | undefined
}

/**
 * Remove repo and Forget this run on the page: the two flows (remove-flow.ts, forget-flow.ts), the one confirm dialog
 * they share, where the page goes after a removal, and where focus goes when the dialog closes.
 */
export function useRemovalConfirm({ runs, selected, runKey, showsNoRun, planFallback, navigate }: Page): RemovalConfirm {
  const latest = useRef({ planFallback, navigate, selected, showsNoRun })
  latest.current = { planFallback, navigate, selected, showsNoRun }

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

  // Forget this run, from the header's ⋯ only. The dialog keeps the target taken at open.
  const [forgetState, setForgetState] = useState<ForgetState>(FORGET_IDLE)
  const forgetFlow = useMemo(
    () =>
      createForgetFlow(setForgetState, (target, after) => {
        const go = moveAfterRemoval(navigateAfterForget(latest.current.selected, target, after), latest.current.showsNoRun)
        if (go !== undefined) latest.current.navigate?.(go)
        latest.current.planFallback?.(undefined)
      }),
    [],
  )
  // A run change cancels: when the new Board comes first, the page has already moved to the planned run.
  useEffect(() => forgetFlow.cancel(), [runKey, forgetFlow])
  useEffect(() => {
    if (forgetState.kind !== 'forgetting') latest.current.planFallback?.(undefined)
  }, [forgetState.kind])
  const pressForget = () => {
    if (forgetState.kind !== 'confirm' && forgetState.kind !== 'error') return
    const after = hashAfterForget(runs, selected, forgetState.target)
    planFallback?.(after)
    forgetFlow.forget(after)
  }

  // One confirm dialog on the screen: at most one of the two is open, since the dialog makes the page inert.
  const removing = removeView(removeState)
  const forgetting = forgetView(forgetState)
  const dialog = removing
    ? { key: 'remove', view: removing, onConfirm: pressRemove, onCancel: () => removeFlow.cancel() }
    : forgetting
      ? { key: 'forget', view: forgetting, onConfirm: pressForget, onCancel: () => forgetFlow.cancel() }
      : undefined
  // The dialog sends focus to its ⋯ button; when that left with its card, focus falls to the header's ⋯.
  const dialogOpen = dialog !== undefined
  const wasOpen = useRef(false)
  useEffect(() => {
    if (wasOpen.current && !dialogOpen) setTimeout(() => returnFocus(MENU_TRIGGER_ID, document), 0)
    wasOpen.current = dialogOpen
  }, [dialogOpen])

  return { openRemove: removeFlow.open, openForget: forgetFlow.open, dialog }
}
