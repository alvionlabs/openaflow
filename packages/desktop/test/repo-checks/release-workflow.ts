// release.yml as data, and its shell steps run here as GitHub runs them. For the tests of this folder.

import { execFile } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parse } from 'yaml'

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..')
/** A workflow file's text, or an empty string when there is none. */
export const read = (name: string) => {
  const file = join(ROOT, '.github', 'workflows', name)
  return existsSync(file) ? readFileSync(file, 'utf8') : ''
}

export type Step = { id?: string; name?: string; uses?: string; run?: string; with?: Record<string, unknown>; env?: Record<string, unknown> }
type Job = { 'runs-on'?: string; if?: string; needs?: string | string[]; outputs?: Record<string, string>; permissions?: Record<string, string>; env?: unknown; steps?: Step[] }
type Input = { description?: string; required?: boolean; default?: unknown; type?: string }
export type Workflow = { name?: string; on?: Record<string, { tags?: string[]; branches?: string[]; inputs?: Record<string, Input> } | null>; permissions?: unknown; env?: unknown; jobs?: Record<string, Job> }

export const text = read('release.yml')
export const flow = (parse(text) ?? {}) as Workflow
export const stepsOf = (job: string) => flow.jobs?.[job]?.steps ?? []
export const BUILDS = ['build', 'build-linux'] as const

/**
 * Runs a shell line to its end. It rejects when the shell can't start or passes the limit, so neither one reads as a
 * step that said no.
 */
export const runShell = (shell: string, args: string[], o: { cwd: string; env: Record<string, string> }) =>
  new Promise<{ status: number; output: string }>((resolve, reject) => {
    execFile(shell, args, { cwd: o.cwd, env: { ...process.env, ...o.env }, windowsHide: true, timeout: 60_000 }, (err, stdout, stderr) => {
      const status = err ? err.code : 0
      if (typeof status === 'number') resolve({ status, output: `${stdout}${stderr}` })
      else reject(new Error(`${shell} gave no exit code: ${err?.message}\n${stdout}${stderr}`))
    })
  })
