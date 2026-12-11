import { describe, expect, it } from 'vitest'
import { loadFixture } from '../test/load-fixture.ts'
import type { BoardRepo, PrStatus } from './board.ts'
import { BLOCKED_DETAIL, emptyMessage, entryRows, nextStepItems, NO_STATE, START_DETAIL, START_TITLE, waitingEntries, type NextStepItem } from './next-steps.ts'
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
