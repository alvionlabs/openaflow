import { describe, expect, it } from 'vitest'
import { hashFor, parseHash } from './run-hash.ts'
import type { RunSummary } from './runs.ts'

const run = (repoId: string, plan?: string): RunSummary => ({
  repoId,
  repo: repoId,
  where: 'x',
  state: plan ? 'running' : 'idle',
  ...(plan ? { plan } : {}),
})

const runs = [run('e--projects-a', 'alpha'), run('e--projects-a', 'beta'), run('e--projects-b')]
const fix: RunSummary = { repoId: 'r', repo: 'web', plan: 'fix-scroll', fix: 'scroll', where: 'build', state: 'running' }

describe('run hash', () => {
  it('hashFor and parseHash round-trip, plan or no plan', () => {
    for (const r of runs) expect(parseHash(hashFor(r))).toEqual({ repoId: r.repoId, plan: r.plan, view: 'pipeline' })
    expect(hashFor(run('a b', 'p/q'))).toBe('#/a%20b/p%2Fq')
    expect(parseHash('#/a%20b/p%2Fq')).toEqual({ repoId: 'a b', plan: 'p/q', view: 'pipeline' })
  })

  it('every hash form parses', () => {
    expect(parseHash('#/r')).toEqual({ repoId: 'r', view: 'pipeline' })
    expect(parseHash('#/r/p')).toEqual({ repoId: 'r', plan: 'p', view: 'pipeline' })
    expect(parseHash('#/r/p/board')).toEqual({ repoId: 'r', plan: 'p', view: 'board' })
    expect(parseHash('#/r/p/board/L1')).toEqual({ repoId: 'r', plan: 'p', view: 'board', slice: 'L1' })
    expect(parseHash('#/r/p/board/H%201')).toEqual({ repoId: 'r', plan: 'p', view: 'board', slice: 'H 1' })
    for (const bad of ['#/r/p/pipeline', '#/r/p/board/L1/x', '#/r/p/x/L1', '#/r/p/board/', '#/r//board', '#/r/p/board/%E0%A4%A']) {
      expect(parseHash(bad), bad).toBeUndefined()
    }
    // A saved run with no plan goes by its id, there and back. One with a plan keeps the plan's hash.
    const id = '3f2b8c1e-5d47-4a90-9b1c-0e6f7a8b9c0d'
    expect(hashFor({ ...run('a b'), id })).toBe(`#/a%20b/run/${id}`)
    expect(parseHash(`#/a%20b/run/${id}`)).toStrictEqual({ repoId: 'a b', id, view: 'pipeline' })
    expect(hashFor({ ...run('r', 'p'), id }, 'board')).toBe('#/r/p/board')
    // Only an id counts after `run/`, so a plan named `run` still opens, with each of its views.
    expect(parseHash('#/r/run')).toStrictEqual({ repoId: 'r', plan: 'run', view: 'pipeline' })
    expect(parseHash('#/r/run/board/L1')).toStrictEqual({ repoId: 'r', plan: 'run', view: 'board', slice: 'L1' })
    expect(parseHash('#/r/run/file/a.md')).toStrictEqual({ repoId: 'r', plan: 'run', view: 'file', file: 'a.md' })
    for (const bad of ['#/r/run/x', `#/r/run/${id}/board`, `#/r/p/${id}`]) expect(parseHash(bad), bad).toBeUndefined()
  })

  it('hashFor builds each form, encoded', () => {
    expect(hashFor(runs[0]!)).toBe('#/e--projects-a/alpha')
    expect(hashFor(runs[0]!, 'pipeline', 'L1')).toBe('#/e--projects-a/alpha')
    expect(hashFor(runs[0]!, 'board')).toBe('#/e--projects-a/alpha/board')
    expect(hashFor(run('a b', 'p/q'), 'board', 'C/1')).toBe('#/a%20b/p%2Fq/board/C%2F1')
    expect(parseHash('#/a%20b/p%2Fq/board/C%2F1')).toEqual({ repoId: 'a b', plan: 'p/q', view: 'board', slice: 'C/1' })
  })

  it('hashFor builds the agent route, encoded', () => {
    expect(hashFor(fix, 'agent', 'a/1')).toBe('#/r/fix-scroll/agent/a%2F1')
  })

  it('file view', () => {
    const plan = run('r', 'p')
    const hash = hashFor(plan, 'file', 'reports/a b.html')
    expect(hash).toBe('#/r/p/file/reports%2Fa%20b.html')
    expect(parseHash(hash)).toEqual({ repoId: 'r', plan: 'p', view: 'file', file: 'reports/a b.html' })
    expect(parseHash(hashFor(run('a b', 'p/q'), 'file', 'design-drafts/%x#.png'))).toEqual({ repoId: 'a b', plan: 'p/q', view: 'file', file: 'design-drafts/%x#.png' })
    // A one-off run can have a report. A repo row, or no path: the run's own hash.
    expect(hashFor(fix, 'file', 'reports/a.html')).toBe('#/r/fix-scroll/file/reports%2Fa.html')
    expect(hashFor(run('r'), 'file', 'reports/a.html')).toBe('#/r')
    expect(hashFor(plan, 'file')).toBe('#/r/p')
    expect(hashFor(plan, 'file', '')).toBe('#/r/p')
    // A malformed escape, an empty or split path, or no plan reads nothing.
    for (const bad of ['#/r/p/file/%E0', '#/r/p/file', '#/r/p/file/', '#/r/p/file/a/b', '#/r/file/a', '#/r/p/file/a/board']) {
      expect(parseHash(bad), bad).toBeUndefined()
    }
    // Old hashes parse as before, with no file.
    expect(parseHash('#/r/p/board/L1')).toStrictEqual({ repoId: 'r', plan: 'p', view: 'board', slice: 'L1' })
    expect(parseHash('#/r/fix-scroll/agent/a%2F1')).toStrictEqual({ repoId: 'r', plan: 'fix-scroll', view: 'agent', agent: 'a/1' })
    expect(parseHash('#/r/p')).toStrictEqual({ repoId: 'r', plan: 'p', view: 'pipeline' })
  })
})
