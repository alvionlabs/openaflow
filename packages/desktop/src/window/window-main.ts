// Glue: the window, the tray, the folder bridge's IPC, and Open at login's. The rules are in window-rules,
// open-gate, window-state, tray-menu, login-item (the --hidden start and Open at login), folder-bridge, and
// view-bridge.

import { join } from 'node:path'
import { app, BrowserWindow, dialog, ipcMain, Menu, nativeImage, screen, shell, Tray, type IpcMainInvokeEvent } from 'electron'
import { API_TOKEN_CHANNEL, createTokenGate } from './api-bridge.ts'
import { createFolderBridge, PICK_FOLDER_CHANNEL } from './folder-bridge.ts'
import { isLoginStart } from '../login/login-item.ts'
import { startLoginItem } from '../login/login-item-main.ts'
import type { ShellContext } from '../app/shell-main.ts'
import { recordExternalOpens } from '../app/test-hooks-main.ts'
import { trayMenu } from '../tray/tray-menu.ts'
import { createOpenGate } from './open-gate.ts'
import { createWindowFlow, navigateAction, windowOptions, type WindowHandle } from './window-rules.ts'
import { createViewBridge, OPEN_VIEW_CHANNEL } from './view-bridge.ts'
import { readWindowState, saveWindowState } from './window-state.ts'

// Kept here so the tray isn't collected. A collected tray leaves the notification area.
let tray: Tray | undefined

/** The Electron harness and `pnpm package --test-hooks` set this. In every other build the test hooks' code is removed. */
declare const __OPENAFLOW_TEST_HOOKS__: boolean

/** The system browser. A test-hooks build records the URL instead, so a real test never starts a browser. */
const openExternal: (url: string) => void = __OPENAFLOW_TEST_HOOKS__ ? recordExternalOpens() : (url) => void shell.openExternal(url).catch(() => {})

/** The preload sits beside the main bundle: dist/preload.cjs, or the probe's temp folder in a real test. */
const PRELOAD = join(__dirname, 'preload.cjs')

export function startWindow(ctx: ShellContext): void {
  const { bus, host } = ctx
  const stateFile = join(app.getPath('userData'), 'window-state.json')
  const assets = join(app.getAppPath(), ctx.app.icons)
  // A path with no file gives an empty image: an empty tray icon, and no throw.
  const icon = (name: string) => nativeImage.createFromPath(join(assets, name))
  let appWindow: BrowserWindow | undefined

  const openWindow = (url: string): WindowHandle => {
    const state = readWindowState(
      stateFile,
      screen.getAllDisplays().map((d) => d.workArea),
    )
    const { maximized, ...bounds } = state
    const win = new BrowserWindow({
      ...windowOptions(bounds, PRELOAD, ctx.app.name),
      // Windows takes the window's icon from the exe, and a run from source has Electron's exe. Linux has none unless it is set here.
      ...(process.platform === 'linux' || !app.isPackaged ? { icon: icon('icon.png') } : {}),
    })
    appWindow = win
    // The page's own title is the product's name. The window keeps this version's name.
    win.on('page-title-updated', (e) => e.preventDefault())
    const load = (next: string) => void win.loadURL(next).catch(() => {})
    const save = () => {
      if (!win.isDestroyed()) saveWindowState(stateFile, { ...win.getNormalBounds(), maximized: win.isMaximized() })
    }

    const gate = createOpenGate({ origin: () => flow.origin() ?? '', now: () => performance.now() })
    win.webContents.on('before-mouse-event', (_e, mouse) => gate.anyInput(mouse))
    win.webContents.on('before-input-event', (_e, key) => gate.anyInput(key))
    win.webContents.on('input-event', (_e, input) => gate.pageInput(input))
    win.webContents.setWindowOpenHandler((details) => {
      const framed = win.webContents.mainFrame.framesInSubtree.length > 1
      if (gate.newWindow(details.url, framed) === 'external') openExternal(details.url)
      return { action: 'deny' }
    })
    win.webContents.on('will-navigate', (e) => {
      const action = navigateAction(e.url, flow.origin() ?? '')
      if (action === 'allow') return
      e.preventDefault()
      if (action === 'external') openExternal(e.url)
    })
    // Every other frame, such as the viewer's: will-navigate sees only the main frame.
    win.webContents.on('will-frame-navigate', (e) => {
      if (e.isMainFrame) return
      const action = gate.frameNavigate(e.url)
      if (action === 'allow') return
      e.preventDefault()
      if (action === 'external') openExternal(e.url)
    })
    win.on('session-end', () => {
      flow.sessionEnded()
      save()
    })
    win.on('hide', save)
    win.on('close', (e) => {
      if (flow.closeAction() === 'close') {
        save()
        return
      }
      e.preventDefault()
      win.hide()
    })
    win.on('closed', () => {
      if (appWindow === win) appWindow = undefined
      flow.closed()
    })
    win.once('ready-to-show', () => {
      if (maximized) win.maximize()
      flow.painted()
    })
    load(url)

    return {
      reveal() {
        if (win.isMinimized()) win.restore()
        win.show()
        win.focus()
      },
      // A same-document change, so the page keeps its state. Electron runs it once the page has loaded.
      setHash: (hash) => void win.webContents.executeJavaScript(`location.hash = ${JSON.stringify(hash)}`).catch(() => {}),
      load,
      reload: () => win.webContents.reload(),
      currentUrl: () => win.webContents.getURL(),
    }
  }

  const flow = createWindowFlow({ hiddenStart: isLoginStart(process.argv), open: openWindow })

  // Once per app: a second handle on one channel throws, and the window can open again after a close.
  const bridge = createFolderBridge<BrowserWindow>({
    origin: () => flow.origin(),
    appWindow: () => (appWindow?.isDestroyed() === false ? appWindow : undefined),
    showOpenDialog: (parent, options) => dialog.showOpenDialog(parent, options),
    log: (message) => console.error(message),
  })
  /** The asking frame. A frame that navigated away or closed reads as no frame, which the bridges refuse. */
  const callerOf = (e: IpcMainInvokeEvent) => {
    let frame: { isMain: boolean; url: string } | undefined
    try {
      frame = e.senderFrame ? { isMain: e.senderFrame.parent === null, url: e.senderFrame.url } : undefined
    } catch {
      frame = undefined
    }
    return { window: BrowserWindow.fromWebContents(e.sender) ?? undefined, isMainFrame: frame?.isMain ?? false, url: frame?.url ?? '' }
  }
  ipcMain.handle(PICK_FOLDER_CHANNEL, (e) => bridge.pick(callerOf(e)))
  const views = createViewBridge<BrowserWindow>({
    origin: () => flow.origin(),
    appWindow: () => (appWindow?.isDestroyed() === false ? appWindow : undefined),
    openExternal,
  })
  ipcMain.handle(OPEN_VIEW_CHANNEL, (e, url: unknown) => views.open(callerOf(e), url))
  // The session token, for the preload to add to each request. Never for a log.
  const tokens = createTokenGate<BrowserWindow>({
    token: () => host.token(),
    origin: () => flow.origin(),
    appWindow: () => (appWindow?.isDestroyed() === false ? appWindow : undefined),
  })
  ipcMain.handle(API_TOKEN_CHANNEL, (e) => tokens.answer(callerOf(e)))
  startLoginItem({ app: ctx.app, env: ctx.env, origin: () => flow.origin(), appWindow: () => (appWindow?.isDestroyed() === false ? appWindow : undefined) })

  // Tray first: a login start has nothing else on the screen.
  tray = new Tray(icon('tray.png'))
  tray.setToolTip(ctx.app.name)
  tray.on('click', () => bus.showWindow())
  tray.setContextMenu(Menu.buildFromTemplate(trayMenu({ onOpen: () => bus.showWindow(), onSettings: () => bus.showWindow('#settings'), onQuit: () => app.quit() })))
  bus.onAttention((on) => tray?.setImage(icon(on ? 'tray-dot.png' : 'tray.png')))

  // The window closes, and a show does nothing, only once the quit goes through: after a Cancel, Open still shows it.
  ctx.onQuitThrough(() => flow.quitting())
  app.on('will-quit', () => {
    tray?.destroy()
    tray = undefined
  })
  bus.onShowWindow((hash) => flow.show(hash))
  host.onReady((port) => flow.ready(port))
}
