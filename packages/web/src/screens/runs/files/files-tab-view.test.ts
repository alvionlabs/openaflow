import { describe, expect, it } from 'vitest'
import { buildRepoModel, hashFor, type BoardRepo, type RunSummary } from '@openaflow/model'
import { EMPTY, filesView } from './files-tab-view.ts'

const README = '# pod docs\n\npod docs: 2\n'
const PLAN = ['# Plan: Alpha', '', '_Generated: 2026-12-15 · Status: active_', '', '## Sprint sequence', '', '| Sprint | Goal | Status | Depends on |', '|--------|------|--------|------------|', '| alpha-s1 | g | active | — |', ''].join('\n')
const SPRINT = ['# Sprint: alpha-s1', '', '_Slug: alpha-s1 · Status: active · Generated: 2026-12-15_', '', '## Status board', '', '| Wave | Slice | Title | Branch | PR | Status | Confidence | Depends on |', '|------|-------|-------|--------|----|--------|------------|------------|', '| 1 | A1 | Title | alpha-s1-A1 | — | pending | — | — |', ''].join('\n')

const repoOf = (files: Record<string, string>): BoardRepo => ({ id: 'r', name: 'r', path: '/r', source: 'registered', model: buildRepoModel({ 'pod-docs/README.md': README, 'pod-docs/plans/alpha.md': PLAN, 'pod-docs/sprints/alpha-s1.md': SPRINT, ...files }), agents: [], prs: [], claims: [] })
const run = (plan = 'alpha'): RunSummary => ({ repoId: 'r', repo: 'r', plan, where: '', state: 'idle' }) as RunSummary

describe('groups', () => {
  it('lists the groups in order with only their files, each row a link to the viewer', () => {
    const repo = repoOf({
      'pod-docs/reports/alpha.html': '',
      'pod-docs/design-drafts/alpha-look.html': '',
      'pod-docs/design-drafts/alpha-a b.html': '',
      'pod-docs/research/alpha.md': '',
    })
    const groups = filesView(repo, run())
    expect(groups.map((g) => g.heading)).toEqual(['Report', 'Design', 'Research', 'Plan'])
    expect(groups.map((g) => g.rows.map((r) => r.path))).toEqual([
      ['pod-docs/reports/alpha.html'],
      ['pod-docs/design-drafts/alpha-a b.html', 'pod-docs/design-drafts/alpha-look.html'],
      ['pod-docs/research/alpha.md'],
      ['pod-docs/plans/alpha.md', 'pod-docs/sprints/alpha-s1.md'],
    ])
    expect(groups[1]!.rows.map((r) => r.name)).toEqual(['alpha-a b.html', 'alpha-look.html'])
    for (const g of groups) for (const r of g.rows) expect(r.href).toBe(hashFor(run(), 'file', r.path.replace(/^pod-docs\//, '')))
    expect(groups[0]!.rows[0]!.href).toBe('#/r/alpha/file/reports%2Falpha.html')
    expect(groups[1]!.rows[0]!.href).toContain('alpha-a%20b.html')
  })

  it('leaves out an empty group, and names the state folder of a non-legacy plan', () => {
    const only = filesView(repoOf({}), run())
    expect(only.map((g) => g.heading)).toEqual(['Plan'])
    const dir = '.openaflow/workflows/w/state'
    const repo: BoardRepo = {
      ...repoOf({}),
      model: buildRepoModel({ '.openaflow/': '', '.openaflow/workflows/w/': '', [`${dir}/README.md`]: README, [`${dir}/plans/alpha.md`]: PLAN, [`${dir}/reports/alpha.html`]: '' }),
    }
    const groups = filesView(repo, run())
    expect(groups.map((g) => g.heading)).toEqual(['Report', 'Plan'])
    expect(groups[0]!.rows[0]!.path).toBe(`${dir}/reports/alpha.html`)
  })

  it('lists the report of a task, and beside a plan those of its side tasks', () => {
    const repo = repoOf({ 'pod-docs/reports/task-a.html': '', 'pod-docs/reports/task-b.html': '', 'pod-docs/reports/task-z.html': '' })
    const rows = (r: BoardRepo, x: RunSummary) => filesView(r, x).flatMap((g) => g.rows.map((row) => [g.heading, row.path, row.href]))
    const task = { ...run('task-a'), fix: 'a' }
    expect(rows(repo, task)).toEqual([['Report', 'pod-docs/reports/task-a.html', '#/r/task-a/file/reports%2Ftask-a.html']])
    expect(rows(repo, { ...run('task-none'), fix: 'none' })).toEqual([])
    const saved = { ...repo, saved: [{ id: 'i', kind: 'work' as const, ref: 'alpha', others: ['task-b'], startedAt: 1, sessions: [] }] }
    expect(rows(saved, run())[0]).toEqual(['Report', 'pod-docs/reports/task-b.html', '#/r/alpha/file/reports%2Ftask-b.html'])
    expect(rows(saved, run())).toHaveLength(3)
  })

  it('says "No files yet." with no files, or no plan', () => {
    expect(EMPTY).toBe('No files yet.')
    expect(filesView(repoOf({}), run('missing'))).toEqual([])
    const bare: BoardRepo = { ...repoOf({}), model: buildRepoModel({ 'pod-docs/README.md': README, 'pod-docs/plans/alpha.md': PLAN }) }
    // The plan doc itself is a file, so a plan with a doc is never empty; a missing plan is.
    expect(filesView(bare, run()).flatMap((g) => g.rows)).toHaveLength(1)
  })
})
