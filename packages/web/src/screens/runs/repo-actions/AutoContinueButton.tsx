import { useEffect, useMemo, useState } from 'react'
import { DotLine } from '../../../components/DotLine.tsx'
import { Label } from '../../../components/ui/Label.tsx'
import { Switch } from '../../../components/ui/Switch.tsx'
import { FORGET_ERRORS } from './forget-flow.ts'
import { refusalText, warnUnknown } from './remove-flow.ts'
import { TOGGLE_INITIAL, createToggleFlow, toggleView, type RunTarget, type ToggleState } from './resume-flow.ts'

const ERROR_ID = 'auto-continue-error'
const SWITCH_ID = 'auto-continue-switch'

/**
 * The auto-continue route's words, in Forget's short, warm words (DESIGN.md, "Forms and errors"). A dead or missing
 * token shows the reload text; any other word shows the try-again text, and its exact cause goes to the console.
 */
export const TOGGLE_ERRORS: ReadonlyMap<string, string> = new Map(['not a run', 'bad request'].map((word) => [word, FORGET_ERRORS.get(word)!]))
/** The words under the button for a refusal's word. No raw server word reaches the screen. */
export const toggleText = (word: string): string => refusalText(TOGGLE_ERRORS, word)
/** For the try-again text only: the raw word and status go to the console. */
export const warnToggle = (reply: { status: number; message: string }): void => warnUnknown('auto-continue', TOGGLE_ERRORS, reply)

/**
 * The run header's Auto-continue switch, in the progress row: one press (a click, Space, Enter, or a press on its
 * label) posts the opposite of what it shows (`createToggleFlow`).
 */
export function AutoContinueButton({ target, on }: { target: RunTarget; on: boolean }) {
  const [state, setState] = useState<ToggleState>(TOGGLE_INITIAL)
  const flow = useMemo(() => createToggleFlow(target, setState, undefined, { onRefused: warnToggle }), [target.repoId, target.run])
  useEffect(() => flow.board(on), [flow, on])
  const view = toggleView(on, state, toggleText)
  return (
    // As wide as the switch and its label, so a failed save's reason wraps under them and never widens the row.
    <span className="inline-flex w-min flex-col gap-1">
      {/* As tall as the small wave board link beside it, so the two center on one line. */}
      <span className="flex min-h-7 items-center gap-2 whitespace-nowrap">
        {/*
         * While it saves it is aria-disabled, not disabled: a disabled switch loses keyboard focus. It stays
         * controlled, so a press there changes nothing on screen, and the flow ignores it. The faded look is ours:
         * the stock Switch fades only when disabled.
         */}
        <Switch
          id={SWITCH_ID}
          size="sm"
          className="aria-disabled:opacity-50"
          checked={view.on}
          onCheckedChange={() => flow.press()}
          aria-disabled={view.disabled || undefined}
          aria-describedby={view.error ? ERROR_ID : undefined}
        />
        <Label htmlFor={SWITCH_ID} className="font-normal">
          Auto-continue
        </Label>
      </span>
      {view.error && (
        <DotLine tone="blocked" id={ERROR_ID} className="flex items-center" role="alert">
          {view.error}
        </DotLine>
      )}
    </span>
  )
}
