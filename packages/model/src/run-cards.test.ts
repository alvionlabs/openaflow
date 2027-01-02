import { describe, expect, it } from 'vitest'
import { withAppSession } from '../test/load-fixture.ts'
import type { AgentRun, BoardRepo, HostedSession, PrStatus, SavedRun } from './board.ts'
import { nextStepItems } from './next-steps.ts'
import { planState } from './pipeline.ts'
import { runCards } from './run-cards.ts'
import { buildRepoModel, type RepoFiles } from './run-model.ts'
import { listRows, type RunSummary } from './runs.ts'
import { runReplies } from './replies.ts'
import { runStep } from './send.ts'
import { currentCard, slotParts, type CardFlow, type FlowCard } from './steps.ts'
import { waitingPrs } from './waiting-prs.ts'

// Every snapshot is built inline: test/no-io.test.ts scans this folder, so no file reads here.

const NOW = Date.UTC(2026, 9, 30, 12)
const MIN = 60_000
const PR_URL = 'https://github.com/o/r/pull/80'

/** One row of a sprint's board: code, wave, status, and PR. Its title is `Title <code>`. */
type Row = [code: string, wave: number, status: string, pr?: string]
type Sprint = { status: 'planned' | 'active' | 'done'; rows?: Row[] }
type Docs = { sprints?: Record<string, Sprint>; look?: string; autopilot?: boolean; queue?: string[]; research?: string[]; decisions?: string; isArchived?: true }

const STAMP = '<!-- autopilot-run: started=2026-10-18T10:00:00Z sprints=1 waves=2 -->'
const STAGING = '# Decisions\n\n## 2026-10-18 — merge target: staging\n\nDecision: merges land on `pod-staging`; the human moves them to `main`.\n'
const BUILDING: Record<string, Sprint> = { one: { status: 'active', rows: [['A1', 1, 'merged', '#5'], ['B1', 2, 'pending']] } }
const BUILT: Record<string, Sprint> = { one: { status: 'done', rows: [['A1', 1, 'merged', '#5'], ['B1', 2, 'merged', '#6']] } }

function modelOf({ sprints = BUILDING, look, autopilot, queue = [], research = [], decisions, isArchived }: Docs) {
  const stamp = autopilot ? [STAMP] : []
  const files: RepoFiles = {
    'pod-docs/README.md': '# pod docs\n\npod docs: 2\n',
    [`pod-docs/plans/${isArchived ? 'archive/' : ''}alpha.md`]: [
      '# Plan: Alpha', '', `_Generated: 2026-10-18 · Status: ${isArchived ? 'archived' : 'active'}_`, ...stamp, '',
      '## Sprint sequence', '', '| Sprint | Goal | Status | Depends on |', '|--------|------|--------|------------|',
      ...Object.entries(sprints).map(([slug, s]) => `| ${slug} | goal | ${s.status} | — |`), '',
      ...(look === undefined ? [] : ['## Look', look, '']), '## Key decisions', '',
    ].join('\n'),
    'pod-docs/handoff-queue.md': ['# Handoff Queue', '', ...queue.map((e) => `- ${e}`), ''].join('\n'),
  }
  for (const [slug, s] of Object.entries(sprints)) {
    if (!s.rows) continue
    files[`pod-docs/sprints/${slug}.md`] = [
      `# Sprint: ${slug}`, '', `_From plan: pod-docs/plans/alpha.md · Slug: ${slug} · Status: ${s.status} · Generated: 2026-10-18_`, ...stamp, '',
      '## Status board', '', '| Wave | Slice | Title | Branch | PR | Status | Confidence | Depends on |', '|---|---|---|---|---|---|---|---|',
      ...s.rows.map(([code, wave, status, pr = '—']) => `| ${wave} | ${code} | Title ${code} | ${slug}-${code} | ${pr} | ${status} | high | — |`), '',
    ].join('\n')
  }
  for (const slug of research) files[`pod-docs/research/${slug}.md`] = '# Research\n'
  if (decisions !== undefined) files['pod-docs/decisions.md'] = decisions
  return buildRepoModel(files)
}

const stop = (body: string, slice = 'B1') => `\`[2026-10-20 · BLOCKED · engineer → human · plan: alpha · sprint: one · slice: ${slice}]\` ${body} **Resolution:** pending`
const handBack = (review: string) => `\`[2026-10-20 · PENDING · orchestrator → human · plan: alpha]\` plan alpha complete — final PR ${PR_URL}, review ${review} **Resolution:** pending`

const gh = (number: number, state: PrStatus['state'], branch: string, over: Partial<PrStatus> = {}): PrStatus => ({ number, state, checks: 'pass', checkedAt: NOW, branch, ...over })

/** An agent that worked from `from` to `to` minutes ago. It handed back, unless `ended` is false. */
const agent = (id: string, type: string, from: number, to: number, over: Partial<AgentRun> = {}): AgentRun =>
  ({ id, session: 's', type: `pod:${type}`, tokens: 0, ended: true, startedAt: NOW - from * MIN, lastAt: NOW - to * MIN, ...over })
const builds = (id: string, slice: string, from: number, to: number, over: Partial<AgentRun> = {}) => agent(id, 'engineer', from, to, { plan: 'alpha', sprint: 'one', slice, ...over })
const LIVE = { ended: false }
/** The agent got a second turn: it began `from` minutes ago. */
const again = (a: AgentRun, from: number, to: number, isEnded: boolean, fixes?: number): AgentRun => {
  const first = { startedAt: a.startedAt!, endedAt: a.lastAt!, lastAt: a.lastAt!, tokens: 0, ...(a.fixes === undefined ? {} : { fixes: a.fixes }) }
  const second = { startedAt: NOW - from * MIN, lastAt: NOW - to * MIN, tokens: 0, ...(isEnded ? { endedAt: NOW - to * MIN } : {}), ...(fixes === undefined ? {} : { fixes }) }
  const { fixes: _, ...rest } = a
  return { ...rest, ended: isEnded, lastAt: second.lastAt, resumedAt: second.startedAt, turns: [first, second], ...(fixes === undefined ? {} : { fixes }) }
}

const at = NOW - MIN
const WORKING: Partial<HostedSession> = { turn: { state: 'working', at } }
const STOPPED: Partial<HostedSession> = { turn: { state: 'ended', why: 'done', at } }
const ERROR: Partial<HostedSession> = { turn: { state: 'ended', why: 'error', at } }
const asks = (...agents: string[]): Partial<HostedSession> => ({ turn: { state: 'asks', at, kind: 'question', ...(agents.length > 0 ? { agents } : {}) } })

const base = (docs: Docs, over: Partial<BoardRepo> = {}): BoardRepo => ({ id: 'r', name: 'r', path: '/r', source: 'registered', model: modelOf(docs), agents: [], prs: [], claims: [], ...over })
/** The run as the runs list shows it. */
function runOf(repo: BoardRepo, name: string): RunSummary {
  const run = listRows({ generatedAt: NOW, gh: 'ok', repos: [repo] }, NOW).find((x) => (x.plan ?? x.id) === name)
  if (!run) throw new Error(`no run ${name}`)
  return run
}
const cardsOf = (repo: BoardRepo, name: string): CardFlow => runCards(repo, runOf(repo, name), NOW)
/** The cards of plan alpha, whose session holds the agents. */
const plan = (session: Partial<HostedSession>, docs: Docs, agents: AgentRun[] = [], prs: PrStatus[] = []): CardFlow =>
  cardsOf(withAppSession(base(docs, { agents, prs, claims: [{ portBase: 3000, repoPath: '/r', plan: 'alpha' }] }), 'alpha', { sessionId: 's', ...session }), 'alpha')

const TASK = 'task-scroll'
const taskRepo = (session: Partial<HostedSession>, agents: AgentRun[], prs: PrStatus[]): BoardRepo =>
  withAppSession(base({}, { agents, prs, claims: [{ portBase: 3100, repoPath: '/r', plan: TASK }] }), TASK, { sessionId: 's', ...session })
const task = (session: Partial<HostedSession>, agents: AgentRun[] = [], prs: PrStatus[] = []): CardFlow => cardsOf(taskRepo(session, agents, prs), TASK)
const taskAgent = (id: string, type: 'engineer' | 'reviewer', from: number, to: number, over: Partial<AgentRun> = {}) =>
  agent(id, type, from, to, { branch: TASK, ...(type === 'reviewer' ? { kind: 'task' } : {}), ...over })

const slot = (flow: CardFlow, key: string): FlowCard[] => flow.slots.find((s) => s.key === key)?.cards ?? []
const only = (flow: CardFlow, key: string): FlowCard => {
  const cards = slot(flow, key)
  expect(cards, key).toHaveLength(1)
  return cards[0]!
}
const short = (cards: FlowCard[]) => cards.map((c) => [c.state, c.detail])
const live = (flow: CardFlow) => flow.slots.flatMap((s) => s.cards.filter((c) => c.state === 'live').map((c) => `${s.key}: ${c.label}`))

describe('the engineers of a plan', () => {
  const rows: Row[] = [['A1', 1, 'merged', '#5'], ['A2', 1, 'merged', '#5'], ['A3', 1, 'merged', '#5'], ['B1', 2, 'pushed'], ['B2', 2, 'pending'], ['B3', 2, 'pending'], ['B4', 2, 'pending'], ['C1', 3, 'pending']]
  const sprints = { one: { status: 'active', rows } } satisfies Docs['sprints']
  const done = (['A1', 'A2', 'A3', 'B1', 'B2'] as const).map((code, i) => builds(`e-${code}`, code, 60 - i, 40 - i))
  const both = [builds('e-B3', 'B3', 6, 1, LIVE), builds('e-B4', 'B4', 5, 1, LIVE)]

  it('gives a card for each engineer, live or done, in the order of the plan', () => {
    const flow = plan(WORKING, { sprints }, [...both, ...done])
    const cards = slot(flow, 'build')
    expect(short(cards)).toEqual([...['A1', 'A2', 'A3', 'B1', 'B2'].map((c) => ['done', `Title ${c}`]), ['live', 'Title B3'], ['live', 'Title B4']])
    expect(new Set(cards.map((c) => c.label))).toEqual(new Set(['Engineer']))
    expect(new Set(flow.slots.flatMap((s) => s.cards.map((c) => c.key))).size).toBe(flow.slots.flatMap((s) => s.cards).length)
    // The last one to finish is on top, and each has its log and the terminal of its session.
    expect(slotParts(flow.slots.find((s) => s.key === 'build')!).stack.map((c) => c.detail)).toEqual(['Title B2', 'Title B1', 'Title A3', 'Title A2', 'Title A1'])
    expect(cards[0]!.log).toEqual({ agent: 'e-A1', time: '20 min', terminal: 'mark-alpha' })
    expect(cards[5]!.log).toMatchObject({ agent: 'e-B3', time: '6 min so far' })
  })

  it('keeps one card for a retry and for a continued engineer, with the newest log', () => {
    const keyOf = (flow: CardFlow, detail: string) => slot(flow, 'build').filter((c) => c.detail === detail).map((c) => [c.key, c.state, c.log?.agent])
    const [[key]] = keyOf(plan(WORKING, { sprints }, done), 'Title B1') as [[string]]
    expect(keyOf(plan(WORKING, { sprints }, [...done, builds('retry', 'B1', 10, 1, LIVE)]), 'Title B1')).toEqual([[key, 'live', 'retry']])
    const continued = done.map((a) => (a.slice === 'B1' ? again(a, 8, 1, false) : a))
    expect(keyOf(plan(WORKING, { sprints }, continued), 'Title B1')).toEqual([[key, 'live', 'e-B1']])
    // An older dispatch that never handed back says nothing once a newer one did.
    expect(keyOf(plan(WORKING, { sprints }, [...done, builds('died', 'B1', 90, 5, LIVE)]), 'Title B1')).toEqual([[key, 'done', 'e-B1']])
  })

  it('has one quiet card while work is left, also between sprints, and one for the fix of a wave', () => {
    const next = (flow: CardFlow) => short(slot(flow, 'build')).at(-1)
    expect(slot(plan({}, { sprints: { one: { status: 'planned' } } }), 'build')).toMatchObject([{ state: 'wait', detail: 'not started' }])
    // With an engineer that isn't finished, it isn't there.
    expect(next(plan(WORKING, { sprints }, [...done, ...both]))).toEqual(['live', 'Title B4'])
    expect(slot(plan({}, { sprints: { ...BUILT, two: { status: 'planned' } } }), 'build').map((c) => [c.state, c.detail])).toEqual([['done', 'Title A1'], ['done', 'Title B1'], ['wait', 'more to come']])
    expect(slot(plan({}, { sprints: BUILT }), 'build').map((c) => c.state)).toEqual(['done', 'done'])
    expect(next(plan(WORKING, { sprints }, [...done, agent('f', 'engineer', 9, 1, { branch: 'one-w2-fix', ...LIVE })]))).toEqual(['live', 'fixes the merged work'])
  })
})

describe('an engineer that did not finish', () => {
  const sprint = (...rows: Row[]) => ({ one: { status: 'active' as const, rows } })
  const states = (flow: CardFlow) => slot(flow, 'build').map((c) => c.state)

  it('is blocked, cut off, or waits for the user, and never done', () => {
    // The docs call it blocked.
    expect(states(plan({}, { sprints: sprint(['A1', 1, 'merged', '#5'], ['B1', 2, 'blocked']) }, [builds('b', 'B1', 20, 10)]))).toEqual(['done', 'blocked'])
    // The session stopped with two at work.
    const two = [builds('a', 'A1', 20, 2, LIVE), builds('b', 'B1', 19, 2, LIVE)]
    const cut = plan(STOPPED, { sprints: sprint(['A1', 1, 'pending'], ['B1', 1, 'pending']) }, two)
    expect(states(cut)).toEqual(['you', 'you'])
    expect(slot(cut, 'build')[1]!.detail).toBe('Title B1')
    // It handed back with a question to the user: it needs an answer first, and then pod.
    const sprints = sprint(['A1', 1, 'merged', '#5'], ['B1', 2, 'pending'])
    const asked = [builds('b', 'B1', 20, 10)]
    expect(short(slot(plan({}, { sprints, queue: [stop('Which color?')] }, asked), 'build'))).toEqual([['done', 'Title A1'], ['you', 'Title B1']])
    expect(states(plan({}, { sprints, queue: [`${stop('Which color?')} **Answer (human):** red`] }, asked))).toEqual(['done', 'held'])
  })

  it('is live for an hour of quiet, and unknown after that once pod went on', () => {
    const quiet = (to: number) => states(plan(WORKING, { sprints: sprint(['A1', 1, 'pending'], ['B1', 1, 'pending']) }, [builds('a', 'A1', 90, to, LIVE), builds('b', 'B1', 20, 1, LIVE)]))
    expect(quiet(45)).toEqual(['live', 'live'])
    expect(quiet(70)).toEqual(['unknown', 'live'])
  })

  it('follows the docs alone with no transcript left, and a done sprint with no slices is one card', () => {
    const sprints = { zero: { status: 'done' }, ...sprint(['A1', 1, 'merged', '#5'], ['A2', 1, 'pushed'], ['A3', 1, 'blocked'], ['A4', 1, 'pending']) } satisfies Docs['sprints']
    const cards = slot(plan({}, { sprints }), 'build')
    expect(short(cards)).toEqual([['done', 'zero'], ['done', 'Title A1'], ['done', 'Title A2'], ['blocked', 'Title A3']])
    expect(cards.some((c) => c.log)).toBe(false)
  })

  it('leaves a slice that a done sprint skipped out of the way', () => {
    const sprints = { zero: { status: 'done', rows: [['Z1', 1, 'merged', '#4'], ['Z2', 1, 'skipped']] }, ...sprint(['A1', 1, 'pending']) } satisfies Docs['sprints']
    const flow = plan(WORKING, { sprints })
    expect(states(flow)).toEqual(['done', 'skipped', 'live'])
  })
})

describe('a wave PR', () => {
  const sprints = { one: { status: 'active', rows: [['A1', 1, 'pushed', '#78'], ['A2', 1, 'pushed', '#78'], ['B1', 2, 'pending']] } } satisfies Docs['sprints']
  const agents = [builds('a', 'A1', 40, 20), builds('b', 'A2', 40, 22)]
  const wave = (session: Partial<HostedSession>, autopilot: boolean, pr: PrStatus['state'] = 'open') => slot(plan(session, { sprints, autopilot }, agents, [gh(78, pr, 'one-w1')]), 'build')

  it("is one Merge card after the done engineers: the user's by hand, and Claude's under autopilot", () => {
    const byHand = wave(STOPPED, false)
    expect(byHand.map((c) => [c.label, c.state])).toEqual([['Engineer', 'done'], ['Engineer', 'done'], ['Merge', 'you']])
    expect(byHand[2]).toMatchObject({ who: { icon: 'person' }, waitsOnPr: true, detail: 'PR #78 · you merge' })
    const auto = wave(WORKING, true)
    expect(auto.map((c) => c.state)).toEqual(['done', 'done', 'live'])
    expect(auto[2]).toMatchObject({ who: { icon: 'claude' }, detail: 'PR #78 · Claude merges' })
    expect(auto[2]).not.toHaveProperty('waitsOnPr')
    // Once the PR merged, it is done, and the next work follows. Pod's docs still say that the wave is open.
    expect(wave(STOPPED, false, 'merged').map((c) => [c.label, c.state])).toEqual([['Engineer', 'done'], ['Engineer', 'done'], ['Merge', 'done'], ['Engineer', 'you']])
  })
})

describe('a draft PR', () => {
  const handed: Docs = { sprints: { one: { status: 'active', rows: [['A1', 1, 'pushed', '#78']] } } }
  const reviewed = [taskAgent('b', 'engineer', 90, 50), taskAgent('r', 'reviewer', 29, 10, { fixes: 0 })]
  type At = (session: Partial<HostedSession>, over: Partial<PrStatus>) => BoardRepo
  const onPlan = (docs: Docs, prs: (over: Partial<PrStatus>) => PrStatus[], agents: AgentRun[] = []): At => (session, over) =>
    withAppSession(base(docs, { agents, prs: prs(over), claims: [{ portBase: 3000, repoPath: '/r', plan: 'alpha' }] }), 'alpha', { sessionId: 's', ...session })
  const cases: [name: string, run: string, number: number, slot: string, at: At][] = [
    ['a task', TASK, 36, 'merge', (session, over) => taskRepo(session, reviewed, [gh(36, 'open', TASK, over)])],
    ['a wave', 'alpha', 78, 'build', onPlan(handed, (over) => [gh(78, 'open', 'one-A1', over)], [builds('a', 'A1', 90, 70)])],
    ['a wave of a stopped autopilot', 'alpha', 78, 'build', onPlan({ ...handed, autopilot: true }, (over) => [gh(78, 'open', 'one-A1', over)], [builds('a', 'A1', 90, 70)])],
    ['a final PR', 'alpha', 80, 'merge', onPlan({ sprints: BUILT, queue: [handBack('pass')] }, (over) => [gh(80, 'open', 'alpha', over)])],
    ['a PR from staging', 'alpha', 91, 'main', onPlan({ sprints: BUILT, decisions: STAGING }, (over) => [gh(80, 'merged', 'alpha', { base: 'pod-staging', mergedAt: NOW - 60 * MIN }), gh(91, 'open', 'pod-staging', over)])],
  ]
  const DRAFT = { isDraft: true as const }
  const read = (repo: BoardRepo, run: string) => {
    const row = runOf(repo, run)
    const { card, rest } = nextStepItems(row, repo, NOW)!
    return { state: row.state, card, merges: [card, ...rest].filter((i) => i.action.kind === 'merge'), flow: cardsOf(repo, run) }
  }
  const mergeOf = (flow: CardFlow, key: string) => slot(flow, key).find((c) => c.label.startsWith('Merge'))!

  it.each(cases)('%s offers no merge and says that it is not ready, until it is', (_, run, number, key, at) => {
    const draft = at(STOPPED, DRAFT)
    const { state, card, merges, flow } = read(draft, run)
    expect([state, merges, waitingPrs(draft, NOW)]).toEqual(['needs-you', [], []])
    expect(card).toMatchObject({ tier: 'reply', title: `PR #${number} isn't ready yet`, action: { kind: 'open-terminal' } })
    expect(mergeOf(flow, key)).toMatchObject({ state: 'you', detail: `PR #${number} · not ready yet` })
    expect(mergeOf(flow, key)).not.toHaveProperty('waitsOnPr')
    // Only the flag changed: the same read without it offers the merge.
    const ready = at(STOPPED, {})
    expect(read(ready, run).card.action).toMatchObject({ kind: 'merge', number })
    expect(mergeOf(cardsOf(ready, run), key)).toMatchObject({ state: 'you', waitsOnPr: true })
    // With no word from a hook, and no agent at work, the run stands still too.
    if (key === 'main') expect(planState({ ...draft, hosted: [] }, draft.model.plans[0]!, NOW)).toBe('needs-you')
  })

  // Each of these has something else that `continue` would go out for, so the draft alone holds it.
  const two: Docs = { sprints: { one: { status: 'active', rows: [['A1', 1, 'pushed', '#78'], ['A2', 1, 'pushed', '#79']] } } }
  const wavePrs = (over: Partial<PrStatus>) => [gh(78, 'open', 'one-A1', over), gh(79, 'merged', 'one-A2', { mergedAt: NOW - 30 * MIN })]
  const engineers = [builds('a', 'A1', 90, 70), builds('b', 'A2', 90, 70)]
  const ANSWERED = '`[2026-10-20 · PENDING · engineer → human · plan: alpha]` decision: pick a size. **Resolution:** pending **Answer (human):** 4'
  const sideTask: At = (session, over) => {
    const repo = onPlan(handed, () => [gh(78, 'open', 'one-A1', over), gh(36, 'merged', TASK, { mergedAt: NOW - 30 * MIN })], engineers.slice(0, 1))(session, over)
    return { ...repo, saved: [{ id: 'run-id', kind: 'work', startedAt: NOW - 100 * MIN, sessions: repo.hosted!.map((s) => s.marker), ref: 'alpha', others: [TASK] }] }
  }
  const past: [name: string, run: string, at: At][] = [
    // A PR from staging isn't here: `continue` for the cleanup after the final merge goes out beside it.
    ...cases.filter(([name]) => name === 'a task' || name === 'a final PR').map(([name, run, , , at]): [string, string, At] => [name, run, at]),
    ['a wave with a slice that merged', 'alpha', onPlan(two, wavePrs, engineers)],
    ['the same wave of a stopped autopilot', 'alpha', onPlan({ ...two, autopilot: true }, wavePrs, engineers)],
    ['a wave with an answered question', 'alpha', onPlan({ ...handed, queue: [ANSWERED] }, (over) => [gh(78, 'open', 'one-A1', over)], engineers.slice(0, 1))],
    ['a wave with a side task that merged', 'alpha', sideTask],
  ]

  it.each(past)('%s gets no word past it', (_, run, at) => {
    for (const session of [STOPPED, ERROR]) {
      const repo = at(session, DRAFT)
      expect(runStep(repo, run, NOW)).toBeUndefined()
      expect(runReplies(repo, run, NOW)).toEqual([])
    }
  })

  // pod 0.33 marks its PR ready only at the end, and waits for the checks in the same turn.
  const finalOf = (docs: Docs): At => onPlan({ sprints: BUILT, queue: [handBack('pass')], ...docs }, (over) => [gh(80, 'open', 'alpha', over)], [agent('r', 'reviewer', 29, 10, { plan: 'alpha', fixes: 0 })])
  const ends: [name: string, run: string, number: number, at: At][] = [
    ['a task', TASK, 36, cases[0]![4]],
    ['a task with no review', TASK, 36, (session, over) => taskRepo(session, reviewed.slice(0, 1), [gh(36, 'open', TASK, { reviewSkipped: true, ...over })])],
    ['a final PR', 'alpha', 80, finalOf({})],
    ['a final PR of an archived plan', 'alpha', 80, finalOf({ isArchived: true })],
    ['a final PR of autopilot', 'alpha', 80, finalOf({ isArchived: true, autopilot: true })],
  ]
  it.each(ends)('%s that is ready is not yours while Claude waits for its checks, and is once it stopped', (_, run, number, at) => {
    const waits: Partial<PrStatus>[] = [{ checks: 'pending' }, { draftAt: NOW - 5 * MIN, checks: 'none' }, { draftAt: NOW - 5 * MIN, checks: 'pending' }, { draftAt: NOW - 5 * MIN, checks: 'fail' }, { draftAt: NOW - 5 * MIN }]
    for (const over of waits) {
      const why = JSON.stringify(over)
      const repo = at(WORKING, over)
      const { state, card, merges, flow } = read(repo, run)
      expect([state, merges, waitingPrs(repo, NOW), runReplies(repo, run, NOW), runStep(repo, run, NOW)], why).toEqual(['running', [], [], [], undefined])
      expect(card, why).toMatchObject({ tier: 'nothing', status: 'running', title: expect.stringContaining(`PR #${number} · `) })
      expect(only(flow, 'merge'), why).toMatchObject({ state: 'live', detail: card.title })
      const stopped = read(at(STOPPED, over), run)
      expect([stopped.state, stopped.card.action], why).toMatchObject(['needs-you', { kind: 'merge', number }])
    }
    // An older pod opens its PR ready: Merge is there as before.
    expect(read(at(WORKING, {}), run).card.action).toMatchObject({ kind: 'merge', number })
  })

  it.each(ends)('%s is yours from the first stop after it became ready, until it is a draft again', (_, run, number, at) => {
    const ago = (min: number) => NOW - min * MIN
    /** Claude works, and last stopped `stopped` minutes ago. The PR was last seen as a draft `draft` minutes ago. */
    const isOffered = (stopped: number, draft: number, over: Partial<PrStatus> = {}) => {
      const { state, merges } = read(at({ ...WORKING, stoppedAt: ago(stopped) }, { draftAt: ago(draft), ...over }), run)
      if (merges.length === 0) expect(state).toBe('running')
      return merges.some((m) => m.action.kind === 'merge' && m.action.number === number)
    }
    // The turn that made it ready goes on.
    expect(isOffered(60, 5)).toBe(false)
    // It ended, and a question of yours began a new one: also when both came before the read that saw the PR ready.
    expect(isOffered(3, 5)).toBe(true)
    // Its checks still run: GitHub can refuse the merge.
    expect(isOffered(3, 5, { checks: 'pending' })).toBe(false)
    // You asked for more: it was a draft again after that stop, and is ready again.
    expect(isOffered(3, 2)).toBe(false)
    expect(isOffered(1, 2)).toBe(true)
  })

  it('from the first review to the last check, a PR that pod keeps as a draft is yours only once Claude stopped', () => {
    const FAILED = { ...DRAFT, checks: 'fail' as const }
    const CI = { draftAt: NOW - 5 * MIN, checks: 'pending' as const }
    /** A check failed after the review passed: pod fixes it, and a review checks the fix. */
    const moments = (make: (id: string, type: 'engineer' | 'reviewer', from: number, to: number, over?: Partial<AgentRun>) => AgentRun): [string, AgentRun[], Partial<PrStatus>, string][] => {
      const passed = make('r', 'reviewer', 40, 30, { round: 1, fixes: 0 })
      const fixed = make('f', 'engineer', 8, 3)
      return [
        ['under review', [make('r', 'reviewer', 40, 0, { round: 1, ...LIVE })], DRAFT, 'review'],
        ['passed, and Claude closes it out', [passed], DRAFT, 'merge'],
        ['waits for the checks', [passed], CI, 'merge'],
        ['a check failed, and an engineer fixes it', [passed, make('f', 'engineer', 8, 0, LIVE)], FAILED, 'build'],
        ['the fix is checked', [passed, fixed, make('r2', 'reviewer', 2, 0, { round: 2, ...LIVE })], DRAFT, 'review'],
        ['waits for the checks again', [passed, fixed, make('r2', 'reviewer', 2, 1, { round: 2, fixes: 0 })], CI, 'merge'],
      ]
    }
    const ofTask = moments(taskAgent).map(([why, agents, over, where]) => [`task: ${why}`, TASK, where, taskRepo(WORKING, [taskAgent('b', 'engineer', 90, 50), ...agents], [gh(36, 'open', TASK, { checks: 'none', ...over })])] as const)
    const planAgent = (id: string, type: 'engineer' | 'reviewer', from: number, to: number, over: Partial<AgentRun> = {}) => agent(id, type, from, to, { ...(type === 'reviewer' ? { plan: 'alpha', kind: 'plan' } : { branch: 'alpha-fix' }), ...over })
    const ofPlan = [false, true].flatMap((autopilot) =>
      moments(planAgent).map(([why, agents, over, where], i) => {
        // pod archives the plan, and writes the close-out entry, before it marks the PR ready for the first time.
        const docs: Docs = { sprints: BUILT, autopilot, ...(i < 2 ? {} : { isArchived: true, queue: [handBack('pass')] }) }
        return [`${autopilot ? 'autopilot' : 'plan'}: ${why}`, 'alpha', where, onPlan(docs, () => [gh(80, 'open', 'alpha', { checks: 'none', ...over })], agents)(WORKING, {})] as const
      }))
    for (const [why, run, where, repo] of [...ofTask, ...ofPlan]) {
      const { state, card, merges, flow } = read(repo, run)
      expect([state, card.tier, merges, waitingPrs(repo, NOW), runReplies(repo, run, NOW)], why).toEqual(['running', 'nothing', [], [], []])
      expect(live(flow).map((x) => x.split(':')[0]), why).toEqual([where])
    }
    // You asked for one more change, which no review checks: the wait for the checks says so too.
    const more = taskRepo(WORKING, [...reviewed, taskAgent('more', 'engineer', 8, 3)], [gh(36, 'open', TASK, CI)])
    expect(read(more, TASK)).toMatchObject({ state: 'running', merges: [], card: { title: 'PR #36 · its checks still run' } })
  })

  it.each(ends)('%s that Claude left as a draft says what moves it on, and each stop is a new one', (_, run, __, at) => {
    const cardOf = (session: Partial<HostedSession>) => read(at(session, DRAFT), run).card
    const stops: [Partial<HostedSession>, RegExp][] = [
      [STOPPED, /read its last message/],
      [ERROR, /API error.*`continue`/],
      [{ turn: { state: 'ended', why: 'interrupted', at: NOW - MIN } }, /interrupted.*`continue`/],
      [{ state: 'ended', resume: 'ok' }, /ended.*Resume it/],
      [{ state: 'ended', resume: 'no folder' }, /ended.*can't start it again/],
    ]
    for (const [session, says] of stops) {
      const { detail, action } = cardOf(session)
      // Nobody but Claude marks it ready: it may need an answer first.
      expect([detail, action.kind], String(says)).toEqual([expect.stringMatching(says), 'open-terminal'])
      expect(detail).not.toContain('marked ready')
    }
    expect(cardOf(WORKING).detail).not.toContain('marked ready')
    expect(cardOf(STOPPED).key).not.toBe(cardOf({ turn: { state: 'ended', why: 'done', at: NOW } }).key)
  })

  it('while the run works, nothing asks for the user, and autopilot does not say that it merges', () => {
    for (const [name, run, number, key, at] of cases) {
      const { state, card, merges, flow } = read(at(WORKING, DRAFT), run)
      expect([state, merges], name).toEqual(['running', []])
      expect(card, name).toMatchObject({ tier: 'nothing', status: 'running' })
      // A wave PR of an autopilot that works is pod's own, so the card of the user doesn't name it.
      if (name !== 'a wave of a stopped autopilot') expect(card.title, name).toBe(`PR #${number} isn't ready yet`)
      expect(mergeOf(flow, key).detail, name).not.toMatch(/merges?$|is ready$/)
    }
  })
})

describe('work that goes back', () => {
  type MakeAgent = (id: string, type: 'engineer' | 'reviewer', from: number, to: number, over?: Partial<AgentRun>) => AgentRun
  /** Each moment from the first review to the pass: the new cards of the build slot, the review, and the arrow. */
  const moments = (run: (agents: AgentRun[]) => CardFlow, builder: AgentRun[], a: MakeAgent, first: string) => {
    const read = (...agents: AgentRun[]) => {
      const flow = run([...builder, ...agents])
      const { state, detail } = only(flow, 'review')
      expect(JSON.stringify(flow)).not.toMatch(/round/i)
      return { fix: short(slot(flow, 'build').filter((c) => c.key.startsWith('fix'))), review: [state, detail], rest: flow.back?.rest, active: flow.back?.active }
    }
    const asked = a('r1', 'reviewer', 40, 30, { round: 1, fixes: 2 })
    const fix = (to: number, isEnded: boolean) => a('f1', 'engineer', 28, to, { ended: isEnded })
    expect(run(builder).back).toEqual({ from: 'review', to: 'build', rest: 'fixes, if needed' })
    expect(read(a('r1', 'reviewer', 6, 0, { round: 1, ...LIVE }))).toEqual({ fix: [], review: ['live', first], rest: 'fixes, if needed', active: undefined })
    // It found nothing, so nothing went back and nothing will.
    expect(read({ ...asked, fixes: 0 })).toEqual({ fix: [], review: ['done', 'passed'], rest: undefined, active: undefined })
    expect(read(asked, fix(1, false))).toMatchObject({ fix: [['live', 'fixes 2 problems']], review: ['held', 'waits for the fixes'], active: '2 fixes needed' })
    // The fix handed back: nothing goes back now. The run works, so the held review is the live card.
    expect(read(asked, fix(10, true))).toMatchObject({ fix: [['done', 'fixes 2 problems']], review: ['live', expect.any(String)], rest: '2 fixes made', active: undefined })
    expect(read(asked, fix(10, true), a('r2', 'reviewer', 5, 0, { round: 2, ...LIVE }))).toEqual({ fix: [['done', 'fixes 2 problems']], review: ['live', 'checks the fixes'], rest: '2 fixes made', active: undefined })
    expect(read(asked, fix(10, true), a('r2', 'reviewer', 8, 3, { round: 2, fixes: 0 }))).toMatchObject({ review: ['done', 'passed'], rest: '2 fixes made' })
    // The second review can find problems too, and the work goes back once more. After the third, nothing goes back.
    const twice = [asked, fix(20, true), a('r2', 'reviewer', 18, 12, { round: 2, fixes: 1 })]
    const second = (to: number, isEnded: boolean) => a('f2', 'engineer', 10, to, { ended: isEnded })
    const TWO = [['done', 'fixes 2 problems'], ['done', 'fixes 1 problem']]
    // No engineer began yet, so the held review is the live card.
    expect(read(...twice)).toMatchObject({ fix: [TWO[0]], review: ['live', expect.any(String)], active: '1 fix needed · 2nd time' })
    expect(read(...twice, second(1, false))).toMatchObject({ fix: [TWO[0], ['live', 'fixes 1 problem']], review: ['held', 'waits for the fixes'], active: '1 fix needed · 2nd time' })
    expect(read(...twice, second(4, true))).toMatchObject({ fix: TWO, review: ['live', expect.any(String)], rest: '1 fix made · 2nd time', active: undefined })
    const third = (over: Partial<AgentRun>) => read(...twice, second(4, true), a('r3', 'reviewer', 3, 1, { round: 3, ...over }))
    expect(third(LIVE)).toMatchObject({ fix: TWO, review: ['live', 'checks the fixes'], active: undefined })
    expect(third({ fixes: 0 })).toMatchObject({ fix: TWO, review: ['done', 'passed'], active: undefined })
    expect(third({ fixes: 1 })).toMatchObject({ fix: TWO, review: ['done', 'found 1 problem'], active: undefined })
    // One that never handed back made no fixes that the app knows of.
    expect(read(asked, a('f1', 'engineer', 28, 20, LIVE), a('r2', 'reviewer', 8, 3, { round: 2, fixes: 0 })).rest).toBe('2 fixes needed')
    // A second dispatch for the same problems is the same time. One problem, and a report with no number.
    expect(read({ ...asked, fixes: 1 }, a('f0', 'engineer', 29, 28.5, LIVE), fix(1, false))).toMatchObject({ fix: [['live', 'fixes 1 problem']], active: '1 fix needed' })
    const { fixes: _, ...noNumber } = asked
    // It didn't pass, so work can still go back.
    expect(read(noNumber)).toMatchObject({ review: ['done', 'finished'], rest: 'fixes, if needed', active: undefined })
    expect(read(noNumber, fix(1, false))).toMatchObject({ fix: [['live', 'fixes the problems']], active: 'fixes needed' })
    expect(read(noNumber, fix(10, true)).rest).toBe('fixes made')
    return { read, asked }
  }

  it('a plan', () => {
    const prs = [gh(80, 'open', 'alpha')]
    const built = [builds('a', 'A1', 90, 80), builds('b', 'B1', 80, 50)]
    const make: MakeAgent = (id, type, from, to, over) => agent(id, type, from, to, { plan: 'alpha', ...(type === 'reviewer' ? { kind: 'plan' } : { branch: 'alpha-fix' }), ...over })
    const { read, asked } = moments((agents) => plan(WORKING, { sprints: BUILT }, agents, prs), built, make, 'the whole plan')
    expect(only(plan({}, { sprints: BUILT }), 'review')).toMatchObject({ label: 'Final review', state: 'wait', detail: 'the whole plan' })
    // The review asked, and no engineer began: its card is the live one, and the arrow says why.
    expect(read(asked)).toMatchObject({ fix: [], review: ['live', expect.any(String)], active: '2 fixes needed' })
    // The fix joins the stack. No data proves that a wave's tests ran, not a merged PR with green checks either: the stack keeps its title.
    const green = [gh(5, 'merged', 'one-w1'), gh(6, 'merged', 'one-w2'), ...prs]
    const fixed = slot(plan(WORKING, { sprints: BUILT }, [...built, asked, make('f1', 'engineer', 28, 10)], green), 'build')
    expect(slotParts({ key: 'build', cards: fixed }).stack.map((c) => c.detail)).toEqual(['fixes 2 problems', 'Title B1', 'Title A1'])
    expect(plan(WORKING, { sprints: BUILT }, built, green).slots.filter((s) => s.stackSays !== undefined)).toEqual([])
    // An engineer of the plan that goes on after the review does the fix, and its own card stays done.
    const goesOn = plan(WORKING, { sprints: BUILT }, [built[0]!, again(built[1]!, 28, 1, false), agent('r1', 'reviewer', 40, 30, { plan: 'alpha', fixes: 2 })], prs)
    expect(short(slot(goesOn, 'build'))).toEqual([['done', 'Title A1'], ['done', 'Title B1'], ['live', 'fixes 2 problems']])
  })

  it('a plan whose review still finds a problem is orange, and the user can send the work back again', () => {
    const prs = [gh(80, 'open', 'alpha', { base: 'pod-staging' })]
    const reviewer = (id: string, from: number, to: number, over: Partial<AgentRun>) => agent(id, 'reviewer', from, to, { plan: 'alpha', ...over })
    const fixer = (id: string, from: number, to: number, over: Partial<AgentRun> = {}) => agent(id, 'engineer', from, to, { branch: 'alpha-fix', ...over })
    const twice = [builds('a', 'A1', 90, 80), builds('b', 'B1', 80, 50), reviewer('r1', 40, 30, { fixes: 2 }), fixer('f1', 28, 20), reviewer('r2', 18, 12, { fixes: 1 })]
    const over = (session: Partial<HostedSession>, review: string, agents = twice) => plan(session, { sprints: BUILT, queue: [handBack(review)], decisions: STAGING }, agents, prs)
    const read = (flow: CardFlow) => [only(flow, 'review').state, only(flow, 'review').detail, flow.back?.active ?? flow.back?.rest]
    const left = over(STOPPED, 'still failing')
    expect(read(left)).toEqual(['you', '1 problem left', '2 fixes made'])
    // The problem is where the run is, and not the PR.
    expect(currentCard(left)).toMatchObject({ key: 'reviewer', terminal: 'mark-alpha' })
    expect([only(left, 'merge'), only(left, 'main')].map((c) => [c.state, c.detail])).toEqual([['wait', 'not started'], ['wait', expect.any(String)]])
    expect(read(over(STOPPED, 'still failing', []))).toEqual(['you', 'problems left', undefined])
    // pod's note wins over a number.
    expect(read(over(STOPPED, 'pass'))).toEqual(['done', 'passed', '2 fixes made'])
    // The user sent it back again.
    const again2 = fixer('f2', 9, 1, LIVE)
    const goesBack = over(WORKING, 'still failing', [...twice, again2])
    expect(read(goesBack)).toEqual(['held', 'waits for the fixes', '1 fix needed · 2nd time'])
    expect(only(goesBack, 'merge')).toMatchObject({ state: 'wait', detail: 'not started' })
    const fixed = [...twice, fixer('f2', 9, 4)]
    expect(read(over(WORKING, 'still failing', fixed))).toEqual(['live', expect.any(String), '1 fix made · 2nd time'])
    expect(read(over(STOPPED, 'still failing', fixed))).toEqual(['you', 'fixes not checked', '1 fix made · 2nd time'])
    expect(read(over(WORKING, 'still failing', [...fixed, reviewer('r3', 3, 0, LIVE)]))).toEqual(['live', 'checks the fixes', '1 fix made · 2nd time'])
  })

  it('a task', () => {
    const builder = taskAgent('b', 'engineer', 90, 50)
    const { asked } = moments((agents) => task(WORKING, agents), [builder], taskAgent, '6 min so far')
    // The review asked for fixes, so its PR is not ready.
    const waiting = task(WORKING, [builder, asked], [gh(36, 'open', TASK)])
    expect(only(waiting, 'review')).toMatchObject({ label: 'Reviewer', state: 'live' })
    expect(only(waiting, 'merge')).toMatchObject({ state: 'wait' })
    expect(only(waiting, 'merge')).not.toHaveProperty('waitsOnPr')
    // Nothing goes back once the PR merged, or after the last review.
    const merged = task(STOPPED, [asked], [gh(36, 'merged', TASK)])
    expect([only(merged, 'review').state, only(merged, 'review').detail, merged.back]).toEqual(['done', 'found 2 problems', undefined])
    const last = [asked, taskAgent('f1', 'engineer', 28, 20), taskAgent('r2', 'reviewer', 18, 12, { round: 2, fixes: 1 }), taskAgent('f2', 'engineer', 10, 4)]
    const third = (over: Partial<AgentRun>) => [...last, taskAgent('r3', 'reviewer', 3, 1, { round: 3, ...over })]
    // The PR is the user's now, and the problem is still there: only the review is orange, as in a plan.
    const open = [gh(36, 'open', TASK)]
    const read = (flow: CardFlow) => ['review', 'merge'].map((key) => [only(flow, key).state, only(flow, key).detail])
    const NOT_YET = ['wait', 'not started']
    // An older pod stopped after round 2, so its problems can be left too.
    for (const [agents, words] of [[last.slice(0, 3), '1 problem left'], [last, 'fixes not checked'], [[builder, asked], '2 problems left'], [third({ fixes: 1 }), '1 problem left']] as const) {
      const left = task(STOPPED, [...agents], open)
      expect(read(left)).toEqual([['you', words], NOT_YET])
      expect(currentCard(left)).toMatchObject({ key: 'reviewer', terminal: expect.any(String) })
    }
    // The user can merge it all the same, and the card says what is left. An older pod ends after round 2.
    const cardOf = (session: Partial<HostedSession>, agents: AgentRun[]) => {
      const repo = taskRepo(session, agents, open)
      return nextStepItems(runOf(repo, TASK), repo, NOW)!.card
    }
    const merges = { action: { kind: 'merge', repoId: 'r', number: 36 } }
    for (const [session, agents, says] of [
      [STOPPED, last.slice(0, 3), 'The review still fails: 1 problem left.'],
      [STOPPED, third({ fixes: 2 }), 'The review still fails: 2 problems left.'],
      [WORKING, third({ fixes: 2 }), 'The review still fails: 2 problems left.'],
      [STOPPED, third({}), "The app can't read what the review found."],
    ] as const) {
      const card = cardOf(session, [...agents])
      expect(card, says).toMatchObject({ ...merges, warnings: [says] })
      expect(card.detail, says).not.toContain('reviewed')
      expect(card.mergeSecondary, says).toBe(says.includes('left') ? true : undefined)
    }
    const good = cardOf(STOPPED, third({ fixes: 0 }))
    expect(good).toMatchObject({ ...merges, detail: expect.stringContaining('is reviewed') })
    expect(good).not.toHaveProperty('warnings')
    expect(read(task(STOPPED, last.slice(0, 3), [gh(36, 'merged', TASK)]))).toEqual([['done', 'found 1 problem'], ['done', expect.any(String)]])
    // Work goes back again, and a review checks it: Merge still waits, until the review passes.
    const f2 = taskAgent('f2', 'engineer', 10, 4)
    expect(read(task(WORKING, [...last.slice(0, 3), { ...f2, ...LIVE }], open))).toEqual([['held', 'waits for the fixes'], NOT_YET])
    expect(read(task(WORKING, third(LIVE), open))).toEqual([['live', 'checks the fixes'], NOT_YET])
    const READY = ['you', 'PR #36 is ready']
    expect(read(task(STOPPED, third({ fixes: 0 }), open))).toEqual([['done', 'passed'], READY])
    expect(read(task(STOPPED, third({}), open))).toEqual([['done', 'finished'], READY])
    // The user asked for one more change after a review that passed, and pod made it with no review: the PR is the user's.
    const pass = { fixes: 0 }
    const passedAt: [string, AgentRun[], string | undefined][] = [
      ['round 1', [builder, { ...asked, ...pass }], undefined],
      ['round 2', [...last.slice(0, 2), taskAgent('r2', 'reviewer', 18, 12, { round: 2, ...pass })], '2 fixes made'],
      ['round 3', [...last.slice(0, 3), taskAgent('f2', 'engineer', 11.5, 11), taskAgent('r3', 'reviewer', 10.5, 10, { round: 3, ...pass })], '1 fix made · 2nd time'],
    ]
    for (const [why, agents, rest] of passedAt) {
      const change = (over: Partial<AgentRun> = {}) => [...agents, taskAgent('more', 'engineer', 9, 4, over)]
      const more = task(STOPPED, change(), open)
      expect(read(more), why).toEqual([['done', 'fixes not checked'], READY])
      expect(currentCard(more), why).toMatchObject({ key: 'merge', state: 'you' })
      // Nothing went back for it.
      expect([slot(more, 'build').at(-1)!.detail, more.back?.rest], why).toEqual(['builds the change', rest])
      const changed = taskRepo(STOPPED, change(), open)
      expect(nextStepItems(runOf(changed, TASK), changed, NOW)?.card, why).toMatchObject({ action: { kind: 'merge', number: 36 }, warnings: ['Fixes not checked.'], detail: expect.not.stringContaining('is reviewed') })
      // Also when the change was cut off: nobody works on it any more, and the card warns.
      const cut = taskRepo(STOPPED, change(LIVE), open)
      expect(nextStepItems(runOf(cut, TASK), cut, NOW)?.card, why).toMatchObject({ action: { kind: 'merge', number: 36 }, warnings: ['Fixes not checked.'] })
      // While pod works on it, it isn't.
      for (const busy of [task(WORKING, change(LIVE), open), task(WORKING, change(), open)]) expect(only(busy, 'merge'), why).not.toHaveProperty('waitsOnPr')
      expect(live(task(WORKING, change(LIVE), open)), why).toEqual(['build: Engineer'])
    }
    expect(only(task(STOPPED, last, [gh(36, 'closed', TASK)]), 'merge')).toMatchObject({ detail: 'PR #36 · closed' })
  })

  it('a continued engineer and reviewer: the fix is a card of its own, and the builder stays done', () => {
    const b = again(taskAgent('b', 'engineer', 90, 50), 28, 1, false)
    const r = taskAgent('r', 'reviewer', 40, 30, { fixes: 3 })
    const fixing = task(WORKING, [b, r])
    expect(short(slot(fixing, 'build'))).toEqual([['done', 'builds the change'], ['live', 'fixes 3 problems']])
    expect(fixing.back?.active).toBe('3 fixes needed')
    // The number belongs to the review that asked, also when the reviewer's second turn found none.
    const passed = task(WORKING, [again(taskAgent('b', 'engineer', 90, 50), 28, 10, true), again(r, 8, 3, true, 0)])
    expect(short(slot(passed, 'build'))).toEqual([['done', 'builds the change'], ['done', 'fixes 3 problems']])
    expect(only(passed, 'review')).toMatchObject({ state: 'done', detail: 'passed' })
  })

  it('a review that will not run has no arrow, and says why only when known', () => {
    const skipped = task(STOPPED, [taskAgent('b', 'engineer', 90, 50)], [gh(36, 'open', TASK, { reviewSkipped: true })])
    expect(only(skipped, 'review')).toMatchObject({ state: 'skipped', detail: 'no review asked' })
    expect(skipped.back).toBeUndefined()
    // Also while its session still works.
    expect(task(WORKING, [taskAgent('b', 'engineer', 90, 50)], [gh(36, 'open', TASK, { reviewSkipped: true })]).back).toBeUndefined()
    // It merged, and nobody can say whether a review ran.
    expect(only(task(STOPPED, [taskAgent('b', 'engineer', 90, 50)], [gh(36, 'merged', TASK)]), 'review').state).toBe('unknown')
  })
})

describe('an agent that only its session ties to the run', () => {
  const RUN = 'run-id'
  const own = (repo: BoardRepo, ref: string): BoardRepo => ({ ...repo, saved: [{ id: RUN, kind: 'work', startedAt: NOW - 100 * MIN, sessions: repo.hosted!.map((s) => s.marker), ref }] })
  /** Its dispatch names nothing. */
  const mine = (id: string, type: string, from: number, to: number, over: Partial<AgentRun> = {}) => agent(id, type, from, to, { runs: [RUN], ...over })
  const open = [gh(36, 'open', TASK)]
  const passed = [mine('b', 'engineer', 90, 50), mine('r1', 'reviewer', 40, 30, { kind: 'task', fixes: 2 }), mine('f', 'engineer', 28, 20), mine('r2', 'reviewer', 18, 12, { kind: 'task', fixes: 0 })]

  it('a task: its fix passes are cards, and the PR is not offered while one works', () => {
    const at = (session: Partial<HostedSession>, agents: AgentRun[]) => own(taskRepo(session, agents, open), TASK)
    const done = cardsOf(at(STOPPED, passed), TASK)
    expect(short(slot(done, 'build'))).toEqual([['done', 'builds the change'], ['done', 'fixes 2 problems']])
    expect(only(done, 'merge')).toMatchObject({ state: 'you', detail: 'PR #36 is ready' })
    // After the pass the user asks for one more change.
    const more = at(WORKING, [...passed, mine('more', 'engineer', 5, 1, LIVE)])
    expect(live(cardsOf(more, TASK))).toEqual(['build: Engineer'])
    expect(only(cardsOf(more, TASK), 'merge')).not.toHaveProperty('waitsOnPr')
    expect(nextStepItems(runOf(more, TASK), more, NOW)?.card.action.kind).not.toBe('merge')
    // Its own engineer that is quiet since before the review is no other session.
    const quiet = at(WORKING, [...passed, taskAgent('q', 'engineer', 45, 20, { runs: [RUN], ...LIVE })])
    expect(only(cardsOf(quiet, TASK), 'merge').detail).not.toContain('another session')
    // One of another run, whatever branch it names, is not there.
    const other = at(STOPPED, [...passed, taskAgent('x', 'engineer', 5, 1, { runs: ['other-id'], ...LIVE })])
    expect(cardsOf(other, TASK)).toEqual(done)
  })

  it('a plan: a fix of the final review, a reviewer, and an engineer of no known part', () => {
    const repo = (agents: AgentRun[]) => own(withAppSession(base({ sprints: BUILT }, { agents }), 'alpha', { sessionId: 's', ...WORKING }), 'alpha')
    const flow = cardsOf(repo([mine('e', 'engineer', 60, 50), mine('r', 'reviewer', 40, 30, { fixes: 2 }), mine('f', 'engineer', 20, 1, LIVE)]), 'alpha')
    expect(short(slot(flow, 'build')).slice(-2)).toEqual([['done', 'builds the change'], ['live', 'fixes 2 problems']])
    expect(only(flow, 'review')).toMatchObject({ state: 'held', log: { agent: 'r' } })
  })

  it("a plan: its PRs are not offered while another run's agent works on their branch", () => {
    const review = mine('r', 'reviewer', 40, 30, { kind: 'plan', fixes: 0 })
    const handed: Docs = { sprints: { one: { status: 'active', rows: [['A1', 1, 'pushed', '#79']] } } }
    for (const [docs, prs, branches, number, words] of [
      [{ sprints: BUILT, queue: [handBack('pass')] }, [gh(80, 'open', 'alpha')], ['alpha', 'alpha-fix'], 80, ['merge', 'wait']],
      // The last review still fails: that is no word for the user while somebody works on it.
      [{ sprints: BUILT, queue: [handBack('still failing')] }, [gh(80, 'open', 'alpha')], ['alpha-fix'], 80, ['merge', 'wait']],
      [handed, [gh(79, 'open', 'one-A1')], ['one-A1', 'one-w1-fix'], 79, ['build', 'held']],
    ] as const) {
      const at = (...others: AgentRun[]) => own(withAppSession(base(docs as Docs, { agents: [review, ...others], prs: [...prs] }), 'alpha', { sessionId: 's', ...STOPPED }), 'alpha')
      expect(nextStepItems(runOf(at(), 'alpha'), at(), NOW)!.card.action).toMatchObject({ kind: 'merge', number })
      for (const branch of branches) {
        const repo = at(agent('x', 'engineer', 5, 1, { session: 's2', runs: ['other-id'], branch, ...LIVE }))
        expect(waitingPrs(repo, NOW), branch).toEqual([])
        expect(runReplies(repo, 'alpha', NOW), branch).toEqual([])
        expect(runStep(repo, 'alpha', NOW), branch).toBeUndefined()
        const run = runOf(repo, 'alpha')
        expect([run.state, nextStepItems(run, repo, NOW)!.card.title], branch).toEqual(['idle', `Another session works on PR #${number}`])
        // Nor does the hand-back say that this run's pod works.
        for (const item of nextStepItems(run, repo, NOW)!.rest) expect(item.detail, branch).toBe('You can merge it once that work is done.')
        const flow = cardsOf(repo, 'alpha')
        expect(flow.slots.flatMap((s) => s.cards).filter((c) => c.state === 'you'), branch).toEqual([])
        if (docs !== handed && branch === 'alpha-fix' && docs.queue?.[0]?.includes('failing')) continue
        expect(slot(flow, words[0]).find((c) => c.label === 'Merge'), branch).toMatchObject({ state: words[1], detail: `PR #${number} · another session works on it` })
      }
    }
    // gh knows the PR by its number alone, or not at all. Only an agent that names the plan's branch holds it then.
    for (const prs of [[gh(80, 'open', 'alpha', { branch: undefined })], []]) {
      const at = (over: Partial<AgentRun>) => own(withAppSession(base({ sprints: BUILT, queue: [handBack('pass')] }, { agents: [review, agent('x', 'engineer', 5, 1, { session: 's2', runs: ['other-id'], ...LIVE, ...over })], prs }), 'alpha', { sessionId: 's', ...STOPPED }), 'alpha')
      const numbers = (over: Partial<AgentRun>) => waitingPrs(at(over), NOW).map((x) => x.number)
      for (const over of [{ type: 'pod:scout' }, {}]) {
        expect(numbers(over)).toEqual([80])
        expect([runOf(at(over), 'alpha').state, nextStepItems(runOf(at(over), 'alpha'), at(over), NOW)!.card.title]).toEqual(['needs-you', 'Merge PR #80'])
      }
      for (const branch of ['alpha', 'alpha-fix']) expect(numbers({ branch }), branch).toEqual([])
    }
  })

  it('a run with no name yet: its engineer and its review show, and no PR is ready', () => {
    const none = { ...own(withAppSession(base({}, { agents: passed }), 'none', { marker: 'm', sessionId: 's', plans: [], ...WORKING }), 'x') }
    const at = (agents: AgentRun[]) => cardsOf({ ...none, agents, saved: [{ ...none.saved![0]!, ref: undefined }] }, RUN)
    const building = at([mine('b', 'engineer', 9, 1, LIVE)])
    expect(building.slots.map((s) => [s.key, ...s.cards.map((c) => c.state)])).toEqual([['build', 'live'], ['review', 'wait'], ['merge', 'wait']])
    const after = at(passed)
    expect(short(slot(after, 'build'))).toEqual([['done', 'builds the change'], ['done', 'fixes 2 problems']])
    expect(only(after, 'review')).toMatchObject({ state: 'done', detail: 'passed' })
    expect(only(after, 'merge')).not.toHaveProperty('waitsOnPr')
    expect(at([mine('x', 'engineer', 9, 1, { runs: ['other-id'] })]).slots.map((s) => s.key)).toEqual(['start'])
  })
})

const ID = '3c1f0e52-8f1d-4a55-9b0e-1d2c3b4a5f60'
/** The cards of a run with no plan yet. */
const planless = (session: Partial<HostedSession>, agents: AgentRun[] = [], { kind = 'work', docs = {}, branches }: { kind?: SavedRun['kind']; docs?: Docs | null; branches?: string[] } = {}): CardFlow => {
  const repo = withAppSession(base(docs ?? {}, { ...(docs ? {} : { model: buildRepoModel({}) }), agents, ...(branches ? { branches } : {}) }), 'none', { marker: 'm', sessionId: 's', startedAt: NOW - 30 * MIN, plans: [], ...session })
  return cardsOf({ ...repo, saved: [{ id: ID, kind, startedAt: NOW - 30 * MIN, sessions: ['m'] }] }, ID)
}
const keys = (flow: CardFlow) => flow.slots.map((s) => s.key)

describe('the Start card', () => {
  it('is alone until the plan is written, or the task has an agent or a PR', () => {
    expect(planless({ state: 'starting', hooked: false, prompted: false, startedAt: NOW }).slots).toMatchObject([{ key: 'start', cards: [{ label: 'Start', state: 'live' }] }])
    expect(keys(task(WORKING))).toEqual(['start'])
    expect(only(task(WORKING), 'start').state).toBe('live')
    expect(keys(plan(WORKING, {}))).toEqual(['research', 'plan', 'build', 'review', 'merge'])
    expect(keys(task(WORKING, [taskAgent('b', 'engineer', 5, 1, LIVE)]))).toEqual(['build', 'review', 'merge'])
    expect(keys(task(WORKING, [], [gh(36, 'open', TASK)]))).toEqual(['build', 'review', 'merge'])
    // An idle task with nothing to read, and a repo's own page.
    const idle = { ...base({}), refs: [TASK] }
    const run: RunSummary = { repoId: 'r', repo: 'r', plan: TASK, fix: 'scroll', where: 'build', state: 'idle' }
    expect(only(runCards(idle, run, NOW), 'start').state).toBe('unknown')
    expect(runCards(idle, { repoId: 'r', repo: 'r', where: 'x', state: 'idle' }, NOW)).toEqual({ slots: [] })
  })

  it('stays for a talk, and follows its session', () => {
    // Claude rests in an open talk, also one with nothing typed yet and after an Esc: not over, so not done.
    for (const rests of [STOPPED, { turn: { state: 'ended' as const, why: 'done' as const, at, atStart: 'startup' as const }, prompted: false }, { turn: { state: 'ended' as const, why: 'interrupted' as const, at } }]) {
      expect(only(planless(rests, [], { kind: 'talk' }), 'start').state, JSON.stringify(rests)).toBe('idle')
      expect(only(planless({ ...rests, state: 'stopped', prompted: true }, [], { kind: 'talk' }), 'start').state, JSON.stringify(rests)).toBe('done')
    }
    expect(only(planless(asks()), 'start')).toMatchObject({ state: 'you', terminal: 'm' })
    expect(only(planless(STOPPED), 'start')).toMatchObject({ state: 'you', terminal: 'm' })
    expect(only(planless({ state: 'ended' }), 'start').state).toBe('done')
    expect(only(planless({ state: 'ended', prompted: false }), 'start').state).toBe('unknown')
    // A talk that stopped on an error isn't over, and a repo whose docs can't be read has its Start all the same.
    expect(only(planless(ERROR, [], { kind: 'talk' }), 'start')).toMatchObject({ state: 'you', terminal: 'm' })
    expect(only(planless(WORKING, [], { docs: null }), 'start').state).toBe('live')
  })

  it('gives way to the researchers: alone in a research run, with the path of a plan in a plan run', () => {
    const agents = [agent('r1', 'researcher', 12, 4), agent('r2', 'researcher', 12, 1, LIVE), agent('other', 'researcher', 12, 1, { ...LIVE, session: 'elsewhere' })]
    const research = planless({ ...WORKING, skill: 'research' }, agents)
    expect(keys(research)).toEqual(['research'])
    expect(slot(research, 'research').map((c) => [c.label, c.state, c.log?.agent])).toEqual([['Researcher', 'done', 'r1'], ['Researcher', 'live', 'r2']])
    const planned = planless({ ...WORKING, skill: 'ship' }, agents, { docs: { decisions: STAGING } })
    expect(keys(planned)).toEqual(['research', 'plan', 'build', 'review', 'merge', 'main'])
    expect(planned.slots.slice(1).flatMap((s) => s.cards.map((c) => c.state))).toEqual(['wait', 'wait', 'wait', 'wait', 'wait'])
    // The research is back: the plan is next.
    expect(live(planless({ ...WORKING, skill: 'plan' }, agents.slice(0, 1)))).toEqual(['plan: Plan'])
    // A stop leaves the researchers at work cut off, not live.
    const cut = [agents[1]!, agent('r3', 'researcher', 12, 1, LIVE)]
    expect(slot(planless({ ...STOPPED, skill: 'research' }, cut), 'research').map((c) => c.state)).toEqual(['you', 'you'])
    // The research of an older plan of the session, which has left the board, is not this run's.
    expect(keys(planless(WORKING, [agent('old', 'researcher', 60, 50, { plan: 'alpha' })], { docs: { sprints: BUILT }, branches: [] }))).toEqual(['start'])
  })
})

describe('one card is always live', () => {
  const review = agent('r', 'reviewer', 19, 10, { plan: 'alpha', fixes: 0 })
  const reporter = agent('w', 'reporter', 5, 1, { plan: 'alpha', ...LIVE })
  const reviewing = { ...review, ...LIVE, lastAt: at }
  const more: Docs['sprints'] = { ...BUILT, two: { status: 'planned' } }
  const built = [taskAgent('b', 'engineer', 90, 50)]
  const cases: [string, () => CardFlow, string[]][] = [
    ['a plan, before its first agent', () => plan(WORKING, { sprints: { one: { status: 'planned' } }, autopilot: true }), ['build: Engineer']],
    ['a plan, an agent at work', () => plan(WORKING, {}, [agent('p', 'sprint-planner', 12, 10, { plan: 'alpha', ...LIVE }), builds('b', 'B1', 9, 1, LIVE)]), ['build: Engineer']],
    ['a plan, between two agents', () => plan(WORKING, {}, [builds('a', 'A1', 30, 5)]), ['build: Engineer']],
    ['a plan, the next sprint is drafted', () => plan(WORKING, { sprints: more }, [agent('p', 'sprint-planner', 5, 1, { plan: 'alpha', ...LIVE })]), ['plan: Plan']],
    ['a plan, before its review', () => plan(WORKING, { sprints: BUILT }), ['review: Final review']],
    ['a plan, after its review', () => plan(WORKING, { sprints: BUILT }, [review]), ['merge: Merge']],
    ['a plan, the report beside the review', () => plan(WORKING, { sprints: BUILT }, [reviewing, reporter]), ['review: Final review']],
    ['a plan, the report', () => plan(WORKING, { sprints: BUILT }, [review, reporter]), ['merge: Merge']],
    ['a plan, in the cleanup turn', () => plan(WORKING, { sprints: BUILT }, [review], [gh(80, 'merged', 'alpha')]), ['merge: Merge']],
    ['a task, before its first agent', () => task(WORKING), ['start: Start']],
    ['a task, between two agents', () => task(WORKING, built), ['review: Reviewer']],
    ['a task, after its review', () => task(WORKING, [...built, taskAgent('r', 'reviewer', 29, 10)]), ['merge: Merge']],
    ['a task, in the cleanup turn', () => task(WORKING, [...built, taskAgent('r', 'reviewer', 29, 10)], [gh(36, 'merged', TASK)]), ['merge: Merge']],
  ]
  it.each(cases)('%s', (_name, run, cards) => {
    const flow = run()
    expect(live(flow)).toEqual(cards)
    expect(currentCard(flow)?.detail).not.toBe('')
  })

  it('the report has its log on Merge, also while it waits beside the review', () => {
    expect(only(plan(WORKING, { sprints: BUILT }, [review, reporter]), 'merge')).toMatchObject({ detail: 'Claude writes the report', log: { agent: 'w' } })
    expect(only(plan(WORKING, { sprints: BUILT }, [reviewing, reporter]), 'merge')).toMatchObject({ state: 'wait', log: { agent: 'w' } })
  })
})

describe('nothing vanishes', () => {
  const undrafted: Docs['sprints'] = { one: { status: 'planned' } }

  it('the go and the picked look are on the Plan card', () => {
    expect(only(plan({}, { sprints: undrafted }), 'plan')).toMatchObject({ state: 'held', detail: 'waits for your go' })
    expect(only(plan(STOPPED, { sprints: undrafted }), 'plan')).toMatchObject({ state: 'you', terminal: 'mark-alpha' })
    expect(only(plan({}, { sprints: undrafted, autopilot: true }), 'plan').state).toBe('done')
    // The planner of the next sprint died: the plan needs the user, and the pressed card has its log.
    const died = agent('p', 'sprint-planner', 9, 2, { plan: 'alpha', ...LIVE })
    expect(only(plan(STOPPED, { sprints: undrafted }, [died]), 'plan')).toMatchObject({ state: 'you', log: { agent: 'p' } })
    // pod handed over a plan that built nothing, so no go is missing.
    expect(only(plan({}, { sprints: undrafted, queue: [handBack('pass')] }), 'plan').state).toBe('done')
    expect(only(plan({}, { look: 'The human picked direction B.' }), 'plan')).toMatchObject({ state: 'done', detail: 'written · direction B' })
    expect(only(plan({}, {}), 'plan')).toMatchObject({ state: 'done', detail: 'written' })
  })

  it('the research: each researcher, else the report, else skipped with no reason', () => {
    expect(short(slot(plan({}, {}), 'research'))).toEqual([['skipped', '']])
    expect(slot(plan({}, { research: ['alpha'] }), 'research').map((c) => c.state)).toEqual(['done'])
    const two = [agent('r1', 'researcher', 60, 54, { plan: 'alpha' }), agent('r2', 'researcher', 300, 200, { plan: 'alpha', ...LIVE })]
    expect(slot(plan({}, {}, two), 'research').map((c) => [c.state, c.log?.agent])).toEqual([['unknown', 'r2'], ['done', 'r1']])
  })

  it('the final PR and the staging PR are on the last two cards', () => {
    const docs = { sprints: BUILT, queue: [handBack('pass')], decisions: STAGING }
    const ready = plan(STOPPED, docs, [], [gh(80, 'open', 'alpha')])
    expect(only(ready, 'merge')).toMatchObject({ label: 'Merge', state: 'you', detail: 'PR #80 is ready', waitsOnPr: true, who: { icon: 'person' } })
    expect(only(ready, 'main')).toMatchObject({ label: 'Merge to main', state: 'wait' })
    const merged = gh(80, 'merged', 'alpha', { base: 'pod-staging', mergedAt: NOW - 60 * MIN })
    const last = plan(STOPPED, docs, [], [merged, gh(91, 'open', 'pod-staging')])
    expect([only(last, 'merge').state, only(last, 'main').state, only(last, 'main').waitsOnPr]).toEqual(['done', 'you', true])
    const inTask = task(STOPPED, [taskAgent('b', 'engineer', 90, 50), taskAgent('r', 'reviewer', 29, 10)], [gh(36, 'open', TASK)])
    expect(only(inTask, 'merge')).toMatchObject({ state: 'you', detail: 'PR #36 is ready', waitsOnPr: true })
    // pod went on past its hand-back: nothing waits on the user now.
    const goesOn = plan(WORKING, docs, [], [gh(80, 'open', 'alpha')])
    expect([only(goesOn, 'merge'), only(goesOn, 'main')].map((c) => [c.state, c.waitsOnPr])).toEqual([['live', undefined], ['wait', undefined]])
    // Before there is a PR, it is only a step that didn't start.
    for (const early of [plan({}, {}), task(WORKING, [taskAgent('b', 'engineer', 5, 1, LIVE)])]) expect(only(early, 'merge')).toMatchObject({ state: 'wait', detail: 'not started' })
    // A merged task with no transcript left was built, and its PR proves it.
    expect(task({}, [], [gh(36, 'merged', TASK)]).slots.flatMap((s) => s.cards.map((c) => c.state))).toEqual(['done', 'done', 'done'])
  })
})

describe('an engineer that asks', () => {
  const sprints = { one: { status: 'active', rows: [['A1', 1, 'pending'], ['A2', 1, 'pending'], ['A3', 1, 'pending']] } } satisfies Docs['sprints']
  const agents = [builds('a', 'A1', 20, 10), builds('b', 'A2', 20, 1, LIVE), builds('c', 'A3', 20, 1, LIVE)]
  const read = (session: Partial<HostedSession>) => slot(plan(session, { sprints }, agents), 'build').map((c) => [c.state, c.terminal])

  it('is orange with its terminal, and all that work are when nobody knows which', () => {
    expect(read(asks('b'))).toEqual([['done', undefined], ['you', 'mark-alpha'], ['live', undefined]])
    for (const session of [asks(), asks('unknown')]) expect(read(session)).toEqual([['done', undefined], ['you', 'mark-alpha'], ['you', 'mark-alpha']])
    expect(slot(plan(asks('b'), { sprints }, agents), 'build')[1]!.detail).toBe('has a question')
  })

  it('or a session that stopped between two agents, turns the next card orange with its terminal', () => {
    // With no hook line yet, Claude may be at a trust or sign-in prompt, or only slow.
    expect(slot(plan({ hooked: false }, {}, [builds('a', 'A1', 30, 5)]), 'build').at(-1)!.detail).toBe('may ask before it starts')
    for (const session of [asks(), STOPPED, ERROR, { state: 'ended' as const }, { hooked: false }]) {
      expect(only(plan(session, {}, [builds('a', 'A1', 30, 5)]), 'review').state, JSON.stringify(session)).toBe('wait')
      expect(slot(plan(session, {}, [builds('a', 'A1', 30, 5)]), 'build').at(-1), JSON.stringify(session)).toMatchObject({ state: 'you', terminal: 'mark-alpha' })
      expect(only(task(session, [taskAgent('b', 'engineer', 60, 30)]), 'review'), JSON.stringify(session)).toMatchObject({ state: 'you', terminal: `mark-${TASK}` })
    }
  })
})
