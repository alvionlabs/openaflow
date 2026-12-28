import { describe, expect, test } from 'vitest'
import type { AgentRun, BoardRepo, HostedSession, PrStatus } from './board.ts'
import { otherActivity } from './fix-runs.ts'
import { nextStepItems, waitingEntries } from './next-steps.ts'
import { buildRepoModel, type RepoFiles } from './run-model.ts'
import { listRows, listRuns } from './runs.ts'
import { runStep } from './send.ts'

// The runs that are found by the files alone, with no list from the server: a finished plan, and a one-off run. Every snapshot is built inline:
// test/no-io.test.ts scans this folder, so no file reads here.

const NOW = Date.UTC(2026, 11, 26, 12)
const MIN = 60_000
const HOUR = 60 * MIN
const DAY = 24 * HOUR
const TASK = 'task-scroll'

const entry = (type: string, body: string, resolution = 'pending', date = '2026-12-26') => `- \`[${date} · ${type} · orchestrator → human · plan: alpha]\` ${body} **Resolution:** ${resolution}`
const COMPLETE = 'plan alpha complete — final PR https://github.com/o/r/pull/12, review pass, 0 open entries'

/** Plan alpha, archived, with every sprint done. */
const planFiles = (queue: string[] = [], status = 'archived'): RepoFiles => ({
  'pod-docs/README.md': '# pod docs\n\npod docs: 2\n',
  'pod-docs/plans/alpha.md': ['# Plan: Alpha', '', `_Generated: 2026-12-01 · Status: ${status}_`, '', '## Sprint sequence', '', '| Sprint | Goal | Status | Depends on |', '|---|---|---|---|', '| one | g | done | — |', ''].join('\n'),
  'pod-docs/handoff-queue.md': queue.join('\n'),
})

/** The app's session `s`: its turn ended a minute ago. */
const app = (over: Partial<HostedSession> = {}): HostedSession => ({
  marker: 'm', sessionId: 's', liveSession: 's', sessions: ['s'], skill: 'plan', startedAt: 1, state: 'live', hooked: true, prompted: true, turn: { state: 'ended', why: 'done', at: NOW - MIN }, ...over,
})
let seq = 0
const agent = (type: string, ago: number, over: Partial<AgentRun> = {}): AgentRun => ({ id: `a${++seq}`, session: 's', type: `pod:${type}`, tokens: 0, ended: true, startedAt: NOW - ago - 10 * MIN, lastAt: NOW - ago, ...over })
const engineer = (ago: number, over: Partial<AgentRun> = {}) => agent('engineer', ago, { branch: TASK, ...over })
const reviewer = (ago: number, over: Partial<AgentRun> = {}) => agent('reviewer', ago, { branch: TASK, kind: 'task', ...over })
const reporter = (ago: number, over: Partial<AgentRun> = {}) => agent('reporter', ago, { plan: 'alpha', ...over })
const pr = (number: number, state: PrStatus['state'], branch: string | undefined, over: Partial<PrStatus> = {}): PrStatus => ({ number, state, checks: 'pass', checkedAt: NOW, ...(branch ? { branch } : {}), ...over })

const repo = (over: Partial<BoardRepo>, files: RepoFiles = planFiles()): BoardRepo => ({ id: 'r', name: 'r', path: '/r', source: 'registered', model: buildRepoModel(files), agents: [], prs: [], claims: [], hosted: [app()], ...over })
const rows = (r: BoardRepo) => listRuns({ generatedAt: NOW, gh: 'ok', repos: [r] }, NOW).filter((x) => x.plan !== undefined).map((x) => [x.plan, x.where, x.state])
const names = (r: BoardRepo) => rows(r).map((x) => x[0])
const word = (r: BoardRepo, run: string) => {
  const step = runStep(r, run, NOW)
  return step?.kind === 'send' ? step.send.key : undefined
}

describe('a finished plan', () => {
  const named = [app({ plans: [{ slug: 'alpha', at: NOW - 5 * DAY }] })]
  const handed = planFiles([entry('PENDING', COMPLETE)])
  const plan = (over: Partial<BoardRepo>, files = handed) => repo({ hosted: named, branches: ['alpha'], ...over }, files)

  test('from the close-out to the cleanup', () => {
    // The hand-back isn't written yet: the reporter just ended, or gh found the PR.
    expect(rows(plan({ agents: [reporter(5 * MIN)] }, planFiles()))).toEqual([['alpha', 'closing out', 'needs-you']])
    expect(names(plan({ agents: [reporter(2 * HOUR)], prs: [pr(12, 'open', 'alpha')] }, planFiles()))).toEqual(['alpha'])
    // Its PR waits, however old it is.
    const week = planFiles([entry('PENDING', COMPLETE, 'pending', '2026-12-01')])
    expect(rows(plan({ prs: [pr(12, 'open', undefined)] }, week))).toEqual([['alpha', 'final PR', 'needs-you']])
    // Merged: the card still gives `continue`, until pod deleted the branch.
    const merged = { prs: [pr(12, 'merged', undefined, { mergedAt: NOW - HOUR })] }
    expect(word(plan(merged), 'alpha')).toBe('final-merged:12')
    expect(names(plan({ ...merged, branches: ['main'] }))).toEqual([])
    // You closed the entry after the merge: the card still gives `continue`, by the PR's number or by its branch.
    const resolved = planFiles([entry('PENDING', COMPLETE, '2026-12-26 — final PR merged')])
    for (const branch of ['alpha', undefined]) {
      const closed = { prs: [pr(12, 'merged', branch, { mergedAt: NOW - HOUR })] }
      expect(rows(plan(closed, resolved)).map((x) => x.slice(0, 2))).toEqual([['alpha', 'closing out']])
      expect(word(plan(closed, resolved), 'alpha')).toBe('final-merged:12')
      expect(names(plan({ ...closed, branches: [] }, resolved))).toEqual([])
      // pod had its `continue`, and couldn't delete the branch: the plan stays, with nothing more to send.
      const told = plan({ ...closed, hosted: [{ ...named[0]!, continuedAt: NOW - MIN }] }, resolved)
      expect([names(told), word(told, 'alpha')]).toEqual([['alpha'], undefined])
    }
    // With no entry at all, the PR on the plan's branch says the same.
    expect(word(plan({ prs: [pr(12, 'merged', 'alpha', { mergedAt: NOW - HOUR })] }, planFiles()), 'alpha')).toBe('final-merged:12')
    expect(names(plan({ prs: [pr(12, 'open', 'alpha')] }, resolved))).toEqual(['alpha'])
  })

  test('a finished one stays while its branch is there, however old it is and whatever gh says', () => {
    const old = planFiles([entry('PENDING', COMPLETE, 'pending', '2026-12-01')])
    const states = [[], [pr(12, 'closed', undefined)], [pr(12, 'merged', undefined, { mergedAt: NOW - 8 * DAY })]]
    // Branches that can't be read say nothing.
    for (const prs of states) for (const branches of [['alpha'], undefined]) expect(names(plan({ prs, branches }, old))).toEqual(['alpha'])
    for (const prs of states) expect(names(plan({ prs, branches: [] }, old))).toEqual([])
  })

  test('a plan whose doc still reads active stays through the same close-out', () => {
    const active = planFiles([entry('PENDING', COMPLETE)], 'active')
    const merged = { prs: [pr(12, 'merged', undefined, { mergedAt: NOW - HOUR })] }
    expect(word(plan(merged, active), 'alpha')).toBe('final-merged:12')
    expect(names(plan({ ...merged, branches: [] }, active))).toEqual([])
  })

  test('from another terminal, it never shows', () => {
    const open = { agents: [reporter(MIN, { session: 'else' })], prs: [pr(12, 'open', undefined)] }
    const claims = [{ portBase: 3100, repoPath: '/r', plan: 'alpha' }]
    for (const claimed of [{}, { claims }]) {
      expect(names(plan({ ...open, ...claimed }))).toEqual(['alpha'])
      expect(names(plan({ ...open, ...claimed, hosted: [app()] }))).toEqual([])
      expect(names(plan({ ...open, ...claimed, hosted: [] }))).toEqual([])
    }
  })
})

describe('a one-off run', () => {
  const task = (over: Partial<BoardRepo>) => repo({ branches: [TASK], ...over })
  const done = [engineer(3 * HOUR), reviewer(2 * HOUR)]
  const mergedPr = (ago: number) => [pr(36, 'merged', TASK, { mergedAt: NOW - ago })]

  test('from the first agent to the cleanup', () => {
    // The engineer has just started, and makes the branch later. Then it handed back, and there is no PR.
    expect(names(task({ agents: [engineer(MIN, { ended: false })], branches: [] }))).toEqual([TASK])
    expect(names(task({ agents: [engineer(MIN)] }))).toEqual([TASK])
    // In review, then waiting on you, however long.
    const open = [pr(36, 'open', TASK)]
    expect(rows(task({ agents: [engineer(HOUR), reviewer(MIN, { ended: false })], prs: open }))[0]?.slice(0, 2)).toEqual([TASK, 'review'])
    expect(rows(task({ agents: [engineer(9 * DAY), reviewer(9 * DAY - HOUR)], prs: open }))).toEqual([[TASK, 'PR', 'needs-you']])
    // `--no-review`: no reviewer ever joins.
    expect(rows(task({ agents: [engineer(HOUR)], prs: [pr(36, 'open', TASK, { reviewSkipped: true })] }))).toEqual([[TASK, 'PR', 'needs-you']])
    // Merged: the card still gives `continue`, until pod deleted the branch.
    expect(word(task({ agents: done, prs: mergedPr(HOUR) }), TASK)).toBe('fix-merged:36')
    expect(names(task({ agents: done, prs: mergedPr(HOUR), branches: ['main'] }))).toEqual([])
    // Its `continue` ended, and the branch is still there: nothing more to send.
    const told = task({ agents: done, prs: mergedPr(HOUR), hosted: [app({ continuedAt: NOW - MIN })] })
    expect([names(told), word(told, TASK)]).toEqual([[TASK], undefined])
  })

  test('old finished ones stay away, also before gh has answered, and one whose branch is there stays', () => {
    const branch = (n: number) => `task-old-${n}`
    const old = Array.from({ length: 60 }, (_, n) => engineer((n + 1) * 10 * HOUR, { branch: branch(n) }))
    const reads = old.map((a) => ({ branch: a.branch!, read: false }))
    // Each was cleaned up. The newest task still runs.
    expect(names(task({ agents: [...old, engineer(MIN)], ghReads: reads }))).toEqual([TASK])
    // The branch of one stayed: no `continue`, no time, and no word from gh takes it away.
    const left = (ago: number, over: Partial<BoardRepo> = {}) => names(task({ agents: [engineer(ago)], ghReads: [{ branch: TASK, read: false }], ...over }))
    expect(left(DAY, { hosted: [app({ continuedAt: NOW - HOUR })] })).toEqual([TASK])
    expect(left(8 * DAY)).toEqual([TASK])
    expect(left(8 * DAY, { branches: undefined })).toEqual([TASK])
    expect(left(DAY, { branches: [] })).toEqual([])
  })

  test('each run once, and only its own', () => {
    const claims = [{ portBase: 3100, repoPath: '/r', plan: 'task-other' }, { portBase: 3200, repoPath: '/r', plan: 'task-other' }]
    const agents = [engineer(MIN), engineer(2 * MIN), engineer(3 * MIN, { branch: 'task-other' })]
    const branches = [TASK, 'task-other']
    expect(names(task({ agents, claims, branches, hosted: [app({ plans: [{ slug: TASK, at: 1 }] })] }))).toEqual(branches)
    // One that a session named and that has no agent yet, and one that only a claim names.
    expect(names(task({ claims, branches, hosted: [app({ plans: [{ slug: TASK, at: 1 }] })] }))).toEqual([TASK])
    // The slice of a sprint that is named like a task is no task, and a plan of that name is the plan's run.
    expect(names(task({ agents: [engineer(MIN, { branch: 'task-ui-A1', slice: 'A1', sprint: 'task-ui' })], branches: ['task-ui-A1'] }))).toEqual([])
    const files = { ...planFiles(), [`pod-docs/plans/${TASK}.md`]: planFiles([], 'active')['pod-docs/plans/alpha.md']!.replace('done', 'active') }
    expect(rows(repo({ agents: [engineer(MIN)], hosted: [app({ plans: [{ slug: TASK, at: 1 }] })] }, files)).map((x) => x.slice(0, 2))).toEqual([[TASK, 'one · not drafted']])
    // From another terminal, with a claim and with none.
    for (const claimed of [[], [{ portBase: 3300, repoPath: '/r', plan: TASK }]])
      for (const hosted of [[], [app({ sessions: ['else'] })]]) expect(names(task({ agents, claims: claimed, hosted }))).toEqual([])
  })

  test('its notes are on its own row, a BLOCKED makes it blocked, and they move to the repo when it leaves', () => {
    const line = (type: string, body: string) => `- \`[2026-12-26 · ${type} · engineer → human · slice: ${TASK}]\` ${body} **Resolution:** pending`
    const files = planFiles([line('PENDING', 'Pick a speed.'), line('BLOCKED', 'No access.')])
    const at = (over: Partial<BoardRepo>) => {
      const r = repo({ branches: [TASK], agents: [engineer(20 * MIN)], ...over }, files)
      const all = listRows({ generatedAt: NOW, gh: 'ok', repos: [r] }, NOW)
      return { r, rows: all.map((x) => [x.plan, x.state, waitingEntries(r, x, NOW).length]), own: all.find((x) => x.plan === TASK) }
    }
    const { r, rows: listed, own } = at({})
    expect(listed).toEqual([[TASK, 'blocked', 2], [undefined, 'idle', 0]])
    expect(nextStepItems(own, r, NOW)?.card).toMatchObject({ tier: 'blocked', status: 'blocked' })
    // pod cleaned up: its live session is on the repo's row, and holds no run.
    expect(at({ branches: [], prs: mergedPr(HOUR) }).rows).toEqual([[undefined, 'running', 2]])
    // From another terminal, no row has them.
    expect(at({ hosted: [] }).rows).toEqual([[undefined, 'idle', 0]])
  })

  test('its agents never show under Other activity', () => {
    const agents = [engineer(20 * MIN), reviewer(10 * MIN), agent('scout', 5 * MIN)]
    for (const branches of [[TASK], []]) expect(otherActivity(task({ agents, prs: mergedPr(5 * MIN), branches }), NOW).map((a) => a.role)).toEqual(['scout'])
  })
})
