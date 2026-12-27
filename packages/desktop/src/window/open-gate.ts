// The click rule: a framed file opens the system browser only after the user's own click or Enter in a frame, once per
// press. The rule reads only the input that the main process sees, which a frame's script can't fake. window-main.ts is
// the glue. The reasons and limits are in .openaflow/workflows/claude-pod/state/feature-details/desktop.md.

import { frameNavigateAction, newWindowAction } from './window-rules.ts'

/** How long after a press an open may still come. A link's own open takes a few milliseconds. */
export const OPEN_AFTER_PRESS_MS = 1000

/** The parts of Electron's mouse, key, and input events that the rule reads. */
export type PressInput = { type: string; button?: string; key?: string; isAutoRepeat?: boolean; isComposing?: boolean }

/** The release ends a click. A press that never ends opens nothing. */
const isClick = (i: PressInput) => i.type === 'mouseUp' && (i.button === 'left' || i.button === 'middle')
const isEnter = (i: PressInput) => (i.type === 'keyDown' || i.type === 'rawKeyDown') && i.key === 'Enter' && !i.isAutoRepeat && !i.isComposing

export type OpenGate = {
  /** `before-mouse-event` and `before-input-event`: they fire for the page and for every frame. */
  anyInput(input: PressInput): void
  /** `input-event`: right after the one above, and only when the input goes to the app's own page. */
  pageInput(input: PressInput): void
  /**
   * `framed`: the page holds a frame, so the asker may be a framed file. Electron doesn't say which frame asks. The
   * app's own button beside a frame, Open in browser, doesn't come here: it asks the view bridge.
   */
  newWindow(url: string, framed: boolean): 'external' | 'deny'
  frameNavigate(url: string): 'allow' | 'external' | 'deny'
}

export function createOpenGate(o: { origin(): string; now(): number }): OpenGate {
  /** When the last press in a frame came. An open uses it up, so one press never opens two pages. */
  let pressedAt: number | undefined

  const usePress = (): boolean => {
    if (pressedAt === undefined || o.now() - pressedAt > OPEN_AFTER_PRESS_MS) return false
    pressedAt = undefined
    return true
  }

  return {
    anyInput(input) {
      if (isClick(input) || isEnter(input)) pressedAt = o.now()
    },
    pageInput(input) {
      // The press went to the app's page, not to a frame.
      if (isClick(input) || isEnter(input)) pressedAt = undefined
    },
    newWindow(url, framed) {
      const action = newWindowAction(url, o.origin())
      return action === 'external' && framed && !usePress() ? 'deny' : action
    },
    frameNavigate(url) {
      const action = frameNavigateAction(url, o.origin())
      if (action === 'external') return usePress() ? action : 'deny'
      // The click that loads a file is used up, so the new file can't open a page with it.
      if (action === 'allow') pressedAt = undefined
      return action
    },
  }
}
