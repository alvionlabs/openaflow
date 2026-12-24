import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { DotLine } from '../../../components/DotLine.tsx'
import { Eyebrow } from '../../../components/Eyebrow.tsx'
import { InlinePanel } from '../../../components/InlinePanel.tsx'
import { InlinePanelActions } from '../../../components/InlinePanelActions.tsx'
import { ResultLine } from '../../../components/ResultLine.tsx'
import { Button } from '../../../components/ui/Button.tsx'
import { Chip } from '../Chip.tsx'
import { INITIAL, confirmView, createMergeFlow, type MergeFlow, type MergeState } from './merge-flow.ts'

/**
 * One merge flow, owned by the pipeline that shows the Merge buttons. With `onMerged` (the Next step card), the panel
 * closes on `merged` and the owner shows the merge; without it (the Waiting tab), the result stays in the panel.
 */
export function useMergeFlow(onMerged?: (number: number, at: number) => void): [MergeState, MergeFlow] {
  const [state, setState] = useState<MergeState>(INITIAL)
  // Read at the reply, so the flow made once calls the latest one.
  const merged = useRef(onMerged)
  useEffect(() => {
    merged.current = onMerged
  })
  const hooked = onMerged !== undefined
  const flow = useMemo(() => createMergeFlow(setState, undefined, hooked ? { onMerged: (n, at) => merged.current?.(n, at) } : {}), [hooked])
  return [state, flow]
}

export const mergeButtonId = (number: number) => `merge-pr-${number}`

/** `returnFocus`: where focus goes when the panel closes; by default, back to its Merge button. */
type Props = { state: MergeState; flow: MergeFlow; label: string; returnFocus?: () => void }

/** The confirm, opened in place under the pipeline step it acts on. */
export function MergeConfirm({ state, flow, label, returnFocus }: Props) {
  const view = confirmView(state)
  const ref = useRef<HTMLElement>(null)
  const number = state.kind === 'idle' ? undefined : state.target.number

  const back = useRef(returnFocus)
  useEffect(() => {
    back.current = returnFocus
  })
  // Focus moves into the panel when it opens, so Escape reaches it, and back to its Merge button when it closes.
  useEffect(() => {
    if (number === undefined) return
    ref.current?.focus()
    return () => {
      if (back.current) back.current()
      else document.getElementById(mergeButtonId(number))?.focus()
    }
  }, [number])
  // A step's buttons change (Check again gives way to Merge); keep focus in the panel so Escape still works.
  useEffect(() => {
    const panel = ref.current
    if (panel && !panel.contains(document.activeElement)) panel.focus()
  }, [state.kind])

  if (!view) return null
  const onKey = (e: KeyboardEvent) => flow.key(e.key)
  const whyId = `merge-why-${number}`
  return (
    <InlinePanel
      ref={ref}
      data-slot="merge-confirm"
      // 8 px more than the row's own gap; right under the Next step card, 16 px.
      className="mt-2 [[data-slot=next-step]+&]:mt-4"
      aria-label={`Merge ${view.heading}`}
      tabIndex={-1}
      onKeyDown={onKey}
    >
      <div className="grid max-w-[72ch] min-w-0 gap-1 wrap-anywhere">
        <Eyebrow>{label}</Eyebrow>
        <span>
          <b>{view.heading}</b>
          {view.title && <span> {view.title}</span>}
        </span>
      </div>
      {view.checks && (
        <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-[0.8125rem] wrap-anywhere">
          <Chip chip={view.checks} />
          <span>{view.mergeability}</span>
          <span className="font-mono text-muted-foreground">head {view.sha}</span>
        </div>
      )}
      {view.blockReason && (
        <DotLine tone="needs-you" id={whyId} className="max-w-[72ch]">
          {view.blockReason}
        </DotLine>
      )}
      {view.status && (
        <p className="max-w-[72ch] text-[0.8125rem] wrap-anywhere text-muted-foreground" role="status">
          {view.status}
        </p>
      )}
      {view.result && <ResultLine result={view.result} className="max-w-[72ch]" />}
      {view.error && (
        <DotLine tone="blocked" role="alert" className="max-w-[72ch]">
          {view.error}
        </DotLine>
      )}
      <InlinePanelActions>
        {view.showMerge && (
          <Button disabled={!view.canMerge} aria-describedby={view.blockReason ? whyId : undefined} onClick={() => flow.merge()}>
            Merge (merge commit)
          </Button>
        )}
        {view.checkAgain && (
          <Button variant="outline" onClick={() => flow.retry()}>
            Check again
          </Button>
        )}
        {view.tryAgain && (
          <Button variant="outline" onClick={() => flow.retry()}>
            Try again
          </Button>
        )}
        <Button variant="ghost" disabled={view.cancelDisabled} onClick={() => flow.cancel()}>
          {view.closeLabel}
        </Button>
      </InlinePanelActions>
    </InlinePanel>
  )
}
