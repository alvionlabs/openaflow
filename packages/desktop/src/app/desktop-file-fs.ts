// The real fs for the app's `.desktop` files.

import { lstatSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import type { AppEntryFs } from './app-entry.ts'

// Sync calls: two quick toggles of Open at login can't interleave.
export const nodeDesktopFileFs: AppEntryFs = {
  readFile: (path) => readFileSync(path, 'utf8'),
  kind: (path) => {
    const stat = lstatSync(path, { throwIfNoEntry: false })
    return stat === undefined ? 'missing' : stat.isFile() ? 'file' : 'other'
  },
  mkdir: (path) => void mkdirSync(path, { recursive: true }),
  // Flushed before the rename: after a power cut, the new name never holds an empty file.
  writeFile: (path, data, mode) => writeFileSync(path, data, { mode, flush: true }),
  rename: (from, to) => renameSync(from, to),
  remove: (path) => rmSync(path),
  realPath: (path) => realpathSync.native(path),
}
