import { describe, expect, it, vi } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { buildRepoModel, listRuns, nextStepItems, ONLY_APP_RUNS, WAITING_AFTER_MS, type AgentRun, type BoardRepo, type Claim, type HostedSession, type PrStatus, type RunSummary } from '@openaflow/model'
import { loadFixture, withAppRuns, withAppSession } from '@openaflow/model/testing'
import { MORE_DETAIL, MORE_TITLE } from '@openaflow/model'
import { cardButtons, cardTerminal, codeParts, DESKTOP_START, DESKTOP_TERMINAL, nextSteps, START_DETAIL, START_TITLE, SILENT_DETAIL, SILENT_TITLE, WAITING_TITLE, type NextItem, type NextSteps } from './next-step.ts'
import { emptyMessage, NO_STATE } from '../runs-view.ts'
import { buttonsIn, elementsIn, primaryIn } from '../../../../test/markup.ts'
import { newSessionHash } from '../../../selection.ts'
import { cannotStart } from '../sessions/new-session-flow.ts'
import { STEP_IDLE } from '../repo-actions/resume-flow.ts'
import { WaitingTab } from '../waiting/WaitingTab.tsx'
import { NextStepCard } from './NextStepCard.tsx'


// Boards built from the chess-web fixture: plan sparring-ladder, an autopilot run on wave 3 of sprint ladder
// (T1 pending), with three PENDING entries routed to you (H1, U1, wave 2). Each case edits the files first.

const NOW = Date.UTC(2026, 9, 20, 12)
const MIN = 60_000
const PLAN = 'sparring-ladder'
const QUEUE = 'pod-docs/handoff-queue.md'
const LADDER = 'pod-docs/sprints/ladder.md'

type Files = Record<string, string>
type Edit = (files: Files) => void

const FIXTURE_QUEUE = loadFixture('chess-web')[QUEUE]!
/** The fixture's entry whose line contains `part`, as the Board carries it. */
const lineWith = (part: string) => {
  const line = FIXTURE_QUEUE.split(/\r?\n/).find((l) => l.includes(part))
  if (!line) throw new Error(`no fixture line with ${part}`)
  return line.trim()
}
const H1 = lineWith('slice: H1]` Needs your decision')
const U1 = lineWith('slice: U1]`')
const WAVE2 = lineWith('slice: wave 2]` **Look:** at 375 px')

const entry = (type: string, route: string, fields: string, body: string) => `- \`[2026-10-19 · ${type} · ${route}${fields ? ` · ${fields}` : ''}]\` ${body} **Resolution:** pending`
const HALT = entry('BLOCKED', 'orchestrator → human', `plan: ${PLAN}`, 'Gate 1: T1 is blocked, the rates file is missing.')
const T1_BLOCKED = entry('BLOCKED', 'engineer → human', 'sprint: ladder · slice: T1', "T1 can't reach the rates file.")
const T1_BLOCKED_2 = entry('BLOCKED', 'engineer → human', 'sprint: ladder · slice: T1', 'T1 needs the 2500 games.')
const TO_ORCHESTRATOR = entry('BLOCKED', 'engineer → orchestrator', 'sprint: ladder · slice: T1', 'Tool missing.')
const ANSWERED = `${entry('PENDING', 'engineer → human', 'sprint: ladder · slice: T1', 'Pick the step size.')} **Answer (human):** 50`
const UNJOINED = entry('PENDING', 'orchestrator → human', '', 'Check the npm cache.')
const HAND_BACK = entry('PENDING', 'orchestrator → human', `plan: ${PLAN}`, `plan ${PLAN} complete — final PR https://github.com/o/r/pull/80, review pass`)

const addQueue = (...lines: string[]): Edit => (f) => {
  f[QUEUE] = `${f[QUEUE]!.trimEnd()}\n${lines.join('\n')}\n`
}
/** Only these entries in the queue. */
const onlyQueue = (...lines: string[]): Edit => (f) => {
  f[QUEUE] = ['# Handoff Queue', '', ...lines, ''].join('\n')
}
/** Started with /pod:code: no autopilot line in the plan doc or the sprint doc. */
const manual: Edit = (f) => {
  for (const doc of ['pod-docs/plans/sparring-ladder.md', LADDER]) f[doc] = f[doc]!.replace(/^<!-- autopilot-run.*-->\r?\n/m, '')
}
/** T1 handed back on PR #78. */
const t1Pushed: Edit = (f) => {
  f[LADDER] = f[LADDER]!.replace('| ladder-T1 | — | pending | — |', '| ladder-T1 | #78 | pushed | medium |')
}
const t1Blocked: Edit = (f) => {
  f[LADDER] = f[LADDER]!.replace('| ladder-T1 | — | pending | — |', '| ladder-T1 | — | blocked | — |')
}

const gh = (number: number, state: PrStatus['state'], over: Partial<PrStatus> = {}): PrStatus => ({ number, state, checks: 'pass', checkedAt: NOW, ...over })
const engineer = (over: Partial<AgentRun> = {}): AgentRun => ({
  id: 'e1',
  session: 'sess-1',
  type: 'pod:engineer',
  tokens: 0,
  ended: true,
  plan: PLAN,
  sprint: 'ladder',
  slice: 'T1',
  startedAt: NOW - 60 * MIN,
  lastAt: NOW - 40 * MIN,
  ...over,
})

function chess(edits: Edit[] = [], extra: Partial<BoardRepo> = {}): BoardRepo {
  const files = loadFixture('chess-web')
  for (const e of edits) e(files)
  return withAppRuns({ id: 'chess', name: 'chess-web', path: '/c', source: 'registered', model: buildRepoModel(files), agents: [], prs: [], claims: [], ...extra })
}
const runs = (repo: BoardRepo) => listRuns({ generatedAt: NOW, gh: 'ok', repos: [repo] }, NOW)
const runOf = (repo: BoardRepo, plan = PLAN): RunSummary => {
  const r = runs(repo).find((x) => x.plan === plan)
  if (!r) throw new Error(`no run ${plan}`)
  return r
}
const steps = (repo: BoardRepo, plan = PLAN): NextSteps => defined(nextSteps(runOf(repo, plan), repo, NOW))
function defined<T>(x: T | undefined): T {
  expect(x).toBeDefined()
  return x!
}
/** Each item as `tier key`, card first. */
const order = (s: NextSteps) => [s.card, ...s.rest].map((i) => `${i.tier} ${i.key}`)
const entryKey = (line: string) => `entry:${line.trim()}`

describe('next step', () => {
  it("the page adds only chips to the model's items: a row's type chip and an answerable entry's kind chip", () => {
    const decision = entry('PENDING', 'engineer → human', 'sprint: ladder · slice: T1', 'decision: pick the step size.')
    const answeredDecision = `${entry('PENDING', 'engineer → human', 'sprint: ladder · slice: T1', 'decision: pick the board color.')} **Answer (human):** blue`
    const boards = [chess([manual, t1Pushed, addQueue(T1_BLOCKED, UNJOINED, answeredDecision, decision)], { prs: [gh(78, 'open')] }), chess(), chess([onlyQueue()])]
    const chipless = ({ kind: _kind, entry: row, ...item }: NextItem) => (row ? { ...item, entry: (({ chip: _chip, ...rest }) => rest)(row) } : item)
    for (const repo of boards) {
      const page = steps(repo)
      const core = defined(nextStepItems(runOf(repo), repo, NOW))
      expect([page.card, ...page.rest].map(chipless)).toEqual([core.card, ...core.rest])
      for (const item of [page.card, ...page.rest]) if (item.entry) expect(item.entry.chip, item.key).toBeDefined()
    }
    const page = steps(boards[0]!)
    expect([page.card, ...page.rest].find((i) => i.entry?.line === decision)?.kind).toEqual({ cls: 's-run', label: 'decision' })
    // An answered entry is not answerable: it gets no kind chip, even with a kind word.
    const answered = [page.card, ...page.rest].find((i) => i.entry?.line === answeredDecision)
    expect(answered?.tier).toBe('info')
    expect(answered?.entry?.kind).toBe('decision')
    expect(answered).not.toHaveProperty('kind')
  })

  it('blocked beats a PR', () => {
    const repo = chess([manual, t1Pushed, addQueue(T1_BLOCKED)], { prs: [gh(78, 'open')] })
    const s = steps(repo)
    expect(s.card).toEqual<NextItem>({
      key: entryKey(T1_BLOCKED),
      tier: 'blocked',
      // An engineer's BLOCKED to you: the run reads needs you (only a halt reads blocked), so the card does too.
      status: 'needs-you',
      title: "T1 can't reach the rates file.",
      detail: 'The run is stopped until you answer.',
      entry: expect.objectContaining({ line: T1_BLOCKED, route: 'engineer → human', body: "T1 can't reach the rates file.", answerable: true }),
      action: { kind: 'answer', repoId: 'chess', line: T1_BLOCKED },
    })
    // The PR comes next in rest, with its Merge action.
    expect(s.rest[0]).toEqual<NextItem>({
      key: 'pr:78',
      tier: 'merge',
      status: 'needs-you',
      title: 'Merge PR #78',
      detail: 'Wave 3 of ladder is handed back to you.',
      action: { kind: 'merge', repoId: 'chess', number: 78 },
    })
    expect(s.rest.map((i) => i.key)).toContain('pr:78')
  })

  it('tier order', () => {
    // Two BLOCKED → human, a wave PR and the final PR, the reply (merge first), and the PENDING entries.
    const repo = chess([manual, t1Pushed, addQueue(T1_BLOCKED, HAND_BACK, T1_BLOCKED_2)], { prs: [gh(78, 'open'), gh(80, 'open')] })
    expect(order(steps(repo))).toEqual([
      `blocked ${entryKey(T1_BLOCKED)}`,
      `blocked ${entryKey(T1_BLOCKED_2)}`,
      'merge pr:78',
      'merge pr:80',
      `reply reply:${PLAN}`,
      // A stop first in its tier: the hand-back; the fixture's own entries name done slices or none.
      `pending ${entryKey(HAND_BACK)}`,
      `pending ${entryKey(H1)}`,
      `pending ${entryKey(U1)}`,
      `pending ${entryKey(WAVE2)}`,
    ])

    // No BLOCKED: the first PR is the card; a reply beats a PENDING → human.
    const noBlock = chess([manual, t1Pushed], { prs: [gh(78, 'open')] })
    const s = steps(noBlock)
    expect(order(s)).toEqual(['merge pr:78', `reply reply:${PLAN}`, `pending ${entryKey(H1)}`, `pending ${entryKey(U1)}`, `pending ${entryKey(WAVE2)}`])
    expect(s.rest[0]).toMatchObject({ tier: 'reply', status: 'needs-you', title: 'Send continue', detail: 'Merge PR #78, then reply continue.' })
    expect(s.rest[0]?.action.kind).toBe('reply')
    expect(s.rest[1]).toEqual<NextItem>({
      key: entryKey(H1),
      tier: 'pending',
      status: 'needs-you',
      goesOn: true,
      title: expect.stringMatching(/^Needs your decision: recent arenas gave too few players .*…$/),
      detail: 'pod goes on with the value in use until you answer.',
      entry: expect.objectContaining({ line: H1, answerable: true }),
      action: { kind: 'answer', repoId: 'chess', line: H1 },
    })
    expect(s.rest[1]!.title.length).toBeLessThanOrEqual(80)

    // A reply beats a PENDING when there is no PR: the fixture's own entries, the wave merged.
    const merged = chess([manual, t1Pushed], { prs: [gh(78, 'merged')], agents: [engineer()] })
    expect(order(steps(merged))).toEqual([`reply reply:${PLAN}`, `pending ${entryKey(H1)}`, `pending ${entryKey(U1)}`, `pending ${entryKey(WAVE2)}`])

    // Only PENDING entries: the first in list order is the card; the Waiting count is the rest.
    const plain = steps(chess())
    expect(order(plain)).toEqual([`pending ${entryKey(H1)}`, `pending ${entryKey(U1)}`, `pending ${entryKey(WAVE2)}`])
    expect(plain.rest).toHaveLength(2)
  })

  it('only entries routed to you take the card', () => {
    // A BLOCKED between agents waits on you (listed) but is pod's to resolve: info, never the card.
    const alone = steps(chess([onlyQueue(TO_ORCHESTRATOR)]))
    expect(alone.card).toMatchObject({ tier: 'nothing', title: 'Nothing to do', action: { kind: 'none' } })
    const toOrchestrator: NextItem = {
      key: entryKey(TO_ORCHESTRATOR),
      tier: 'info',
      status: 'blocked',
      title: 'Tool missing.',
      detail: 'engineer → orchestrator',
      entry: expect.objectContaining({ line: TO_ORCHESTRATOR, answerable: false }),
      action: { kind: 'none' },
    }
    expect(alone.rest).toEqual([toOrchestrator])

    // An answered entry is info too. The model's answered reply (continue) takes the card instead.
    const s = steps(chess([onlyQueue(TO_ORCHESTRATOR, ANSWERED)]))
    expect(s.card).toMatchObject({ tier: 'reply', title: 'Send continue', detail: 'You answered 1 entry: reply continue so pod reads it.' })
    expect(s.rest).toEqual<NextItem[]>([
      toOrchestrator,
      {
        key: entryKey(ANSWERED),
        tier: 'info',
        status: 'idle',
        title: 'Pick the step size.',
        detail: 'Your answer: 50',
        entry: expect.objectContaining({ line: ANSWERED, yourAnswer: 'Your answer: 50' }),
        action: { kind: 'none' },
      },
    ])

    // Listed first, they still follow a PENDING → human, which follows the reply.
    const withAsk = chess([onlyQueue(TO_ORCHESTRATOR, ANSWERED, H1)])
    expect(order(steps(withAsk))).toEqual([`reply reply:${PLAN}`, `pending ${entryKey(H1)}`, `info ${entryKey(TO_ORCHESTRATOR)}`, `info ${entryKey(ANSWERED)}`])
    expect(order(steps(chess([onlyQueue(TO_ORCHESTRATOR, H1)])))).toEqual([`pending ${entryKey(H1)}`, `info ${entryKey(TO_ORCHESTRATOR)}`])
  })

  it('nothing to do', () => {
    // Idle run: the status from the run, its where as the detail.
    const idle = chess([onlyQueue()])
    expect(runOf(idle).state).toBe('idle')
    expect(steps(idle)).toEqual<NextSteps>({
      card: { key: 'nothing', tier: 'nothing', status: 'idle', title: 'Nothing to do', detail: 'ladder · wave 3/3', action: { kind: 'none' } },
      rest: [],
    })
    // A running run reads running; a blocked one blocked.
    const running = chess([onlyQueue()], { agents: [engineer({ ended: false, lastAt: NOW - MIN })] })
    expect(runOf(running).state).toBe('running')
    expect(steps(running).card).toMatchObject({ tier: 'nothing', status: 'running', detail: 'ladder · wave 3/3' })
    const blocked = chess([onlyQueue(), t1Blocked])
    expect(runOf(blocked).state).toBe('blocked')
    expect(steps(blocked).card).toMatchObject({ tier: 'nothing', status: 'blocked' })

    // A run with only info entries: a BLOCKED between agents is pod's to resolve, so it stays idle.
    expect(runOf(chess([onlyQueue(TO_ORCHESTRATOR)])).state).toBe('idle')
    expect(steps(chess([onlyQueue(TO_ORCHESTRATOR)])).card).toMatchObject({ tier: 'nothing', status: 'idle' })

    // An error, unsupported, or plan-less run: the empty message as the detail.
    const broken = chess([], { error: 'folder not found' })
    const brokenRun = runs(broken)[0]!
    expect(brokenRun.state).toBe('error')
    expect(nextSteps(brokenRun, broken, NOW)?.card).toEqual({
      key: 'nothing',
      tier: 'nothing',
      status: 'idle',
      title: 'Nothing to do',
      detail: emptyMessage(brokenRun, broken),
      action: { kind: 'none' },
    })
    const old: BoardRepo = { ...chess([], { hosted: [] }), model: buildRepoModel(loadFixture('speak-out')) }
    const oldRun = runs(old)[0]!
    expect(oldRun.state).toBe('unsupported')
    // Without .openaflow/ it is the start card (setup start card), and the empty message is its detail.
    expect(nextSteps(oldRun, old, NOW)?.card.detail).toBe(emptyMessage(oldRun, old))
    // A set-up repo with no readable docs (a bare .openaflow/): the start card too, so Map can run; its detail names it.
    const bare: BoardRepo = { ...chess([], { hosted: [] }), model: buildRepoModel({ '.openaflow/': '' }) }
    const bareRun = runs(bare)[0]!
    expect(bareRun.state).toBe('unsupported')
    expect(nextSteps(bareRun, bare, NOW)?.card).toMatchObject({ key: 'new-session', title: 'No active plan', detail: emptyMessage(bareRun, bare), action: { kind: 'new-session', repoId: 'chess' } })
    expect(emptyMessage(bareRun, bare)).toBe(NO_STATE)
    // An error stays the nothing card, set up or not.
    const gone: BoardRepo = { ...bare, error: 'folder not found' }
    expect(nextSteps(runs(gone)[0]!, gone, NOW)?.card).toMatchObject({ key: 'nothing', action: { kind: 'none' } })
    const row: RunSummary = { repoId: 'chess', repo: 'chess-web', where: 'no active plan', state: 'idle' }
    // A plan-less row is the place to start a session: the start card (N1), still calm.
    expect(nextSteps(row, chess(), NOW)?.card).toMatchObject({ tier: 'nothing', title: MORE_TITLE, detail: MORE_DETAIL })

    // No run, no repo, or another repo's run: nothing at all.
    expect(nextSteps(undefined, chess(), NOW)).toBeUndefined()
    expect(nextSteps(runOf(chess()), undefined, NOW)).toBeUndefined()
    expect(nextSteps({ ...runOf(chess()), repoId: 'other' }, chess(), NOW)).toBeUndefined()
  })

  it('the staging → main PR is a Merge card once the final PR merged', () => {
    // The ladder sprint done, the plan claimed; final PR #80 merged into pod-staging, staging PR #91 open into main.
    const sprintDone: Edit = (f) => {
      const doc = 'pod-docs/plans/sparring-ladder.md'
      f[doc] = f[doc]!.replace(/(\| ladder \|.*\| )active( \| — \|)/, '$1done$2')
    }
    const claims: Claim[] = [{ portBase: 3100, repoPath: '/c', plan: PLAN }]
    const final = gh(80, 'merged', { branch: PLAN, base: 'pod-staging', mergedAt: NOW - 60 * MIN })
    const staging = gh(91, 'open', { branch: 'pod-staging', base: 'main', url: 'https://github.com/o/r/pull/91' })
    const repo = chess([manual, sprintDone, onlyQueue()], { claims, prs: [final, staging] })
    expect(runOf(repo).state).toBe('needs-you')
    const s = steps(repo)
    expect(s.card).toEqual<NextItem>({
      key: 'pr:91',
      tier: 'merge',
      status: 'needs-you',
      title: 'Merge PR #91',
      detail: 'The staging → main PR waits for you.',
      action: { kind: 'merge', repoId: 'chess', number: 91 },
    })
    // A blocked entry still comes first; the staging PR waits in the rest.
    const blocked = steps(chess([manual, sprintDone, onlyQueue(HALT)], { claims, prs: [final, staging] }))
    expect(blocked.card.tier).toBe('blocked')
    expect(blocked.rest.map((i) => i.key)).toContain('pr:91')
    // Closed, or merged: nothing to merge.
    for (const pr of [gh(91, 'closed', { branch: 'pod-staging', base: 'main' }), gh(91, 'merged', { branch: 'pod-staging', base: 'main', mergedAt: NOW - MIN })]) {
      expect(order(steps(chess([manual, sprintDone, onlyQueue()], { claims, prs: [final, pr] })))).not.toContain('merge pr:91')
    }
  })

  it('autopilot', () => {
    // Not halted: the wave PR is pod's to merge, so a run with nothing else has nothing to do, running.
    const working = chess([onlyQueue(), t1Pushed], { prs: [gh(78, 'open')], agents: [engineer()] })
    expect(runOf(working).state).toBe('running')
    expect(steps(working)).toEqual<NextSteps>({
      card: { key: 'nothing', tier: 'nothing', status: 'running', title: 'Nothing to do', detail: 'ladder · wave 3/3', action: { kind: 'none' } },
      rest: [],
    })

    // Stopped: the halt is the card, the PR follows in rest, then the PENDING entries. No reply while a BLOCKED waits.
    const stopped = chess([t1Pushed, addQueue(HALT)], { prs: [gh(78, 'open')] })
    const s = steps(stopped)
    expect(s.card).toMatchObject({ key: entryKey(HALT), tier: 'blocked', status: 'blocked', action: { kind: 'answer', repoId: 'chess', line: HALT } })
    expect(order(s).slice(1)).toEqual(['merge pr:78', `pending ${entryKey(H1)}`, `pending ${entryKey(U1)}`, `pending ${entryKey(WAVE2)}`])

    // The halt answered: the PR is pod's again, and only the answered reply is left (a halted plan hides the rest).
    const answered = chess([t1Pushed, onlyQueue(`${HALT} **Answer (human):** rerun it`)], { prs: [gh(78, 'open')], agents: [engineer()] })
    expect(order(steps(answered))).toEqual([`reply reply:${PLAN}`, `info ${entryKey(`${HALT} **Answer (human):** rerun it`)}`])
    const reply = steps(answered).card
    expect(reply).toMatchObject({ status: 'running', title: 'Send continue' })
    expect(reply.action.kind === 'reply' && reply.action.panel.rows.map((r) => r.key)).toEqual(['continue'])
  })

  it('reply status', () => {
    // The final PR waiting: continue (merge first) and try.
    const final = chess([onlyQueue(HAND_BACK), manual], { prs: [gh(80, 'open')], agents: [engineer()] })
    const s = steps(final)
    expect(order(s)).toEqual(['merge pr:80', `reply reply:${PLAN}`, `pending ${entryKey(HAND_BACK)}`])
    const reply = s.rest[0]!
    expect(reply.status).toBe('needs-you')
    expect(reply.action.kind).toBe('reply')
    if (reply.action.kind !== 'reply') return
    expect(reply.action.panel.rows.map((r) => r.word)).toEqual(['continue', 'try'])
    expect(reply.title).toBe('Send continue')
    expect(s.rest[0]?.detail).toBe(reply.action.panel.rows[0]?.why)

    // The wave merged, and the chat is in another terminal: you paste the word there. The card wears the state of the run.
    const merged = chess([onlyQueue(), manual, t1Pushed], { prs: [gh(78, 'merged')], agents: [engineer()] })
    expect(steps(merged).card).toMatchObject({ key: `reply:${PLAN}`, tier: 'reply', status: runOf(merged).state, title: 'Send continue', detail: 'PR #78 merged.' })
    expect(steps(merged).card).not.toHaveProperty('step')
  })

  it('fix run and repo row', () => {
    const name = 'fix-scroll'
    const claim: Claim = { portBase: 3100, repoPath: '/c', plan: name }
    const eng = engineer({ id: 'f1', plan: undefined, sprint: undefined, slice: undefined, branch: name, startedAt: NOW - 90 * MIN, lastAt: NOW - 60 * MIN })
    const rev = engineer({ id: 'f2', plan: undefined, sprint: undefined, slice: undefined, type: 'pod:reviewer', kind: 'fix', fixes: 0, branch: name, startedAt: NOW - 50 * MIN, lastAt: NOW - 5 * MIN })
    const repo = chess([addQueue(UNJOINED)], { claims: [claim], agents: [eng, rev], prs: [gh(36, 'open', { branch: name })] })

    // The fix run: its own PR and reply, and nothing for the whole repo.
    const fix = steps(repo, name)
    expect(order(fix)).toEqual(['merge pr:36', `reply reply:${name}`])
    expect(fix.card).toMatchObject({ title: 'Merge PR #36', detail: 'The fix PR is reviewed and waits for you.', action: { kind: 'merge', repoId: 'chess', number: 36 } })

    // A /pod:task run: the same items, its PR named a task PR.
    const tname = 'task-scroll'
    const task = chess([addQueue(UNJOINED)], {
      claims: [{ ...claim, plan: tname }],
      agents: [{ ...eng, branch: tname }, { ...rev, kind: 'task', branch: tname }],
      prs: [gh(36, 'open', { branch: tname })],
    })
    const tsteps = steps(task, tname)
    expect(order(tsteps)).toEqual(['merge pr:36', `reply reply:${tname}`])
    expect(tsteps.card).toMatchObject({ title: 'Merge PR #36', detail: 'The task PR is reviewed and waits for you.', action: { kind: 'merge', repoId: 'chess', number: 36 } })
    // A /pod:task --no-review PR: no reviewer ran, so the card says the review was skipped.
    const noReview = chess([], {
      claims: [{ ...claim, plan: tname }],
      agents: [{ ...eng, branch: tname }],
      prs: [gh(36, 'open', { branch: tname, reviewSkipped: true })],
    })
    expect(steps(noReview, tname).card).toMatchObject({
      title: 'Merge PR #36',
      detail: 'The task PR skipped review (--no-review) and waits for you.',
      action: { kind: 'merge', repoId: 'chess', number: 36 },
    })
    // The same flag with a reviewer that ran: reviewed wording.
    const flaggedReviewed = chess([], {
      claims: [{ ...claim, plan: tname }],
      agents: [{ ...eng, branch: tname }, { ...rev, kind: 'task', branch: tname }],
      prs: [gh(36, 'open', { branch: tname, reviewSkipped: true })],
    })
    expect(steps(flaggedReviewed, tname).card).toMatchObject({ title: 'Merge PR #36', detail: 'The task PR is reviewed and waits for you.' })
    const tmerged = chess([], { claims: [{ ...claim, plan: tname }], agents: [{ ...eng, branch: tname }, { ...rev, kind: 'task', branch: tname }], prs: [gh(36, 'merged', { branch: tname, mergedAt: NOW - MIN })] })
    expect(steps(tmerged, tname).card).toMatchObject({ tier: 'reply', title: 'Send continue', detail: 'PR #36 merged.' })

    // The plan run never gets the fix PR, nor the fix's reply.
    expect(order(steps(repo))).toEqual([`pending ${entryKey(H1)}`, `pending ${entryKey(U1)}`, `pending ${entryKey(WAVE2)}`])

    // A repo row: only the entries that join no plan; no PR, no reply.
    const row: RunSummary = { repoId: 'chess', repo: 'chess-web', where: 'no active plan', state: 'idle' }
    const s = defined(nextSteps(row, repo, NOW))
    // It stays listed, but an entry with no plan is no row's headline.
    expect(order(s)).toEqual(['nothing new-session', `pending ${entryKey(UNJOINED)}`])
  })

  it('pending entries sort by kind: now, decision, before, other, someday', () => {
    const p = (date: string, body: string) => entry('PENDING', 'reviewer → human', `plan: ${PLAN}`, body).replace('2026-10-19', date)
    const SOMEDAY_OLD = p('2026-10-19', 'someday: trim the cache.')
    const DECISION = p('2026-10-30', 'decision: pick the port.')
    const OTHER = p('2026-10-20', 'Check the npm cache.')
    const BEFORE = p('2026-10-21', 'before hosting: add TLS.')
    const SOMEDAY_NEW = p('2026-10-22', 'someday (pod side): a field in pod.')
    const NOW_ = p('2026-10-23', 'now (product choice): the title line.')
    const DECISION_2 = p('2026-10-24', 'decision (wording): the card text.')
    const repo = chess([onlyQueue(SOMEDAY_OLD, DECISION, OTHER, BEFORE, T1_BLOCKED, SOMEDAY_NEW, NOW_, DECISION_2)])
    // The tier order stays (blocked first); inside pending, by kind, file order within a kind.
    expect(order(steps(repo))).toEqual([
      `blocked ${entryKey(T1_BLOCKED)}`,
      `pending ${entryKey(NOW_)}`,
      `pending ${entryKey(DECISION)}`,
      `pending ${entryKey(DECISION_2)}`,
      `pending ${entryKey(BEFORE)}`,
      `pending ${entryKey(OTHER)}`,
      `pending ${entryKey(SOMEDAY_OLD)}`,
      `pending ${entryKey(SOMEDAY_NEW)}`,
    ])
    // With no BLOCKED, the card is the first entry by kind, not the oldest in the file.
    const noBlock = steps(chess([onlyQueue(SOMEDAY_OLD, DECISION, NOW_)]))
    expect(noBlock.card.key).toBe(entryKey(NOW_))
    // The card's title drops the kind prefix; the kind shows as a dot and word, like the rows.
    expect(noBlock.card.title).toBe('the title line.')
    expect(noBlock.card.kind).toEqual({ cls: 's-you', label: 'now (product choice)' })
    // Answered entries are info, not pending: they stay after every pending kind (the answer brings a continue reply).
    const answered = `${SOMEDAY_OLD.replace('trim', 'cut')} **Answer (human):** later`
    expect(order(steps(chess([onlyQueue(answered, SOMEDAY_NEW)])))).toEqual([`reply reply:${PLAN}`, `pending ${entryKey(SOMEDAY_NEW)}`, `info ${entryKey(answered)}`])
  })

  it('the card shows the entry kind as a dot and word, and its title without the prefix', () => {
    const p = (type: string, body: string) => entry(type, 'reviewer → human', `plan: ${PLAN}`, body)
    const DECISION = p('PENDING', '**decision (wording):** pick the `port` label.')
    const s = steps(chess([onlyQueue(DECISION)]))
    expect(s.card).toMatchObject({ tier: 'pending', status: 'idle', title: 'pick the port label.', kind: { cls: 's-run', label: 'decision (wording)' } })
    // A BLOCKED entry to you says what the run says; its kind shows beside it.
    const BLOCKED_NOW = p('BLOCKED', 'now: the rates file is missing.')
    expect(steps(chess([onlyQueue(BLOCKED_NOW)])).card).toMatchObject({ tier: 'blocked', status: 'needs-you', title: 'the rates file is missing.', kind: { cls: 's-you', label: 'now' } })
    // No kind word: no kind on the card (a BLOCKED one already says blocked), and the whole body as title.
    const plain = steps(chess([onlyQueue(T1_BLOCKED)])).card
    expect(plain.title).toBe("T1 can't reach the rates file.")
    expect(plain).not.toHaveProperty('kind')
    // Merge, reply and nothing cards never carry a kind.
    const merge = steps(chess([manual, t1Pushed, onlyQueue()], { prs: [gh(78, 'open')] }))
    expect(merge.card.action.kind).toBe('merge')
    expect(merge.card).not.toHaveProperty('kind')
    expect(merge.rest.every((i) => i.kind === undefined)).toBe(true)
    expect(steps(chess([onlyQueue()])).card).not.toHaveProperty('kind')
  })

  it('stable keys', () => {
    // Two Boards with the same items: the same keys.
    const a = steps(chess([manual, t1Pushed, addQueue(T1_BLOCKED)], { prs: [gh(78, 'open')] }))
    const b = steps(chess([manual, t1Pushed, addQueue(T1_BLOCKED)], { prs: [gh(78, 'open')] }))
    expect(order(b)).toEqual(order(a))
    // An entry added before them doesn't move any key (unlike a row index).
    const moved = steps(chess([manual, t1Pushed, onlyQueue(TO_ORCHESTRATOR, H1, U1, WAVE2, T1_BLOCKED)], { prs: [gh(78, 'open')] }))
    for (const key of order(a).map((x) => x.split(' ')[1])) expect(order(moved).map((x) => x.split(' ')[1])).toContain(key)

    // A repeated line gets #2, then #3, in list order; every key is unique.
    const twice = steps(chess([onlyQueue(T1_BLOCKED, H1, T1_BLOCKED, T1_BLOCKED)]))
    expect(order(twice)).toEqual([
      `blocked ${entryKey(T1_BLOCKED)}`,
      `blocked ${entryKey(T1_BLOCKED)}#2`,
      `blocked ${entryKey(T1_BLOCKED)}#3`,
      `pending ${entryKey(H1)}`,
    ])
    expect(twice.card.title).toBe("T1 can't reach the rates file.")
  })
})

describe('merge warnings', () => {
  const COMPLETE = entry('PENDING', 'orchestrator → human', `plan: ${PLAN}`, `plan ${PLAN} complete — final PR https://github.com/o/r/pull/80, review still failing, 0 open entries`)
  const DOOR = entry('PENDING', 'orchestrator → human', `plan: ${PLAN}`, 'one-way door in PR #78 — drops the rates table, undo: restore the dump')
  const report: Edit = (f) => {
    f[`pod-docs/reports/${PLAN}.html`] = ''
  }
  const markup = (repo: BoardRepo) => {
    const run = runs(repo).find((r) => r.plan === PLAN)!
    return renderToStaticMarkup(createElement(NextStepCard, { repo, run, card: steps(repo).card }))
  }

  it('merge is not the main button when the final review still fails, with and without a report', () => {
    const bare = chess([manual, onlyQueue(COMPLETE)], { prs: [gh(80, 'open')] })
    expect(cardButtons(steps(bare).card, false)).toEqual([{ kind: 'merge', primary: false }])
    const withReport = chess([manual, report, onlyQueue(COMPLETE)], { prs: [gh(80, 'open')] })
    expect(cardButtons(steps(withReport).card, false)).toMatchObject([
      { kind: 'report', primary: true },
      { kind: 'merge', primary: false },
    ])
    // review pass: Merge is the main button, as before.
    const pass = chess([manual, report, onlyQueue(COMPLETE.replace('still failing', 'pass'))], { prs: [gh(80, 'open')] })
    expect(cardButtons(steps(pass).card, false)).toMatchObject([
      { kind: 'merge', primary: true },
      { kind: 'report', primary: false },
    ])
  })

  it('each warning is its own line on the card', () => {
    const repo = chess([manual, t1Pushed, onlyQueue(DOOR)], { prs: [gh(78, 'open', { checks: 'fail' })] })
    const html = markup(repo)
    expect(elementsIn(html, 'li').map((li) => li.text)).toEqual(['One-way door: drops the rates table, undo: restore the dump.', 'A check failed.'])
    expect(markup(chess([manual, t1Pushed, onlyQueue()], { prs: [gh(78, 'open')] }))).not.toContain('next-warnings')
  })

  it('a PR under a BLOCKED card keeps its warnings in its Waiting row', () => {
    const repo = chess([t1Pushed, onlyQueue(HALT, DOOR)], { prs: [gh(78, 'open', { checks: 'fail' })] })
    const s = steps(repo)
    expect(s.card.tier).toBe('blocked')
    const row = s.rest.find((i) => i.key === 'pr:78')
    expect(row?.detail).toMatch(/One-way door: drops the rates table, undo: restore the dump\. A check failed\.$/)
  })
})

// Hosted sessions (terminal-tab N1): the start card on a repo row, the waiting card, and a hosted run's reply.
describe('hosted sessions', () => {
  const session = (over: Partial<HostedSession> = {}): HostedSession => ({
    marker: 'mark-1',
    sessionId: 'sess-x',
    liveSession: 'sess-x',
    sessions: ['sess-x'],
    skill: 'plan',
    startedAt: NOW - 2 * MIN,
    state: 'live',
    hooked: true,
    prompted: true,
    ...over,
  })
  /** A repo with pod docs and no plan: its one row is the repo row. */
  const bare = (extra: Partial<BoardRepo> = {}): BoardRepo => ({
    id: 'notes',
    name: 'notes-app',
    path: '/n',
    source: 'registered',
    model: buildRepoModel({ 'pod-docs/README.md': '# pod docs\n\npod docs: 2\n', 'pod-docs/handoff-queue.md': '' }),
    agents: [],
    prs: [],
    claims: [],
    ...extra,
  })
  const repoRow = (repo: BoardRepo) => {
    const row = runs(repo).find((r) => r.plan === undefined)
    if (!row) throw new Error('no repo row')
    return row
  }
  const rowSteps = (repo: BoardRepo, now = NOW) => defined(nextSteps(repoRow(repo), repo, now))

  it('start card', () => {
    // No session: the start card, calm, with the New session action.
    const none = bare()
    expect(rowSteps(none).card).toEqual<NextItem>({
      key: 'new-session',
      tier: 'nothing',
      status: 'idle',
      title: START_TITLE,
      detail: START_DETAIL,
      action: { kind: 'new-session', repoId: 'notes' },
    })
    expect(START_TITLE).toBe('No active plan')
    // An empty repo row says why a run you know of isn't there.
    expect(START_DETAIL).toMatch(/OpenAFlow.*another terminal/)
    // Ended or stopped: you can start another.
    for (const state of ['ended', 'stopped'] as const) {
      expect(rowSteps(bare({ hosted: [session({ state })] })).card.action, state).toEqual({ kind: 'new-session', repoId: 'notes' })
    }
    // Starting or live (hooked, so not waiting): no start card, the running card.
    for (const state of ['starting', 'live'] as const) {
      const card = rowSteps(bare({ hosted: [session({ state, startedAt: NOW })] })).card
      expect(card.action.kind, state).toBe('open-terminal')
      expect(card.tier).toBe('nothing')
    }
    // An old ended session beside a live one: the live one is shown, so no start card.
    const both = bare({ hosted: [session({ marker: 'm0', state: 'ended', startedAt: NOW - 9 * MIN }), session()] })
    expect(rowSteps(both).card.key).toBe('running:mark-1')
    // An error repo never offers one (an unsupported one: setup start card).
    const broken = bare({ error: 'folder not found' })
    expect(nextSteps(runs(broken)[0]!, broken, NOW)?.card.action.kind).toBe('none')
    // A plan run never gets it.
    expect(steps(chess([onlyQueue()])).card.action.kind).toBe('none')
    // A real stop that joins no plan keeps the repo row's card.
    const halted = bare({ model: buildRepoModel({ 'pod-docs/README.md': '# pod docs\n\npod docs: 2\n', 'pod-docs/handoff-queue.md': `${UNJOINED.replace('PENDING', 'BLOCKED')}\n` }) })
    expect(rowSteps(halted).card.tier).toBe('blocked')

    // The desktop app links to the New session page; the browser build says to open the desktop app.
    const card = rowSteps(none).card
    expect(cardTerminal(card, true)).toEqual({ detail: START_DETAIL, newSession: newSessionHash('notes'), openTerminal: false })
    // The browser says it too, then where to start one.
    expect(cardTerminal(card, false)).toEqual({ detail: `${ONLY_APP_RUNS} ${DESKTOP_START}`, openTerminal: false })
    expect(DESKTOP_START).toBe('Open the desktop app to start a session.')
  })

  it('setup start card', () => {
    const noOpenaflow = 'This repo has no workflow yet. Set it up to use the app\'s claude-pod.'
    // No docs at all, no .openaflow/: unsupported, yet the start card, with the set-up line as its detail.
    const empty = bare({ model: buildRepoModel({}) })
    const emptyRun = runs(empty)[0]!
    expect(emptyRun.state).toBe('unsupported')
    expect(nextSteps(emptyRun, empty, NOW)?.card).toEqual<NextItem>({
      key: 'new-session',
      tier: 'nothing',
      status: 'idle',
      title: START_TITLE,
      detail: noOpenaflow,
      action: { kind: 'new-session', repoId: 'notes' },
    })
    expect(cannotStart(empty)).toBeUndefined()
    // The card keeps that line over the link in the desktop app; the browser adds the desktop note.
    const card = nextSteps(emptyRun, empty, NOW)!.card
    expect(cardTerminal(card, true)).toEqual({ detail: noOpenaflow, newSession: newSessionHash('notes'), openTerminal: false })
    expect(cardTerminal(card, false)).toEqual({ detail: noOpenaflow, openTerminal: false, note: DESKTOP_START })
    // Older pod docs, no .openaflow/: the start card too, its detail the version message.
    const old: BoardRepo = { ...bare(), model: buildRepoModel(loadFixture('speak-out')) }
    const oldRun = runs(old)[0]!
    expect(oldRun.state).toBe('unsupported')
    expect(nextSteps(oldRun, old, NOW)?.card).toMatchObject({ action: { kind: 'new-session' }, detail: emptyMessage(oldRun, old) })
    expect(cannotStart(old)).toBeUndefined()
    // pod-docs v2, no .openaflow/: the start card as today, and a start on the page.
    expect(rowSteps(bare()).card).toMatchObject({ action: { kind: 'new-session' }, detail: START_DETAIL })
    expect(cannotStart(bare())).toBeUndefined()
    // A set-up repo with readable state: the start card and the page.
    const setUp = bare({ model: buildRepoModel({ '.openaflow/': '', '.openaflow/workflows/claude-pod/': '', '.openaflow/workflows/claude-pod/state/README.md': '# pod docs\n\npod docs: 2\n' }) })
    expect(rowSteps(setUp).card).toMatchObject({ action: { kind: 'new-session' }, detail: START_DETAIL })
    expect(cannotStart(setUp)).toBeUndefined()
    // A set-up repo with no docs in its state: the start card and the page, so Map can write them; the detail names it.
    const unread = bare({ model: buildRepoModel({ '.openaflow/': '', '.openaflow/workflows/claude-pod/': '' }) })
    const unreadRun = runs(unread)[0]!
    expect(unreadRun.state).toBe('unsupported')
    expect(nextSteps(unreadRun, unread, NOW)?.card).toMatchObject({ action: { kind: 'new-session' }, detail: NO_STATE })
    expect(cannotStart(unread)).toBeUndefined()
    // A set-up repo whose docs are newer than the app reads: no start card and no start on the page, since the app's pod is older.
    const newer = bare({ model: buildRepoModel({ '.openaflow/': '', '.openaflow/workflows/claude-pod/': '', '.openaflow/workflows/claude-pod/state/README.md': '# pod docs\n\npod docs: 3\n' }) })
    expect(nextSteps(runs(newer)[0]!, newer, NOW)?.card).toMatchObject({ action: { kind: 'none' }, detail: emptyMessage(runs(newer)[0]!, newer) })
    expect(cannotStart(newer)).toBeDefined()
    // An older version: init updates them, so both.
    const older = bare({ model: buildRepoModel({ '.openaflow/': '', '.openaflow/workflows/claude-pod/': '', '.openaflow/workflows/claude-pod/state/README.md': '# pod docs\n\npod docs: 1\n' }) })
    expect(nextSteps(runs(older)[0]!, older, NOW)?.card.action.kind).toBe('new-session')
    expect(cannotStart(older)).toBeUndefined()
    // An error repo: neither, with or without .openaflow/.
    const broken = bare({ model: buildRepoModel({}), error: 'folder not found' })
    expect(nextSteps(runs(broken)[0]!, broken, NOW)?.card.action.kind).toBe('none')
    expect(cannotStart(broken)).toBeDefined()
    // Its runs with no plan still show, and never give the reason.
    const talked = { ...broken, hosted: [session()], saved: [{ id: '3c1f0e52-8f1d-4a55-9b0e-1d2c3b4a5f60', kind: 'talk' as const, startedAt: 1, sessions: [session().marker] }] }
    expect(cannotStart(talked)).toBe(cannotStart(broken))
    // A live session in a no-docs repo: the running card, not a second start.
    const live = bare({ model: buildRepoModel({}), hosted: [session({ hooked: true })] })
    expect(rowSteps(live).card.action.kind).toBe('open-terminal')
  })

  it('waiting card', () => {
    // Live with no SessionStart line 10 s after its start: Claude may wait for you in the terminal.
    const waiting = bare({ hosted: [session({ hooked: false, startedAt: NOW - WAITING_AFTER_MS })] })
    const s = rowSteps(waiting)
    expect(s.card).toEqual<NextItem>({
      key: 'waiting:mark-1',
      tier: 'pending',
      status: 'needs-you',
      goesOn: true,
      title: SILENT_TITLE,
      detail: SILENT_DETAIL,
      action: { kind: 'open-terminal', marker: 'mark-1' },
    })
    // The app can't tell a question from a slow start, so the card claims neither.
    expect(SILENT_TITLE).toBe('Claude may wait for you in the terminal')
    expect(SILENT_DETAIL).toMatch(/hasn't started yet\. It may ask/)
    // One second earlier it is still live: the running card.
    expect(rowSteps(waiting, NOW - 1000).card.key).toBe('running:mark-1')
    // On the plan run the session joins (its agent holds the session), the same card.
    const joined = chess([onlyQueue()], { agents: [engineer({ session: 'sess-x' })], hosted: [session({ hooked: false })] })
    expect(steps(joined).card).toMatchObject({ key: 'waiting:mark-1', tier: 'pending', action: { kind: 'open-terminal' } })
    // A real stop outranks it; the card goes to the rest.
    const blocked = chess([onlyQueue(T1_BLOCKED)], { agents: [engineer({ session: 'sess-x' })], hosted: [session({ hooked: false })] })
    expect(order(steps(blocked))).toEqual([`blocked ${entryKey(T1_BLOCKED)}`, 'pending waiting:mark-1'])
    // Open terminal in the desktop app; the desktop note in the browser.
    expect(cardTerminal(s.card, true)).toEqual({ detail: SILENT_DETAIL, openTerminal: true })
    expect(cardTerminal(s.card, false)).toEqual({ detail: SILENT_DETAIL, openTerminal: false, note: DESKTOP_TERMINAL })
    expect(DESKTOP_TERMINAL).toBe('Open the desktop app to use the terminal.')
  })

  it('running card', () => {
    // A starting or live session on the repo row: it runs in the terminal, with the run's status (the sidebar's Running).
    for (const state of ['starting', 'live'] as const) {
      const s = rowSteps(bare({ hosted: [session({ state, startedAt: NOW, hooked: state === 'live', prompted: false })] }))
      expect(s.card, state).toEqual({
        key: 'running:mark-1',
        tier: 'nothing',
        status: 'running',
        title: 'A session runs in this repo\'s terminal',
        detail: 'It started with `/pod:plan`.',
        action: { kind: 'open-terminal', marker: 'mark-1' },
      })
      expect(s.rest).toEqual([])
    }
    // The start line went to you to type and you haven't yet: no "It started with", the card's Type line says what to do.
    const toType = rowSteps(bare({ hosted: [session({ typeYourself: true, prompted: false })] })).card
    expect(toType.key).toBe('running:mark-1')
    expect(toType.detail).toBeUndefined()
    expect(rowSteps(bare({ hosted: [session({ typeYourself: true, prompted: true })] })).card.detail).toBe('It started with `/pod:plan`.')
    // Each skill names its command; a plain session has none.
    const detail = (skill: HostedSession['skill']) => rowSteps(bare({ hosted: [session({ skill })] })).card.detail
    expect(detail('ship')).toBe('It started with `/pod:ship`.')
    expect(detail('task')).toBe('It started with `/pod:task`.')
    expect(detail('research')).toBe('It started with `/pod:research`.')
    expect(detail('idea')).toBe('It started with `/pod:idea`.')
    // A talk can have a text of the user's, so the card doesn't say how it started.
    expect(detail('plain')).toBeUndefined()
    // Open terminal in the desktop app; the desktop note and no button in the browser.
    const card = rowSteps(bare({ hosted: [session()] })).card
    expect(cardTerminal(card, true)).toEqual({ detail: 'It started with `/pod:plan`.', openTerminal: true })
    expect(cardTerminal(card, false)).toEqual({ detail: 'It started with `/pod:plan`.', openTerminal: false, note: DESKTOP_TERMINAL })
    // Ten seconds live with no SessionStart: the waiting card takes over.
    expect(rowSteps(bare({ hosted: [session({ hooked: false, startedAt: NOW - WAITING_AFTER_MS })] })).card.key).toBe('waiting:mark-1')
    // A real stop on the repo row outranks it.
    const halted = bare({
      model: buildRepoModel({ 'pod-docs/README.md': '# pod docs\n\npod docs: 2\n', 'pod-docs/handoff-queue.md': `${UNJOINED.replace('PENDING', 'BLOCKED')}\n` }),
      hosted: [session()],
    })
    expect(rowSteps(halted).card.tier).toBe('blocked')
    // An unreadable repo keeps its error, a session or not, as the sidebar does.
    const broken = bare({ error: 'folder not found', hosted: [session()] })
    expect(nextSteps(runs(broken)[0]!, broken, NOW)?.card).toMatchObject({ key: 'nothing', detail: emptyMessage(runs(broken)[0]!, broken) })
    // A plan run with a live session it joins keeps its own card.
    const joined = chess([onlyQueue()], { agents: [engineer({ session: 'sess-x' })], hosted: [session()] })
    expect(steps(joined).card).toMatchObject({ key: 'unsure', action: { kind: 'open-terminal' } })
  })

  // Wave PR #78 merged, the engineer's session sess-1: pod waits for a continue the board could send.
  const merged = (hosted?: HostedSession[]) => chess([onlyQueue(), manual, t1Pushed], { prs: [gh(78, 'merged')], agents: [engineer()], ...(hosted ? { hosted } : {}) })
  /** What to do comes after the merge that it follows. */
  const TYPE_IT = 'PR #78 merged. Open the terminal and type `continue`.'
  const held = (over: Partial<HostedSession> = {}) => session({ sessionId: 'sess-1', liveSession: 'sess-1', sessions: ['sess-1'], ...over })

  it('hosted reply', () => {
    // An outside run keeps its panel.
    const outside = steps(merged()).card
    expect(outside).toMatchObject({ tier: 'reply', title: 'Send continue' })
    expect(outside.action.kind === 'reply' && outside.action.panel.hosted).toBeUndefined()
    expect(cardTerminal(outside, true)).toEqual({ openTerminal: false })

    // A hosted run whose session says nothing yet: the same title, and Open terminal with the word to type.
    for (const over of [{ state: 'live' as const }, { state: 'starting' as const }, { state: 'live' as const, hooked: false }]) {
      const card = steps(merged([held(over)])).card
      expect(card, JSON.stringify(over)).toMatchObject({ key: `reply:${PLAN}`, tier: 'reply', title: 'Send continue', detail: TYPE_IT })
      if (card.action.kind !== 'reply') throw new Error('not a reply')
      expect(card.action.panel.hosted).toEqual({ marker: 'mark-1', word: 'continue', stopped: false })
      // No `claude --resume` to copy: the session lives in the app's terminal.
      expect(card.action.panel.session).toBeUndefined()
      expect(cardTerminal(card, true)).toEqual({ detail: TYPE_IT, openTerminal: true })
      expect(cardTerminal(card, false)).toEqual({ detail: TYPE_IT, openTerminal: false, note: DESKTOP_TERMINAL })
    }
    // A session held under a later id (after /clear) is hosted too.
    const cleared = steps(merged([session({ sessionId: 'sess-0', liveSession: 'sess-1', sessions: ['sess-0', 'sess-1'] })])).card
    expect(cleared.detail).toBe(TYPE_IT)
    // The detail's word shows as code.
    expect(codeParts('Open the terminal and type `continue`.')).toEqual([
      { code: false, text: 'Open the terminal and type ' },
      { code: true, text: 'continue' },
      { code: false, text: '.' },
    ])
    expect(codeParts('no code')).toEqual([{ code: false, text: 'no code' }])
  })

  it('stopped hosted reply', () => {
    const CANT_RESUME = `PR #78 merged. This run's terminal has stopped. Resume can't start it again: the Terminal tab says why. To go on, press New session and enter \`/pod:code ${PLAN}\`.`
    for (const over of [{ state: 'ended' as const, exitCode: 0 }, { state: 'stopped' as const, stopReason: 'app closed' as const }, { state: 'stopped' as const, stopReason: 'terminals restarted' as const }]) {
      const card = steps(merged([held(over)])).card
      expect(card.detail, JSON.stringify(over)).toBe(CANT_RESUME)
      if (card.action.kind !== 'reply') throw new Error('not a reply')
      expect(card.action.panel.hosted).toEqual({ marker: 'mark-1', word: 'continue', stopped: true })
      expect(cardTerminal(card, true)).toMatchObject({ openTerminal: true })
    }

    // Resume works (`resume` is ok): it is the step, before the word.
    const resumable = steps(merged([held({ state: 'ended', exitCode: 0, resume: 'ok' })])).card
    expect(resumable.detail).toBe("PR #78 merged. This run's terminal has stopped. Resume it, then send `continue`.")
    if (resumable.action.kind !== 'reply') throw new Error('not a reply')
    expect(resumable.action.panel.hosted).toEqual({ marker: 'mark-1', word: 'continue', stopped: true, resumable: true })
    expect(cardTerminal(resumable, true)).toMatchObject({ openTerminal: true, detail: resumable.detail, step: { kind: 'resume', marker: 'mark-1', word: 'continue' } })
    const stopped = steps(merged([held({ state: 'stopped', stopReason: 'app closed', resume: 'ok' })])).card
    expect(stopped.detail).toBe("PR #78 merged. This run's terminal has stopped. Resume it, then send `continue`.")
    // Any other answer names a new session. Dismiss would take the run off the board.
    for (const resume of ['no folder', 'no conversation', 'in use'] as const) {
      const card = steps(merged([held({ state: 'ended', exitCode: 0, resume })])).card
      expect(card.detail, resume).toBe(CANT_RESUME)
      expect(card.action.kind === 'reply' && card.action.panel.hosted).toEqual({ marker: 'mark-1', word: 'continue', stopped: true })
    }
    // A session still open never says to resume, whatever `resume` holds.
    const open = steps(merged([held({ state: 'live', resume: 'ok' })])).card
    expect(open.detail).toBe('PR #78 merged. Open the terminal and type `continue`.')
  })
})

// Sprint card-actions: the button that moves a stopped run on, wherever its item shows.
describe('the button that moves the run on', () => {
  const at = NOW - 5 * MIN
  const done = { turn: { state: 'ended' as const, why: 'done' as const, at } }
  const control = { state: STEP_IDLE, press: () => {}, openSettings: () => {} }
  const merged = { prs: [gh(78, 'merged')] }
  const base = (edits: Edit[], extra: Partial<BoardRepo> = {}) => ({ ...chess(edits, extra), hosted: undefined })
  const fresh: Edit = (f) => {
    for (const [name, text] of Object.entries(f)) if (name.startsWith('pod-docs/plans/')) f[name] = text.replace(/\| (done|active|merged) \|/g, '| planned |')
    for (const name of Object.keys(f)) if (name.startsWith('pod-docs/sprints/')) delete f[name]
  }
  const cases: [string, BoardRepo][] = [
    ['Continue', withAppSession(base([manual, onlyQueue(), t1Pushed], merged), PLAN, done)],
    ['Go', withAppSession(base([manual, onlyQueue(), fresh]), PLAN, done)],
    ['Resume autopilot', withAppSession(base([onlyQueue()]), PLAN, done)],
    ['Resume', withAppSession(base([onlyQueue()]), PLAN, { ...done, state: 'ended', resume: 'ok' })],
  ]
  /** The item's markup on the card, and as a row of the Waiting tab; `terminals`: in the desktop app. */
  const draw = (repo: BoardRepo, terminals: boolean) => {
    const page = globalThis as { window?: unknown }
    const { card } = steps(repo)
    const run = runOf(repo)
    if (terminals) page.window = { openaflow: { connectTerminals: async () => {} } }
    try {
      return {
        card: renderToStaticMarkup(createElement(NextStepCard, { repo, run, card, control })),
        row: renderToStaticMarkup(createElement(WaitingTab, { repo, run, items: [card], control })),
      }
    } finally {
      delete page.window
    }
  }

  it.each(cases)('%s, then Open terminal: main on the card, not in the Waiting tab', (name, repo) => {
    const { card, row } = draw(repo, true)
    expect(buttonsIn(card).map((b) => b.name)).toEqual([name, 'Open terminal'])
    expect(primaryIn(card)).toEqual([name])
    expect(buttonsIn(row).map((b) => b.name)).toEqual([name, 'Open terminal'])
    expect(primaryIn(row)).toEqual([])
  })

  it.each(cases)('%s: the browser build gives the note, and no button', (_name, repo) => {
    for (const html of Object.values(draw(repo, false))) {
      expect(buttonsIn(html)).toEqual([])
      expect(html).toContain(DESKTOP_TERMINAL)
    }
  })

  it('a send that went wrong has Open terminal alone', () => {
    const repo = { ...cases[0]![1], sendTrouble: [{ run: PLAN, marker: `mark-${PLAN}`, at, word: 'continue' as const, outcome: 'left' as const }] }
    const { card, row } = draw(repo, true)
    for (const html of [card, row]) expect(buttonsIn(html).map((b) => b.name)).toEqual(['Open terminal'])
    expect(card).toContain('Auto-continue is off for this run.')
  })
})

describe('a finished run', () => {
  const URL = 'https://github.com/o/r/pull/80'
  const card = (over: Partial<Extract<NextItem['action'], { kind: 'finished' }>> = {}): NextItem => ({
    key: 'finished:a',
    tier: 'nothing',
    status: 'finished',
    title: 'Finished',
    left: ['the local branch x'],
    action: { kind: 'finished', repoId: 'chess', pr: { number: 80, url: URL }, ...over },
  })

  it('starts another, opens the PR, and opens the terminal while Claude asks', () => {
    const kinds = (item: NextItem, terminals = true) => cardButtons(item, terminals).map((b) => `${b.kind}${b.primary ? ' primary' : ''}`)
    expect(kinds(card())).toEqual(['start-another primary', 'pr'])
    expect(kinds(card({ terminal: 'm' }))).toEqual(['open-terminal primary', 'start-another', 'pr'])
    // No link: gh was silent, or it isn't one to open.
    for (const pr of [{ number: 80 }, { number: 80, url: 'javascript:alert(1)' }]) expect(kinds(card({ pr }))).toEqual(['start-another primary'])
    // The browser version can't start or show a session.
    expect(kinds(card({ terminal: 'm' }), false)).toEqual(['pr'])

    vi.stubGlobal('window', { openaflow: { connectTerminals: async () => {} } })
    try {
      const repo = chess()
      const draw = (item: NextItem) => renderToStaticMarkup(createElement(NextStepCard, { repo, run: listRuns({ generatedAt: NOW, gh: 'ok', repos: [repo] }, NOW)[0]!, card: item }))
      const html = draw(card())
      const links = (text: string) => elementsIn(text, 'a').map((a) => [a.text, a.attrs['href']])
      expect(links(html)).toEqual([['Start another', '#new/chess'], ['Open PR', URL]])
      // With several PRs, each has a button of its own.
      const second = URL.replace('80', '81')
      expect(links(draw(card({ prs: [{ number: 80, url: URL }, { number: 81, url: second }] })))).toEqual([['Start another', '#new/chess'], ['Open PR #80', URL], ['Open PR #81', second]])
      expect(html).toContain('the local branch x')
    } finally {
      vi.unstubAllGlobals()
    }
  })
})

// Sprint file-viewer §10: a finished plan's card opens its report.
describe('open report', () => {
  const REPORT = `#/chess/${PLAN}/file/reports%2F${PLAN}.html`
  const withReport: Edit = (f) => {
    f[`pod-docs/reports/${PLAN}.html`] = ''
  }
  const DONE = entry('PENDING', 'orchestrator → human', `plan: ${PLAN}`, `plan ${PLAN} complete — final PR https://github.com/o/r/pull/80, review pass`)
  // The final PR merged and an engineer works on, so no Merge and no reply hides the hand-back.
  const goneOn = { prs: [gh(80, 'merged')], agents: [engineer({ ended: false, lastAt: NOW })] }
  const noReport = ({ report: _report, ...card }: NextItem): NextItem => card
  const labels = (card: NextItem, terminals = true) => cardButtons(card, terminals).map((b) => `${b.kind}${b.primary ? ' primary' : ''}`)

  it('open report buttons', () => {
    // The web item keeps the model's report on the card, and never on the rest.
    const done = steps(chess([manual, withReport, onlyQueue(DONE, T1_BLOCKED)]))
    expect(done.card).toMatchObject({ tier: 'blocked', report: REPORT })
    expect(done.rest.filter((i) => 'report' in i)).toEqual([])
    const handBack = steps(chess([manual, withReport, onlyQueue(DONE)], goneOn)).card
    expect(handBack).toMatchObject({ title: 'The plan is done', detail: 'Read what it built.', report: REPORT, action: { kind: 'answer' } })

    // The hand-back card: Open report first, primary; Answer after it, not primary.
    expect(labels(handBack)).toEqual(['report primary', 'answer'])
    expect(cardButtons(handBack, true)[0]).toMatchObject({ kind: 'report', href: REPORT })
    // Any other card: its own button stays primary, and Open report follows, not primary.
    expect(labels(done.card)).toEqual(['answer primary', 'report'])
    const merge = steps(chess([manual, withReport, onlyQueue(entry('PENDING', 'orchestrator → human', `plan: ${PLAN}`, `plan ${PLAN} complete — final PR https://github.com/o/r/pull/80, review pass`))], { prs: [gh(80, 'open')] })).card
    expect(merge).toMatchObject({ key: 'pr:80', report: REPORT })
    expect(labels(merge)).toEqual(['merge primary', 'report'])
    // Open terminal (the waiting card) in the desktop app; the browser shows its note, so Open report is alone.
    const waiting: NextItem = { key: 'waiting:m', tier: 'pending', status: 'needs-you', goesOn: true, title: WAITING_TITLE, action: { kind: 'open-terminal', marker: 'm' }, report: REPORT }
    expect(labels(waiting)).toEqual(['open-terminal primary', 'report'])
    expect(labels(waiting, false)).toEqual(['report'])
    // A reply's own buttons are its panel's rows, and the calm card has none: Open report alone.
    const reply = steps(chess([manual, withReport, onlyQueue(`${DONE} **Answer (human):** thanks`)], { prs: [gh(80, 'merged')], agents: [engineer()] })).card
    expect(reply).toMatchObject({ tier: 'reply', report: REPORT })
    expect(labels(reply)).toEqual(['report'])
    const calm = steps(chess([manual, withReport, onlyQueue(`${DONE} **Answer (human):** thanks`)], goneOn)).card
    expect(calm).toMatchObject({ tier: 'nothing', report: REPORT })
    expect(labels(calm)).toEqual(['report'])

    // The card draws that order: the link to the report, with the document icon, then Answer; Merge, then the link;
    // a reply's panel, then the link.
    const html = (repo: BoardRepo, card: NextItem) => renderToStaticMarkup(createElement(NextStepCard, { repo, run: runOf(repo), card }))
    const reportLink = (page: string) => elementsIn(page, 'a').find((l) => l.text === 'Open report')!
    const handBackHtml = html(chess([manual, withReport, onlyQueue(DONE)], goneOn), handBack)
    // A link, not a button, with the document icon first; it is the one primary part on the hand-back card.
    expect(reportLink(handBackHtml).attrs['href']).toBe(REPORT)
    expect(reportLink(handBackHtml).html).toMatch(/^<svg[^>]*data-icon="inline-start"/)
    expect(primaryIn(handBackHtml)).toEqual(['Open report'])
    // Its PR merged, so Close is there too.
    expect(buttonsIn(handBackHtml).map((b) => b.name)).toEqual(['Answer', 'Close'])
    expect(handBackHtml.indexOf('Open report')).toBeLessThan(handBackHtml.indexOf('>Answer<'))
    const mergeHtml = html(chess([manual, withReport], { prs: [gh(80, 'open')] }), merge)
    expect(reportLink(mergeHtml).attrs['href']).toBe(REPORT)
    // The outline link keeps its own border color (not the base's transparent one) and drops the page's underline.
    const outline = reportLink(mergeHtml).attrs['class']!.split(/\s+/)
    expect(outline).toContain('border-line')
    expect(outline).not.toContain('border-transparent')
    expect(outline).toContain('no-underline')
    expect(primaryIn(mergeHtml)).toEqual(['Merge'])
    expect(mergeHtml.indexOf('>Merge<')).toBeLessThan(mergeHtml.indexOf('Open report'))
    const replyHtml = html(chess([manual, withReport], { agents: [engineer()] }), reply)
    expect(replyHtml.indexOf('Open report')).toBeGreaterThan(replyHtml.lastIndexOf('reply-panel'))
    expect(reportLink(replyHtml).attrs['href']).toBe(REPORT)
    // No card has two primary parts.
    for (const page of [handBackHtml, mergeHtml, replyHtml]) expect(primaryIn(page).length).toBeLessThanOrEqual(1)

    // No report: the buttons are today's, each primary at full size.
    const plain = steps(chess([manual, onlyQueue(DONE, T1_BLOCKED)])).card
    expect(plain).not.toHaveProperty('report')
    expect(labels(plain)).toEqual(['answer primary'])
    expect(labels(steps(chess([manual, onlyQueue(DONE)], goneOn)).card)).toEqual(['answer primary'])
    expect(labels(noReport(merge))).toEqual(['merge primary'])
    expect(labels(noReport(waiting))).toEqual(['open-terminal primary'])
    expect(labels(noReport(reply))).toEqual([])
  })
})
