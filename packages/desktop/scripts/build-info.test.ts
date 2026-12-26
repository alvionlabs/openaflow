import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { readBuildInfo } from './build-info.ts'

const NOW = new Date('2026-12-26T13:41:07.000Z')
const date = NOW.toISOString()
let root: string

const git = (...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd: root, encoding: 'utf8', windowsHide: true }).trim()

beforeEach(() => {
  root = realpathSync.native(mkdtempSync(join(tmpdir(), 'openaflow-build-info-')))
  mkdirSync(join(root, 'packages'))
  writeFileSync(join(root, 'packages', 'a.ts'), 'one')
})
afterEach(() => {
  vi.unstubAllEnvs()
  rmSync(root, { recursive: true, force: true })
})

test('a clean checkout gives its commit; only a change to what is packaged makes it dirty', () => {
  git('init', '-q')
  git('add', '.')
  git('commit', '-qm', 'one')
  const commit = git('rev-parse', 'HEAD')
  expect(readBuildInfo(root, NOW)).toEqual({ commit, date })
  // The human's checkout often holds such files. They are not in the package.
  writeFileSync(join(root, 'notes.md'), 'x')
  expect(readBuildInfo(root, NOW)).toEqual({ commit, date })
  writeFileSync(join(root, 'packages', 'new.ts'), 'not in git')
  expect(readBuildInfo(root, NOW)).toEqual({ commit, dirty: true, date })
})

test('with no git, or in a folder that is not its own checkout, the commit is left out', () => {
  // A source folder inside another repo: that repo's commit says nothing about these files.
  git('init', '-q')
  git('add', '.')
  git('commit', '-qm', 'one')
  expect(readBuildInfo(join(root, 'packages'), NOW)).toEqual({ date })
  vi.stubEnv('PATH', '')
  expect(readBuildInfo(root, NOW)).toEqual({ date })
})
