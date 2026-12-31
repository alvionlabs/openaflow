import { describe, expect, it } from 'vitest'
import { withAppRuns, withAppSession } from '../test/load-fixture.ts'
import type { BoardRepo, HostedSession, PrStatus, SessionTurn } from './board.ts'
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
    expect(step(build(r), 'one/wave-1')).toEqual({ key: 'one/wave-1', label: 'Wave 1', state: 'you', detail: 'PR #9 · autopilot stopped', merge: { number: 9 }, waitsOnPr: true })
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
      expect(step(build(r), 'one/wave-1'), why).toEqual({ key: 'one/wave-1', label: 'Wave 1', state: 'you', detail: 'PR #9 · autopilot stopped', merge: { number: 9 }, waitsOnPr: true })
      expect(run(r).state, why).toBe('needs-you')
      expect(card(r), why).toMatchObject({ key: 'pr:9', action: { kind: 'merge', number: 9 }, warnings: ['One-way door: drops the old table, undo: restore the dump.'] })
    }
    // While it works or asks, the PR is pod's.
    for (const turn of [{ state: 'working', at }, { state: 'asks', at }] as const) {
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

// A stop that is no BLOCKED: a limit of the user's, or a wave PR that pod won't merge (skills/autopilot/policy.md, pod 0.26.24).
describe("autopilot run, pod's own note of a stop", () => {
  const at = NOW - 5 * 60_000
  const entry = (reason: string, over: { header?: string; resolution?: string; slug?: string } = {}) =>
    `- \`[2026-10-25 · PENDING · orchestrator → human${over.header ?? ' · plan: alpha'}]\` autopilot stopped: ${reason}. Resume: \`/pod:autopilot ${over.slug ?? 'alpha'}\` **Resolution:** ${over.resolution ?? 'pending'}`
  const LIMIT = entry('it reached `--max-waves=1`')
  const CHECK = entry(`a check failed on ${pr(9)}`)
  const DONE: SessionTurn = { state: 'ended', why: 'done', at }
  const pending: Row[] = [[1, 'F1', '—', 'pending']]
  const live = (queue: string[], over: Partial<HostedSession>, rows: Row[] = pending, prs: PrStatus['state'][] = []) =>
    withAppSession({ ...repo({ sprintMarker: MARKER, queue, rows }, prs.map((state) => ({ number: 9, state, checks: 'pass', checkedAt: NOW }))), hosted: undefined }, 'alpha', { sessionId: 's', ...over })
  const read = (r: BoardRepo) => {
    const run = listRuns({ generatedAt: NOW, gh: 'ok', repos: [r] }, NOW).find((x) => x.plan === 'alpha')!
    const { card, rest } = nextStepItems(run, r, NOW)!
    return { state: run.state, card, rest }
  }
  const SEND = { kind: 'send', send: { word: 'autopilot' } }

  it('is one card, with the reason and the command that resumes the run', () => {
    // The turn can end in any way after the note, and the note can name its plan only in its words.
    for (const [queue, turn] of [[LIMIT, DONE], [LIMIT, { ...DONE, why: 'interrupted' }], [LIMIT, { ...DONE, shells: 1 }], [entry('it reached `--max-waves=1`', { header: '' }), DONE]] as const) {
      const { state, card, rest } = read(live([queue], { turn }))
      expect(state).toBe('needs-you')
      expect(card).toMatchObject({ key: `stop:mark-alpha:${at}`, tier: 'reply', title: 'Autopilot stopped', detail: 'It reached --max-waves=1. Send `/pod:autopilot alpha` to go on.', step: SEND })
      expect(rest).toEqual([])
    }
    // The session closed: what to do first, then the same command.
    const closed = (resume: HostedSession['resume']) => read(live([LIMIT], { state: 'ended', turn: DONE, resume })).card
    expect(closed('ok')).toMatchObject({ title: 'Autopilot stopped', detail: 'It reached --max-waves=1. Resume it, then send `/pod:autopilot alpha`.', step: { kind: 'resume', word: 'autopilot' } })
    expect(closed('no folder').detail).toMatch(/^It reached --max-waves=1\. .*`\/pod:autopilot alpha`/)
    // No session says what it does: the note alone stops the run.
    const alone = read(live([LIMIT], {}))
    expect(alone).toMatchObject({ state: 'needs-you', card: { title: 'Autopilot stopped', detail: expect.stringContaining('/pod:autopilot alpha') }, rest: [] })
  })

  it('with a wave PR handed back, the merge card says why', () => {
    const r = live([CHECK], { turn: DONE }, [[1, 'F1', pr(9), 'pushed']], ['open'])
    const { state, card, rest } = read(r)
    expect(state).toBe('needs-you')
    expect(card).toMatchObject({ key: 'pr:9', action: { kind: 'merge' }, warnings: [expect.stringMatching(/^Autopilot stopped: a check failed on #9\. .*\/pod:autopilot alpha/)] })
    expect(rest).toEqual([])
    // Also before the session says that it stopped.
    expect(read(live([CHECK], {}, [[1, 'F1', pr(9), 'pushed']], ['open'])).card.key).toBe('pr:9')
    // Merged: pod goes on with your word.
    expect(read(live([CHECK], { turn: DONE }, [[1, 'F1', pr(9), 'pushed']], ['merged']))).toMatchObject({ card: { key: 'reply:alpha', title: 'Send continue' }, rest: [] })
  })

  it('stops nothing once resolved, while the session works, or after the plan was handed back', () => {
    const resolved = read(live([entry('it reached a limit', { resolution: '2026-10-26 — resumed' })], { turn: DONE }))
    expect(resolved.card.title).toBe('Autopilot stopped at its limit')
    const working = live([LIMIT], { turn: { state: 'working', at } })
    expect(read(working)).toMatchObject({ state: 'running', card: { tier: 'nothing' }, rest: [] })
    expect(step(build(working), 'one/wave-1')?.state).toBe('live')
    const complete = `- \`[2026-10-26 · PENDING · orchestrator → human · plan: alpha]\` plan alpha complete — final PR ${pr(80)}, review pass, 0 open entries **Resolution:** pending`
    expect(read(live([LIMIT, complete], { turn: DONE }, [[1, 'F1', 'merged', 'done']]))).toMatchObject({ card: { key: 'pr:80' } })
    // The user went on with /pod:code, which never resolves the note: its next sprint has no marker.
    const byHand = (turn: SessionTurn, rows: Row[] = pending, prs: PrStatus[] = []) =>
      read(withAppSession({ ...repo({ sprints: [['zero', 'done'], ['one', 'active']], queue: [LIMIT], rows, planMarker: MARKER }, prs), hosted: undefined }, 'alpha', { sessionId: 's', turn }))
    expect(byHand(DONE).card).toMatchObject({ title: 'Claude waits for you in the terminal' })
    expect(byHand({ ...DONE, why: 'interrupted' }).card).toMatchObject({ title: 'Claude was interrupted', step: { send: { word: 'continue' } } })
    expect(byHand(DONE, [[1, 'F1', pr(9), 'pushed']], [{ number: 9, state: 'open', checks: 'pass', checkedAt: NOW }]).card).not.toHaveProperty('warnings')
    // The user merged the plan's PR, and nobody resolved the note.
    const merged = live([LIMIT], { turn: DONE })
    expect(read({ ...merged, prs: [{ number: 80, state: 'merged', checks: 'pass', checkedAt: NOW, branch: 'alpha' }] }).state).toBe('idle')
  })
})

describe('a /pod:code run (no marker) is unchanged', () => {
  it('reads you merge, with Merge, the wave-waiting reply, and the Go step', () => {
    const r = repo({})
    const p = build(r)
    expect(step(p, 'one/wave-1')).toEqual({ key: 'one/wave-1', label: 'Wave 1', state: 'you', detail: 'PR #9 · you merge', merge: { number: 9 }, waitsOnPr: true })
    expect(step(p, 'go')).toEqual({ key: 'go', label: 'Go', state: 'done', detail: 'work started' })
    expect(runReplies(r, 'alpha', NOW).map((x) => x.signal)).toEqual(['wave-waiting'])
    expect(listRuns({ generatedAt: NOW, gh: 'ok', repos: [r] }, NOW)[0]?.state).toBe('needs-you')
  })
})
