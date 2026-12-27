// Glue: the Linux app entry, with the real fs and this app's own facts. The rules are in app-entry.ts.

import { readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { app } from 'electron'
import { syncAppEntry } from './app-entry.ts'
import { nodeDesktopFileFs } from './desktop-file-fs.ts'
import type { AppIdentity } from './shell-config.ts'

export function startAppEntry(o: { app: AppIdentity; env: NodeJS.ProcessEnv }): void {
  syncAppEntry({
    app: o.app,
    platform: process.platform,
    packaged: app.isPackaged,
    execPath: process.execPath,
    env: o.env,
    home: homedir(),
    fs: nodeDesktopFileFs,
    readIcon: () => readFileSync(join(app.getAppPath(), o.app.icons, 'icon.png')),
    log: (line) => console.log(line),
  })
}
