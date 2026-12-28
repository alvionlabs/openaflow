import { describe, expect, it } from 'vitest'
import { buildFlow, buildPipeline, buildRepoModel, type BoardRepo, type Stage, type Step } from '@openaflow/model'
import { loadFixture, withAppRuns } from '@openaflow/model/testing'
import { flowEdges, flowStages, flowSummary, hasStepFor, segments } from './flow-view.ts'

const NOW = Date.UTC(2026, 9, 20, 12)
const PLAN = 'pod-docs/plans/sparring-ladder.md'
const LADDER = 'pod-docs/sprints/ladder.md'

/** chess-web as the fixture has it: plan sparring-ladder, an autopilot run on wave 3 of 3 of sprint ladder. */
function chess(edit: (files: Record<string, string>) => void = () => {}, extra: Partial<BoardRepo> = {}): BoardRepo {
  const files = loadFixture('chess-web')
  edit(files)
  return withAppRuns({ id: 'chess', name: 'chess-web', path: '/c', source: 'registered', model: buildRepoModel(files), agents: [], prs: [], claims: [], ...extra })
}
/** The same run started with /pod:code: no autopilot line, so the pipeline has a Go step. */
const manual = (files: Record<string, string>) => {
  // The plan doc and the sprint doc both carry pod's autopilot line.
  for (const doc of [PLAN, LADDER]) files[doc] = files[doc]!.replace(/^<!-- autopilot-run.*-->\r?\n/m, '')
}
/** Three sprints: `warmup` done (two merged waves), `ladder` current as in the fixture, `rematch` named but not drafted. */
const threeSprints = (files: Record<string, string>, first = 'warmup', last = 'rematch') => {
  files[PLAN] = files[PLAN]!.replace(/^(\| ladder \|.*\| active \| )— \|$/m, (_row, head: string) =>
    [`| ${first} | Warm up | done | — |`, `${head}${first} |`, `| ${last} | Rematch | planned | ladder |`].join('\n'),
  )
  files[`pod-docs/sprints/${first}.md`] = [
    '# Sprint: Warm up',
    '',
    `_From plan: pod-docs/plans/sparring-ladder.md · Slug: ${first} · Status: done · Generated: 2026-10-17_`,
    '',
    '## Status board',
    '',
    '| Wave | Slice | Title | Branch | PR | Status | Confidence | Depends on |',
    '|------|-------|-------|--------|----|--------|------------|------------|',
    '| 1 | A1 | First | warmup-A1 | #70 | merged | high | — |',
    '| 2 | B1 | Second | warmup-B1 | #71 | merged | high | A1 |',
    '',
  ].join('\n')
}

const step = (key: string, state: Step['state'], label = key): Step => ({ key, label, state, detail: `${key} detail` })
const stage = (key: string, caption: string, steps: Step[]): Stage => ({ key, caption, steps })

describe('flow view', () => {
  it('flow columns', () => {
    const stages = [
      stage('plan', 'Plan', [step('plan', 'done', 'Plan'), step('go', 'unknown', 'Go')]),
      stage('sprint:one', 'Sprint 1 of 2', [step('one/wave-1', 'done', 'Wave 1'), step('one/wave-2', 'live', 'Wave 2'), step('one/wave-3', 'wait', 'Wave 3'), step('one/wave-4', 'skipped', 'Wave 4')]),
      stage('empty', 'Empty', []),
      stage('check', 'Check', [step('review', 'blocked', 'Final review')]),
      stage('ship', 'Ship', [step('final-pr', 'you', 'Final PR')]),
    ]
    const cols = flowStages(stages)
    // One column per stage with steps, in order; a stage with no steps leaves no empty column.
    expect(cols.map((c) => [c.key, c.caption])).toEqual([
      ['plan', 'Plan'],
      ['sprint:one', 'Sprint 1 of 2'],
      ['check', 'Check'],
      ['ship', 'Ship'],
    ])
    const steps = cols.flatMap((c) => c.steps)
    expect(steps.map((s) => [s.label, s.detail])).toEqual([
      ['Plan', 'plan detail'],
      ['Go', 'go detail'],
      ['Wave 1', 'one/wave-1 detail'],
      ['Wave 2', 'one/wave-2 detail'],
      ['Wave 3', 'one/wave-3 detail'],
      ['Wave 4', 'Skipped · one/wave-4 detail'],
      ['Final review', 'review detail'],
      ['Final PR', 'final-pr detail'],
    ])
    // Each state has its mark (an icon name) and word, so a state never rests on colour alone.
    expect(steps.map((s) => [s.state, s.mark, s.word])).toEqual([
      ['done', 'check', 'done'],
      ['unknown', 'unknown', 'unknown'],
      ['done', 'check', 'done'],
      ['live', 'dot', 'running'],
      ['wait', 'circle', 'waiting'],
      ['skipped', 'skipped', 'skipped'],
      ['blocked', 'blocked', 'blocked'],
      ['you', 'alert', 'needs you'],
    ])
    // Waiting, skipped, and unknown each have their own mark, and none of them is the blocked one.
    expect(new Set([steps[1]!.mark, steps[4]!.mark, steps[5]!.mark, steps[6]!.mark]).size).toBe(4)
    // Running, needs you and blocked steps get the highlighted border; skipped and unknown ones are dim, a waiting one isn't.
    expect(steps.filter((s) => s.highlight).map((s) => s.label)).toEqual(['Wave 2', 'Final review', 'Final PR'])
    expect(steps.filter((s) => s.dim).map((s) => s.label)).toEqual(['Go', 'Wave 4'])
    // Keys stay unique across columns, so React keeps each card.
    expect(new Set(steps.map((s) => s.key)).size).toBe(steps.length)
    expect(flowStages([])).toEqual([])
  })

  it('only a step that needs you in a terminal opens it, never one whose PR waits', () => {
    const step = (key: string, over: Partial<Step>): Step => ({ key, label: key, detail: '', state: 'you', terminal: key, ...over })
    const stages: Stage[] = [{ key: 'a', caption: 'A', steps: [step('asks', {}), step('pr', { waitsOnPr: true }), step('works', { state: 'live' }), step('stuck', { state: 'blocked' })] }]
    expect(flowStages(stages)[0]!.steps.map((s) => s.terminal)).toEqual(['asks', undefined, undefined, undefined])
    expect(['asks', 'pr', 'works', 'stuck'].map((s) => hasStepFor(stages, s))).toEqual([true, false, false, false])
  })

  it('flow columns from a real pipeline', () => {
    // /pod:code: the Plan column has Plan and Go.
    const code = flowStages(buildPipeline(chess(manual), 'sparring-ladder', NOW)!.stages)
    expect(code.map((c) => [c.caption, c.steps.map((s) => `${s.label} ${s.word}`)])).toEqual([
      ['Plan', ['Plan done', 'Go done']],
      // No entry in the fixture's queue stops the run and no engineer runs: the wave in progress waits.
      ['Sprint 1 of 1', ['Wave 1 done', 'Wave 2 done', 'Wave 3 waiting']],
      ['Check', ['Final review waiting', 'Fix pass waiting']],
      ['Ship', ['Final PR waiting']],
    ])
    expect(code[1]?.steps[2]).toMatchObject({ detail: '1 slice', highlight: false, dim: false })
    // Autopilot records no Go, so its Plan column has one card.
    const auto = flowStages(buildPipeline(chess(), 'sparring-ladder', NOW)!.stages)
    expect(auto[0]?.steps.map((s) => s.label)).toEqual(['Plan'])
    expect(auto.map((c) => c.caption)).toEqual(['Plan', 'Sprint 1 of 1', 'Check', 'Ship'])
  })

  it('a skipped step says why', () => {
    const skipped = (detail: string) => stage('think', 'Think', [{ key: 'research', label: 'Research', state: 'skipped', detail }])
    for (const [detail, says] of [['no research', 'Skipped · no research'], ['', 'Skipped']] as const) {
      const cols = flowStages([skipped(detail)])
      expect(cols[0]?.steps[0]).toMatchObject({ detail: says, state: 'skipped', mark: 'skipped', word: 'skipped', dim: true, highlight: false })
      // The flow summary says the same.
      expect(flowSummary(cols)).toMatchObject({ detail: says, mark: 'skipped' })
    }
  })

  it('flow columns from the full flow', () => {
    const cols = flowStages(buildFlow(chess(manual), 'sparring-ladder', NOW) ?? [])
    expect(cols.map((c) => c.caption)).toEqual(['Think', 'You', 'Sprint 1 of 1', 'Check', 'Ship'])
    expect(cols.map((c) => c.steps.map((s) => `${s.label} ${s.word}`))).toEqual([
      // The fixture has no research report, and its Look section is empty (scrubbed).
      ['Research skipped', 'Plan interview done'],
      ['Look picked unknown', 'Replied go done'],
      ['Wave 1 done', 'Wave 2 done', 'Wave 3 waiting'],
      ['Final review waiting', 'Fix pass waiting'],
      ['Final PR waiting'],
    ])
  })

  it('flow summary: the current step with its mark', () => {
    const cols = (states: Step['state'][]) => flowStages([stage('s', 'S', states.map((st, i) => step(`s${i}`, st, `Step ${i}`)))])
    // The first blocked, needs-you or running step wins, even after a waiting one.
    expect(flowSummary(cols(['done', 'wait', 'you', 'blocked']))).toEqual({ key: 's:s2', label: 'Step 2', detail: 's2 detail', mark: 'alert', word: 'needs you', state: 'you' })
    expect(flowSummary(cols(['done', 'live']))).toMatchObject({ label: 'Step 1', mark: 'dot', state: 'live' })
    // Else the first waiting step; skipped and unknown ones are passed over.
    expect(flowSummary(cols(['done', 'skipped', 'unknown', 'wait', 'wait']))).toMatchObject({ label: 'Step 3', state: 'wait' })
    // Everything done: the last step.
    expect(flowSummary(cols(['done', 'done']))).toMatchObject({ label: 'Step 1', mark: 'check', state: 'done' })
    expect(flowSummary([])).toBeUndefined()
    // The real run: wave 3, which waits (nothing in the queue stops it, no engineer runs).
    expect(flowSummary(flowStages(buildFlow(chess(), 'sparring-ladder', NOW) ?? []))).toMatchObject({ label: 'Wave 3', detail: '1 slice', state: 'wait', mark: 'circle' })
  })
})

describe('flow edges', () => {
  const edges2 = (cols: ReturnType<typeof flowStages>) => flowEdges(cols).map((e) => `${e.from}>${e.to} ${e.kind}${e.walked ? ' W' : ''}${e.optional ? ' D' : ''}`)
  const edges = (stages: Stage[]) => flowEdges(flowStages(stages)).map((e) => `${e.from}>${e.to} ${e.kind}${e.walked ? ' W' : ''}${e.optional ? ' D' : ''}`)
  const plan = (review: Step['state'], fix: Step['state'], finalPr: Step['state']) => [
    stage('think', 'Think', [step('research', 'skipped'), step('interview', 'done')]),
    stage('you', 'You', [step('look', 'done')]),
    stage('check', 'Check', [step('review', review), { ...step('fix', fix), detourOf: 'check:review' }]),
    stage('ship', 'Ship', [step('final-pr', finalPr)]),
  ]
  const fixRun = (engineer: Step['state'], fixPass: Step['state'], round1: Step['state'], round2: Step['state'], pr: Step['state']) => [
    stage('build', 'Build', [step('engineer', engineer), { ...step('fix-pass', fixPass), detourOf: 'review:round-1' }]),
    stage('review', 'Review', [step('round-1', round1), { ...step('round-2', round2), ...(fixPass === 'wait' ? { detourOf: 'build:fix-pass' } : {}) }]),
    stage('ship', 'Ship', [step('pr', pr)]),
  ]

  it('plan, review running: the main path skips Fix pass; the detour is optional and not walked', () => {
    expect(edges(plan('live', 'wait', 'wait'))).toEqual([
      'think:research>think:interview down W',
      'think:interview>you:look across W',
      'you:look>check:review across W',
      'check:review>ship:final-pr across',
      'check:review>check:fix down D',
      'check:fix>ship:final-pr across D',
    ])
  })

  it('plan, review passed first time: the walked edge goes straight from Final review to Final PR, never through Fix pass', () => {
    expect(edges(plan('done', 'wait', 'you')).slice(3)).toEqual([
      'check:review>ship:final-pr across W',
      'check:review>check:fix down D',
      'check:fix>ship:final-pr across D',
    ])
    // Final PR not open yet: still the main line into it, Fix pass untouched.
    expect(edges(plan('done', 'wait', 'wait')).slice(3)).toEqual([
      'check:review>ship:final-pr across W',
      'check:review>check:fix down D',
      'check:fix>ship:final-pr across D',
    ])
  })

  it('plan, after a fix pass: the detour is walked too', () => {
    expect(edges(plan('done', 'done', 'you')).slice(3)).toEqual([
      'check:review>ship:final-pr across W',
      'check:review>check:fix down W D',
      'check:fix>ship:final-pr across W D',
    ])
  })

  it('plan, fix pass running: walked into Fix pass, not past it', () => {
    expect(edges(plan('done', 'live', 'wait')).slice(3)).toEqual([
      'check:review>ship:final-pr across',
      'check:review>check:fix down W D',
      'check:fix>ship:final-pr across D',
    ])
  })

  it('fix run in round 1: the main line runs Engineer → Round 1 → Round 2 → PR; Fix pass is an optional detour back from Round 1', () => {
    expect(edges(fixRun('done', 'wait', 'live', 'wait', 'wait'))).toEqual([
      'build:engineer>review:round-1 across W',
      'review:round-1>review:round-2 down',
      'review:round-2>ship:pr across',
      'review:round-1>build:fix-pass back D',
      'build:fix-pass>review:round-2 across D',
    ])
  })

  it('fix run after a fix pass: the detour is walked, and the main line up to round 2', () => {
    expect(edges(fixRun('done', 'done', 'done', 'live', 'wait'))).toEqual([
      'build:engineer>review:round-1 across W',
      'review:round-1>review:round-2 down W',
      'review:round-2>ship:pr across',
      'review:round-1>build:fix-pass back W D',
      'build:fix-pass>review:round-2 across W D',
    ])
  })

  it('several sprints share one column: the path runs down through them in order, walked only up to the current wave', () => {
    const cols = flowStages(buildFlow(chess((f) => (manual(f), threeSprints(f))), 'sparring-ladder', NOW) ?? [])
    expect(cols.map((c) => c.caption)).toEqual(['Think', 'You', 'Sprint 2 of 3', 'Check', 'Ship'])
    expect(edges2(cols)).toEqual([
      'think:research>think:interview down W',
      'think:interview>you:look across W',
      'you:look>you:go down W',
      'you:go>sprint:warmup across W',
      'sprint:warmup>sprint:ladder/wave-1 down W',
      'sprint:ladder/wave-1>sprint:ladder/wave-2 down W',
      'sprint:ladder/wave-2>sprint:ladder/wave-3 down W',
      // Rematch hasn't run: no walked edge past the live wave.
      'sprint:ladder/wave-3>sprint:rematch down',
      'sprint:rematch>check:review across',
      'check:review>ship:final-pr across',
      'check:review>check:fix down D',
      'check:fix>ship:final-pr across D',
    ])
  })

  it('a sprint slugged like a flow step stays a plain sprint card: the detour still runs Final review → Fix pass → Final PR', () => {
    const cols = flowStages([
      stage('sprint', 'Sprint 2 of 2', [step('review', 'done', 'review'), step('fix', 'done', 'fix'), step('ladder/wave-1', 'live', 'Wave 1')]),
      stage('check', 'Check', [step('review', 'wait', 'Final review'), { ...step('fix', 'wait', 'Fix pass'), detourOf: 'check:review' }]),
      stage('ship', 'Ship', [step('final-pr', 'wait', 'Final PR')]),
    ])
    // Only the Check column's Fix pass is optional, not a sprint named `fix`.
    expect(cols.flatMap((c) => c.steps).filter((s) => s.optional).map((s) => s.key)).toEqual(['check:fix'])
    expect(edges2(cols)).toEqual([
      'sprint:review>sprint:fix down W',
      'sprint:fix>sprint:ladder/wave-1 down W',
      'sprint:ladder/wave-1>check:review across',
      'check:review>ship:final-pr across',
      'check:review>check:fix down D',
      'check:fix>ship:final-pr across D',
    ])
  })

  it('sprints slugged review and fix leave Final review and Fix pass waiting: no walked edge or done segment past the live wave', () => {
    const repo = chess((f) => (manual(f), threeSprints(f, 'review', 'fix')))
    const cols = flowStages(buildFlow(repo, 'sparring-ladder', NOW) ?? [])
    expect(cols[3]?.steps.map((s) => `${s.label} ${s.word} ${s.detail}`)).toEqual(['Final review waiting not started', 'Fix pass waiting only if review fails'])
    expect(edges2(cols).filter((e) => e.startsWith('check:') || e.includes('>check:'))).toEqual([
      'sprint:fix>check:review across',
      'check:review>ship:final-pr across',
      'check:review>check:fix down D',
      'check:fix>ship:final-pr across D',
    ])
    // The strip: Research, Plan interview, Go, the review sprint, Wave 1, Wave 2 done; nobody knows of Look; Wave 3 current; the rest not reached.
    expect(segments(buildFlow(repo, 'sparring-ladder', NOW)!)).toEqual(['done', 'done', 'rest', 'done', 'done', 'done', 'done', 'current', 'rest', 'rest', 'rest', 'rest'])
  })

  it('with no optional step: one path, walked up to the first waiting step, or all of it when done', () => {
    const cols = (states: Step['state'][]) => flowStages([stage('s', 'S', states.map((st, i) => step(`s${i}`, st)))])
    expect(flowEdges(cols(['done', 'wait', 'wait'])).map((e) => e.walked)).toEqual([true, false])
    expect(flowEdges(cols(['done', 'done'])).map((e) => e.walked)).toEqual([true])
    expect(flowEdges(cols(['done']))).toEqual([])
    expect(flowEdges([])).toEqual([])
  })
})
