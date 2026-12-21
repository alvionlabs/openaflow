import { useEffect, useMemo, useState } from 'react'
import { FastForward, Pause } from 'lucide-react'
import { Toggle } from '../../../components/ui/Toggle.tsx'
import { FORGET_ERRORS } from './forget-flow.ts'
import { refusalText, warnUnknown } from './remove-flow.ts'
import { TOGGLE_INITIAL, createToggleFlow, toggleView, type RunTarget, type ToggleState } from './resume-flow.ts'
import './auto-continue-button.css'

const ERROR_ID = 'auto-continue-error'

/**
 * The auto-continue route's words, in Forget's short, warm words (DESIGN.md, "Forms and errors"). A dead or missing
 * token shows the reload text; any other word shows the try-again text, and its exact cause goes to the console.
 */
export const TOGGLE_ERRORS: ReadonlyMap<string, string> = new Map(['not a run', 'bad request'].map((word) => [word, FORGET_ERRORS.get(word)!]))
/** The words under the button for a refusal's word. No raw server word reaches the screen. */
export const toggleText = (word: string): string => refusalText(TOGGLE_ERRORS, word)
/** For the try-again text only: the raw word and status go to the console. */
export const warnToggle = (reply: { status: number; message: string }): void => warnUnknown('auto-continue', TOGGLE_ERRORS, reply)

/** The run header's Auto-continue toggle: one press posts the opposite of what it shows (`createToggleFlow`). */
export function AutoContinueButton({ target, on }: { target: RunTarget; on: boolean }) {
  const [state, setState] = useState<ToggleState>(TOGGLE_INITIAL)
  const flow = useMemo(() => createToggleFlow(target, setState, undefined, { onRefused: warnToggle }), [target.repoId, target.run])
  useEffect(() => flow.board(on), [flow, on])
  const view = toggleView(on, state, toggleText)
  const Icon = view.on ? FastForward : Pause
  return (
    <span className="auto-toggle">
      {/* While it saves it is aria-disabled, not disabled: a disabled button loses keyboard focus. The flow ignores the press. */}
      <Toggle
        variant="outline"
        size="sm"
        className="aria-disabled:opacity-50"
        pressed={view.on}
        onPressedChange={() => flow.press()}
        aria-disabled={view.disabled || undefined}
        aria-describedby={view.error ? ERROR_ID : undefined}
      >
        <Icon data-icon="inline-start" />
        Auto-continue
      </Toggle>
      {view.error && (
        <span id={ERROR_ID} className="auto-continue-error" role="alert">
          {view.error}
        </span>
      )}
    </span>
  )
}
