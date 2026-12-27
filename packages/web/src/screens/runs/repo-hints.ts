// Two repos can have one name, such as `~/work/notes` and `~/home/notes`. Pure.

import type { BoardRepo } from '@openaflow/model'

/** What tells a repo from the others of its name, by path: the folder it is in, or the whole path when that is the same too. Only for a name that repeats. */
export function repoHints(repos: readonly Pick<BoardRepo, 'name' | 'path'>[]): ReadonlyMap<string, string> {
  const parent = (path: string) => path.split(/[\\/]/).filter(Boolean).at(-2) ?? path
  const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()
  const hints = new Map<string, string>()
  for (const r of repos) {
    const twins = repos.filter((x) => x !== r && same(x.name, r.name))
    if (twins.length > 0) hints.set(r.path, twins.some((x) => same(parent(x.path), parent(r.path))) ? r.path : parent(r.path))
  }
  return hints
}
