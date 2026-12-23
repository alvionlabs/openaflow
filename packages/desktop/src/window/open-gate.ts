// The click rule: a framed file opens the system browser only after the user's own click or Enter in a frame, once per
// press. The rule reads only the input that the main process sees, which a frame's script can't fake. window-main.ts is
// the glue. The reasons and limits are in pod-docs/feature-details/desktop.md.

import { frameNavigateAction, isViewUrl, newWindowAction } from './window-rules.ts'

/** How long after a press an open may still come. A link's own open takes a few milliseconds. */
export const OPEN_AFTER_PRESS_MS = 1000

/** The parts of Electron's mouse, key, and input events that the rule reads. */
export type PressInput = { type: string; button?: string; key?: string; isAutoRepeat?: boolean; isComposing?: boolean }

/** The release ends a click. A press that never ends opens nothing. */
const isClick = (i: PressInput) => i.type === 'mouseUp' && (i.button === 'left' || i.button === 'middle')
const isEnter = (i: PressInput) => (i.type === 'keyDown' || i.type === 'rawKeyDown') && i.key === 'Enter' && !i.isAutoRepeat && !i.isComposing
/** Only for the app's page. In a frame, main sees no tap, and can't tell a Space on a button from one that scrolls. */
const isTapOrSpace = (i: PressInput) => i.type === 'gestureTap' || (i.type === 'keyUp' && i.key === ' ')

export type OpenGate = {
  /** `before-mouse-event` and `before-input-event`: they fire for the page and for every frame. */
  anyInput(input: PressInput): void
  /** `input-event`: right after the one above, and only when the input goes to the app's own page. */
  pageInput(input: PressInput): void
  /** `framed`: the page holds a frame, so the asker may be a framed file. Electron doesn't say which frame asks. */
  newWindow(url: string, framed: boolean): 'external' | 'deny'
  frameNavigate(url: string): 'allow' | 'external' | 'deny'
}

export function createOpenGate(o: { origin(): string; now(): number }): OpenGate {
  /** The last press. An open uses it up, so one press never opens two pages. */
  let press: { in: 'frame' | 'page'; at: number } | undefined

  const usePress = (where: 'frame' | 'page'): boolean => {
    if (press?.in !== where || o.now() - press.at > OPEN_AFTER_PRESS_MS) return false
    press = undefined
    return true
  }

  return {
    anyInput(input) {
      if (isClick(input) || isEnter(input)) press = { in: 'frame', at: o.now() }
    },
    pageInput(input) {
      if (isClick(input) || isEnter(input) || isTapOrSpace(input)) press = { in: 'page', at: o.now() }
    },
    newWindow(url, framed) {
      const action = newWindowAction(url, o.origin())
      if (action === 'deny' || !framed) return action
      if (usePress('frame')) return action
      // The page's own open beside a frame is Open in browser, a view file. A framed script gets nothing else from it.
      return isViewUrl(url, o.origin()) && usePress('page') ? action : 'deny'
    },
    frameNavigate(url) {
      const action = frameNavigateAction(url, o.origin())
      if (action === 'external') return usePress('frame') ? action : 'deny'
      // The click that loads a file is used up, so the new file can't open a page with it.
      if (action === 'allow') press = undefined
      return action
    },
  }
}
