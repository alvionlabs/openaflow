import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, test } from 'vitest'
import { parse } from 'yaml'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..')
const read = (name: string) => {
  const file = join(ROOT, '.github', 'workflows', name)
  return existsSync(file) ? readFileSync(file, 'utf8') : ''
}

type Step = { name?: string; uses?: string; run?: string; if?: string; shell?: string; 'working-directory'?: string; with?: Record<string, unknown>; env?: Record<string, unknown> }
type Job = { name?: string; if?: string; permissions?: unknown; 'runs-on'?: string; strategy?: { 'fail-fast'?: boolean; matrix?: Record<string, unknown> }; steps?: Step[] }
type Workflow = { on?: Record<string, { branches?: string[] } | null>; permissions?: Record<string, string>; concurrency?: { group?: string; 'cancel-in-progress'?: boolean }; jobs?: Record<string, Job> }

const ci = () => parse(read('pod-ci.yml')) as Workflow

// A PR into main runs the fast checks, and a push to main runs everything (pod-docs/decisions/ci.md, Decision 6).
// A newer run cancels the older one of the same PR, or of main: github.ref differs between each of them. PRs from forks
// run it too, so never pull_request_target, no secret, and a read-only token.
const expectTriggers = (flow: Workflow) => {
  expect(flow.on).toEqual({ pull_request: { branches: ['main'] }, push: { branches: ['main'] } })
  expect(flow.permissions).toEqual({ contents: 'read' })
  for (const [name, job] of Object.entries(flow.jobs ?? {})) expect(job, name).not.toHaveProperty('permissions')
  expect(read('pod-ci.yml')).not.toMatch(/secrets\./)
  expect(flow.concurrency).toEqual({ group: 'pod-ci-${{ github.ref }}', 'cancel-in-progress': true })
}

/** The two halves of the desktop tests. They run side by side, so neither one needs the other. */
const HALVES = ['e2e-1', 'e2e-2'] as const
/** The files both systems run unpackaged. A name ends in `.test` where the bare name would pick a second file too. */
const UNPACKAGED = ['real-start', 'real-pty-proof', 'real-terminal.test', 'real-session', 'real-terminal-tab', 'real-quit', 'real-resume', 'real-folder-bridge', 'real-settings', 'real-frame-links']
/** Toast activation is Windows only, and the test skips elsewhere. */
const WINDOWS_ONLY = ['real-toast']
/** The files that also run on the packaged app, most with only some of their tests. real-start runs Electron's own binary on dist/main.cjs, so it can't. */
const PACKAGED = ['real-pty-proof', 'real-terminal.test', 'real-session', 'real-resume']
/** Run by hand only. A new real-*.test.ts file goes in a half of pod-ci.yml, or here. */
const NOT_IN_CI = ['real-exit', 'real-layout', 'real-token']

const realFiles = () => readdirSync(join(ROOT, 'packages', 'desktop', 'test', 'real')).filter((f) => /^real-.*\.test\.ts$/.test(f))
/** The name after `pnpm test:electron` in a step; empty when it names no file, undefined in any other step. */
const testName = (s: Step) => /test:electron\s*(.*)$/.exec(s.run ?? '')?.[1]
const isPackaged = (s: Step) => s.env?.OPENAFLOW_PACKAGED_APP !== undefined

describe('pod-ci.yml', () => {
  test('unit stays free of packaging', () => {
    const steps = ci().jobs?.unit?.steps ?? []
    const install = steps.find((s) => /pnpm install/.test(s.run ?? ''))
    expect(install?.env?.ELECTRON_SKIP_BINARY_DOWNLOAD).toBe('1')
    expect(steps.some((s) => s.run === 'pnpm verify')).toBe(true)
    expect(steps.filter((s) => /package|test:install|release:check|electron-builder/.test(s.run ?? ''))).toEqual([])
    const scripts = (JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as { scripts: Record<string, string> }).scripts
    expect(scripts.verify).not.toMatch(/package|test:install|release:check/)
  })

  test('verify builds the workflow before the tests', () => {
    // setup-routes.test.ts checks TEMPLATE_FOLDERS against the built workflow, and fails on CI without it.
    const scripts = (JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as { scripts: Record<string, string> }).scripts
    const steps = scripts.verify!.split('&&').map((s) => s.trim())
    const build = steps.indexOf('pnpm --filter @openaflow/workflow build')
    expect(build, scripts.verify).toBeGreaterThanOrEqual(0)
    expect(build, scripts.verify).toBeLessThan(steps.indexOf('pnpm test'))
  })

  test('unit on both systems', () => {
    const flow = ci()
    expectTriggers(flow)
    const job = flow.jobs?.unit
    // On a PR and on main.
    expect(job?.if).toBeUndefined()
    expect(job?.name).toBe('unit (${{ matrix.os }})')
    expect(job?.['runs-on']).toBe('${{ matrix.os }}')
    expect(job?.strategy?.['fail-fast']).toBe(false)
    expect(job?.strategy?.matrix?.os).toEqual(['windows-latest', 'ubuntu-latest'])
    const steps = job?.steps ?? []
    // Only pnpm verify: no display, no Electron binary, no sysctl.
    expect(steps.filter((s) => s.run !== undefined).map((s) => s.run)).toEqual(['pnpm install --frozen-lockfile', 'pnpm verify'])
    expect(steps.filter((s) => s.if !== undefined)).toEqual([])
  })

  test('the jobs are unit and the two halves of e2e', () => {
    const jobs = ci().jobs ?? {}
    expect(Object.keys(jobs).sort()).toEqual(['e2e-1', 'e2e-2', 'unit'])
    // Side by side: a half that waited for a job would add its time.
    for (const [name, job] of Object.entries(jobs)) expect(job, name).not.toHaveProperty('needs')
  })

  test('each real test file runs exactly once a system, in one of the halves', () => {
    const steps = HALVES.flatMap((half) => ci().jobs?.[half]?.steps ?? []).filter((s) => testName(s) !== undefined)
    const names = (of: Step[]) => of.map((s) => testName(s)).sort()
    const windowsOnly = steps.filter((s) => s.if !== undefined)
    expect(names(steps.filter((s) => s.if === undefined && !isPackaged(s)))).toEqual([...UNPACKAGED].sort())
    expect(names(steps.filter((s) => s.if === undefined && isPackaged(s)))).toEqual([...PACKAGED].sort())
    expect(names(windowsOnly)).toEqual(WINDOWS_ONLY)
    for (const s of windowsOnly) {
      expect(s.if).toBe("runner.os == 'Windows'")
      expect(isPackaged(s)).toBe(false)
    }
    // Each name picks one file, so each step's log and result name one file.
    const files = realFiles()
    const picked = (name: string) => files.filter((f) => f.includes(name))
    for (const s of steps) expect(picked(testName(s)!), s.run).toHaveLength(1)
    // Every file on disk runs in CI or is on the list of those that don't.
    expect([...UNPACKAGED, ...WINDOWS_ONLY, ...NOT_IN_CI].flatMap(picked).sort()).toEqual(files.sort())
  })

  test.each(HALVES)('%s sets up both systems for the real app', (half) => {
    const flow = ci()
    expectTriggers(flow)
    const job = flow.jobs?.[half]
    // On main only: a PR doesn't wait for the desktop tests.
    expect(job?.if).toBe("github.event_name == 'push'")
    expect(job?.name).toBe(`e2e ${half.slice(-1)}/2 (\${{ matrix.os }})`)
    expect(job?.['runs-on']).toBe('${{ matrix.os }}')
    expect(job?.strategy?.['fail-fast']).toBe(false)
    const include = (job?.strategy?.matrix?.include ?? []) as { os: string; display: string; app?: string }[]
    expect(include.map((m) => [m.os, m.display])).toEqual([['windows-latest', ''], ['ubuntu-latest', 'xvfb-run -a']])

    const steps = job?.steps ?? []
    const at = (pattern: RegExp) => steps.findIndex((s) => pattern.test(s.run ?? ''))
    // This job needs Electron's binary, which pnpm's skipped install script would fetch.
    expect(steps[at(/pnpm install --frozen-lockfile/)]?.env?.ELECTRON_SKIP_BINARY_DOWNLOAD).toBeUndefined()
    expect(steps[at(/node node_modules\/electron\/install\.js/)]?.['working-directory']).toBe('packages/desktop')
    expect(steps[at(/sysctl -w kernel\.apparmor_restrict_unprivileged_userns=0/)]?.if).toBe("runner.os == 'Linux'")
    const firstTest = steps.findIndex((s) => testName(s) !== undefined)
    const order = [at(/pnpm install/), at(/electron\/install\.js/), at(/sysctl/), at(/^pnpm build$/), firstTest]
    expect(order.every((i) => i >= 0), JSON.stringify(order)).toBe(true)
    expect([...order].sort((a, b) => a - b)).toEqual(order)

    // The display for Linux, on every step that Linux runs.
    for (const s of steps.filter((s) => testName(s) !== undefined && s.if === undefined)) expect(s.run).toMatch(/^\$\{\{ matrix\.display \}\} pnpm test:electron real-[a-z-]+(\.test)?$/)
    // A test-hooks build never leaves the runner.
    expect(steps.filter((s) => /upload-artifact|release:check|gh release/.test(`${s.uses ?? ''} ${s.run ?? ''}`))).toEqual([])
  })

  test('e2e-2 packages the app before its packaged runs', () => {
    const jobs = ci().jobs
    // The installer build runs nowhere else before a release.
    const packs = HALVES.map((half) => (jobs?.[half]?.steps ?? []).filter((s) => /pnpm package/.test(s.run ?? '')).map((s) => s.run))
    expect(packs).toEqual([[], ['pnpm package --test-hooks']])
    // Only the job with the package step has the packaged app.
    expect((jobs?.['e2e-1']?.steps ?? []).filter(isPackaged)).toEqual([])
    const steps = jobs?.['e2e-2']?.steps ?? []
    const pack = steps.findIndex((s) => s.run === 'pnpm package --test-hooks')
    expect(steps[pack]?.if).toBeUndefined()
    expect(pack).toBeLessThan(steps.findIndex(isPackaged))
    for (const s of steps.filter(isPackaged)) expect(s.env?.OPENAFLOW_PACKAGED_APP).toBe('${{ github.workspace }}/${{ matrix.app }}')
    const include = (jobs?.['e2e-2']?.strategy?.matrix?.include ?? []) as { app: string }[]
    expect(include.map((m) => m.app)).toEqual(['packages/desktop/release/win-unpacked/OpenAFlow.exe', 'packages/desktop/release/linux-unpacked/openaflow'])
  })
})
