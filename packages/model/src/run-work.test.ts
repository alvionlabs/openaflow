import { describe, expect, test } from 'vitest'
import type { AgentRun, BoardRepo, HostedSession, PrStatus, SavedRun } from './board.ts'
import { fixPr } from './fix-runs.ts'
import { nextStepItems } from './next-steps.ts'
import { runCards } from './run-cards.ts'
import { buildRepoModel, type RepoFiles } from './run-model.ts'
import { runTurn } from './run-turn.ts'
import { podWork, type EndedRef } from './run-work.ts'
import { listRuns } from './runs.ts'

// Every snapshot is built inline: test/no-io.test.ts scans this folder, so no file reads here.

const NOW = Date.UTC(2026, 11, 28, 12)
const MIN = 60_000
const DAY = 24 * 60 * MIN
const TASK = 'task-scroll'
const STAGING = '# Decisions\n\n## 2026-10-18 — merge target: staging\n\nDecision: merges land on `pod-staging`; the human moves them to `main`.\n'

const line = (type: string, name: string, body: string, answer?: string) =>
  `- \`[2026-12-28 · ${type} · orchestrator → human · ${name}]\` ${body} **Resolution:** pending${answer === undefined ? '' : ` **Answer (human):** ${answer}`}`
const COMPLETE = line('PENDING', 'plan: alpha', 'plan alpha complete — final PR https://github.com/o/r/pull/12, review pass, 0 open entries')

type Docs = { status?: string; sprint?: string; queue?: string[]; decisions?: string }
/** Plan alpha, archived with its one sprint done. `sprint: ''`: no sprint yet. */
const files = ({ status = 'archived', sprint = 'done', queue = [], decisions }: Docs = {}): RepoFiles => ({
  'pod-docs/README.md': '# pod docs\n\npod docs: 2\n',
  'pod-docs/plans/alpha.md': ['# Plan: Alpha', '', `_Generated: 2026-12-01 · Status: ${status}_`, '', '## Sprint sequence', '', '| Sprint | Goal | Status | Depends on |', '|---|---|---|---|', ...(sprint === '' ? [] : [`| one | g | ${sprint} | — |`]), ''].join('\n'),
  'pod-docs/handoff-queue.md': queue.join('\n'),
  ...(decisions === undefined ? {} : { 'pod-docs/decisions.md': decisions }),
})

const ENDED: HostedSession['turn'] = { state: 'ended', why: 'done', at: NOW - MIN }
const WORKING: HostedSession['turn'] = { state: 'working', at: NOW - MIN }
/** The app's session `m`, whose Claude session is `s`. Its turn ended. */
const app = (over: Partial<HostedSession> = {}): HostedSession => ({
  marker: 'm', sessionId: 's', liveSession: 's', sessions: ['s'], skill: 'task', startedAt: NOW - 9 * DAY, state: 'live', hooked: true, prompted: true, turn: ENDED, ...over,
})
/** An agent of `ref` that worked from `from` to `to` minutes ago, and handed back. */
const agent = (id: string, type: string, ref: string, from: number, to: number, over: Partial<AgentRun> = {}): AgentRun => ({
  id, session: 's', type: `pod:${type}`, tokens: 0, ended: true, startedAt: NOW - from * MIN, lastAt: NOW - to * MIN,
  ...(ref === TASK ? { branch: TASK, ...(type === 'reviewer' ? { kind: 'task' } : {}) } : { plan: ref }), ...over,
})
const pr = (number: number, state: PrStatus['state'], branch: string, over: Partial<PrStatus> = {}): PrStatus => ({
  number, state, checks: 'pass', checkedAt: NOW, branch, url: `https://github.com/o/r/pull/${number}`, ...(state === 'merged' ? { mergedAt: NOW - 30 * MIN } : {}), ...over,
})
const repo = (over: Partial<BoardRepo>, docs: Docs = {}): BoardRepo => ({
  id: 'r', name: 'r', path: '/r', source: 'registered', model: buildRepoModel(files(docs)), agents: [], prs: [], claims: [], branches: [], hosted: [app()], ...over,
})
const claim = (plan: string) => [{ portBase: 3100, repoPath: '/r', plan }]
const saved = (over: Partial<SavedRun>): SavedRun => ({ id: 'id', kind: 'work', startedAt: NOW - DAY, sessions: ['m'], ...over })
const rowOf = (r: BoardRepo, name: string) => listRuns({ generatedAt: NOW, gh: 'ok', repos: [r] }, NOW).find((x) => (x.plan ?? x.id) === name)!

describe('finished', () => {
  // The live run of each kind, with a claim that is still there: claims don't count.
  const plan = (over: Partial<BoardRepo> = {}, docs: Docs = {}) =>
    repo({ refs: ['alpha'], claims: claim('alpha'), hosted: [app({ plans: [{ slug: 'alpha', at: NOW - DAY }] })], prs: [pr(12, 'merged', 'alpha')], ...over }, docs)
  const task = (over: Partial<BoardRepo> = {}, docs: Docs = {}) =>
    repo({ refs: [TASK], claims: claim(TASK), agents: [agent('e', 'engineer', TASK, 90, 80), agent('v', 'reviewer', TASK, 70, 60)], prs: [pr(36, 'merged', TASK)], ...over }, docs)
  const runs = [['alpha', plan, 12], [TASK, task, 36]] as const

  test.each(runs)('%s: only after the merge and the cleanup turn', (ref, of, n) => {
    const isFinished = (over: Partial<BoardRepo>, docs?: Docs) => podWork.isFinished(of(over, docs), ref, NOW)
    const session = of().hosted![0]!
    const told = (ago: number, over: Partial<HostedSession> = {}) => ({ hosted: [{ ...session, continuedAt: NOW - ago * MIN, ...over }], branches: [ref] })

    // Either sign: the branch is gone, or a `continue` after the merge ended by itself.
    expect(isFinished({})).toBe(true)
    expect(isFinished(told(20))).toBe(true)
    expect(isFinished({ ...told(20), branches: undefined })).toBe(true)
    // Its session closed, or the app has no record of it any more.
    expect(isFinished({ hosted: [{ ...session, state: 'ended', turn: WORKING }] })).toBe(true)
    expect(isFinished({ hosted: undefined })).toBe(true)
    // No sign yet: the branch is there, or can't be read. A `continue` before the merge was for something else.
    for (const branches of [[ref], undefined]) expect(isFinished({ branches })).toBe(false)
    expect(isFinished(told(40))).toBe(false)
    expect(isFinished({ ...told(20), prs: [pr(n, 'merged', ref, { mergedAt: undefined })] })).toBe(false)

    // The PR is open, closed, or gh said nothing about it.
    for (const prs of [[pr(n, 'open', ref)], [pr(n, 'closed', ref)], []]) expect(isFinished({ prs }), JSON.stringify(prs)).toBe(false)

    // Claude works or asks, or an open session says nothing yet.
    for (const turn of [WORKING, { state: 'asks', at: NOW } as const, undefined]) expect(isFinished({ hosted: [{ ...session, turn }] }), JSON.stringify(turn)).toBe(false)
    expect(isFinished({ hosted: [session, app({ ...session, marker: 'm2', turn: WORKING })] })).toBe(false)

    // A BLOCKED waits for an answer. An answered one, and any other note, doesn't hold it.
    const name = ref === TASK ? `slice: ${TASK}` : 'plan: alpha'
    expect(isFinished({}, { queue: [line('BLOCKED', name, 'Stuck.')] })).toBe(false)
    expect(isFinished({}, { queue: [line('BLOCKED', name, 'Stuck.', 'go on'), line('PENDING', name, 'Pick a speed.')] })).toBe(true)
  })

  test('a task whose work moved: its PR, notes, claim, and what it leaves', () => {
    const NEW = 'task-scroll-2'
    const saved: SavedRun[] = [{ id: 'x', kind: 'work', startedAt: NOW - 9 * DAY, ref: TASK, branches: [NEW], sessions: ['m'] }]
    const merged = pr(8, 'merged', NEW)
    const of = (over: Partial<BoardRepo> = {}, docs?: Docs) => repo({ refs: [TASK], saved, hosted: [app()], agents: [agent('e', 'engineer', NEW, 60, 50, { branch: NEW, runs: ['x'] })], prs: [merged], branches: [TASK], ...over }, docs)
    const row = (r: BoardRepo) => listRuns({ generatedAt: NOW, gh: 'ok', repos: [r] }, NOW).find((x) => x.plan === TASK)!
    const isFinished = (over: Partial<BoardRepo>, docs?: Docs) => podWork.isFinished(of(over, docs), TASK, NOW)
    expect(row(of())).toMatchObject({ id: 'x', merged: 8 })
    // The branch of the PR is gone, and that of older work can stay.
    expect([isFinished({}), isFinished({ branches: [TASK, NEW] })]).toEqual([true, false])
    const note = { queue: [line('BLOCKED', `slice: ${NEW}`, 'Stuck.')] }
    expect([isFinished({}, note), row(of({}, note)).state]).toEqual([false, 'blocked'])
    const claims = [{ portBase: 3100, repoPath: '/r', plan: NEW }]
    expect([row(of({ claims })).portBase, podWork.record(of({ claims }), row(of({ claims })), NOW)]).toMatchObject([3100, { pr: { number: 8 }, left: [`the local branch ${TASK}`, 'the port claim 3100'] }])

    // The PR was opened on the first branch after all: it counts once gh said that the new branch has none.
    const read = (isRead: boolean) => ({ ghReads: [{ branch: NEW, read: isRead }] })
    const first = (state: PrStatus['state'], is = true) => fixPr(of({ prs: [pr(7, state, TASK)], ...read(is) }), TASK)?.number
    expect([first('open'), first('merged'), first('closed'), first('open', false)]).toEqual([7, 7, undefined, undefined])
    // Work on the new branch goes on, so the merge of the older one ends nothing.
    expect(isFinished({ prs: [pr(7, 'merged', TASK)], branches: [NEW] })).toBe(false)
  })

  test('a plan: not while the staging PR waits, or before gh was asked about it, or with work left', () => {
    const docs = { decisions: STAGING }
    const final = pr(12, 'merged', 'alpha', { base: 'pod-staging' })
    const isFinished = (over: Partial<BoardRepo>, more: Docs = {}) => podWork.isFinished(plan({ prs: [final], ...over }, { ...docs, ...more }), 'alpha', NOW)
    const ask = (read: boolean) => ({ ghReads: [{ branch: 'pod-staging', staging: true as const, read }] })
    expect(isFinished({ prs: [final, pr(13, 'open', 'pod-staging')], ...ask(true) })).toBe(false)
    expect(isFinished(ask(false))).toBe(false)
    expect(isFinished(ask(true))).toBe(true)
    expect(isFinished({ prs: [final, pr(13, 'merged', 'pod-staging')], ...ask(true) })).toBe(true)
    // More sprints after a merge: `continue` started the next one, and cleaned nothing up.
    const next = { hosted: [app({ plans: [{ slug: 'alpha', at: 1 }], continuedAt: NOW - MIN })], branches: ['alpha'] }
    expect([isFinished(next), isFinished(next, { status: 'active', sprint: 'active' })]).toEqual([true, false])
    // A new hand-back that isn't merged wins over an older PR on the same branch.
    expect(podWork.isFinished(plan({ prs: [pr(5, 'merged', 'alpha')] }, { queue: [COMPLETE] }), 'alpha', NOW)).toBe(false)
  })

  test.each(runs)('%s: a PR that merged before the run began finishes nothing, and is not its PR', (ref, of, n) => {
    const merge = NOW - 2 * DAY
    const session = (startedAt: number, named: number) => app({ startedAt, continuedAt: NOW - 5 * MIN, ...(ref === TASK ? {} : { plans: [{ slug: ref, at: named }] }) })
    const build = (from: number) => agent('new', 'engineer', ref, from, 6, { slice: ref === TASK ? undefined : 'A1' })
    const old = pr(n, 'merged', ref, { mergedAt: merge })
    const look = (began: number, agents: AgentRun[], more: Partial<BoardRepo> = {}, docs?: Docs) => {
      const r = of({ agents, prs: [old], branches: [ref], hosted: [session(began, NOW - 20 * MIN)], saved: [saved({ ref, startedAt: began })], ...more }, docs)
      return [podWork.isFinished(r, ref, NOW), podWork.withoutOldPrs(r).prs.length]
    }
    const TODAY = NOW - 30 * MIN
    // Its work began today: after `continue`, and after Esc before the branch is there.
    expect(look(TODAY, [build(10)])).toEqual([false, 0])
    expect(look(TODAY, [build(10)], { branches: [] })).toEqual([false, 0])
    // The old work still has its transcript, or the session was open since before the merge.
    const before = agent('old', 'engineer', ref, 3 * 24 * 60, 3 * 24 * 60 - 5)
    expect(look(TODAY, [before, build(10)])).toEqual([false, 0])
    expect(look(merge - DAY, [build(10)])).toEqual([false, 0])

    // Nothing here is from before the merge. A plan with each sprint done has no new work: a new session only closes it out.
    const closed = ref === TASK ? [false, 0] : [true, 1]
    for (const branches of [[ref], []]) {
      expect(look(TODAY, [], { branches })).toEqual(closed)
      expect(look(TODAY, [agent('rep', 'reporter', ref, 10, 6)], { branches })).toEqual(closed)
      // Research since the merge plans something new, and so does a sprint that isn't done, or a plan with none yet.
      expect(look(TODAY, [agent('res', 'researcher', ref, 10, 6)], { branches })).toEqual([false, 0])
      for (const docs of [{ status: 'active', sprint: 'planned' }, { sprint: 'planned' }, { status: 'active', sprint: '' }]) {
        expect(look(TODAY, [], { branches }, docs), JSON.stringify(docs)).toEqual([false, 0])
      }
    }

    // The run was there before the merge, and only its record or its session is newer. In doubt, it finishes.
    expect(look(TODAY, [before])).toEqual([true, 1])
    expect(look(TODAY, [{ ...before, startedAt: undefined, lastAt: undefined }])).toEqual([true, 1])
    expect(look(merge - DAY, [], { branches: [] })).toEqual([true, 1])
    // One that finished keeps its PR, whatever its session does next.
    const over = of({ agents: [build(10)], prs: [old], saved: [saved({ ref, startedAt: merge - DAY, finishedAt: merge + MIN })] })
    expect(podWork.withoutOldPrs(over).prs).toEqual([old])
    // The new run's own PR.
    expect(look(TODAY, [build(10)], { prs: [pr(n + 1, 'merged', ref, { mergedAt: NOW - 6 * MIN })] })).toEqual([true, 1])
  })

  test('what was read before the server named the runs changes nothing', () => {
    // The engineer never wrote that it ended, and the session says that it stopped. The review came after it.
    const r = task({ refs: [], claims: [], agents: [agent('e', 'engineer', TASK, 9, 5, { ended: false }), agent('r', 'reviewer', TASK, 4, 3)], hosted: [app({ turn: ENDED })], prs: [pr(36, 'merged', TASK, { mergedAt: NOW - 3 * MIN })] })
    expect(runTurn(r, TASK, NOW)).toBeUndefined()
    r.refs = [TASK]
    expect(podWork.isFinished(r, TASK, NOW)).toBe(true)
  })
})

describe('found runs', () => {
  const found = (over: Partial<BoardRepo>, docs?: Docs) => podWork.found(repo(over, docs), NOW).map((f) => f.ref)
  const named = [app({ plans: [{ slug: 'alpha', at: NOW - 50 * MIN }] })]

  test('with no port claim, and a cleaned-up old one is not', () => {
    // A plan with work left, also with no branch yet. One that is done is there until pod deleted its branch.
    expect(found({ hosted: named }, { status: 'active', sprint: 'planned' })).toEqual(['alpha'])
    expect(found({ hosted: named, branches: ['alpha'] })).toEqual(['alpha'])
    expect(found({ hosted: named, branches: undefined })).toEqual(['alpha'])
    expect(found({ hosted: named })).toEqual([])
    expect(found({ hosted: named, claims: claim('alpha') })).toEqual([])
    expect(found({ hosted: named, agents: [agent('r', 'reporter', 'alpha', 5, 1, { ended: false })] })).toEqual(['alpha'])
    // A task: its engineer runs and has no branch yet, then the branch is there, then it is cleaned up.
    expect(found({ agents: [agent('e', 'engineer', TASK, 5, 1, { ended: false })] })).toEqual([TASK])
    expect(found({ agents: [agent('e', 'engineer', TASK, 90, 80)], branches: [TASK] })).toEqual([TASK])
    expect(found({ agents: [agent('e', 'engineer', TASK, 90, 80)], claims: claim(TASK) })).toEqual([])
    // Work from another terminal, and a repo that can't be read.
    expect(found({ hosted: [app({ sessions: ['else'] })], agents: [agent('e', 'engineer', TASK, 5, 1)], claims: claim(TASK), branches: [TASK] })).toEqual([])
    expect(found({ hosted: named, branches: ['alpha'], error: 'repo folder not found' })).toEqual([])
  })

  test('each with its start, and when each session first touched it', () => {
    const agents = [agent('a', 'scout', 'alpha', 60, 55), agent('b', 'reporter', 'alpha', 20, 10, { session: 's2' })]
    const hosted = [...named, app({ marker: 'm2', sessionId: 's2', sessions: ['s2'] }), app({ marker: 'm3', sessionId: 's3', sessions: ['s3'] })]
    expect(podWork.found(repo({ hosted, agents, branches: ['alpha'] }), NOW)).toEqual([
      { ref: 'alpha', startedAt: NOW - 60 * MIN, touches: [{ marker: 'm', at: NOW - 60 * MIN }, { marker: 'm2', at: NOW - 20 * MIN, by: 'plan' }] },
    ])
  })
})

describe('an old name again', () => {
  const END = NOW - 60 * MIN
  const ended = (ref: string, n: number): EndedRef => ({ ref, at: END, sessions: ['m'], pr: n })
  const second = (over: Partial<HostedSession> = {}) => app({ marker: 'm2', sessionId: 's2', liveSession: 's2', sessions: ['s2'], ...over })
  const refs = (r: BoardRepo) => podWork.found(r, NOW).map((f) => f.ref)

  test('counts only for another session after the end', () => {
    const active = { status: 'active', sprint: 'active' }
    const plan = (...hosted: HostedSession[]) => podWork.without(repo({ hosted, branches: ['alpha'] }, active), [ended('alpha', 12)])
    const names = (at: number) => ({ plans: [{ slug: 'alpha', at }, { slug: 'beta', at }] })
    // The user types on in the session of the old run, also about its own plan.
    expect(refs(plan(app(names(NOW - MIN))))).toEqual([])
    expect(refs(plan(second(names(END))))).toEqual([])
    const r = plan(app(names(NOW - MIN)), second(names(NOW - MIN)))
    expect(podWork.found(r, NOW)).toEqual([{ ref: 'alpha', startedAt: NOW - MIN, touches: [{ marker: 'm2', at: NOW - MIN }] }])
    // What the old session did for another plan stays.
    expect(r.hosted?.map((s) => s.plans?.map((p) => p.slug))).toEqual([['beta'], ['alpha', 'beta']])

    const task = (...agents: AgentRun[]) => podWork.without(repo({ hosted: [app(), second()], agents, branches: [TASK] }), [ended(TASK, 36)])
    expect(refs(task(agent('old', 'engineer', TASK, 90, 80), agent('on', 'engineer', TASK, 20, 10)))).toEqual([])
    expect(refs(task(agent('else', 'engineer', TASK, 70, 10, { session: 's2' })))).toEqual([])
    expect(refs(task(agent('new', 'engineer', TASK, 20, 10, { session: 's2' })))).toEqual([TASK])
  })

  test('the new run has none of the old agents or its merged PR', () => {
    const agents = [agent('old', 'engineer', TASK, 90, 80), agent('oldrev', 'reviewer', TASK, 80, 70, { branch: undefined, pr: 36 }), agent('new', 'engineer', TASK, 5, 1, { session: 's2', ended: false }), agent('other', 'engineer', 'task-else', 90, 80)]
    const state = (prs: PrStatus[], end: EndedRef = ended(TASK, 36)) => podWork.without(repo({ hosted: [app(), second({ turn: WORKING })], agents, prs, refs: [TASK] }), [end])
    const old = pr(36, 'merged', TASK, { mergedAt: END - MIN, openedAt: END - 30 * MIN })
    const r = state([old, pr(4, 'merged', 'task-else', { mergedAt: END - MIN })])
    expect(r.agents.map((a) => a.id)).toEqual(['new', 'other'])
    expect(r.prs.map((p) => p.number)).toEqual([4])
    expect(runCards(r, rowOf(r, TASK), NOW).slots.flatMap((s) => s.cards.map((c) => [c.key, c.state]))).toEqual([['engineer', 'live'], ['reviewer', 'wait'], ['merge', 'wait']])

    const left = (p: PrStatus, end?: EndedRef) => state([p], end).prs.length
    // Closed, and with no times: the old run's own. The run was archived before anybody knew its PR.
    expect(left(pr(36, 'closed', TASK, { openedAt: END - MIN }))).toBe(0)
    expect(left(pr(36, 'merged', TASK, { mergedAt: undefined }))).toBe(0)
    expect(left(old, { ref: TASK, at: END, sessions: ['m'] })).toBe(0)
    // The new run's own PR, and one that was still open at the end: the new run goes on with it.
    expect(left(pr(40, 'merged', TASK, { mergedAt: NOW - MIN, openedAt: NOW - 10 * MIN }))).toBe(1)
    expect(left(pr(40, 'closed', TASK, { openedAt: NOW - 10 * MIN }))).toBe(1)
    expect(left(pr(36, 'open', TASK))).toBe(1)
    expect(left(pr(36, 'merged', TASK, { mergedAt: NOW - MIN, openedAt: END - MIN }))).toBe(1)
  })

  test('a hand-back that the old run left open asks for no merge in the new one', () => {
    // gh knows the PR by its number alone, and the run was archived before the app knew it.
    const r = repo({ hosted: [app(), second({ plans: [{ slug: 'alpha', at: NOW - MIN }] })], prs: [pr(12, 'merged', 'alpha', { mergedAt: END - MIN, branch: undefined })], refs: ['alpha'] }, { status: 'active', sprint: 'active', queue: [COMPLETE] })
    const next = podWork.without(r, [{ ref: 'alpha', at: END, sessions: ['m'] }])
    expect(nextStepItems(rowOf(next, 'alpha'), next, NOW)?.card.action.kind).not.toBe('merge')
    expect(next.model.plans[0]?.queue).toEqual([])
    // The note itself isn't lost: the repo's page has it.
    expect(next.model.queue).toHaveLength(1)
  })
})

describe('the record of a run', () => {
  const recordOf = (r: BoardRepo, name: string) => podWork.record(r, rowOf(r, name), NOW)

  test('has the name that shows, the PR, what was left, and the cards', () => {
    const queue = [line('PENDING', `slice: ${TASK}`, 'Pick a speed.'), line('NOTE', `slice: ${TASK}`, 'FYI.')]
    const agents = [agent('e', 'engineer', TASK, 90, 80), agent('v', 'reviewer', TASK, 70, 60)]
    const r = repo({ refs: [TASK], agents, prs: [pr(36, 'merged', TASK, { title: 'fix(list): Scroll again' })], branches: [TASK], claims: claim(TASK), saved: [saved({ ref: TASK })] }, { queue })
    const record = recordOf(r, TASK)
    expect(record).toMatchObject({ name: 'Scroll again', about: 'Task', pr: { number: 36, url: 'https://github.com/o/r/pull/36' } })
    expect(record.left).toHaveLength(3)
    expect(record.left.join('\n')).toMatch(new RegExp(`${TASK}[^]*3100[^]*2 open notes`))
    expect(record.flow?.slots.map((s) => [s.key, s.cards[0]?.state])).toEqual([['build', 'done'], ['review', 'done'], ['merge', 'done']])
    // No agent is left to read: the PR still proves the change and the merge.
    expect(recordOf({ ...r, agents: [], hosted: [] }, TASK).flow?.slots.map((s) => s.cards[0]?.state)).toEqual(['done', 'done', 'done'])
    // The user's own name wins, and nothing was left.
    const clean = { ...r, model: repo({}).model, branches: [], claims: [], saved: [saved({ ref: TASK, name: 'My scroll', nameFrom: 'user' })] }
    expect(recordOf(clean, TASK)).toMatchObject({ name: 'My scroll', left: [] })
    expect(recordOf(repo({ refs: ['alpha'] }), 'alpha')).toMatchObject({ name: 'Alpha', about: 'Plan', left: [] })
  })

  test('no card of it works, also when the user archives it while Claude does, and JSON keeps it the same', () => {
    const works = { hosted: [app({ turn: WORKING, plans: [{ slug: 'alpha', at: 1 }] })] }
    const live = (type: string, ref: string) => [agent('x', type, ref, 5, 1, { ended: false })]
    const talk = (skill: HostedSession['skill'], kind: SavedRun['kind'], turn: HostedSession['turn'] = WORKING) => repo({ hosted: [app({ skill, turn })], saved: [saved({ kind })] })
    const rests = { state: 'ended' as const, why: 'done' as const, at: NOW - MIN, shells: 1 }
    const cases: [BoardRepo, string, string][] = [
      [repo({ ...works, refs: [TASK], agents: live('engineer', TASK) }), TASK, 'Task'],
      [repo({ refs: [TASK], agents: live('reviewer', TASK), prs: [pr(36, 'open', TASK)] }), TASK, 'Task'],
      [repo({ ...works, refs: ['alpha'], agents: live('researcher', 'alpha') }, { status: 'active', sprint: 'active' }), 'alpha', 'Plan'],
      [talk('plain', 'talk'), 'id', 'Talk'],
      [talk('research', 'work'), 'id', 'Research'],
      // The end of its session takes its background command with it.
      [talk('plain', 'talk', rests), 'id', 'Talk'],
      [{ ...talk('research', 'work'), refs: ['gone'], saved: [saved({ ref: 'gone' })] }, 'gone', 'Plan'],
    ]
    for (const [r, name, about] of cases) {
      const record = recordOf(r, name)
      expect(record.about, name).toBe(about)
      expect(record.name).not.toBe('')
      const cards = record.flow?.slots.flatMap((s) => s.cards) ?? []
      if (name !== 'gone') expect(cards.length).toBeGreaterThan(0)
      expect(cards.filter((c) => c.state === 'live' || c.state === 'idle' || c.still !== undefined || /so far|works|prepares|is at work/.test(`${c.detail} ${c.log?.time}`))).toEqual([])
      expect(JSON.parse(JSON.stringify(record))).toStrictEqual(record)
    }
  })
})
