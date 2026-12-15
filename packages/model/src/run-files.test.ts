import { describe, expect, it } from 'vitest'
import * as model from './index.ts'
import { runFiles, VIEW_EXTENSIONS, type RunFile } from './run-files.ts'
import { buildRepoModel, type PlanModel, type RepoFiles, type RepoModel } from './run-model.ts'

// Every model is built inline from text: test/no-io.test.ts scans this folder, so no file reads here.

const README = '# pod docs\n\npod docs: 2\n'

/** A plan doc whose sprint table lists `sprints` in order. `extra` goes in its body (research links). */
const plan = (title: string, sprints: string[], extra = '') =>
  [
    `# Plan: ${title}`,
    '',
    '_Generated: 2026-12-15 · Status: active_',
    extra,
    '',
    '## Sprint sequence',
    '',
    '| Sprint | Goal | Status | Depends on |',
    '|--------|------|--------|------------|',
    ...sprints.map((s) => `| ${s} | g | active | — |`),
    '',
  ].join('\n')

/** A sprint doc with one slice; `slug` is its `Slug:` header. */
const sprint = (slug: string) =>
  [
    `# Sprint: ${slug}`,
    '',
    `_Slug: ${slug} · Status: active · Generated: 2026-12-15_`,
    '',
    '## Status board',
    '',
    '| Wave | Slice | Title | Branch | PR | Status | Confidence | Depends on |',
    '|------|-------|-------|--------|----|--------|------------|------------|',
    `| 1 | A1 | Title | ${slug}-A1 | — | pending | — | — |`,
    '',
  ].join('\n')

/** The files under one state folder, as the server reads them: view files are keyed with `''`. */
const under = (dir: string, files: RepoFiles): RepoFiles => Object.fromEntries(Object.entries(files).map(([rel, text]) => [`${dir}/${rel}`, text]))

const STATE = (name: string) => `.openaflow/workflows/${name}/state`
const workflow = (name: string, files: RepoFiles): RepoFiles => ({ [`.openaflow/workflows/${name}/`]: '', ...under(STATE(name), files) })

function planOf(repo: RepoModel, slug: string): PlanModel {
  const found = repo.plans.find((p) => p.slug === slug)
  if (!found) throw new Error(`no plan ${slug}`)
  return found
}

const paths = (files: RunFile[]) => files.map((f) => `${f.kind} ${f.path}`)

describe('runFiles', () => {
  it('order and kinds', () => {
    const own: RepoFiles = {
      'README.md': README,
      'plans/alpha.md': plan('Alpha', ['two', 'one'], 'See research/topic.md.'),
      'sprints/one.md': sprint('one'),
      'sprints/two.md': sprint('two'),
      'reports/alpha.html': '',
      'design-drafts/alpha.png': '',
      'design-drafts/alpha-look.html': '',
      'design-drafts/alpha-b.html': '',
      'research/alpha.html': '',
      'research/alpha.md': '',
      'research/topic.md': '',
    }
    const expected = [
      'report reports/alpha.html',
      'design design-drafts/alpha-b.html',
      'design design-drafts/alpha-look.html',
      'design design-drafts/alpha.png',
      'research research/alpha.md',
      'research research/alpha.html',
      'research research/topic.md',
      'plan plans/alpha.md',
      'plan sprints/two.md',
      'plan sprints/one.md',
    ]

    // pod-docs.
    const legacy = buildRepoModel(under('pod-docs', own))
    const files = runFiles(legacy, planOf(legacy, 'alpha'))
    expect(paths(files)).toEqual(expected)
    expect(files[0]).toEqual({ kind: 'report', path: 'reports/alpha.html', name: 'alpha.html' })
    expect(files.at(-1)).toEqual({ kind: 'plan', path: 'sprints/one.md', name: 'one.md' })

    // Two workflows: each plan gets its own folder's files only, never another folder's, never pod-docs'.
    const other: RepoFiles = {
      'README.md': README,
      'plans/beta.md': plan('Beta', []),
      'reports/alpha.html': '',
      'design-drafts/alpha-x.html': '',
      'research/topic.html': '',
      'research/alpha.md': '',
    }
    const repo = buildRepoModel({ '.openaflow/': '', ...workflow('a', own), ...workflow('b', other), ...under('pod-docs', other) })
    expect(paths(runFiles(repo, planOf(repo, 'alpha')))).toEqual(expected)
    expect(paths(runFiles(repo, planOf(repo, 'beta')))).toEqual(['plan plans/beta.md'])
  })

  it('draft prefix', () => {
    const drafts: RepoFiles = {
      'README.md': README,
      'plans/ui.md': plan('UI', []),
      'plans/ui-rework.md': plan('UI rework', []),
      'design-drafts/ui-look.html': '',
      'design-drafts/ui.html': '',
      'design-drafts/ui.SVG': '',
      'design-drafts/ui.v2.html': '',
      'design-drafts/ui-rework-look.html': '',
      'design-drafts/ui-rework.html': '',
      'design-drafts/uix.html': '',
    }
    const repo = buildRepoModel(under('pod-docs', drafts))
    const design = (slug: string) => runFiles(repo, planOf(repo, slug)).filter((f) => f.kind === 'design').map((f) => f.name)
    // `<slug>.<ext>` in any case; `ui.v2.html` has more than an extension after the slug, so it's no draft.
    expect(design('ui')).toEqual(['ui-look.html', 'ui.SVG', 'ui.html'])
    // `ui-rework.html` is `ui-rework`'s own draft by name, so `ui` doesn't take it either.
    expect(design('ui-rework')).toEqual(['ui-rework-look.html', 'ui-rework.html'])

    // A longer slug in another state folder takes nothing from this one.
    const split = buildRepoModel({
      '.openaflow/': '',
      ...workflow('a', { 'README.md': README, 'plans/ui.md': plan('UI', []), 'design-drafts/ui-rework-look.html': '' }),
      ...workflow('b', { 'README.md': README, 'plans/ui-rework.md': plan('UI rework', []) }),
    })
    expect(runFiles(split, planOf(split, 'ui')).map((f) => f.path)).toEqual(['design-drafts/ui-rework-look.html', 'plans/ui.md'])
    expect(runFiles(split, planOf(split, 'ui-rework')).map((f) => f.path)).toEqual(['plans/ui-rework.md'])
  })

  it('edges', () => {
    const files: RepoFiles = {
      'README.md': README,
      // A live copy too: the archived one wins, and only it is listed.
      'plans/old.md': plan('Old live', []),
      // Linked research: `wide` has only `.html`; the plan's own slug is linked too and listed once.
      'plans/archive/old.md': plan('Old', ['done-one', 'no-doc', 'live', 'renamed', 'renamed-file'], 'See research/wide.html, research/old.md, and research/wide.md.'),
      'sprints/archive/done-one.md': sprint('done-one'),
      'sprints/live.md': sprint('live'),
      // A doc whose `Slug:` header differs from its file name: `sprints/renamed.md` isn't a file, so it's left out,
      // and row `renamed-file` has no doc, so this file isn't its doc either.
      'sprints/renamed-file.md': sprint('renamed'),
      'reports/old.html': '',
      'reports/old.md': '',
      'design-drafts/old-notes.txt': '',
      'design-drafts/old-shot.PNG': '',
      'design-drafts/old-a.jpeg': '',
      'design-drafts/old-b.webp': '',
      'research/old.md': '',
      'research/wide.html': '',
    }
    const repo = buildRepoModel(under('pod-docs', files))
    expect(paths(runFiles(repo, planOf(repo, 'old')))).toEqual([
      'report reports/old.html',
      'design design-drafts/old-a.jpeg',
      'design design-drafts/old-b.webp',
      'design design-drafts/old-shot.PNG',
      'research research/old.md',
      'research research/wide.html',
      'plan plans/archive/old.md',
      'plan sprints/archive/done-one.md',
      'plan sprints/live.md',
    ])

    // Drafts sort by name even when stateFiles comes in another order.
    expect(runFiles({ ...repo, stateFiles: [...(repo.stateFiles ?? [])].reverse() }, planOf(repo, 'old'))).toEqual(runFiles(repo, planOf(repo, 'old')))

    // A model with no stateFiles (an older server) lists nothing; a file not in stateFiles is left out.
    const { stateFiles: _, ...bare } = repo
    expect(runFiles(bare, planOf(repo, 'old'))).toEqual([])
    expect(runFiles({ ...repo, stateFiles: ['pod-docs/reports/other.html'] }, planOf(repo, 'old'))).toEqual([])
    // With no archived copy listed, the live plan doc is the plan's file.
    expect(paths(runFiles({ ...repo, stateFiles: ['pod-docs/plans/old.md'] }, planOf(repo, 'old')))).toEqual(['plan plans/old.md'])
  })

  it('view extensions', () => {
    expect([...VIEW_EXTENSIONS]).toEqual(['.html', '.md', '.css', '.js', '.png', '.jpg', '.jpeg', '.gif', '.svg', '.webp'])
    expect(typeof model.runFiles).toBe('function')
    expect(model.VIEW_EXTENSIONS).toBe(VIEW_EXTENSIONS)
  })
})
