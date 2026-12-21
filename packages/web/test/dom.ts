// The DOM test setup. A test that needs a page puts `// @vitest-environment jsdom` on line 1 and renders with
// `renderDom`. Every other test stays in Node. Vitest takes only `*.test.ts`, so tests use `createElement`, not JSX.

import { cleanup, render, waitFor, type RenderResult } from '@testing-library/react'
import userEvent, { type UserEvent } from '@testing-library/user-event'
import type { ReactElement } from 'react'
import { afterEach } from 'vitest'

const NARROW = '(max-width: 820px)'
let narrow = false
const lists = new Set<EventTarget & { media: string; matches: boolean }>()

/** The page's `matchMedia`, which jsdom lacks. Only the narrow query can match. */
window.matchMedia = (media) => {
  const list = Object.assign(new EventTarget(), {
    media,
    onchange: null,
    addListener: (fn: EventListener | null) => list.addEventListener('change', fn),
    removeListener: (fn: EventListener | null) => list.removeEventListener('change', fn),
  })
  Object.defineProperty(list, 'matches', { get: () => media === NARROW && narrow })
  const full = list as typeof list & { matches: boolean }
  lists.add(full)
  return full as unknown as MediaQueryList
}

/** Makes the page 820 px or less, or wider, and tells the page when that is a change. */
export function setNarrow(on: boolean): void {
  if (on === narrow) return
  narrow = on
  for (const list of lists) if (list.media === NARROW) list.dispatchEvent(Object.assign(new Event('change'), { media: NARROW, matches: on }))
}

export type Dom = RenderResult & { user: UserEvent; waitFor: typeof waitFor }

/** Renders into the page: Testing Library's queries, plus `user` for clicks and keys. Removed after the test. */
export function renderDom(element: ReactElement): Dom {
  return { ...render(element), user: userEvent.setup(), waitFor }
}

// Vitest's globals are off, so Testing Library can't register its own cleanup.
afterEach(() => {
  cleanup()
  setNarrow(false)
  lists.clear()
  // A test may store a choice or follow a link; the next one starts clean.
  window.localStorage.clear()
  window.location.hash = ''
})
