import { execFile } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, test } from 'vitest'
import { parse } from 'yaml'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..')
/** A workflow file's text, or an empty string when there is none. */
const read = (name: string) => {
  const file = join(ROOT, '.github', 'workflows', name)
  return existsSync(file) ? readFileSync(file, 'utf8') : ''
}

type Step = { id?: string; name?: string; uses?: string; run?: string; with?: Record<string, unknown>; env?: Record<string, unknown> }
type Job = { 'runs-on'?: string; if?: string; needs?: string | string[]; outputs?: Record<string, string>; permissions?: Record<string, string>; env?: unknown; steps?: Step[] }
type Input = { description?: string; required?: boolean; default?: unknown; type?: string }
type Workflow = { name?: string; on?: Record<string, { tags?: string[]; branches?: string[]; inputs?: Record<string, Input> } | null>; permissions?: unknown; env?: unknown; jobs?: Record<string, Job> }

const text = read('release.yml')
const flow = (parse(text) ?? {}) as Workflow
const stepsOf = (job: string) => flow.jobs?.[job]?.steps ?? []
const BUILDS = ['build', 'build-linux'] as const

/**
 * Runs a shell line to its end. It rejects when the shell can't start or passes the limit, so neither one reads as a
 * step that said no.
 */
const runShell = (shell: string, args: string[], o: { cwd: string; env: Record<string, string> }) =>
  new Promise<{ status: number; output: string }>((resolve, reject) => {
    execFile(shell, args, { cwd: o.cwd, env: { ...process.env, ...o.env }, windowsHide: true, timeout: 60_000 }, (err, stdout, stderr) => {
      const status = err ? err.code : 0
      if (typeof status === 'number') resolve({ status, output: `${stdout}${stderr}` })
      else reject(new Error(`${shell} gave no exit code: ${err?.message}\n${stdout}${stderr}`))
    })
  })

const allSteps = () => Object.keys(flow.jobs ?? {}).flatMap(stepsOf)
const indexOfRun = (steps: Step[], pattern: RegExp) => steps.findIndex((s) => pattern.test(s.run ?? ''))
/** The one gate in front of a write token: a pushed version tag, never a manual run, even on a tag ref. */
const TAG_PUSH_ONLY = "github.event_name == 'push' && startsWith(github.ref, 'refs/tags/v')"
const uploadPaths = (job: string) =>
  String(stepsOf(job).find((s) => s.uses?.startsWith('actions/upload-artifact@'))?.with?.path ?? '')
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
    .sort()

/** The tag check's inputs: on a push the tag; on a manual run the event says so, and the input picks the tag. */
const TAG_ENV = { TAG: '${{ github.ref_name }}', EVENT: '${{ github.event_name }}', DISPATCH_TAG: '${{ inputs.tag }}' }

/** GitHub's filter glob, as far as this file uses it: `[0-9]+` repeats and the rest is literal. */
const matchesGlob = (glob: string, ref: string) => new RegExp(`^${glob.replaceAll('.', '\\.')}$`).test(ref)

describe('release.yml', () => {
  test('runs on a version tag, or by hand with one optional tag input', () => {
    expect(flow.name).toBe('release')
    expect(Object.keys(flow.on ?? {}).sort()).toEqual(['push', 'workflow_dispatch'])
    const inputs = flow.on?.workflow_dispatch?.inputs ?? {}
    expect(Object.keys(inputs)).toEqual(['tag'])
    expect(inputs.tag?.type).toBe('string')
    expect(inputs.tag?.required).toBe(false)
    // Empty means v<package version>; see runTag in release-rules.ts.
    expect(inputs.tag?.default ?? '').toBe('')
    expect(Object.keys(flow.on?.push ?? {})).toEqual(['tags'])
    const globs = flow.on?.push?.tags ?? []
    expect(globs).toHaveLength(1)
    const matches = (ref: string) => globs.some((glob) => matchesGlob(glob, ref))
    expect(matches('v1.2.3')).toBe(true)
    expect(matches('v10.20.30')).toBe(true)
    for (const ref of ['v1.2', 'v1.2.3-beta', 'v1.2.3.4', '1.2.3', 'vx.y.z']) expect(matches(ref), ref).toBe(false)
  })

  test('each job runs on its system, with Node 22, and pnpm from packageManager', () => {
    expect(Object.keys(flow.jobs ?? {}).sort()).toEqual(['build', 'build-linux', 'check-files', 'check-main', 'publish'])
    expect(flow.jobs?.['check-main']?.['runs-on']).toBe('ubuntu-latest')
    expect(flow.jobs?.['check-files']?.['runs-on']).toBe('windows-latest')
    expect(flow.jobs?.build?.['runs-on']).toBe('windows-latest')
    expect(flow.jobs?.['build-linux']?.['runs-on']).toBe('ubuntu-latest')
    expect(flow.jobs?.publish?.['runs-on']).toBe('windows-latest')
    for (const job of BUILDS) {
      const build = stepsOf(job)
      const node = build.find((s) => s.uses?.startsWith('actions/setup-node@'))
      expect(node?.with?.['node-version'], job).toBe(22)
      const pnpm = build.find((s) => s.uses?.startsWith('pnpm/action-setup@'))
      expect(pnpm, job).toBeDefined()
      expect(pnpm?.with?.version, job).toBeUndefined()
      expect(indexOfRun(build, /pnpm install --frozen-lockfile/), job).toBeGreaterThanOrEqual(0)
    }
  })

  test('actions are pinned', () => {
    const lines = text.split('\n').filter((l) => /^\s*(?:-\s*)?uses:/.test(l))
    expect(lines.length).toBeGreaterThanOrEqual(5)
    for (const line of lines) expect(line).toMatch(/uses:\s*[\w.-]+\/[\w.-]+@[0-9a-f]{40} # v\d+\.\d+\.\d+\s*$/)
  })

  test('no dependency cache', () => {
    for (const job of ['check-main', ...BUILDS]) {
      const node = stepsOf(job).find((s) => s.uses?.startsWith('actions/setup-node@'))
      // setup-node can turn on its own cache from the packageManager field unless this is false.
      expect(node?.with?.['package-manager-cache'], job).toBe(false)
      expect(node?.with?.cache, job).toBeUndefined()
      const pnpm = stepsOf(job).find((s) => s.uses?.startsWith('pnpm/action-setup@'))
      expect(pnpm?.with?.cache ?? false, job).toBe(false)
    }
    expect(allSteps().filter((s) => s.uses?.startsWith('actions/cache'))).toEqual([])
  })

  test('checkout keeps no credentials', () => {
    for (const job of ['check-main', ...BUILDS]) {
      const checkouts = stepsOf(job).filter((s) => s.uses?.startsWith('actions/checkout@'))
      expect(checkouts, job).toHaveLength(1)
      expect(checkouts[0]?.with?.['persist-credentials'], job).toBe(false)
    }
    expect(allSteps().filter((s) => s.uses?.startsWith('actions/checkout@'))).toHaveLength(3)
  })

  test('least-privilege token', () => {
    expect(flow.permissions).toEqual({})
    expect(flow.jobs?.build?.permissions).toEqual({ contents: 'read' })
    expect(flow.jobs?.['build-linux']?.permissions).toEqual({ contents: 'read' })
    expect(flow.jobs?.publish?.permissions).toEqual({ contents: 'write' })
    // It reads main and the pod-ci runs, and can change nothing.
    expect(flow.jobs?.['check-main']?.permissions).toEqual({ contents: 'read', actions: 'read' })
    // The check of the five files runs on a manual run too, so it holds no token at all.
    expect(flow.jobs?.['check-files']?.permissions).toEqual({})
    // The token is on two steps only: the read-only check of main, and the one that makes the release.
    const tokened = allSteps().filter((s) => /github\.token|secrets\./.test(JSON.stringify(s)))
    expect(tokened).toHaveLength(2)
    expect(tokened[0]?.run).toMatch(/release-gate/)
    expect(stepsOf('check-main')).toContain(tokened[0])
    expect(tokened[1]?.run).toMatch(/gh release create/)
    expect(stepsOf('publish')).toContain(tokened[1])
    expect(flow.jobs?.['check-main']?.env).toBeUndefined()
    expect(flow.env).toBeUndefined()
    expect(flow.jobs?.publish?.env).toBeUndefined()
    expect(flow.jobs?.build?.env).toBeUndefined()
    expect(flow.jobs?.['check-files']?.env).toBeUndefined()
    expect(flow.jobs?.['build-linux']?.env).toBeUndefined()
  })

  test('only a pushed version tag reaches a write token', () => {
    const writers = Object.entries(flow.jobs ?? {}).filter(([, job]) => Object.values(job.permissions ?? {}).includes('write'))
    expect(writers.map(([name]) => name)).toEqual(['publish'])
    // The gate is on the job, so a manual run never gets the token. A manual run on a tag ref is not a push.
    for (const [name, job] of writers) expect(job.if, name).toBe(TAG_PUSH_ONLY)
    for (const step of stepsOf('publish')) expect(step, 'no step-level gate to miss').not.toHaveProperty('if')
    // The other jobs run on both events.
    for (const name of ['check-main', ...BUILDS, 'check-files']) expect(flow.jobs?.[name]?.if, name).toBeUndefined()
    // Only publish names gh release, and nothing else creates a tag or uploads to a release.
    const releasing = Object.entries(flow.jobs ?? {}).filter(([, job]) => (job.steps ?? []).some((s) => /gh release|git tag|git push|--publish/.test(JSON.stringify(s))))
    expect(releasing.map(([name]) => name)).toEqual(['publish'])
  })

  test('both builds wait for the check of main', () => {
    expect(flow.jobs?.['check-main']?.needs).toBeUndefined()
    // A build with no `if` is skipped when check-main fails, and then so are check-files and publish.
    for (const job of BUILDS) expect([flow.jobs?.[job]?.needs ?? []].flat(), job).toEqual(['check-main'])
    const steps = stepsOf('check-main')
    for (const step of steps) for (const key of ['if', 'continue-on-error']) expect(step).not.toHaveProperty(key)
    expect(flow.jobs?.['check-main']).not.toHaveProperty('continue-on-error')
    // GitHub's own env carries the event and the commit. Nothing is installed, so no package's code sees the token.
    expect(steps.filter((s) => s.run !== undefined)).toEqual([{ name: 'Check that main holds the commit and its pod-ci run succeeded', run: 'node packages/desktop/scripts/release-gate.ts', env: { GH_TOKEN: '${{ github.token }}' } }])
    expect(steps.find((s) => s.uses?.startsWith('actions/setup-node@'))?.with?.['node-version']).toBe(22)
    // It asks for the runs of the file pod-ci.yml, on pushes to main. A PR's run is not one of them.
    expect((parse(read('pod-ci.yml')) as Workflow).on?.push).toEqual({ branches: ['main'] })
  })

  test('publish waits for the check of both builds\' files', () => {
    expect([...(flow.jobs?.['check-files']?.needs ?? [])].sort()).toEqual(['build', 'build-linux'])
    expect([flow.jobs?.publish?.needs ?? []].flat()).toEqual(['check-files'])
    for (const job of ['check-files', 'publish']) {
      const steps = stepsOf(job)
      expect(steps.length, job).toBeGreaterThan(0)
      expect(steps.filter((s) => s.uses?.startsWith('actions/checkout@')), job).toEqual([])
      // No code from the repo: only the download, PowerShell, and gh itself.
      expect(steps.filter((s) => /\bpnpm\b|\bnode\b|\btsx\b/.test(s.run ?? '')), job).toEqual([])
    }
  })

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
  /**
   * Runs `echo PWNED` in a cmd.exe or sh line that holds it bare (the first one) or in double quotes (the second). Each
   * then prints a line that is only PWNED, and the line itself ends well, so no error hides that output.
   */
  const BAD = `v${version} & echo PWNED & echo " & echo PWNED & echo "`
  const RAN = /^\s*PWNED\s*$/m

  // Each case starts a shell, pnpm, and tsx, so the cases run at the same time. bash on Windows can be the WSL launcher, so
  // the Linux step runs on Linux only (the ubuntu unit job).
  describe.each(BUILDS.filter((job) => job === 'build' || process.platform === 'linux'))('the tag check of %s', (job) => {
    test.concurrent('a dry run with no input passes the version tag on', async () => {
      const dry = await runTagStep(job, { TAG: 'pod-staging', EVENT: 'workflow_dispatch', DISPATCH_TAG: '' })
      expect(dry.status, dry.output).toBe(0)
      expect(dry.written).toBe(`tag=v${version}\n`)
    }, 90_000)

    test.concurrent('a pushed tag is passed on', async () => {
      const push = await runTagStep(job, { TAG: `v${version}`, EVENT: 'push', DISPATCH_TAG: '' })
      expect(push.status, push.output).toBe(0)
      expect(push.written).toBe(`tag=v${version}\n`)
    }, 90_000)

    // The input, a dispatch's branch name, and a pushed tag are data: they fail the tag check and never run as a command.
    test.concurrent.each([
      { TAG: BAD, EVENT: 'workflow_dispatch', DISPATCH_TAG: BAD },
      { TAG: BAD, EVENT: 'push', DISPATCH_TAG: '' },
    ])('runs no input as a command: $EVENT', async (env) => {
      const run = await runTagStep(job, env)
      expect(run.output).not.toMatch(RAN)
      expect(run.status, run.output).not.toBe(0)
      expect(run.written, run.output).toBe('')
    }, 90_000)
  })

  describe('check-files names the five files a release needs, on both events', () => {
    const steps = stepsOf('check-files')
    const check = steps.find((s) => s.run !== undefined)

    test('it takes both builds\' files and the checked tag', () => {
      const download = steps.filter((s) => s.uses?.startsWith('actions/download-artifact@'))
      expect(download).toHaveLength(1)
      expect(download[0]?.with).toEqual({ pattern: 'release-files-*', 'merge-multiple': true, path: 'release-files' })
      // The tag comes from build, which checked it: the pushed tag, or a manual run's input or v<package version>.
      expect(flow.jobs?.build?.outputs).toEqual({ tag: '${{ steps.tag.outputs.tag }}' })
      expect(check?.env).toEqual({ TAG: '${{ needs.build.outputs.tag }}' })
      expect(steps.indexOf(check!)).toBeGreaterThan(steps.indexOf(download[0]!))
    })

    /** Runs the step as GitHub runs a pwsh step, in a folder with these files. */
    const runCheck = async (tag: string, names: readonly string[]) => {
      const work = mkdtempSync(join(tmpdir(), 'openaflow-check-files-'))
      try {
        mkdirSync(join(work, 'release-files'))
        for (const name of names) writeFileSync(join(work, 'release-files', name), 'x')
        return await runShell('pwsh', ['-NoProfile', '-NonInteractive', '-Command', `$ErrorActionPreference = 'stop'\n${check?.run ?? ''}`], { cwd: work, env: { TAG: tag } })
      } finally {
        rmSync(work, { recursive: true, force: true })
      }
    }
    const five = ['openaflow-setup-0.1.0.exe', 'openaflow-setup-0.1.0.exe.blockmap', 'latest.yml', 'openaflow-0.1.0-x86_64.AppImage', 'latest-linux.yml']

    test.concurrent('the five files pass', async () => {
      const good = await runCheck('v0.1.0', five)
      expect(good.status, good.output).toBe(0)
    }, 90_000)

    for (const [why, tag, names] of [
      ['one missing', 'v0.1.0', five.slice(1)],
      ['one more', 'v0.1.0', [...five, 'openaflow-setup-0.0.9.exe']],
      ['another version', 'v0.1.1', five],
      ['a wrong name', 'v0.1.0', [...five.slice(0, 4), 'latest-mac.yml']],
      ['no files', 'v0.1.0', []],
      ['no tag', '', five],
    ] as const) {
      test.concurrent(`${why} stops`, async () => {
        const bad = await runCheck(tag, names)
        expect(bad.status, bad.output).not.toBe(0)
      }, 90_000)
    }
  })

  test('build checks and never publishes', () => {
    for (const job of BUILDS) expect(stepsOf(job).filter((s) => /gh release|--publish|GH_TOKEN|GITHUB_TOKEN/.test(JSON.stringify(s))), job).toEqual([])
    const build = stepsOf('build')
    // Only env carries the values: pnpm passes arguments through a cmd.exe or sh line.
    const tag = indexOfRun(build, /^pnpm release:check --tag-from-env$/)
    const verify = indexOfRun(build, /^pnpm verify$/m)
    const pack = indexOfRun(build, /^pnpm package$/m)
    const check = indexOfRun(build, /^pnpm release:check packages\/desktop\/release$/m)
    const upload = build.findIndex((s) => s.uses?.startsWith('actions/upload-artifact@'))
    expect(tag).toBeGreaterThanOrEqual(0)
    expect(verify).toBeGreaterThan(tag)
    expect(pack).toBeGreaterThan(verify)
    expect(check).toBeGreaterThan(pack)
    expect(upload).toBeGreaterThan(check)
    expect(build.filter((s) => /gh release|--publish|GH_TOKEN|GITHUB_TOKEN/.test(JSON.stringify(s)))).toEqual([])
    // The tag reaches the shell through env, never pasted into a script. So does a manual run's input.
    expect(build[tag]?.env).toEqual(TAG_ENV)
    expect(build[tag]?.id).toBe('tag')
    expect(allSteps().filter((s) => (s.run ?? '').includes('${{'))).toEqual([])
  })

  test('only the three named files are uploaded, and a missing one fails', () => {
    const upload = stepsOf('build').find((s) => s.uses?.startsWith('actions/upload-artifact@'))
    expect(upload?.with?.['if-no-files-found']).toBe('error')
    expect(uploadPaths('build')).toEqual(['packages/desktop/release/latest.yml', 'packages/desktop/release/openaflow-setup-*.exe', 'packages/desktop/release/openaflow-setup-*.exe.blockmap'])
  })

  test('a tag also builds Linux', () => {
    const job = flow.jobs?.['build-linux']
    expect(job?.['runs-on']).toBe('ubuntu-latest')
    const steps = stepsOf('build-linux')
    const tag = indexOfRun(steps, /^pnpm release:check --tag-from-env$/)
    const verify = indexOfRun(steps, /^pnpm verify$/m)
    const pack = indexOfRun(steps, /^pnpm package$/m)
    // Electron's sandbox needs unprivileged user namespaces, which AppArmor limits on Ubuntu 24.04.
    const sysctl = indexOfRun(steps, /^sudo sysctl -w kernel\.apparmor_restrict_unprivileged_userns=0$/m)
    const check = indexOfRun(steps, /^xvfb-run -a pnpm release:check packages\/desktop\/release$/m)
    const upload = steps.findIndex((s) => s.uses?.startsWith('actions/upload-artifact@'))
    const order = [tag, verify, pack, sysctl, check, upload]
    expect(order.every((i) => i >= 0), JSON.stringify(order)).toBe(true)
    expect([...order].sort((a, b) => a - b)).toEqual(order)
    expect(steps[tag]?.env).toEqual(TAG_ENV)
    const install = steps[indexOfRun(steps, /pnpm install --frozen-lockfile/)]
    expect(install?.env?.ELECTRON_SKIP_BINARY_DOWNLOAD).toBe('1')

    // It uploads the AppImage and latest-linux.yml only, under its own name.
    const up = steps[upload]
    expect(up?.with?.['if-no-files-found']).toBe('error')
    expect(uploadPaths('build-linux')).toEqual(['packages/desktop/release/latest-linux.yml', 'packages/desktop/release/openaflow-*-x86_64.AppImage'])
    const names = BUILDS.map((j) => stepsOf(j).find((s) => s.uses?.startsWith('actions/upload-artifact@'))?.with?.name)
    expect(names).toEqual(['release-files-windows', 'release-files-linux'])

    // publish takes both builds' files into one folder, and needs all five.
    const download = stepsOf('publish').filter((s) => s.uses?.startsWith('actions/download-artifact@'))
    expect(download).toHaveLength(1)
    expect(download[0]?.with).toEqual({ pattern: 'release-files-*', 'merge-multiple': true, path: 'release-files' })
    const create = stepsOf('publish').find((s) => /gh release create/.test(s.run ?? ''))
    expect(create?.run).toMatch(/if \(\$files\.Count -ne 5\) \{ throw "expected 5 files/)

    // Every action, the new job's too, stays pinned to a commit.
    const uses = steps.filter((s) => s.uses !== undefined)
    expect(uses.length).toBeGreaterThanOrEqual(4)
    for (const line of text.split('\n').filter((l) => /^\s*(?:-\s*)?uses:/.test(l))) expect(line).toMatch(/uses:\s*[\w.-]+\/[\w.-]+@[0-9a-f]{40} # v\d+\.\d+\.\d+\s*$/)
  })

  test('a normal release', () => {
    const create = stepsOf('publish').find((s) => /gh release create/.test(s.run ?? ''))
    expect(create?.run).toMatch(/gh release create "\$env:TAG"/)
    // --verify-tag: a release never makes a tag of its own.
    expect(create?.run).toMatch(/--verify-tag/)
    expect(create?.env?.GH_TOKEN).toBe('${{ github.token }}')
    for (const step of allSteps()) expect(JSON.stringify(step)).not.toMatch(/--draft|--prerelease|--clobber|draft:|prerelease:/)
  })
})
