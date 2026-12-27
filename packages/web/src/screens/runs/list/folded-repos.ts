// Which repos are folded in the sidebar, kept per browser. By path, since a repo's id can change. Pure; the screen
// passes `localStorage`.

import type { TabStorage } from '../tab-memory.ts'

export const FOLDED_KEY = 'openaflow-folded-repos'

/** The folded repos' paths. Nothing stored, junk, or a storage that throws: none is folded. */
export function readFolded(storage: TabStorage | undefined): ReadonlySet<string> {
  try {
    const stored: unknown = JSON.parse(storage?.getItem(FOLDED_KEY) ?? '[]')
    return new Set(Array.isArray(stored) ? stored.filter((x) => typeof x === 'string') : [])
  } catch {
    return new Set()
  }
}

/** A storage that refuses is ignored: the fold still holds for this page view. */
export function saveFolded(storage: TabStorage | undefined, folded: ReadonlySet<string>): void {
  try {
    storage?.setItem(FOLDED_KEY, JSON.stringify([...folded]))
  } catch {
    // Not remembered, nothing more.
  }
}
