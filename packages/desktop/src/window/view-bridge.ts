// The view bridge's rules: Open in browser on the viewer screen. Only the app's own page may ask, and only for one of
// the server's view files. So the button works however the user presses it, and a framed file's script gets nothing.
// preload-main.ts and the ipcMain glue in window-main.ts use them. The rules are in .openaflow/workflows/claude-pod/state/feature-details/desktop.md.

import { senderAllowed, type BridgeCaller } from './folder-bridge.ts'
import { isViewUrl } from './window-rules.ts'

export const OPEN_VIEW_CHANNEL = 'openaflow:open-view-file'

export type ViewReply = { opened: true } | { error: 'forbidden' | 'bad request' }

export function createViewBridge<W>(o: {
  /** The server's origin, or undefined before the server is ready. */
  origin(): string | undefined
  /** The app window, or undefined when it is closed. */
  appWindow(): W | undefined
  openExternal(url: string): void
}): { open(caller: BridgeCaller<W>, url: unknown): ViewReply } {
  return {
    open(caller, url) {
      const origin = o.origin()
      if (origin === undefined || !senderAllowed(caller, origin, o.appWindow())) return { error: 'forbidden' }
      if (typeof url !== 'string' || !isViewUrl(url, origin)) return { error: 'bad request' }
      o.openExternal(url)
      return { opened: true }
    },
  }
}

/** The preload's side: a reply becomes a resolve, or a rejection with the reply's word. */
export function viewAnswerOf(reply: unknown): void {
  if (typeof reply === 'object' && reply !== null) {
    if ('opened' in reply && reply.opened === true) return
    if ('error' in reply && (reply.error === 'forbidden' || reply.error === 'bad request')) throw new Error(reply.error)
  }
  throw new Error('open failed')
}
