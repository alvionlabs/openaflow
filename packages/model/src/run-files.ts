// The files the in-app viewer lists for one run. A plan run: its report, design drafts, research, and plan and
// sprint docs. A one-off run: the report that pod wrote after its merge, if you asked for one. They are read from `RepoModel.stateFiles` under the plan's own state folder. Pure: names only.

import type { BoardRepo } from './board.ts'
import { oneOffKind } from './fix-runs.ts'
import type { PlanModel, RepoModel } from './run-model.ts'
import { namesOf } from './run-parts.ts'
import type { RunSummary } from './runs.ts'

/** The lowercase extensions the viewer serves. The server's view route keeps the same list with its types. */
export const VIEW_EXTENSIONS: readonly string[] = ['.html', '.md', '.css', '.js', '.png', '.jpg', '.jpeg', '.gif', '.svg', '.webp']

export type RunFileKind = 'report' | 'design' | 'research' | 'plan'
/** `path`: inside the plan's state folder, with `/` (`reports/x.html`). `name`: its last segment. */
export type RunFile = { kind: RunFileKind; path: string; name: string }

const LEGACY = 'pod-docs'

/** The extension of a file name, lowercased, with its dot; `''` with none. */
const extension = (name: string) => {
  const dot = name.lastIndexOf('.')
  return dot < 0 ? '' : name.slice(dot).toLowerCase()
}

const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)

/**
 * The plan's files in viewer order: report, design, research, then plan. Only files in `stateFiles`
 * under the plan's state folder with a view type count.
 */
export function runFiles(model: RepoModel, plan: PlanModel): RunFile[] {
  const dir = plan.stateDir ?? LEGACY
  const prefix = `${dir}/`
  const have = new Set(
    (model.stateFiles ?? [])
      .filter((key) => key.startsWith(prefix))
      .map((key) => key.slice(prefix.length))
      .filter((path) => VIEW_EXTENSIONS.includes(extension(path))),
  )
  const out: RunFile[] = []
  const add = (kind: RunFileKind, path: string) => {
    if (!have.has(path) || out.some((f) => f.path === path)) return
    out.push({ kind, path, name: path.slice(path.lastIndexOf('/') + 1) })
  }
  const slug = plan.slug

  add('report', `reports/${slug}.html`)

  const longer = model.plans.filter((p) => (p.stateDir ?? LEGACY) === dir && p.slug.length > slug.length && p.slug.startsWith(`${slug}-`)).map((p) => p.slug)
  const drafts = [...have]
    .filter((path) => path.startsWith('design-drafts/') && !path.slice('design-drafts/'.length).includes('/'))
    .map((path) => path.slice('design-drafts/'.length))
    .filter((name) => isDraftOf(name, slug) && !longer.some((other) => isDraftOf(name, other)))
    .sort(compare)
  for (const name of drafts) add('design', `design-drafts/${name}`)

  for (const s of [slug, ...(plan.researchLinks ?? [])]) {
    add('research', `research/${s}.md`)
    add('research', `research/${s}.html`)
  }

  add('plan', have.has(`plans/archive/${slug}.md`) ? `plans/archive/${slug}.md` : `plans/${slug}.md`)
  for (const s of plan.sprints) {
    if (s.hasDoc) add('plan', s.isArchived ? `sprints/archive/${s.slug}.md` : `sprints/${s.slug}.md`)
  }
  return out
}

/** A draft of plan `slug`: `<slug>-…`, or `<slug>` plus its extension. */
function isDraftOf(name: string, slug: string): boolean {
  return name.startsWith(`${slug}-`) || (name.startsWith(`${slug}.`) && !name.slice(slug.length + 1).includes('.'))
}

/** The reports of the run's one-off branches in one state folder. A branch with the name of a plan is that plan's. */
const taskReports = (repo: Pick<BoardRepo, 'model' | 'saved'>, ref: string, dir: string): RunFile[] =>
  namesOf(repo, ref)
    .filter((name) => oneOffKind(name) !== undefined && !repo.model.plans.some((p) => p.slug === name))
    .map((name): RunFile => ({ kind: 'report', path: `reports/${name}.html`, name: `${name}.html` }))
    .filter((file) => repo.model.stateFiles?.includes(`${dir}/${file.path}`))

/**
 * The files of a run in the list, and the state folder that they are in. A plan run has those of its plan, and the reports
 * of the tasks beside it. `undefined`: the plan isn't in the repo, or a one-off run has no report.
 */
export function filesOfRun(repo: Pick<BoardRepo, 'model' | 'saved'>, run: Pick<RunSummary, 'plan' | 'fix'>): { stateDir: string; files: RunFile[] } | undefined {
  const { plan: ref } = run
  if (ref === undefined) return undefined
  if (run.fix === undefined) {
    const plan = repo.model.plans.find((p) => p.slug === ref)
    if (!plan) return undefined
    const stateDir = plan.stateDir ?? LEGACY
    const own = runFiles(repo.model, plan)
    const reports = own.filter((f) => f.kind === 'report')
    return { stateDir, files: [...reports, ...taskReports(repo, ref, stateDir), ...own.filter((f) => f.kind !== 'report')] }
  }
  const dirs = repo.model.openaflow ? (repo.model.workflows ?? []).map((w) => w.stateDir) : [LEGACY]
  return dirs.map((stateDir) => ({ stateDir, files: taskReports(repo, ref, stateDir) })).find(({ files }) => files.length > 0)
}
