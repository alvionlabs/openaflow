import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, onTestFinished, test } from 'vitest'
import { portsDir, readClaims } from '../packages/server/src/board/claims.ts'

// Needs the workflow build, which `pnpm verify` runs before the tests.
test('reads the claims that the ports script of the shipped pod makes, and not its lock', async () => {
  const script = fileURLToPath(new URL('../packages/workflow/dist/claude-pod/skills/code/ports.js', import.meta.url))
  const root = await realpath(await mkdtemp(join(tmpdir(), 'openaflow-pod-claims-')))
  onTestFinished(() => rm(root, { recursive: true, force: true }))
  const repo = join(root, 'my repo')
  const env = { POD_PORTS_DIR: join(root, 'shared'), TMPDIR: join(root, 'own-temp') }
  await mkdir(repo)
  execFileSync('git', ['init', '-q'], { cwd: repo, windowsHide: true })
  const pod = (...args: string[]) => execFileSync(process.execPath, [script, ...args], { cwd: repo, env: { ...process.env, ...env }, encoding: 'utf8', windowsHide: true }).trim()
  const claims = () => readClaims(portsDir(env, process.platform, env.TMPDIR, 'release'))

  const portBase = Number(pod('claim', 'task-scroll'))
  expect(await claims()).toEqual([{ portBase, repoPath: repo, plan: 'task-scroll' }])
  // A resume claims again, with the same base.
  expect(Number(pod('claim', 'task-scroll', '--base', `${portBase}`))).toBe(portBase)
  await mkdir(join(env.POD_PORTS_DIR, '.lock'))
  expect(await claims()).toHaveLength(1)
  await rm(join(env.POD_PORTS_DIR, '.lock'), { recursive: true })
  pod('release', 'task-scroll')
  expect(await claims()).toEqual([])
})
