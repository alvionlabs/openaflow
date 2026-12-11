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
})
