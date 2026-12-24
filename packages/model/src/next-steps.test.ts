import { describe, expect, it } from 'vitest'
import { loadFixture } from '../test/load-fixture.ts'
import type { BoardRepo, Claim, PrStatus } from './board.ts'
import { BLOCKED_DETAIL, emptyMessage, entryRows, nextStepItems, NO_STATE, PLAN_DONE_DETAIL, PLAN_DONE_TITLE, START_DETAIL, START_TITLE, waitingEntries, type NextStepItem } from './next-steps.ts'
import { buildRepoModel } from './run-model.ts'
import { listRuns, type RunSummary } from './runs.ts'

// The words-only core behind web's Next step card and the desktop shell's toasts. Web's next-step.test.ts covers every
// rule through the page's layer; these cases pin what the core alone must give: no chips, the order, and the cards.

const NOW = Date.UTC(2026, 9, 20, 12)
const PLAN = 'sparring-ladder'
const QUEUE = 'pod-docs/handoff-queue.md'
const LADDER = 'pod-docs/sprints/ladder.md'

type Files = Record<string, string>
type Edit = (files: Files) => void

const entry = (type: string, route: string, fields: string, body: string) => `- \`[2026-10-19 · ${type} · ${route}${fields ? ` · ${fields}` : ''}]\` ${body} **Resolution:** pending`
const T1_BLOCKED = entry('BLOCKED', 'engineer → human', 'sprint: ladder · slice: T1', "T1 can't reach the rates file.")
const PICK = entry('PENDING', 'engineer → human', 'sprint: ladder · slice: T1', 'decision: pick the step size.')
const UNJOINED = entry('PENDING', 'orchestrator → human', '', 'Check the npm cache.')
const NOTE = entry('NOTE', 'engineer → human', 'sprint: ladder · slice: T1', 'The rates file moved.')

const onlyQueue = (...lines: string[]): Edit => (f) => {
  f[QUEUE] = ['# Handoff Queue', '', ...lines, ''].join('\n')
}
/** Started with /pod:code: no autopilot line in the plan doc or the sprint doc. */
const manual: Edit = (f) => {
  for (const doc of ['pod-docs/plans/sparring-ladder.md', LADDER]) f[doc] = f[doc]!.replace(/^<!-- autopilot-run.*-->\r?\n/m, '')
}
const t1Pushed: Edit = (f) => {
  f[LADDER] = f[LADDER]!.replace('| ladder-T1 | — | pending | — |', '| ladder-T1 | #78 | pushed | medium |')
}
const gh = (number: number, state: PrStatus['state']): PrStatus => ({ number, state, checks: 'pass', checkedAt: NOW })

function chess(edits: Edit[] = [], extra: Partial<BoardRepo> = {}): BoardRepo {
  const files = loadFixture('chess-web')
  for (const e of edits) e(files)
  return { id: 'chess', name: 'chess-web', path: '/c', source: 'registered', model: buildRepoModel(files), agents: [], prs: [], claims: [], ...extra }
}
const runOf = (repo: BoardRepo, plan: string | undefined): RunSummary => {
  const run = listRuns({ generatedAt: NOW, gh: 'ok', repos: [repo] }, NOW).find((r) => r.plan === plan)
  if (!run) throw new Error(`no run ${plan}`)
  return run
}
const all = (s: { card: NextStepItem; rest: NextStepItem[] } | undefined) => (s ? [s.card, ...s.rest] : [])

describe('next step items', () => {
  it('a blocked entry heads the card, in words only: no chip on the item or its row', () => {
    const repo = chess([onlyQueue(T1_BLOCKED)])
    const steps = nextStepItems(runOf(repo, PLAN), repo, NOW)
    expect(steps?.card).toMatchObject({ key: `entry:${T1_BLOCKED}`, tier: 'blocked', detail: BLOCKED_DETAIL, action: { kind: 'answer', repoId: 'chess', line: T1_BLOCKED } })
    expect(steps?.card).not.toHaveProperty('kind')
    expect(steps?.card.entry).not.toHaveProperty('chip')
    expect(steps?.card.entry).toMatchObject({ line: T1_BLOCKED, kind: 'other', answerable: true })
  })

  it('orders blocked, merge, reply, pending, then info; the decision before the unjoined entry', () => {
    const repo = chess([manual, onlyQueue(UNJOINED, NOTE, PICK, T1_BLOCKED), t1Pushed], { prs: [gh(78, 'open')] })
    const steps = nextStepItems(runOf(repo, PLAN), repo, NOW)
    expect(all(steps).map((i) => i.tier)).toEqual(['blocked', 'merge', 'reply', 'pending', 'pending', 'info'])
    expect(all(steps).map((i) => i.key)).toEqual([`entry:${T1_BLOCKED}`, 'pr:78', `reply:${PLAN}`, `entry:${PICK}`, `entry:${UNJOINED}`, `entry:${NOTE}`])
  })

  it('a repeated line keys its repeat #2, so a key never depends on where it sits', () => {
    const repo = chess([onlyQueue(T1_BLOCKED, T1_BLOCKED)])
    expect(all(nextStepItems(runOf(repo, PLAN), repo, NOW)).map((i) => i.key)).toEqual([`entry:${T1_BLOCKED}`, `entry:${T1_BLOCKED}#2`])
  })

  it('nothing to act on: a repo row gets the start card; an unreadable one keeps its empty message', () => {
    const files = { 'pod-docs/README.md': '# pod docs\n\npod docs: 2\n', 'pod-docs/handoff-queue.md': '' }
    const bare: BoardRepo = { id: 'notes', name: 'notes-app', path: '/n', source: 'registered', model: buildRepoModel(files), agents: [], prs: [], claims: [] }
    expect(nextStepItems(runOf(bare, undefined), bare, NOW)).toEqual({
      card: { key: 'new-session', tier: 'nothing', status: 'idle', title: START_TITLE, detail: START_DETAIL, action: { kind: 'new-session', repoId: 'notes' } },
      rest: [],
    })
    // A set-up repo with no docs in its state: the start card still, its detail names init.
    const unset: BoardRepo = { ...bare, model: buildRepoModel({ '.openaflow/': '', '.openaflow/workflows/claude-pod/': '' }) }
    const row = runOf(unset, undefined)
    expect(row.state).toBe('unsupported')
    expect(emptyMessage(row, unset)).toBe(NO_STATE)
    expect(nextStepItems(row, unset, NOW)?.card).toMatchObject({ key: 'new-session', detail: NO_STATE })
  })

  it('no run, no repo, or a run of another repo: undefined', () => {
    const repo = chess()
    const run = runOf(repo, PLAN)
    expect(nextStepItems(undefined, repo, NOW)).toBeUndefined()
    expect(nextStepItems(run, undefined, NOW)).toBeUndefined()
    expect(nextStepItems({ ...run, repoId: 'other' }, repo, NOW)).toBeUndefined()
  })

  it('entry rows map the waiting entries one to one', () => {
    const repo = chess([onlyQueue(UNJOINED, PICK, NOTE)])
    const run = runOf(repo, PLAN)
    const rows = entryRows(repo, run)
    expect(rows.map((r) => r.line)).toEqual(waitingEntries(repo, run).map((e) => e.line))
    expect(rows.map((r) => r.key)).toEqual(rows.map((r, i) => `${i}:${r.line}`))
    expect(rows.find((r) => r.line === PICK)).toMatchObject({ kind: 'decision', text: 'pick the step size.' })
    expect(entryRows(undefined, run)).toEqual([])
  })
})

// Sprint file-viewer §10: a finished plan's card opens its report.
describe('plan report', () => {
  const MIN = 60_000
  const REPORT = `#/chess/${PLAN}/file/${encodeURIComponent(`reports/${PLAN}.html`)}`
  const withReport: Edit = (f) => {
    f[`pod-docs/reports/${PLAN}.html`] = ''
  }
  const DONE = entry('PENDING', 'orchestrator → human', `plan: ${PLAN}`, `plan \`${PLAN}\` complete — read the report.`)
  const DONE_PR = entry('PENDING', 'orchestrator → human', `plan: ${PLAN}`, 'Plan complete: merge https://github.com/o/r/pull/80')
  const GATE7 = entry('PENDING', 'orchestrator → human', `plan: ${PLAN}`, 'Gate 7 plan-complete: staging PR #91 is open.')
  const HALT = entry('BLOCKED', 'orchestrator → human', `plan: ${PLAN}`, 'Gate 1: T1 is blocked, the rates file is missing.')
  const steps = (repo: BoardRepo, plan = PLAN) => nextStepItems(runOf(repo, plan), repo, NOW)!
  const sprintDone: Edit = (f) => {
    const doc = 'pod-docs/plans/sparring-ladder.md'
    f[doc] = f[doc]!.replace(/(\| ladder \|.*\| )active( \| — \|)/, '$1done$2')
  }
  const claims: Claim[] = [{ portBase: 3100, repoPath: '/c', plan: PLAN }]
  const finalMerged = gh(80, 'merged')
  const stagingOpen: PrStatus = { ...gh(91, 'open'), branch: 'pod-staging', base: 'main' }

  it('plan complete card', () => {
    const bold = entry('PENDING', 'orchestrator → human', `plan: ${PLAN}`, '**Plan complete.** Read the report.')
    for (const done of [DONE, DONE.replace(`\`${PLAN}\``, PLAN), entry('PENDING', 'orchestrator → human', `plan: ${PLAN}`, 'Plan complete. Read the report.'), bold]) {
      const plain = steps(chess([manual, onlyQueue(done)]))
      const found = steps(chess([manual, withReport, onlyQueue(done)]))
      expect(plain.card.key).toBe(`entry:${done}`)
      expect(plain.card).not.toHaveProperty('report')
      expect(found.card).toEqual({ ...plain.card, title: PLAN_DONE_TITLE, detail: PLAN_DONE_DETAIL, report: REPORT })
      expect(found.card).toMatchObject({ title: 'The plan is done', detail: 'Read what it built.' })
      expect(found.rest).toEqual(plain.rest)
    }
    // The last plan-complete entry is the hand-back: a repeat (#2) is it, so the first as the card keeps its words.
    const twice = steps(chess([manual, withReport, onlyQueue(DONE, DONE)]))
    expect(twice.card).toMatchObject({ key: `entry:${DONE}`, title: `plan ${PLAN} complete — read the report.`, report: REPORT })
    expect(twice.rest.map((i) => [i.key, i.title, 'report' in i])).toEqual([[`entry:${DONE}#2`, `plan ${PLAN} complete — read the report.`, false]])
    // Two plan-complete entries: the later one is the hand-back, so the gate 7 halt as the card keeps its own sentence.
    const two = steps(chess([manual, withReport, onlyQueue(GATE7, DONE)]))
    expect(two.card).toMatchObject({ key: `entry:${GATE7}`, title: 'Plan complete: review and merge the staging PR', report: REPORT })
    expect(two.rest.map((i) => [i.key, 'report' in i])).toEqual([[`entry:${DONE}`, false]])
  })

  it('report on other cards', () => {
    // The final PR: Merge stays the card, with its own title, and gets the report.
    const final = steps(chess([manual, withReport, onlyQueue(DONE_PR)], { prs: [gh(80, 'open')] }))
    expect(final.card).toMatchObject({ key: 'pr:80', tier: 'merge', title: 'Merge PR #80', report: REPORT })
    // The staging → main PR, once the final PR merged.
    const staging = steps(chess([manual, sprintDone, withReport, onlyQueue(DONE)], { claims, prs: [{ ...finalMerged, branch: PLAN, base: 'pod-staging', mergedAt: NOW - 60 * MIN }, stagingOpen] }))
    expect(staging.card).toMatchObject({ key: 'pr:91', title: 'Merge PR #91', report: REPORT })
    // A reply: the final PR merged and a safe session, so Send continue is the card.
    const agents = [{ id: 'e1', session: 's', type: 'pod:engineer', tokens: 0, ended: true, plan: PLAN, sprint: 'ladder', slice: 'T1', startedAt: NOW - 60 * MIN, lastAt: NOW - 40 * MIN }]
    const reply = steps(chess([manual, withReport, onlyQueue(DONE_PR)], { prs: [gh(80, 'merged')], agents }))
    expect(reply.card).toMatchObject({ tier: 'reply', title: 'Send continue', report: REPORT })
    // A blocked entry over the hand-back keeps its words too.
    const blocked = steps(chess([manual, withReport, onlyQueue(DONE, HALT)]))
    expect(blocked.card).toMatchObject({ key: `entry:${HALT}`, tier: 'blocked', report: REPORT })
    expect(blocked.card.title).not.toBe(PLAN_DONE_TITLE)
    // A gate 7 halt counts as plan complete: as the card it is the hand-back; under a Merge it adds the report.
    const gate = steps(chess([manual, withReport, onlyQueue(GATE7)]))
    expect(gate.card).toMatchObject({ key: `entry:${GATE7}`, title: PLAN_DONE_TITLE, detail: PLAN_DONE_DETAIL, report: REPORT })
    const gateMerge = steps(chess([manual, sprintDone, withReport, onlyQueue(GATE7)], { claims, prs: [{ ...finalMerged, branch: PLAN, base: 'pod-staging', mergedAt: NOW - 60 * MIN }, stagingOpen] }))
    expect(gateMerge.card).toMatchObject({ key: 'pr:91', title: 'Merge PR #91', report: REPORT })
    // The hand-back answered, waiting for pod to read it: no action is left, so the calm card carries the report.
    const live = [{ id: 'e2', session: 's2', type: 'pod:engineer', tokens: 0, ended: false, plan: PLAN, sprint: 'ladder', slice: 'T1', startedAt: NOW - 10 * MIN, lastAt: NOW }]
    const answered = steps(chess([manual, withReport, onlyQueue(`${DONE} **Answer (human):** thanks`)], { agents: live }))
    expect(answered.card).toMatchObject({ key: 'nothing', tier: 'nothing', report: REPORT })
    for (const s of [final, staging, reply, blocked, gate, gateMerge, answered]) expect(s.rest.filter((i) => 'report' in i)).toEqual([])
  })

  it('no report', () => {
    const none = (s: { card: NextStepItem; rest: NextStepItem[] }) => all(s).filter((i) => 'report' in i)
    // No report file.
    expect(none(steps(chess([manual, onlyQueue(DONE)])))).toEqual([])
    // No pending hand-back: none at all, one closed with an answer, one from an engineer, one for another plan, one that only mentions it.
    const resolved = `${DONE.replace('**Resolution:** pending', '**Answer (human):** ok **Resolution:** read by pod')}`
    const fromEngineer = entry('PENDING', 'engineer → human', `plan: ${PLAN}`, `plan ${PLAN} complete — read the report.`)
    const otherPlan = entry('PENDING', 'orchestrator → human', `plan: ${PLAN}`, 'plan old-ladder complete — read the report.')
    const mention = entry('PENDING', 'orchestrator → human', `plan: ${PLAN}`, `Is plan ${PLAN} complete?`)
    // A BLOCKED between agents is listed, but it isn't to you.
    const toEngineer = entry('BLOCKED', 'orchestrator → engineer', `plan: ${PLAN}`, `plan ${PLAN} complete.`)
    // An entry that joins no plan is no plan's hand-back, whatever it says.
    const unjoined = entry('PENDING', 'orchestrator → human', '', 'Plan complete.')
    for (const queue of [[], [resolved], [fromEngineer], [otherPlan], [mention], [toEngineer], [unjoined], [GATE7.replace('Gate 7 plan-complete', 'Gate 6 escalation-valve')]]) {
      const s = steps(chess([manual, withReport, onlyQueue(...queue)]))
      expect(none(s), queue.join()).toEqual([])
      expect(all(s).map((i) => i.title)).not.toContain(PLAN_DONE_TITLE)
    }
    // A one-off run with a report named after it: no report, and none in its rest.
    const name = 'fix-scroll'
    const fixDone = entry('PENDING', 'orchestrator → human', '', `plan ${name} complete.`)
    const fixRepo = chess([withReport, (f) => (f[`pod-docs/reports/${name}.html`] = ''), onlyQueue(fixDone, DONE)], {
      claims: [{ portBase: 3100, repoPath: '/c', plan: name }],
      agents: [{ id: 'f1', session: 's', type: 'pod:engineer', tokens: 0, ended: true, branch: name, startedAt: NOW - 60 * MIN, lastAt: NOW - 40 * MIN }],
      prs: [{ ...gh(36, 'open'), branch: name }],
    })
    const fix = steps(fixRepo, name)
    expect(runOf(fixRepo, name).fix).toBeDefined()
    expect(none(fix)).toEqual([])
    // A repo row names no plan: no report either.
    const row: RunSummary = { repoId: 'chess', repo: 'chess-web', where: 'no active plan', state: 'idle' }
    expect(none(nextStepItems(row, chess([withReport, onlyQueue(DONE)]), NOW)!)).toEqual([])
  })
})
