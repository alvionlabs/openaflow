// The viewer's closed file groups, kept in the browser for all runs. Pure; the list passes `localStorage`.

import type { RunFileKind } from '@openaflow/model'
import { KINDS } from './viewer-view.ts'

/** The part of `Storage` the groups need, so tests can pass a plain object. */
export type GroupStorage = { getItem(key: string): string | null; setItem(key: string, value: string): void }

/** Holds a JSON array of group kinds. */
export const CLOSED_KEY = 'openaflow-viewer-closed'

/** The stored array as it is. Nothing, malformed JSON, or another value reads as empty. Throws when the storage does. */
function storedList(storage: GroupStorage): unknown[] {
  const text = storage.getItem(CLOSED_KEY)
  if (text === null) return []
  try {
    const value: unknown = JSON.parse(text)
    return Array.isArray(value) ? value : []
  } catch {
    return []
  }
}

/** The closed groups. Entries that are no known kind are left out; a storage that throws reads as all open. */
export function readClosed(storage: GroupStorage | null | undefined): ReadonlySet<RunFileKind> {
  if (!storage) return new Set()
  try {
    const list = storedList(storage)
    return new Set(KINDS.filter((kind) => list.includes(kind)))
  } catch {
    return new Set()
  }
}

/**
 * Stores one group as closed or open. It reads the stored list again and changes only this kind, so a choice that
 * another window saved meanwhile stays. A storage that throws is ignored: the choice holds for this page view only.
 */
export function saveGroup(storage: GroupStorage | null | undefined, kind: RunFileKind, closed: boolean): void {
  if (!storage) return
  try {
    const others = storedList(storage).filter((stored) => stored !== kind)
    storage.setItem(CLOSED_KEY, JSON.stringify(closed ? [...others, kind] : others))
  } catch {
    // Blocked or full storage.
  }
}
