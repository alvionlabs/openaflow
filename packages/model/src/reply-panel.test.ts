import { describe, expect, it } from 'vitest'
import { withAppRuns } from '../test/load-fixture.ts'
import type { AgentRun, BoardRepo } from './board.ts'
import { replyPanel, NO_SESSION } from './reply-panel.ts'
import { buildRepoModel } from './run-model.ts'
import type { RunSummary } from './runs.ts'

const NOW = Date.UTC(2026, 9, 21, 12)
const MIN = 60_000
const README = '# pod docs\n\npod docs: 2\n'

const PLAN = [
  '# Plan: alpha',
  '',
  '_Generated: 2026-10-21 · Status: active · Grilled-with: grilling_',
  '',
  '## Sprint sequence',
  '',
  '| Sprint | Goal | Status | Depends on |',
  '|--------|------|--------|------------|',
  '| one | goal | active | — |',
  '',
].join('\n')

const SPRINT = [
  '# Sprint: one',
  '',
  '_From plan: pod-docs/plans/alpha.md · Slug: one · Status: active · Generated: 2026-10-21_',
  '',
  '## Status board',
  '',
  '| Wave | Slice | Title | Branch | PR | Status | Confidence | Depends on |',
  '|------|-------|-------|--------|----|--------|------------|------------|',
  '| 1 | A1 | Title | one-A1 | [#7](https://github.com/o/r/pull/7) | pushed | medium | — |',
  '',
].join('\n')

const PATH = 'E:\\Projects\\some repo with a long folder name'

function repo(agents: AgentRun[] = [], path = PATH): BoardRepo {
  const model = buildRepoModel({ 'pod-docs/README.md': README, 'pod-docs/plans/alpha.md': PLAN, 'pod-docs/sprints/one.md': SPRINT })
  return withAppRuns({ id: 'id-r', name: 'r', path, source: 'registered', model, agents, prs: [], claims: [] })
}

const agent = (over: Partial<AgentRun>): AgentRun => ({ id: 'a1', session: 's', type: 'pod:engineer', tokens: 0, ended: true, plan: 'alpha', ...over })
const run = (over: Partial<RunSummary> = {}): RunSummary => ({ repoId: 'id-r', repo: 'r', plan: 'alpha', where: 'one · wave 1/1', state: 'needs-you', ...over })

const clock = (ms: number) => {
  const d = new Date(ms)
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

describe('reply panel', () => {
  it('gives no resume line for a session the board cannot prove is the repo’s', () => {
    const view = replyPanel(run(), repo([agent({ session: 's1', lastAt: NOW - 40 * MIN, sessionUnproven: true })]), NOW)
    expect(view?.session?.resume).toBeUndefined()
  })

  describe('the copied cd command', () => {
    const cdFor = (path: string) => replyPanel(run(), repo([agent({ session: 's1', lastAt: NOW - 40 * MIN })], path), NOW)?.session?.cd

    it('a Windows path keeps its double quotes', () => {
      expect(cdFor(PATH)).toBe('cd "E:\\Projects\\some repo with a long folder name"')
      expect(cdFor('C:/work/repo')).toBe('cd "C:/work/repo"')
    })

    it('a Windows path a shell could run part of gets no cd line', () => {
      for (const ch of ['$', '(', ')', '`']) {
        expect(cdFor(`E:\\Projects\\a${ch}b`), ch).toBeUndefined()
      }
      expect(cdFor('E:\\Projects\\$(calc)')).toBeUndefined()
      expect(cdFor('C:/work/a$b')).toBeUndefined()
    })

    it('a Windows path with a curly double quote gets no cd line: PowerShell reads it as closing the string', () => {
      for (const ch of ['\u201C', '\u201D', '\u201E']) {
        expect(cdFor(`E:\\Projects\\x${ch}; calc; ${ch}y`), ch).toBeUndefined()
      }
    })

    it('other characters that are plain inside the quotes keep the cd line', () => {
      for (const p of ['E:\\a&b', 'E:\\a;b', 'E:\\a%b', 'E:\\a%USERNAME%b', "E:\\it's", 'E:\\a!b', 'E:\\a\u2019b']) {
        expect(cdFor(p), p).toBe(`cd "${p}"`)
      }
    })

    it('a POSIX path is single-quoted, so the shell runs nothing in it', () => {
      expect(cdFor('/home/me/some repo')).toBe("cd '/home/me/some repo'")
      // `$(x)`, a backtick, `"` and `!` are plain text inside single quotes; a `'` closes, escapes, and reopens.
      expect(cdFor('/tmp/a$(touch x)`id`"b"!c')).toBe(`cd '/tmp/a$(touch x)\`id\`"b"!c'`)
      const Q = "'\\''" // a `'` inside single quotes: close, escaped quote, reopen
      expect(cdFor("/tmp/it's here")).toBe(`cd '/tmp/it${Q}s here'`)
      expect(cdFor("/tmp/''")).toBe(`cd '/tmp/${Q}${Q}'`)
    })
  })

  it('rows keep word, why, and session lines', () => {
    const start = NOW - 50 * MIN
    const id = '0f6c1e2a-5b7d-4c11-9a3e-2d4f6b8c0e1a'
    const view = replyPanel(run(), repo([agent({ session: id, startedAt: start, lastAt: NOW - 40 * MIN })]), NOW)
    // The word, its why, and the chat: session line, its first agent's time, cd and resume.
    expect(view).toEqual({
      target: { repoId: 'id-r', run: 'alpha' },
      rows: [{ key: 'continue', word: 'continue', why: 'Merge PR #7, then reply continue.' }],
      session: { line: `Session ${id}`, time: `first agent ${clock(start)}`, path: PATH, cd: `cd "${PATH}"`, resume: `claude --resume ${id}` },
    })

    // No start known: no time. An id outside the pattern: no resume line, only the id.
    const odd = replyPanel(run(), repo([agent({ session: 'odd id', startedAt: undefined, lastAt: NOW - 40 * MIN })]), NOW)
    expect(odd?.session).toEqual({ line: 'Session odd id', path: PATH, cd: `cd "${PATH}"` })

    // No session: the no-session text instead.
    const none = replyPanel(run(), repo(), NOW)
    expect(none).toEqual({ target: { repoId: 'id-r', run: 'alpha' }, rows: [{ key: 'continue', word: 'continue', why: 'Merge PR #7, then reply continue.' }], noSession: NO_SESSION })

    // Once the PR merged: only the why moves. The app can't send into a chat of another terminal, so a row never offers it.
    const waiting = repo([agent({ session: id, startedAt: start, lastAt: NOW - 40 * MIN })])
    waiting.prs = [{ number: 7, state: 'merged', checks: 'pass', checkedAt: NOW }]
    expect(replyPanel(run(), waiting, NOW)).toEqual({
      target: { repoId: 'id-r', run: 'alpha' },
      rows: [{ key: 'continue', word: 'continue', why: 'PR #7 merged.' }],
      session: { line: `Session ${id}`, time: `first agent ${clock(start)}`, path: PATH, cd: `cd "${PATH}"`, resume: `claude --resume ${id}` },
    })
    expect(NO_SESSION).toBe('No pod session found for this run. Paste it in the chat that runs it.')

    // Nothing for a repo row, no run, no repo, or a run with no reply.
    expect(replyPanel(run({ plan: undefined, where: 'no active plan', state: 'idle' }), repo(), NOW)).toBeUndefined()
    expect(replyPanel(undefined, repo(), NOW)).toBeUndefined()
    expect(replyPanel(run(), undefined, NOW)).toBeUndefined()
    const working = repo([agent({ sprint: 'one', slice: 'A1', ended: false, startedAt: NOW - 5 * MIN, lastAt: NOW - MIN })])
    expect(replyPanel(run(), working, NOW)).toBeUndefined()
  })
})
