import { describe, expect, test } from 'vitest'
import { createExec, createGhReader, NO_PR_ASK_LIMIT, NO_PR_SLOW_MS, PR_CACHE_MS, type ExecResult, type GhExec } from './gh.ts'

const REPO = 'E:\\Projects\\chess-web'
const PR_FIELDS = 'number,state,url,statusCheckRollup,baseRefName,mergedAt,createdAt,isDraft'

type Call = { args: string[]; cwd: string }

function prJson(n: number, state: string, rollup: unknown[] | null = [], url = `https://github.com/o/r/pull/${n}`) {
  return JSON.stringify({ number: n, state, url, statusCheckRollup: rollup })
}

const run = (conclusion: string | null, status = 'COMPLETED') => ({
  __typename: 'CheckRun',
  name: 'verify',
  status,
  conclusion: conclusion ?? '',
})
const ctx = (state: string) => ({ __typename: 'StatusContext', context: 'ci', state })

/** A fake `gh`: records every call; answers auth and pr view from mutable settings. */
type FakeGh = {
  calls: Call[]
  auth: ExecResult['status']
  prs: Map<number, ExecResult>
  hold: boolean
  waiting: (() => void)[]
  release(): void
  prViews(): number
  authCalls(): number
  exec: GhExec
}

function fakeGh(): FakeGh {
  const calls: Call[] = []
  const gh: FakeGh = {
    calls,
    auth: 'ok',
    prs: new Map<number, ExecResult>(),
    /** When set, pr view calls wait until `release()` is called. */
    hold: false,
    waiting: [],
    release() {
      for (const w of gh.waiting.splice(0)) w()
    },
    prViews: () => calls.filter((c) => c.args[0] === 'pr').length,
    authCalls: () => calls.filter((c) => c.args[0] === 'auth').length,
    exec: async (args, cwd) => {
      calls.push({ args, cwd })
      if (args[0] === 'auth') return { status: gh.auth, stdout: '' }
      if (gh.hold) await new Promise<void>((r) => gh.waiting.push(r))
      const n = Number(args[2])
      return gh.prs.get(n) ?? { status: 'failed', stdout: '' }
    },
  }
  return gh
}

function clock(start = 1_000_000) {
  const c = { t: start, now: () => c.t, advance: (ms: number) => (c.t += ms) }
  return c
}

const ok = (stdout: string): ExecResult => ({ status: 'ok', stdout })

describe('createGhReader', () => {
  describe('first reads', () => {
    test('nothing is read before an answer', () => {
      const reader = createGhReader({ exec: fakeGh().exec, now: clock().now })
      expect(reader.prRead?.(REPO, 7)).toBe(false)
      expect(reader.branchRead?.(REPO, 'fix-x')).toBe(false)
    })

    test.each([
      ['a failed read', { status: 'failed', stdout: '' }],
      ['a gh that is gone', { status: 'not-found', stdout: '' }],
      ['output that is no PR', { status: 'ok', stdout: 'not json' }],
    ] as const)('%s is not a read, until a later read works', async (_name, result) => {
      const gh = fakeGh()
      const c = clock()
      gh.prs.set(7, result)
      const reader = createGhReader({ exec: gh.exec, now: c.now })
      await reader.refresh(REPO, [7])
      expect(reader.prRead?.(REPO, 7)).toBe(false)
      gh.prs.set(7, ok(prJson(7, 'OPEN')))
      c.advance(61_000)
      await reader.refresh(REPO, [7])
      expect(reader.prRead?.(REPO, 7)).toBe(true)
    })

    test('a logged-out gh asks for no PR, so nothing is read', async () => {
      const gh = fakeGh()
      gh.auth = 'failed'
      const reader = createGhReader({ exec: gh.exec, now: clock().now })
      await reader.refresh(REPO, [7], ['fix-x'])
      expect(reader.prRead?.(REPO, 7)).toBe(false)
      expect(reader.branchRead?.(REPO, 'fix-x')).toBe(false)
    })

    const lists = (stdout: string | undefined): GhExec => async (args) =>
      args[0] === 'auth' ? { status: 'ok', stdout: '' } : stdout === undefined ? { status: 'failed', stdout: '' } : { status: 'ok', stdout }

    test('a branch with no PR yet counts as read', async () => {
      const reader = createGhReader({ exec: lists('[]'), now: clock().now })
      await reader.refresh(REPO, [], ['fix-x'])
      expect(reader.branchRead?.(REPO, 'fix-x')).toBe(true)
      expect(reader.getBranch(REPO, 'fix-x')).toBeUndefined()
    })

    test.each([
      ['a failed list', undefined],
      ['a list that is no list', '{"message":"nope"}'],
      ['text', 'not json'],
    ])('%s is not a read', async (_name, stdout) => {
      const reader = createGhReader({ exec: lists(stdout), now: clock().now })
      await reader.refresh(REPO, [], ['fix-x'])
      expect(reader.branchRead?.(REPO, 'fix-x')).toBe(false)
    })

    test('a later failed read leaves an earlier read done', async () => {
      const gh = fakeGh()
      const c = clock()
      gh.prs.set(7, ok(prJson(7, 'OPEN')))
      const reader = createGhReader({ exec: gh.exec, now: c.now })
      await reader.refresh(REPO, [7])
      gh.prs.set(7, { status: 'failed', stdout: '' })
      c.advance(PR_CACHE_MS)
      await reader.refresh(REPO, [7])
      expect(reader.prRead?.(REPO, 7)).toBe(true)
    })
  })

  test('runs only read-only commands', async () => {
    const gh = fakeGh()
    const c = clock()
    gh.prs.set(7, ok(prJson(7, 'OPEN')))
    gh.prs.set(9, ok(prJson(9, 'MERGED')))
    const reader = createGhReader({ exec: gh.exec, now: c.now })

    await reader.refresh(REPO, [7, 9])
    c.advance(61_000)
    await reader.refresh(REPO, [7, 9, 7])
    gh.auth = 'failed'
    c.advance(61_000)
    await reader.refresh(REPO, [7])

    expect(gh.calls.length).toBeGreaterThan(0)
    for (const call of gh.calls) {
      expect(call.cwd).toBe(REPO)
      const isAuth = call.args.length === 2 && call.args[0] === 'auth' && call.args[1] === 'status'
      const isView =
        call.args.length === 5 &&
        call.args[0] === 'pr' &&
        call.args[1] === 'view' &&
        /^[1-9]\d*$/.test(call.args[2] ?? '') &&
        call.args[3] === '--json' &&
        call.args[4] === PR_FIELDS
      expect(isAuth || isView, JSON.stringify(call.args)).toBe(true)
    }
    expect(gh.prViews()).toBe(3)
  })

  test('never passes a bad PR number to gh', async () => {
    const gh = fakeGh()
    const reader = createGhReader({ exec: gh.exec, now: clock().now })
    await reader.refresh(REPO, [0, -3, 1.5, Number.NaN, Number.POSITIVE_INFINITY])
    expect(gh.prViews()).toBe(0)
  })

  describe('gh status', () => {
    test('starts unknown with no check time', () => {
      const reader = createGhReader({ exec: fakeGh().exec, now: clock().now })
      expect(reader.status()).toBe('unknown')
      expect(reader.checkedAt()).toBeUndefined()
    })

    test('ok after a passing auth status, with its check time', async () => {
      const gh = fakeGh()
      const c = clock()
      gh.prs.set(1, ok(prJson(1, 'OPEN')))
      const reader = createGhReader({ exec: gh.exec, now: c.now })
      expect(await reader.refresh(REPO, [1])).toBe(true)
      expect(reader.status()).toBe('ok')
      expect(reader.checkedAt()).toBe(c.t)
    })

    test('gh not found → missing, and no pr view runs', async () => {
      const gh = fakeGh()
      gh.auth = 'not-found'
      const reader = createGhReader({ exec: gh.exec, now: clock().now })
      expect(await reader.refresh(REPO, [1])).toBe(true)
      expect(reader.status()).toBe('missing')
      expect(gh.prViews()).toBe(0)
    })

    test('auth fails → logged-out with no pr view; recheck after 60 s, not before', async () => {
      const gh = fakeGh()
      const c = clock()
      gh.auth = 'failed'
      gh.prs.set(1, ok(prJson(1, 'OPEN')))
      const reader = createGhReader({ exec: gh.exec, now: c.now })

      expect(await reader.refresh(REPO, [1])).toBe(true)
      expect(reader.status()).toBe('logged-out')
      expect(reader.checkedAt()).toBe(c.t)
      expect(gh.prViews()).toBe(0)
      expect(gh.authCalls()).toBe(1)

      gh.auth = 'ok'
      c.advance(59_999)
      expect(await reader.refresh(REPO, [1])).toBe(false)
      expect(reader.status()).toBe('logged-out')
      expect(gh.authCalls()).toBe(1)
      expect(gh.prViews()).toBe(0)

      c.advance(1)
      expect(await reader.refresh(REPO, [1])).toBe(true)
      expect(reader.status()).toBe('ok')
      expect(gh.authCalls()).toBe(2)
      expect(gh.prViews()).toBe(1)
      expect(reader.get(REPO, 1)?.state).toBe('open')
    })

    test('a missing gh is rechecked after 60 s too', async () => {
      const gh = fakeGh()
      const c = clock()
      gh.auth = 'not-found'
      const reader = createGhReader({ exec: gh.exec, now: c.now })
      await reader.refresh(REPO, [])
      c.advance(30_000)
      await reader.refresh(REPO, [])
      expect(gh.authCalls()).toBe(1)
      gh.auth = 'ok'
      c.advance(30_000)
      await reader.refresh(REPO, [])
      expect(reader.status()).toBe('ok')
    })

    test('logging out later is noticed within 60 s, and the last PR values stay', async () => {
      const gh = fakeGh()
      const c = clock()
      gh.prs.set(1, ok(prJson(1, 'OPEN')))
      const reader = createGhReader({ exec: gh.exec, now: c.now })
      await reader.refresh(REPO, [1])
      gh.auth = 'failed'
      c.advance(60_000)
      expect(await reader.refresh(REPO, [1])).toBe(true)
      expect(reader.status()).toBe('logged-out')
      expect(gh.prViews()).toBe(1)
      expect(reader.get(REPO, 1)?.state).toBe('open')
    })

    test('gh vanishing during pr view → missing', async () => {
      const gh = fakeGh()
      gh.prs.set(1, { status: 'not-found', stdout: '' })
      const reader = createGhReader({ exec: gh.exec, now: clock().now })
      await reader.refresh(REPO, [1])
      expect(reader.status()).toBe('missing')
      expect(reader.get(REPO, 1)).toBeUndefined()
    })

    test('two refreshes at once share one auth status call', async () => {
      const gh = fakeGh()
      const reader = createGhReader({ exec: gh.exec, now: clock().now })
      await Promise.all([reader.refresh(REPO, []), reader.refresh(REPO, [])])
      expect(gh.authCalls()).toBe(1)
    })
  })

  test('caches each PR for 30 seconds', async () => {
    const gh = fakeGh()
    const c = clock()
    gh.prs.set(5, ok(prJson(5, 'OPEN', [run(null, 'IN_PROGRESS')])))
    const reader = createGhReader({ exec: gh.exec, now: c.now })

    expect(await reader.refresh(REPO, [5])).toBe(true)
    expect(gh.prViews()).toBe(1)
    expect(reader.get(REPO, 5)).toEqual({
      number: 5,
      state: 'open',
      checks: 'pending',
      url: 'https://github.com/o/r/pull/5',
      checkedAt: c.t,
    })

    // A second ask within 30 s makes no call.
    c.advance(29_999)
    expect(await reader.refresh(REPO, [5])).toBe(false)
    expect(gh.prViews()).toBe(1)

    // After 30 s it does; unchanged values report no change but update checkedAt.
    c.advance(1)
    expect(await reader.refresh(REPO, [5])).toBe(false)
    expect(gh.prViews()).toBe(2)
    expect(reader.get(REPO, 5)?.checkedAt).toBe(c.t)

    // A changed value reports a change.
    gh.prs.set(5, ok(prJson(5, 'OPEN', [run('SUCCESS')])))
    c.advance(30_000)
    expect(await reader.refresh(REPO, [5])).toBe(true)
    expect(reader.get(REPO, 5)?.checks).toBe('pass')

    // Two asks at once make one call, and both see the value.
    gh.hold = true
    c.advance(30_000)
    const a = reader.refresh(REPO, [5])
    const b = reader.refresh(REPO, [5])
    await new Promise((r) => setTimeout(r, 0))
    gh.release()
    await Promise.all([a, b])
    expect(gh.prViews()).toBe(4)

    // Duplicates in one ask make one call.
    gh.hold = false
    c.advance(30_000)
    await reader.refresh(REPO, [5, 5, 5])
    expect(gh.prViews()).toBe(5)
  })

  test('caches per repo folder', async () => {
    const gh = fakeGh()
    gh.prs.set(1, ok(prJson(1, 'OPEN')))
    const reader = createGhReader({ exec: gh.exec, now: clock().now })
    await reader.refresh(REPO, [1])
    expect(reader.get('E:\\Projects\\other', 1)).toBeUndefined()
    await reader.refresh('E:\\Projects\\other', [1])
    expect(gh.prViews()).toBe(2)
    expect(gh.calls.at(-1)?.cwd).toBe('E:\\Projects\\other')
  })

  describe('final and failed PRs', () => {
    test('a merged or closed PR is never fetched again', async () => {
      const gh = fakeGh()
      const c = clock()
      gh.prs.set(1, ok(prJson(1, 'MERGED')))
      gh.prs.set(2, ok(prJson(2, 'CLOSED')))
      const reader = createGhReader({ exec: gh.exec, now: c.now })
      await reader.refresh(REPO, [1, 2])
      expect(gh.prViews()).toBe(2)
      for (let i = 0; i < 5; i++) {
        c.advance(10 * 60_000)
        expect(await reader.refresh(REPO, [1, 2])).toBe(false)
      }
      expect(gh.prViews()).toBe(2)
      expect(reader.get(REPO, 1)?.state).toBe('merged')
      expect(reader.get(REPO, 2)?.state).toBe('closed')
    })

    test('a failed fetch keeps the last value', async () => {
      const gh = fakeGh()
      const c = clock()
      gh.prs.set(3, ok(prJson(3, 'OPEN', [run('SUCCESS')])))
      const reader = createGhReader({ exec: gh.exec, now: c.now })
      await reader.refresh(REPO, [3])
      const before = reader.get(REPO, 3)

      gh.prs.set(3, { status: 'failed', stdout: '' })
      c.advance(30_000)
      expect(await reader.refresh(REPO, [3])).toBe(false)
      expect(reader.get(REPO, 3)).toEqual(before)

      // Unparseable output counts as a failure too.
      gh.prs.set(3, ok('not json'))
      c.advance(30_000)
      expect(await reader.refresh(REPO, [3])).toBe(false)
      expect(reader.get(REPO, 3)).toEqual(before)

      gh.prs.set(3, ok(JSON.stringify({ number: 3, state: 'WEIRD' })))
      c.advance(30_000)
      expect(await reader.refresh(REPO, [3])).toBe(false)
      expect(reader.get(REPO, 3)).toEqual(before)
    })

    test('a failed fetch still waits 30 s before the next try', async () => {
      const gh = fakeGh()
      const c = clock()
      gh.prs.set(3, { status: 'failed', stdout: '' })
      const reader = createGhReader({ exec: gh.exec, now: c.now })
      await reader.refresh(REPO, [3])
      c.advance(10_000)
      await reader.refresh(REPO, [3])
      expect(gh.prViews()).toBe(1)
      expect(reader.get(REPO, 3)).toBeUndefined()
    })

    test('an exec that throws counts as a failed fetch', async () => {
      const gh = fakeGh()
      const exec: GhExec = async (args, cwd) => {
        if (args[0] === 'pr') throw new Error('boom')
        return gh.exec(args, cwd)
      }
      const reader = createGhReader({ exec, now: clock().now })
      await expect(reader.refresh(REPO, [3])).resolves.toBe(true)
      expect(reader.status()).toBe('ok')
      expect(reader.get(REPO, 3)).toBeUndefined()
    })
  })

  describe('maps pr view output', () => {
    async function view(stdout: string) {
      const gh = fakeGh()
      gh.prs.set(4, ok(stdout))
      const reader = createGhReader({ exec: gh.exec, now: clock().now })
      await reader.refresh(REPO, [4])
      return reader.get(REPO, 4)
    }
    const checks = async (rollup: unknown[] | null) => (await view(prJson(4, 'OPEN', rollup)))?.checks

    test('base branch', async () => {
      const gh = fakeGh()
      gh.prs.set(80, ok(JSON.stringify({ number: 80, state: 'OPEN', url: 'u', statusCheckRollup: [], baseRefName: 'pod-staging' })))
      const reader = createGhReader({ exec: gh.exec, now: clock().now })
      await reader.refresh(REPO, [80])
      expect(reader.get(REPO, 80)?.base).toBe('pod-staging')
    })

    test('merge time', async () => {
      const gh = fakeGh()
      gh.prs.set(80, ok(JSON.stringify({ number: 80, state: 'MERGED', url: 'u', statusCheckRollup: [], mergedAt: '2026-10-30T10:00:00Z' })))
      gh.prs.set(81, ok(JSON.stringify({ number: 81, state: 'OPEN', url: 'u', statusCheckRollup: [], mergedAt: null })))
      gh.prs.set(82, ok(JSON.stringify({ number: 82, state: 'MERGED', url: 'u', statusCheckRollup: [], mergedAt: 'soon' })))
      const reader = createGhReader({ exec: gh.exec, now: clock().now })
      await reader.refresh(REPO, [80, 81, 82])
      expect(reader.get(REPO, 80)?.mergedAt).toBe(Date.UTC(2026, 9, 30, 10))
      // No time, or one that isn't a date: left out.
      expect(reader.get(REPO, 81)).not.toHaveProperty('mergedAt')
      expect(reader.get(REPO, 82)).not.toHaveProperty('mergedAt')
    })

    test('url', async () => {
      expect((await view(prJson(4, 'OPEN')))?.url).toBe('https://github.com/o/r/pull/4')
      const noUrl = await view(JSON.stringify({ number: 4, state: 'OPEN', statusCheckRollup: [] }))
      expect(noUrl).toBeDefined()
      expect(noUrl?.url).toBeUndefined()
    })

    test('no rollup → none', async () => {
      expect(await checks([])).toBe('none')
      expect(await checks(null)).toBe('none')
      expect((await view(JSON.stringify({ number: 4, state: 'OPEN' })))?.checks).toBe('none')
    })

    test('any failed, errored, cancelled, or timed-out → fail', async () => {
      for (const c of ['FAILURE', 'CANCELLED', 'TIMED_OUT', 'STARTUP_FAILURE', 'ACTION_REQUIRED']) {
        expect(await checks([run('SUCCESS'), run(c)]), c).toBe('fail')
      }
      expect(await checks([ctx('SUCCESS'), ctx('FAILURE')])).toBe('fail')
      expect(await checks([ctx('ERROR')])).toBe('fail')
      // A failure wins over a check still running.
      expect(await checks([run(null, 'IN_PROGRESS'), run('FAILURE')])).toBe('fail')
    })

    test('any not completed → pending', async () => {
      for (const s of ['QUEUED', 'IN_PROGRESS', 'WAITING', 'PENDING', 'REQUESTED']) {
        expect(await checks([run('SUCCESS'), run(null, s)]), s).toBe('pending')
      }
      expect(await checks([ctx('PENDING')])).toBe('pending')
      expect(await checks([ctx('EXPECTED')])).toBe('pending')
    })

    test('else pass', async () => {
      expect(await checks([run('SUCCESS'), run('NEUTRAL'), run('SKIPPED'), ctx('SUCCESS')])).toBe('pass')
      // All skipped, as on a draft: nothing was tested, so nothing passed.
      expect(await checks([run('SKIPPED'), run('SKIPPED')])).toBe('none')
      expect(await checks([run('SKIPPED'), run(null, 'QUEUED')])).toBe('pending')
    })

    test('a cancelled check gives way to a newer run of it, as after ready, draft, ready, and a failure never does', async () => {
      const NEVER = '0001-01-01T00:00:00Z'
      const time = (at: string) => (at === '' || at === NEVER ? at : `2027-01-02T01:${at}Z`)
      /** A check as `gh pr view` gives it: `from` and `to` are its minutes and seconds. */
      const at = (conclusion: string, from: string, to: string, over: Record<string, unknown> = {}) => ({
        ...run(conclusion, conclusion === '' ? 'IN_PROGRESS' : 'COMPLETED'), name: 'unit (windows-latest)', workflowName: 'pod-ci', startedAt: time(from), completedAt: time(to), ...over,
      })
      const cancelled = at('CANCELLED', '15:46', '16:17')
      const failed = at('FAILURE', '15:46', '16:17')
      const passed = at('SUCCESS', '16:47', '20:00')
      const skipped = at('SKIPPED', '16:28', '16:27', { name: 'unit (${{ matrix.os }})' })
      const cases: [string, unknown[], string][] = [
        ['the new run goes', [cancelled, at('', '16:47', NEVER), skipped], 'pending'],
        ['the new run passed', [cancelled, passed, skipped], 'pass'],
        ['the order says nothing', [passed, skipped, cancelled], 'pass'],
        // gh doesn't say which event a run is of. A failed push run and a later PR run that skips the job look the same.
        ['a failure, and a later run that passed', [failed, passed], 'fail'],
        ['a failure, and a later run that was skipped', [failed, { ...passed, conclusion: 'SKIPPED' }, run('SUCCESS')], 'fail'],
        ['a timeout, and a later run that was skipped', [{ ...failed, conclusion: 'TIMED_OUT' }, { ...passed, conclusion: 'SKIPPED' }, run('SUCCESS')], 'fail'],
        ['cancelled, and a later run that was skipped', [cancelled, { ...passed, conclusion: 'SKIPPED' }, run('SUCCESS')], 'fail'],
        ['the new one waits, with no start', [cancelled, at('', '', NEVER, { status: 'QUEUED' })], 'pending'],
        ['the same with the zero time', [cancelled, at('', NEVER, NEVER, { status: 'QUEUED' })], 'pending'],
        ['a cancelled one that never started', [at('CANCELLED', NEVER, '16:17'), passed], 'pass'],
        ['cancelled, and nothing newer', [at('SUCCESS', '15:00', '15:30'), cancelled], 'fail'],
        ['the same job name in another workflow', [cancelled, { ...passed, workflowName: 'release' }], 'fail'],
        ['another job of the same workflow', [cancelled, { ...passed, name: 'e2e 1/2 (windows-latest)' }], 'fail'],
        ['cancelled, with no times', [{ ...cancelled, startedAt: undefined, completedAt: undefined }, passed], 'fail'],
        ['two with no workflow', [cancelled, passed].map((c) => ({ ...c, workflowName: undefined })), 'fail'],
        ['two with no name', [cancelled, passed].map((c) => ({ ...c, name: undefined })), 'fail'],
      ]
      for (const [what, rollup, says] of cases) expect(await checks(rollup), what).toBe(says)
    })

    test('real gh output', async () => {
      const real = JSON.stringify({
        number: 4,
        state: 'MERGED',
        statusCheckRollup: [
          {
            __typename: 'CheckRun',
            completedAt: '2026-10-19T05:30:10Z',
            conclusion: 'SUCCESS',
            name: 'verify (ubuntu-latest)',
            status: 'COMPLETED',
            workflowName: 'pod-ci',
          },
        ],
        url: 'https://github.com/iamphduc/pod-board/pull/3',
      })
      expect(await view(real)).toMatchObject({ number: 4, state: 'merged', checks: 'pass' })
    })
  })
})

describe('PRs found by head branch (fix runs)', () => {
  const LIST_FIELDS = 'number,state,url,statusCheckRollup,baseRefName,mergedAt,createdAt,isDraft,headRefName,title,body'
  const item = (n: number, state: string, head = 'fix-scroll') => ({ number: n, state, url: `https://github.com/o/r/pull/${n}`, statusCheckRollup: [], headRefName: head })

  /** A fake `gh` that answers `pr list --head <b>` from `lists`. */
  function listGh() {
    const calls: string[][] = []
    const lists = new Map<string, ExecResult>()
    const exec: GhExec = async (args) => {
      calls.push(args)
      if (args[0] === 'auth') return { status: 'ok', stdout: '' }
      return lists.get(args[3] ?? '') ?? { status: 'failed', stdout: '' }
    }
    return { calls, lists, exec, lists_: () => calls.filter((a) => a[0] === 'pr').length }
  }

  test('asks gh pr list for the branch, read-only, and keeps the PR with its branch', async () => {
    const gh = listGh()
    gh.lists.set('fix-scroll', ok(JSON.stringify([item(36, 'OPEN')])))
    const reader = createGhReader({ exec: gh.exec, now: clock().now })
    expect(await reader.refresh(REPO, [], ['fix-scroll'])).toBe(true)
    expect(gh.calls.filter((a) => a[0] === 'pr')).toEqual([['pr', 'list', '--head', 'fix-scroll', '--state', 'all', '--json', LIST_FIELDS, '--limit', '10']])
    expect(reader.getBranch(REPO, 'fix-scroll')).toEqual({ number: 36, state: 'open', checks: 'none', url: 'https://github.com/o/r/pull/36', checkedAt: 1_000_000, branch: 'fix-scroll' })
  })

  test('an open PR wins; else the newest; entries for another head are ignored', async () => {
    const gh = listGh()
    gh.lists.set('fix-a', ok(JSON.stringify([item(40, 'CLOSED', 'fix-a'), item(38, 'OPEN', 'fix-a'), item(41, 'MERGED', 'fix-a')])))
    gh.lists.set('fix-b', ok(JSON.stringify([item(30, 'CLOSED', 'fix-b'), item(33, 'MERGED', 'fix-b'), item(99, 'OPEN', 'other')])))
    const reader = createGhReader({ exec: gh.exec, now: clock().now })
    await reader.refresh(REPO, [], ['fix-a', 'fix-b'])
    expect(reader.getBranch(REPO, 'fix-a')?.number).toBe(38)
    expect(reader.getBranch(REPO, 'fix-b')?.number).toBe(33)
  })

  test('no PR yet: nothing, asked again only after the cache time, and true once one opens', async () => {
    const gh = listGh()
    const c = clock()
    gh.lists.set('fix-scroll', ok('[]'))
    const reader = createGhReader({ exec: gh.exec, now: c.now })
    await reader.refresh(REPO, []) // settles gh auth, which counts as a change
    expect(await reader.refresh(REPO, [], ['fix-scroll'])).toBe(false)
    expect(reader.getBranch(REPO, 'fix-scroll')).toBeUndefined()
    c.advance(10_000)
    await reader.refresh(REPO, [], ['fix-scroll'])
    expect(gh.lists_()).toBe(1)
    gh.lists.set('fix-scroll', ok(JSON.stringify([item(36, 'OPEN')])))
    c.advance(30_000)
    expect(await reader.refresh(REPO, [], ['fix-scroll'])).toBe(true)
    expect(gh.lists_()).toBe(2)
  })

  test('a merged PR is never asked about again; an open one is, and its change is reported', async () => {
    const gh = listGh()
    const c = clock()
    gh.lists.set('fix-scroll', ok(JSON.stringify([item(36, 'OPEN')])))
    const reader = createGhReader({ exec: gh.exec, now: c.now })
    await reader.refresh(REPO, [], ['fix-scroll'])
    gh.lists.set('fix-scroll', ok(JSON.stringify([item(36, 'MERGED')])))
    c.advance(30_000)
    expect(await reader.refresh(REPO, [], ['fix-scroll'])).toBe(true)
    expect(reader.getBranch(REPO, 'fix-scroll')?.state).toBe('merged')
    c.advance(10 * 60_000)
    expect(await reader.refresh(REPO, [], ['fix-scroll'])).toBe(false)
    expect(gh.lists_()).toBe(2)
  })

  test('the draft flag alone is a change, both ways, by branch and by number, and a ready PR says when it was last one', async () => {
    const isDraft = { value: true as boolean | undefined, state: 'OPEN' }
    const exec: GhExec = async (args) => {
      const pr = { ...item(36, isDraft.state), isDraft: isDraft.value }
      return ok(args[0] === 'auth' ? '' : JSON.stringify(args[1] === 'list' ? [pr] : pr))
    }
    const c = clock()
    const byBranch = createGhReader({ exec, now: c.now })
    const byNumber = createGhReader({ exec, now: c.now })
    const read = async (value: boolean | undefined, state = 'OPEN') => {
      Object.assign(isDraft, { value, state })
      c.advance(PR_CACHE_MS)
      const changed = [await byBranch.refresh(REPO, [], ['fix-scroll']), await byNumber.refresh(REPO, [36])]
      const flags = [byBranch.getBranch(REPO, 'fix-scroll'), byNumber.get(REPO, 36)].map((pr) => ({ isDraft: pr?.isDraft, draftAt: pr?.draftAt }))
      expect(changed[0]).toBe(changed[1])
      expect(flags[0]).toEqual(flags[1])
      return { changed: changed[0], ...flags[0] }
    }
    // Ready from the start, as an older pod opens it.
    expect(await read(false)).toEqual({ changed: true })
    expect(await read(true)).toEqual({ changed: true, isDraft: true })
    expect(await read(true)).toEqual({ changed: false, isDraft: true })
    const first = c.now()
    expect(await read(false)).toEqual({ changed: true, draftAt: first })
    expect(await read(false)).toEqual({ changed: false, draftAt: first })
    expect(await read(true)).toEqual({ changed: true, isDraft: true })
    const second = c.now()
    // An answer with no such field is a ready PR.
    expect(await read(undefined)).toEqual({ changed: true, draftAt: second })
    // GitHub keeps the flag on a draft that was closed. It says nothing then.
    expect(await read(true, 'CLOSED')).toEqual({ changed: true })

    // pod writes the close-out entry just before it marks the PR ready, and the app then reads the PR by its number.
    const one = createGhReader({ exec, now: c.now })
    Object.assign(isDraft, { value: true, state: 'OPEN' })
    await one.refresh(REPO, [], ['fix-scroll'])
    const seen = c.now()
    isDraft.value = false
    c.advance(1000)
    await one.refresh(REPO, [36])
    expect(one.get(REPO, 36)?.draftAt).toBe(seen)
    await one.refresh('/repos/other', [36])
    expect(one.get('/repos/other', 36)).not.toHaveProperty('draftAt')
  })

  test('keeps the base branch, so the board can tell a staging merge target', async () => {
    const gh = listGh()
    gh.lists.set('alpha', ok(JSON.stringify([{ ...item(80, 'MERGED', 'alpha'), baseRefName: 'pod-staging' }])))
    gh.lists.set('fix-b', ok(JSON.stringify([{ ...item(81, 'OPEN', 'fix-b'), baseRefName: 42 }])))
    const reader = createGhReader({ exec: gh.exec, now: clock().now })
    await reader.refresh(REPO, [], ['alpha', 'fix-b'])
    expect(reader.getBranch(REPO, 'alpha')?.base).toBe('pod-staging')
    // A base that isn't a string is left out.
    expect(reader.getBranch(REPO, 'fix-b')).not.toHaveProperty('base')
  })

  test("keeps the PR's title, so a fix run's header can name it", async () => {
    const gh = listGh()
    gh.lists.set('fix-a', ok(JSON.stringify([{ ...item(80, 'OPEN', 'fix-a'), title: 'fix(runs): calm the header' }])))
    gh.lists.set('fix-b', ok(JSON.stringify([{ ...item(81, 'OPEN', 'fix-b'), title: 7 }])))
    gh.lists.set('fix-c', ok(JSON.stringify([{ ...item(82, 'OPEN', 'fix-c'), title: '' }])))
    const reader = createGhReader({ exec: gh.exec, now: clock().now })
    await reader.refresh(REPO, [], ['fix-a', 'fix-b', 'fix-c'])
    expect(reader.getBranch(REPO, 'fix-a')?.title).toBe('fix(runs): calm the header')
    // A title that isn't a string, or an empty one, is left out.
    expect(reader.getBranch(REPO, 'fix-b')).not.toHaveProperty('title')
    expect(reader.getBranch(REPO, 'fix-c')).not.toHaveProperty('title')
  })

  test('a staging branch is asked about again after a merge, since every plan reuses it', async () => {
    const gh = listGh()
    const c = clock()
    gh.lists.set('pod-staging', ok(JSON.stringify([item(70, 'MERGED', 'pod-staging')])))
    const reader = createGhReader({ exec: gh.exec, now: c.now })
    await reader.refresh(REPO, [], [], ['pod-staging'])
    expect(reader.getBranch(REPO, 'pod-staging')?.number).toBe(70)
    // Within the cache time: not asked.
    c.advance(10_000)
    await reader.refresh(REPO, [], [], ['pod-staging'])
    expect(gh.lists_()).toBe(1)
    // After it: asked again, and the next plan's open PR shows.
    gh.lists.set('pod-staging', ok(JSON.stringify([item(70, 'MERGED', 'pod-staging'), item(91, 'OPEN', 'pod-staging')])))
    c.advance(30_000)
    expect(await reader.refresh(REPO, [], [], ['pod-staging'])).toBe(true)
    expect(reader.getBranch(REPO, 'pod-staging')?.number).toBe(91)
    expect(gh.lists_()).toBe(2)
    // A bad branch name is never passed.
    await reader.refresh(REPO, [], [], ['--web'])
    expect(gh.calls.some((a) => a.includes('--web'))).toBe(false)
  })

  test('a closed PR found by branch is asked about again, so a reopen or a new PR shows', async () => {
    const gh = listGh()
    const c = clock()
    gh.lists.set('fix-scroll', ok(JSON.stringify([item(36, 'CLOSED')])))
    const reader = createGhReader({ exec: gh.exec, now: c.now })
    await reader.refresh(REPO, [], ['fix-scroll'])
    expect(reader.getBranch(REPO, 'fix-scroll')?.state).toBe('closed')
    gh.lists.set('fix-scroll', ok(JSON.stringify([item(36, 'OPEN')])))
    c.advance(10_000)
    await reader.refresh(REPO, [], ['fix-scroll'])
    expect(gh.lists_()).toBe(1) // still within the 30 s cache
    c.advance(110_000)
    expect(await reader.refresh(REPO, [], ['fix-scroll'])).toBe(true)
    expect(reader.getBranch(REPO, 'fix-scroll')?.state).toBe('open')
    // A new PR on the branch after a closed one shows too.
    gh.lists.set('fix-scroll', ok(JSON.stringify([item(36, 'CLOSED'), item(37, 'OPEN')])))
    c.advance(30_000)
    await reader.refresh(REPO, [], ['fix-scroll'])
    expect(reader.getBranch(REPO, 'fix-scroll')?.number).toBe(37)
  })

  describe('a branch with no open PR', () => {
    const BRANCH = 'some-plan'
    const HOURS_2 = 2 * 60 * 60_000
    const MIN_5 = 5 * 60_000
    const open = (n = 90) => ok(JSON.stringify([item(n, 'OPEN', BRANCH)]))
    const closed = (n = 90) => ok(JSON.stringify([item(n, 'CLOSED', BRANCH)]))

    /** The reader on a board tick of `PR_CACHE_MS`, from time zero of the fake clock. */
    function setup(answer: ExecResult = ok('[]')) {
      const gh = listGh()
      const c = clock()
      gh.lists.set(BRANCH, answer)
      const reader = createGhReader({ exec: gh.exec, now: c.now })
      const start = c.t
      const elapsed = () => c.t - start
      const tickUntil = async (until: number, branches = [BRANCH]) => {
        while (elapsed() < until) {
          await reader.refresh(REPO, [], branches)
          c.advance(PR_CACHE_MS)
        }
      }
      return { gh, c, reader, elapsed, tickUntil }
    }

    /**
     * Ticks until `refresh` reports a change, for at most 5 minutes of the fake clock. The loop needs its own bound:
     * the fake answers at once, so a loop with no end starves the event loop and no test time limit fires.
     */
    async function tickUntilChange(c: ReturnType<typeof clock>, tick: () => Promise<boolean>) {
      for (const end = c.t + MIN_5; c.t <= end; c.advance(PR_CACHE_MS)) if (await tick()) return
      expect.fail('no change in 5 minutes of ticks')
    }

    test('the limit is the asks of 2 hours at the normal rate, then 5 minutes', () => {
      expect(NO_PR_ASK_LIMIT).toBe(240)
      expect(NO_PR_ASK_LIMIT * PR_CACHE_MS).toBe(HOURS_2)
      expect(NO_PR_SLOW_MS).toBe(MIN_5)
    })

    test('a laptop sleep does not count: a PR opened just after wake shows on the next tick', async () => {
      const { gh, c, reader, tickUntil } = setup()
      await tickUntil(10 * 60_000)
      expect(gh.lists_()).toBe(20)
      c.advance(3 * 60 * 60_000) // the lid is closed
      await reader.refresh(REPO, [], [BRANCH])
      expect(gh.lists_()).toBe(21)
      c.advance(60_000)
      gh.lists.set(BRANCH, open())
      expect(await reader.refresh(REPO, [], [BRANCH])).toBe(true)
      expect(reader.getBranch(REPO, BRANCH)?.number).toBe(90)
      expect(gh.lists_()).toBe(22)
    })

    test('a long gap keeps the count: the limit is reached after 240 asks in all, then the slow rate', async () => {
      const { gh, c, reader, elapsed, tickUntil } = setup()
      await tickUntil(10 * 60_000)
      c.advance(3 * 60 * 60_000)
      // 220 more asks at the normal rate.
      await tickUntil(elapsed() + 220 * PR_CACHE_MS)
      expect(gh.lists_()).toBe(240)
      await tickUntil(elapsed() + MIN_5 - PR_CACHE_MS)
      expect(gh.lists_()).toBe(240)
      await reader.refresh(REPO, [], [BRANCH])
      expect(gh.lists_()).toBe(241)
    })

    test('the slow rate stays wall-clock: past the limit a long gap gives one ask on wake, then 5 minutes', async () => {
      const { gh, c, elapsed, tickUntil } = setup()
      await tickUntil(HOURS_2)
      c.advance(3 * 60 * 60_000)
      await tickUntil(elapsed() + MIN_5)
      expect(gh.lists_()).toBe(241)
    })

    test('while gh is logged out nothing is asked and nothing counts', async () => {
      let auth: ExecResult['status'] = 'ok'
      let lists = 0
      const c = clock()
      const exec: GhExec = async (args) => {
        if (args[0] === 'auth') return { status: auth, stdout: '' }
        lists++
        return ok('[]')
      }
      const reader = createGhReader({ exec, now: c.now })
      const ticks = async (n: number) => {
        for (let i = 0; i < n; i++) {
          await reader.refresh(REPO, [], [BRANCH])
          c.advance(PR_CACHE_MS)
        }
      }
      await ticks(20)
      expect(lists).toBe(20)
      auth = 'failed'
      c.advance(60_000) // the auth check is due, and now fails
      await ticks(6 * 120)
      expect(lists).toBe(20)
      auth = 'ok'
      c.advance(60_000)
      await ticks(10)
      expect(lists).toBe(30)
    })

    test('gh is asked every 30 s until 2 hours, then at most once per 5 minutes', async () => {
      const { gh, tickUntil } = setup()
      await tickUntil(HOURS_2)
      expect(gh.lists_()).toBe(240)
      // The last ask was at 2 h - 30 s, so the first slow ask is 5 minutes after that.
      await tickUntil(HOURS_2 + MIN_5 - PR_CACHE_MS)
      expect(gh.lists_()).toBe(240)
      await tickUntil(HOURS_2 + MIN_5)
      expect(gh.lists_()).toBe(241)
      await tickUntil(HOURS_2 + 5 * MIN_5)
      expect(gh.lists_()).toBe(245)
    })

    test('only a closed PR counts as no PR', async () => {
      const { gh, tickUntil } = setup(closed())
      await tickUntil(HOURS_2 + MIN_5)
      expect(gh.lists_()).toBe(241)
    })

    test('a merged PR is still final: asked once', async () => {
      const { gh, tickUntil } = setup(ok(JSON.stringify([item(90, 'MERGED', BRANCH)])))
      await tickUntil(HOURS_2 + MIN_5)
      expect(gh.lists_()).toBe(1)
    })

    test('an open PR keeps the normal rate past 2 hours', async () => {
      const { gh, tickUntil } = setup(open())
      await tickUntil(HOURS_2 + MIN_5)
      expect(gh.lists_()).toBe(250)
    })

    test('a failed ask counts as no PR, and a known open PR stays at the normal rate through failures', async () => {
      const none = setup({ status: 'failed', stdout: '' })
      await none.tickUntil(HOURS_2 + MIN_5)
      expect(none.gh.lists_()).toBe(241)

      const known = setup(open())
      await known.tickUntil(PR_CACHE_MS)
      known.gh.lists.set(BRANCH, { status: 'failed', stdout: '' })
      await known.tickUntil(HOURS_2 + MIN_5)
      expect(known.gh.lists_()).toBe(250)
    })

    test('a PR that appears after 2 hours is seen within 5 minutes, and its branch returns to the normal rate', async () => {
      const { gh, c, reader, tickUntil } = setup()
      await tickUntil(HOURS_2 + MIN_5) // the slow ask at 2 h 4 m 30 s has just run
      const opened = c.t
      gh.lists.set(BRANCH, open())
      await tickUntilChange(c, () => reader.refresh(REPO, [], [BRANCH]))
      expect(c.t - opened).toBeLessThanOrEqual(MIN_5)
      expect(reader.getBranch(REPO, BRANCH)?.number).toBe(90)
      // Back at the normal rate: one ask per tick.
      const before = gh.lists_()
      for (let i = 1; i <= 10; i++) {
        c.advance(PR_CACHE_MS)
        await reader.refresh(REPO, [], [BRANCH])
        expect(gh.lists_()).toBe(before + i)
      }
    })

    test('a PR that closes again starts a new 2 hours at the normal rate', async () => {
      const { gh, elapsed, tickUntil } = setup()
      await tickUntil(HOURS_2 + MIN_5)
      gh.lists.set(BRANCH, open())
      await tickUntil(HOURS_2 + 2 * MIN_5)
      gh.lists.set(BRANCH, closed())
      const at = gh.lists_()
      await tickUntil(elapsed() + 60 * 60_000)
      expect(gh.lists_()).toBe(at + 120)
    })

    test('a branch that left the asked list starts a new 2 hours when it returns', async () => {
      const { gh, c, reader, elapsed, tickUntil } = setup()
      await tickUntil(HOURS_2 + MIN_5)
      const at = gh.lists_()
      await reader.refresh(REPO, [], []) // a new sprint: the plan's branch is not asked about now
      c.advance(24 * 60 * 60_000)
      await tickUntil(elapsed() + 10 * PR_CACHE_MS)
      expect(gh.lists_()).toBe(at + 10)
    })

    test("another repo's refresh leaves this branch's count alone", async () => {
      const { gh, reader, elapsed, tickUntil } = setup()
      await tickUntil(HOURS_2 + MIN_5)
      const at = gh.lists_()
      await reader.refresh('E:\\Projects\\other', [], [])
      await tickUntil(elapsed() + 8 * PR_CACHE_MS) // the next slow ask is 4 m 30 s away
      expect(gh.lists_()).toBe(at)
    })

    test('branches count apart: a new branch starts at the normal rate', async () => {
      const { gh, elapsed, tickUntil } = setup()
      await tickUntil(HOURS_2 + MIN_5)
      gh.lists.set('fix-new', ok('[]'))
      await tickUntil(elapsed() + 4 * PR_CACHE_MS, [BRANCH, 'fix-new'])
      expect(gh.calls.filter((a) => a[0] === 'pr' && a[3] === 'fix-new')).toHaveLength(4)
    })

    test('a staging branch whose newest PR is merged slows like a branch with no PR', async () => {
      const gh = listGh()
      const c = clock()
      gh.lists.set('pod-staging', ok(JSON.stringify([item(5, 'MERGED', 'pod-staging')])))
      const reader = createGhReader({ exec: gh.exec, now: c.now })
      for (let t = 0; t < HOURS_2 + MIN_5; t += PR_CACHE_MS) {
        await reader.refresh(REPO, [], [], ['pod-staging'])
        c.advance(PR_CACHE_MS)
      }
      expect(gh.lists_()).toBe(241)
    })

    test('a new open PR on a slowed staging branch shows within 5 minutes and returns it to the normal rate, until it merges', async () => {
      const gh = listGh()
      const c = clock()
      gh.lists.set('pod-staging', ok(JSON.stringify([item(5, 'MERGED', 'pod-staging')])))
      const reader = createGhReader({ exec: gh.exec, now: c.now })
      const tick = () => reader.refresh(REPO, [], [], ['pod-staging'])
      for (let t = 0; t < HOURS_2 + MIN_5; t += PR_CACHE_MS) {
        await tick()
        c.advance(PR_CACHE_MS)
      }
      const opened = c.t
      gh.lists.set('pod-staging', ok(JSON.stringify([item(5, 'MERGED', 'pod-staging'), item(6, 'OPEN', 'pod-staging')])))
      await tickUntilChange(c, tick)
      expect(c.t - opened).toBeLessThanOrEqual(MIN_5)
      expect(reader.getBranch(REPO, 'pod-staging')?.number).toBe(6)
      const before = gh.lists_()
      for (let i = 1; i <= 5; i++) {
        c.advance(PR_CACHE_MS)
        await tick()
        expect(gh.lists_()).toBe(before + i)
      }
      // It merges: a new 240 asks at the normal rate, then slow.
      gh.lists.set('pod-staging', ok(JSON.stringify([item(5, 'MERGED', 'pod-staging'), item(6, 'MERGED', 'pod-staging')])))
      const merged = gh.lists_()
      for (let i = 0; i < 240; i++) {
        c.advance(PR_CACHE_MS)
        await tick()
      }
      expect(gh.lists_()).toBe(merged + 240)
      c.advance(PR_CACHE_MS)
      await tick()
      expect(gh.lists_()).toBe(merged + 240)
    })

    test('a staging branch with no PR slows the same way', async () => {
      const gh = listGh()
      const c = clock()
      gh.lists.set('pod-staging', ok('[]'))
      const reader = createGhReader({ exec: gh.exec, now: c.now })
      for (let t = 0; t < HOURS_2 + MIN_5; t += PR_CACHE_MS) {
        await reader.refresh(REPO, [], [], ['pod-staging'])
        c.advance(PR_CACHE_MS)
      }
      expect(gh.lists_()).toBe(241)
    })

    test('forget resets the count', async () => {
      const { gh, reader, elapsed, tickUntil } = setup(closed())
      await tickUntil(HOURS_2 + MIN_5)
      reader.forget(REPO, 90)
      const at = gh.lists_()
      await tickUntil(elapsed() + 10 * PR_CACHE_MS)
      expect(gh.lists_()).toBe(at + 10)
    })
  })

  test('a failed or unreadable list keeps the last value', async () => {
    const gh = listGh()
    const c = clock()
    gh.lists.set('fix-scroll', ok(JSON.stringify([item(36, 'OPEN')])))
    const reader = createGhReader({ exec: gh.exec, now: c.now })
    await reader.refresh(REPO, [], ['fix-scroll'])
    for (const bad of [{ status: 'failed' as const, stdout: '' }, ok('nope'), ok('{"number":1}')]) {
      gh.lists.set('fix-scroll', bad)
      c.advance(30_000)
      expect(await reader.refresh(REPO, [], ['fix-scroll'])).toBe(false)
      expect(reader.getBranch(REPO, 'fix-scroll')?.number).toBe(36)
    }
  })

  test('never passes a branch gh could read as a flag or that holds odd characters', async () => {
    const gh = listGh()
    const reader = createGhReader({ exec: gh.exec, now: clock().now })
    await reader.refresh(REPO, [], ['--web', '-x', '', 'fix a', 'fix;rm', 'fix-\nx', 'fix-ok'])
    expect(gh.calls.filter((a) => a[0] === 'pr').map((a) => a[3])).toEqual(['fix-ok'])
  })

  test('branch and number entries of the same repo do not mix', async () => {
    const gh = listGh()
    gh.lists.set('fix-scroll', ok(JSON.stringify([item(36, 'OPEN')])))
    const reader = createGhReader({ exec: gh.exec, now: clock().now })
    await reader.refresh(REPO, [], ['fix-scroll'])
    expect(reader.get(REPO, 36)).toBeUndefined()
    expect(reader.getBranch('E:\\Projects\\other', 'fix-scroll')).toBeUndefined()
  })
})

describe('forget and stderr', () => {
  test('forget re-fetches a PR', async () => {
    // stderr is captured, and a timeout counts as failed: a real child process stands in for gh.
    const node = createExec(process.execPath)
    const failed = await node(['-e', "process.stdout.write('out'); process.stderr.write('\u001b[31mboom\u001b[0m'); process.exit(1)"], process.cwd())
    expect(failed).toEqual({ status: 'failed', stdout: 'out', stderr: '\u001b[31mboom\u001b[0m' })
    const passed = await node(['-e', "process.stderr.write('warn')"], process.cwd())
    expect(passed).toEqual({ status: 'ok', stdout: '', stderr: 'warn' })
    const slow = await node(['-e', 'setTimeout(() => {}, 10000)'], process.cwd(), { timeoutMs: 200 })
    expect(slow.status).toBe('failed')

    // A merged PR is final, by number and by branch; forget makes the next refresh ask again.
    const calls: string[][] = []
    const exec: GhExec = async (args) => {
      calls.push(args)
      if (args[0] === 'auth') return ok('')
      if (args[1] === 'list') return ok(JSON.stringify([{ number: 36, state: 'MERGED', url: 'https://github.com/o/r/pull/36', statusCheckRollup: [], headRefName: 'fix-a' }]))
      return ok(prJson(Number(args[2]), args[2] === '36' ? 'MERGED' : 'OPEN'))
    }
    const c = clock()
    const reader = createGhReader({ exec, now: c.now })
    await reader.refresh(REPO, [36, 8], ['fix-a'])
    const prCalls = () => calls.filter((a) => a[0] === 'pr').length
    expect(prCalls()).toBe(3)
    await reader.refresh(REPO, [36, 8], ['fix-a'])
    expect(prCalls()).toBe(3)

    reader.forget(REPO, 36)
    expect(reader.get(REPO, 36)).toBeUndefined()
    expect(reader.getBranch(REPO, 'fix-a')).toBeUndefined()
    await reader.refresh(REPO, [36, 8], ['fix-a'])
    // 36 by number and fix-a by branch again; 8 (open, inside its 30 s) is left alone.
    expect(calls.filter((a) => a[0] === 'pr').slice(3).map((a) => a.slice(0, 4))).toEqual([
      ['pr', 'view', '36', '--json'],
      ['pr', 'list', '--head', 'fix-a'],
    ])
    expect(reader.get(REPO, 36)?.state).toBe('merged')

    // An open PR inside its cache time is fetched again too, and forget on another repo does nothing.
    reader.forget('E:\\Projects\\other', 8)
    await reader.refresh(REPO, [8])
    expect(prCalls()).toBe(5)
    reader.forget(REPO, 8)
    await reader.refresh(REPO, [8])
    expect(prCalls()).toBe(6)
  })
})

describe('PR open time and the no-review marker', () => {
  const MARKER = 'skipped (--no-review)'
  const listItem = (n: number, head: string, over: Record<string, unknown> = {}) => ({
    number: n,
    state: 'OPEN',
    url: `https://github.com/o/r/pull/${n}`,
    statusCheckRollup: [],
    headRefName: head,
    ...over,
  })

  /** A fake gh: `pr view <n>` from `views`, `pr list --head <b>` from `lists`. */
  function fieldsGh() {
    const calls: string[][] = []
    const views = new Map<number, unknown>()
    const lists = new Map<string, unknown[]>()
    const exec: GhExec = async (args) => {
      calls.push(args)
      if (args[0] === 'auth') return ok('')
      if (args[1] === 'view') {
        const v = views.get(Number(args[2]))
        return v === undefined ? { status: 'failed', stdout: '' } : ok(JSON.stringify(v))
      }
      const l = lists.get(args[3] ?? '')
      return l === undefined ? { status: 'failed', stdout: '' } : ok(JSON.stringify(l))
    }
    return { calls, views, lists, exec }
  }

  test('PR fields ask for createdAt, and body by branch', async () => {
    const gh = fieldsGh()
    gh.views.set(7, { number: 7, state: 'OPEN', statusCheckRollup: [] })
    gh.lists.set('task-a', [listItem(8, 'task-a')])
    const reader = createGhReader({ exec: gh.exec, now: clock().now })
    await reader.refresh(REPO, [7], ['task-a'], ['pod-staging'])
    const jsonOf = (a: string[]) => (a[a.indexOf('--json') + 1] ?? '').split(',')
    const view = gh.calls.find((a) => a[1] === 'view')!
    const lists = gh.calls.filter((a) => a[1] === 'list')
    expect(jsonOf(view)).toContain('createdAt')
    // Only a read by branch asks for the body; a read by number never does.
    expect(jsonOf(view)).not.toContain('body')
    expect(lists).toHaveLength(2)
    for (const l of lists) expect(jsonOf(l)).toEqual(expect.arrayContaining(['createdAt', 'body']))
  })

  test('openedAt from createdAt', async () => {
    const gh = fieldsGh()
    const base = { state: 'OPEN', statusCheckRollup: [] }
    gh.views.set(1, { number: 1, ...base, createdAt: '2026-11-10T08:30:00Z' })
    gh.views.set(2, { number: 2, ...base, createdAt: null })
    gh.views.set(3, { number: 3, ...base, createdAt: 'yesterday' })
    gh.views.set(4, { number: 4, ...base })
    gh.views.set(5, { number: 5, ...base, createdAt: 1_700_000_000_000 })
    gh.lists.set('task-a', [listItem(9, 'task-a', { createdAt: '2026-11-11T09:00:00Z' })])
    gh.lists.set('task-b', [listItem(10, 'task-b', { createdAt: '' })])
    const reader = createGhReader({ exec: gh.exec, now: clock().now })
    await reader.refresh(REPO, [1, 2, 3, 4, 5], ['task-a', 'task-b'])
    expect(reader.get(REPO, 1)?.openedAt).toBe(Date.UTC(2026, 10, 10, 8, 30))
    expect(reader.getBranch(REPO, 'task-a')?.openedAt).toBe(Date.UTC(2026, 10, 11, 9))
    // Null, missing, not a date, or not text: left unset, and the PR still reads.
    for (const n of [2, 3, 4, 5]) {
      expect(reader.get(REPO, n), String(n)).toBeDefined()
      expect(reader.get(REPO, n), String(n)).not.toHaveProperty('openedAt')
    }
    expect(reader.getBranch(REPO, 'task-b')).not.toHaveProperty('openedAt')
  })

  test('reviewSkipped from the body', async () => {
    const gh = fieldsGh()
    const secret = 'Private notes: token-abc123 lives here.'
    const bodies: [string, unknown][] = [
      ['task-mid', `## Review\n\n${secret}\nReview: ${MARKER} by the human.\n`],
      ['task-start', `${MARKER}`],
      ['task-null', null],
      ['task-none', undefined],
      ['task-other', `${secret} skipped (no review) and --no-review`],
      ['task-case', `Review: SKIPPED (--NO-REVIEW)`],
      ['task-num', 42],
    ]
    for (const [b, body] of bodies) gh.lists.set(b, [listItem(20 + gh.lists.size, b, body === undefined ? {} : { body })])
    gh.views.set(30, { number: 30, state: 'OPEN', statusCheckRollup: [], body: MARKER })
    const reader = createGhReader({ exec: gh.exec, now: clock().now })
    await reader.refresh(REPO, [30], bodies.map(([b]) => b))
    expect(reader.getBranch(REPO, 'task-mid')?.reviewSkipped).toBe(true)
    expect(reader.getBranch(REPO, 'task-start')?.reviewSkipped).toBe(true)
    for (const b of ['task-null', 'task-none', 'task-other', 'task-case', 'task-num']) {
      expect(reader.getBranch(REPO, b), b).toBeDefined()
      expect(reader.getBranch(REPO, b), b).not.toHaveProperty('reviewSkipped')
    }
    // A PR read by number is never flagged, even if gh sent a body.
    expect(reader.get(REPO, 30)).not.toHaveProperty('reviewSkipped')
    // No body text is kept: only the flag.
    for (const pr of [...bodies.map(([b]) => reader.getBranch(REPO, b)), reader.get(REPO, 30)]) {
      expect(pr).not.toHaveProperty('body')
      const text = JSON.stringify(pr)
      expect(text).not.toContain('token-abc123')
      expect(text).not.toContain('--no-review')
    }
  })

  test('the marker added to or taken from the body counts as a change', async () => {
    const gh = fieldsGh()
    const c = clock()
    gh.lists.set('task-a', [listItem(40, 'task-a', { body: 'Review: pending' })])
    const reader = createGhReader({ exec: gh.exec, now: c.now })
    await reader.refresh(REPO, [], ['task-a'])
    gh.lists.set('task-a', [listItem(40, 'task-a', { body: `Review: ${MARKER}` })])
    c.advance(PR_CACHE_MS)
    expect(await reader.refresh(REPO, [], ['task-a'])).toBe(true)
    expect(reader.getBranch(REPO, 'task-a')?.reviewSkipped).toBe(true)
    gh.lists.set('task-a', [listItem(40, 'task-a', { body: 'Review: pending' })])
    c.advance(PR_CACHE_MS)
    expect(await reader.refresh(REPO, [], ['task-a'])).toBe(true)
    expect(reader.getBranch(REPO, 'task-a')).not.toHaveProperty('reviewSkipped')
    // The same body again: no change.
    c.advance(PR_CACHE_MS)
    expect(await reader.refresh(REPO, [], ['task-a'])).toBe(false)
  })
})
