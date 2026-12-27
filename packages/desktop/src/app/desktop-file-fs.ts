// The real fs for the app's `.desktop` files.

import { mkdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import type { DesktopFileFs } from './desktop-file.ts'

// Sync calls: two quick toggles of Open at login can't interleave.
export const nodeDesktopFileFs: DesktopFileFs = {
  readFile: (path) => readFileSync(path, 'utf8'),
  mkdir: (path) => void mkdirSync(path, { recursive: true }),
  writeFile: (path, data, mode) => writeFileSync(path, data, { mode }),
  rename: (from, to) => renameSync(from, to),
  remove: (path) => rmSync(path),
  realPath: (path) => realpathSync.native(path),
}
