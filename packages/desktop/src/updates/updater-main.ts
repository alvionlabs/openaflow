// Glue: the real updater and the real box. The logic is in update-sequence.ts. The rules are in
// .openaflow/workflows/claude-pod/state/feature-details/desktop.md.

import { realpathSync } from 'node:fs'
import { app, BrowserWindow, dialog } from 'electron'
import { autoUpdater } from 'electron-updater'
import { hideWindows } from '../window/hide-windows.ts'
import type { ShellContext } from '../app/shell-main.ts'
import { readTestUpdate } from './update-feed.ts'
import { createUpdateFlow, type UpdateFlow, type UpdaterPort } from './update-sequence.ts'

/** `pnpm package --test-feed` sets this. In every other build the test feed's code is removed. */
declare const __OPENAFLOW_TEST_FEED__: boolean

function realUpdater(feed: string | null): UpdaterPort {
  // Its own log prints URLs.
  autoUpdater.logger = null
  autoUpdater.autoDownload = true
  autoUpdater.allowPrerelease = false
  autoUpdater.allowDowngrade = false
  // Nothing installs without a yes.
  autoUpdater.autoInstallOnAppQuit = false
  autoUpdater.disableWebInstaller = true
  if (feed !== null) autoUpdater.setFeedURL({ provider: 'generic', url: feed })
  return {
    check: () => autoUpdater.checkForUpdates(),
    install: () => autoUpdater.quitAndInstall(true, true),
    onDownloaded: (fn) => void autoUpdater.on('update-downloaded', (info) => fn(info.version)),
    onError: (fn) => void autoUpdater.on('error', (error) => fn(error)),
  }
}

const RESTART = 0
const LATER = 1

async function askBox(version: string): Promise<'restart' | 'later'> {
  const { response } = await dialog.showMessageBox({
    type: 'info',
    title: app.getName(),
    message: `${app.getName()} ${version} is ready to install.`,
    detail: 'Restart now to install it. Choose Later to keep this version, and the app asks again the next time it opens.',
    buttons: ['Restart now', 'Later'],
    defaultId: RESTART,
    cancelId: LATER,
    noLink: true,
  })
  return response === RESTART ? 'restart' : 'later'
}

/** Undefined when this build has no feed. */
export function startUpdater(ctx: ShellContext): UpdateFlow | undefined {
  let feed: string | null = null
  let firstCheckMs: number | undefined
  let ask = askBox
  if (__OPENAFLOW_TEST_FEED__) {
    const test = readTestUpdate(ctx.env)
    if (app.isPackaged && test.feed === null) {
      console.error('openaflow desktop: update test feed ignored: it is not a loopback URL, so this build has no feed')
      return undefined
    }
    feed = test.feed
    firstCheckMs = test.firstCheckMs ?? undefined
    const { answer } = test
    if (answer !== null) ask = async () => answer
  }

  let quitting = false
  // Not on `before-quit`: after a Cancel, the updater still asks.
  ctx.onQuitThrough(() => {
    quitting = true
  })

  const flow = createUpdateFlow({
    packaged: app.isPackaged,
    channel: ctx.app.channel,
    platform: process.platform,
    // process.env, as electron-updater reads it.
    appImage: { env: process.env, execPath: process.execPath, realPath: (path) => realpathSync.native(path) },
    updater: () => realUpdater(feed),
    ask,
    // Before the stop: the windows still show the Ending overlay while the sessions end.
    endSessions: () => ctx.endSessions(),
    stop: () => {
      // The page has no server from here on.
      hideWindows(BrowserWindow.getAllWindows())
      return ctx.host.stop()
    },
    quit: () => app.quit(),
    quitting: () => quitting,
    clock: { after: (ms, fn) => void setTimeout(fn, ms) },
    log: (line) => console.log(line),
    firstCheckMs,
  })
  // At the start, not at the server's ready: a release whose server can't start must still get its fix.
  flow.start()
  return flow
}
