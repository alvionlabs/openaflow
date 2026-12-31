import { describe, expect, it } from 'vitest'
import { withAppRuns, withAppSession } from '../test/load-fixture.ts'
import type { AgentRun, Board, BoardRepo, Claim, HostedSession, PrStatus } from './board.ts'
import { buildFixPipeline, fixRunAgents, fixRunNames, oneOffKind, otherActivity, OTHER_CAP, OTHER_WINDOW_MS } from './fix-runs.ts'
import { nextStepItems } from './next-steps.ts'
import { isPlanAgent, roleOf } from './pipeline.ts'
import { replySession, runReplies } from './replies.ts'
import { buildRepoModel, type RepoFiles } from './run-model.ts'
import { activeRuns, listRuns } from './runs.ts'
import { waitingPrs } from './waiting-prs.ts'

// Every snapshot is built inline: test/no-io.test.ts scans this folder, so no file reads here.
// Agents carry only the fields readDispatch reads from real /pod:fix dispatches (made-up values).

const NOW = Date.UTC(2026, 9, 20, 12)
const MIN = 60_000
const README = '# pod docs\n\npod docs: 2\n'

const NO_PLANS: RepoFiles = { 'pod-docs/README.md': README }

function planDoc(slug: string, sprints: [string, string][]): string {
  return [
    `# Plan: ${slug}`,
    '',
    '_Generated: 2026-10-20 · Status: active · Grilled-with: grilling_',
    '',
    '## Sprint sequence',
    '',
    '| Sprint | Goal | Status | Depends on |',
    '|--------|------|--------|------------|',
    ...sprints.map(([s, status]) => `| ${s} | goal | ${status} | — |`),
    '',
  ].join('\n')
}

const withPlan = (slug: string): RepoFiles => ({ ...NO_PLANS, [`pod-docs/plans/${slug}.md`]: planDoc(slug, [['one', 'planned']]) })

const claim = (plan: string, portBase = 3100): Claim => ({ portBase, repoPath: '/r/web', plan })

let seq = 0
function agent(over: Partial<AgentRun>): AgentRun {
  seq += 1
  return { id: `a${seq}`, session: 's', type: 'pod:engineer', tokens: 0, ended: false, ...over }
}

/** Started `from` minutes ago, last wrote `to` minutes ago. */
const span = (from: number, to: number) => ({ startedAt: NOW - from * MIN, lastAt: NOW - to * MIN })
const engineer = (branch: string, from: number, to: number, over: Partial<AgentRun> = {}) => agent({ branch, ...span(from, to), ...over })
const reviewer = (from: number, to: number, over: Partial<AgentRun> = {}) =>
  agent({ type: 'pod:reviewer', kind: 'fix', branch: 'fix-scroll', ...span(from, to), ...over })

const pr = (number: number, state: PrStatus['state'], branch = 'fix-scroll'): PrStatus => ({ number, state, checks: 'none', checkedAt: NOW, branch })
/** A PR that merged `ago` minutes ago. */
const mergedPr = (number: number, ago: number): PrStatus => ({ ...pr(number, 'merged'), mergedAt: NOW - ago * MIN })

function repo(extra: Partial<BoardRepo> = {}, files: RepoFiles = NO_PLANS): BoardRepo {
  return withAppRuns({ id: 'id-web', name: 'web', path: '/r/web', source: 'claim', model: buildRepoModel(files), agents: [], prs: [], claims: [], ...extra })
}

/** The repo's Other activity, with every agent's session (`s`) started in the app. */
const others = (r: BoardRepo) => otherActivity(withAppSession(r, 'others', { sessionId: 's' }), NOW)

const board = (...repos: BoardRepo[]): Board => ({ generatedAt: NOW, gh: 'ok', repos })
const rows = (r: BoardRepo) => listRuns(board(r), NOW).map((x) => [x.plan, x.fix, x.where, x.state])

describe('fix runs on the runs list', () => {
  it('a claim fix-<slug> that names no plan is a fix run with its port base', () => {
    const r = repo({ claims: [claim('fix-scroll', 3100)], agents: [engineer('fix-scroll', 10, 1)] })
    expect(listRuns(board(r), NOW)).toEqual([
      { repoId: 'id-web', repo: 'web', plan: 'fix-scroll', fix: 'scroll', where: 'build', state: 'running', portBase: 3100 },
    ])
  })

  it('a claim whose name matches a plan keeps the plan behaviour', () => {
    const r = repo({ claims: [claim('fix-thing')] }, withPlan('fix-thing'))
    const runs = listRuns(board(r), NOW)
    expect(runs.map((x) => [x.plan, x.fix, x.where])).toEqual([['fix-thing', undefined, 'one · not drafted']])
  })

  it('an engineer on a fix branch from another terminal, with no claim, is not a run, and the count stays 0', () => {
    const r = repo({ agents: [engineer('fix-scroll', 10, 1)] })
    const runs = listRuns(board(r), NOW)
    expect(runs.map((x) => [x.plan, x.where, x.state])).toEqual([[undefined, 'no active plan', 'idle']])
    expect(activeRuns(runs)).toBe(0)
  })

  it('fix runs sit beside plan runs, the repo row gives way, and they count as active', () => {
    const files = withPlan('alpha')
    const r = repo({ claims: [claim('fix-a', 3200), claim('fix-b', 3300)], agents: [engineer('fix-a', 5, 1), engineer('fix-b', 5, 1)] }, files)
    const runs = listRuns(board(r), NOW)
    expect(runs.map((x) => [x.plan, x.state])).toEqual([
      ['fix-a', 'running'],
      ['fix-b', 'running'],
      ['alpha', 'idle'],
    ])
    expect(activeRuns(runs)).toBe(2)
    expect(rows(repo({ claims: [claim('fix-a')] }))).toEqual([['fix-a', 'a', 'build', 'idle']])
  })

  it('the same fix name claimed twice is one run', () => {
    expect(rows(repo({ claims: [claim('fix-scroll', 3100), claim('fix-scroll', 3200)] }))).toEqual([['fix-scroll', 'scroll', 'build', 'idle']])
  })

  it('where follows the newest running agent: build → review → fix pass → review round 2 → review round 3', () => {
    const build = engineer('fix-scroll', 60, 1)
    expect(rows(repo({ claims: [claim('fix-scroll')], agents: [build] }))[0]?.[2]).toBe('build')
    const ended = { ...build, ...span(60, 40), ended: true }
    const r1 = reviewer(39, 1)
    expect(rows(repo({ claims: [claim('fix-scroll')], agents: [ended, r1] }))[0]?.[2]).toBe('review')
    const r1done = { ...r1, ...span(39, 30), ended: true }
    const pass = engineer('fix-scroll', 29, 1)
    expect(rows(repo({ claims: [claim('fix-scroll')], agents: [ended, r1done, pass] }))[0]?.[2]).toBe('fix pass')
    const passDone = { ...pass, ...span(29, 20), ended: true }
    // Round 2 by its round field, and by order after a fix pass when the field is missing.
    const r2 = reviewer(19, 1, { round: 2 })
    expect(rows(repo({ claims: [claim('fix-scroll')], agents: [ended, r1done, passDone, r2] }))[0]?.[2]).toBe('review round 2')
    const r2NoField = reviewer(19, 1)
    expect(rows(repo({ claims: [claim('fix-scroll')], agents: [ended, r1done, passDone, r2NoField] }))[0]?.[2]).toBe('review round 2')
    // The second fix pass, and the review after it.
    const again = [ended, r1done, passDone, { ...r2, ...span(19, 15), ended: true }, engineer('fix-scroll', 14, 8, { ended: true })]
    for (const over of [{ round: 3 }, {}]) expect(rows(repo({ claims: [claim('fix-scroll')], agents: [...again, reviewer(7, 1, over)] }))[0]?.[2]).toBe('review round 3')
  })

  it('a PR open with nothing running needs you; a running reviewer keeps it running', () => {
    const done = [engineer('fix-scroll', 60, 40, { ended: true }), reviewer(39, 30, { ended: true })]
    expect(rows(repo({ claims: [claim('fix-scroll')], agents: done, prs: [pr(36, 'open')] }))).toEqual([['fix-scroll', 'scroll', 'PR', 'needs-you']])
    const reviewing = [done[0]!, reviewer(39, 1)]
    expect(rows(repo({ claims: [claim('fix-scroll')], agents: reviewing, prs: [pr(36, 'open')] }))).toEqual([['fix-scroll', 'scroll', 'review', 'running']])
  })

  it('the reviewer wrote at 3:17 PM and the human merged at 4:00 PM: the run stays, with Continue', () => {
    // 43 minutes between the last write and the merge; the board reads it one minute later.
    const agents = [engineer('fix-scroll', 120, 90, { ended: true, session: 's1' }), reviewer(80, 44, { ended: true, session: 's1' })]
    const r = repo({ claims: [claim('fix-scroll')], agents, prs: [mergedPr(36, 1)] })
    expect(rows(r)).toEqual([['fix-scroll', 'scroll', 'PR', 'idle']])
    expect(runReplies(r, 'fix-scroll', NOW).map((x) => x.key)).toEqual(['fix-merged:36'])
  })

  describe('a merged PR: the claim stays listed until cleanup frees it', () => {
    const old = [engineer('fix-scroll', 300, 240, { ended: true })]
    const listed = [['fix-scroll', 'scroll', 'PR', 'idle']]
    const at = (mergedAt: number | undefined, agents: AgentRun[] = old) =>
      rows(repo({ claims: [claim('fix-scroll')], agents, prs: [{ ...pr(36, 'merged'), ...(mergedAt === undefined ? {} : { mergedAt }) }] }))

    it('however long ago the merge was', () => {
      for (const ago of [0, 30 * MIN - 1, 30 * MIN, 45 * MIN, 3 * 24 * 60 * MIN]) expect(at(NOW - ago), String(ago)).toEqual(listed)
    })

    it('a merge time ahead of the clock changes nothing', () => {
      expect(at(NOW + 5 * MIN)).toEqual(listed)
    })

    it('with no agent, and with no merge time', () => {
      expect(at(NOW - 45 * MIN, [])).toEqual(listed)
      expect(at(undefined)).toEqual(listed)
      expect(at(undefined, [])).toEqual(listed)
    })

    it('freeing the claim ends it', () => {
      expect(rows(repo({ agents: old, prs: [mergedPr(36, 45)] }))).toEqual([[undefined, undefined, 'no active plan', 'idle']])
    })

    it('with its session past the transcript window: its steps read as run, and only Copy is left', () => {
      const r = repo({ claims: [claim('fix-scroll')], prs: [mergedPr(36, 40 * 24 * 60)] })
      const steps = buildFixPipeline(r, 'fix-scroll', NOW)!.stages.flatMap((s) => s.steps)
      expect(steps.find((s) => s.key === 'engineer')).toMatchObject({ state: 'done', detail: 'no transcript' })
      expect(steps.find((s) => s.key === 'round-1')).toMatchObject({ state: 'done', detail: 'no transcript' })
      // Nothing says whether the review sent the run there.
      for (const key of ['fix-pass', 'round-2', 'round-3']) expect(steps.find((s) => s.key === key)).toMatchObject({ state: 'unknown', detail: 'no transcript' })
      expect(steps.map((s) => s.detail)).not.toContain('not started')
      expect(steps.find((s) => s.key === 'pr')).toMatchObject({ state: 'done', detail: 'PR #36 · merged' })
      // Pod still waits for the word, so the card offers it to copy. With no session, nothing can send it.
      expect(runReplies(r, 'fix-scroll', NOW).map((x) => x.key)).toEqual(['fix-merged:36'])
      expect(replySession(r, 'fix-scroll', NOW)).toBeUndefined()
    })

    it('a step with an agent keeps its own figures, and an open PR still reads not started', () => {
      const r = repo({ claims: [claim('fix-scroll')], agents: [engineer('fix-scroll', 60, 40, { ended: true })], prs: [mergedPr(36, 5)] })
      const steps = buildFixPipeline(r, 'fix-scroll', NOW)!.stages.flatMap((s) => s.steps)
      expect(steps.find((s) => s.key === 'engineer')?.detail).not.toBe('no transcript')
      const open = repo({ claims: [claim('fix-scroll')], prs: [pr(36, 'open')] })
      expect(buildFixPipeline(open, 'fix-scroll', NOW)!.stages[0]!.steps[0]).toMatchObject({ state: 'wait', detail: 'not started' })
    })

    it('a run with an agent on the Board never reads a step as run with no transcript', () => {
      const steps = (agents: AgentRun[]) => buildFixPipeline(repo({ claims: [claim('fix-scroll')], agents, prs: [mergedPr(36, 5)] }), 'fix-scroll', NOW)!.stages.flatMap((s) => s.steps)
      const round1 = (agents: AgentRun[]) => steps(agents).find((s) => s.key === 'round-1')
      const waiting = { state: 'wait', detail: 'not started' }
      // fix-live: its engineer is running.
      expect(round1([engineer('fix-scroll', 10, 1)])).toMatchObject(waiting)
      // fix-noreview: its engineer ended 10 minutes ago, with no reviewer.
      expect(round1([engineer('fix-scroll', 60, 10, { ended: true })])).toMatchObject(waiting)
      // A reviewer with no engineer on the Board leaves the engineer not started too.
      expect(steps([reviewer(30, 10, { ended: true })]).find((s) => s.key === 'engineer')).toMatchObject(waiting)
    })

    it('its agents stay out of Other activity, also once the run left the list', () => {
      const late = [engineer('fix-scroll', 90, 81, { ended: true }), reviewer(80, 44, { ended: true })]
      const rolesOf = (claims: Claim[]) => others(repo({ claims, agents: late, prs: [mergedPr(36, 45)], branches: [] })).map((a) => a.role)
      expect(rolesOf([claim('fix-scroll')])).toEqual([])
      expect(rolesOf([])).toEqual([])
    })
  })

  it('an open or closed PR keeps the claim listed however old its agents are', () => {
    const agents = [engineer('fix-scroll', 600, 500, { ended: true }), reviewer(499, 450, { ended: true })]
    expect(rows(repo({ claims: [claim('fix-scroll')], agents, prs: [pr(36, 'open')] }))[0]?.slice(2)).toEqual(['PR', 'needs-you'])
    expect(rows(repo({ claims: [claim('fix-scroll')], agents, prs: [pr(36, 'closed')] }))[0]?.slice(2)).toEqual(['PR', 'idle'])
  })

  it('an open PR waits for its review: an ended engineer with no reviewer reads review · idle, not needs you', () => {
    const agents = [engineer('fix-scroll', 60, 40, { ended: true })]
    expect(rows(repo({ claims: [claim('fix-scroll')], agents, prs: [pr(36, 'open')] }))).toEqual([['fix-scroll', 'scroll', 'review', 'idle']])
  })

  it('an open PR after an ended fix pass with no round 2 yet reads review · idle', () => {
    const agents = [engineer('fix-scroll', 60, 50, { ended: true }), reviewer(49, 45, { ended: true }), engineer('fix-scroll', 44, 35, { ended: true })]
    expect(rows(repo({ claims: [claim('fix-scroll')], agents, prs: [pr(36, 'open')] }))).toEqual([['fix-scroll', 'scroll', 'review', 'idle']])
  })

  it('an engineer continued for the fix pass (same transcript) that wrote after the review ended un-reviews the PR', () => {
    // One engineer, started before the review, wrote again after it: the review no longer covers the PR.
    const agents = [engineer('fix-scroll', 120, 5, { ended: true }), reviewer(90, 60, { ended: true })]
    expect(rows(repo({ claims: [claim('fix-scroll')], agents, prs: [pr(36, 'open')] }))[0]?.slice(3)).toEqual(['idle'])
    expect(buildFixPipeline(repo({ claims: [claim('fix-scroll')], agents, prs: [pr(36, 'open')] }), 'fix-scroll', NOW)?.stages[2]?.steps[0]?.detail).toBe('PR #36 · after review')
  })

  it('a newest reviewer that went quiet without ending is no finished review', () => {
    const agents = [engineer('fix-scroll', 120, 100, { ended: true }), reviewer(99, 60)]
    expect(rows(repo({ claims: [claim('fix-scroll')], agents, prs: [pr(36, 'open')] }))[0]?.slice(2)).toEqual(['review', 'idle'])
  })

  it('a PR found for another branch is not this run’s', () => {
    const agents = [engineer('fix-scroll', 60, 40, { ended: true })]
    expect(rows(repo({ claims: [claim('fix-scroll')], agents, prs: [pr(36, 'open', 'fix-other')] }))[0]?.slice(2)).toEqual(['build', 'idle'])
  })
})

describe('a review that found problems', () => {
  const T = 'task-scroll'
  const built = engineer(T, 60, 50, { ended: true })
  const review = (from: number, to: number, over: Partial<AgentRun> = {}) => reviewer(from, to, { kind: 'task', branch: T, ended: true, round: 1, fixes: 2, ...over })
  const WORKING: Partial<HostedSession> = { turn: { state: 'working', at: NOW - MIN } }
  /** What the runs list, the merge button, the Ship step, and the Next step card say of the PR. */
  const read = (agents: AgentRun[], over: Partial<HostedSession>) => {
    const r = withAppSession(repo({ claims: [claim(T)], agents, prs: [pr(36, 'open', T)], hosted: [] }), T, over)
    const run = listRuns(board(r), NOW).find((x) => x.plan === T)!
    const { card, rest } = nextStepItems(run, r, NOW)!
    return {
      state: run.state,
      waits: waitingPrs(r, NOW).map((x) => x.number),
      ship: buildFixPipeline(r, T, NOW)!.stages.at(-1)!.steps[0]!.state,
      offers: [card, ...rest].some((x) => x.action.kind === 'merge'),
    }
  }
  const HOLDS = { state: 'running', waits: [], ship: 'wait', offers: false }
  const WAITS = { state: 'needs-you', waits: [36], ship: 'you', offers: true }

  const fixed = engineer(T, 28, 20, { ended: true })
  const second = [built, review(40, 30), fixed, review(18, 12, { round: 2 })]
  const third = [...second, engineer(T, 11, 8, { ended: true }), review(7, 5, { round: 3 })]
  const { round: _, ...noRound } = review(18, 12)
  const { round: _round, ...last } = review(7, 5)

  it('holds the PR after rounds 1 and 2 while the session works, and never after that', () => {
    const at = NOW - MIN
    // The session stopped, asks, is gone, or says nothing yet: the user can always merge what pod left. An older pod stops after round 2.
    const others: Partial<HostedSession>[] = [
      { turn: { state: 'ended', why: 'done', at } },
      { turn: { state: 'ended', why: 'interrupted', at } },
      { turn: { state: 'asks', at } },
      { state: 'ended' },
      {},
    ]
    const cases: [string, AgentRun[]][] = [
      ['round 1', [built, review(40, 30)]],
      ['round 2', second],
      ['round 2 with no field', [built, review(40, 30), fixed, noRound]],
      ['round 2 with no fix pass of an engineer', [built, review(40, 30), noRound]],
      ['the first review of new work, after round 2 passed', [...second.slice(0, 3), review(18, 12, { round: 2, fixes: 0 }), engineer(T, 11, 8, { ended: true }), last]],
    ]
    for (const [why, agents] of cases) {
      expect(read(agents, WORKING), why).toEqual(HOLDS)
      for (const over of others) expect(read(agents, over), `${why} ${JSON.stringify(over)}`).toEqual(WAITS)
    }
  })

  it('no number, a pass, and round 3 leave the PR to you while the session works', () => {
    const cases: [string, AgentRun[]][] = [
      ['no number', [built, review(40, 30, { fixes: undefined })]],
      ['a pass', [built, review(40, 30, { fixes: 0 })]],
      ['round 2 passed', [...second.slice(0, 3), review(18, 12, { round: 2, fixes: 0 })]],
      ['round 3', third],
      ['round 3 passed', [...third.slice(0, -1), review(7, 5, { round: 3, fixes: 0 })]],
      ['round 3 with no field', [...third.slice(0, -1), last]],
      ['round 3 with no fix pass of an engineer', [built, review(40, 30), noRound, last]],
    ]
    for (const [why, agents] of cases) expect(read(agents, WORKING), why).toEqual(WAITS)
  })

  it('a continued reviewer reads by its last turn', () => {
    const turns = (...fixes: (number | undefined)[]) =>
      fixes.map((n, i) => ({ startedAt: NOW - (40 - i * 12) * MIN, endedAt: NOW - (32 - i * 12) * MIN, lastAt: NOW - (32 - i * 12) * MIN, tokens: 1, ...(n === undefined ? {} : { fixes: n }) }))
    const cases: [number[], typeof HOLDS | typeof WAITS][] = [[[2, 0], WAITS], [[2, 1], HOLDS], [[2, 1, 1], WAITS]]
    for (const [found, says] of cases) {
      const all = turns(...found)
      expect(read([built, review(40, 32 - (found.length - 1) * 12, { fixes: found.at(-1)!, turns: all })], WORKING), `${found}`).toEqual(says)
    }
    // The re-check gave no verdict, so the same agent goes on with the same round.
    const again = review(20, 8, { round: 2, fixes: 1, turns: turns(undefined, 1).map((t) => ({ ...t, startedAt: t.startedAt + 12 * MIN, endedAt: t.endedAt + 12 * MIN, lastAt: t.lastAt + 12 * MIN })) })
    expect(read([built, review(55, 45), engineer(T, 44, 30, { ended: true }), again], WORKING)).toEqual(HOLDS)
  })
})

describe('which agents a fix run has', () => {
  const stepsOf = (r: BoardRepo) => buildFixPipeline(r, 'fix-scroll', NOW)?.log.map((x) => [x.role, x.round])

  it('engineers by branch; reviewers by kind fix plus branch or PR number', () => {
    const agents = [
      engineer('fix-scroll', 60, 40, { ended: true }),
      reviewer(39, 30, { ended: true, branch: undefined, pr: 36 }),
      engineer('fix-other', 50, 1),
      reviewer(20, 1, { kind: 'plan' }),
      reviewer(20, 1, { kind: undefined }),
      reviewer(20, 1, { branch: 'fix-other' }),
      reviewer(20, 1, { branch: undefined, pr: 99 }),
    ]
    expect(stepsOf(repo({ claims: [claim('fix-scroll')], agents, prs: [pr(36, 'open')] }))).toEqual([
      ['engineer', undefined],
      ['reviewer', 1],
    ])
  })

  it('a second engineer before any review is still the build; after a review it is the fix pass', () => {
    const redo = [engineer('fix-scroll', 60, 50, { ended: true }), engineer('fix-scroll', 49, 40, { ended: true })]
    expect(stepsOf(repo({ claims: [claim('fix-scroll')], agents: redo }))).toEqual([
      ['engineer', undefined],
      ['engineer', undefined],
    ])
    const pass = [engineer('fix-scroll', 60, 50, { ended: true }), reviewer(49, 45, { ended: true }), engineer('fix-scroll', 44, 1)]
    expect(stepsOf(repo({ claims: [claim('fix-scroll')], agents: pass }))).toEqual([
      ['engineer', undefined],
      ['reviewer', 1],
      ['fix pass', undefined],
    ])
  })

  it('a reviewer re-dispatched before any fix pass is still round 1', () => {
    const agents = [engineer('fix-scroll', 60, 50, { ended: true }), reviewer(49, 45, { ended: true }), reviewer(44, 1)]
    expect(stepsOf(repo({ claims: [claim('fix-scroll')], agents }))).toEqual([
      ['engineer', undefined],
      ['reviewer', 1],
      ['reviewer', 1],
    ])
  })

  it('a fix reviewer is never a plan’s review round, even with a plan field', () => {
    const files = withPlan('alpha')
    const plan = buildRepoModel(files).plans[0]!
    expect(roleOf(reviewer(10, 1, { plan: 'alpha' }), plan)).toEqual({ kind: 'other' })
    expect(roleOf(reviewer(10, 1, { plan: 'alpha', kind: 'task' }), plan)).toEqual({ kind: 'other' })
    expect(roleOf(reviewer(10, 1, { plan: 'alpha', kind: 'plan' }), plan)).toEqual({ kind: 'review' })
    expect(roleOf(reviewer(10, 1, { plan: 'alpha', kind: undefined }), plan)).toEqual({ kind: 'review' })
  })
})

describe('buildFixPipeline', () => {
  const stages = (r: BoardRepo, name = 'fix-scroll') =>
    buildFixPipeline(r, name, NOW)?.stages.map((s) => [s.caption, s.steps.map((x) => [x.label, x.state, x.detail])])

  it('a building engineer: Build live, the rest waiting', () => {
    const r = repo({ claims: [claim('fix-scroll')], agents: [engineer('fix-scroll', 10, 1)] })
    expect(stages(r)).toEqual([
      ['Build', [['Engineer', 'live', '10 min so far'], ['Fix pass', 'wait', 'only if review fails']]],
      ['Review', [['Round 1', 'wait', 'not started'], ['Round 2', 'wait', 'only after a fix pass'], ['Round 3', 'wait', 'only after a second fix pass']]],
      ['Ship', [['PR', 'wait', 'not open yet']]],
    ])
  })

  it('the whole flow done with the PR open: every step done, Ship you merge', () => {
    const agents = [
      engineer('fix-scroll', 100, 80, { ended: true, tokens: 1500 }),
      reviewer(79, 70, { ended: true }),
      engineer('fix-scroll', 69, 60, { ended: true }),
      reviewer(59, 50, { ended: true, round: 2 }),
    ]
    expect(stages(repo({ claims: [claim('fix-scroll')], agents, prs: [pr(36, 'open')] }))).toEqual([
      ['Build', [['Engineer', 'done', '20 min · 1.5k tok'], ['Fix pass', 'done', '9 min']]],
      ['Review', [['Round 1', 'done', '9 min'], ['Round 2', 'done', '9 min'], ['Round 3', 'skipped', '']]],
      ['Ship', [['PR', 'you', 'PR #36 · you merge']]],
    ])
    // Round 3 has its own step, and says that it isn't needed once a review passed.
    const third = [...agents, engineer('fix-scroll', 49, 40, { ended: true }), reviewer(39, 1, { round: 3 })]
    expect(stages(repo({ claims: [claim('fix-scroll')], agents: third, prs: [pr(36, 'open')] }))?.slice(0, 2)).toEqual([
      ['Build', [['Engineer', 'done', '20 min · 1.5k tok'], ['Fix pass', 'done', '2 passes · 29 min']]],
      ['Review', [['Round 1', 'done', '9 min'], ['Round 2', 'done', '9 min'], ['Round 3', 'live', '39 min so far']]],
    ])
    const passed = agents.map((a) => (a.round === 2 ? { ...a, fixes: 0 } : a))
    expect(stages(repo({ claims: [claim('fix-scroll')], agents: passed, prs: [pr(36, 'open')] }))?.[1]?.[1]).toContainEqual(['Round 3', 'skipped', 'the review passed'])
  })

  it('a review running, then a merged PR, then a closed one', () => {
    const agents = [engineer('fix-scroll', 60, 40, { ended: true }), reviewer(39, 1)]
    expect(stages(repo({ claims: [claim('fix-scroll')], agents }))?.[1]).toEqual(['Review', [['Round 1', 'live', '39 min so far'], ['Round 2', 'wait', 'only after a fix pass'], ['Round 3', 'wait', 'only after a second fix pass']]])
    const ended = [agents[0]!, { ...agents[1]!, ...span(39, 10), ended: true }]
    expect(stages(repo({ claims: [claim('fix-scroll')], agents: ended, prs: [pr(36, 'merged')] }))?.[2]).toEqual(['Ship', [['PR', 'done', 'PR #36 · merged']]])
    expect(stages(repo({ claims: [claim('fix-scroll')], agents: ended, prs: [pr(36, 'closed')] }))?.[2]).toEqual(['Ship', [['PR', 'blocked', 'PR #36 · closed']]])
  })

  it('Ship waits for the review: an open PR reads after review until the newest agent is an ended reviewer', () => {
    const built = [engineer('fix-scroll', 60, 40, { ended: true })]
    expect(stages(repo({ claims: [claim('fix-scroll')], agents: built, prs: [pr(36, 'open')] }))?.[2]).toEqual(['Ship', [['PR', 'wait', 'PR #36 · after review']]])
    const passed = [...built, reviewer(39, 30, { ended: true }), engineer('fix-scroll', 29, 20, { ended: true })]
    expect(stages(repo({ claims: [claim('fix-scroll')], agents: passed, prs: [pr(36, 'open')] }))?.[2]).toEqual(['Ship', [['PR', 'wait', 'PR #36 · after review']]])
    const reviewed = [...built, reviewer(39, 30, { ended: true })]
    expect(stages(repo({ claims: [claim('fix-scroll')], agents: reviewed, prs: [pr(36, 'open')] }))?.[2]).toEqual(['Ship', [['PR', 'you', 'PR #36 · you merge']]])
  })

  it('fix Ship step carries merge', () => {
    const ship = (agents: AgentRun[], prs: PrStatus[]) => buildFixPipeline(repo({ claims: [claim('fix-scroll')], agents, prs }), 'fix-scroll', NOW)?.stages.at(-1)?.steps[0]
    const others = (agents: AgentRun[], prs: PrStatus[]) =>
      buildFixPipeline(repo({ claims: [claim('fix-scroll')], agents, prs }), 'fix-scroll', NOW)
        ?.stages.slice(0, -1)
        .flatMap((s) => s.steps)
        .filter((s) => 'merge' in s)
    const built = [engineer('fix-scroll', 60, 40, { ended: true })]
    const reviewed = [...built, reviewer(39, 30, { ended: true })]
    // Open and reviewed: you merge, with merge set.
    expect(ship(reviewed, [pr(36, 'open')])).toEqual({ key: 'pr', label: 'PR', state: 'you', detail: 'PR #36 · you merge', waitsOnPr: true, merge: { number: 36 } })
    expect(others(reviewed, [pr(36, 'open')])).toEqual([])
    // Before the review, merged, closed, or no PR: no merge.
    expect(ship(built, [pr(36, 'open')])).not.toHaveProperty('merge')
    expect(ship(reviewed, [pr(36, 'merged')])).not.toHaveProperty('merge')
    expect(ship(reviewed, [pr(36, 'closed')])).not.toHaveProperty('merge')
    expect(ship(reviewed, [])).not.toHaveProperty('merge')
  })

  it('two build engineers show their count', () => {
    // 60→50 and 49→40 minutes ago: the 1-minute gap between them is under the idle gap, so it counts (20 min).
    const agents = [engineer('fix-scroll', 60, 50, { ended: true }), engineer('fix-scroll', 49, 40, { ended: true })]
    expect(stages(repo({ claims: [claim('fix-scroll')], agents }))?.[0]?.[1]).toEqual([
      ['Engineer', 'done', '2 engineers · 20 min'],
      ['Fix pass', 'wait', 'only if review fails'],
    ])
  })

  it('the agent log: role, round, start, end, state, oldest first; the engineer view can open each engineer', () => {
    const e = engineer('fix-scroll', 60, 40, { ended: true })
    const rv = reviewer(39, 1)
    const log = buildFixPipeline(repo({ claims: [claim('fix-scroll')], agents: [rv, e] }), 'fix-scroll', NOW)?.log
    expect(log).toEqual([
      { agentId: e.id, role: 'engineer', startedAt: NOW - 60 * MIN, endedAt: NOW - 40 * MIN, state: 'ended', engineer: true },
      { agentId: rv.id, role: 'reviewer', round: 1, startedAt: NOW - 39 * MIN, state: 'running', engineer: false },
    ])
  })

  it('a stale agent shows its last write as its end', () => {
    const e = engineer('fix-scroll', 120, 60)
    expect(buildFixPipeline(repo({ claims: [claim('fix-scroll')], agents: [e] }), 'fix-scroll', NOW)?.log[0]).toMatchObject({ state: 'stale', endedAt: NOW - 60 * MIN })
  })

  it('the slug, and undefined for a name that is no fix run', () => {
    const r = repo({ claims: [claim('fix-scroll')] }, withPlan('fix-plan'))
    expect(buildFixPipeline(r, 'fix-scroll', NOW)?.slug).toBe('scroll')
    expect(buildFixPipeline(r, 'fix-nope', NOW)).toBeUndefined()
    expect(buildFixPipeline(repo({ claims: [claim('fix-plan')] }, withPlan('fix-plan')), 'fix-plan', NOW)).toBeUndefined()
  })
})

describe('otherActivity', () => {
  const of = (r: BoardRepo) => others(r).map((x) => [x.role, x.detail, x.state])

  it('agents tied to no run: researcher, scout, a planner with no plan, stray engineers and reviewers', () => {
    const agents = [
      agent({ type: 'pod:researcher', ...span(50, 40), ended: true }),
      agent({ type: 'pod:scout', ...span(30, 20), ended: true }),
      agent({ type: 'pod:sprint-planner', ...span(15, 10), ended: true }),
      engineer('old', 9, 8, { ended: true }),
      agent({ type: 'pod:reviewer', kind: 'fix', ...span(5, 1) }),
    ]
    expect(of(repo({ agents }))).toEqual([
      ['reviewer', undefined, 'running'],
      ['engineer', 'old', 'ended'],
      ['sprint-planner', undefined, 'ended'],
      ['scout', undefined, 'ended'],
      ['researcher', undefined, 'ended'],
    ])
  })

  it('leaves out agents of any plan in the repo and of a fix run', () => {
    const agents = [
      engineer('one-A1', 10, 1, { sprint: 'one', slice: 'A1' }),
      agent({ type: 'pod:reporter', plan: 'alpha', ...span(10, 1) }),
      engineer('fix-scroll', 10, 1),
      reviewer(5, 1),
      agent({ type: 'pod:researcher', ...span(5, 1) }),
    ]
    expect(of(repo({ agents, claims: [claim('fix-scroll')] }, withPlan('alpha')))).toEqual([['researcher', undefined, 'running']])
  })

  it('has those of a run that no view of the run lists', () => {
    const saved = [{ id: 't', ref: 'fix-scroll' }, { id: 'p', ref: 'alpha' }, { id: 'n' }].map((r) => ({ ...r, kind: 'work' as const, startedAt: 1, sessions: [] }))
    const roles = (id: string, over: Partial<AgentRun> = {}) => {
      const types = ['engineer', 'reviewer', 'researcher', 'scout', 'sprint-planner']
      const agents = types.map((type) => agent({ type: `pod:${type}`, ...(type === 'reviewer' ? { kind: id === 'p' ? 'plan' : 'task' } : {}), ...span(5, 1), runs: [id], ...over }))
      return others(repo({ agents, saved, refs: ['fix-scroll', 'alpha'] }, withPlan('alpha'))).map((x) => x.role)
    }
    expect(roles('t')).toEqual(['researcher', 'scout', 'sprint-planner'])
    // The path of a plan has its researchers, and so has a run with no name.
    expect(roles('p')).toEqual(['scout', 'sprint-planner'])
    expect(roles('p', { plan: 'alpha' })).toEqual(['scout'])
    expect(roles('n')).toEqual(['scout', 'sprint-planner'])
    // An archived run isn't on the Board.
    expect(roles('gone')).toEqual(['researcher', 'scout', 'sprint-planner'])
  })

  it(`only the last ${OTHER_WINDOW_MS / 3_600_000} hours, newest ${OTHER_CAP} at most`, () => {
    const old = agent({ type: 'pod:researcher', startedAt: NOW - OTHER_WINDOW_MS - 10 * MIN, lastAt: NOW - OTHER_WINDOW_MS - MIN, ended: true })
    const edge = agent({ type: 'pod:scout', startedAt: NOW - OTHER_WINDOW_MS - 10 * MIN, lastAt: NOW - OTHER_WINDOW_MS + MIN, ended: true })
    const noTime = agent({ type: 'pod:scout' })
    expect(of(repo({ agents: [old, edge, noTime] }))).toEqual([['scout', undefined, 'ended']])
    const many = Array.from({ length: OTHER_CAP + 3 }, (_, i) => agent({ type: 'pod:researcher', ...span(100, i + 1), ended: true }))
    const out = others(repo({ agents: many }))
    expect(out).toHaveLength(OTHER_CAP)
    expect(out.map((x) => x.id)).toEqual(many.slice(0, OTHER_CAP).map((x) => x.id))
  })

  it('the detail is a dispatch field only: branch, else plan, else sprint', () => {
    const agents = [
      agent({ type: 'pod:sprint-planner', plan: 'gone-plan', ...span(5, 3), ended: true }),
      agent({ type: 'pod:engineer', sprint: 'gone-sprint', ...span(5, 2), ended: true }),
    ]
    expect(of(repo({ agents }))).toEqual([
      ['engineer', 'gone-sprint', 'ended'],
      ['sprint-planner', 'gone-plan', 'ended'],
    ])
  })

  it('carries no description or other text', () => {
    const a = agent({ type: 'pod:researcher', description: 'PLANTED_FAKE_SECRET', ...span(5, 1) })
    const out = others(repo({ agents: [a] }))
    expect(JSON.stringify(out)).not.toContain('PLANTED_FAKE_SECRET')
    expect(Object.keys(out[0]!).sort()).toEqual(['id', 'lastAt', 'role', 'startedAt', 'state'])
  })
})

describe('fixRunAgents', () => {
  it('fix run agents', () => {
    const eng = engineer('fix-scroll', 90, 60)
    const rev1 = reviewer(55, 50, { ended: true })
    // An engineer continued for the fix pass: two turns, one agent.
    const cont = engineer('fix-scroll', 120, 20, {
      turns: [
        { startedAt: NOW - 120 * MIN, endedAt: NOW - 100 * MIN, lastAt: NOW - 100 * MIN, tokens: 1 },
        { startedAt: NOW - 30 * MIN, lastAt: NOW - 20 * MIN, tokens: 1 },
      ],
      resumedAt: NOW - 30 * MIN,
    })
    // A reviewer joined by the PR number, not the branch.
    const byPr = reviewer(15, 10, { branch: 'other', pr: 36 })
    const strays = [
      engineer('fix-other', 10, 1),
      reviewer(10, 1, { kind: 'plan' }),
      agent({ type: 'pod:researcher', branch: 'fix-scroll', ...span(10, 1) }),
    ]
    const r = repo({ claims: [claim('fix-scroll')], agents: [byPr, rev1, ...strays, eng, cont], prs: [pr(36, 'open')] })
    const ids = fixRunAgents(r, 'fix-scroll').map((a) => a.id)
    // The run's engineers and reviewers, once each, oldest first.
    expect(ids).toEqual([cont.id, eng.id, rev1.id, byPr.id])
    // The same agents the pipeline's agent log is built from.
    const log = buildFixPipeline(r, 'fix-scroll', NOW)!.log.map((x) => x.agentId)
    expect(new Set(ids)).toEqual(new Set(log))
    // Each is the agent itself, not one of its turns.
    expect(fixRunAgents(r, 'fix-scroll')[0]).toBe(cont)
    // No such run → none.
    expect(fixRunAgents(r, 'fix-nope')).toEqual([])
  })
})

// pod 0.10.0 renamed /pod:fix to /pod:task: the claim, branch, and worktree are `task-<slug>`, and the
// reviewer gets `kind: task`. Both forms are one-off runs; `fix-` stays for older pod versions.
describe('task runs (/pod:task)', () => {
  const T = 'task-scroll'
  const taskEngineer = (from: number, to: number, over: Partial<AgentRun> = {}) => engineer(T, from, to, over)
  const taskReviewer = (from: number, to: number, over: Partial<AgentRun> = {}) => reviewer(from, to, { kind: 'task', branch: T, ...over })
  const taskPr = (number: number, state: PrStatus['state']) => pr(number, state, T)

  it('a claim task-<slug> with its engineer and kind task reviewer is a run with the right agents, flow, and state', () => {
    const agents = [taskEngineer(60, 40, { ended: true }), taskReviewer(39, 30, { ended: true })]
    const r = repo({ claims: [claim(T, 3100)], agents, prs: [taskPr(36, 'open')] })
    expect(listRuns(board(r), NOW)).toEqual([{ repoId: 'id-web', repo: 'web', plan: T, fix: 'scroll', where: 'PR', state: 'needs-you', portBase: 3100 }])
    const p = buildFixPipeline(r, T, NOW)!
    expect(p.slug).toBe('scroll')
    expect(p.log.map((x) => [x.role, x.round])).toEqual([
      ['engineer', undefined],
      ['reviewer', 1],
    ])
    expect(p.stages.map((s) => [s.caption, s.steps.map((x) => [x.label, x.state, x.detail])])).toEqual([
      ['Build', [['Engineer', 'done', '20 min'], ['Fix pass', 'skipped', 'the review passed']]],
      ['Review', [['Round 1', 'done', '9 min'], ['Round 2', 'skipped', 'the review passed'], ['Round 3', 'skipped', 'the review passed']]],
      ['Ship', [['PR', 'you', 'PR #36 · you merge']]],
    ])
    expect(p.stages[2]!.steps[0]!.merge).toEqual({ number: 36 })
  })

  it('the run is tagged task; a fix run stays tagged fix', () => {
    expect(oneOffKind(T)).toBe('task')
    expect(oneOffKind('fix-scroll')).toBe('fix')
    expect(oneOffKind('task-fix-toast')).toBe('task')
    for (const name of ['task-', 'fix-', 'tasks-x', 'alpha', '']) expect(oneOffKind(name)).toBeUndefined()
  })

  it('a kind task reviewer joins by the PR number; other reviewers and engineers stay out', () => {
    const agents = [
      taskEngineer(60, 40, { ended: true }),
      taskReviewer(39, 30, { ended: true, branch: undefined, pr: 36 }),
      engineer('task-other', 50, 1),
      taskReviewer(20, 1, { kind: 'plan' }),
      taskReviewer(20, 1, { branch: 'task-other' }),
    ]
    expect(fixRunAgents(repo({ claims: [claim(T)], agents, prs: [taskPr(36, 'open')] }), T).map((a) => a.id)).toEqual([agents[0]!.id, agents[1]!.id])
  })

  it('a reviewer of either one-off kind joins either run by its branch', () => {
    const r = repo({ claims: [claim(T), claim('fix-old')], agents: [taskReviewer(10, 1, { kind: 'fix' }), reviewer(10, 1, { kind: 'task', branch: 'fix-old' })] })
    expect(fixRunAgents(r, T)).toHaveLength(1)
    expect(fixRunAgents(r, 'fix-old')).toHaveLength(1)
  })

  it('task-<slug> and fix-<slug> claims are two runs; task- alone or a claim named like a plan is none', () => {
    const r = repo({ claims: [claim('task-a', 3200), claim('fix-a', 3100), claim('task-', 3300), claim('task-alpha', 3400), claim('task-a', 3500)] }, withPlan('task-alpha'))
    // In claim order, a repeated claim once.
    expect(fixRunNames(r)).toEqual(['task-a', 'fix-a'])
    expect(rows(r)).toEqual([
      ['fix-a', 'a', 'build', 'idle'],
      ['task-a', 'a', 'build', 'idle'],
      ['task-alpha', undefined, 'one · not drafted', 'idle'],
    ])
  })

  it('a one-off reviewer is never a plan agent, even when its task text gives it the plan field', () => {
    // A task block with `Plan: alpha has the same code.` reads as `plan: alpha`.
    const files = withPlan('alpha')
    const plan = buildRepoModel(files).plans[0]!
    expect(isPlanAgent(taskReviewer(10, 1, { plan: 'alpha' }), plan)).toBe(false)
    expect(isPlanAgent(reviewer(10, 1, { plan: 'alpha' }), plan)).toBe(false)
    expect(isPlanAgent(reviewer(10, 1, { plan: 'alpha', kind: 'plan' }), plan)).toBe(true)
    // The plan's own run stays as it was: not running because of the task reviewer.
    const r = repo({ claims: [claim(T)], agents: [taskEngineer(10, 1), taskReviewer(5, 1, { plan: 'alpha' })] }, files)
    expect(listRuns(board(r), NOW).find((x) => x.plan === 'alpha')?.state).not.toBe('running')
  })

  it('its agents stay out of Other activity, with a claim and with none', () => {
    const agents = [taskEngineer(10, 1), taskReviewer(5, 1)]
    for (const claims of [[claim(T)], []]) expect(others(repo({ agents, claims }))).toEqual([])
  })

  it('a merged task PR gives Send continue, as a merged fix PR does', () => {
    const agents = [taskEngineer(60, 40, { ended: true, session: 'sess-1' }), taskReviewer(39, 30, { ended: true, session: 'sess-1' })]
    const r = repo({ claims: [claim(T)], agents, prs: [{ ...taskPr(36, 'merged'), mergedAt: NOW - MIN }] })
    expect(runReplies(r, T, NOW)).toEqual([{ reply: 'continue', signal: 'fix-merged', why: 'PR #36 merged.', pr: 36, key: 'fix-merged:36' }])
    expect(replySession(r, T, NOW)?.id).toBe('sess-1')
    const open = repo({ claims: [claim(T)], agents, prs: [taskPr(36, 'open')] })
    expect(runReplies(open, T, NOW).map((x) => x.signal)).toEqual(['fix-waiting'])
  })
})

// A `/pod:task --no-review` PR: pod's PR template writes `skipped (--no-review)` in its body, which gh
// reads into `reviewSkipped`. No reviewer comes, so the PR is yours once the engineer handed back.
describe('an answered BLOCKED', () => {
  const RUN = 'task-tabs'
  const stop = `- \`[2026-10-20 · BLOCKED · engineer → human · slice: ${RUN}]\` No access. **Resolution:** pending`
  const answered = `${stop} **Answer (human):** you have it now`
  const at = NOW - 5 * MIN
  const read = (queue: string[], over: Partial<HostedSession>, extra: Partial<BoardRepo> = {}) => {
    const r = withAppSession({ ...repo({ claims: [claim(RUN)], ...extra }, { ...NO_PLANS, 'pod-docs/handoff-queue.md': queue.join('\n') }), hosted: [] }, RUN, over)
    const run = listRuns(board(r), NOW).find((x) => x.plan === RUN)!
    return { state: run.state, card: nextStepItems(run, r, NOW)!.card }
  }
  const ended = (why: 'done' | 'error' | 'interrupted') => ({ turn: { state: 'ended' as const, why, at } })
  const stops: Partial<HostedSession>[] = [{ state: 'ended' }, ended('done'), ended('error'), ended('interrupted')]

  it('the run reads what its session does, and the card of a stopped one opens the terminal', () => {
    expect(read([answered], { turn: { state: 'working', at } }).state).toBe('running')
    expect(read([answered], { turn: { state: 'asks', at } })).toMatchObject({ state: 'needs-you', card: { status: 'needs-you', action: { kind: 'open-terminal' } } })
    for (const over of stops) {
      expect(read([answered], over), JSON.stringify(over)).toMatchObject({ state: 'needs-you', card: { key: expect.stringMatching(/^stop:/), status: 'needs-you', action: { kind: 'open-terminal' } } })
    }
    // No turn yet: by its agents, else idle.
    expect(read([answered], {}, { agents: [engineer(RUN, 10, 1)] }).state).toBe('running')
    expect(read([answered], {}).state).toBe('idle')
  })

  it('one with no answer beside it still blocks the run', () => {
    for (const over of [{}, { turn: { state: 'working' as const, at } }, ...stops]) {
      expect(read([answered, stop], over), JSON.stringify(over)).toMatchObject({ state: 'blocked', card: { tier: 'blocked', status: 'blocked', entry: { line: stop } } })
    }
  })
})

describe('no-review task PRs', () => {
  const T = 'task-scroll'
  const eng = (from: number, to: number, over: Partial<AgentRun> = {}) => engineer(T, from, to, over)
  const rev = (from: number, to: number, over: Partial<AgentRun> = {}) => reviewer(from, to, { kind: 'task', branch: T, ...over })
  const flagged = (number: number, state: PrStatus['state'] = 'open'): PrStatus => ({ ...pr(number, state, T), reviewSkipped: true })
  const run = (agents: AgentRun[], prs: PrStatus[]) => repo({ claims: [claim(T)], agents, prs })
  const row = (r: BoardRepo) => rows(r)[0]?.slice(2)
  const steps = (r: BoardRepo) => buildFixPipeline(r, T, NOW)!.stages.flatMap((s) => s.steps)
  const step = (r: BoardRepo, key: string) => steps(r).find((s) => s.key === key)

  it('no-review PR gets Merge', () => {
    const r = run([eng(60, 40, { ended: true })], [flagged(36)])
    expect(row(r)).toEqual(['PR', 'needs-you'])
    expect(step(r, 'pr')).toEqual({ key: 'pr', label: 'PR', state: 'you', detail: 'PR #36 · you merge', waitsOnPr: true, merge: { number: 36 } })
    expect(step(r, 'round-1')).toEqual({ key: 'round-1', label: 'Round 1', state: 'skipped', detail: 'no review asked' })
    // The rest of the flow reads as before.
    expect(step(r, 'engineer')).toMatchObject({ state: 'done' })
    for (const key of ['fix-pass', 'round-2', 'round-3']) expect(step(r, key)).toMatchObject({ state: 'skipped', detail: 'no review' })
    expect(runReplies(r, T, NOW).map((x) => x.signal)).toEqual(['fix-waiting'])
  })

  it('no-review PR waits while its engineer works', () => {
    const cases: [string, AgentRun[]][] = [
      ['running', [eng(30, 1)]],
      ['stale', [eng(120, 90)]],
      [
        'resumed and running',
        [
          eng(120, 1, {
            turns: [
              { startedAt: NOW - 120 * MIN, endedAt: NOW - 100 * MIN, lastAt: NOW - 100 * MIN, tokens: 1 },
              { startedAt: NOW - 10 * MIN, lastAt: NOW - MIN, tokens: 1 },
            ],
          }),
        ],
      ],
      ['no engineer yet', []],
    ]
    for (const [why, agents] of cases) {
      const r = run(agents, [flagged(36)])
      expect(row(r)?.[1], why).not.toBe('needs-you')
      expect(step(r, 'pr')?.merge, why).toBeUndefined()
      expect(step(r, 'round-1')?.state, why).not.toBe('skipped')
    }
    expect(row(run([eng(30, 1)], [flagged(36)]))).toEqual(['build', 'running'])
    expect(row(run([eng(120, 90)], [flagged(36)]))).toEqual(['review', 'idle'])
  })

  it('a reviewer overrides the skip flag', () => {
    // A reviewer joined: the reviewed rule decides, and Round 1 shows its review.
    const reviewing = run([eng(60, 40, { ended: true }), rev(39, 1)], [flagged(36)])
    expect(row(reviewing)).toEqual(['review', 'running'])
    expect(step(reviewing, 'pr')).toMatchObject({ state: 'wait', detail: 'PR #36 · after review' })
    expect(step(reviewing, 'pr')?.merge).toBeUndefined()
    expect(step(reviewing, 'round-1')).toMatchObject({ state: 'live' })
    const reviewed = run([eng(60, 40, { ended: true }), rev(39, 30, { ended: true })], [flagged(36)])
    expect(row(reviewed)).toEqual(['PR', 'needs-you'])
    expect(step(reviewed, 'round-1')).toMatchObject({ state: 'done' })
    // An engineer that wrote after the review un-reviews it, flag or not.
    const unreviewed = run([eng(60, 40, { ended: true }), rev(39, 30, { ended: true }), eng(29, 20, { ended: true })], [flagged(36)])
    expect(row(unreviewed)).toEqual(['review', 'idle'])
  })

  it('no-review PR follows its newest engineer turn', () => {
    // An older engineer that died (stale) doesn't hold back the newer one that handed back.
    expect(row(run([eng(200, 150), eng(60, 40, { ended: true })], [flagged(36)]))).toEqual(['PR', 'needs-you'])
    // A newer engineer still at work does, even after an older one ended.
    expect(row(run([eng(200, 150, { ended: true }), eng(60, 1)], [flagged(36)]))).toEqual(['build', 'running'])
  })

  it('a merged no-review PR reads Round 1 skipped; a closed one waits as before', () => {
    const merged = run([eng(60, 40, { ended: true })], [flagged(36, 'merged')])
    expect(row(merged)).toEqual(['PR', 'idle'])
    expect(step(merged, 'pr')).toEqual({ key: 'pr', label: 'PR', state: 'done', detail: 'PR #36 · merged' })
    expect(step(merged, 'round-1')).toMatchObject({ state: 'skipped', detail: 'no review asked' })
    // With no transcript left, the flag still says why no review ran.
    expect(step(run([], [flagged(36, 'merged')]), 'round-1')).toMatchObject({ state: 'skipped', detail: 'no review asked' })
    const closed = run([eng(60, 40, { ended: true })], [flagged(36, 'closed')])
    expect(row(closed)).toEqual(['PR', 'idle'])
    expect(step(closed, 'pr')?.merge).toBeUndefined()
    expect(step(closed, 'round-1')).toMatchObject({ state: 'wait', detail: 'not started' })
  })
})
