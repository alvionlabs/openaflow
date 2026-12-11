import { describe, expect, it } from 'vitest'
import type { BoardRepo, PrStatus } from './board.ts'
import { buildRepoModel } from './run-model.ts'
import { runName } from './run-name.ts'
import type { RunSummary } from './runs.ts'

const NOW = Date.UTC(2026, 9, 20, 12)
const PLAN_DOC = '# Sprint column view\n\n**Status:** active\n'
const repoWith = (over: Partial<BoardRepo> = {}): BoardRepo => ({
  id: 'r',
  name: 'web',
  path: '/w',
  source: 'registered',
  model: buildRepoModel({ 'pod-docs/README.md': '# pod docs\n\npod docs: 2\n', 'pod-docs/plans/sprint-column.md': PLAN_DOC }),
  agents: [],
  prs: [],
  claims: [],
  ...over,
})
const planRun = (over: Partial<RunSummary> = {}): RunSummary => ({ repoId: 'r', repo: 'web', plan: 'sprint-column', where: 'x', state: 'running', ...over })
const fixRun: RunSummary = { repoId: 'r', repo: 'web', plan: 'fix-sprint-column', fix: 'sprint-column', where: 'x', state: 'running' }
const pr = (title: string | undefined): PrStatus => ({ number: 58, state: 'open', checks: 'none', checkedAt: NOW, branch: 'fix-sprint-column', ...(title === undefined ? {} : { title }) })

describe('run name', () => {
  it('a plan run: its own title, else the plan doc title, else the slug made readable', () => {
    expect(runName(planRun({ title: 'Own title' }), repoWith())).toBe('Own title')
    expect(runName(planRun(), repoWith())).toBe('Sprint column view')
    expect(runName(planRun({ plan: 'run_header-spacing' }), repoWith())).toBe('Run header spacing')
    expect(runName(planRun(), undefined)).toBe('Sprint column')
  })

  it('a repo row: the repo', () => {
    expect(runName({ repoId: 'r', repo: 'web', where: 'x', state: 'idle' }, repoWith())).toBe('web')
  })

  it('a one-off run: its PR title without the commit prefix, else its slug made readable', () => {
    expect(runName(fixRun, repoWith({ prs: [pr('fix(runs): Calm the header')] }))).toBe('Calm the header')
    expect(runName(fixRun, repoWith({ prs: [pr('Note: keep this')] }))).toBe('Note: keep this')
    expect(runName(fixRun, repoWith({ prs: [pr('fix(runs): ')] }))).toBe('Sprint column')
    expect(runName(fixRun, repoWith({ prs: [pr(undefined)] }))).toBe('Sprint column')
    expect(runName(fixRun, repoWith())).toBe('Sprint column')
    expect(runName(fixRun, undefined)).toBe('Sprint column')
  })
})
