import { describe, expect, it } from 'vitest'
import { withAppRuns } from '../test/load-fixture.ts'
import type { AgentRun, AutoToggleView, BoardRepo, Claim, PrStatus } from './board.ts'
import { autoMaySend, sendableFrom, repoPathKey, upperDrive } from './auto-continue.ts'
import { SEND_SIGNALS, runReplies, type ReplySignal, type ReplyWord, type RunReply } from './replies.ts'
import { buildRepoModel, type RepoFiles } from './run-model.ts'
import { autoDue } from './send.ts'

// Every snapshot is built inline: test/no-io.test.ts scans this folder, so no file reads here.

const NOW = Date.UTC(2026, 9, 22, 12)
const MIN = 60_000
const README = '# pod docs\n\npod docs: 2\n'

type SprintRow = [slug: string, status: string]
type BoardRow = [wave: number, code: string, pr: string, status: string]

function planDoc(slug: string, sprints: SprintRow[], status = 'active'): string {
  return [
    `# Plan: ${slug}`,
    '',
    `_Generated: 2026-10-22 · Status: ${status} · Grilled-with: grilling_`,
    '',
    '## Sprint sequence',
    '',
    '| Sprint | Goal | Status | Depends on |',
    '|--------|------|--------|------------|',
    ...sprints.map(([s, st]) => `| ${s} | goal of ${s} | ${st} | — |`),
    '',
  ].join('\n')
}

function sprintDoc(slug: string, plan: string, board: BoardRow[]): string {
  return [
    `# Sprint: ${slug}`,
    '',
    `_From plan: pod-docs/plans/${plan}.md · Slug: ${slug} · Status: active · Generated: 2026-10-22_`,
    '',
    '## Status board',
    '',
    '| Wave | Slice | Title | Branch | PR | Status | Confidence | Depends on |',
    '|------|-------|-------|--------|----|--------|------------|------------|',
    ...board.map(([w, code, pr, status]) => `| ${w} | ${code} | Title ${code} | ${slug}-${code} | ${pr} | ${status} | medium | — |`),
    '',
  ].join('\n')
}

type Opts = { sprints?: SprintRow[]; docs?: Record<string, BoardRow[]>; queue?: string[]; status?: string }

function files(opts: Opts = {}, plan = 'alpha'): RepoFiles {
  const out: RepoFiles = {
    'pod-docs/README.md': README,
    [`pod-docs/plans/${plan}.md`]: planDoc(plan, opts.sprints ?? [['one', 'active']], opts.status),
    'pod-docs/handoff-queue.md': (opts.queue ?? []).join('\n'),
  }
  for (const [s, rows] of Object.entries(opts.docs ?? {})) out[`pod-docs/sprints/${s}.md`] = sprintDoc(s, plan, rows)
  return out
}

let seq = 0
function ended(over: Partial<AgentRun>): AgentRun {
  seq += 1
  return { id: `a${seq}`, session: 'sess-1', type: 'pod:engineer', tokens: 0, ended: true, startedAt: NOW - 60 * MIN, lastAt: NOW - 40 * MIN, ...over }
}

const link = (n: number) => `[#${n}](https://github.com/o/r/pull/${n})`
const gh = (number: number, state: PrStatus['state'], over: Partial<PrStatus> = {}): PrStatus => ({ number, state, checks: 'pass', checkedAt: NOW, ...over })
const claim = (plan: string): Claim => ({ portBase: 3100, repoPath: '/r', plan })
const handBack = (n: number) =>
  `- \`[2026-10-22 · PENDING · orchestrator → human · plan: alpha]\` plan alpha complete — final PR https://github.com/o/r/pull/${n}, review pass, 0 open entries **Resolution:** pending`

/** A pod halt, as the orchestrator writes it, and the same line with your answer at its end. */
const HALT = '- `[2026-10-22 · BLOCKED · orchestrator → human · plan: alpha]` Halted at gate 1. **Resolution:** pending'
const answered = (line: string, text = 'retry') => `${line} **Answer (human):** ${text}`
const DECISION = '- `[2026-10-22 · PENDING · orchestrator → human · plan: alpha · sprint: one]` Pick a format. **Resolution:** pending'
/** Sprint one in progress: no other reply. */
const WORK: BoardRow[] = [[1, 'A1', '—', 'in progress']]

const PUSHED: BoardRow[] = [
  [1, 'A1', `${link(5)} merged`, 'done'],
  [2, 'B1', link(7), 'pushed'],
]
const DONE: Opts = { sprints: [['one', 'done']], docs: { one: [[1, 'A1', 'merged', 'done']] }, queue: [handBack(12)] }
const BETWEEN: Opts = { sprints: [['one', 'done'], ['two', 'planned']], docs: { one: [[1, 'A1', 'merged', 'done']] } }
const FRESH: Opts = { sprints: [['one', 'planned'], ['two', 'planned']] }

/** A repo whose plan alpha has one ended agent in `session`. */
function planRepo(opts: Opts, extra: Partial<BoardRepo> = {}, session = 'sess-1', id = 'id-r'): BoardRepo {
  return withAppRuns({
    id,
    name: 'r',
    path: '/r',
    source: 'registered',
    model: buildRepoModel(files(opts)),
    agents: [ended({ plan: 'alpha', session })],
    prs: [],
    claims: [],
    ...extra,
  })
}

const FIX = 'fix-scroll'
/** A one-off run: a /pod:fix run by default, or a /pod:task run (`task-<slug>`, `kind: task`). */
function fixRepo(state: PrStatus['state'], session = 'sess-1', name = FIX, kind = 'fix'): BoardRepo {
  const eng = ended({ branch: name, session, startedAt: NOW - 90 * MIN, lastAt: NOW - 60 * MIN })
  const rev = ended({ type: 'pod:reviewer', kind, branch: name, session, startedAt: NOW - 50 * MIN, lastAt: NOW - 5 * MIN })
  return withAppRuns({
    id: 'id-r',
    name: 'r',
    path: '/r',
    source: 'registered',
    model: buildRepoModel({ 'pod-docs/README.md': README }),
    agents: [eng, rev],
    prs: [gh(36, state, { branch: name, ...(state === 'merged' ? { mergedAt: NOW - MIN } : {}) })],
    claims: [claim(name)],
  })
}

/** One fixture per signal, each with the run it's on. */
const BY_SIGNAL: Record<ReplySignal, { repo: BoardRepo; run: string }> = {
  'wave-waiting': { repo: planRepo({ docs: { one: PUSHED } }), run: 'alpha' },
  'wave-merged': { repo: planRepo({ docs: { one: PUSHED } }, { prs: [gh(7, 'merged')] }), run: 'alpha' },
  'sprint-done': { repo: planRepo(BETWEEN), run: 'alpha' },
  'final-waiting': { repo: planRepo(DONE), run: 'alpha' },
  'final-merged': { repo: planRepo(DONE, { claims: [claim('alpha')], prs: [gh(12, 'merged')] }), run: 'alpha' },
  'not-started': { repo: planRepo(FRESH), run: 'alpha' },
  'fix-waiting': { repo: fixRepo('open'), run: FIX },
  'fix-merged': { repo: fixRepo('merged'), run: FIX },
  answered: { repo: planRepo({ docs: { one: WORK }, queue: [answered(HALT)] }), run: 'alpha' },
}
const SIGNALS = Object.keys(BY_SIGNAL) as ReplySignal[]
const WORDS: ReplyWord[] = ['continue', 'go', 'try']

/** The reply of `word` the board may send on a run now. */
const sendable = (repo: BoardRepo, run: string, word: 'continue' | 'go') => sendableFrom(runReplies(repo, run, NOW), word)
/** The keys Auto-continue sends for now, with the toggle on and the run's app session at rest after its turn. */
function autoKeys(repo: BoardRepo, run: string, toggle: Partial<AutoToggleView> = {}): string[] {
  const hosted = repo.hosted?.map((h) => ({ ...h, turn: { state: 'ended' as const, why: 'done' as const, at: NOW - 5 * MIN } }))
  return autoDue({ generatedAt: NOW, gh: 'ok', repos: [{ ...repo, ...(hosted ? { hosted } : {}) }], autoContinue: [{ repoId: repo.id, run, ...toggle }] }, NOW).map((s) => s.key)
}
const keyOf = (s: ReplySignal) => {
  const { repo, run } = BY_SIGNAL[s]
  return runReplies(repo, run, NOW).find((r) => r.signal === s)!.key
}

describe('fixtures', () => {
  it('give each signal', () => {
    for (const s of SIGNALS) {
      const { repo, run } = BY_SIGNAL[s]
      expect(runReplies(repo, run, NOW).map((r) => r.signal), s).toContain(s)
    }
  })
})

describe('sendableFrom', () => {
  it('continue only where pod waits for it', () => {
    for (const s of SIGNALS) {
      const { repo, run } = BY_SIGNAL[s]
      const got = sendable(repo, run, 'continue')
      if (SEND_SIGNALS.has(s)) {
        expect(got, s).toMatchObject({ reply: 'continue', signal: s })
        expect(got?.key, s).toBe(keyOf(s))
      } else expect(got, s).toBeUndefined()
    }
    for (const s of ['wave-waiting', 'final-waiting', 'fix-waiting'] as const) {
      expect(sendable(BY_SIGNAL[s].repo, BY_SIGNAL[s].run, 'continue'), s).toBeUndefined()
    }
    // Not a run, or a run with no replies: nothing.
    expect(sendable(BY_SIGNAL['wave-merged'].repo, 'beta', 'continue')).toBeUndefined()
  })

  it('go only on a fresh plan, try never', () => {
    for (const s of SIGNALS) {
      const { repo, run } = BY_SIGNAL[s]
      const got = sendable(repo, run, 'go')
      if (s === 'not-started') expect(got, s).toEqual({ reply: 'go', signal: 'not-started', why: 'Only if pod asked for go.', key: 'not-started:alpha' })
      else expect(got, s).toBeUndefined()
      // try is never a sendable word, even where pod offers it; the type forbids it, so cast.
      expect(sendable(repo, run, 'try' as 'go'), s).toBeUndefined()
    }
    // final-waiting really offers try, and still nothing is sendable there.
    expect(runReplies(BY_SIGNAL['final-waiting'].repo, 'alpha', NOW).map((r) => r.reply)).toContain('try')
  })

  it('picks by word and signal over every reply kind', () => {
    // Every word × signal pair, even ones runReplies never gives.
    const all: RunReply[] = WORDS.flatMap((reply) => SIGNALS.map((signal) => ({ reply, signal, why: 'w', key: `${reply}-${signal}` })))
    for (const r of all) {
      const c = sendableFrom([r], 'continue')
      const g = sendableFrom([r], 'go')
      const t = sendableFrom([r], 'try' as 'go')
      expect(c, r.key).toEqual(r.reply === 'continue' && SEND_SIGNALS.has(r.signal) ? r : undefined)
      expect(g, r.key).toEqual(r.reply === 'go' && r.signal === 'not-started' ? r : undefined)
      expect(t, r.key).toBeUndefined()
    }
    // The whole list at once: continue finds a send-signal continue, go finds the go.
    expect(sendableFrom(all, 'continue')?.reply).toBe('continue')
    expect(SEND_SIGNALS.has(sendableFrom(all, 'continue')!.signal)).toBe(true)
    expect(sendableFrom(all, 'go')).toMatchObject({ reply: 'go', signal: 'not-started' })
    expect(sendableFrom([], 'continue')).toBeUndefined()
  })
})

describe('auto-continue on a merged fix run', () => {
  const merged = (mergedAt: number | undefined) => {
    const r = fixRepo('merged')
    return { ...r, prs: [gh(36, 'merged', { branch: FIX, ...(mergedAt === undefined ? {} : { mergedAt }) })] }
  }
  const sends = (r: BoardRepo) => autoKeys(r, FIX)

  it('sends within 30 minutes of the merge', () => {
    expect(sends(merged(NOW))).toEqual(['fix-merged:36'])
    expect(sends(merged(NOW - 30 * MIN + 1))).toEqual(['fix-merged:36'])
    // A merge time ahead of the clock reads as just merged.
    expect(sends(merged(NOW + 5 * MIN))).toEqual(['fix-merged:36'])
  })

  it('never on an old merge, or with no merge time', () => {
    expect(sends(merged(NOW - 30 * MIN))).toEqual([])
    expect(sends(merged(NOW - 3 * 24 * 60 * MIN))).toEqual([])
    expect(sends(merged(undefined))).toEqual([])
  })

  it('the Continue button has no limit', () => {
    for (const r of [merged(NOW - 3 * 24 * 60 * MIN), merged(undefined)]) {
      expect(sendable(r, FIX, 'continue')?.key).toBe('fix-merged:36')
    }
  })
})

describe('a toggle’s repo', () => {
  it('repoPathKey folds case only where the file system ignores it, and never the drive letter', () => {
    expect(repoPathKey({ path: 'E:\\X', caseless: true })).toBe('E:\\x')
    expect(repoPathKey({ path: 'e:\\X' })).toBe('E:\\X')
    expect(repoPathKey({ path: '/X' })).toBe('/X')
  })

  it('upperDrive upper-cases only a leading drive letter', () => {
    expect(upperDrive('e:\\x\\Repo')).toBe('E:\\x\\Repo')
    expect(upperDrive('E:\\x')).toBe('E:\\x')
    expect(upperDrive('\\\\server\\share')).toBe('\\\\server\\share')
    expect(upperDrive('/e:/x')).toBe('/e:/x')
  })
})

describe('what Auto-continue sends at each stop', () => {
  it('each send signal, once', () => {
    for (const s of SIGNALS) {
      const { repo, run } = BY_SIGNAL[s]
      const key = keyOf(s)
      expect(autoKeys(repo, run), s).toEqual(SEND_SIGNALS.has(s) ? [key] : [])
      expect(autoKeys(repo, run, { lastKey: key }), s).toEqual([])
    }
  })

  it('final-merged on an archived close-out', () => {
    // pod archives the plan before the final merge; the merge comes long after the plan's last agent wrote.
    const old = [ended({ plan: 'alpha', session: 'sess-1', lastAt: NOW - 120 * MIN })]
    const closing = (state: PrStatus['state']) => planRepo({ ...DONE, status: 'archived' }, { claims: [claim('alpha')], agents: old, prs: [gh(12, state)] })
    expect(autoKeys(closing('merged'), 'alpha')).toEqual(['final-merged:12'])
    // Not merged yet: nothing to send.
    expect(autoKeys(closing('open'), 'alpha')).toEqual([])
  })

  it('an answered stop once per set of answers', () => {
    const at = (...queue: string[]) => planRepo({ docs: { one: WORK }, queue })
    const first = autoKeys(at(answered(HALT)), 'alpha')
    expect(first).toEqual([expect.stringMatching(/^answered:alpha:1:/)])
    // pod resumed, applied them, and stopped on a new halt you answered: a new key, sent.
    const applied = answered(HALT).replace('**Resolution:** pending', '**Resolution:** 2026-10-22 — retried')
    const again = answered(HALT.replace('gate 1', 'gate 2'), 'skip')
    const next = autoKeys(at(applied, again), 'alpha', { lastKey: first[0]! })
    expect(next).toHaveLength(1)
    expect(next).not.toEqual(first)
    // The halt not answered yet: nothing, even with an answered PENDING.
    expect(autoKeys(at(HALT, answered(DECISION)), 'alpha')).toEqual([])
    // An open PENDING beside the answered halt doesn't hold it back, nor change its key.
    expect(autoKeys(at(answered(HALT), DECISION), 'alpha')).toEqual(first)
    // Another answered key on record doesn't stop this one.
    expect(autoKeys(at(answered(HALT)), 'alpha', { answeredKeys: ['answered:alpha:1:00000000'] })).toEqual(first)
  })
})

describe('auto-continue on a merged task run (/pod:task)', () => {
  const TASK = 'task-scroll'
  const merged = (mergedAt: number | undefined) => {
    const r = fixRepo('merged', 'sess-1', TASK, 'task')
    return { ...r, prs: [gh(36, 'merged', { branch: TASK, ...(mergedAt === undefined ? {} : { mergedAt }) })] }
  }
  const sends = (r: BoardRepo, toggle: Partial<AutoToggleView> = {}) => autoKeys(r, TASK, toggle)

  it('sends within 30 minutes of the merge, with the same key a fix run uses', () => {
    expect(sends(merged(NOW - MIN))).toEqual(['fix-merged:36'])
    expect(sends(merged(NOW - MIN), { lastKey: 'fix-merged:36' })).toEqual([])
  })

  it('never on an old merge, or with no merge time, but the Continue button has no limit', () => {
    for (const r of [merged(NOW - 45 * MIN), merged(undefined)]) {
      expect(sends(r)).toEqual([])
      const reply = sendable(r, TASK, 'continue')!
      expect(reply.key).toBe('fix-merged:36')
      expect(autoMaySend(r, reply, NOW)).toBe(false)
    }
  })
})
