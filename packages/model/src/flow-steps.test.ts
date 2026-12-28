import { describe, expect, it } from 'vitest'
import type { BoardRepo, PrStatus } from './board.ts'
import { fromPipeline, readResearch, readStaging, stagingBranches, type FlowCtx } from './flow-steps.ts'
import { buildPipeline, planState } from './pipeline.ts'
import { buildRepoModel, type RepoFiles } from './run-model.ts'

// Every snapshot is built inline: test/no-io.test.ts scans this folder, so no file reads here.

const NOW = Date.UTC(2026, 9, 30, 12)
const MIN = 60_000
const README = '# pod docs\n\npod docs: 2\n'
const STAGING_DECISION = '# Decisions\n\n## 2026-10-18 — merge target: staging\n\nDecision: merges land on `pod-staging`; the human moves them to `main`.\n'

type RepoOpts = { links?: string; sprints?: [slug: string, status: string][]; research?: string[]; decisions?: string; prs?: PrStatus[] }

function planDoc({ links = '', sprints = [['one', 'active']] }: RepoOpts): string {
  return [
    '# Plan: Alpha',
    '',
    '_Generated: 2026-10-18 · Status: active_',
    '',
    '## Goal',
    '',
    links,
    '',
    '## Sprint sequence',
    '',
    '| Sprint | Goal | Status | Depends on |',
    '|--------|------|--------|------------|',
    ...sprints.map(([slug, status]) => `| ${slug} | goal | ${status} | — |`),
    '',
  ].join('\n')
}

const SPRINT = [
  '# Sprint: one',
  '',
  '_From plan: pod-docs/plans/alpha.md · Slug: one · Status: active · Generated: 2026-10-18_',
  '',
  '## Status board',
  '',
  '| Wave | Slice | Title | Branch | PR | Status | Confidence | Depends on |',
  '|------|-------|-------|--------|----|--------|------------|------------|',
  '| 1 | A1 | Title A1 | one-A1 | #5 | merged | high | — |',
  '| 2 | B1 | Title B1 | one-B1 | — | pending | — | A1 |',
  '',
].join('\n')

function repo(o: RepoOpts = {}): BoardRepo {
  const files: RepoFiles = { 'pod-docs/README.md': README, 'pod-docs/plans/alpha.md': planDoc(o), 'pod-docs/sprints/one.md': SPRINT }
  for (const slug of o.research ?? []) files[`pod-docs/research/${slug}.md`] = '# Research\n'
  if (o.decisions !== undefined) files['pod-docs/decisions.md'] = o.decisions
  return { id: 'r', name: 'r', path: '/r', source: 'registered', model: buildRepoModel(files), agents: [], prs: o.prs ?? [], claims: [] }
}
/** What a reading gets: plan alpha of the repo, with its pipeline. */
function ctxOf(o: RepoOpts = {}): FlowCtx {
  const r = repo(o)
  const plan = r.model.plans[0]!
  const state = planState(r, plan, NOW)
  return { repo: r, plan, now: NOW, state, pipeline: buildPipeline(r, 'alpha', NOW, state)! }
}

const gh = (number: number, state: PrStatus['state'], branch: string, base?: string, mergedAt?: number): PrStatus => ({
  number,
  state,
  checks: 'pass',
  checkedAt: NOW,
  branch,
  ...(base === undefined ? {} : { base }),
  ...(mergedAt === undefined ? {} : { mergedAt }),
})

describe('the readings that the cards take', () => {
  it('research with no researcher: done only with a report, also one that the plan links', () => {
    expect(readResearch(ctxOf({ research: ['alpha'] })).state).toBe('done')
    expect(readResearch(ctxOf({ research: ['live-feed'], links: 'See [it](../research/live-feed.md).' })).state).toBe('done')
    // A link to a report that isn't there proves nothing.
    expect(readResearch(ctxOf({ links: 'See research/gone.md.' })).state).toBe('unknown')
    expect(readResearch(ctxOf())).toEqual({ state: 'skipped', detail: '' })
  })

  it('a sprint slugged like a step of the pipeline never supplies that step', () => {
    const named = (first: string, last: string) => ctxOf({ decisions: STAGING_DECISION, sprints: [[first, 'done'], ['one', 'active'], [last, 'planned']] })
    expect(fromPipeline('check', 'review')(named('review', 'fix'))).toEqual({ state: 'wait', detail: 'not started' })
    const other = named('final-pr', 'go')
    expect(fromPipeline('ship', 'final-pr')(other)?.state).toBe('wait')
    expect(fromPipeline('plan', 'go')(other)?.state).toBe('done')
    // So the staging PR waits for the final PR too.
    expect(readStaging(other)).toEqual({ state: 'wait', detail: 'after the final PR' })
  })

  describe('staging → main', () => {
    const staging = (o: RepoOpts = {}) => readStaging(ctxOf(o))
    // The final PR #80 merged into pod-staging an hour ago.
    const merged = gh(80, 'merged', 'alpha', 'pod-staging', NOW - 60 * MIN)

    it('is left out with no staging branch', () => {
      expect(staging()).toBeUndefined()
      // A final PR into main isn't staging.
      expect(staging({ prs: [gh(80, 'merged', 'alpha', 'main')] })).toBeUndefined()
    })

    it('waits for the final PR', () => {
      expect(staging({ decisions: STAGING_DECISION })).toEqual({ state: 'wait', detail: 'after the final PR' })
      expect(staging({ decisions: STAGING_DECISION, prs: [gh(80, 'open', 'alpha', 'pod-staging')] })).toEqual({ state: 'wait', detail: 'after the final PR' })
    })

    it('is left out once a later decision merges plans into main', () => {
      const decisions = `${STAGING_DECISION}\n## 2026-12-23 — merge target: main (human)\n\nNo \`pod-staging\` any more.\n`
      // The final PR open, then merged, with an old staging PR still open: neither shows a staging step or asks gh for it.
      for (const state of ['open', 'merged'] as const) {
        const o = { decisions, prs: [gh(80, state, 'alpha', 'main'), gh(13, 'open', 'pod-staging', 'main')] }
        expect(staging(o)).toBeUndefined()
        expect(stagingBranches(repo(o))).toEqual([])
      }
    })

    it('then needs you while the staging PR is open, and is done once it merges', () => {
      // The final PR's base alone names the staging branch.
      expect(staging({ prs: [merged] })).toEqual({ state: 'wait', detail: 'not open yet' })
      expect(staging({ prs: [merged, gh(91, 'open', 'pod-staging', 'main')] })).toEqual({ state: 'you', detail: 'PR #91 · you merge', waitsOnPr: true })
      expect(staging({ prs: [merged, gh(91, 'merged', 'pod-staging', 'main', NOW - 5 * MIN)] })).toEqual({ state: 'done', detail: 'merged PR #91' })
    })

    it('an open staging PR always counts, even one pod reused from an earlier plan', () => {
      // Gate 7 reuses the open pod-staging → main PR, so its number is below this plan's final PR.
      expect(staging({ prs: [merged, gh(13, 'open', 'pod-staging', 'main')] })).toEqual({ state: 'you', detail: 'PR #13 · you merge', waitsOnPr: true })
    })

    it('a merged staging PR counts only when it merged after the final PR', () => {
      // The reused #13 merged after #80: done.
      expect(staging({ prs: [merged, gh(13, 'merged', 'pod-staging', 'main', NOW - 5 * MIN)] })).toEqual({ state: 'done', detail: 'merged PR #13' })
      // The last plan's staging PR merged before this plan's final PR: not this plan's.
      expect(staging({ prs: [merged, gh(70, 'merged', 'pod-staging', 'main', NOW - 120 * MIN)] })).toEqual({ state: 'wait', detail: 'not open yet' })
      // A higher number proves nothing without times.
      expect(staging({ prs: [merged, gh(91, 'merged', 'pod-staging', 'main')] })).toEqual({ state: 'wait', detail: 'not open yet' })
      expect(staging({ prs: [gh(80, 'merged', 'alpha', 'pod-staging'), gh(91, 'merged', 'pod-staging', 'main', NOW)] })).toEqual({ state: 'wait', detail: 'not open yet' })
    })

    it("a closed staging PR isn't shown as this plan's: no time says which plan it was", () => {
      expect(staging({ prs: [merged, gh(91, 'closed', 'pod-staging', 'main')] })).toEqual({ state: 'wait', detail: 'not open yet' })
    })

    it("uses the final PR's own staging base over the decision", () => {
      const prs = [gh(80, 'merged', 'alpha', 'alpha-staging'), gh(91, 'open', 'alpha-staging', 'main'), gh(92, 'open', 'pod-staging', 'main')]
      expect(staging({ decisions: STAGING_DECISION, prs })).toEqual({ state: 'you', detail: 'PR #91 · you merge', waitsOnPr: true })
    })
  })
})

describe('stagingBranches', () => {
  it('asks gh about the staging branch only once a plan reaches its final PR', () => {
    // Mid-sprint: nothing to ask.
    expect(stagingBranches(repo({ decisions: STAGING_DECISION }))).toEqual([])
    // Every sprint done: the decision's branch.
    expect(stagingBranches(repo({ decisions: STAGING_DECISION, sprints: [['one', 'done']] }))).toEqual(['pod-staging'])
    // A final PR found with a staging base names it, decision or not.
    expect(stagingBranches(repo({ prs: [gh(80, 'merged', 'alpha', 'alpha-staging')] }))).toEqual(['alpha-staging'])
    // No staging at all.
    expect(stagingBranches(repo({ sprints: [['one', 'done']] }))).toEqual([])
  })
})
