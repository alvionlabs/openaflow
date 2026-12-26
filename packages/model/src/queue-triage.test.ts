import { describe, expect, it } from 'vitest'
import type { BoardRepo, PrStatus } from './board.ts'
import { parseQueue } from './pod-flow/model.ts'
import { closeText, doneReason, keepText, triage, valueInUse, withResolution } from './queue-triage.ts'
import { buildRepoModel, type QueueItem } from './run-model.ts'

const README = '# pod docs\n\npod docs: 2\n'

const plan = (slug: string, status: string, sprints: [string, string][]) =>
  [
    `# Plan: ${slug}`,
    '',
    `_Generated: 2026-10-21 · Status: ${status} · Grilled-with: grilling_`,
    '',
    '## Sprint sequence',
    '',
    '| Sprint | Goal | Status | Depends on |',
    '|--------|------|--------|------------|',
    ...sprints.map(([s, st]) => `| ${s} | goal | ${st} | — |`),
    '',
  ].join('\n')

const sprintDoc = (slug: string, from: string, rows: string[] = []) =>
  [
    `# Sprint: ${slug}`,
    '',
    `_From plan: pod-docs/plans/${from}.md · Slug: ${slug} · Status: active_`,
    '',
    '| Wave | Slice | Title | Branch | PR | Status | Confidence | Depends on |',
    '|------|-------|-------|--------|----|--------|------------|------------|',
    ...rows,
    '',
  ].join('\n')

// Plan old's archived sprint: wave 1 merged as #11, wave 2 as #12. The final PR is #20.
const OLD_SLICES = ['| 1 | A1 | a | one-A1 | #11 | merged | high | — |', '| 2 | A2 | b | one-A2 | #12 | merged | high | A1 |']

// `old` is archived; `live` is active with sprint `first` archived (done) and `second` active.
const HANDBACK_OLD = '- `[2026-10-20 · PENDING · orchestrator → human · plan: old]` plan old complete — final PR https://github.com/x/r/pull/20, review pass, 2 open entries sorted in the hand-back. **Resolution:** pending'
const HANDBACK_BOLD = '- `[2026-10-20 · PENDING · orchestrator → human · plan: old]` **Plan `old` complete** — final PR https://github.com/x/r/pull/20, review still failing, 0 open entries sorted in the hand-back. **Resolution:** pending'
const DOOR = '- `[2026-10-20 · PENDING · orchestrator → human · plan: old]` one-way door in PR #12 — drops the table that PR #11 added, undo: restore the dump. **Resolution:** pending'
const DOOR_FROM_ENGINEER = '- `[2026-10-20 · PENDING · engineer → human · plan: old]` one-way door in PR #12 — drops the old table, undo: none. **Resolution:** pending'
const BLOCKED_NAMES_PR = '- `[2026-10-20 · BLOCKED · orchestrator → human · plan: old]` the wave check fails on top of PR #12. **Resolution:** pending'
// Gates of an older pod: plain notes now.
const GATE4_OLD = '- `[2026-10-20 · BLOCKED · orchestrator → human · plan: old]` gate 4 (wave-check-failed): wave 2 smoke failed. **Resolution:** pending'
const GATE6_WAVE_OLD = '- `[2026-10-20 · PENDING · orchestrator → human · plan: old]` gate 6 (escalation-valve): wave 2 PR https://github.com/x/r/pull/12 held for you to merge. **Resolution:** pending'
const GATE7_OLD = '- `[2026-10-20 · PENDING · orchestrator → human · plan: old]` gate 7 (plan-complete): plan old merged to `pod-staging` (final PR https://github.com/x/r/pull/20); review it and merge the staging PR https://github.com/x/r/pull/21 to `main` when ready. **Resolution:** pending'
const DECISION = '- `[2026-10-21 · PENDING · engineer → human · plan: live]` decision: which colour for the badge? Value in use: white. Answer to change it. **Resolution:** pending'
const DONE_WITH_VALUE = '- `[2026-10-20 · PENDING · orchestrator → human · plan: old]` one-way door in PR #12 — renames a table, undo: rename it back. Value in use: skip A1. **Resolution:** pending'
const PLAIN = '- `[2026-10-21 · PENDING · engineer → human · plan: live]` someday: tidy the logs. **Resolution:** pending'
const ANSWERED_DOOR = '- `[2026-10-20 · PENDING · orchestrator → human · plan: old]` one-way door in PR #12 — A1, undo: none. **Resolution:** pending **Answer (human):** rerun'
const TO_POD = '- `[2026-10-20 · BLOCKED · engineer → orchestrator · plan: old]` gate 1 (blocked-concern): for pod. **Resolution:** pending'
const BLOCKED_VALUE = '- `[2026-10-21 · BLOCKED · engineer → human · plan: live]` decision: which store? Value in use: SQLite. **Resolution:** pending'
const VALUE_TO_POD = '- `[2026-10-21 · PENDING · engineer → orchestrator · plan: live]` decision: x. Value in use: y. **Resolution:** pending'

const ALL = [HANDBACK_OLD, HANDBACK_BOLD, DOOR, DOOR_FROM_ENGINEER, BLOCKED_NAMES_PR, GATE4_OLD, GATE6_WAVE_OLD, GATE7_OLD, DECISION, DONE_WITH_VALUE, PLAIN, ANSWERED_DOOR, TO_POD, VALUE_TO_POD, BLOCKED_VALUE]

function repo(prs: PrStatus[] = []): BoardRepo {
  const model = buildRepoModel({
    'pod-docs/README.md': README,
    'pod-docs/plans/archive/old.md': plan('old', 'archived', [['one', 'done']]),
    'pod-docs/plans/live.md': plan('live', 'active', [
      ['first', 'done'],
      ['second', 'active'],
    ]),
    'pod-docs/sprints/archive/one.md': sprintDoc('one', 'old', OLD_SLICES),
    'pod-docs/sprints/archive/first.md': sprintDoc('first', 'live'),
    'pod-docs/sprints/second.md': sprintDoc('second', 'live', ['| 1 | A1 | a | second-A1 | #11 | pushed | high | — |']),
    'pod-docs/handoff-queue.md': ['# Handoff Queue', '', ...ALL, ''].join('\n'),
  })
  return { id: 'id', name: 'r', path: '/r', source: 'registered', model, agents: [], prs, claims: [] }
}

const pr = (number: number, state: PrStatus['state']): PrStatus => ({ number, state, checks: 'none', checkedAt: 1 })
const entry = (r: BoardRepo, line: string): QueueItem => r.model.queue.find((e) => e.line === line.trim())!

describe('done when its PR merged', () => {
  it('a plan-complete entry is done once gh says its final PR merged, whatever the plan is now', () => {
    for (const line of [HANDBACK_OLD, HANDBACK_BOLD]) {
      for (const prs of [[], [pr(20, 'open')], [pr(20, 'closed')], [pr(21, 'merged')]]) expect(doneReason(repo(prs), entry(repo(prs), line)), JSON.stringify(prs)).toBeUndefined()
      const merged = repo([pr(20, 'merged')])
      expect(doneReason(merged, entry(merged, line))).toBe('PR #20 merged')
      expect(triage(merged, entry(merged, line))).toEqual({ done: 'PR #20 merged' })
    }
  })

  it('a door entry is done once gh says its PR merged, not another PR its text names', () => {
    const other = repo([pr(11, 'merged'), pr(12, 'open')])
    expect(doneReason(other, entry(other, DOOR))).toBeUndefined()
    const merged = repo([pr(12, 'merged')])
    expect(doneReason(merged, entry(merged, DOOR))).toBe('PR #12 merged')
  })

  it('no other entry is, though it names a merged PR or its plan is archived', () => {
    const r = repo([pr(11, 'merged'), pr(12, 'merged'), pr(20, 'merged'), pr(21, 'merged')])
    for (const line of [GATE4_OLD, GATE6_WAVE_OLD, GATE7_OLD, BLOCKED_NAMES_PR, DOOR_FROM_ENGINEER]) expect(doneReason(r, entry(r, line)), line).toBeUndefined()
  })
})

describe('value in use', () => {
  it('reads the value up to the end of its sentence', () => {
    expect(valueInUse('decision: which colour? Value in use: white. Answer to change it.')).toBe('white')
    expect(valueInUse('Value in use: leave it (PR https://github.com/x/r/pull/3). Then more.')).toBe('leave it (PR https://github.com/x/r/pull/3)')
    expect(valueInUse('Value in use: "2732" on phones; change it in `src/features/levelView.tsx`.')).toBe('"2732" on phones; change it in src/features/levelView.tsx')
    expect(valueInUse('Value in use: keep it')).toBe('keep it')
    expect(valueInUse('Value in use: keep it! Then more.')).toBe('keep it')
  })

  it('reads lowercase and backticks', () => {
    expect(valueInUse('pick one. value in use: `flow only`. done')).toBe('flow only')
    expect(valueInUse('pick one. `Value in use`: **these**.')).toBe('these')
    expect(valueInUse('pick one. VALUE IN USE : the first.')).toBe('the first')
  })

  it('reads nothing without a value', () => {
    expect(valueInUse('pod goes on with the value in use until you answer.')).toBeUndefined()
    expect(valueInUse('Value in use: .')).toBeUndefined()
    expect(valueInUse('Value in use:')).toBeUndefined()
    expect(valueInUse('no value here')).toBeUndefined()
  })
})

describe('triage', () => {
  it('done wins over a value in use', () => {
    const r = repo([pr(12, 'merged')])
    expect(triage(r, entry(r, DONE_WITH_VALUE))).toEqual({ done: 'PR #12 merged' })
    expect(triage(r, entry(r, DECISION))).toEqual({ keep: 'white' })
    expect(triage(r, entry(r, PLAIN))).toEqual({})
  })

  it('Keep only on a PENDING: a BLOCKED halts pod and needs a real answer', () => {
    const r = repo()
    expect(triage(r, entry(r, BLOCKED_VALUE))).toEqual({})
  })

  it('only for entries you can answer', () => {
    const r = repo([pr(12, 'merged')])
    // Answered, or routed to pod: nothing to close or keep.
    expect(triage(r, entry(r, ANSWERED_DOOR))).toEqual({})
    expect(triage(r, entry(r, TO_POD))).toEqual({})
    expect(triage(r, entry(r, VALUE_TO_POD))).toEqual({})
  })
})

describe('the resolution', () => {
  it('replaces pending and keeps the rest of the line', () => {
    const line = DECISION.trim()
    const out = withResolution(line, keepText('2026-10-31', 'white'))
    expect(out).toBe(line.replace('**Resolution:** pending', '**Resolution:** 2026-10-31 — kept: white'))
    expect(parseQueue(out!)[0]!.isPending).toBe(false)
    expect(withResolution('- `[x · PENDING · a → human]` b **Resolution:** pending (sorted)', 'T')).toBe('- `[x · PENDING · a → human]` b **Resolution:** T (sorted)')
    expect(closeText('2026-10-31', 'plan old is archived')).toBe('2026-10-31 — closed from the board: plan old is archived')
  })

  it('reads nothing on a line that is not pending', () => {
    expect(withResolution('- `[x · PENDING · a → human]` b **Resolution:** 2026-10-20 — fixed', 'T')).toBeUndefined()
    expect(withResolution('- `[x · PENDING · a → human]` b', 'T')).toBeUndefined()
  })
})
