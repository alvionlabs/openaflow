// The Electron harness's entry: the same startShell as main.ts. The bundle runs from a temp folder, so it names
// the desktop package, where the server and pty host bundles are found. Only electron-harness.ts runs this.

import { startShell } from '../src/app/shell-main.ts'

startShell({
  env: process.env,
  appPath: process.env.OPENAFLOW_HARNESS_APP_PATH,
  // In place of the error box: it waits for a click that no test makes, and main answers nothing until then. The app
  // quits after this, so the launch fails at once.
  onFailed: () => console.error('openaflow harness: the server did not start, so the app quits'),
})
