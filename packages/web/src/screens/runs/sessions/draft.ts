// What the user typed and picked on the New session page. The page holds it while it is open, and App keeps it for when
// the user leaves the page and comes back, such as through Open settings or a look at a file. It goes to the tab's session storage
// only as the window reloads, since a stale token asks for a reload, and it is deleted there once the page has it again.

import { useEffect, useState } from 'react'
import { isSkillId, type SkillId } from '@openaflow/model'
import type { TabStorage } from '../tab-memory.ts'

/** `pick`: the skill the user picked; none for a talk. */
export type Draft = { text: string; pick?: SkillId }

export const DRAFT_KEY = 'openaflow-new-session'
export const EMPTY_DRAFT: Draft = { text: '' }

/**
 * What is left of the draft `now` once a session started with the draft `used`. A text typed since stays, with the skill that
 * shows beside it. So does a skill picked since.
 */
export function afterStart(now: Draft, used: Draft): Draft {
  if (now.text !== used.text) return now
  return now.pick === undefined || now.pick === used.pick ? EMPTY_DRAFT : { text: '', pick: now.pick }
}

/** The draft as the page shows it. A start that answers after the user left and came back changes it too. */
export type DraftStore = { get(): Draft; set(next: Draft): void; subscribe(onChange: () => void): () => void }

export function createDraftStore(draft: Draft = EMPTY_DRAFT): DraftStore {
  const listeners = new Set<() => void>()
  return {
    get: () => draft,
    set(next) {
      draft = next
      listeners.forEach((l) => l())
    },
    subscribe(onChange) {
      listeners.add(onChange)
      return () => void listeners.delete(onChange)
    },
  }
}

/** The draft a reload left; an empty one for nothing stored, junk, or a storage that throws. */
export function readDraft(storage: TabStorage | undefined): Draft {
  try {
    const { text, pick } = JSON.parse(storage?.getItem(DRAFT_KEY) ?? 'null') as { text?: unknown; pick?: unknown }
    if (typeof text !== 'string') return EMPTY_DRAFT
    return isSkillId(pick) ? { text, pick } : { text }
  } catch {
    return EMPTY_DRAFT
  }
}

/** Stores the draft, or with none deletes it. A storage that refuses is ignored: the draft is then lost with the page. */
export function storeDraft(storage: TabStorage | undefined, draft: Draft | undefined): void {
  try {
    if (draft === undefined || (draft.text === '' && draft.pick === undefined)) storage?.removeItem(DRAFT_KEY)
    else storage?.setItem(DRAFT_KEY, JSON.stringify(draft))
  } catch {
    // Nothing more to do.
  }
}

function tabStorage(): TabStorage | undefined {
  try {
    return typeof window === 'undefined' ? undefined : window.sessionStorage
  } catch {
    return undefined
  }
}

/** The page's draft, which outlives the New session page and a reload of the window. */
export function useDraft(): DraftStore {
  const [draft] = useState(() => createDraftStore(readDraft(tabStorage())))
  useEffect(() => {
    storeDraft(tabStorage(), undefined)
    const keep = () => storeDraft(tabStorage(), draft.get())
    window.addEventListener('pagehide', keep)
    return () => window.removeEventListener('pagehide', keep)
  }, [draft])
  return draft
}
