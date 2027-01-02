import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, test } from 'vitest'
import { parse } from 'yaml'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..')
const read = (name: string) => {
  const file = join(ROOT, '.github', 'workflows', name)
  return existsSync(file) ? readFileSync(file, 'utf8') : ''
}

type Step = { id?: string; name?: string; uses?: string; run?: string; if?: string; shell?: string; 'working-directory'?: string; with?: Record<string, unknown>; env?: Record<string, unknown> }
type Job = { name?: string; if?: string; permissions?: unknown; 'runs-on'?: string; strategy?: { 'fail-fast'?: boolean; matrix?: Record<string, unknown> }; steps?: Step[] }
type Workflow = { on?: Record<string, { branches?: string[]; types?: string[] } | null>; permissions?: Record<string, string>; concurrency?: { group?: string; 'cancel-in-progress'?: boolean }; jobs?: Record<string, Job> }

const ci = () => parse(read('pod-ci.yml')) as Workflow

// A ready PR into main and a push to main run everything, and a draft runs nothing (.openaflow/workflows/claude-pod/state/decisions/ci.md, Decision 8).
// ready_for_review starts the tests with no new push. converted_to_draft starts a run that skips every job, and that run
// cancels the one that is still going. A newer run cancels the older one of the same PR, or of main: github.ref differs between each of them. PRs from forks
// run it too, so never pull_request_target, no secret, and a read-only token.
const expectTriggers = (flow: Workflow) => {
  expect(flow.on).toEqual({
    pull_request: { branches: ['main'], types: ['opened', 'synchronize', 'reopened', 'ready_for_review', 'converted_to_draft'] },
    push: { branches: ['main'] },
  })
  // pull-requests: the gate reads the PR's file list.
  expect(flow.permissions).toEqual({ contents: 'read', 'pull-requests': 'read' })
  for (const [name, job] of Object.entries(flow.jobs ?? {})) expect(job, name).not.toHaveProperty('permissions')
  expect(read('pod-ci.yml')).not.toMatch(/secrets\./)
  expect(flow.concurrency).toEqual({ group: 'pod-ci-${{ github.ref }}', 'cancel-in-progress': true })
}

/** On a push there is no PR, so this is true there too. Every other skip is of a step: a skipped matrix job never reports the names that the ruleset requires. */
const NOT_A_DRAFT = 'github.event.pull_request.draft != true'
const RUNS = "steps.gate.outputs.skip != 'true'"

/** The two halves of the desktop tests. They run side by side, so neither one needs the other. */
const HALVES = ['e2e-1', 'e2e-2'] as const
/** The files both systems run unpackaged. A name ends in `.test` where the bare name would pick a second file too. */
const UNPACKAGED = ['real-start', 'real-pty-proof', 'real-terminal.test', 'real-session', 'real-terminal-tab', 'real-quit', 'real-resume', 'real-folder-bridge', 'real-settings', 'real-frame-links', 'real-token', 'real-send']
/** The exit proof and toast activation are Windows only, and each test skips elsewhere. */
const WINDOWS_ONLY = ['real-exit', 'real-toast']
/** The files that also run on the packaged app, most with only some of their tests. real-start runs Electron's own binary on dist/main.cjs, so it can't. */
const PACKAGED = ['real-pty-proof', 'real-terminal.test', 'real-session', 'real-resume']
/** Run by hand only. A new real-*.test.ts file goes in a half of pod-ci.yml, or here. */
const NOT_IN_CI = ['real-layout']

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
    expect(job?.name).toBe('unit (${{ matrix.os }})')
    expect(job?.['runs-on']).toBe('${{ matrix.os }}')
    expect(job?.strategy?.['fail-fast']).toBe(false)
    expect(job?.strategy?.matrix?.os).toEqual(['windows-latest', 'ubuntu-latest'])
    const steps = (job?.steps ?? []).slice(1)
    // Only pnpm verify: no display, no Electron binary, no sysctl.
    expect(steps.filter((s) => s.run !== undefined).map((s) => s.run)).toEqual(['pnpm install --frozen-lockfile', 'pnpm verify'])
  })

  test.each(['unit', ...HALVES])('%s runs on no draft, and the docs-only gate skips each of its steps', (name) => {
    const jobs = ci().jobs
    const job = jobs?.[name]
    expect(job?.if).toBe(NOT_A_DRAFT)
    const [gate, ...steps] = job?.steps ?? []
    // The one gate, whose script the tests below run.
    expect(gate).toEqual(jobs?.unit?.steps?.[0])
    expect(gate?.id).toBe('gate')
    expect(gate?.if).toBeUndefined()
    // Each later step runs when the gate gives no answer.
    for (const s of steps) expect(s.if?.split(' && ')[0], s.uses ?? s.run).toBe(RUNS)
  })

  test('the gate takes event values through env only', () => {
    const gate = ci().jobs?.unit?.steps?.find((s) => s.id === 'gate')
    expect(gate?.shell).toBe('bash')
    expect(gate?.run).not.toContain('${{')
    expect(gate?.env).toEqual({
      GH_TOKEN: '${{ github.token }}',
      EVENT: '${{ github.event_name }}',
      REPO: '${{ github.repository }}',
      PR: '${{ github.event.pull_request.number }}',
      CHANGED: '${{ github.event.pull_request.changed_files }}',
    })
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
    const windowsOnly = steps.filter((s) => s.if !== RUNS)
    expect(names(steps.filter((s) => s.if === RUNS && !isPackaged(s)))).toEqual([...UNPACKAGED].sort())
    expect(names(steps.filter((s) => s.if === RUNS && isPackaged(s)))).toEqual([...PACKAGED].sort())
    expect(names(windowsOnly)).toEqual(WINDOWS_ONLY)
    for (const s of windowsOnly) {
      expect(s.if).toBe(`${RUNS} && runner.os == 'Windows'`)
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
    expect(steps[at(/sysctl -w kernel\.apparmor_restrict_unprivileged_userns=0/)]?.if).toBe(`${RUNS} && runner.os == 'Linux'`)
    const firstTest = steps.findIndex((s) => testName(s) !== undefined)
    const order = [at(/pnpm install/), at(/electron\/install\.js/), at(/sysctl/), at(/^pnpm build$/), firstTest]
    expect(order.every((i) => i >= 0), JSON.stringify(order)).toBe(true)
    expect([...order].sort((a, b) => a - b)).toEqual(order)

    // The display for Linux, on every step that Linux runs.
    for (const s of steps.filter((s) => testName(s) !== undefined && s.if === RUNS)) expect(s.run).toMatch(/^\$\{\{ matrix\.display \}\} pnpm test:electron real-[a-z-]+(\.test)?$/)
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
    expect(steps[pack]?.if).toBe(RUNS)
    expect(pack).toBeLessThan(steps.findIndex(isPackaged))
    for (const s of steps.filter(isPackaged)) expect(s.env?.OPENAFLOW_PACKAGED_APP).toBe('${{ github.workspace }}/${{ matrix.app }}')
    const include = (jobs?.['e2e-2']?.strategy?.matrix?.include ?? []) as { app: string }[]
    expect(include.map((m) => m.app)).toEqual(['packages/desktop/release/win-unpacked/OpenAFlow.exe', 'packages/desktop/release/linux-unpacked/openaflow'])
  })
})

// On a ready PR every job starts, because the ruleset on main requires its checks (.openaflow/workflows/claude-pod/state/decisions/ci.md, Decisions 7 and 8).
// The gate alone decides whether it tests. Its script runs here as GitHub runs it, with a fake gh that applies the
// script's own --jq with jq. Git Bash by its full path: a bare `bash` on Windows can be WSL's.
const BASH = process.platform === 'win32' ? join(process.env.ProgramFiles ?? 'C:\\Program Files', 'Git', 'bin', 'bash.exe') : 'bash'
const hasJq = spawnSync(BASH, ['-c', 'command -v jq'], { windowsHide: true }).status === 0
const FAKE_GH = `gh() {
  printf '%s\\n' "$@" > args
  jq -r "\${@: -1}" files.json | tr -d '\\r'
  # A failed call has printed the pages before the failure.
  [ -z "$GH_FAIL" ]
}
`

type PrFile = { filename: string; previous_filename?: string }
const runGate = (files: PrFile[], o: { event?: string; changed?: number; fail?: boolean } = {}) => {
  const dir = mkdtempSync(join(tmpdir(), 'ci-gate-'))
  try {
    const script = ci().jobs?.unit?.steps?.find((s) => s.id === 'gate')?.run ?? ''
    writeFileSync(join(dir, 'gate.sh'), FAKE_GH + script)
    writeFileSync(join(dir, 'files.json'), JSON.stringify(files))
    writeFileSync(join(dir, 'output'), '')
    const env = { ...process.env, EVENT: o.event ?? 'pull_request', REPO: 'o/r', PR: '7', CHANGED: String(o.changed ?? files.length), GH_FAIL: o.fail ? '1' : '', GITHUB_OUTPUT: join(dir, 'output') }
    const done = spawnSync(BASH, ['--noprofile', '--norc', '-eo', 'pipefail', 'gate.sh'], { cwd: dir, env, encoding: 'utf8', windowsHide: true })
    expect(done.status, done.stderr).toBe(0)
    return {
      skip: readFileSync(join(dir, 'output'), 'utf8').includes('skip=true'),
      log: done.stdout,
      args: existsSync(join(dir, 'args')) ? readFileSync(join(dir, 'args'), 'utf8') : '',
    }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

// A machine without jq skips this; CI has it, so there it never skips.
describe.skipIf(!hasJq && !process.env.CI)('the docs-only gate', () => {
  const STATE = '.openaflow/workflows/claude-pod/state'
  const DOCS = [{ filename: `${STATE}/decisions.md` }, { filename: `${STATE}/ideas/a b.md` }]

  test("skips a PR that changes only pod's state folder, and says so", () => {
    // A rename inside the folder counts too.
    const { skip, log, args } = runGate([...DOCS, { filename: `${STATE}/sprints/archive/a.md`, previous_filename: `${STATE}/sprints/a.md` }])
    expect(skip).toBe(true)
    expect(log).toContain('Tests skipped')
    // Every page of this PR's files.
    expect(args.split('\n')).toEqual(expect.arrayContaining(['api', '--paginate', 'repos/o/r/pulls/7/files?per_page=100']))
  })

  test.each<[string, PrFile[], Parameters<typeof runGate>[1]?]>([
    ['docs and code', [...DOCS, { filename: 'packages/web/src/main.tsx' }]],
    ["the workflow's version", [...DOCS, { filename: '.openaflow/workflows/claude-pod/workflow.json' }]],
    ['another file in .openaflow/', [{ filename: '.openaflow/workflows/claude-pod/skills/task/SKILL.md' }]],
    ["another workflow's state folder", [{ filename: '.openaflow/workflows/other/state/a.md' }]],
    ['a folder whose name starts with state', [{ filename: `${STATE}-old/a.md` }]],
    ['a name that only looks like .openaflow/', [{ filename: `x${STATE.slice(1)}/a.md` }]],
    ['the old pod-docs/ folder', [{ filename: 'pod-docs/a.md' }]],
    ['a fixture with the state folder in its path', [{ filename: `packages/model/fixtures/x/${STATE}/a.md` }]],
    ['a rename out of the state folder', [{ filename: 'README.md', previous_filename: `${STATE}/a.md` }]],
    ['a rename into the state folder', [{ filename: `${STATE}/a.md`, previous_filename: 'README.md' }]],
    ['a move from pod-docs/ into the state folder', [{ filename: `${STATE}/a.md`, previous_filename: 'pod-docs/a.md' }]],
    ['a move from the state folder into a fixture', [{ filename: `packages/model/fixtures/x/${STATE}/a.md`, previous_filename: `${STATE}/a.md` }]],
    ['an API error', DOCS, { fail: true }],
    ['fewer files read than the PR changes', DOCS, { changed: 3001 }],
    ['more files read than the PR changes', [...DOCS, { filename: 'package.json' }], { changed: 2 }],
    ['an empty list', [], { changed: 0 }],
    ['a push', DOCS, { event: 'push' }],
  ])('runs the tests for %s', (_, files, options) => {
    expect(runGate(files, options).skip).toBe(false)
  })
})
