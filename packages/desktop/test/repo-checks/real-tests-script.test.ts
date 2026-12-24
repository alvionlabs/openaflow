import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, test } from 'vitest'

// `pnpm test:electron` runs its real-Electron files one at a time. Two at once can clash: on 2026-12-12 an
// `electron.exe` exited at start with "file in use", and real-toast and real-token share one Start-menu shortcut and
// activator key. One `vitest run` keeps one summary and one exit code.

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'scripts', 'real-tests.mjs')

test('real-tests.mjs runs the files one at a time, in one vitest run', () => {
  const script = readFileSync(SCRIPT, 'utf8')
  expect(script).toMatch(/spawnSync\(process\.execPath, \[vitest, 'run', '--no-file-parallelism', \.\.\.chosen/)
  expect(script.match(/spawnSync\(/g)).toHaveLength(1)
})
