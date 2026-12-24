// The DOM test setup. A test that needs a page puts `// @vitest-environment jsdom` on line 1 and renders with
// `renderDom`. Every other test stays in Node. Vitest takes only `*.test.ts`, so tests use `createElement`, not JSX.

import { cleanup, render, waitFor, type RenderResult } from '@testing-library/react'
import userEvent, { type UserEvent } from '@testing-library/user-event'
import type { ReactElement } from 'react'
import { afterEach } from 'vitest'

/** The page's `matchMedia`, which jsdom lacks. No query matches, and none changes. */
window.matchMedia = (media) => {
  const list = Object.assign(new EventTarget(), {
    media,
    matches: false,
    onchange: null,
    addListener: (fn: EventListener | null) => list.addEventListener('change', fn),
    removeListener: (fn: EventListener | null) => list.removeEventListener('change', fn),
  })
  return list as unknown as MediaQueryList
}

export type Dom = RenderResult & { user: UserEvent; waitFor: typeof waitFor }

/** Renders into the page: Testing Library's queries, plus `user` for clicks and keys. Removed after the test. */
export function renderDom(element: ReactElement): Dom {
  return { ...render(element), user: userEvent.setup(), waitFor }
}

// Vitest's globals are off, so Testing Library can't register its own cleanup.
afterEach(() => {
  cleanup()
  // A test may store a choice or follow a link; the next one starts clean.
  window.localStorage.clear()
  window.location.hash = ''
})
