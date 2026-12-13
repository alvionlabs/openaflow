// An Electron entry for real-toast.test.ts: writes a shortcut with a given toast activator CLSID, so the test can
// check its shortcut read on a path it picks. Exits 0 when the write worked.

import { app, shell } from 'electron'

void app.whenReady().then(() => {
  const ok = shell.writeShortcutLink(process.env.OPENAFLOW_TEST_LNK!, 'create', {
    target: process.execPath,
    toastActivatorClsid: process.env.OPENAFLOW_TEST_CLSID!,
  })
  app.exit(ok ? 0 : 3)
})
