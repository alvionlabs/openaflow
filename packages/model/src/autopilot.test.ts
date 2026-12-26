import { describe, expect, it } from 'vitest'
import { withAppRuns, withAppSession } from '../test/load-fixture.ts'
import type { BoardRepo, PrStatus, SessionTurn } from './board.ts'
import { nextStepItems } from './next-steps.ts'
import { buildPipeline, type Pipeline } from './pipeline.ts'
import { runReplies } from './replies.ts'
import { buildRepoModel, type RepoFiles } from './run-model.ts'
import { listRuns } from './runs.ts'
import { waitingPrs } from './waiting-prs.ts'

// An autopilot run is marked by `<!-- autopilot-run: … -->` in the active sprint doc (the plan doc
// between sprints). Pod merges wave PRs itself then, so the board must not say `you merge`.
// Every snapshot is built inline: test/no-io.test.ts scans this folder, so no file reads here.

const NOW = Date.UTC(2026, 9, 25, 12)
const MARKER = '<!-- autopilot-run: started=2026-10-25T08:50:32Z sprints=0 waves=1 -->'

type Row = [wave: number, code: string, pr: string, status: string]
type Opts = { sprints?: [string, string][]; rows?: Row[] | null; sprintMarker?: string; planMarker?: string; queue?: string[] }

const pr = (n: number) => `https://github.com/o/r/pull/${n}`

function files({ sprints = [['one', 'active']], rows = [[1, 'F1', pr(9), 'pushed']], sprintMarker, planMarker, queue = [] }: Opts): RepoFiles {
  const plan = [
    '# Plan: Alpha',
    '',
    '_Generated: 2026-10-25 · Status: active_',
    ...(planMarker === undefined ? [] : [planMarker]),
    '',
    '## Sprint sequence',
    '',
    '| Sprint | Goal | Status | Depends on |',
    '|--------|------|--------|------------|',
    ...sprints.map(([s, st]) => `| ${s} | goal | ${st} | — |`),
    '',
  ].join('\n')
  const out: RepoFiles = { 'pod-docs/README.md': 'pod docs: 2\n', 'pod-docs/plans/alpha.md': plan, 'pod-docs/handoff-queue.md': queue.join('\n') }
  if (rows) {
    out['pod-docs/sprints/one.md'] = [
      '# Sprint: one',
      '',
      '_From plan: pod-docs/plans/alpha.md · Slug: one · Status: active · Generated: 2026-10-25_',
      '',
      ...(sprintMarker === undefined ? [] : [sprintMarker, '']),
      '## Status board',
      '',
      '| Wave | Slice | Title | Branch | PR | Status | Confidence | Depends on |',
      '|------|-------|-------|--------|----|--------|------------|------------|',
      ...rows.map(([w, code, p, st]) => `| ${w} | ${code} | Title ${code} | one-${code} | ${p} | ${st} | medium | — |`),
      '',
    ].join('\n')
  }
  return out
}

const repo = (o: Opts, prs: PrStatus[] = []): BoardRepo => withAppRuns({
  id: 'id-r',
  name: 'r',
  path: '/r',
  source: 'registered',
  model: buildRepoModel(files(o)),
  // pod is alive: an engineer of the plan handed back 10 minutes ago, so a pushed slice is pod's.
  agents: [{ id: 'e', session: 's', type: 'pod:engineer', tokens: 0, ended: true, plan: 'alpha', lastAt: NOW - 10 * 60_000 }],
  prs,
  claims: [],
})

// The real halt from the pod-trial run, gate 3, with the PR link shortened.
const HALT = `- \`[2026-10-25 · BLOCKED · orchestrator → human · plan: alpha · sprint: one]\` gate 3 auto-merge-fail: wave PR ${pr(9)} has no passing CI; fix Actions billing, then resume \`/pod:autopilot\`. The local wave check passed. **Resolution:** pending`
const answered = (line: string) => line.replace('**Resolution:** pending', '**Resolution:** pending **Answer (human):** billing fixed')

const build = (r: BoardRepo): Pipeline => {
  const p = buildPipeline(r, 'alpha', NOW)
  if (!p) throw new Error('no pipeline')
  return p
}
const step = (p: Pipeline, key: string) => p.stages.flatMap((s) => s.steps).find((s) => s.key === key)

describe('autopilot marker', () => {
  const autopilot = (o: Opts) => buildRepoModel(files(o)).plans[0]?.autopilot

  it('between sprints, the plan doc carries it', () => {
    expect(autopilot({ sprints: [['one', 'planned']], rows: null, planMarker: MARKER })).toBe(true)
    expect(autopilot({ sprints: [['one', 'planned']], rows: null })).toBeUndefined()
  })

  it('a started sprint doc decides, not a marker left in the plan doc', () => {
    expect(autopilot({ planMarker: MARKER })).toBeUndefined()
  })

  it('tolerant parse: its presence counts, whatever its fields say', () => {
    for (const m of ['<!-- autopilot-run -->', '<!--autopilot-run: started=? -->', '  <!-- autopilot-run: sprints=x waves= -->', '<!-- AUTOPILOT-RUN: started=2026 -->']) {
      expect(autopilot({ sprintMarker: m }), m).toBe(true)
    }
    // Prose that only quotes the marker isn't one.
    expect(autopilot({ sprintMarker: 'Autopilot keeps `<!-- autopilot-run: … -->` here.' })).toBeUndefined()
    expect(autopilot({ sprintMarker: '<!-- autopilot-runs: x -->' })).toBeUndefined()
  })
})

describe('autopilot run, not halted', () => {
  const r = repo({ sprintMarker: MARKER })

  it('a waiting wave PR is autopilot’s to merge, not yours', () => {
    const wave = step(build(r), 'one/wave-1')
    // The run is running (pod merges the pushed PR), so the wave in progress reads running too.
    expect(wave).toEqual({ key: 'one/wave-1', label: 'Wave 1', state: 'live', detail: 'PR #9 · autopilot merges' })
    expect(waitingPrs(r, NOW)).toEqual([])
    expect(listRuns({ generatedAt: NOW, gh: 'ok', repos: [r] }, NOW)[0]?.state).toBe('running')
  })

  it('no reply: autopilot never waits for continue between waves', () => {
    expect(runReplies(r, 'alpha', NOW)).toEqual([])
    // gh says the wave PR merged: autopilot moves on by itself.
    expect(runReplies(repo({ sprintMarker: MARKER }, [{ number: 9, state: 'merged', checks: 'pass', checkedAt: NOW }]), 'alpha', NOW)).toEqual([])
    // A done sprint with the next not drafted: autopilot drafts it by itself.
    const between = repo({ sprints: [['zero', 'done'], ['one', 'planned']], rows: null, planMarker: MARKER })
    expect(runReplies(between, 'alpha', NOW)).toEqual([])
  })

  it('no Go step: autopilot never records one', () => {
    const plan = build(r).stages.find((s) => s.key === 'plan')
    expect(plan?.steps.map((s) => s.key)).toEqual(['plan'])
  })
})

describe('autopilot run, halted', () => {
  const r = repo({ sprintMarker: MARKER, queue: [HALT] })

  it('the wave step says autopilot stopped and keeps Merge as an override', () => {
    expect(step(build(r), 'one/wave-1')).toEqual({ key: 'one/wave-1', label: 'Wave 1', state: 'you', detail: 'PR #9 · autopilot stopped', merge: { number: 9 } })
    expect(waitingPrs(r, NOW)).toEqual([{ kind: 'wave', number: 9, run: 'alpha', sprint: 'one', wave: 1 }])
    expect(listRuns({ generatedAt: NOW, gh: 'ok', repos: [r] }, NOW)[0]?.state).toBe('blocked')
  })

  it('no wave-waiting reply; answering the halt gives the answered reply', () => {
    expect(runReplies(r, 'alpha', NOW)).toEqual([])
    const replies = runReplies(repo({ sprintMarker: MARKER, queue: [answered(HALT)] }), 'alpha', NOW)
    expect(replies.map((x) => x.signal)).toEqual(['answered'])
  })
})

describe('autopilot run, a PENDING note', () => {
  const note = (body: string) => `- \`[2026-10-25 · PENDING · orchestrator → human · plan: alpha · sprint: one]\` ${body} **Resolution:** pending`

  it.each([
    ['a gate of an older pod', `gate 6 (escalation-valve): wave PR ${pr(9)} is mergeable but withheld. Merge it, then reply \`continue\`.`],
    ['a safety limit by name', 'safety-bound: `--max-waves=1` reached.'],
    ['a decision', 'Needs your decision: Lichess’s real grade levels are **5 / 10 / 15** win-% points, not the 10 / 20 / 30 the plan took.'],
    ['a one-way door', 'one-way door in PR #9 — drops the old table, undo: restore the dump'],
  ])('%s never hands the wave PR over: only a halt does', (_, body) => {
    const r = repo({ sprintMarker: MARKER, queue: [note(body)] })
    expect(step(build(r), 'one/wave-1')).toEqual({ key: 'one/wave-1', label: 'Wave 1', state: 'live', detail: 'PR #9 · autopilot merges' })
    expect(waitingPrs(r, NOW)).toEqual([])
    expect(listRuns({ generatedAt: NOW, gh: 'ok', repos: [r] }, NOW)[0]?.state).toBe('running')
  })
})

describe('autopilot run, its session stopped', () => {
  const at = NOW - 5 * 60_000
  const door = `- \`[2026-10-25 · PENDING · orchestrator → human · plan: alpha · sprint: one]\` one-way door in PR #9 — drops the old table, undo: restore the dump **Resolution:** pending`
  const live = (turn: SessionTurn, state: PrStatus['state'] = 'open', queue: string[] = []) =>
    withAppSession({ ...repo({ sprintMarker: MARKER, queue }, [{ number: 9, state, checks: 'pass', checkedAt: NOW }]), hosted: undefined }, 'alpha', { sessionId: 's', turn })
  const run = (r: BoardRepo) => listRuns({ generatedAt: NOW, gh: 'ok', repos: [r] }, NOW)[0]!
  const card = (r: BoardRepo) => nextStepItems(run(r), r, NOW)!.card

  it('a stopped autopilot hands its PR over', () => {
    for (const why of ['done', 'error', 'interrupted'] as const) {
      const r = live({ state: 'ended', why, at }, 'open', [door])
      expect(waitingPrs(r, NOW), why).toEqual([{ kind: 'wave', number: 9, run: 'alpha', sprint: 'one', wave: 1 }])
      expect(step(build(r), 'one/wave-1'), why).toEqual({ key: 'one/wave-1', label: 'Wave 1', state: 'you', detail: 'PR #9 · autopilot stopped', merge: { number: 9 } })
      expect(run(r).state, why).toBe('needs-you')
      expect(card(r), why).toMatchObject({ key: 'pr:9', action: { kind: 'merge', number: 9 }, warnings: ['One-way door: drops the old table, undo: restore the dump.'] })
    }
    // While it works or asks, and in the 60 s after a turn that ended normally, the PR is pod's.
    for (const turn of [{ state: 'working', at }, { state: 'asks', at }, { state: 'ended', why: 'done', at: NOW - 59_999 }] as const) {
      const r = live(turn, 'open', [door])
      expect(waitingPrs(r, NOW), turn.state).toEqual([])
      expect(step(build(r), 'one/wave-1')?.detail, turn.state).toBe('PR #9 · autopilot merges')
    }
  })

  it('merged while stopped', () => {
    const r = live({ state: 'ended', why: 'done', at }, 'merged')
    expect(run(r).state).toBe('needs-you')
    expect(card(r)).toMatchObject({ key: 'reply:alpha', title: 'Send continue', detail: 'PR #9 merged.', step: { kind: 'send', send: { word: 'continue' } } })
    // Pod went on: nothing to say.
    expect(runReplies(live({ state: 'working', at }, 'merged'), 'alpha', NOW)).toEqual([])
  })
})

describe('a /pod:code run (no marker) is unchanged', () => {
  it('reads you merge, with Merge, the wave-waiting reply, and the Go step', () => {
    const r = repo({})
    const p = build(r)
    expect(step(p, 'one/wave-1')).toEqual({ key: 'one/wave-1', label: 'Wave 1', state: 'you', detail: 'PR #9 · you merge', merge: { number: 9 } })
    expect(step(p, 'go')).toEqual({ key: 'go', label: 'Go', state: 'unknown', detail: 'not recorded yet' })
    expect(runReplies(r, 'alpha', NOW).map((x) => x.signal)).toEqual(['wave-waiting'])
    expect(listRuns({ generatedAt: NOW, gh: 'ok', repos: [r] }, NOW)[0]?.state).toBe('needs-you')
  })
})
