// `pnpm test:electron [name…]`: the tests that start the real Electron binary, one file at a time. `pnpm verify` skips
// them. With names, only the `real-*.test.ts` files whose names hold one of them run. A name that matches no file fails.

import { spawnSync } from 'node:child_process'
import { existsSync, readdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const pkg = join(dirname(fileURLToPath(import.meta.url)), '..')
const root = join(pkg, '..', '..')

const needed = [
  join(root, 'packages', 'server', 'dist', 'app', 'server.mjs'),
  join(root, 'packages', 'pty-host', 'dist', 'pty-host.cjs'),
  join(pkg, 'dist', 'main.cjs'),
  join(pkg, 'dist', 'preload.cjs'),
]
const missing = needed.filter((file) => !existsSync(file))
if (missing.length > 0) {
  console.error(`openaflow: no bundle at ${missing.join(', ')}. Run pnpm build first.`)
  process.exit(1)
}

const files = readdirSync(join(pkg, 'test', 'real')).filter((name) => /^real-.*\.test\.ts$/.test(name)).sort()
const names = process.argv.slice(2).filter((arg) => arg !== '--')
const unmatched = names.filter((name) => !files.some((file) => file.includes(name)))
if (unmatched.length > 0) {
  console.error(`openaflow: no real test file holds ${unmatched.join(', ')}. The files: ${files.join(', ')}`)
  process.exit(1)
}
const chosen = names.length === 0 ? files : files.filter((file) => names.some((name) => file.includes(name)))

const vitest = join(root, 'node_modules', 'vitest', 'vitest.mjs')
// One file at a time: two real apps at once can clash on Electron's files ("file in use"), and real-toast and
// real-token share one Start-menu shortcut and activator key. One run keeps one summary and one exit code.
const run = spawnSync(process.execPath, [vitest, 'run', '--no-file-parallelism', ...chosen.map((file) => `packages/desktop/test/real/${file}`)], {
  cwd: root,
  env: { ...process.env, OPENAFLOW_REAL_ELECTRON: '1' },
  stdio: 'inherit',
  windowsHide: true,
})
process.exit(run.status ?? 1)
