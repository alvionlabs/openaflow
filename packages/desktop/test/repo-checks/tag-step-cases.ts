// The tag step of release.yml, run on good tags, bad tags, and inputs that try to run a command. One test file per build
// job (`tag-step-windows`, `tag-step-linux`), so the two jobs' cases run at the same time.

import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { BUILDS, ROOT, runShell, stepsOf } from './release-workflow.ts'

/** Runs a build job's tag step as GitHub runs it (pwsh on Windows, bash on Linux), with a temp GITHUB_OUTPUT. */
const runTagStep = async (job: (typeof BUILDS)[number], env: { TAG: string; EVENT: string; DISPATCH_TAG: string }) => {
  const step = stepsOf(job).find((s) => s.name === 'Check the tag against the package version')
  const work = mkdtempSync(join(tmpdir(), 'openaflow-tag-step-'))
  try {
    const output = join(work, 'output')
    writeFileSync(output, '')
    const [shell, args] =
      job === 'build'
        ? ['pwsh', ['-NoProfile', '-NonInteractive', '-Command', `$ErrorActionPreference = 'stop'\n${step?.run ?? ''}\nif ((Test-Path -LiteralPath variable:LASTEXITCODE)) { exit $LASTEXITCODE }`]] as const
        : ['bash', ['--noprofile', '--norc', '-eo', 'pipefail', '-c', step?.run ?? '']] as const
    const run = await runShell(shell, [...args], { cwd: ROOT, env: { ...env, GITHUB_OUTPUT: output } })
    return { ...run, written: readFileSync(output, 'utf8') }
  } finally {
    rmSync(work, { recursive: true, force: true })
  }
}
const { version } = JSON.parse(readFileSync(join(ROOT, 'packages', 'desktop', 'package.json'), 'utf8')) as { version: string }
/** Each tries to run `echo PWNED` through cmd.exe or sh. Run, it prints a line that is only PWNED. */
const INJECTIONS = [`v${version}" & echo PWNED & "`, `v${version}"; echo PWNED; "`, '$(echo PWNED)', '`echo PWNED`', `v${version} & echo PWNED`]
const RAN = /^\s*PWNED\s*$/m

/**
 * Registers every case for a build job. Each case starts a shell, pnpm, and tsx, one after another: about 1 s, and more
 * on Windows. They share nothing but the repo they read, so they run at the same time, five at once (Vitest's
 * `maxConcurrency`).
 */
export function tagStepCases(job: (typeof BUILDS)[number]): void {
  test.concurrent('a dry run with no input passes the version tag on', async () => {
    const dry = await runTagStep(job, { TAG: 'pod-staging', EVENT: 'workflow_dispatch', DISPATCH_TAG: '' })
    expect(dry.status, dry.output).toBe(0)
    expect(dry.written).toBe(`tag=v${version}\n`)
  }, 90_000)

  test.concurrent('a dry run with another tag stops', async () => {
    const wrong = await runTagStep(job, { TAG: 'pod-staging', EVENT: 'workflow_dispatch', DISPATCH_TAG: 'v999.0.0' })
    expect(wrong.status, wrong.output).not.toBe(0)
    expect(wrong.written).toBe('')
  }, 90_000)

  test.concurrent('a pushed tag is passed on', async () => {
    const push = await runTagStep(job, { TAG: `v${version}`, EVENT: 'push', DISPATCH_TAG: '' })
    expect(push.status, push.output).toBe(0)
    expect(push.written).toBe(`tag=v${version}\n`)
  }, 90_000)

  // The input and a dispatch's branch name are data: they fail the tag check and never run as a command.
  for (const bad of INJECTIONS) {
    for (const env of [
      { TAG: 'pod-staging', EVENT: 'workflow_dispatch', DISPATCH_TAG: bad },
      { TAG: bad, EVENT: 'workflow_dispatch', DISPATCH_TAG: `v${version}` },
      { TAG: bad, EVENT: 'push', DISPATCH_TAG: '' },
    ]) {
      test.concurrent(`runs no input as a command: ${JSON.stringify(env)}`, async () => {
        const run = await runTagStep(job, env)
        expect(run.output).not.toMatch(RAN)
        // A bad branch name on a dispatch with a good input is not checked: only the input is.
        if (env.EVENT === 'workflow_dispatch' && env.DISPATCH_TAG === `v${version}`) return
        expect(run.status, run.output).not.toBe(0)
        expect(run.written, run.output).toBe('')
      }, 90_000)
    }
  }
}
