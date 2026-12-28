import { describe, expect, it } from 'vitest'
import { withAppRuns, withAppSession } from '../test/load-fixture.ts'
import * as model from './index.ts'
import type { AgentRun, Board, BoardRepo, HostedSession, PrStatus, SavedRun } from './board.ts'
import { rowSessions } from './hosted.ts'
import { buildRepoModel, type RepoFiles } from './run-model.ts'
import { activeRuns, listRows, listRuns, runActivity, type RunSummary } from './runs.ts'

// Every snapshot is built inline: test/no-io.test.ts scans this folder, so no file reads here.

const NOW = Date.UTC(2026, 9, 18, 12)
const MIN = 60_000
const README = '# pod docs\n\npod docs: 2\n'

type SprintRow = [slug: string, status: string]
type BoardRow = [wave: number, code: string, pr: string, status: string]

function planDoc(title: string, sprints: SprintRow[], opts: { status?: string; extra?: string } = {}): string {
  return [
    `# Plan: ${title}`,
    '',
    `_Generated: 2026-10-18 · Status: ${opts.status ?? 'active'} · Grilled-with: grilling_`,
    opts.extra ?? '',
    '',
    '## Sprint sequence',
    '',
    '| Sprint | Goal | Status | Depends on |',
    '|--------|------|--------|------------|',
    ...sprints.map(([slug, status]) => `| ${slug} | goal of ${slug} | ${status} | — |`),
    '',
  ].join('\n')
}

function sprintDoc(slug: string, plan: string, board: BoardRow[]): string {
  return [
    `# Sprint: ${slug}`,
    '',
    `_From plan: pod-docs/plans/${plan}.md · Slug: ${slug} · Status: active · Generated: 2026-10-18_`,
    '',
    '## Status board',
    '',
    '| Wave | Slice | Title | Branch | PR | Status | Confidence | Depends on |',
    '|------|-------|-------|--------|----|--------|------------|------------|',
    ...board.map(([w, code, pr, status]) => `| ${w} | ${code} | Title ${code} | ${slug}-${code} | ${pr} | ${status} | medium | — |`),
    '',
  ].join('\n')
}

const queueLine = (type: string, route: string, fields: string, body: string, pending = true) =>
  `- \`[2026-10-18 · ${type} · ${route} · ${fields}]\` ${body} **Resolution:** ${pending ? 'pending' : 'fixed in #9'}`

const MID_BOARD: BoardRow[] = [
  [1, 'A1', '[#3](https://github.com/o/r/pull/3) merged', 'done'],
  [2, 'B1', '—', 'pending'],
  [2, 'B2', '—', 'pending'],
]

const DONE_BOARD: BoardRow[] = [[1, 'A1', '[#3](https://github.com/o/r/pull/3) merged', 'done']]

type AlphaOpts = { queue?: string[]; board?: BoardRow[]; sprints?: SprintRow[]; status?: string; extra?: string; slug?: string }

/** One plan (`alpha` by default) whose first sprint `one` has a doc. */
function planFiles(opts: AlphaOpts = {}): RepoFiles {
  const slug = opts.slug ?? 'alpha'
  const sprints = opts.sprints ?? [['one', 'active'], ['two', 'planned']]
  const files: RepoFiles = {
    'pod-docs/README.md': README,
    [`pod-docs/plans/${slug}.md`]: planDoc(slug.toUpperCase(), sprints, { status: opts.status, extra: opts.extra }),
    'pod-docs/handoff-queue.md': (opts.queue ?? []).join('\n'),
  }
  const first = sprints[0]?.[0]
  if (first) files[`pod-docs/sprints/${first}.md`] = sprintDoc(first, slug, opts.board ?? MID_BOARD)
  return files
}

function repo(name: string, files: RepoFiles, extra: Partial<BoardRepo> = {}): BoardRepo {
  return withAppRuns({ id: `id-${name}`, name, path: `/r/${name}`, source: 'registered', model: buildRepoModel(files), agents: [], prs: [], claims: [], ...extra })
}

/** No plan is listed: the app session that named them (`withAppRuns`) is on the repo row. */
const ONLY_SESSION = { repoId: 'id-r', repo: 'r', where: 'session · no plan yet', state: 'running' }

const board = (...repos: BoardRepo[]): Board => ({ generatedAt: NOW, gh: 'ok', repos })

let seq = 0
function agent(over: Partial<AgentRun>): AgentRun {
  seq += 1
  return { id: `a${seq}`, session: 's', type: 'pod:engineer', description: '', tokens: 0, ended: false, ...over }
}

const running = (over: Partial<AgentRun>) => agent({ startedAt: NOW - 10 * MIN, lastAt: NOW - MIN, ...over })

const runsOf = (r: BoardRepo) => listRuns(board(r), NOW)
const stateOf = (r: BoardRepo) => runsOf(r).map((run) => run.state)

describe('listRuns', () => {
  it('run state precedence', () => {
    const halt = queueLine('BLOCKED', 'orchestrator → human', 'plan: alpha', 'Gate 2 stopped the run')
    const ask = queueLine('BLOCKED', 'engineer → human', 'plan: alpha · slice: B1', 'Pick a name')

    // Nothing going on → idle.
    expect(stateOf(repo('r', planFiles()))).toEqual(['idle'])
    // A running agent of the plan, by its sprint or by its plan slug → running.
    expect(stateOf(repo('r', planFiles(), { agents: [running({ sprint: 'one', slice: 'B1' })] }))).toEqual(['running'])
    expect(stateOf(repo('r', planFiles(), { agents: [running({ type: 'pod:sprint-planner', plan: 'alpha' })] }))).toEqual(['running'])
    // A stale or ended agent isn't running, and neither is another plan's agent.
    expect(stateOf(repo('r', planFiles(), { agents: [agent({ sprint: 'one', lastAt: NOW - 30 * MIN })] }))).toEqual(['idle'])
    expect(stateOf(repo('r', planFiles(), { agents: [running({ sprint: 'one', ended: true })] }))).toEqual(['idle'])
    expect(stateOf(repo('r', planFiles(), { agents: [running({ sprint: 'other-sprint' })] }))).toEqual(['idle'])
    // A pushed slice in the current wave, with an agent of the plan writing lately → running; with none read → idle.
    const pushed = planFiles({ board: [[1, 'A1', '—', 'done'], [2, 'B1', '[#7](https://github.com/o/r/pull/7)', 'pushed'], [2, 'B2', '—', 'pending']] })
    expect(stateOf(repo('r', pushed, { agents: [running({ plan: 'alpha', ended: true })] }))).toEqual(['running'])
    expect(stateOf(repo('r', pushed))).toEqual(['idle'])

    // needs-you wins over running.
    expect(stateOf(repo('r', planFiles({ queue: [ask] }), { agents: [running({ sprint: 'one' })] }))).toEqual(['needs-you'])
    // A BLOCKED between agents is pod's to resolve: it neither halts the plan nor stops the run.
    const engineerBlocked = queueLine('BLOCKED', 'engineer → orchestrator', 'plan: alpha', 'stuck')
    expect(stateOf(repo('r', planFiles({ queue: [engineerBlocked] })))).toEqual(['idle'])
    // A BLOCKED from an engineer to you stops the run, but doesn't halt the plan.
    expect(stateOf(repo('r', planFiles({ queue: [queueLine('BLOCKED', 'engineer → human', 'plan: alpha', 'stuck')] })))).toEqual(['needs-you'])
    // A NOTE to you stops nothing, also when it names an open slice.
    expect(stateOf(repo('r', planFiles({ queue: [queueLine('NOTE', 'engineer → human', 'plan: alpha · slice: B1', 'FYI')] })))).toEqual(['idle'])
    // A resolved halt is nothing.
    expect(stateOf(repo('r', planFiles({ queue: [queueLine('BLOCKED', 'orchestrator → human', 'plan: alpha', 'old halt', false)] })))).toEqual(['idle'])

    // blocked wins over needs-you and running: a halt, a blocked slice, or a skipped PR in the current sprint.
    expect(stateOf(repo('r', planFiles({ queue: [halt, ask] }), { agents: [running({ sprint: 'one' })] }))).toEqual(['blocked'])
    const blockedSlice = planFiles({ queue: [ask], board: [[1, 'A1', '—', 'blocked'], [2, 'B1', '—', 'pending']] })
    expect(stateOf(repo('r', blockedSlice))).toEqual(['blocked'])
    const skipped = planFiles({ board: [[1, 'A1', 'skipped', 'done'], [2, 'B1', '—', 'pending']] })
    expect(stateOf(repo('r', skipped))).toEqual(['blocked'])
    // A blocked slice in a finished sprint isn't the current sprint's.
    const oldBlock = planFiles({ sprints: [['one', 'done'], ['two', 'active']], board: [[1, 'A1', '—', 'blocked']] })
    expect(stateOf(repo('r', oldBlock))).toEqual(['idle'])
  })

  it('waiting wave PR needs you', () => {
    const link = '[#7](https://github.com/o/r/pull/7)'
    const handedBack = planFiles({ board: [[1, 'A1', '—', 'done'], [2, 'B1', link, 'pushed'], [2, 'B2', link, 'pushed']] })
    // Every unfinished slice pushed with its PR, nothing running → needs you.
    expect(stateOf(repo('r', handedBack))).toEqual(['needs-you'])
    // It counts as active.
    expect(activeRuns(runsOf(repo('r', handedBack)))).toBe(1)
    // A running engineer of the wave: running, as today.
    expect(stateOf(repo('r', handedBack, { agents: [running({ sprint: 'one', slice: 'B1' })] }))).toEqual(['running'])
    // gh says the PR merged: no waiting PR, and on a manual run a merged PR is no longer pod's: it waits for continue.
    const merged = { number: 7, state: 'merged' as const, checks: 'pass' as const, checkedAt: NOW }
    expect(stateOf(repo('r', handedBack, { prs: [merged], agents: [running({ plan: 'alpha', ended: true })] }))).toEqual(['idle'])
    // blocked still wins: a halt, or a blocked slice in the current sprint.
    const halt = queueLine('BLOCKED', 'orchestrator → human', 'plan: alpha', 'Gate 2 stopped the run')
    const halted = planFiles({ queue: [halt], board: [[1, 'A1', '—', 'done'], [2, 'B1', link, 'pushed'], [2, 'B2', link, 'pushed']] })
    expect(stateOf(repo('r', halted))).toEqual(['blocked'])
    const blocked = planFiles({ board: [[1, 'A1', '—', 'blocked'], [2, 'B1', link, 'pushed']] })
    expect(stateOf(repo('r', blocked))).toEqual(['blocked'])
  })

  it('where text', () => {
    const whereOf = (r: BoardRepo) => runsOf(r).map((run) => run.where)
    // Mid-wave: the current wave of the current sprint's waves.
    expect(whereOf(repo('r', planFiles({ board: [...MID_BOARD, [3, 'C1', '—', 'pending']] })))).toEqual(['one · wave 2/3'])
    // Every slice done but the sprint not closed yet: the last wave.
    const allMerged = planFiles({ board: [[1, 'A1', 'merged', 'done'], [2, 'B1', 'merged', 'done']] })
    expect(whereOf(repo('r', allMerged))).toEqual(['one · wave 2/2'])

    // The current sprint has no doc yet.
    const noDoc = planFiles({ sprints: [['one', 'done'], ['two', 'planned']], board: DONE_BOARD })
    const planner = (over: Partial<AgentRun> = {}) => running({ type: 'pod:sprint-planner', plan: 'alpha', ...over })
    expect(whereOf(repo('r', noDoc, { agents: [planner()] }))).toEqual(['two · drafting'])
    expect(whereOf(repo('r', noDoc))).toEqual(['two · not drafted'])
    expect(whereOf(repo('r', noDoc, { agents: [planner({ lastAt: NOW - 31 * MIN })] }))).toEqual(['two · not drafted'])
    expect(whereOf(repo('r', noDoc, { agents: [planner({ plan: 'beta' })] }))).toEqual(['two · not drafted'])

    // No current sprint: final review while a reviewer runs, final PR with a hand-back, else all sprints done.
    const done = { sprints: [['one', 'done']] as SprintRow[], board: DONE_BOARD }
    const handBack = queueLine('PENDING', 'orchestrator → human', 'plan: alpha', 'plan alpha complete — final PR https://github.com/o/r/pull/12, review pass, 0 open entries')
    const halt = queueLine('BLOCKED', 'orchestrator → human', 'plan: alpha', 'Gate 3: final review still failing')
    const reviewer = running({ type: 'pod:reviewer', plan: 'alpha', round: 3 })
    expect(whereOf(repo('r', planFiles(done), { agents: [reviewer] }))).toEqual(['final review'])
    expect(whereOf(repo('r', planFiles({ ...done, queue: [handBack] }), { agents: [reviewer] }))).toEqual(['final review'])
    expect(whereOf(repo('r', planFiles({ ...done, queue: [handBack] })))).toEqual(['final PR'])
    expect(whereOf(repo('r', planFiles({ ...done, queue: [halt] })))).toEqual(['all sprints done'])
  })

  it('which plans are runs', () => {
    const done = { sprints: [['one', 'done']] as SprintRow[], board: DONE_BOARD }
    const handBack = queueLine('PENDING', 'orchestrator → human', 'plan: alpha', 'plan alpha complete — final PR https://github.com/o/r/pull/12, review pass')

    // Archived plans drop out, even with a sprint not done.
    const archived = repo('r', planFiles({ status: 'archived' }))
    expect(runsOf(archived)).toEqual([ONLY_SESSION])
    // A finished plan (every sprint done, no hand-back, nothing running) drops out.
    expect(runsOf(repo('r', planFiles(done)))).toEqual([ONLY_SESSION])
    // A pending hand-back keeps it, until its PR is known to be merged and pod cleaned up.
    expect(runsOf(repo('r', planFiles({ ...done, queue: [handBack] }))).map((r) => r.plan)).toEqual(['alpha'])
    const merged = { number: 12, state: 'merged' as const, checks: 'pass' as const, checkedAt: NOW }
    expect(runsOf(repo('r', planFiles({ ...done, queue: [handBack] }), { prs: [merged], branches: [] }))).toEqual([ONLY_SESSION])
    // A halt or a running final reviewer keeps a plan whose sprints are all done.
    const halt = queueLine('BLOCKED', 'orchestrator → human', 'plan: alpha', 'Gate 3 halted')
    expect(runsOf(repo('r', planFiles({ ...done, queue: [halt] }))).map((r) => r.state)).toEqual(['blocked'])
    expect(runsOf(repo('r', planFiles(done), { agents: [running({ type: 'pod:reviewer', plan: 'alpha' })] })).map((r) => r.state)).toEqual(['running'])

    // A repo with no plans at all.
    expect(runsOf(repo('empty', { 'pod-docs/README.md': README }))).toEqual([{ repoId: 'id-empty', repo: 'empty', where: 'no active plan', state: 'idle' }])
    // Unsupported docs → one run; an error → one run, even with an unsupported model.
    expect(runsOf(repo('old', { 'pod-docs/README.md': 'pod docs: 1\n' }))).toEqual([{ repoId: 'id-old', repo: 'old', where: 'update pod', state: 'unsupported', unsupported: 'old-pod' }])
    expect(runsOf(repo('gone', {}, { error: 'folder not found' }))).toEqual([{ repoId: 'id-gone', repo: 'gone', where: 'folder not found', state: 'error' }])

    // An active plan: its slug, title, and port base (a claim's wins over the plan's).
    const withPort = planFiles({ extra: 'Port base: 3100' })
    expect(runsOf(repo('r', withPort))).toEqual([{ repoId: 'id-r', repo: 'r', plan: 'alpha', title: 'ALPHA', where: 'one · wave 2/2', state: 'idle', portBase: 3100 }])
    const claims = [{ portBase: 3200, repoPath: '/r/r', plan: 'alpha' }, { portBase: 3300, repoPath: '/r/r', plan: 'beta' }]
    expect(runsOf(repo('r', withPort, { claims }))[0]?.portBase).toBe(3200)
    expect(runsOf(repo('r', planFiles(), { claims: [claims[1]!] }))[0]).not.toHaveProperty('portBase')
  })

  it('an unsupported repo says why, so its chip can name the fix', () => {
    const setUp = { '.openaflow/': '', '.openaflow/workflows/claude-pod/': '' }
    const state = (readme: string) => ({ ...setUp, '.openaflow/workflows/claude-pod/state/README.md': readme })
    const cases: [string, RepoFiles, string][] = [
      // A set-up repo: no readable docs, older docs (init writes or updates them), or newer docs (only a newer app reads them).
      ['bare .openaflow/', { '.openaflow/': '' }, 'no-state'],
      ['workflow.json only', { ...setUp, '.openaflow/workflows/claude-pod/workflow.json': '{"source":"claude-pod","version":"0.11.10"}' }, 'no-state'],
      ['state with no version', state('# pod docs\n'), 'no-state'],
      ['older docs', state('# pod docs\n\npod docs: 1\n'), 'old-state'],
      ['newer docs', state('# pod docs\n\npod docs: 3\n'), 'newer-state'],
      // No .openaflow/: no docs (or no version line) has no workflow yet; pod-docs of another version need pod.
      ['no docs', {}, 'no-workflow'],
      ['pod-docs with no version', { 'pod-docs/README.md': '# pod docs\n' }, 'no-workflow'],
      ['older pod-docs', { 'pod-docs/README.md': 'pod docs: 1\n' }, 'old-pod'],
      ['newer pod-docs', { 'pod-docs/README.md': 'pod docs: 3\n' }, 'old-pod'],
    ]
    for (const [name, files, why] of cases) {
      const r = repo('r', files)
      expect(runsOf(r), name).toEqual([{ repoId: 'id-r', repo: 'r', where: 'update pod', state: 'unsupported', unsupported: why }])
      expect(model.unsupportedCase(r), name).toBe(why)
    }
    // A supported repo and an error row carry none.
    expect(runsOf(repo('r', { 'pod-docs/README.md': README }))[0]).not.toHaveProperty('unsupported')
    expect(runsOf(repo('r', {}, { error: 'folder not found' }))[0]).not.toHaveProperty('unsupported')
  })

  it('a live claim keeps its plan listed through the close-out', () => {
    const closed = { status: 'archived', sprints: [['one', 'done']] as SprintRow[], board: DONE_BOARD }
    const claim = { portBase: 3200, repoPath: '/r/r', plan: 'alpha' }
    const reporter = running({ type: 'pod:reporter', plan: 'alpha' })
    const handBack = queueLine('PENDING', 'orchestrator → human', 'plan: alpha', 'plan alpha complete — final PR https://github.com/o/r/pull/12, review pass')
    const view = (r: BoardRepo) => runsOf(r).map((x) => [x.plan, x.where, x.state])

    // Archived, every sprint done, the reporter writing, no hand-back yet → closing out, running.
    expect(view(repo('r', planFiles(closed), { claims: [claim], agents: [reporter] }))).toEqual([['alpha', 'closing out', 'running']])
    expect(runsOf(repo('r', planFiles(closed), { claims: [claim], agents: [reporter] }))[0]).toMatchObject({ portBase: 3200 })
    // Once the hand-back exists → final PR, and the hand-back asks for you, with nothing running.
    expect(view(repo('r', planFiles({ ...closed, queue: [handBack] }), { claims: [claim] }))).toEqual([['alpha', 'final PR', 'needs-you']])
    // A reviewer still running wins: final review.
    const reviewer = running({ type: 'pod:reviewer', plan: 'alpha' })
    expect(view(repo('r', planFiles(closed), { claims: [claim], agents: [reviewer] }))).toEqual([['alpha', 'final review', 'running']])
    // An archived plan with a sprint left over still reads closing out, not that sprint.
    const leftOver = { ...closed, sprints: [['one', 'done'], ['two', 'planned']] as SprintRow[] }
    expect(view(repo('r', planFiles(leftOver), { claims: [claim], agents: [reporter] }))).toEqual([['alpha', 'closing out', 'running']])
    // A running plan fix engineer keeps it closing out too.
    const fixer = running({ type: 'pod:engineer', sprint: 'one', slice: 'plan-fix', branch: 'alpha-fix' })
    expect(view(repo('r', planFiles(closed), { claims: [claim], agents: [fixer] }))).toEqual([['alpha', 'closing out', 'running']])
    // A halt keeps it listed, blocked.
    const halt = queueLine('BLOCKED', 'orchestrator → human', 'plan: alpha', 'Gate 2 halted')
    expect(view(repo('r', planFiles({ ...closed, queue: [halt] }), { claims: [claim] }))).toEqual([['alpha', 'closing out', 'blocked']])

    // With no claim, or a claim for another plan, the reporter keeps it. With nothing of it at work, it stays off the list.
    const none = [ONLY_SESSION]
    for (const claims of [[], [{ ...claim, plan: 'beta' }]]) expect(view(repo('r', planFiles(closed), { claims, agents: [reporter] }))).toEqual([['alpha', 'closing out', 'running']])
    expect(runsOf(repo('r', planFiles(closed), { claims: [{ ...claim, plan: 'Alpha' }] }))).toEqual(none)

    // A claimed plan that isn't archived yet, every sprint done and nothing running, stays listed too.
    const done = { sprints: [['one', 'done']] as SprintRow[], board: DONE_BOARD }
    expect(view(repo('r', planFiles(done), { claims: [claim] }))).toEqual([['alpha', 'all sprints done', 'idle']])
    // A claim on a plan mid-sprint changes nothing.
    expect(view(repo('r', planFiles(), { claims: [claim] }))).toEqual([['alpha', 'one · wave 2/2', 'idle']])
  })

  it('a leftover claim on a finished plan does not keep it listed', () => {
    const closed = { status: 'archived', sprints: [['one', 'done']] as SprintRow[], board: DONE_BOARD }
    const claim = { portBase: 3200, repoPath: '/r/r', plan: 'alpha' }
    const body = 'plan alpha complete — final PR https://github.com/o/r/pull/12, review pass'
    const resolved = queueLine('PENDING', 'orchestrator → human', 'plan: alpha', body, false)
    const pending = queueLine('PENDING', 'orchestrator → human', 'plan: alpha', body)
    const merged = { number: 12, state: 'merged' as const, checks: 'pass' as const, checkedAt: NOW }
    const none = [ONLY_SESSION]
    const view = (r: BoardRepo) => runsOf(r).map((x) => [x.plan, x.where, x.state])
    const ended = (minutesAgo: number, type = 'pod:reporter') => agent({ type, plan: 'alpha', startedAt: NOW - 60 * MIN, lastAt: NOW - minutesAgo * MIN, ended: true })

    // The claim is still there, nothing of the plan has run for over 30 minutes: finished, off the list.
    expect(runsOf(repo('r', planFiles({ ...closed, queue: [resolved] }), { claims: [claim] }))).toEqual(none)
    expect(runsOf(repo('r', planFiles(closed), { claims: [claim] }))).toEqual(none)
    expect(runsOf(repo('r', planFiles({ ...closed, queue: [resolved] }), { claims: [claim], agents: [ended(31)] }))).toEqual(none)
    // A hand-back still pending in the queue but its PR known merged: pod waits for continue to clean up, so listed.
    expect(view(repo('r', planFiles({ ...closed, queue: [pending] }), { claims: [claim], prs: [merged] }))).toEqual([['alpha', 'closing out', 'needs-you']])
    expect(view(repo('r', planFiles({ ...closed, queue: [pending] }), { claims: [claim], prs: [merged], agents: [ended(120)] }))).toEqual([['alpha', 'closing out', 'needs-you']])
    // Resolved after the merge: off the list.
    expect(runsOf(repo('r', planFiles({ ...closed, queue: [resolved] }), { claims: [claim], prs: [merged] }))).toEqual(none)
    // An agent of the plan left running long ago (stale, never ended) doesn't keep it either.
    const stale = agent({ type: 'pod:reporter', plan: 'alpha', lastAt: NOW - 31 * MIN })
    expect(runsOf(repo('r', planFiles(closed), { claims: [claim], agents: [stale] }))).toEqual(none)

    // A resolved hand-back with one of its agents running: still closing out.
    const reporter = running({ type: 'pod:reporter', plan: 'alpha' })
    expect(view(repo('r', planFiles({ ...closed, queue: [resolved] }), { claims: [claim], agents: [reporter] }))).toEqual([['alpha', 'closing out', 'running']])

    // The gap between steps: the final review ended, the reporter not started yet. An agent of the plan
    // active within the last 30 minutes keeps it closing out, idle.
    expect(view(repo('r', planFiles(closed), { claims: [claim], agents: [ended(5, 'pod:reviewer')] }))).toEqual([['alpha', 'closing out', 'idle']])
    // The reporter just handed back, before pod writes the hand-back entry.
    expect(view(repo('r', planFiles(closed), { claims: [claim], agents: [ended(1)] }))).toEqual([['alpha', 'closing out', 'idle']])
    // Another plan's recent agent doesn't count.
    expect(runsOf(repo('r', planFiles(closed), { claims: [claim], agents: [{ ...ended(1), plan: 'beta' }] }))).toEqual(none)
  })

  it('count', () => {
    const only = (state: RunSummary['state']): RunSummary[] => [{ repoId: 'x', repo: 'x', where: '', state }]
    expect(activeRuns([])).toBe(0)
    expect(['blocked', 'needs-you', 'running', 'idle', 'unsupported', 'error'].map((s) => activeRuns(only(s as RunSummary['state'])))).toEqual([1, 1, 1, 0, 0, 0])
    const halt = queueLine('BLOCKED', 'orchestrator → human', 'plan: alpha', 'Gate 2 halted')
    const runs = listRuns(board(repo('a', planFiles({ queue: [halt] })), repo('b', planFiles()), repo('gone', {}, { error: 'folder not found' })), NOW)
    expect(activeRuns(runs)).toBe(1)
  })
})

// Last activity and order (M1). Only the Board's data: agents' lastAt, tagged queue dates, PR times.
describe('runActivity and the order', () => {
  const day = (d: string) => Date.parse(`${d}T00:00:00Z`)
  const dated = (date: string, plan: string, resolved = false) =>
    `- \`[${date} · PENDING · orchestrator → human · plan: ${plan}]\` Pick one **Resolution:** ${resolved ? 'fixed in #9' : 'pending'}`
  const prAt = (number: number, over: Partial<PrStatus> = {}): PrStatus => ({ number, state: 'open', checks: 'none', checkedAt: NOW, ...over })
  const first = (r: BoardRepo) => runsOf(r)[0]!
  const act = (r: BoardRepo) => runActivity(r, first(r))

  it('activity sources', () => {
    const files = planFiles({ board: [[1, 'A1', '[#3](https://github.com/o/r/pull/3) merged', 'done'], [2, 'B1', '[#4](https://github.com/o/r/pull/4)', 'pushed'], [2, 'B2', '—', 'pending']] })
    // Nothing read: none.
    expect(act(repo('r', files))).toBeUndefined()
    // Each source alone.
    expect(act(repo('r', files, { agents: [agent({ sprint: 'one', lastAt: NOW - 50 * MIN })] }))).toBe(NOW - 50 * MIN)
    expect(act(repo('r', planFiles({ queue: [dated('2026-10-17', 'alpha')] })))).toBe(day('2026-10-17'))
    expect(act(repo('r', files, { prs: [prAt(3, { state: 'merged', openedAt: NOW - 90 * MIN })] }))).toBe(NOW - 90 * MIN)
    expect(act(repo('r', files, { prs: [prAt(3, { state: 'merged', openedAt: NOW - 90 * MIN, mergedAt: NOW - 80 * MIN })] }))).toBe(NOW - 80 * MIN)
    // A resolved entry counts too; another plan's one does not.
    expect(act(repo('r', planFiles({ queue: [dated('2026-10-16', 'alpha', true)] })))).toBe(day('2026-10-16'))
    expect(act(repo('r', planFiles({ queue: [dated('2026-10-17', 'beta')] })))).toBeUndefined()
    // The newest of all three wins.
    const all = repo('r', files, {
      agents: [agent({ sprint: 'one', lastAt: NOW - 60 * MIN })],
      prs: [prAt(4, { openedAt: NOW - 20 * MIN })],
    })
    expect(act(all)).toBe(NOW - 20 * MIN)
    // Another plan's agent and an unknown PR number don't count; the hand-back PR and the plan-branch PR do.
    const handBack = queueLine('PENDING', 'orchestrator → human', 'plan: alpha', 'plan alpha complete — final PR https://github.com/o/r/pull/12, review pass, 0 open entries')
    const final = repo('r', planFiles({ queue: [handBack] }), {
      agents: [agent({ plan: 'beta', lastAt: NOW })],
      prs: [prAt(12, { openedAt: NOW - 40 * MIN }), prAt(99, { openedAt: NOW }), prAt(13, { branch: 'alpha', openedAt: NOW - 30 * MIN })],
    })
    expect(act(final)).toBe(NOW - 30 * MIN)
    // The hand-back PR alone, as the newest source.
    const handNewest = repo('r', planFiles({ queue: [handBack] }), {
      prs: [prAt(12, { openedAt: NOW - 10 * MIN }), prAt(13, { branch: 'alpha', openedAt: NOW - 30 * MIN })],
    })
    expect(act(handNewest)).toBe(NOW - 10 * MIN)
    // A slice PR in a later sprint counts: every sprint of the plan.
    const twoSprints = planFiles({ sprints: [['one', 'done'], ['two', 'active']], board: DONE_BOARD })
    expect(act(repo('r', twoSprints, { prs: [prAt(3, { state: 'merged', mergedAt: NOW - 5 * MIN })] }))).toBe(NOW - 5 * MIN)
    // A malformed date reads as none.
    expect(act(repo('r', planFiles({ queue: [dated('2026-13-45', 'alpha')] })))).toBeUndefined()
  })

  it('one-off activity', () => {
    const files: RepoFiles = { 'pod-docs/README.md': README }
    const claims = [{ portBase: 3100, repoPath: '/r/r', plan: 'task-scroll' }]
    const own = agent({ type: 'pod:engineer', branch: 'task-scroll', lastAt: NOW - 30 * MIN })
    const other = agent({ type: 'pod:engineer', branch: 'task-other', lastAt: NOW - 1 * MIN })
    const r = repo('r', files, { claims, agents: [own, other], prs: [prAt(5, { branch: 'task-scroll', openedAt: NOW - 10 * MIN }), prAt(6, { branch: 'task-other', openedAt: NOW })] })
    const run = runsOf(r).find((x) => x.plan === 'task-scroll')!
    // Its own agent and its fixPr; not another run's agent or PR.
    expect(runActivity(r, run)).toBe(NOW - 10 * MIN)
    const noPr = repo('r', files, { claims, agents: [own, other] })
    expect(runActivity(noPr, runsOf(noPr).find((x) => x.plan === 'task-scroll')!)).toBe(NOW - 30 * MIN)
    const none = repo('r', files, { claims })
    expect(runActivity(none, runsOf(none)[0]!)).toBeUndefined()
    // A merged one-off PR counts by its merge time.
    const merged = repo('r', files, { claims, prs: [prAt(5, { branch: 'task-scroll', state: 'merged', openedAt: NOW - 90 * MIN, mergedAt: NOW - 2 * MIN })] })
    expect(runActivity(merged, runsOf(merged)[0]!)).toBe(NOW - 2 * MIN)
  })

  it('no activity last', () => {
    const quiet = (name: string) => repo(name, planFiles())
    const err = repo('aaa-gone', {}, { error: 'folder not found' })
    const old = repo('zzz-old', { 'pod-docs/README.md': 'pod docs: 1\n' })
    const active = repo('zzz-active', planFiles(), { agents: [agent({ sprint: 'one', lastAt: NOW - 600 * MIN })] })
    const runs = listRuns(board(quiet('mid'), err, old, quiet('bravo'), active), NOW)
    expect(runs.map((r) => r.repo)).toEqual(['zzz-active', 'aaa-gone', 'bravo', 'mid', 'zzz-old'])
  })

  it('ties', () => {
    const twoPlans = (): RepoFiles => ({
      ...planFiles({ slug: 'zed' }),
      ...Object.fromEntries(Object.entries(planFiles({ slug: 'alpha', sprints: [['first', 'active']] })).filter(([k]) => k.includes('/plans/') || k.includes('/sprints/'))),
    })
    const at = (name: string) => repo(name, twoPlans(), { agents: [agent({ sprint: 'one', lastAt: NOW - 5 * MIN }), agent({ sprint: 'first', lastAt: NOW - 5 * MIN })] })
    const runs = listRuns(board(at('Bravo'), at('alpha')), NOW)
    expect(runs.map((r) => [r.repo, r.plan])).toEqual([['alpha', 'alpha'], ['alpha', 'zed'], ['Bravo', 'alpha'], ['Bravo', 'zed']])
  })

  it('order ignores now', () => {
    const halt = queueLine('BLOCKED', 'orchestrator → human', 'plan: alpha', 'Gate 2 halted')
    const b = board(
      repo('a', planFiles({ queue: [halt] }), { agents: [agent({ sprint: 'one', lastAt: NOW - 8 * MIN })] }),
      repo('b', planFiles(), { agents: [agent({ sprint: 'one', lastAt: NOW - 1 * MIN })] }),
      repo('c', planFiles(), { agents: [agent({ sprint: 'one', lastAt: NOW - 9 * MIN })] }),
      repo('d', planFiles()),
    )
    const key = (now: number) => listRuns(b, now).map((r) => `${r.repo}/${r.plan}`)
    expect(key(NOW + 10 * MIN)).toEqual(key(NOW))
    expect(key(NOW)).toEqual(['b/alpha', 'a/alpha', 'c/alpha', 'd/alpha'])
  })
})

// Hosted sessions (terminal-tab M1): the repo row for a session that joins no run, and a waiting session on a run.
describe('hosted sessions on the runs list', () => {
  let marks = 0
  const hosted = (over: Partial<HostedSession> = {}): HostedSession => {
    marks += 1
    const sessionId = over.sessionId ?? `sess-${marks}`
    return { marker: `mark-${marks}`, sessionId, liveSession: sessionId, sessions: [sessionId], skill: 'plan', startedAt: NOW - 5 * MIN, state: 'live', hooked: true, prompted: true, ...over }
  }
  const unhooked = (over: Partial<HostedSession> = {}) => hosted({ hooked: false, prompted: false, startedAt: NOW - MIN, ...over })
  const repoRow = (r: BoardRepo) => runsOf(r).filter((run) => run.plan === undefined)
  const rowOf = (state: string, where: string) => ({ repoId: 'id-r', repo: 'r', where, state })

  it('a repo row for an unjoined session', () => {
    // Beside a plan run, its session joining no run: one repo row, with §4's where and state for each view.
    const cases: [Partial<HostedSession>, string, string][] = [
      [{ state: 'starting', hooked: false }, 'running', 'session · no plan yet'],
      [{ state: 'live' }, 'running', 'session · no plan yet'],
      [{ state: 'live', hooked: false, startedAt: NOW - MIN }, 'needs-you', 'session · waiting for you'],
      [{ state: 'ended', exitCode: 0 }, 'idle', 'session ended'],
      [{ state: 'stopped', stopReason: 'app closed' }, 'idle', 'session stopped'],
    ]
    /** Plan alpha's own app session, beside the ones each case adds. */
    const withAlpha = (extra: Partial<BoardRepo>) => withAppSession(repo('r', planFiles(), extra), 'alpha')
    for (const [over, state, where] of cases) {
      const r = withAlpha({ hosted: [hosted(over)] })
      // Both rows have no activity: the tie goes to the plan slug, and the repo row has none.
      expect(runsOf(r).map((run) => run.plan)).toEqual([undefined, 'alpha'])
      expect(repoRow(r)).toEqual([rowOf(state, where)])
      // The plan run beside it reads as it did.
      expect(runsOf(r)[1]).toEqual(runsOf(repo('r', planFiles()))[0])
    }

    // Live but unhooked only 9.999 s: still running.
    expect(repoRow(withAlpha({ hosted: [unhooked({ startedAt: NOW - 9_999 })] }))).toEqual([rowOf('running', 'session · no plan yet')])

    // Several unjoined sessions: still one repo row, from the shown one (the newest starting or live).
    const many = withAlpha({ hosted: [hosted({ startedAt: NOW - 9 * MIN }), hosted({ state: 'ended', startedAt: NOW - MIN })] })
    expect(repoRow(many)).toEqual([rowOf('running', 'session · no plan yet')])
    const stoppedAll = withAlpha({ hosted: [hosted({ state: 'ended', startedAt: NOW - 9 * MIN }), hosted({ state: 'stopped', stopReason: 'terminals restarted', startedAt: NOW - MIN })] })
    expect(repoRow(stoppedAll)).toEqual([rowOf('idle', 'session stopped')])

    // A repo with no run: the session's row takes the place of `no active plan`.
    const alone = repo('r', { 'pod-docs/README.md': README }, { hosted: [hosted()] })
    expect(runsOf(alone)).toEqual([rowOf('running', 'session · no plan yet')])

    // A session that joins the plan adds no repo row.
    const joined = hosted({ sessionId: 'sess-joined' })
    const plan = repo('r', planFiles(), { agents: [agent({ sprint: 'one', session: 'sess-joined', lastAt: NOW - 40 * MIN })], hosted: [joined] })
    expect(runsOf(plan).map((run) => run.plan)).toEqual(['alpha'])

    // An error or update-pod repo keeps its one row and its state.
    expect(runsOf(repo('r', {}, { error: 'folder not found', hosted: [unhooked()] }))).toEqual([rowOf('error', 'folder not found')])
    expect(runsOf(repo('r', { 'pod-docs/README.md': 'pod docs: 1\n' }, { hosted: [unhooked()] }))).toEqual([{ ...rowOf('unsupported', 'update pod'), unsupported: 'old-pod' }])

    // Each session sits on exactly one listed row.
    const mixed = repo('r', planFiles(), {
      agents: [agent({ sprint: 'one', session: 'sess-joined', lastAt: NOW - 40 * MIN })],
      hosted: [joined, hosted(), unhooked({ state: 'ended' })],
    })
    const rows = runsOf(mixed)
    const placed = (mixed.hosted ?? []).map((s) => rows.filter((run) => rowSessions(mixed, run.plan, NOW).includes(s)).length)
    expect(placed).toEqual([1, 1, 1])

    // The repo row has no activity: it sorts after every run with some (spec silent; raised as PENDING).
    const busy = repo('b', planFiles(), { agents: [agent({ sprint: 'one', lastAt: NOW - 50 * MIN })] })
    const withSession = repo('a', { 'pod-docs/README.md': README }, { hosted: [hosted()] })
    expect(listRuns(board(withSession, busy), NOW).map((run) => [run.repo, run.plan])).toEqual([['b', 'alpha'], ['a', undefined]])
    expect(runActivity(withSession, runsOf(withSession)[0]!)).toBeUndefined()
  })

  it('waiting on a run', () => {
    const own = (over: Partial<AgentRun> = {}) => agent({ sprint: 'one', session: 'sess-own', lastAt: NOW - 40 * MIN, ...over })
    const waiting = () => unhooked({ sessionId: 'sess-own' })
    const halt = queueLine('BLOCKED', 'orchestrator → human', 'plan: alpha', 'Gate 2 stopped the run')
    const ask = queueLine('BLOCKED', 'engineer → human', 'plan: alpha · slice: B1', 'Pick a name')

    // Idle and running runs rise to needs-you; the where stays.
    expect(stateOf(repo('r', planFiles(), { agents: [own()] }))).toEqual(['idle'])
    expect(runsOf(repo('r', planFiles(), { agents: [own()], hosted: [waiting()] }))).toEqual([{ ...runsOf(repo('r', planFiles()))[0], state: 'needs-you' }])
    expect(stateOf(repo('r', planFiles(), { agents: [own({ lastAt: NOW - MIN, ended: false })] }))).toEqual(['running'])
    expect(stateOf(repo('r', planFiles(), { agents: [own({ lastAt: NOW - MIN, ended: false })], hosted: [waiting()] }))).toEqual(['needs-you'])
    // A blocked run stays blocked; a run that needs you already stays so.
    expect(stateOf(repo('r', planFiles({ queue: [halt] }), { agents: [own()], hosted: [waiting()] }))).toEqual(['blocked'])
    expect(stateOf(repo('r', planFiles({ queue: [ask] }), { agents: [own()], hosted: [waiting()] }))).toEqual(['needs-you'])

    // Only a shown session that waits counts: live and starting change nothing. A closed one is a stop (`runTurn`).
    for (const over of [{ hooked: true }, { state: 'starting' as const }]) {
      expect(stateOf(repo('r', planFiles(), { agents: [own()], hosted: [unhooked({ sessionId: 'sess-own', ...over })] }))).toEqual(['idle'])
    }
    // Not yet 10 s: no raise.
    expect(stateOf(repo('r', planFiles(), { agents: [own()], hosted: [unhooked({ sessionId: 'sess-own', startedAt: NOW - 9_999 })] }))).toEqual(['idle'])
    // An older waiting session behind a newer starting one on the same run: the newer one shows, no raise.
    const behind = [unhooked({ sessionId: 'sess-own', startedAt: NOW - 9 * MIN }), hosted({ sessions: ['sess-2'], state: 'starting', hooked: false, startedAt: NOW - MIN })]
    expect(stateOf(repo('r', planFiles(), { agents: [own(), own({ session: 'sess-2' })], hosted: behind }))).toEqual(['idle'])
    // Another run's waiting session doesn't raise this one; the repo row gets it.
    expect(stateOf(withAppSession(repo('r', planFiles(), { agents: [own()], hosted: [unhooked({ sessionId: 'sess-else' })] }), 'alpha'))).toEqual(['idle', 'needs-you'])

    // A one-off run rises the same way.
    const claims = [{ portBase: 3100, repoPath: '/r/r', plan: 'task-scroll' }]
    const eng = agent({ branch: 'task-scroll', session: 'sess-own', ended: true, lastAt: NOW - 40 * MIN })
    const oneOff = (hosted?: HostedSession[]) => repo('r', { 'pod-docs/README.md': README }, { claims, agents: [eng], ...(hosted ? { hosted } : {}) })
    expect(stateOf(oneOff())).toEqual(['idle'])
    expect(stateOf(oneOff([waiting()]))).toEqual(['needs-you'])
  })

  it('finished stays finished', () => {
    const at = NOW - 5 * MIN
    const stops: Partial<HostedSession>[] = [{ state: 'ended' }, ...(['done', 'error', 'interrupted'] as const).map((why) => ({ turn: { state: 'ended' as const, why, at } }))]
    const pr = (branch: string, state: PrStatus['state']): PrStatus => ({ number: 80, state, checks: 'pass', checkedAt: NOW, branch })
    const claims = ['alpha', 'task-scroll'].map((plan) => ({ portBase: 3100, repoPath: '/r/r', plan }))
    // A dead agent of each run: nothing ends its transcript, and still nothing reads running.
    const agents = [running({ sprint: 'one' }), running({ branch: 'task-scroll' })]
    const files = planFiles({ board: DONE_BOARD, sprints: [['one', 'done']] })
    for (const run of ['alpha', 'task-scroll']) {
      const state = (over: Partial<HostedSession>, prs: PrStatus[] = []) => {
        const r = withAppSession(repo('r', files, { claims, agents, prs, hosted: [] }), run, over)
        return runsOf(r).find((x) => x.plan === run)?.state
      }
      for (const over of stops) {
        expect(state(over, [pr(run, 'merged')]), run).toBe('idle')
        expect(state(over), run).toBe('needs-you')
      }
      expect(state({ turn: { state: 'working', at } }, [pr(run, 'merged')]), run).toBe('running')
      expect(state({ turn: { state: 'asks', at } }), run).toBe('needs-you')
    }
  })

  it('only app runs are listed', () => {
    const claims = [{ portBase: 3100, repoPath: '/r/r', plan: 'task-scroll' }]
    const agents = [
      agent({ sprint: 'one', session: 'sess-plan', lastAt: NOW - 3 * MIN }),
      agent({ branch: 'task-scroll', session: 'sess-task', lastAt: NOW - 4 * MIN }),
    ]
    const ask = queueLine('BLOCKED', 'engineer → human', 'plan: alpha · slice: B1', 'Pick a name')
    const legacy = planFiles({ queue: [ask] })
    // The same docs in a set-up repo's state folder.
    const setUp: RepoFiles = { '.openaflow/': '', '.openaflow/workflows/claude-pod/': '' }
    for (const [key, text] of Object.entries(legacy)) setUp[key.replace('pod-docs/', '.openaflow/workflows/claude-pod/state/')] = text
    for (const files of [legacy, setUp]) {
      const listed = (sessions: HostedSession[]) => runsOf(repo('r', files, { claims, agents, hosted: sessions })).map((run) => run.plan)
      // Both run from another terminal, with work, a claim and a BLOCKED: none shows.
      expect(runsOf(repo('r', files, { claims, agents, hosted: [] }))).toEqual([{ repoId: 'id-r', repo: 'r', where: 'no active plan', state: 'idle' }])
      // An app session with other work gives them nothing: it stays on the repo row.
      expect(listed([hosted({ sessionId: 'sess-else' })])).toEqual([undefined])
      // Each shows once an app session holds one of its agents, in any state.
      for (const state of ['starting', 'live', 'ended', 'stopped'] as const) {
        expect(listed([hosted({ sessionId: 'sess-plan', state })])).toEqual(['alpha'])
        expect(listed([hosted({ sessionId: 'sess-task', state })])).toEqual(['task-scroll'])
      }
      expect(listed([hosted({ sessionId: 'sess-plan' }), hosted({ sessionId: 'sess-task' })])).toEqual(['alpha', 'task-scroll'])
    }
    // A repo the board can't read keeps its row.
    expect(stateOf(repo('r', {}, { error: 'folder not found' }))).toEqual(['error'])
    expect(stateOf(repo('r', { 'pod-docs/README.md': 'pod docs: 1\n' }))).toEqual(['unsupported'])
  })

  it('a new plan is listed', () => {
    const named = (slug: string) => repo('r', planFiles(), { hosted: [hosted({ plans: [{ slug, at: NOW - MIN }] })] })
    // No agent yet: the session that named it is on its row, so the repo row is gone.
    expect(runsOf(named('alpha')).map((run) => [run.plan, run.state])).toEqual([['alpha', 'idle']])
    expect(runsOf(named('other')).map((run) => run.plan)).toEqual([undefined])
  })

  it('the state of a run with no plan', () => {
    const at = NOW - MIN
    const end = (why: 'done' | 'error' | 'interrupted', atStart?: 'startup' | 'resume' | 'clear'): Partial<HostedSession> => ({ turn: { state: 'ended', why, at, ...(atStart ? { atStart } : {}) } })
    const table: [Partial<HostedSession>, work: string, talk: string][] = [
      [{ state: 'starting', hooked: false }, 'running', 'running'],
      [{ turn: { state: 'working', at } }, 'running', 'running'],
      [{}, 'running', 'running'],
      [{ hooked: false, startedAt: NOW - 9_999 }, 'running', 'running'],
      [{ turn: { state: 'asks', at } }, 'needs-you', 'needs-you'],
      [{ hooked: false, startedAt: NOW - 10_000 }, 'needs-you', 'needs-you'],
      [end('done'), 'needs-you', 'idle'],
      [{ ...end('done', 'startup'), prompted: false }, 'needs-you', 'idle'],
      [end('done', 'resume'), 'needs-you', 'idle'],
      [end('error'), 'needs-you', 'needs-you'],
      [end('interrupted'), 'needs-you', 'idle'],
      [{ ...end('error'), state: 'ended' }, 'idle', 'idle'],
      [{ turn: { state: 'working', at }, state: 'stopped' }, 'idle', 'idle'],
    ]
    for (const [over, work, talk] of table) {
      const read = (kind: SavedRun['kind'], ...more: HostedSession[]) => {
        const saved: SavedRun = { id: 'a', kind, startedAt: 1, sessions: ['m', 'm-old'] }
        return runsOf(repo('r', { 'pod-docs/README.md': README }, { hosted: [hosted({ marker: 'm', ...over }), ...more], saved: [saved] })).find((run) => run.id === 'a')?.state
      }
      expect([read('work'), read('talk')], JSON.stringify(over)).toEqual([work, talk])
      // An older session of the run that closed says nothing while a newer one shows.
      expect(read('work', hosted({ marker: 'm-old', state: 'ended', startedAt: 1 }))).toBe(work)
      // The page of a repo keeps its own rule: a session that is open reads running, also once its turn ended.
      const page = repoRow(repo('r', { 'pod-docs/README.md': README }, { hosted: [hosted(over)] }))[0]?.state
      if (over.turn?.state === 'ended' && over.state === undefined) expect(page).toBe('running')
    }
  })

  it('saved runs in the list', () => {
    const saved = (id: string, over: Partial<SavedRun> = {}): SavedRun => ({ id, kind: 'work', startedAt: NOW - 5 * MIN, sessions: [], ...over })
    const read = (r: BoardRepo) => runsOf(r).map((run) => [run.id, run.plan, run.state])
    const own = hosted({ marker: 'm-own', plans: [{ slug: 'alpha', at: 1 }] })
    const talk = hosted({ marker: 'm-talk', turn: { state: 'asks', at: NOW - MIN } })
    const loose = hosted({ marker: 'm-loose', state: 'ended' })
    const plain = repo('r', planFiles(), { hosted: [own, talk, loose] })
    const plan = saved('id-plan', { ref: 'alpha', name: 'My plan', nameFrom: 'user', was: ['id-old'], sessions: ['m-own'] })
    const talkRun = saved('id-talk', { kind: 'talk', name: 'why is it slow', nameFrom: 'text', sessions: ['m-talk'] })

    // Nothing saved: today's list, with none of the new fields.
    expect(runsOf({ ...plain, saved: [] })).toStrictEqual(runsOf(plain))
    expect(runsOf(plain).map((run) => run.plan)).toEqual([undefined, 'alpha'])

    // The run with a plan is today's row and its saved fields, once, also when two records name the plan.
    const both = { ...plain, saved: [plan, talkRun, saved('id-twin', { ref: 'alpha' })] }
    const today = runsOf(plain).find((run) => run.plan === 'alpha')
    expect(runsOf(both).filter((run) => run.plan === 'alpha')).toStrictEqual([{ ...today, id: 'id-plan', name: 'My plan', nameFrom: 'user', was: ['id-old'] }])
    // The one with no plan is a row of its own, by its session's state. The repo's page keeps the session of no run.
    expect(runsOf(both).filter((run) => run.id === 'id-talk')).toStrictEqual([
      { repoId: 'id-r', repo: 'r', id: 'id-talk', name: 'why is it slow', nameFrom: 'text', where: 'session · waiting for you', state: 'needs-you' },
    ])
    expect(runsOf(both).filter((run) => run.plan === undefined && run.id === undefined)).toEqual([rowOf('idle', 'session ended')])
    // The repo's page is there once, also when no session is left for it.
    const onlyTalk = repo('r', { 'pod-docs/README.md': README }, { hosted: [talk], saved: [talkRun] })
    expect(read(onlyTalk)).toEqual([['id-talk', undefined, 'needs-you']])
    expect(listRows(board(onlyTalk), NOW).map((run) => [run.id, run.where])).toEqual([['id-talk', 'session · waiting for you'], [undefined, 'no active plan']])

    // Its session was dismissed: the run goes. A repo whose docs can't be read still shows it, beside its own row.
    expect(read({ ...onlyTalk, hosted: [] })).toEqual([[undefined, undefined, 'idle']])
    for (const bad of [repo('r', { 'pod-docs/README.md': 'pod docs: 1\n' }), repo('r', {}, { error: 'folder not found' })]) {
      expect(read({ ...bad, hosted: [talk], saved: [talkRun] }).sort()).toEqual([['id-talk', undefined, 'needs-you'], [undefined, undefined, bad.error ? 'error' : 'unsupported']].sort())
    }

    // Today's rules no longer list its plan: it doesn't show, and its open session is on the repo's page.
    const over = repo('r', { 'pod-docs/README.md': README }, { hosted: [own], saved: [plan] })
    expect(runsOf(over)).toStrictEqual([rowOf('running', 'session · no plan yet')])

    // A run with no plan sorts by its start, among the others.
    const starts = repo('r', planFiles(), {
      hosted: [own, hosted({ marker: 'm-1' }), hosted({ marker: 'm-2' })],
      agents: [agent({ sprint: 'one', lastAt: NOW - 20 * MIN })],
      saved: [saved('older', { startedAt: NOW - 30 * MIN, sessions: ['m-1'] }), saved('newer', { startedAt: NOW - 10 * MIN, sessions: ['m-2'] })],
    })
    expect(runsOf(starts).map((run) => run.id ?? run.plan)).toEqual(['newer', 'alpha', 'older'])
  })
})

describe('the runs that the server names', () => {
  const TASK = 'task-scroll'
  const session = (over: Partial<HostedSession> = {}): HostedSession => ({
    marker: 'm', sessionId: 's', liveSession: 's', sessions: ['s'], skill: 'plan', startedAt: NOW - 60 * MIN, state: 'live', hooked: true, prompted: true, turn: { state: 'ended', why: 'done', at: NOW - MIN }, ...over,
  })
  const saved = (ref: string, over: Partial<SavedRun> = {}): SavedRun => ({ id: `id-${ref}`, kind: 'work', ref, startedAt: NOW - 90 * MIN, sessions: [], ...over })
  const refs = ['alpha', TASK, 'gone']
  /** Alpha is done and archived. No branch, claim, agent, or session is left, and the plan file of `gone` neither. */
  const left = (over: Partial<BoardRepo> = {}) =>
    repo('r', planFiles({ sprints: [['one', 'done']], board: DONE_BOARD, status: 'archived' }), { hosted: [], branches: [], refs, saved: refs.map((ref) => saved(ref)), ...over })
  const listed = (r: BoardRepo) => runsOf(r).filter((run) => run.plan !== undefined).map((run) => run.plan).sort()

  it('are exactly the ones in the list, also with the branch and the agents gone', () => {
    expect(listed(left({ refs: undefined }))).toEqual([])
    expect(listed(left())).toEqual([...refs].sort())
    // Each has its saved fields, once, and its start gives its place.
    expect(runsOf(left()).filter((run) => run.plan === 'gone')).toMatchObject([{ id: 'id-gone', state: 'idle' }])
    expect(runActivity(left(), runsOf(left()).find((run) => run.plan === 'gone')!)).toBe(NOW - 90 * MIN)
    // A run that would show by the files alone doesn't.
    const active = repo('r', planFiles(), { claims: [{ portBase: 3000, repoPath: '/r', plan: 'alpha' }, { portBase: 3100, repoPath: '/r', plan: TASK }] })
    expect([listed(active), listed({ ...active, refs: [] })]).toEqual([['alpha', TASK], []])
    // A repo that can't be read now keeps its runs, beside its own row.
    const bad = repo('r', {}, { error: 'folder not found', hosted: [], refs, saved: refs.map((ref) => saved(ref)) })
    expect(runsOf(bad).map((run) => run.plan).sort()).toEqual([...refs, undefined].sort())
  })

  it('a session joins one that it named, also when its plan file is gone, and gives it its state', () => {
    const on = (ref: string, over: Partial<HostedSession> = {}) => left({ hosted: [session({ plans: [{ slug: ref, at: 1 }], ...over })] })
    const state = (r: BoardRepo, ref: string) => runsOf(r).find((run) => run.plan === ref)?.state
    expect(rowSessions(on('gone'), 'gone', NOW)).toHaveLength(1)
    expect(state(on('gone', { turn: { state: 'working', at: NOW } }), 'gone')).toBe('running')
    expect(state(on('gone', { turn: { state: 'asks', at: NOW } }), 'gone')).toBe('needs-you')
    expect(state(on('gone'), 'gone')).toBe('needs-you')
    // One of a run that the server no longer names is on the repo's page.
    expect(rowSessions({ ...on('gone'), refs: ['alpha'] }, undefined, NOW)).toHaveLength(1)
  })

  it('a finished one stays idle, whatever its session does', () => {
    const end = { finishedAt: NOW - MIN, left: ['the local branch alpha'], pr: { number: 12 } }
    for (const state of ['working', 'asks'] as const) {
      const r = left({ hosted: [session({ plans: [{ slug: 'alpha', at: 1 }], turn: { state, at: NOW } })], saved: [saved('alpha', end)] })
      expect(runsOf(r).find((run) => run.plan === 'alpha')).toMatchObject({ state: 'idle', ...end })
    }
  })
})
