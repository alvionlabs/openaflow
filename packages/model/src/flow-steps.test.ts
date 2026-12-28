import { describe, expect, it } from 'vitest'
import { withAppSession } from '../test/load-fixture.ts'
import type { AgentRun, BoardRepo, HostedSession, PrStatus, SavedRun } from './board.ts'
import { buildFlow, FLOW_STEPS, runSteps, stagingBranches, type FlowStepDef } from './flow-steps.ts'
import { listRows } from './runs.ts'
import type { Stage, Step } from './steps.ts'
import { buildRepoModel, type RepoFiles } from './run-model.ts'

// Every snapshot is built inline: test/no-io.test.ts scans this folder, so no file reads here.

const NOW = Date.UTC(2026, 9, 30, 12)
const MIN = 60_000
const README = '# pod docs\n\npod docs: 2\n'
const STAGING_DECISION = '# Decisions\n\n## 2026-10-18 — merge target: staging\n\nDecision: merges land on `pod-staging`; the human moves them to `main`.\n'

type PlanOpts = { look?: string | null; links?: string; autopilot?: boolean; sprintStatus?: string }

function planDoc({ look = 'The human picked direction B.', links = '', autopilot = false, sprintStatus = 'active' }: PlanOpts = {}): string {
  return [
    '# Plan: Alpha',
    '',
    '_Generated: 2026-10-18 · Status: active_',
    ...(autopilot ? ['<!-- autopilot-run: started=2026-10-18T10:00:00Z sprints=1 waves=2 -->'] : []),
    '',
    '## Goal',
    '',
    links,
    '',
    '## Sprint sequence',
    '',
    '| Sprint | Goal | Status | Depends on |',
    '|--------|------|--------|------------|',
    `| one | goal | ${sprintStatus} | — |`,
    '',
    ...(look === null ? [] : ['## Look', look, '']),
    '## Key decisions',
    '',
  ].join('\n')
}

const SPRINT = [
  '# Sprint: one',
  '',
  '_From plan: pod-docs/plans/alpha.md · Slug: one · Status: active · Generated: 2026-10-18_',
  '',
  '## Status board',
  '',
  '| Wave | Slice | Title | Branch | PR | Status | Confidence | Depends on |',
  '|------|-------|-------|--------|----|--------|------------|------------|',
  '| 1 | A1 | Title A1 | one-A1 | #5 | merged | high | — |',
  '| 2 | B1 | Title B1 | one-B1 | — | pending | — | A1 |',
  '',
].join('\n')

type RepoOpts = PlanOpts & { research?: string[]; decisions?: string; agents?: AgentRun[]; prs?: PrStatus[] }

function filesOf(o: RepoOpts = {}): RepoFiles {
  // The active sprint doc decides autopilot, so it carries the marker too.
  const sprint = o.autopilot ? SPRINT.replace('\n\n## Status board', '\n<!-- autopilot-run: started=2026-10-18T10:00:00Z sprints=1 waves=2 -->\n\n## Status board') : SPRINT
  const files: RepoFiles = { 'pod-docs/README.md': README, 'pod-docs/plans/alpha.md': planDoc(o), 'pod-docs/sprints/one.md': sprint }
  for (const slug of o.research ?? []) files[`pod-docs/research/${slug}.md`] = '# Research\n'
  if (o.decisions !== undefined) files['pod-docs/decisions.md'] = o.decisions
  return files
}

function repo(o: RepoOpts = {}): BoardRepo {
  const files = filesOf(o)
  return { id: 'r', name: 'r', path: '/r', source: 'registered', model: buildRepoModel(files), agents: o.agents ?? [], prs: o.prs ?? [], claims: [] }
}

const gh = (number: number, state: PrStatus['state'], branch: string, base?: string, mergedAt?: number): PrStatus => ({
  number,
  state,
  checks: 'pass',
  checkedAt: NOW,
  branch,
  ...(base === undefined ? {} : { base }),
  ...(mergedAt === undefined ? {} : { mergedAt }),
})

let seq = 0
const researcher = (over: Partial<AgentRun>): AgentRun => {
  seq += 1
  return { id: `r${seq}`, session: 's', type: 'pod:researcher', tokens: 0, ended: true, startedAt: NOW - 60 * MIN, lastAt: NOW - 54 * MIN, ...over }
}

const flow = (r: BoardRepo, steps?: FlowStepDef[]): Stage[] => {
  const out = buildFlow(r, 'alpha', NOW, steps)
  expect(out, 'a flow').toBeDefined()
  return out!
}
const stepOf = (stages: Stage[], key: string): Step | undefined => stages.flatMap((s) => s.steps).find((s) => s.key === key)
const read = (r: BoardRepo, key: string) => {
  const s = stepOf(flow(r), key)
  return s && { state: s.state, detail: s.detail, ...(s.waitsOnPr ? { waitsOnPr: true } : {}) }
}

describe('buildFlow', () => {
  it('columns: Think, You, one Sprint column, Check, Ship', () => {
    const stages = flow(repo({ research: ['alpha'], decisions: STAGING_DECISION }))
    expect(stages.map((s) => s.caption)).toEqual(['Think', 'You', 'Sprint 1 of 1', 'Check', 'Ship'])
    expect(stages.map((s) => s.steps.map((x) => x.label))).toEqual([
      ['Research', 'Plan interview'],
      ['Look picked', 'Replied go'],
      ['Wave 1', 'Wave 2'],
      ['Final review', 'Fix pass'],
      ['Final PR', 'Staging → main'],
    ])
    expect(buildFlow(repo(), 'missing', NOW)).toBeUndefined()
  })

  it('a new registry entry is all it takes to add a step; leaving one out removes it', () => {
    const extra: FlowStepDef = { id: 'demo', column: 'ship', label: 'Demo', read: () => ({ state: 'wait', detail: 'later' }) }
    const added = flow(repo(), [...FLOW_STEPS, extra])
    expect(added.at(-1)?.steps.map((s) => s.label)).toEqual(['Final PR', 'Demo'])
    expect(stepOf(added, 'demo')).toEqual({ key: 'demo', label: 'Demo', state: 'wait', detail: 'later' })
    // Without Research and Plan interview, the Think column goes away.
    const removed = flow(repo(), FLOW_STEPS.filter((s) => s.column !== 'think'))
    expect(removed.map((s) => s.caption)).toEqual(['You', 'Sprint 1 of 1', 'Check', 'Ship'])
    // A reader that returns nothing leaves its step out.
    const none = flow(repo(), FLOW_STEPS.map((s) => (s.id === 'look' ? { ...s, read: () => undefined } : s)))
    expect(stepOf(none, 'look')).toBeUndefined()
  })

  it('research: done only with a report; researchers give the detail', () => {
    // A report named after the plan.
    expect(read(repo({ research: ['alpha'] }), 'research')).toEqual({ state: 'done', detail: 'report' })
    // A report the plan doc links.
    expect(read(repo({ research: ['live-feed'], links: 'See [it](../research/live-feed.md).' }), 'research')).toEqual({ state: 'done', detail: 'report' })
    // The plan's researchers: their count and active minutes (overlapping spans count once).
    const two = [researcher({ plan: 'alpha' }), researcher({ plan: 'alpha', startedAt: NOW - 58 * MIN, lastAt: NOW - 52 * MIN })]
    expect(read(repo({ research: ['alpha'], agents: [...two, researcher({ plan: 'other' })] }), 'research')).toEqual({ state: 'done', detail: '2 researchers · 8 min' })
    // A researcher with no plan doesn't count.
    expect(read(repo({ research: ['alpha'], agents: [researcher({})] }), 'research')).toEqual({ state: 'done', detail: 'report' })
    // A link to a report that isn't there proves nothing.
    expect(read(repo({ links: 'See research/gone.md.' }), 'research')).toEqual({ state: 'unknown', detail: 'not recorded' })
    // No report and no link: skipped.
    expect(read(repo(), 'research')).toEqual({ state: 'skipped', detail: 'no research' })
    // Researchers still at work, no report yet: running.
    const live = researcher({ plan: 'alpha', ended: false, startedAt: NOW - 5 * MIN, lastAt: NOW - MIN })
    expect(read(repo({ agents: [live] }), 'research')).toEqual({ state: 'live', detail: '1 researcher · 5 min so far' })
  })

  it('plan interview: done for any plan, since pod writes the plan after it', () => {
    expect(read(repo(), 'interview')).toEqual({ state: 'done', detail: 'plan written' })
  })

  it('look picked: the direction, a look with none named, no UI, or not recorded', () => {
    expect(read(repo(), 'look')).toEqual({ state: 'done', detail: 'direction B' })
    expect(read(repo({ look: '- **Thesis:** a quiet page.' }), 'look')).toEqual({ state: 'done', detail: 'look set' })
    expect(read(repo({ look: null }), 'look')).toEqual({ state: 'skipped', detail: 'no UI' })
    expect(read(repo({ look: 'None: no UI change.' }), 'look')).toEqual({ state: 'skipped', detail: 'no UI' })
    // An empty Look section proves nothing.
    expect(read(repo({ look: '' }), 'look')).toEqual({ state: 'unknown', detail: 'not recorded' })
  })

  it('replied go: the pipeline Go step; none on an autopilot run', () => {
    // Only a drafted sprint proves it.
    expect(read(repo(), 'go')).toEqual({ state: 'done', detail: 'work started' })
    const { 'pod-docs/sprints/one.md': _, ...undrafted } = filesOf()
    const planned = (agents: AgentRun[] = []) => read({ ...repo({ agents }), model: buildRepoModel(undrafted) }, 'go')
    expect(planned()).toEqual({ state: 'wait', detail: 'starts the first sprint' })
    expect(planned([researcher({ type: 'pod:sprint-planner', plan: 'alpha', ended: false, lastAt: NOW })])?.state).toBe('done')
    const auto = flow(repo({ autopilot: true }))
    expect(stepOf(auto, 'go')).toBeUndefined()
    expect(auto[1]?.steps.map((s) => s.label)).toEqual(['Look picked'])
  })

  describe('staging → main', () => {
    // The final PR #80 merged into pod-staging an hour ago.
    const merged = gh(80, 'merged', 'alpha', 'pod-staging', NOW - 60 * MIN)

    it('is left out with no staging branch', () => {
      expect(stepOf(flow(repo()), 'staging')).toBeUndefined()
      // A final PR into main isn't staging.
      expect(stepOf(flow(repo({ prs: [gh(80, 'merged', 'alpha', 'main')] })), 'staging')).toBeUndefined()
    })

    it('waits for the final PR', () => {
      expect(read(repo({ decisions: STAGING_DECISION }), 'staging')).toEqual({ state: 'wait', detail: 'after the final PR' })
      expect(read(repo({ decisions: STAGING_DECISION, prs: [gh(80, 'open', 'alpha', 'pod-staging')] }), 'staging')).toEqual({ state: 'wait', detail: 'after the final PR' })
    })

    it('is left out once a later decision merges plans into main', () => {
      const decisions = `${STAGING_DECISION}\n## 2026-12-23 — merge target: main (human)\n\nNo \`pod-staging\` any more.\n`
      // The final PR open, then merged, with an old staging PR still open: neither shows a staging step or asks gh for it.
      for (const state of ['open', 'merged'] as const) {
        const r = repo({ decisions, prs: [gh(80, state, 'alpha', 'main'), gh(13, 'open', 'pod-staging', 'main')] })
        expect(stepOf(flow(r), 'staging')).toBeUndefined()
        expect(stepOf(flow(r), 'final-pr')).toBeDefined()
        expect(stagingBranches(r)).toEqual([])
      }
    })

    it('then needs you while the staging PR is open, and is done once it merges', () => {
      // The final PR's base alone names the staging branch.
      expect(read(repo({ prs: [merged] }), 'staging')).toEqual({ state: 'wait', detail: 'not open yet' })
      expect(read(repo({ prs: [merged, gh(91, 'open', 'pod-staging', 'main')] }), 'staging')).toEqual({ state: 'you', detail: 'PR #91 · you merge', waitsOnPr: true })
      // No Merge here: the Next step card's rules are unchanged.
      expect(stepOf(flow(repo({ prs: [merged, gh(91, 'open', 'pod-staging', 'main')] })), 'staging')).not.toHaveProperty('merge')
      expect(read(repo({ prs: [merged, gh(91, 'merged', 'pod-staging', 'main', NOW - 5 * MIN)] }), 'staging')).toEqual({ state: 'done', detail: 'merged PR #91' })
    })

    it('an open staging PR always counts, even one pod reused from an earlier plan', () => {
      // Gate 7 reuses the open pod-staging → main PR, so its number is below this plan's final PR.
      expect(read(repo({ prs: [merged, gh(13, 'open', 'pod-staging', 'main')] }), 'staging')).toEqual({ state: 'you', detail: 'PR #13 · you merge', waitsOnPr: true })
    })

    it('a merged staging PR counts only when it merged after the final PR', () => {
      // The reused #13 merged after #80: done.
      expect(read(repo({ prs: [merged, gh(13, 'merged', 'pod-staging', 'main', NOW - 5 * MIN)] }), 'staging')).toEqual({ state: 'done', detail: 'merged PR #13' })
      // The last plan's staging PR merged before this plan's final PR: not this plan's.
      expect(read(repo({ prs: [merged, gh(70, 'merged', 'pod-staging', 'main', NOW - 120 * MIN)] }), 'staging')).toEqual({ state: 'wait', detail: 'not open yet' })
      // A higher number proves nothing without times.
      expect(read(repo({ prs: [merged, gh(91, 'merged', 'pod-staging', 'main')] }), 'staging')).toEqual({ state: 'wait', detail: 'not open yet' })
      expect(read(repo({ prs: [gh(80, 'merged', 'alpha', 'pod-staging'), gh(91, 'merged', 'pod-staging', 'main', NOW)] }), 'staging')).toEqual({ state: 'wait', detail: 'not open yet' })
    })

    it("a closed staging PR isn't shown as this plan's: no time says which plan it was", () => {
      expect(read(repo({ prs: [merged, gh(91, 'closed', 'pod-staging', 'main')] }), 'staging')).toEqual({ state: 'wait', detail: 'not open yet' })
    })

    it("uses the final PR's own staging base over the decision", () => {
      const prs = [gh(80, 'merged', 'alpha', 'alpha-staging'), gh(91, 'open', 'alpha-staging', 'main'), gh(92, 'open', 'pod-staging', 'main')]
      expect(read(repo({ decisions: STAGING_DECISION, prs }), 'staging')).toEqual({ state: 'you', detail: 'PR #91 · you merge', waitsOnPr: true })
    })
  })
})

/** A plan with three sprints: `zero`, `one`, `two`, with these statuses in the plan's table. */
function threeSprints(statuses: [string, string, string], over: Partial<BoardRepo> = {}, [first, , last]: [string, 'one', string] = ['zero', 'one', 'two']): BoardRepo {
  const rows = [first, 'one', last].map((slug, i) => `| ${slug} | goal | ${statuses[i]} | — |`)
  const plan = planDoc().replace(/^\| one \| goal \| active \| — \|$/m, rows.join('\n'))
  const zero = SPRINT.replaceAll('one', first).replace(`| 2 | B1 | Title B1 | ${first}-B1 | — | pending |`, `| 2 | B1 | Title B1 | ${first}-B1 | #6 | merged |`)
  const files: RepoFiles = { 'pod-docs/README.md': README, 'pod-docs/plans/alpha.md': plan, [`pod-docs/sprints/${first}.md`]: zero, 'pod-docs/sprints/one.md': SPRINT }
  return { id: 'r', name: 'r', path: '/r', source: 'registered', model: buildRepoModel(files), agents: [], prs: [], claims: [], ...over }
}
const sprintColumn = (stages: Stage[]) => {
  expect(stages.map((s) => s.caption)).toHaveLength(5)
  const col = stages[2]!
  return { caption: col.caption, cards: col.steps.map((s) => [s.label, s.state, s.detail]) }
}

describe('buildFlow: every sprint in one column', () => {
  it('a done sprint folds to one card, the current one shows its waves, a future one waits by name', () => {
    const stages = flow(threeSprints(['done', 'active', 'planned']))
    expect(stages.map((s) => s.caption)).toEqual(['Think', 'You', 'Sprint 2 of 3', 'Check', 'Ship'])
    expect(sprintColumn(stages)).toEqual({
      caption: 'Sprint 2 of 3',
      cards: [
        ['zero', 'done', '2 waves'],
        ['Wave 1', 'done', expect.any(String)],
        // Idle (no engineer at work): the wave in progress waits.
        ['Wave 2', 'wait', expect.any(String)],
        ['two', 'wait', 'not drafted'],
      ],
    })
    // Keys stay unique, so each card keeps its place.
    const keys = stages[2]!.steps.map((s) => s.key)
    expect(new Set(keys).size).toBe(keys.length)
  })

  it('the first sprint current: Sprint 1 of 3, the later two waiting', () => {
    const stages = flow(threeSprints(['active', 'planned', 'planned']))
    const col = sprintColumn(stages)
    expect(col.caption).toBe('Sprint 1 of 3')
    expect(col.cards.map((c) => c[0])).toEqual(['Wave 1', 'Wave 2', 'one', 'two'])
    expect(col.cards.slice(2).map((c) => c[1])).toEqual(['wait', 'wait'])
  })

  it('every sprint done: Sprint 3 of 3, three folded cards', () => {
    const col = sprintColumn(flow(threeSprints(['done', 'done', 'done'])))
    expect(col.caption).toBe('Sprint 3 of 3')
    expect(col.cards).toEqual([
      ['zero', 'done', '2 waves'],
      ['one', 'done', '2 waves'],
      ['two', 'done', 'done'],
    ])
  })

  it('a sprint slugged like a pipeline step never supplies that step: each step is read from its own stage', () => {
    // A done sprint slugged `review`, a planned one slugged `fix`.
    const stages = flow(threeSprints(['done', 'active', 'planned'], {}, ['review', 'one', 'fix']))
    expect(sprintColumn(stages).cards.map((c) => c[0])).toEqual(['review', 'Wave 1', 'Wave 2', 'fix'])
    const check = stages[3]!.steps.map((s) => [s.key, s.state, s.detail])
    expect(check).toEqual([
      ['review', 'wait', 'not started'],
      ['fix', 'wait', 'only if review fails'],
    ])
    // A done sprint slugged `final-pr`, a planned one slugged `go`.
    const other = flow(threeSprints(['done', 'active', 'planned'], {}, ['final-pr', 'one', 'go']))
    expect(stepOf(other.slice(3), 'final-pr')).toMatchObject({ state: 'wait', detail: 'not open yet' })
    expect(stepOf(other.slice(0, 2), 'go')).toMatchObject({ state: 'done', detail: 'work started' })
    // Staging reads the Ship stage's Final PR too: not shipped, so it waits for the final PR.
    const staged = flow(threeSprints(['done', 'active', 'planned'], { model: { ...threeSprints(['done', 'active', 'planned'], {}, ['final-pr', 'one', 'go']).model, staging: 'pod-staging' } }, ['final-pr', 'one', 'go']))
    expect(stepOf(staged, 'staging')).toMatchObject({ state: 'wait', detail: 'after the final PR' })
  })

  it('an archived plan has no current sprint: M of M', () => {
    const r = threeSprints(['done', 'active', 'planned'])
    const plan = r.model.plans[0]!
    const archived: BoardRepo = { ...r, model: { ...r.model, plans: [{ ...plan, status: 'archived', currentSprint: undefined }] } }
    expect(sprintColumn(flow(archived)).caption).toBe('Sprint 3 of 3')
  })
})

describe('stagingBranches', () => {
  it('asks gh about the staging branch only once a plan reaches its final PR', () => {
    // Mid-sprint: nothing to ask.
    expect(stagingBranches(repo({ decisions: STAGING_DECISION }))).toEqual([])
    // Every sprint done: the decision's branch.
    expect(stagingBranches(repo({ decisions: STAGING_DECISION, sprintStatus: 'done' }))).toEqual(['pod-staging'])
    // A final PR found with a staging base names it, decision or not.
    expect(stagingBranches(repo({ prs: [gh(80, 'merged', 'alpha', 'alpha-staging')] }))).toEqual(['alpha-staging'])
    // No staging at all.
    expect(stagingBranches(repo({ sprintStatus: 'done' }))).toEqual([])
  })
})

const TASK = 'task-scroll'
const at = NOW - 5 * MIN
const working: Partial<HostedSession> = { turn: { state: 'working', at } }
const asking: Partial<HostedSession> = { turn: { state: 'asks', at } }
const ended = (over: { why?: 'done' | 'error' | 'interrupted'; atStart?: 'startup' } = {}): Partial<HostedSession> => ({ turn: { state: 'ended', why: 'done', at, ...over } })

/** The steps of the repo's run as the page shows them: a plan (alpha), a task, or a saved run with no plan (its id). */
function stepsOf(r: BoardRepo, name: string): Step[] {
  const run = listRows({ generatedAt: NOW, gh: 'ok', repos: [r] }, NOW).find((x) => (x.plan ?? x.id) === name)
  if (!run) throw new Error(`no run ${name}`)
  return runSteps(r, run, NOW).flatMap((s) => s.steps)
}
const named = (steps: Step[], label: string): Step => steps.find((s) => s.label === label)!
const live = (steps: Step[]) => steps.filter((s) => s.state === 'live').map((s) => s.label)

const worker = (type: string, from: number, to: number, over: Partial<AgentRun> = {}): AgentRun =>
  researcher({ type: `pod:${type}`, startedAt: NOW - from * MIN, lastAt: NOW - to * MIN, ...over })
const plan = (over: Partial<HostedSession>, o: RepoOpts = {}, extra: Partial<BoardRepo> = {}) => withAppSession({ ...repo(o), ...extra }, 'alpha', over)
const task = (over: Partial<HostedSession>, agents: AgentRun[] = [], prs: PrStatus[] = []) =>
  withAppSession({ ...repo({ agents, prs }), claims: [{ portBase: 3100, repoPath: '/r', plan: TASK }] }, TASK, over)
const engineer = (to: number, over: Partial<AgentRun> = {}) => worker('engineer', 60, to, { branch: TASK, ...over })
const reviewer = (from: number, to: number, over: Partial<AgentRun> = {}) => worker('reviewer', from, to, { branch: TASK, kind: 'task', ...over })

describe('one step is always live', () => {
  const builds = (code: string, isEnded: boolean) => worker('engineer', 20, 1, { plan: 'alpha', sprint: 'one', slice: code, ended: isEnded })
  const closing: RepoOpts = { sprintStatus: 'done' }
  const review = worker('reviewer', 19, 10, { plan: 'alpha' })
  const cleanup = gh(80, 'merged', 'alpha')
  const cases: [string, string, () => BoardRepo, string[]][] = [
    ['a plan, before its first agent', 'alpha', () => plan(working), ['Wave 2']],
    ['a plan, an agent at work', 'alpha', () => plan(working, { agents: [builds('B1', false)] }), ['Wave 2']],
    ['a plan, between two agents', 'alpha', () => plan(working, { ...closing, agents: [review] }), ['Final PR']],
    ['a plan, before its review', 'alpha', () => plan(working, closing, { claims: [{ portBase: 3000, repoPath: '/r', plan: 'alpha' }] }), ['Final review']],
    ['a plan, in the cleanup turn', 'alpha', () => plan(working, { ...closing, agents: [review], prs: [cleanup] }, { claims: [{ portBase: 3000, repoPath: '/r', plan: 'alpha' }] }), ['Final PR']],
    ['a task, before its first agent', TASK, () => task(working), ['Engineer']],
    ['a task, between two agents', TASK, () => task(working, [engineer(30)]), ['Round 1']],
    // The review can still fail, so no step says that it passed, and Round 2 waits for a fix pass.
    ['a task, after its review, with no PR yet', TASK, () => task(working, [engineer(30), reviewer(29, 10)]), ['PR']],
    ['a task, after its fix pass', TASK, () => task(working, [engineer(30), reviewer(29, 20), engineer(10, { startedAt: NOW - 15 * MIN })]), ['Round 2']],
    ['a task, in the cleanup turn', TASK, () => task(working, [engineer(30), reviewer(29, 10)], [gh(36, 'merged', TASK)]), ['PR']],
  ]
  it.each(cases)('%s', (_name, run, of, labels) => {
    const steps = stepsOf(of(), run)
    expect(live(steps)).toEqual(labels)
    // It says what happens: a time, or what Claude does.
    expect(named(steps, labels[0]!).detail).toMatch(/Claude|min so far/)
  })

  it('a pending hand-back that the session works past waits on nobody', () => {
    const r = plan(working, closing)
    const queue = '# Handoff Queue\n\n- `[2026-10-20 · PENDING · orchestrator → human · plan: alpha]` plan alpha complete — final PR https://github.com/o/r/pull/80, review pass **Resolution:** pending\n'
    const handed = { ...r, model: buildRepoModel({ ...filesOf(closing), 'pod-docs/handoff-queue.md': queue }) }
    expect(named(stepsOf(handed, 'alpha'), 'Final PR')).toMatchObject({ state: 'live' })
    // With a step after it, that one still waits.
    const staged = stepsOf({ ...handed, model: { ...handed.model, staging: 'pod-staging' } }, 'alpha')
    expect([named(staged, 'Final PR').state, named(staged, 'Staging → main').state]).toEqual(['live', 'wait'])
    const waits = stepsOf({ ...handed, hosted: withAppSession(repo(), 'alpha', ended()).hosted }, 'alpha')
    expect(named(waits, 'Final PR')).toMatchObject({ state: 'you', waitsOnPr: true })
    expect(waits.some((s) => s.terminal)).toBe(false)
    // pod's own note says how the review ended, also with no transcript of it.
    expect(named(waits, 'Final review').state).toBe('done')
    expect(named(waits, 'Fix pass')).toMatchObject({ state: 'skipped', detail: 'the review passed' })
  })

  it('a stopped session, or one that asks, turns the step orange with its terminal', () => {
    for (const over of [asking, ended(), ended({ why: 'error' }), { state: 'ended' as const }, { hooked: false }]) {
      expect(named(stepsOf(plan(over), 'alpha'), 'Wave 2'), JSON.stringify(over)).toMatchObject({ state: 'you', terminal: 'mark-alpha' })
      expect(named(stepsOf(task(over, [engineer(30)]), TASK), 'Round 1'), JSON.stringify(over)).toMatchObject({ state: 'you', terminal: `mark-${TASK}` })
    }
  })
})

const ASKS = [['permission', 'asks for permission'], ['question', 'has a question'], ['plan', 'has a plan for you to approve'], [undefined, 'waits for your answer']] as const

it('an orange step says what Claude asks for', () => {
  for (const [kind, words] of ASKS) {
    const over: Partial<HostedSession> = { turn: { state: 'asks', at, ...(kind && { kind }) } }
    expect(named(stepsOf(plan(over), 'alpha'), 'Wave 2').detail).toBe(words)
    expect(named(stepsOf(task(over, [engineer(30)]), TASK), 'Round 1').detail).toBe(words)
  }
  // A trust or sign-in prompt comes before any hook line.
  expect(named(stepsOf(plan({ hooked: false }), 'alpha'), 'Wave 2').detail).toBe('asks before it starts')
})

describe('the Start step', () => {
  const ID = '3c1f0e52-8f1d-4a55-9b0e-1d2c3b4a5f60'
  const planless = (over: Partial<HostedSession>, kind: SavedRun['kind'] = 'work', extra: Partial<BoardRepo> = {}) => {
    const { hosted } = withAppSession(repo(), 'none', { marker: 'm', startedAt: NOW - 1000, plans: [], ...over })
    const r: BoardRepo = { ...repo(), hosted, saved: [{ id: ID, kind, startedAt: NOW - 1000, sessions: ['m'] }], ...extra }
    const steps = stepsOf(r, ID)
    expect(steps.map((s) => s.label)).toEqual(['Start'])
    return steps[0]!
  }

  it('is live from the first Board, also in a repo whose docs cannot be read', () => {
    const first = { state: 'starting' as const, hooked: false, prompted: false }
    expect(planless(first).state).toBe('live')
    expect(planless(first, 'work', { model: buildRepoModel({}) }).state).toBe('live')
    expect(planless(working).state).toBe('live')
  })

  it('needs you, with its terminal, when Claude asks before any agent, or stops', () => {
    for (const over of [asking, { hooked: false, prompted: false, startedAt: NOW - MIN }, ended(), ended({ why: 'error' }), ended({ atStart: 'startup' })]) {
      expect(planless(over), JSON.stringify(over)).toMatchObject({ state: 'you', terminal: 'm' })
    }
  })

  it('a talk that is over for now is done, and an ended session proves only what it got', () => {
    expect(planless(ended(), 'talk').state).toBe('done')
    expect(planless(ended({ why: 'error' }), 'talk').state).toBe('you')
    expect(planless({ state: 'ended' }).state).toBe('done')
    expect(planless({ state: 'ended', prompted: false }).state).toBe('unknown')
  })

  it('is done once the run has a plan or a task, in the first stage, and a repo page has none', () => {
    for (const [r, name, caption] of [[plan(working), 'alpha', 'Think'], [task(working), TASK, 'Build']] as const) {
      expect(stepsOf(r, name)[0]).toMatchObject({ label: 'Start', state: 'done' })
      const run = listRows({ generatedAt: NOW, gh: 'ok', repos: [r] }, NOW).find((x) => x.plan === name)!
      expect(runSteps(r, run, NOW)[0]).toMatchObject({ caption, steps: [{ key: 'start' }, {}, {}] })
      expect(runSteps(r, { repoId: 'r', repo: 'r', where: 'x', state: 'idle' }, NOW)).toEqual([])
    }
  })
})

describe('a step that did not run', () => {
  const reviewed = [engineer(30), reviewer(29, 10)]
  const pr = (state: PrStatus['state'], over: Partial<PrStatus> = {}) => [{ ...gh(36, state, TASK), ...over }]
  const after = (r: BoardRepo) => ['Fix pass', 'Round 2'].map((label) => [named(stepsOf(r, TASK), label).state, named(stepsOf(r, TASK), label).detail])
  const both = (state: string, detail: string) => [[state, detail], [state, detail]]

  it('a task: skipped with its reason once pod handed the PR over or it merged, and never a made-up one', () => {
    for (const state of ['open', 'merged'] as const) expect(after(task(ended(), reviewed, pr(state))), state).toEqual(both('skipped', 'the review passed'))
    // The session is still at work after the review: it can send the run to a fix pass.
    expect(after(task(working, reviewed, pr('open'))).map(([state]) => state)).toEqual(['wait', 'wait'])
    expect(after(task(ended(), [engineer(30)], pr('open', { reviewSkipped: true })))).toEqual(both('skipped', 'no review'))
    expect(after(task(ended(), [engineer(30)], pr('merged')))).toEqual(both('skipped', ''))
    expect(after(task({}, [], pr('merged')))).toEqual(both('unknown', 'no transcript'))
  })

  it('a plan: waits while the review still fails, and is skipped once it passed', () => {
    const note = (words: string) => `# Handoff Queue\n\n- \`[2026-10-20 · PENDING · orchestrator → human · plan: alpha]\` plan alpha complete — final PR https://github.com/o/r/pull/80, review ${words} **Resolution:** pending\n`
    const read = (words: string | undefined, prs: PrStatus[] = [], agents: AgentRun[] = [worker('reviewer', 19, 10, { plan: 'alpha' })]) => {
      const o = { sprintStatus: 'done', agents, prs }
      const model = buildRepoModel({ ...filesOf(o), ...(words === undefined ? {} : { 'pod-docs/handoff-queue.md': note(words) }) })
      const steps = stepsOf({ ...plan(ended(), o), claims: [{ portBase: 3000, repoPath: '/r', plan: 'alpha' }], model }, 'alpha')
      return ['Final review', 'Fix pass'].map((label) => [named(steps, label).state, named(steps, label).detail])
    }
    expect(read('still failing')).toEqual([['blocked', 'still failing'], ['wait', 'only if review fails']])
    expect(read('pass')).toEqual([['done', '1 round'], ['skipped', 'the review passed']])
    expect(read(undefined, [gh(80, 'merged', 'alpha')])).toEqual([['done', '1 round'], ['skipped', 'the review passed']])
    // It merged although the review failed, or nobody can read the review: no reason.
    expect(read('still failing', [gh(80, 'merged', 'alpha')])[1]).toEqual(['skipped', ''])
    expect(read(undefined, [gh(80, 'merged', 'alpha')], [])).toEqual([['unknown', 'not recorded'], ['skipped', '']])
  })

  it('research that left no report is unknown, and one cut off is never skipped', () => {
    const research = (over: Partial<AgentRun>) => read(repo({ agents: [researcher({ plan: 'alpha', ...over })] }), 'research')?.state
    expect(research({ ended: true })).toBe('unknown')
    expect(research({ ended: false, startedAt: NOW - 300 * MIN, lastAt: NOW - 200 * MIN })).toBe('unknown')
  })
})
