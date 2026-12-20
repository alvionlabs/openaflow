// The Files tab's view: the run's files in §11 groups, each row a link to the viewer. Pure.

import { hashFor, runFiles, type BoardRepo, type RunFileKind, type RunSummary } from '@openaflow/model'

export const EMPTY = 'No files yet.'

export const HEADINGS: Record<RunFileKind, string> = { report: 'Report', design: 'Design', research: 'Research', plan: 'Plan' }
const ORDER: RunFileKind[] = ['report', 'design', 'research', 'plan']
const LEGACY = 'pod-docs'

/** `name`: the file's last segment. `path`: repo-relative (`<stateDir>/<path>`). `href`: the viewer's hash. */
export type FileRow = { name: string; path: string; href: string }
export type FileGroup = { kind: RunFileKind; heading: string; rows: FileRow[] }

/** The groups with files, in order; none when the run's plan isn't in the repo or has no files. */
export function filesView(repo: BoardRepo, run: RunSummary): FileGroup[] {
  const plan = repo.model.plans.find((p) => p.slug === run.plan)
  if (!plan) return []
  const dir = plan.stateDir ?? LEGACY
  const files = runFiles(repo.model, plan)
  return ORDER.map((kind) => ({
    kind,
    heading: HEADINGS[kind],
    rows: files.filter((f) => f.kind === kind).map((f) => ({ name: f.name, path: `${dir}/${f.path}`, href: hashFor(run, 'file', f.path) })),
  })).filter((g) => g.rows.length > 0)
}
