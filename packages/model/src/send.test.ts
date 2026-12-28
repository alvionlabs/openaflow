import { describe, expect, test } from 'vitest'
import { withAppSession } from '../test/load-fixture.ts'
import type { AgentRun, AutoToggleView, BoardRepo, HostedSession, PrStatus, SessionTurn } from './board.ts'
import { buildRepoModel, type RepoFiles } from './run-model.ts'
import { runReplies } from './replies.ts'
import { listRuns } from './runs.ts'
import { autoDue, autoWillSend, runStep, sendText, type SendWord } from './send.ts'
import { waitingPrs } from './waiting-prs.ts'

// Every snapshot is built inline: test/no-io.test.ts scans this folder, so no file reads here.

const NOW = Date.UTC(2026, 11, 26, 12)
const MIN = 60_000
/** When the session's turn ended. */
const AT = NOW - 5 * MIN

type Row = [wave: number, code: string, pr: string, status: string]
type Opts = { autopilot?: boolean; sprints?: [slug: string, status: string][]; rows?: Row[]; queue?: string[] }

/** Plan alpha, by default with sprint one in progress. */
function files({ autopilot, sprints = [['one', 'active']], rows, queue = [] }: Opts): RepoFiles {
  const mark = autopilot ? ['<!-- autopilot-run: started=2026-12-26T00:00:00Z sprints=1 waves=1 -->', ''] : []
  const out: RepoFiles = {
    'pod-docs/README.md': '# pod docs\n\npod docs: 2\n',
    'pod-docs/plans/alpha.md': ['# Plan: Alpha', '', '_Generated: 2026-12-01 · Status: active_', '', ...mark, '## Sprint sequence', '', '| Sprint | Goal | Status | Depends on |', '|---|---|---|---|', ...sprints.map(([s, st]) => `| ${s} | g | ${st} | — |`), ''].join('\n'),
    'pod-docs/handoff-queue.md': queue.join('\n'),
  }
  if (sprints[0]![1] !== 'planned') {
    const board = (rows ?? [[1, 'A1', '—', 'in progress']]).map(([w, code, pr, status]) => `| ${w} | ${code} | T | one-${code} | ${pr} | ${status} | — |`)
    out['pod-docs/sprints/one.md'] = ['# Sprint: one', '', `_From plan: pod-docs/plans/alpha.md · Slug: one · Status: ${sprints[0]![1]} · Generated: 2026-12-01_`, '', ...mark, '## Status board', '', '| Wave | Slice | Title | Branch | PR | Status | Depends on |', '|---|---|---|---|---|---|---|', ...board, ''].join('\n')
  }
  return out
}

const base = (o: Opts = {}, extra: Partial<BoardRepo> = {}): BoardRepo => ({ id: 'r', name: 'r', path: '/r', source: 'registered', model: buildRepoModel(files(o)), agents: [], prs: [], claims: [], ...extra })
type End = Extract<SessionTurn, { state: 'ended' }>
const ended = (why: End['why'] = 'done', atStart?: End['atStart']): Partial<HostedSession> => ({ turn: { state: 'ended', why, at: AT, ...(atStart ? { atStart } : {}) } })
const closed = (over: Partial<HostedSession> = {}): Partial<HostedSession> => ({ state: 'ended', resume: 'ok', ...over })
/** The repo with one session `m` that named the run. */
const on = (repo: BoardRepo, over: Partial<HostedSession>, run = 'alpha') => withAppSession(repo, run, { marker: 'm', ...over })
const step = (repo: BoardRepo, run = 'alpha') => runStep(repo, run, NOW)
const send = (word: SendWord, key: string, marker = 'm') => ({ kind: 'send', send: { word, key, marker } })
const resume = (word: SendWord, marker = 'm') => ({ kind: 'resume', marker, word })

const gh = (number: number, state: PrStatus['state'], over: Partial<PrStatus> = {}): PrStatus => ({ number, state, checks: 'pass', checkedAt: NOW, ...over })
const line = (type: string, fields: string, body: string, answer?: string) =>
  `- \`[2026-12-26 · ${type} · orchestrator → human · ${fields}]\` ${body} **Resolution:** pending${answer === undefined ? '' : ` **Answer (human):** ${answer}`}`
const BLOCKED = line('BLOCKED', 'plan: alpha', 'Halted at gate 1.')
const ANSWERED = line('BLOCKED', 'plan: alpha', 'Halted at gate 1.', 'retry')
const NOTE = line('PENDING', 'plan: alpha', 'Pick a format.', 'csv')
const COMPLETE = line('PENDING', 'plan: alpha', 'plan alpha complete — final PR https://github.com/o/r/pull/12, review pass, 0 open entries')
const PUSHED: Row[] = [[1, 'A1', '[#7](https://github.com/o/r/pull/7)', 'pushed']]
const DONE: Opts = { sprints: [['one', 'done']], rows: [[1, 'A1', 'merged', 'done']], queue: [COMPLETE] }
const STOP = `stop:m:${AT}`
const LIMIT = `limit:m:${AT}`

const TASK = 'task-scroll'
const task = (state: PrStatus['state'], over: Partial<PrStatus> = {}, queue: string[] = []) =>
  base({ queue }, {
    claims: [{ portBase: 3100, repoPath: '/r', plan: TASK }],
    prs: [gh(36, state, { branch: TASK, ...over })],
    agents: [{ id: 'rev', session: 's', type: 'pod:reviewer', kind: 'task', branch: TASK, tokens: 0, ended: true, startedAt: NOW - 30 * MIN, lastAt: NOW - 20 * MIN }],
  })

test('the word a run gets', () => {
  const auto = { autopilot: true }
  // A run that works or asks gets none, also when another session of it stopped. Nor does one whose session said nothing yet.
  for (const turn of [{ state: 'working', at: AT }, { state: 'asks', at: AT }] as const) {
    expect(step(on(base(auto), { turn }))).toBeUndefined()
    expect(step(on(on(base(auto), { turn, marker: 'other', sessionId: 'o' }), ended()))).toBeUndefined()
  }
  expect(step(on(base(auto), { state: 'starting' }))).toBeUndefined()
  expect(step(base(auto))).toBeUndefined()

  // An empty conversation: only a command that finds its place in the docs. Its rule comes before every other.
  for (const start of ['startup', 'clear'] as const) {
    expect(step(on(base(auto), ended('done', start)))).toEqual(send('autopilot', LIMIT))
    expect(step(on(base({ ...auto, queue: [BLOCKED] }), ended('done', start)))).toBeUndefined()
    expect(step(on(base({ ...DONE, ...auto }, { prs: [gh(12, 'merged')], claims: [{ portBase: 1, repoPath: '/r', plan: 'alpha' }] }), ended('done', start)))).toBeUndefined()
    expect(step(on(base({ rows: PUSHED }, { prs: [gh(7, 'merged')] }), ended('done', start)))).toBeUndefined()
    expect(step(on(base(), ended('error', start)))).toBeUndefined()
  }

  // A PR that merged, before a stop's own word and before the end of the plan.
  expect(step(on(base({ rows: PUSHED }, { prs: [gh(7, 'merged')] }), ended()))).toEqual(send('continue', 'wave-merged:7'))
  expect(step(on(base({ ...auto, rows: PUSHED }, { prs: [gh(7, 'merged')] }), ended('error')))).toEqual(send('continue', 'wave-merged:7'))
  expect(step(on(base(DONE, { prs: [gh(12, 'merged')], branches: [] }), ended()))).toBeUndefined() // pod cleaned up: the plan is off the list
  expect(step(on(base(DONE, { prs: [gh(12, 'merged')], branches: ['alpha'] }), ended()))).toEqual(send('continue', 'final-merged:12'))
  expect(step(on(base(DONE, { prs: [gh(12, 'merged')], claims: [{ portBase: 1, repoPath: '/r', plan: 'alpha' }] }), ended()))).toEqual(send('continue', 'final-merged:12'))
  expect(step(on(task('merged'), ended(), TASK), TASK)).toEqual(send('continue', 'fix-merged:36'))

  // Held, whatever the stop was: a BLOCKED, the plan's hand-back, a PR to merge.
  const held: [BoardRepo, string][] = [
    [base({ ...auto, queue: [BLOCKED] }), 'alpha'],
    [base({ queue: [NOTE, BLOCKED] }), 'alpha'],
    [base(DONE, { prs: [gh(12, 'open')] }), 'alpha'],
    [base({ ...auto, rows: PUSHED }, { prs: [gh(7, 'open')] }), 'alpha'],
    [task('open'), TASK],
    [task('open', { checks: 'fail' }, [line('BLOCKED', `slice: ${TASK}`, 'No access.')]), TASK],
  ]
  for (const [repo, run] of held) {
    for (const over of [ended(), ended('error'), ended('interrupted'), ended('done', 'resume'), closed()]) expect(step(on(repo, over, run), run)).toBeUndefined()
  }
  // A one-off run's own BLOCKED holds it with no PR too.
  expect(step(on({ ...task('open', {}, [line('BLOCKED', `slice: ${TASK}`, 'No access.')]), prs: [] }, ended('error'), TASK), TASK)).toBeUndefined()

  // Halted, and you answered: pod reads the answer on `continue`, under autopilot too.
  for (const o of [{}, auto]) {
    const halted = step(on(base({ ...o, queue: [ANSWERED] }), ended()))
    expect(halted).toMatchObject({ kind: 'send', send: { word: 'continue', marker: 'm' } })
    expect(halted?.kind === 'send' && halted.send.key).toMatch(/^answered:alpha:1:/)
  }

  // The final PR merged too: the answer is still what pod waits for.
  expect(step(on(base({ ...DONE, queue: [COMPLETE, ANSWERED] }, { prs: [gh(12, 'merged')] }), ended()))).toMatchObject({ send: { word: 'continue' } })

  // Finished: the final PR merged and pod left nothing to clean up. Its next sprint is still planned, so the plan is listed.
  for (const o of [{}, auto]) {
    const finished = base({ ...o, sprints: [['one', 'planned'], ['two', 'planned']] }, { prs: [gh(12, 'merged', { branch: 'alpha' })] })
    for (const over of [ended(), ended('error'), ended('done', 'clear'), closed()]) expect(step(on(finished, over))).toBeUndefined()
  }

  // An API error and an interrupt, on each kind of run.
  for (const why of ['error', 'interrupted'] as const) {
    expect(step(on(base(auto), ended(why)))).toEqual(send('continue', STOP))
    expect(step(on(base(), ended(why)))).toEqual(send('continue', STOP))
    expect(step(on(task('closed'), ended(why), TASK), TASK)).toEqual(send('continue', STOP))
  }
  // Autopilot's safety limit, also after a Resume, and with a note you answered.
  expect(step(on(base(auto), ended()))).toEqual(send('autopilot', LIMIT))
  expect(step(on(base({ ...auto, queue: [NOTE] }), ended('done', 'resume')))).toEqual(send('autopilot', LIMIT))
  // The replies pod waits for.
  expect(step(on(base({ sprints: [['one', 'done'], ['two', 'planned']], rows: [[1, 'A1', 'merged', 'done']] }), ended()))).toEqual(send('continue', 'sprint-done:one'))
  expect(step(on(base({ sprints: [['one', 'planned']] }), ended('done', 'resume')))).toEqual(send('go', 'not-started:alpha'))
  // A resumed session that waits for nothing else; and one that stopped by itself, which only you can read.
  expect(step(on(base(), { ...ended('done', 'resume'), prompted: false }))).toEqual(send('continue', STOP))
  expect(step(on(base(), ended()))).toBeUndefined()

  // A closed session: Resume first, then the word it gets once it is back. Not when Resume can't start it.
  expect(step(on(base(auto), closed(ended('error'))))).toEqual(resume('autopilot'))
  expect(step(on(base(), closed(ended())))).toEqual(resume('continue'))
  expect(step(on(base({ sprints: [['one', 'planned']] }), closed({ state: 'stopped' })))).toEqual(resume('go'))
  for (const why of ['no folder', 'no conversation', 'in use', undefined] as const) expect(step(on(base(auto), { state: 'ended', ...(why ? { resume: why } : {}) }))).toBeUndefined()
})

// The answer changes how a run looks (`planState`), and nothing that is listed, offered, or typed.
test('a run that the server names gets `continue` for its cleanup, and nothing once that is over', () => {
  const STAGING_PR = gh(13, 'open', { branch: 'pod-staging' })
  const merged = [gh(12, 'merged', { branch: 'alpha', base: 'pod-staging', mergedAt: AT - MIN })]
  const toggle = { repoId: 'r', run: 'alpha' }
  const both = (repo: BoardRepo) => [step(repo), autoWillSend(repo, toggle, NOW)]
  const named = (extra: Partial<BoardRepo>, over: Partial<HostedSession> = {}, o: Opts = DONE) => on(base(o, { refs: ['alpha'], branches: ['alpha'], prs: merged, ...extra }), { ...ended(), ...over })
  const clean = { word: 'continue', key: 'final-merged:12', marker: 'm' }
  expect(both(named({}))).toEqual([{ kind: 'send', send: clean }, clean])
  // pod closed its entry, and the port claim is still there: the cleanup is still to do.
  const closedEntry: Opts = { ...DONE, queue: [COMPLETE.replace('pending', 'merged')] }
  expect(both(named({ claims: [{ portBase: 3000, repoPath: '/r', plan: 'alpha' }] }, {}, closedEntry))).toEqual([{ kind: 'send', send: clean }, clean])
  // Cleaned up, by either sign, while the staging PR still waits: no second `continue`.
  expect(both(named({ branches: [], prs: [...merged, STAGING_PR] }))).toEqual([undefined, undefined])
  expect(both(named({ prs: [...merged, STAGING_PR] }, { continuedAt: AT }))).toEqual([undefined, undefined])
  // Finished: nothing, whatever the files say.
  const saved = [{ id: 'a', kind: 'work' as const, ref: 'alpha', startedAt: 1, sessions: ['m'], finishedAt: NOW }]
  for (const o of [DONE, { ...DONE, queue: [ANSWERED] }, { autopilot: true }]) expect(both(named({ saved }, {}, o)), JSON.stringify(o)).toEqual([undefined, undefined])
  expect(both(named({ saved, prs: [] }, {}, { autopilot: true }))).toEqual([undefined, undefined])
  // A staging PR that another plan opens later isn't this run's.
  const later = { prs: [...merged, STAGING_PR] }
  expect([waitingPrs(named(later), NOW).length, waitingPrs(named({ ...later, saved }), NOW).length]).toEqual([1, 0])
  const oneOff = { ...task('merged', { mergedAt: AT - MIN }), refs: [TASK] }
  expect(step(on({ ...oneOff, branches: [TASK] }, ended(), TASK), TASK)).toEqual(send('continue', 'fix-merged:36'))
  expect(step(on({ ...oneOff, branches: [] }, ended(), TASK), TASK)).toBeUndefined()
})

test('an answered BLOCKED', () => {
  const toYou = ANSWERED.replace('orchestrator → human', 'engineer → human')
  const pushed = { rows: PUSHED, autopilot: true }
  const alive: AgentRun[] = [{ id: 'e', session: 'm', type: 'pod:engineer', plan: 'alpha', sprint: 'one', slice: 'A1', tokens: 0, ended: false, startedAt: NOW - 90 * MIN, lastAt: NOW - 45 * MIN }]
  const listed = (repo: BoardRepo) => listRuns({ generatedAt: NOW, gh: 'ok', repos: [repo] }, NOW).some((r) => r.plan === 'alpha')
  const signals = (repo: BoardRepo) => runReplies(repo, 'alpha', NOW).map((r) => r.signal)
  const auto = (repo: BoardRepo) => autoWillSend(repo, { repoId: 'r', run: 'alpha' }, NOW)

  // Every sprint is done and nothing else keeps the plan: only the halt lists it, answered or not.
  const over = (queue: string[], extra: Partial<BoardRepo>, status = 'active') => {
    const docs = files({ sprints: [['one', 'done']], rows: [[1, 'A1', 'merged', 'done']], queue })
    docs['pod-docs/plans/alpha.md'] = docs['pod-docs/plans/alpha.md']!.replace('Status: active', `Status: ${status}`)
    return on({ ...base({}, extra), model: buildRepoModel(docs) }, ended())
  }
  expect([[], [BLOCKED], [ANSWERED]].map((queue) => listed(over(queue, { branches: [] })))).toEqual([false, true, true])
  const claims = [{ portBase: 1, repoPath: '/r', plan: 'alpha' }]
  expect([[], [BLOCKED], [ANSWERED]].map((queue) => listed(over(queue, { claims }, 'archived')))).toEqual([false, true, true])
  // A halt hides the reply of a merge, answered or not.
  const mergedToo = on(base({ rows: PUSHED, queue: [ANSWERED] }, { prs: [gh(7, 'merged')] }), ended())
  expect(signals(mergedToo)).toEqual(['answered'])

  for (const line of [ANSWERED, toYou]) {
    for (const o of [{}, { autopilot: true }]) {
      const repo = on(base({ ...o, queue: [line] }), ended())
      const key = `answered:alpha:1:${line === ANSWERED ? '82f925f4' : 'ed9ae2c9'}`
      expect(signals(repo)).toEqual(['answered'])
      expect(step(repo)).toEqual(send('continue', key))
      expect(auto(repo)).toEqual({ word: 'continue', key, marker: 'm' })
      // Once for an answer, and never into a session that works or asks, or after an error.
      expect(autoWillSend(repo, { repoId: 'r', run: 'alpha', answeredKeys: [key] }, NOW)).toBeUndefined()
      for (const turn of [{ state: 'working', at: AT }, { state: 'asks', at: AT }] as const) {
        const busy = on(base({ ...o, queue: [line] }), { turn })
        expect([signals(busy), step(busy), auto(busy)]).toEqual([[], undefined, undefined])
      }
      expect(auto(on(base({ ...o, queue: [line] }), ended('error')))).toBeUndefined()
      // An engineer that has been quiet for 45 minutes holds the reply of another run back, and never this one.
      expect(signals(on(base({ ...o, queue: [line] }, { agents: alive }), {}))).toEqual(['answered'])
      // Another BLOCKED with no answer: nothing to send.
      const both = on(base({ ...o, queue: [line, BLOCKED] }), ended())
      expect([signals(both), step(both), auto(both)]).toEqual([[], undefined, undefined])
    }
  }
  // Autopilot halted on its wave PR: `continue` is how it goes on, also with an agent that wrote lately. But the open PR is yours first.
  const recent = alive.map((a) => ({ ...a, ended: true, lastAt: NOW - 10 * MIN }))
  const halted = (over: Partial<HostedSession>) => on(base({ ...pushed, queue: [ANSWERED] }, { agents: recent, prs: [gh(7, 'open')] }), over)
  expect(signals(halted({}))).toEqual(['answered'])
  expect(signals(halted(ended()))).toEqual(['answered'])
  expect([step(halted(ended())), auto(halted(ended()))]).toEqual([undefined, undefined])
})

test('the target session', () => {
  // The planning session named the plan at 10 and stays open; another session builds it.
  const planning = { marker: 'planning', sessionId: 'p', plans: [{ slug: 'alpha', at: 10 }], turn: { state: 'ended', why: 'done', at: NOW - 2 * MIN } as const }
  const builder = (lastAt: number): AgentRun => ({ id: 'a', session: 'b', type: 'pod:engineer', plan: 'alpha', tokens: 0, ended: true, startedAt: 20, lastAt })
  const both = (over: Partial<HostedSession>, agents: AgentRun[] = []) =>
    on(on(base({ autopilot: true }, { agents }), planning), { marker: 'builds', sessionId: 'b', plans: [{ slug: 'alpha', at: 20 }], ...over })
  // By the name's time, though the planning session's turn is newer, and it started later.
  expect(step(both(ended()))).toEqual(send('autopilot', `limit:builds:${AT}`, 'builds'))
  // By an agent's last line, with no name at all.
  expect(step(both({ ...ended(), plans: [] }, [builder(30)]))).toEqual(send('autopilot', `limit:builds:${AT}`, 'builds'))
  expect(step(both({ ...ended(), plans: [] }, [builder(5)]))).toMatchObject({ send: { marker: 'planning' } })
  // The one that builds has closed: it resumes. The word still doesn't go to the open planning session.
  expect(step(both(closed()))).toEqual(resume('autopilot', 'builds'))
  expect(step(both(closed({ resume: 'no conversation' })))).toBeUndefined()
  // Two that touched it at the same time: the open one.
  expect(step(both(closed({ plans: planning.plans })))).toMatchObject({ kind: 'send', send: { marker: 'planning' } })
})

describe('what Auto-continue may send', () => {
  const merged = (over = ended()) => on(base({ rows: PUSHED }, { prs: [gh(7, 'merged')] }), over)
  const toggle = (over: Partial<AutoToggleView> = {}): AutoToggleView => ({ repoId: 'r', run: 'alpha', ...over })
  const due = (repo: BoardRepo, over: Partial<AutoToggleView> = {}) => autoDue({ generatedAt: NOW, gh: 'ok', repos: [repo], autoContinue: [toggle(over)] }, NOW)

  test('once for a merge', () => {
    const word = { word: 'continue', key: 'wave-merged:7', marker: 'm' }
    expect(due(merged())).toEqual([{ ...word, repoId: 'r', run: 'alpha' }])
    expect(autoWillSend(merged(), toggle(), NOW)).toEqual(word)
    // Sent, or its toggle is off, or its repo is gone: nothing.
    expect(due(merged(), { lastKey: 'wave-merged:7' })).toEqual([])
    expect(due(merged(), { lastKey: 'wave-merged:6' })).toHaveLength(1)
    expect(due(merged(), { repoId: 'gone' })).toEqual([])
    expect(autoDue({ generatedAt: NOW, gh: 'ok', repos: [merged()] }, NOW)).toEqual([])
    // An answer it already sent, though another stop came between.
    const answered = on(base({ queue: [ANSWERED] }), ended())
    const { key } = due(answered)[0]!
    expect(due(answered, { lastKey: 'wave-merged:7', answeredKeys: [key] })).toEqual([])
    // A one-off run's merge from days ago.
    const old = (mergedAt: number) => due(on(task('merged', { mergedAt }), ended(), TASK), { run: TASK })
    expect(old(NOW - MIN)).toHaveLength(1)
    expect(old(NOW - 24 * 60 * MIN)).toEqual([])
  })

  test('never at the safety limit, after an error, an interrupt, a Resume, or a /clear, or for go', () => {
    const never: [string, BoardRepo, SendWord | 'resume' | undefined][] = [
      ['the safety limit', on(base({ autopilot: true }), ended()), 'autopilot'],
      ['an error', on(base(), ended('error')), 'continue'],
      ['an error after a merge', merged(ended('error')), 'continue'],
      ['an interrupt after a merge', merged(ended('interrupted')), 'continue'],
      ['a Resume', on(base(), ended('done', 'resume')), 'continue'],
      ['a Resume after a merge', merged(ended('done', 'resume')), 'continue'],
      ['a /clear after a merge', merged(ended('done', 'clear')), undefined],
      ['a /clear under autopilot', on(base({ autopilot: true }), ended('done', 'clear')), 'autopilot'],
      ['go', on(base({ sprints: [['one', 'planned']] }), ended()), 'go'],
      ['a closed session', merged(closed()), 'resume'],
    ]
    for (const [name, repo, word] of never) {
      const s = step(repo)
      // The card still offers it, so the empty list below comes from Auto-continue's own rule.
      expect(s?.kind === 'send' ? s.send.word : s?.kind, name).toBe(word)
      expect(due(repo), name).toEqual([])
    }
  })
})

test('only three texts', () => {
  expect(sendText('continue', 'alpha')).toBe('continue')
  expect(sendText('go', 'alpha')).toBe('go')
  expect(sendText('autopilot', 'run-from_board2')).toBe('/pod:autopilot run-from_board2')
  expect(sendText('autopilot', 'a'.repeat(100))).toBe(`/pod:autopilot ${'a'.repeat(100)}`)
  for (const run of ['', '--all', 'a b', 'a\r', 'a\n', 'a;rm', '../x', 'é', 'a'.repeat(101)]) expect(sendText('autopilot', run), JSON.stringify(run)).toBeUndefined()
  for (const word of ['try', 'yes', 'continue\r', 'toString']) expect(sendText(word as SendWord, 'alpha'), word).toBeUndefined()
  // A run whose name doesn't fit gets no step that nobody could type.
  const files2 = files({ autopilot: true })
  const slug = 'a'.repeat(101)
  const model = buildRepoModel(Object.fromEntries(Object.entries(files2).map(([k, v]) => [k.replace('alpha', slug), v.replace('plans/alpha.md', `plans/${slug}.md`)])))
  for (const over of [ended(), closed()]) expect(step(on({ ...base(), model }, over, slug), slug)).toBeUndefined()
  // An interrupt there still gets `continue`: that text holds no name.
  expect(step(on({ ...base(), model }, ended('error'), slug), slug)).toEqual(send('continue', STOP))
})
