// What a Nightly package is made from: the commit, and whether the packaged files had changes that no commit holds.
// `pnpm package --channel=nightly` reads it once, before it builds. No `electron` import: this runs under Node.

import { spawnSync } from 'node:child_process'
import { realpathSync } from 'node:fs'
import type { BuildInfo } from '../src/app/shell-config.ts'

/** What a package is made from. A change anywhere else, such as in the docs, doesn't change the package. */
const PACKAGED_FROM = ['packages', 'package.json', 'pnpm-lock.yaml', 'pnpm-workspace.yaml']

/** Leaves the commit out when git can't say it: no git, no checkout, or a source folder inside another repo's checkout. */
export function readBuildInfo(root: string, now: Date): BuildInfo {
  const date = now.toISOString()
  const git = (...args: string[]): string | undefined => {
    const run = spawnSync('git', args, { cwd: root, encoding: 'utf8', windowsHide: true })
    return run.status === 0 ? run.stdout.trim() : undefined
  }
  const top = git('rev-parse', '--show-toplevel')
  if (top === undefined || realpathSync.native(top) !== realpathSync.native(root)) return { date }
  const commit = git('rev-parse', 'HEAD')
  if (commit === undefined) return { date }
  const changes = git('status', '--porcelain', '--', ...PACKAGED_FROM)
  // A status that fails counts as changed: the line must never call a package clean that may not be.
  return { commit, ...(changes === '' ? {} : { dirty: true as const }), date }
}
