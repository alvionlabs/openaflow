// What the user typed and picked on the New session page. The page holds it while it is open, and App keeps it for when
// the user leaves the page and comes back, such as through Open settings or a look at a file. It goes to the tab's session storage
// only as the window reloads, since a stale token asks for a reload, and it is deleted there once the page has it again.

import { useEffect, useRef, type RefObject } from 'react'
import { isSkillId, type SkillId } from '@openaflow/model'
import type { TabStorage } from '../tab-memory.ts'

/** `pick`: the kind of work the user chose; none while the page still picks it for them. */
export type Draft = { text: string; pick?: SkillId }

export const DRAFT_KEY = 'openaflow-new-session'
export const EMPTY_DRAFT: Draft = { text: '' }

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
export function useDraft(): RefObject<Draft> {
  const draft = useRef<Draft>(null as unknown as Draft)
  if (draft.current === null) draft.current = readDraft(tabStorage())
  useEffect(() => {
    storeDraft(tabStorage(), undefined)
    const keep = () => storeDraft(tabStorage(), draft.current)
    window.addEventListener('pagehide', keep)
    return () => window.removeEventListener('pagehide', keep)
  }, [])
  return draft
}
