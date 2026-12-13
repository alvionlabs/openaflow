// The real exit proof's Electron entry: the same startShell as main.ts, plus a status file that
// real-exit.test.ts polls and a quit file it writes. Only that test runs this.

import { existsSync, writeFileSync } from 'node:fs'
import { app } from 'electron'
import { forkServer } from '../src/server/server-host-main.ts'
import { serverEnv } from '../src/server/server-launch.ts'
import { startShell } from '../src/app/shell-main.ts'

const env = process.env
const statusFile = env.OPENAFLOW_PROBE_STATUS!
const quitFile = env.OPENAFLOW_PROBE_QUIT!

const status = {
  mainPid: process.pid,
  servers: [] as number[],
  readyPorts: [] as number[],
  /** The server's token at each ready, for the test's own requests: the page holds none. A temp file only. */
  readyTokens: [] as (string | null)[],
  failed: undefined as string | undefined,
  showWindow: 0,
  hashes: [] as (string | null)[],
  clsid: undefined as string | undefined,
  lockLost: false,
  reporter: undefined as unknown,
}
const save = () => writeFileSync(statusFile, JSON.stringify(status))
save()

const shell = startShell({
  env,
  appPath: env.OPENAFLOW_PROBE_APP_PATH,
  activatorAtStart: env.OPENAFLOW_PROBE_ACTIVATOR === '1',
  onServer: (pid) => {
    status.servers.push(pid)
    save()
  },
  // In place of the error box, which waits for a click.
  onFailed: (error) => {
    status.failed = error
    save()
  },
})

if (!shell) {
  status.lockLost = true
  save()
} else {
  shell.host.onReady((port) => {
    status.readyPorts.push(port)
    status.readyTokens.push(shell.host.token() ?? null)
    save()
  })
  // Electron changes its CLSID a moment after the start when an earlier run's shortcut holds one, so save each change.
  const saveClsid = () => {
    if (app.toastActivatorCLSID === status.clsid) return
    status.clsid = app.toastActivatorCLSID
    save()
  }
  void app.whenReady().then(() => {
    saveClsid()
    setInterval(saveClsid, 100)
  })
  shell.bus.onShowWindow((hash) => {
    status.showWindow++
    status.hashes.push(hash ?? null)
    save()
  })
  const reporter = env.OPENAFLOW_PROBE_REPORTER
  if (reporter) {
    void app.whenReady().then(() => {
      forkServer({ entry: reporter, env: serverEnv(env, process.pid) }).onMessage((m) => {
        status.reporter = m
        save()
      })
    })
  }
  setInterval(() => {
    if (existsSync(quitFile)) app.quit()
  }, 200)
}
