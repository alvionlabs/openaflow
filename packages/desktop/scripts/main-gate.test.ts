// The gate runs as release.yml runs it, `node release-gate.ts`, against a fake GitHub API on this machine.

import { spawn } from 'node:child_process'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, test } from 'vitest'
import { checkMainRuns, type CiRun } from './main-gate.ts'

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), 'release-gate.ts')
const SHA = 'a'.repeat(40)
const OTHER = 'b'.repeat(40)

const run = (over: Partial<CiRun> = {}): CiRun => ({
  id: 11,
  event: 'push',
  head_branch: 'main',
  head_sha: SHA,
  status: 'completed',
  conclusion: 'success',
  run_started_at: '2026-12-23T10:00:00Z',
  ...over,
})

type Fake = { compare?: string | number; runs?: CiRun[] | number | string }
let close: (() => Promise<void>) | undefined
afterEach(async () => {
  await close?.()
  close = undefined
})

/** Starts the script with GitHub's own env names, and answers its exit code, its output, and the requests it sent. */
async function gate(fake: Fake, env: Record<string, string> = {}) {
  const asked: { url: string; auth: string | undefined }[] = []
  const server = createServer((req, res) => {
    asked.push({ url: req.url ?? '', auth: req.headers.authorization })
    const answer = req.url?.includes('/compare/') ? (typeof fake.compare === 'number' ? fake.compare : { status: fake.compare ?? 'ahead' }) : Array.isArray(fake.runs) ? { workflow_runs: fake.runs } : (fake.runs ?? 500)
    res.statusCode = typeof answer === 'number' ? answer : 200
    res.end(typeof answer === 'number' ? '{}' : typeof answer === 'string' ? answer : JSON.stringify(answer))
  })
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  close = () => new Promise((done) => server.close(() => done()))
  const child = spawn(process.execPath, [SCRIPT], {
    env: {
      ...process.env,
      GITHUB_API_URL: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
      GITHUB_REPOSITORY: 'o/r',
      GITHUB_EVENT_NAME: 'push',
      GITHUB_REF: 'refs/tags/v0.1.0',
      GITHUB_SHA: SHA,
      GITHUB_RUN_ID: '99',
      GH_TOKEN: 'read-only',
      ...env,
    },
    windowsHide: true,
  })
  let output = ''
  child.stdout.on('data', (d: Buffer) => (output += d.toString()))
  child.stderr.on('data', (d: Buffer) => (output += d.toString()))
  const status = await new Promise<number | null>((done) => child.on('close', done))
  return { status, output, asked }
}

describe('checkMainRuns', () => {
  const check = (runs: CiRun[]) => () => checkMainRuns(runs, SHA)

  test('a green run of this commit on main passes', () => {
    expect(check([run()])).not.toThrow()
  })

  test('no run: wait, or tag a commit that has one', () => {
    expect(check([])).toThrow(/no pod-ci run.*aaaaaaa/s)
    // A run of another commit, of another branch at this commit, or of a PR is not a run on main.
    for (const other of [run({ head_sha: OTHER }), run({ head_branch: 'trial' }), run({ event: 'pull_request' })]) expect(check([other]), JSON.stringify(other)).toThrow(/no pod-ci run/)
  })

  test.each(['queued', 'in_progress', 'waiting', 'requested', 'pending'])('a run that is %s: wait for it', (status) => {
    expect(check([run({ status, conclusion: null })])).toThrow(/gh run watch 11/)
  })

  test('a cancelled run: rerun it', () => {
    expect(check([run({ conclusion: 'cancelled' })])).toThrow(/run 11 for aaaaaaa was cancelled.*gh run rerun 11$/s)
  })

  test.each(['failure', 'timed_out', 'startup_failure', 'action_required', 'neutral', 'skipped', 'stale', null])('a run that ended as %s: fix main', (conclusion) => {
    expect(check([run({ conclusion })])).toThrow(new RegExp(`run 11 ended as ${conclusion}.*[Ff]ix main`, 's'))
  })

  test('with several runs, the one that started last decides, in any order', () => {
    const early = { id: 11, run_started_at: '2026-12-23T10:00:00Z' }
    const late = { id: 12, run_started_at: '2026-12-23T11:00:00Z' }
    for (const flip of [false, true]) {
      const both = (a: CiRun, b: CiRun) => check(flip ? [b, a] : [a, b])
      expect(both(run({ ...early, conclusion: 'cancelled' }), run(late))).not.toThrow()
      expect(both(run({ ...early, conclusion: 'failure' }), run(late))).not.toThrow()
      expect(both(run(early), run({ ...late, conclusion: 'failure' }))).toThrow(/run 12 ended as failure/)
      expect(both(run(early), run({ ...late, status: 'in_progress', conclusion: null }))).toThrow(/gh run watch 12/)
    }
    // A rerun keeps its ID and gets a new start time, so an old ID can be the last to start.
    expect(check([run({ ...late, id: 5 }), run({ id: 12, conclusion: 'cancelled' })])).not.toThrow()
  })
})

describe('release-gate.ts', () => {
  test('a tag on a green commit of main goes on', async () => {
    for (const compare of ['ahead', 'identical']) {
      const ok = await gate({ compare, runs: [run()] })
      expect(ok.status, ok.output).toBe(0)
      expect(ok.output).toMatch(/aaaaaaa is on main and its pod-ci run succeeded/)
      expect(ok.asked.map((a) => a.url)).toEqual([`/repos/o/r/compare/${SHA}...main?per_page=1`, `/repos/o/r/actions/workflows/pod-ci.yml/runs?head_sha=${SHA}&event=push&branch=main&per_page=100`])
      expect(ok.asked.map((a) => a.auth)).toEqual(['Bearer read-only', 'Bearer read-only'])
      await close?.()
      close = undefined
    }
  })

  test.each(['diverged', 'behind', 404])('a commit not on main (%s) stops, even with a green run', async (compare) => {
    const bad = await gate({ compare, runs: [run()] })
    expect(bad.status, bad.output).toBe(1)
    expect(bad.output).toMatch(/aaaaaaa is not on main/)
  })

  test('a run that is not green stops, and says how to start the release again', async () => {
    const bad = await gate({ runs: [run({ conclusion: 'cancelled' })] })
    expect(bad.status, bad.output).toBe(1)
    expect(bad.output).toMatch(/gh run rerun 11\b/)
    expect(bad.output).toMatch(/gh run rerun 99\b/)
    // A message for the human, not a stack trace.
    expect(bad.output).not.toMatch(/ at .*main-gate/)
  })

  test('an answer it can\'t read stops', async () => {
    for (const fake of [{ compare: 500, runs: [run()] }, { runs: 403 }, { runs: 'not json' }, { runs: '{}' }]) {
      const bad = await gate(fake)
      expect(bad.status, `${JSON.stringify(fake)}: ${bad.output}`).toBe(1)
      expect(bad.output).toMatch(/can't read GitHub/)
      expect(bad.output).not.toMatch(/not on main/)
      await close?.()
      close = undefined
    }
  })

  test('a dry run goes on from any branch or tag, and asks nothing', async () => {
    for (const GITHUB_REF of ['refs/heads/some-branch', 'refs/tags/v0.1.0']) {
      const dry = await gate({ compare: 'diverged', runs: [] }, { GITHUB_EVENT_NAME: 'workflow_dispatch', GITHUB_REF })
      expect(dry.status, dry.output).toBe(0)
      expect(dry.output).toMatch(/dry run/)
      expect(dry.asked).toEqual([])
      await close?.()
      close = undefined
    }
  })

  test('another event, or missing values, stop', async () => {
    for (const env of <Record<string, string>[]>[{ GITHUB_EVENT_NAME: 'schedule' }, { GITHUB_EVENT_NAME: '' }, { GITHUB_SHA: '' }, { GITHUB_REPOSITORY: '' }]) {
      const bad = await gate({ runs: [run()] }, env)
      expect(bad.status, `${JSON.stringify(env)}: ${bad.output}`).toBe(1)
      expect(bad.asked).toEqual([])
      await close?.()
      close = undefined
    }
  })
})
