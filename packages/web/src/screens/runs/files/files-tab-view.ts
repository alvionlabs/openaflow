// The Files tab's view: the run's files in §11 groups, each row a link to the viewer. Pure.

import { filesOfRun, hashFor, type BoardRepo, type RunFileKind, type RunSummary } from '@openaflow/model'

export const EMPTY = 'No files yet.'

export const HEADINGS: Record<RunFileKind, string> = { report: 'Report', design: 'Design', research: 'Research', plan: 'Plan' }
const ORDER: RunFileKind[] = ['report', 'design', 'research', 'plan']

/** `name`: the file's last segment. `path`: repo-relative (`<stateDir>/<path>`). `href`: the viewer's hash. */
export type FileRow = { name: string; path: string; href: string }
export type FileGroup = { kind: RunFileKind; heading: string; rows: FileRow[] }

/** The groups with files, in order; none when the run has no files (`filesOfRun`). */
export function filesView(repo: BoardRepo, run: RunSummary): FileGroup[] {
  const { stateDir: dir, files } = filesOfRun(repo, run) ?? { stateDir: '', files: [] }
  return ORDER.map((kind) => ({
    kind,
    heading: HEADINGS[kind],
    rows: files.filter((f) => f.kind === kind).map((f) => ({ name: f.name, path: `${dir}/${f.path}`, href: hashFor(run, 'file', f.path) })),
  })).filter((g) => g.rows.length > 0)
}
