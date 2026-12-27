// Glue: real toasts, the server's Boards, and the tray dot's value on the bus. The logic is in the plain
// modules. The rules are in .openaflow/workflows/claude-pod/state/feature-details/toasts.md.

import { join } from 'node:path'
import { app, Notification, shell } from 'electron'
import { createBoardStream } from './board-stream.ts'
import { createNotifier, type Toast } from './notifier.ts'
import type { ShellContext } from '../app/shell-main.ts'
import { activatorClsid, hashFromActivation, notificationOptions, usesToastActivation, type ShortcutRead } from './toast-activation.ts'

/** The Start-menu shortcut the installer writes. Undefined when there is none. */
function readShortcut(appName: string): ShortcutRead | undefined {
  try {
    return shell.readShortcutLink(join(app.getPath('appData'), 'Microsoft', 'Windows', 'Start Menu', 'Programs', `${appName}.lnk`))
  } catch {
    return undefined
  }
}

export function startNotifier(ctx: ShellContext): void {
  // A click in the notification center reaches only this: a toast's own `click` ends when the toast leaves the screen.
  // Windows only: elsewhere `handleActivation` doesn't exist, and the throw stopped the whole start.
  const activation = usesToastActivation(process.platform)
  if (activation) Notification.handleActivation((details) => ctx.bus.showWindow(hashFromActivation(details.arguments)))
  if (activation && ctx.activatorAtStart) {
    const clsid = activatorClsid(readShortcut(ctx.app.name), process.execPath)
    if (clsid !== undefined) app.setToastActivatorCLSID(clsid)
    // This registers the activator, so a click works before this run's first toast, and on a start that the click caused.
    Notification.isSupported()
  }

  // A banner's click comes here too. Windows drops it when nothing holds the toast, so each one stays until it closes.
  const open = new Set<Notification>()
  const send = (toast: Toast) => {
    const note = new Notification(notificationOptions(toast, process.platform))
    open.add(note)
    note.on('click', () => ctx.bus.showWindow(toast.hash))
    note.on('close', () => open.delete(note))
    note.on('failed', () => {
      open.delete(note)
      console.error('openaflow desktop: toast failed')
    })
    note.show()
    console.log('openaflow desktop: toast sent')
  }

  const notifier = createNotifier({
    now: () => Date.now(),
    supported: () => Notification.isSupported(),
    send,
    setAttention: (on) => ctx.bus.setAttention(on),
    onError: (error) => console.error('openaflow desktop: notifier error:', error),
  })
  const stream = createBoardStream({
    fetch: (url, init) => fetch(url, init),
    token: () => ctx.host.token(),
    onBoard: (board) => notifier.board(board),
    onLost: () => notifier.lost(),
  })
  ctx.host.onReady((port) => stream.moveTo(port))

  // Once the quit goes through, a toast would open a window that is closing. A Cancel keeps the toasts.
  ctx.onQuitThrough(() => {
    stream.close()
    notifier.close()
  })
}
