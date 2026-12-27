// The view ids: one random id per state folder, in memory only. A server start builds one map, outside the app, so
// every app it builds shares it; a restart ends every id. The rules are in .openaflow/workflows/claude-pod/state/sprints/archive/file-viewer.md (§2).

import { randomBytes } from 'node:crypto'

export type ViewLinks = {
  /** The id of the folder at `folderReal` (a real path), made on first ask. `caseless`: the file system ignores case. */
  idFor(folderReal: string, caseless: boolean): string
  /** The real path an id stands for, or undefined for an id this map didn't make. */
  folder(id: string): string | undefined
}

export function createViewLinks(): ViewLinks {
  const ids = new Map<string, string>()
  const folders = new Map<string, string>()
  return {
    idFor(folderReal, caseless) {
      const key = caseless ? folderReal.toLowerCase() : folderReal
      let id = ids.get(key)
      if (id === undefined) {
        id = randomBytes(16).toString('hex')
        ids.set(key, id)
        folders.set(id, folderReal)
      }
      return id
    },
    folder: (id) => folders.get(id),
  }
}
