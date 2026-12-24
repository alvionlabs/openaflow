// Glue: the window's preload, bundled to dist/preload.cjs. It runs sandboxed, so it may require only `electron`.
// The page gets exactly `window.openaflow.request(req)`, `events(onEvent, onEnd)`, `pickFolder()`, `openViewFile(url)`,
// `connectTerminals()`, `onTerminalHost(fn)`, `onQuitting(fn)`, `terminalHostState()`, `openAtLogin()`, and
// `setOpenAtLogin(on)`. No call gives the page the session token. The rules are in api-bridge.ts, folder-bridge.ts,
// view-bridge.ts, terminal-port.ts, quit-sequence.ts, and login-item.ts.

import { contextBridge, ipcRenderer, webFrame } from 'electron'
import { API_TOKEN_CHANNEL, createPageApi } from './api-bridge.ts'
import { answerOf, PICK_FOLDER_CHANNEL } from './folder-bridge.ts'
import { OPEN_VIEW_CHANNEL, viewAnswerOf } from './view-bridge.ts'
import { LOGIN_GET_CHANNEL, LOGIN_SET_CHANNEL, loginAnswerOf } from '../login/login-item.ts'
import { QUITTING_CHANNEL, quittingCount } from '../quit/quit-sequence.ts'
import {
  createDeliveries,
  createPortRequests,
  readHostState,
  TERMINAL_CONNECT_CHANNEL,
  TERMINAL_HOST_STATE_CHANNEL,
  TERMINAL_PORT_CHANNEL,
  TERMINAL_STATE_CHANNEL,
  WATCH_PAGE_PORT,
  type HostStateWord,
  type TerminalHostState,
} from '../terminal/terminal-port.ts'

const STATES: readonly unknown[] = ['ready', 'unresponsive', 'restarted', 'failed'] satisfies TerminalHostState[]

// contextBridge can't carry a port, so it reaches the page as a `window` message. The call resolves only after the
// page's world has dispatched that message (see createDeliveries).
const deliveries = createDeliveries<MessagePort>({
  watch: () => webFrame.executeJavaScript(WATCH_PAGE_PORT).then(() => undefined),
  post: (message, port) => window.postMessage(message, window.location.origin, [port]),
})
const ports = createPortRequests<MessagePort>({
  invoke: (id) => ipcRenderer.invoke(TERMINAL_CONNECT_CHANNEL, id),
  deliver: (port) => deliveries.deliver(port),
})
ipcRenderer.on(TERMINAL_PORT_CHANNEL, (e, message: { request?: unknown } | null) => ports.receive(message?.request, e.ports[0]))

// A failed invoke (no handler, a closed window) reads as a failed read, never as Electron's own text.
const loginFailed = (): never => {
  throw new Error('login item failed')
}

// The token stays in this world: each call asks main for it, and the page gets only the answer.
const api = createPageApi({ origin: window.location.origin, token: () => ipcRenderer.invoke(API_TOKEN_CHANNEL), fetch: (url, init) => fetch(url, init) })

contextBridge.exposeInMainWorld('openaflow', {
  /** One API request with the token: `{ method?, path, body? }` → `{ status, body }`. */
  request: (req: unknown) => api.request(req),
  /** The live event stream with the token. Returns the stop. */
  events: (onEvent: (type: string, data: string) => void, onEnd: () => void): (() => void) => api.events(onEvent, onEnd),
  // A failed invoke (no handler, a closed window) reads as a failed dialog, never as Electron's own text.
  pickFolder: (): Promise<string | null> =>
    ipcRenderer.invoke(PICK_FOLDER_CHANNEL).then(answerOf, () => {
      throw new Error('dialog failed')
    }),
  /** Opens one of the server's view files in the system browser. Rejects with `forbidden`, `bad request`, or `open failed`. */
  openViewFile: (url: string): Promise<void> =>
    ipcRenderer.invoke(OPEN_VIEW_CHANNEL, url).then(viewAnswerOf, () => {
      throw new Error('open failed')
    }),
  connectTerminals: (): Promise<void> => ports.connect(),
  /** Returns a function that stops the calls. */
  onTerminalHost: (fn: (state: TerminalHostState) => void): (() => void) => {
    const on = (_e: unknown, state: unknown) => {
      if (STATES.includes(state)) fn(state as TerminalHostState)
    }
    ipcRenderer.on(TERMINAL_STATE_CHANNEL, on)
    return () => void ipcRenderer.removeListener(TERMINAL_STATE_CHANNEL, on)
  },
  /** A confirmed quit: the count of sessions it ends. Returns a function that stops the calls. */
  onQuitting: (fn: (count: number) => void): (() => void) => {
    const on = (_e: unknown, payload: unknown) => {
      const count = quittingCount(payload)
      if (count !== undefined) fn(count)
    }
    ipcRenderer.on(QUITTING_CHANNEL, on)
    return () => void ipcRenderer.removeListener(QUITTING_CHANNEL, on)
  },
  /** The host's state now. Another sender, or a failed invoke, rejects with `forbidden`. */
  terminalHostState: (): Promise<HostStateWord> =>
    ipcRenderer.invoke(TERMINAL_HOST_STATE_CHANNEL).then(readHostState, () => {
      throw new Error('forbidden')
    }),
  /** Open at login now. Rejects with `forbidden` or `login item failed`. */
  openAtLogin: (): Promise<boolean> => ipcRenderer.invoke(LOGIN_GET_CHANNEL).then(loginAnswerOf, loginFailed),
  /** The state read after the write. Rejects with `forbidden`, `bad request` (not a boolean), or `login item failed`. */
  setOpenAtLogin: (on: boolean): Promise<boolean> => ipcRenderer.invoke(LOGIN_SET_CHANNEL, on).then(loginAnswerOf, loginFailed),
})
