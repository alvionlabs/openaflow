import { describe, expect, it } from 'vitest'
import { buildPipeline, buildRepoModel, currentCard, listRows, listRuns, runCards, runReplies, ENGINEER_QUIET_MS, STALE_MS, type AgentRun, type BoardRepo, type CardFlow, type HostedSession, type PrStatus, type RunSummary } from '@openaflow/model'
import { withAppRuns, withAppSession } from '@openaflow/model/testing'
import { buildWaveBoard } from '../board/board-view.ts'
import { elsewhere } from './header/elsewhere.ts'
import { nextSteps } from './flow/next-step.ts'
import { waitGroups } from './waiting/waiting-tab.ts'
import { repoGroups } from './list/sidebar-view.ts'
import { groupChip, nextStatus, runChip, runStatus } from './runs-view.ts'

// One plan, one fixture, five views. The run flow, the sidebar, the Log tab, the Next step card and the wave
// board read one rule for "stopped" (`stopsRun`) and one for "running" (`isWaveRunning`), so they can't disagree.

const NOW = Date.UTC(2026, 10, 3, 12)
const MIN = 60_000
const PLAN = 'alpha'

const entry = (type: string, route: string, tags: string, body: string) => `- \`[2026-11-01 · ${type} · ${route}${tags ? ` · ${tags}` : ''}]\` ${body} **Resolution:** pending`
const tagged = (type: string, route: string, body: string) => entry(type, route, `plan: ${PLAN}`, body)

const DECISION = tagged('PENDING', 'engineer → human', 'decision: the accent colour. Value in use: white.')
const DEFAULT_ENTRY = tagged('PENDING', 'engineer → human', 'decision: the row height. Default: 40 px.')
const SOMEDAY = tagged('PENDING', 'reviewer → human', 'someday: cache the reply.')
const UNTAGGED_NOW = entry('PENDING', 'engineer → human', '', 'now: two repos share one id, an unrelated PR.')

const COMPLETE_WORDS = 'plan alpha complete — final PR https://github.com/o/r/pull/80, review pass, 0 open entries sorted in the hand-back'
const COMPLETE = tagged('PENDING', 'orchestrator → human', COMPLETE_WORDS)
const BLOCKED_TO_YOU = entry('BLOCKED', 'engineer → human', `plan: ${PLAN} · sprint: core · slice: P1`, 'P1 cannot reach the rates file.')

type Row = [wave: number, code: string, pr: string, status: string]
const WAVES: Row[] = [
  [1, 'P1', '—', 'pending'],
  [2, 'Q1', '—', 'pending'],
]

const AUTOPILOT = '<!-- autopilot-run: started=2026-11-01T09:00:00Z sprints=0 waves=1 -->'

function files(queue: string[], rows: Row[] = WAVES, sprintStatus = 'active', autopilot = false): Record<string, string> {
  return {
    'pod-docs/README.md': '# pod docs\n\npod docs: 2\n',
    'pod-docs/decisions.md': '# Decisions\n\n## 2026-10-18 — merge target: staging\n\nMerge target: `pod-staging`.\n',
    [`pod-docs/plans/${PLAN}.md`]: [
      '# Plan: Alpha',
      '',
      '_Generated: 2026-10-18 · Status: active_',
      '',
      '## Sprint sequence',
      '',
      '| Sprint | Goal | Status | Depends on |',
      '|--------|------|--------|------------|',
      `| core | goal | ${sprintStatus} | — |`,
      '',
    ].join('\n'),
    'pod-docs/sprints/core.md': [
      '# Sprint: core',
      '',
      `_From plan: pod-docs/plans/${PLAN}.md · Slug: core · Status: active · Generated: 2026-10-18_`,
      ...(autopilot ? [AUTOPILOT] : []),
      '',
      '## Status board',
      '',
      '| Wave | Slice | Title | Branch | PR | Status | Confidence | Depends on |',
      '|------|-------|-------|--------|----|--------|------------|------------|',
      ...rows.map(([w, code, pr, status]) => `| ${w} | ${code} | Title ${code} | core-${code} | ${pr} | ${status} | medium | — |`),
      '',
    ].join('\n'),
    'pod-docs/handoff-queue.md': ['# Handoff queue', '', ...queue, ''].join('\n'),
  }
}

const engineer = (over: Partial<AgentRun> = {}): AgentRun => ({
  id: 'e1',
  session: 'sess-1',
  type: 'pod:engineer',
  tokens: 510_000,
  ended: false,
  plan: PLAN,
  sprint: 'core',
  slice: 'P1',
  startedAt: NOW - 60 * MIN,
  active: [[NOW - 60 * MIN, NOW - 26 * MIN]],
  lastAt: NOW - 1 * MIN,
  ...over,
})
const quiet = (ms: number) => engineer({ lastAt: NOW - ms, active: [[NOW - ms - 34 * MIN, NOW - ms]] })
const CLAIM = { portBase: 3000, repoPath: '/r', plan: PLAN }
const gh = (number: number, state: PrStatus['state'], over: Partial<PrStatus> = {}): PrStatus => ({ number, state, checks: 'pass', checkedAt: NOW, ...over })

function repoOf(queue: string[], extra: Partial<BoardRepo> = {}, rows?: Row[], sprintStatus?: string, autopilot?: boolean): BoardRepo {
  return withAppRuns({ id: 'r', name: 'r', path: '/r', source: 'registered', model: buildRepoModel(files(queue, rows, sprintStatus, autopilot)), agents: [], prs: [], claims: [], ...extra })
}
const runOf = (repo: BoardRepo): RunSummary => listRuns({ generatedAt: NOW, gh: 'ok', repos: [repo] }, NOW).find((r) => r.plan === PLAN)!

/** The five views' readings of one Board. */
function views(repo: BoardRepo) {
  const run = runOf(repo)
  const flow = runCards(repo, run, NOW)
  // Nothing goes on when the current card waits: the last engineer then says how the work stands.
  const current = currentCard(flow)!
  const card = current.state === 'wait' ? flow.slots.find((s) => s.key === 'build')!.cards.at(-1)! : current
  const log = buildPipeline(repo, PLAN, NOW)!.log.find((g) => g.wave === 1)!
  const board = buildWaveBoard(repo, PLAN, NOW)!
  const steps = nextSteps(run, repo, NOW)!
  return {
    flow: card.state,
    detail: card.detail,
    time: card.log?.time,
    sidebar: run.state,
    log: log.status,
    logChip: groupChip(log.status).cls,
    next: nextStatus(steps.card.status).label,
    title: steps.card.title,
    board: { you: board.counts['needs-you'], running: board.counts.running, waiting: board.counts.waiting, blocked: board.counts.blocked },
    steps,
  }
}

const RUNNING = { flow: 'live', sidebar: 'running', log: 'running', logChip: 's-run', next: 'Running', board: { you: 0, running: 1, waiting: 1, blocked: 0 } }
const IDLE = { flow: 'wait', sidebar: 'idle', log: 'waiting', next: 'Idle', board: { you: 0, running: 0, waiting: 2, blocked: 0 } }
/** Idle, with an engineer that began: it reads unknown, and never as one that waits. */
const STILL = { ...IDLE, flow: 'unknown' }
const STOPPED = { flow: 'you', sidebar: 'needs-you', log: 'needs you', logChip: 's-you', next: 'Needs you', board: { you: 1, running: 0, waiting: 1, blocked: 0 } }
const HALTED = { flow: 'blocked', sidebar: 'blocked', log: 'blocked', logChip: 's-bad', next: 'Blocked', board: { you: 0, running: 0, waiting: 1, blocked: 1 } }
const HALT = tagged('BLOCKED', 'orchestrator → human', 'gate 1 (blocked-concern): P1 is stuck.')
const PUSHED: Row[] = [
  [1, 'P1', '—', 'pushed'],
  [2, 'Q1', '—', 'pending'],
]
const ANSWERED_DECISION = `${DECISION} **Answer (human):** blue`
const ANSWERED_BLOCKED = `${BLOCKED_TO_YOU} **Answer (human):** the new one`
const ANSWERED_HALT = `${HALT} **Answer (human):** go on`
const FINAL_MERGED = { prs: [gh(80, 'merged')] }

describe("the session's turn", () => {
  const at = NOW - 5 * MIN
  const turned = (over: Partial<HostedSession>, queue: string[] = [], agents: AgentRun[] = [], rows?: Row[], extra: Partial<BoardRepo> = {}, autopilot = false) =>
    withAppSession({ ...repoOf(queue, { agents, ...extra }, rows, undefined, autopilot), hosted: undefined }, PLAN, over)
  const turn = (state: 'working' | 'asks') => ({ turn: { state, at } })
  const STOPS: Partial<HostedSession>[] = [{ state: 'ended' }, { state: 'stopped' }, ...(['done', 'error', 'interrupted'] as const).map((why) => ({ turn: { state: 'ended' as const, why, at } }))]

  it("the session's turn decides", () => {
    // Works: running with no agent at all, past an open plan-complete entry, and only a BLOCKED holds it.
    const { board: _, ...running } = RUNNING
    for (const [queue, agents] of [[[], []], [[], [quiet(ENGINEER_QUIET_MS)]], [[COMPLETE], []]] as [string[], AgentRun[]][]) {
      expect(views(turned(turn('working'), queue, agents))).toMatchObject({ ...running, board: { you: 0, running: 1, blocked: 0 } })
    }
    expect(views(turned(turn('working'), [BLOCKED_TO_YOU], [engineer()]))).toMatchObject(STOPPED)
    expect(views(turned(turn('working'), [HALT], [engineer()]))).toMatchObject(HALTED)
    // Asks, or stopped: needs you, with an engineer that never ended or with none. Blocked still reads first.
    for (const over of [turn('asks'), ...STOPS]) {
      for (const agents of [[], [engineer()]]) {
        expect(views(turned(over, [DECISION], agents)), JSON.stringify(over)).toMatchObject(STOPPED)
        // A question on the blocked step has its terminal to open, so there the step is orange in the red box.
        expect(views(turned(over, [HALT], agents)), JSON.stringify(over)).toMatchObject(over.turn?.state === 'asks' ? { ...HALTED, flow: 'you' } : HALTED)
      }
    }
    // No agent's own row reads live once the session stopped.
    const live = (over: Partial<HostedSession>) => buildPipeline(turned(over, [], [engineer()]), PLAN, NOW)!.log.flatMap((g) => g.rows).some((r) => r.live)
    expect([live({}), live(turn('working')), ...STOPS.map(live)]).toEqual([true, true, ...STOPS.map(() => false)])
    // Autopilot holds no pushed slice once stopped.
    const pushed: Row[] = [[1, 'P1', '—', 'pushed'], [2, 'Q1', '—', 'pending']]
    expect(views(turned(STOPS[2]!, [], [engineer({ ended: true })], pushed, {}, true))).toMatchObject(STOPPED)
    // No turn yet: as with no session data.
    expect(views(turned({}, [DECISION], [engineer()]))).toMatchObject(RUNNING)
    expect(views(turned({}, [DECISION]))).toMatchObject(IDLE)
  })

  describe('an answered BLOCKED', () => {
    const { next: _, ...idle } = IDLE
    const { board: _b, ...running } = RUNNING
    const ANSWERED = [ANSWERED_HALT, ANSWERED_BLOCKED]

    it('every view reads what the session does', () => {
      for (const line of ANSWERED) {
        for (const agents of [[], [engineer()]]) {
          expect(views(turned(turn('working'), [line], agents)), line).toMatchObject({ ...running, board: { you: 0, running: 1, blocked: 0 } })
          for (const over of [turn('asks'), ...STOPS]) {
            const v = views(turned(over, [line], agents))
            expect(v, `${line} ${JSON.stringify(over)}`).toMatchObject(STOPPED)
            expect(v.title).not.toBe('Nothing to do')
          }
        }
        // No turn yet: by its agents, else idle.
        expect(views(turned({}, [line], [engineer()])), line).toMatchObject(RUNNING)
        expect(views(turned({}, [line], [quiet(STALE_MS + 15 * MIN)])), line).toMatchObject(RUNNING)
        expect(views(turned({}, [line])), line).toMatchObject(idle)
      }
    })

    it('one with no answer beside it still stops the run, and so does a slice that the docs call blocked', () => {
      for (const over of [{}, turn('working'), turn('asks'), ...STOPS]) {
        for (const line of ANSWERED) {
          const v = views(turned(over, [line, HALT], [engineer()]))
          expect(v, JSON.stringify(over)).toMatchObject(over.turn?.state === 'asks' ? { ...HALTED, flow: 'you' } : HALTED)
          expect(v.steps.card.entry?.line).toBe(HALT)
        }
        expect(views(turned(over, [ANSWERED_HALT, BLOCKED_TO_YOU], [engineer()])), JSON.stringify(over)).toMatchObject(STOPPED)
        expect(views(turned(over, [ANSWERED_HALT], [], [[1, 'P1', '—', 'blocked'], [2, 'Q1', '—', 'pending']])).sidebar).toBe('blocked')
      }
    })

    it('it stays in the Waiting tab, and only one with no answer says blocked there', () => {
      const item = (line: string) => {
        const { card, rest } = views(turned(STOPS[2]!, [line, HALT])).steps
        return [card, ...rest].find((i) => i.entry?.line === line)
      }
      for (const line of ANSWERED) expect(item(line), line).toMatchObject({ tier: 'info', status: 'idle', entry: { yourAnswer: expect.any(String) } })
      const between = tagged('BLOCKED', 'engineer → orchestrator', 'the tool is missing.')
      expect(item(between)).toMatchObject({ tier: 'info', status: 'blocked' })
    })

    it('under autopilot, the wave PR is pod\'s again while it works, and yours when it stops', () => {
      const rows: Row[] = [[1, 'P1', '#9', 'pushed'], [2, 'Q1', '—', 'pending']]
      const at = (over: Partial<HostedSession>, line = ANSWERED_HALT) => views(turned(over, [line], [engineer({ ended: true })], rows, { prs: [gh(9, 'open')] }, true))
      expect(at(turn('working'))).toMatchObject({ flow: 'live', detail: 'PR #9 · Claude merges', sidebar: 'running', log: 'running', next: 'Running', board: { you: 0, running: 1 } })
      expect(at(STOPS[2]!)).toMatchObject({ flow: 'you', sidebar: 'needs-you', log: 'PR #9 open', next: 'Needs you', title: 'Merge PR #9' })
      expect(at(turn('working'), HALT)).toMatchObject({ flow: 'you', sidebar: 'blocked', log: 'PR #9 open' })
    })
  })

  it('a review or a fix cut off by the stop never reads done', () => {
    const cut = [engineer({ type: 'pod:reviewer', slice: undefined, sprint: undefined, startedAt: NOW - 70 * MIN }), engineer({ id: 'fp', slice: undefined, sprint: undefined, branch: `${PLAN}-fix` })]
    const states = (agents: AgentRun[], extra: Partial<BoardRepo> = {}, over = STOPS[4]!) => {
      const repo = turned(over, [], agents, undefined, extra)
      const { slots } = runCards(repo, runOf(repo), NOW)
      return slots.flatMap((s) => s.cards).filter((c) => c.key === 'reviewer' || c.key.startsWith('fix')).map((c) => c.state)
    }
    expect(states(cut)).toEqual(['you', 'held'])
    expect(states(cut.slice(0, 1))).toEqual(['you'])
    // The run needs nothing any more: nobody can read how they ended.
    expect(states(cut, { prs: [gh(80, 'merged', { branch: PLAN })] })).toEqual(['unknown', 'unknown'])
    // Quiet for long, with no word from the session: not done, and not one that waits.
    const quietCut = cut.map((a) => ({ ...a, lastAt: NOW - STALE_MS - MIN }))
    expect(states(quietCut, {}, {})).toEqual(['unknown', 'held'])
    // The session still works, so its newest agent is only quiet.
    expect(states(quietCut, {}, turn('working'))).toEqual(['live', 'held'])
    // A one-off run's build reads the same.
    const task = (ended: boolean) => {
      const build = engineer({ plan: undefined, slice: undefined, sprint: undefined, branch: 'task-x', ended })
      const repo = { ...repoOf([], { agents: [build], claims: [{ ...CLAIM, plan: 'task-x' }] }), hosted: undefined }
      const app = withAppSession(repo, 'task-x', STOPS[4])
      const run = listRuns({ generatedAt: NOW, gh: 'ok', repos: [app] }, NOW).find((r) => r.plan === 'task-x')!
      return runCards(app, run, NOW).slots[0]!.cards[0]!.state
    }
    expect([task(false), task(true)]).toEqual(['you', 'done'])
  })
})

describe('the views agree on what stops a run', () => {
  it('the bug: value-in-use decisions and an untagged now entry, engineer live, read running everywhere', () => {
    const v = views(repoOf([DECISION, UNTAGGED_NOW], { agents: [engineer()] }))
    expect(v).toMatchObject(RUNNING)
    expect(v.time).toMatch(/min so far$/)
  })

  it('an engineer quiet past the live window, on a long step, still reads running everywhere', () => {
    const v = views(repoOf([DECISION, UNTAGGED_NOW], { agents: [quiet(STALE_MS + 15 * MIN)] }))
    expect(v).toMatchObject(RUNNING)
  })

  it('an engineer quiet past ENGINEER_QUIET_MS reads idle everywhere, never you', () => {
    const v = views(repoOf([DECISION, UNTAGGED_NOW], { agents: [quiet(ENGINEER_QUIET_MS)] }))
    expect(v).toMatchObject(STILL)
  })

  it('only BLOCKED and plan complete stop a run', () => {
    const slice = `plan: ${PLAN} · sprint: core · slice: P1`
    const notes = [
      tagged('PENDING', 'orchestrator → human', 'The paid sample run needs your go. Which title should we use?'),
      ...['orchestrator', 'engineer', 'reviewer'].map((from) => tagged('PENDING', `${from} → human`, 'ask: which title?')),
      entry('PENDING', 'engineer → human', slice, 'Needs your decision: which rates file?'),
      entry('PENDING', 'orchestrator → human', slice, 'ask: which rates file?'),
      tagged('PENDING', 'orchestrator → human', 'gate 5 (safety-bound): hit the wave limit.'),
      tagged('PENDING', 'orchestrator → human', 'gate 7 (plan-complete): plan alpha is merged to staging.'),
      tagged('PENDING', 'orchestrator → human', 'one-way door in PR #12 — drops the old table, undo: restore the dump'),
      // Near pod's sentence, but another plan's, or with no final PR.
      tagged('PENDING', 'orchestrator → human', COMPLETE_WORDS.replace('alpha', 'beta')),
      tagged('PENDING', 'orchestrator → human', 'Plan complete. Please review the final PR https://github.com/o/r/pull/80.'),
      tagged('PENDING', 'engineer → human', COMPLETE_WORDS),
    ]
    for (const note of notes) {
      // DECISION holds the card or a row, so each note shows in the Waiting tab or on the card.
      const live = views(repoOf([DECISION, note], { agents: [engineer()] }))
      expect(live, note).toMatchObject(RUNNING)
      expect(views(repoOf([DECISION, note])), note).toMatchObject(IDLE)
      const listed = [live.steps.card, ...waitGroups(live.steps.rest).flatMap((g) => g.items)].find((i) => i.entry?.line === note.trim())
      expect(listed?.action.kind, note).toBe('answer')
    }
    expect(views(repoOf([DECISION, BLOCKED_TO_YOU]))).toMatchObject(STOPPED)
    for (const words of [COMPLETE_WORDS, COMPLETE_WORDS.replace('plan alpha complete', '**Plan `alpha` complete**')]) {
      expect(views(repoOf([DECISION, tagged('PENDING', 'orchestrator → human', words)])), words).toMatchObject(STOPPED)
    }
  })

  it('a BLOCKED to you reads needs-you, a BLOCKED between agents changes nothing', () => {
    expect(views(repoOf([BLOCKED_TO_YOU]))).toMatchObject(STOPPED)
    const between = entry('BLOCKED', 'engineer → orchestrator', `plan: ${PLAN}`, 'the tool is missing.')
    expect(views(repoOf([between]))).toMatchObject(IDLE)
  })

  it("the orchestrator's BLOCKED halt reads blocked everywhere", () => {
    const halt = tagged('BLOCKED', 'orchestrator → human', 'gate 1 (blocked-concern): P1 is stuck.')
    expect(views(repoOf([DECISION, halt]))).toMatchObject({ flow: 'blocked', sidebar: 'blocked', log: 'blocked', next: 'Blocked', board: { you: 0, running: 0, waiting: 1, blocked: 1 } })
  })

  it('a waiting wave PR reads needs-you, beside a decision', () => {
    const repo = repoOf([DECISION], { prs: [gh(78, 'open')] }, [
      [1, 'P1', '#78', 'pushed'],
      [2, 'Q1', '—', 'pending'],
    ])
    const v = views(repo)
    expect(v).toMatchObject({ flow: 'you', sidebar: 'needs-you', log: 'PR #78 open', next: 'Needs you', board: { you: 1, running: 0 } })
    expect(groupChip(v.log).cls).toBe('s-you')
    expect(v.title).toBe('Merge PR #78')
  })

  it('a staging PR reads needs-you once the final PR merged', () => {
    const repo = repoOf([], { claims: [CLAIM], prs: [gh(13, 'open', { branch: 'pod-staging', base: 'main' }), gh(80, 'merged', { branch: PLAN, base: 'pod-staging' })] }, [[1, 'P1', '#70', 'merged']], 'done')
    const run = runOf(repo)
    expect(run.state).toBe('needs-you')
    expect(currentCard(runCards(repo, run, NOW))?.key).toBe('main')
    expect(nextStatus(nextSteps(run, repo, NOW)!.card.status).label).toBe('Needs you')
  })

  it('a plan-complete hand-back reads needs-you with every slice done', () => {
    const repo = repoOf([COMPLETE], { claims: [CLAIM] }, [[1, 'P1', '#70', 'merged']], 'done')
    const run = runOf(repo)
    expect(run.state).toBe('needs-you')
    expect(nextStatus(nextSteps(run, repo, NOW)!.card.status).label).toBe('Needs you')
    // A value-in-use decision on the same finished plan doesn't hold the state.
    expect(runOf(repoOf([DECISION], { claims: [CLAIM] , agents: [engineer({ slice: 'P1' })] }, [[1, 'P1', '#70', 'merged']], 'done')).state).toBe('running')
  })

  it('an idle plan with only someday or default entries reads idle, and each stays listed and counted', () => {
    const repo = repoOf([SOMEDAY, DEFAULT_ENTRY, DECISION])
    const v = views(repo)
    expect(v).toMatchObject(IDLE)
    const items = [v.steps.card, ...v.steps.rest]
    expect(items.map((i) => i.entry?.line)).toEqual(expect.arrayContaining([SOMEDAY, DEFAULT_ENTRY, DECISION].map((l) => l.trim())))
    expect(items.every((i) => i.action.kind === 'answer')).toBe(true)
    // The card holds one; the Waiting tab lists and counts the rest, each in its kind's group.
    expect(v.steps.rest).toHaveLength(2)
    expect(waitGroups(v.steps.rest).flatMap((g) => g.items)).toHaveLength(2)
  })

  it('a non-stopping entry on the card keeps its value line and reads the run state, not Needs you', () => {
    const v = views(repoOf([DECISION], { agents: [engineer()] }))
    expect(v.next).toBe('Running')
    expect(v.title).toBe('the accent colour. Value in use: white.')
    expect(v.steps.card.detail).toBe('pod goes on with the value in use until you answer.')
  })
})

describe('an untagged entry', () => {
  /** What the repo's own page lists. */
  const onRepoPage = (repo: BoardRepo) => {
    const row = listRows({ generatedAt: NOW, gh: 'ok', repos: [repo] }, NOW).find((r) => r.plan === undefined)!
    const s = nextSteps(row, repo, NOW)!
    return [s.card, ...s.rest].flatMap((i) => (i.entry ? [[i.entry.line, i.action.kind]] : []))
  }

  it('changes no state and no headline of a run, and stays answerable on the page of its repo', () => {
    const repo = repoOf([UNTAGGED_NOW])
    const v = views(repo)
    expect(v).toMatchObject(IDLE)
    expect(v.title).toBe('Nothing to do')
    expect(v.steps.rest).toEqual([])
    expect(onRepoPage(repo)).toEqual([[UNTAGGED_NOW.trim(), 'answer']])
  })

  it('never takes the card from a tagged decision', () => {
    const v = views(repoOf([UNTAGGED_NOW, DECISION]))
    expect(v.title).toBe('the accent colour. Value in use: white.')
    expect(v.steps.rest).toEqual([])
  })

  it('raises no urgent banner', () => {
    const repo = repoOf([UNTAGGED_NOW])
    const other: BoardRepo = { ...repoOf([]), id: 'o', name: 'o', path: '/o' }
    const board = { generatedAt: NOW, gh: 'ok' as const, repos: [repo, other] }
    const runs = listRuns(board, NOW)
    expect(elsewhere(runs, board, runs.find((r) => r.repoId === 'o'), NOW)).toBeUndefined()
    expect(elsewhere(runs, board, runs.find((r) => r.repoId === 'r'), NOW)).toBeUndefined()
  })

  const LOOSE_BLOCKED = entry('BLOCKED', 'orchestrator → human', '', 'gate 1 (blocked-concern): something is stuck.')

  it("a BLOCKED with no plan leaves a run's views alone, and heads the page of its repo", () => {
    const repo = repoOf([LOOSE_BLOCKED], { agents: [engineer()] })
    const v = views(repo)
    expect(v).toMatchObject(RUNNING)
    expect(v.title).toBe('Nothing to do')
    expect(v.steps.rest).toEqual([])
    expect(onRepoPage(repo)).toEqual([[LOOSE_BLOCKED.trim(), 'answer']])
  })

  const DONE: Row[] = [[1, 'P1', '#70', 'merged']]
  const repoRow = (line: string) => {
    const repo = repoOf([line], { branches: [] }, DONE, 'done')
    return { repo, row: listRuns({ generatedAt: NOW, gh: 'ok', repos: [repo] }, NOW)[0]! }
  }

  it('a repo row keeps it as its card', () => {
    const { repo, row } = repoRow(LOOSE_BLOCKED)
    expect(row.plan).toBeUndefined()
    expect(nextSteps(row, repo, NOW)!.card.entry?.line).toBe(LOOSE_BLOCKED.trim())
  })

  it('for the whole repo, a note raises no banner, and a BLOCKED raises one that opens the repo, also when it has runs', () => {
    const { repo } = repoRow(UNTAGGED_NOW)
    const selected: BoardRepo = { ...repoOf([]), id: 'o', name: 'o', path: '/o' }
    const board = { generatedAt: NOW, gh: 'ok' as const, repos: [selected, repo] }
    const runs = listRuns(board, NOW)
    expect(elsewhere(runs, board, runs.find((r) => r.repoId === 'o'), NOW)).toBeUndefined()
    const plan = repoOf([LOOSE_BLOCKED])
    const board2 = { generatedAt: NOW, gh: 'ok' as const, repos: [selected, plan] }
    const rows = listRows(board2, NOW)
    const loose = { item: { tier: 'blocked', entry: { line: LOOSE_BLOCKED.trim() } }, name: 'r', href: '#/r', more: 0 }
    expect(elsewhere(rows, board2, rows.find((r) => r.repoId === 'o' && r.plan !== undefined), NOW)).toMatchObject(loose)
    // Also from a run of the same repo, and never from the repo's own page.
    expect(elsewhere(rows, board2, rows.find((r) => r.repoId === 'r' && r.plan !== undefined), NOW)).toMatchObject(loose)
    expect(elsewhere(rows, board2, rows.find((r) => r.repoId === 'r' && r.plan === undefined), NOW)).toBeUndefined()
  })
})

describe('a stop reads first on the wave in progress', () => {
  it.each([
    ['a quiet engineer', { agents: [quiet(STALE_MS + 15 * MIN)] }, undefined],
    ['a live engineer', { agents: [engineer()] }, undefined],
    ['a pushed slice', {}, PUSHED],
  ])('a halt with %s reads blocked in all six views', (_n, extra: Partial<BoardRepo>, rows: Row[] | undefined) => {
    expect(views(repoOf([HALT], extra, rows))).toMatchObject(HALTED)
  })

  it.each([
    ['no engineer', {}, undefined],
    ['an engineer quiet past ENGINEER_QUIET_MS', { agents: [quiet(ENGINEER_QUIET_MS)] }, undefined],
    ['an ended engineer', { agents: [engineer({ ended: true })] }, undefined],
    ['a pushed slice, its engineer ended', { agents: [engineer({ ended: true })] }, PUSHED],
  ])('a plan-complete entry with %s reads needs you in all six views', (_n, extra: Partial<BoardRepo>, rows: Row[] | undefined) => {
    expect(views(repoOf([COMPLETE], extra, rows))).toMatchObject(STOPPED)
  })
})

describe('an engineer at work past a plan-complete entry whose PR merged', () => {
  it.each([
    ['fresh', engineer()],
    ['quiet under ENGINEER_QUIET_MS', quiet(ENGINEER_QUIET_MS - MIN)],
  ])('%s: all six read running, and nothing says the run is stopped', (_n, agent) => {
    const v = views(repoOf([COMPLETE], { agents: [agent], ...FINAL_MERGED }))
    expect(v).toMatchObject(RUNNING)
    expect(v.steps.card.detail).toBe('Pod is at work on this run. Answer when you can.')
    // The entry stays listed and answerable.
    expect(v.steps.card.entry?.line).toBe(COMPLETE)
    expect(v.steps.card.action.kind).toBe('answer')
  })

  it('offers no reply and raises no banner', () => {
    const repo = repoOf([COMPLETE], { agents: [engineer()], ...FINAL_MERGED })
    expect(runReplies(repo, PLAN, NOW)).toEqual([])
    const selected: BoardRepo = { ...repoOf([]), id: 'o', name: 'o', path: '/o' }
    const board = { generatedAt: NOW, gh: 'ok' as const, repos: [selected, repo] }
    const runs = listRuns(board, NOW)
    expect(elsewhere(runs, board, runs.find((r) => r.repoId === 'o'), NOW)).toBeUndefined()
  })

  it('a halt still reads first, and so does a BLOCKED naming the slice', () => {
    expect(views(repoOf([COMPLETE, HALT], { agents: [engineer()], ...FINAL_MERGED }))).toMatchObject(HALTED)
    expect(views(repoOf([COMPLETE, BLOCKED_TO_YOU], { agents: [engineer()], ...FINAL_MERGED }))).toMatchObject({ flow: 'you', sidebar: 'needs-you', log: 'needs you', next: 'Needs you', board: { you: 1 } })
  })
})

describe('the ask label', () => {
  it('has its own Waiting group, first among the pending groups', () => {
    const ask = (body: string) => tagged('PENDING', 'engineer → human', body)
    const v = views(repoOf([ask('ask: which title?'), ask('ask: another one?'), DECISION]))
    expect(v.steps.card.kind?.label).toBe('ask')
    expect(waitGroups(v.steps.rest).map((g) => g.label)).toEqual(['Asks', 'Decisions'])
  })
})

describe('a one-way door', () => {
  const DOOR = tagged('PENDING', 'orchestrator → human', 'one-way door in PR #12 — drops the old table, undo: restore from the dump')

  it('its stop is the wave PR, while that waits', () => {
    const rows: Row[] = [
      [1, 'P1', '#12', 'pushed'],
      [2, 'Q1', '—', 'pending'],
    ]
    const v = views(repoOf([DOOR], { prs: [gh(12, 'open')] }, rows))
    expect(v).toMatchObject({ flow: 'you', sidebar: 'needs-you', log: 'PR #12 open', logChip: 's-you', next: 'Needs you', board: { you: 1, running: 0, waiting: 1, blocked: 0 } })
    expect(v.title).toBe('Merge PR #12')
  })
})

describe('under autopilot, while pod holds a pushed slice', () => {
  const ROWS: Row[] = [
    [1, 'P1', '#9', 'pushed'],
    [2, 'Q1', '—', 'pending'],
  ]
  const ASK = tagged('PENDING', 'orchestrator → human', 'Which title should we use?')
  const ANSWERED = [`${ASK} **Answer (human):** the short one`, ANSWERED_DECISION]
  const ended = (ago: number) => engineer({ ended: true, lastAt: NOW - ago, active: [[NOW - ago - 30 * MIN, NOW - ago]] })
  const repo = (ago: number) => repoOf(ANSWERED, { agents: [ended(ago)], prs: [gh(9, 'open')] }, ROWS, undefined, true)

  it('an answered question and an answered decision offer no continue', () => {
    const r = repo(10 * MIN)
    expect(runReplies(r, PLAN, NOW)).toEqual([])
    expect(views(r).title).not.toBe('Send continue')
  })

  it('pod dead: past the window, continue returns', () => {
    expect(runReplies(repo(ENGINEER_QUIET_MS), PLAN, NOW).map((r) => r.reply)).toEqual(['continue'])
  })

  describe('the exemption: pod really stopped', () => {
    const fresh = (queue: string[], rows: Row[], number: number) => repoOf(queue, { agents: [ended(10 * MIN)], prs: [gh(number, 'open')] }, rows, undefined, true)
    const replies = (r: BoardRepo) => runReplies(r, PLAN, NOW).map((x) => x.reply)

    it('an answered gate of an older pod, naming the pushed PR, changes nothing', () => {
      const gate = tagged('PENDING', 'orchestrator → human', 'gate 6 (escalation-valve): wave PR #9 is withheld.')
      const r = fresh([`${gate} **Answer (human):** go on`], ROWS, 9)
      expect(replies(r)).toEqual([])
    })

    it('a BLOCKED halt with a pushed slice, answered: continue is offered', () => {
      expect(replies(fresh([`${HALT} **Answer (human):** go on`], ROWS, 9))).toEqual(['continue'])
    })
  })
})

// Its engineer is done, so in an idle run the flow has only the work that didn't start.
describe('a pushed slice', () => {
  const OPEN_PR: Row[] = [
    [1, 'P1', '#9', 'pushed'],
    [2, 'Q1', '—', 'pending'],
  ]
  const ended = (ago: number) => engineer({ ended: true, lastAt: NOW - ago, active: [[NOW - ago - 30 * MIN, NOW - ago]] })
  const autopilot = (agents: AgentRun[], state: PrStatus['state'] = 'open', queue = [ANSWERED_DECISION]) => repoOf(queue, { agents, prs: [gh(9, state)] }, OPEN_PR, undefined, true)

  it('under autopilot, while pod holds it: all six read running, with no continue', () => {
    const repo = autopilot([ended(10 * MIN)])
    expect(views(repo)).toMatchObject(RUNNING)
    expect(runReplies(repo, PLAN, NOW)).toEqual([])
  })

  it('under autopilot with its PR merged: still running while pod is alive, it records the merge itself', () => {
    const repo = autopilot([ended(10 * MIN)], 'merged')
    expect(views(repo)).toMatchObject(RUNNING)
    expect(runReplies(repo, PLAN, NOW)).toEqual([])
  })

  it.each(['open', 'merged'] as const)('under autopilot, pod dead (PR %s): idle once no agent of the plan wrote for ENGINEER_QUIET_MS, and continue is the way out', (state) => {
    const repo = autopilot([ended(ENGINEER_QUIET_MS)], state)
    expect(views(repo)).toMatchObject({ flow: state === 'open' ? 'unknown' : 'wait', sidebar: 'idle', log: 'waiting', board: { you: 0, running: 0, waiting: 2, blocked: 0 } })
    expect(runReplies(repo, PLAN, NOW).map((r) => r.reply)).toEqual(['continue'])
  })

  it('under autopilot with no agent read at all: idle, not running for ever', () => {
    expect(views(autopilot([], 'open', [DECISION]))).toMatchObject(STILL)
  })

  it('on a manual run with its PR merged: not running, and continue is on the card', () => {
    const repo = repoOf([DECISION], { agents: [ended(10 * MIN)], prs: [gh(9, 'merged')] }, OPEN_PR)
    const v = views(repo)
    expect(v).toMatchObject({ flow: 'wait', sidebar: 'idle', log: 'waiting', board: { you: 0, running: 0, waiting: 2, blocked: 0 } })
    expect(v.title).toBe('Send continue')
  })

  it('on a manual run with no PR to wait on: running while an agent wrote lately, then idle', () => {
    expect(views(repoOf([DECISION], { agents: [ended(10 * MIN)] }, PUSHED))).toMatchObject(RUNNING)
    expect(views(repoOf([DECISION], { agents: [ended(ENGINEER_QUIET_MS)] }, PUSHED))).toMatchObject(IDLE)
  })
})

describe('the reply follows the running rule', () => {
  it('an answered decision and an engineer quiet 45 min: no reply, all six read running', () => {
    const repo = repoOf([ANSWERED_DECISION], { agents: [quiet(STALE_MS + 15 * MIN)] })
    expect(views(repo)).toMatchObject(RUNNING)
    expect(runReplies(repo, PLAN, NOW)).toEqual([])
  })

  it('a dead engineer: continue is offered once it has been quiet ENGINEER_QUIET_MS', () => {
    const repo = repoOf([ANSWERED_DECISION], { agents: [quiet(ENGINEER_QUIET_MS)] })
    expect(runReplies(repo, PLAN, NOW).map((r) => r.reply)).toEqual(['continue'])
    expect(ENGINEER_QUIET_MS).toBe(60 * MIN)
  })

  it('an answered BLOCKED does not wait for the window: past the live window, continue is offered, though the engineer may be at work', () => {
    for (const line of [ANSWERED_HALT, ANSWERED_BLOCKED]) {
      const repo = repoOf([line], { agents: [quiet(STALE_MS + 15 * MIN)] })
      expect(views(repo)).toMatchObject({ ...RUNNING, title: 'Send continue' })
      expect(runReplies(repo, PLAN, NOW).map((r) => r.reply)).toEqual(['continue'])
    }
  })
})

describe('the Log on a wave pod is merging', () => {
  const rows: Row[] = [
    [1, 'P1', '#9', 'pushed'],
    [2, 'Q1', '—', 'pending'],
  ]

  it('reads running while no PR waits on you, and PR #N open once one does', () => {
    const merging = views(repoOf([DECISION], { agents: [engineer({ ended: true })], prs: [gh(9, 'open')] }, rows, undefined, true))
    expect(merging).toMatchObject({ flow: 'live', sidebar: 'running', log: 'running', logChip: 's-run', next: 'Running', board: { you: 0, running: 1, waiting: 1, blocked: 0 } })
    expect(merging.detail).toBe('PR #9 · Claude merges')
    const stopped = views(repoOf([HALT], { prs: [gh(9, 'open')] }, rows, undefined, true))
    expect(stopped).toMatchObject({ flow: 'you', sidebar: 'blocked', log: 'PR #9 open', logChip: 's-you', next: 'Blocked', board: { you: 1, running: 0, waiting: 1, blocked: 0 } })
  })
})

describe('the urgent banner follows the predicate', () => {
  const selected = () => ({ ...repoOf([]), id: 'o', name: 'o', path: '/o' })
  const banner = (queue: string[]) => {
    const board = { generatedAt: NOW, gh: 'ok' as const, repos: [selected(), repoOf(queue)] }
    const runs = listRuns(board, NOW)
    return elsewhere(runs, board, runs.find((r) => r.repoId === 'o'), NOW)
  }

  it('another run\'s stop raises one, also over a selected card that only holds a decision', () => {
    expect(banner([BLOCKED_TO_YOU])?.item.key).toBe(`entry:${BLOCKED_TO_YOU.trim()}`)
    const a = repoOf([BLOCKED_TO_YOU])
    const b: BoardRepo = { ...repoOf([DECISION]), id: 'o', name: 'o', path: '/o' }
    const board = { generatedAt: NOW, gh: 'ok' as const, repos: [a, b] }
    const runs = listRuns(board, NOW)
    expect(elsewhere(runs, board, runs.find((r) => r.repoId === 'o'), NOW)?.run.repoId).toBe('r')
  })
})

// Hosted sessions (terminal-tab M1): a session that waits for you in the terminal reads needs-you in the
// sidebar, on the card, and on the flow, on the run it joins or on the repo row. The Log and the wave board keep the plan's own reading.
describe('hosted sessions', () => {
  const session = (over: Partial<HostedSession> = {}): HostedSession => ({
    marker: 'mark-1',
    sessionId: 'sess-1',
    liveSession: 'sess-1',
    sessions: ['sess-1'],
    skill: 'plan',
    startedAt: NOW - 2 * MIN,
    state: 'live',
    hooked: false,
    prompted: false,
    ...over,
  })
  const read = (repo: BoardRepo, run: RunSummary) => ({ sidebar: run.state, next: nextStatus(nextSteps(run, repo, NOW)!.card.status).label })
  const repoRowOf = (repo: BoardRepo) => listRuns({ generatedAt: NOW, gh: 'ok', repos: [repo] }, NOW).find((r) => r.plan === undefined)

  it('a hosted waiting session reads needs-you in the sidebar and the card', () => {
    // An idle plan, its engineer quiet, dispatched from the session: the session waits, so the run needs you.
    const idle = repoOf([DECISION], { agents: [quiet(ENGINEER_QUIET_MS)] })
    expect(views(idle)).toMatchObject(STILL)
    const waiting = { ...idle, hosted: [session()] }
    expect(read(waiting, runOf(waiting))).toEqual({ sidebar: 'needs-you', next: 'Needs you' })
    // The same with no item on the card (the nothing card wears the run's status).
    const bare = { ...repoOf([], { agents: [quiet(ENGINEER_QUIET_MS)] }), hosted: [session()] }
    expect(read(bare, runOf(bare))).toEqual({ sidebar: 'needs-you', next: 'Needs you' })
    // A running plan rises too.
    const live = { ...repoOf([], { agents: [engineer()] }), hosted: [session()] }
    expect(read(live, runOf(live))).toEqual({ sidebar: 'needs-you', next: 'Needs you' })

    // Hooked, the session is live and changes nothing.
    const hooked = { ...idle, hosted: [session({ hooked: true })] }
    expect(views(hooked)).toMatchObject(STILL)
    // A halted plan stays blocked everywhere.
    const halted = { ...repoOf([HALT], { agents: [quiet(ENGINEER_QUIET_MS)] }), hosted: [session()] }
    expect(views(halted)).toMatchObject({ ...HALTED, flow: 'you' })

    // A session that joins no run waits on the repo row: needs-you there, the plan untouched.
    const outside = { ...idle, hosted: [...idle.hosted!, session({ sessionId: 'sess-x', liveSession: 'sess-x', sessions: ['sess-x'] })] }
    expect(views(outside)).toMatchObject(STILL)
    const row = repoRowOf(outside)!
    expect(row.where).toBe('session · waiting for you')
    expect(read(outside, row)).toEqual({ sidebar: 'needs-you', next: 'Needs you' })
  })

  it('a starting or live session on the repo row reads running in the sidebar and the card, with the running card', () => {
    const idle = repoOf([DECISION], { agents: [quiet(ENGINEER_QUIET_MS)] })
    for (const state of ['starting', 'live'] as const) {
      const outside = { ...idle, hosted: [...idle.hosted!, session({ state, startedAt: NOW, hooked: true, sessionId: 'sess-x', liveSession: 'sess-x', sessions: ['sess-x'] })] }
      // The plan keeps its own reading.
      expect(views(outside), state).toMatchObject(STILL)
      const row = repoRowOf(outside)!
      expect(row.where).toBe('session · no plan yet')
      expect(read(outside, row)).toEqual({ sidebar: 'running', next: 'Running' })
      expect(nextSteps(row, outside, NOW)!.card).toMatchObject({ key: 'running:mark-1', title: "A session runs in this repo's terminal", action: { kind: 'open-terminal' } })
    }
  })

  it('a blocked run whose session waits keeps Blocked on the card and in the sidebar', () => {
    // A blocked slice and no answerable entry: the run is blocked; the waiting card is the card, but wears the run's state.
    const blocked = repoOf([], { agents: [quiet(ENGINEER_QUIET_MS)] }, [
      [1, 'P1', '—', 'blocked'],
      [2, 'Q1', '—', 'pending'],
    ])
    expect(runOf(blocked).state).toBe('blocked')
    const waiting = { ...blocked, hosted: [session()] }
    const run = runOf(waiting)
    expect(nextSteps(run, waiting, NOW)!.card.key).toBe('waiting:mark-1')
    expect(read(waiting, run)).toEqual({ sidebar: 'blocked', next: 'Blocked' })
  })
})


// What the sidebar, the flow, and the Next step card say of one run on one Board: a background command, a merged PR, and an
// agent that was stopped.
describe('the sidebar, the flow, and the Next step card say the same', () => {
  const at = NOW - 5 * MIN
  const TASK = 'task-x'
  const ended = { state: 'ended' as const, why: 'done' as const, at }
  const working = { state: 'working' as const, at }
  const session = (over: Partial<HostedSession> = {}): HostedSession => ({
    marker: 'm1', sessionId: 'sess-1', liveSession: 'sess-1', sessions: ['sess-1'], skill: 'task', startedAt: NOW - 90 * MIN, state: 'live', hooked: true, prompted: true, turn: ended, ...over,
  })
  const task = (branch: string, over: Partial<AgentRun> = {}): AgentRun => engineer({ id: branch, plan: undefined, sprint: undefined, slice: undefined, branch, ...over } as Partial<AgentRun>)
  const reviewer = task(TASK, { id: 'rev', type: 'pod:reviewer', kind: 'task', startedAt: NOW - 20 * MIN, lastAt: NOW - 10 * MIN, ended: true, fixes: 0 })
  const built = [task(TASK, { ended: true, lastAt: NOW - 30 * MIN }), reviewer]
  const board = (over: Partial<BoardRepo>, queue: string[] = [], rows?: Row[], status?: string): BoardRepo => ({ ...repoOf(queue, {}, rows, status), refs: [TASK], ...over })
  const pr = (state: PrStatus['state'], branch = TASK) => gh(7, state, { branch, ...(state === 'merged' ? { mergedAt: NOW - 3 * MIN } : {}) })

  /** What still runs is on the card where the run is, in the words of the Next step card, and on no other card. */
  function stillAgrees(flow: CardFlow, still: string | undefined) {
    const current = currentCard(flow)
    for (const c of flow.slots.flatMap((s) => s.cards)) expect(c.still, c.key).toBe(c === current ? still : undefined)
  }

  function say(repo: BoardRepo, ref = TASK) {
    const rows = listRows({ generatedAt: NOW, gh: 'ok', repos: [repo] }, NOW)
    const run = rows.find((r) => r.plan === ref)!
    const side = repoGroups([repo], rows, NOW)[0]!.runs.find((r) => r.run.plan === ref)!
    const flow = runCards(repo, run, NOW)
    const cards = flow.slots.flatMap((s) => s.cards)
    const { card } = nextSteps(run, repo, NOW)!
    stillAgrees(flow, card.still)
    const corner = runChip(runStatus(run)).label
    // One word everywhere, a turning ring on a card only while the run runs, and then on one at least.
    expect(nextStatus(card.status).label.toLowerCase()).toBe(corner)
    expect(side.word.split(',')[0]).toBe(corner)
    expect(cards.some((c) => c.state === 'live')).toBe(run.state === 'running')
    return { state: corner, sidebar: side.word, sign: side.sign, card, flow: (key: string) => cards.find((c) => c.key === key) }
  }

  it('a background command alone: the turn has ended, the PR is yours to merge, and the card names what still runs', () => {
    const open = (turn: HostedSession['turn'], state: HostedSession['state'] = 'live') => say(board({ agents: built, prs: [pr('open')], hosted: [session({ turn, state })] }))
    const one = open({ ...ended, shells: 1 })
    expect(one).toMatchObject({ state: 'needs you', card: { title: 'Merge PR #7', still: 'Still running: 1 background command' } })
    expect(one.flow('merge')).toMatchObject({ state: 'you', still: 'Still running: 1 background command' })
    // Merged with a command left: the Merge card has its check and the line.
    expect(say(board({ agents: built, prs: [pr('merged')], hosted: [session({ turn: { ...ended, shells: 1 } })] })).flow('merge')).toMatchObject({ state: 'done', still: expect.any(String) })
    expect(open({ ...ended, shells: 3 }).card.still).toBe('Still running: 3 background commands')
    // Nothing is left, a new turn runs, or the session closed and took its commands with it.
    for (const s of [open(ended), open(working), open({ ...ended, shells: 1 }, 'stopped')]) expect(s.card.still).toBeUndefined()
    // Before a PR: the terminal is what you can open. It is no limit of autopilot's either: a command may be what Claude waits for.
    const plan = (autopilot: boolean, shells?: number) =>
      say({ ...repoOf([], {}, undefined, undefined, autopilot), refs: [PLAN], hosted: [session({ plans: [{ slug: PLAN, at }], turn: { ...ended, ...(shells ? { shells } : {}) } })] }, PLAN).card
    expect(plan(false, 1)).toMatchObject({ title: 'Claude waits for you in the terminal', action: { kind: 'open-terminal' }, still: expect.any(String) })
    expect(plan(true, 1).title).toBe('Claude waits for you in the terminal')
    expect(plan(true).title).toBe('Autopilot stopped at its limit')
    // A talk with no plan yet has the line too.
    const saved = { id: 's1', kind: 'talk' as const, startedAt: at, sessions: ['m1'] }
    const talk = { ...board({ hosted: [session({ turn: { ...ended, shells: 1 } })], saved: [saved] }), refs: [] }
    const row = listRows({ generatedAt: NOW, gh: 'ok', repos: [talk] }, NOW).find((r) => r.id === 's1')!
    const { card } = nextSteps(row, talk, NOW)!
    expect(card).toMatchObject({ title: 'Claude answered in the terminal', still: expect.any(String) })
    const start = runCards(talk, row, NOW)
    expect(currentCard(start)).toMatchObject({ key: 'start', state: 'idle' })
    stillAgrees(start, card.still)
  })

  it('a merged PR says merged, whatever its session does', () => {
    const plan = (agents: AgentRun[], hosted: HostedSession[], queue: string[] = []) =>
      say({ ...repoOf(queue, { agents, prs: [pr('merged', PLAN)] }, [[1, 'P1', '#70', 'merged']], 'done'), refs: [PLAN], hosted }, PLAN)
    const named = (over: Partial<HostedSession>) => session({ plans: [{ slug: PLAN, at }], ...over })
    const sessions: [string, Partial<HostedSession>][] = [['stopped', { turn: ended }], ['a command left', { turn: { ...ended, shells: 1 } }], ['closed', { state: 'ended', resume: 'ok' }]]
    for (const [name, over] of sessions) {
      for (const s of [say(board({ agents: built, prs: [pr('merged')], hosted: [session(over)] })), plan([], [named(over)])]) {
        expect(s, name).toMatchObject({ state: 'merged', sidebar: 'merged', sign: 'finished' })
        expect(s.flow('merge'), name).toMatchObject({ state: 'done', detail: expect.stringMatching(/merged/) })
        expect(`${s.card.title} ${s.card.detail}`, name).toMatch(/PR #7 merged/)
      }
    }
    // Claude is at work after it: the run runs, and the merge still shows in all three.
    for (const s of [say(board({ agents: built, prs: [pr('merged')], hosted: [session({ turn: working })] })), plan([], [named({ turn: working })])]) {
      expect(s).toMatchObject({ state: 'running', sidebar: 'running, PR merged', card: { title: 'PR #7 merged' } })
      expect(s.flow('merge')).toMatchObject({ detail: expect.stringMatching(/merged/) })
    }
    const atWork = say(board({ agents: [...built, task(TASK, { id: 'late', startedAt: NOW - 2 * MIN })], prs: [pr('merged')], hosted: [session({ turn: working })] }))
    expect(atWork).toMatchObject({ state: 'running', card: { title: 'PR #7 merged' } })
    expect(atWork.flow('merge')).toMatchObject({ state: 'done' })
    // Closed with no merge is not merged.
    const closed = say(board({ agents: built, prs: [pr('closed')], hosted: [session()] }))
    expect([closed.state, closed.sidebar, closed.card.title]).not.toContain(expect.stringMatching(/merged/))
    expect(closed.state).toBe('needs you')
    // gh never answered about the branch: the app doesn't say that nothing began there.
    const asked = (read: boolean) => say(board({ agents: built, hosted: [session({ turn: undefined })], ghReads: [{ branch: TASK, read }] })).flow('merge')?.detail
    expect(asked(false)).not.toBe(asked(true))
    // A plan the same, once its sprints are done. While its engineers build, there is no final PR to know of.
    const final = (read: boolean, agents: AgentRun[], rows: Row[], status?: string) =>
      say({ ...repoOf([], { agents, ghReads: [{ branch: PLAN, read }] }, rows, status), refs: [PLAN], hosted: [named({ turn: undefined })] }, PLAN).flow('merge')?.detail
    const isDone: [AgentRun[], Row[], string] = [[], [[1, 'P1', '#70', 'merged']], 'done']
    expect(final(false, ...isDone)).toBe(asked(false))
    expect(final(true, ...isDone)).toBe(asked(true))
    expect(final(false, [engineer()], WAVES)).toBe(asked(true))
  })

  it("a wave's merged PR stays in the flow until pod has written it down", () => {
    const rows: Row[] = [[1, 'P1', '#9', 'pushed'], [2, 'Q1', '—', 'pending']]
    const wave = (turn: HostedSession['turn']) =>
      say({ ...repoOf([], { agents: [engineer({ ended: true })], prs: [gh(9, 'merged')] }, rows), refs: [PLAN], hosted: [session({ turn })] }, PLAN)
    for (const turn of [ended, { ...ended, shells: 1 }]) expect(wave(turn)).toMatchObject({ state: 'needs you', card: { title: 'Send continue', detail: 'PR #9 merged.' } })
    for (const turn of [ended, working]) expect(wave(turn).flow('merge:core/1/9')).toMatchObject({ state: 'done', detail: 'merged PR #9' })
    expect(wave(working)).toMatchObject({ state: 'running', card: { title: 'PR #9 merged' } })
    // A wave can have a PR for each slice. The one that is still open has its own card, by hand and under autopilot.
    const both: Row[] = [[1, 'P1', '#9', 'pushed'], [1, 'P2', '#10', 'pushed'], [2, 'Q1', '—', 'pending']]
    const half = (turn: HostedSession['turn'], autopilot: boolean) =>
      say({ ...repoOf([], { agents: [engineer({ ended: true })], prs: [gh(9, 'merged'), gh(10, 'open')] }, both, undefined, autopilot), refs: [PLAN], hosted: [session({ turn })] }, PLAN)
    const byHand = half(ended, false)
    expect(byHand).toMatchObject({ state: 'needs you', card: { title: 'Merge PR #10' } })
    expect(byHand.flow('merge:core/1/10')).toMatchObject({ state: 'you', detail: 'PR #10 · you merge' })
    const auto = half(working, true)
    expect(auto).toMatchObject({ state: 'running' })
    expect(auto.flow('merge:core/1/10')).toMatchObject({ state: 'live', detail: 'PR #10 · Claude merges' })
    for (const s of [byHand, auto]) expect(s.flow('merge:core/1/9')).toMatchObject({ state: 'done' })
  })

  describe('an agent that was stopped, and wrote no end', () => {
    const other = 'task-y'
    /** Two runs of one session: the session counts for the one that it touched last. */
    const two = (turn: HostedSession['turn'], [x, y]: [Partial<AgentRun>, Partial<AgentRun>], over: Partial<HostedSession> = {}) =>
      board({ refs: [TASK, other], agents: [task(TASK, { lastAt: NOW - 3 * MIN, ...x }), task(other, { lastAt: NOW - 2 * MIN, ...y })], hosted: [session({ turn, ...over })] })
    const over = { work: 'over' as const }

    it('both stopped: neither run says running, and each has the terminal to open', () => {
      for (const [turn, more] of [[ended, {}], [{ ...ended, why: 'interrupted' as const }, {}], [ended, { state: 'stopped', stopReason: 'app closed', resume: 'ok' }]] as [HostedSession['turn'], Partial<HostedSession>][]) {
        const repo = two(turn, [over, over], more)
        for (const ref of [TASK, other]) {
          const s = say(repo, ref)
          expect(s, ref).toMatchObject({ state: 'needs you', sign: 'needs-you', card: { action: { kind: 'open-terminal', marker: 'm1' } } })
          expect(s.flow('engineer'), ref).toMatchObject({ state: 'you' })
        }
      }
    })

    it('one stopped, and one at work: only that one runs, and the app is not sure of the other', () => {
      const repo = two(working, [over, {}])
      expect(say(repo, other)).toMatchObject({ state: 'running' })
      const s = say(repo)
      expect(s).toMatchObject({ state: 'idle', card: { title: 'Not sure if Claude still works on this', action: { kind: 'open-terminal', marker: 'm1' } } })
      expect(s.flow('engineer')).toMatchObject({ state: 'unknown' })
      // A question of the agent at work is that run's alone.
      const asks = two({ state: 'asks', at, kind: 'permission', agents: [other] }, [over, {}])
      expect([say(asks, other).state, say(asks).state]).toEqual(['needs you', 'idle'])
    })

    it('a plan whose session went on with another run and stopped there: not running, and not nothing to do', () => {
      const rows: Row[] = [[1, 'P1', '—', 'pushed'], [2, 'Q1', '—', 'pending']]
      const agents = [engineer({ ended: true, lastAt: NOW - 10 * MIN }), task(TASK, { ended: true, startedAt: NOW - 5 * MIN })]
      const plan = (turn: HostedSession['turn']) => say({ ...repoOf([], { agents }, rows), refs: [PLAN, TASK], hosted: [session({ turn })] }, PLAN)
      expect(plan(ended)).toMatchObject({ state: 'idle', card: { title: 'Not sure if Claude still works on this', action: { kind: 'open-terminal', marker: 'm1' } } })
      expect(plan(working)).toMatchObject({ state: 'running' })
    })

    it('in one run, the card of the stopped one has no turning ring while the other works', () => {
      const rows: Row[] = [[1, 'P1', '—', 'pending'], [1, 'P2', '—', 'pending']]
      const agents = [engineer({ id: 'e1' }), engineer({ id: 'e2', slice: 'P2', ...over })]
      const s = say({ ...repoOf([], { agents }, rows), refs: [PLAN], hosted: [session({ turn: working })] }, PLAN)
      expect(s.flow('engineer:core/1/P1')).toMatchObject({ state: 'live' })
      expect(s.flow('engineer:core/1/P2')).toMatchObject({ state: 'unknown' })
    })

    it('an agent that Claude Code lists stays at work, however long it is quiet', () => {
      const quietFor = { lastAt: NOW - 3 * 60 * MIN, startedAt: NOW - 4 * 60 * MIN }
      const repo = two(working, [{ ...quietFor, work: 'on' }, {}])
      expect(say(repo)).toMatchObject({ state: 'running' })
      expect(say(repo).flow('engineer')).toMatchObject({ state: 'live' })
      // With no word about it, a quiet one is one that the app isn't sure of.
      expect(say(two(working, [quietFor, {}])).card.title).toBe('Not sure if Claude still works on this')
    })
  })
})
