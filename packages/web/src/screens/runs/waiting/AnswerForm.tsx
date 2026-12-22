import { useEffect, useId, useRef, type KeyboardEvent } from 'react'
import { DotLine } from '../../../components/DotLine.tsx'
import { Inplace } from '../../../components/Inplace.tsx'
import { InplaceActions } from '../../../components/InplaceActions.tsx'
import { Button } from '../../../components/ui/Button.tsx'
import { cn } from '../../../components/ui/cn.ts'
import { Textarea } from '../../../components/ui/Textarea.tsx'
import { Chip } from '../Chip.tsx'
import type { Chip as ChipView } from '../runs-view.ts'
import { formView, type AnswerFlow, type AnswerState } from './answer-flow.ts'

/** What a press came to: its status, its words, and a quiet note. The answer form, the merge confirm, and the reply panel share it. */
export function ResultLine({ result, className }: { result: { chip: ChipView; words: string; note?: string | undefined }; className?: string }) {
  return (
    <div className={cn('flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-[0.8125rem] wrap-anywhere', className)} role="status">
      <Chip chip={result.chip} />
      <span>{result.words}</span>
      {result.note && <span className="text-muted-foreground">{result.note}</span>}
    </div>
  )
}

/**
 * The form under its entry: the text, Save answer, and Cancel, with the note on when pod reads it.
 * `entry`: the entry's full text, shown above the box when the entry itself isn't on screen (the card).
 */
export function AnswerForm({ state, flow, note, entry }: { state: AnswerState; flow: AnswerFlow; note: string; entry?: string }) {
  const view = formView(state, note)
  const ref = useRef<HTMLElement>(null)
  const textRef = useRef<HTMLTextAreaElement>(null)
  const line = state.kind === 'idle' ? undefined : state.target.line
  const errorId = useId()

  // Focus moves into the text when the form opens, so you can type and Escape reaches it.
  useEffect(() => {
    if (line === undefined) return
    ;(textRef.current ?? ref.current)?.focus()
  }, [line])
  // Once answered the text box goes; keep focus in the form so Escape still closes it.
  useEffect(() => {
    const panel = ref.current
    if (panel && !panel.contains(document.activeElement)) panel.focus()
  }, [state.kind])

  if (!view) return null
  const onKey = (e: KeyboardEvent) => flow.key(e.key)
  return (
    <Inplace
      ref={ref}
      data-slot="answer-form"
      // Under the Next step card, the form keeps 16 px from it; in a row, the row's own gap does.
      className="[[data-slot=next-step]+&]:mt-4"
      aria-label="Answer this entry"
      tabIndex={-1}
      onKeyDown={onKey}
    >
      {entry !== undefined && <p className="max-w-[72ch] text-sm/normal wrap-anywhere text-muted-foreground">{entry}</p>}
      {view.showText && (
        <Textarea
          ref={textRef}
          aria-label="Your answer"
          value={view.text}
          readOnly={!view.canSave}
          aria-invalid={view.error ? true : undefined}
          aria-describedby={view.error ? errorId : undefined}
          onChange={(e) => flow.type(e.currentTarget.value)}
        />
      )}
      {view.status && (
        <p className="text-[0.8125rem] wrap-anywhere text-muted-foreground" role="status">
          {view.status}
        </p>
      )}
      {view.result && <ResultLine result={view.result} />}
      {view.error && (
        <DotLine tone="blocked" id={errorId} role="alert">
          {view.error}
        </DotLine>
      )}
      <p className="text-[0.8125rem] wrap-anywhere text-muted-foreground">{view.note}</p>
      <InplaceActions>
        {view.showText && (
          <Button disabled={!view.canSave} onClick={() => flow.save()}>
            Save answer
          </Button>
        )}
        <Button variant="ghost" disabled={view.cancelDisabled} onClick={() => flow.cancel()}>
          {view.closeLabel}
        </Button>
      </InplaceActions>
    </Inplace>
  )
}
