// The one open tab under the Next step card (Waiting, Log, Files, or Terminal), remembered per browser, not per run.
// Nothing stored means every tab is closed. A stored Terminal or Files reads closed on a row without the tab (no hosted
// session or the browser build; a one-off run with no report, or a repo row), and stays stored for the next row that has it. Pure; the screen passes `localStorage`.

import { filesOfRun, type BoardRepo, type RunSummary } from '@openaflow/model'
import { hashFor, type View } from '../../selection.ts'

export type Tab = 'waiting' | 'log' | 'files' | 'terminal'

/** The part of `Storage` the tab memory needs, so tests can pass a plain object. */
export type TabStorage = {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
  removeItem(key: string): void
}

/** The tabs a row lists, in order: Files only on a run that has files (`hasFilesTab`), Terminal last and only on a row that has it (`hasTerminalTab`). */
export const tabsFor = (at: { terminal: boolean; files?: boolean }): Tab[] => [
  'waiting',
  'log',
  ...(at.files === true ? (['files'] as const) : []),
  ...(at.terminal ? (['terminal'] as const) : []),
]

/** Whether the row has a Files tab: a plan run whose plan the repo lists, or a one-off run with a report. */
export const hasFilesTab = (run: Pick<RunSummary, 'plan' | 'fix'> | undefined, repo: Pick<BoardRepo, 'model' | 'saved'> | undefined): boolean =>
  run !== undefined && repo !== undefined && filesOfRun(repo, run) !== undefined

export const TAB_KEY = 'openaflow-tab'

// A `plan` stored before the flow replaced the Plan tab is unknown now, so it reads as closed.
const TABS: readonly string[] = ['waiting', 'log', 'files', 'terminal'] satisfies Tab[]

const isTab = (value: unknown): value is Tab => typeof value === 'string' && TABS.includes(value)

/** The stored tab; anything missing, unknown, or unreadable reads as closed. */
export function readTab(storage: TabStorage | null | undefined): Tab | undefined {
  try {
    const value = storage?.getItem(TAB_KEY)
    return isTab(value) ? value : undefined
  } catch {
    return undefined
  }
}

/** Stores the open tab; `undefined` (every tab closed) removes the key. A storage that refuses is ignored. */
export function saveTab(storage: TabStorage | null | undefined, tab: Tab | undefined): void {
  try {
    if (tab === undefined) storage?.removeItem(TAB_KEY)
    else storage?.setItem(TAB_KEY, tab)
  } catch {
    // The tab still opens for this page view; it just isn't remembered.
  }
}

/** Clicking the open tab closes it; any other click opens the clicked tab. */
export const toggleTab = (open: Tab | undefined, clicked: Tab): Tab | undefined => (open === clicked ? undefined : clicked)

/**
 * The tab to show: the stored one, except an engineer's view always shows Log (the caller doesn't save it), and a
 * stored Terminal or Files reads closed where the row has no such tab (`terminal` or `files` false or left out).
 */
export function shownTab(stored: Tab | undefined, at: { view: View; terminal?: boolean; files?: boolean }): Tab | undefined {
  if (at.view === 'agent') return 'log'
  if (stored === 'terminal' && at.terminal !== true) return undefined
  return stored === 'files' && at.files !== true ? undefined : stored
}

/** What a tab request does: store `save`, and go to `go` first when given. */
export type TabRequest = { save: Tab; go?: string }

/**
 * The page's answer to a request to open `tab` (Open terminal, a started New session). It stores the tab, and on
 * an engineer's view, which always shows Log, goes to its run's own page: unless the page already moved on
 * (`hash` is no longer that view's), or there is no run.
 */
export function tabRequest(tab: Tab, at: { view: View; run: Pick<RunSummary, 'repoId' | 'plan' | 'fix' | 'id'> | undefined; agent: string | undefined; hash: string }): TabRequest {
  if (at.view === 'agent' && at.run && at.hash === hashFor(at.run, 'agent', at.agent)) return { save: tab, go: hashFor(at.run) }
  return { save: tab }
}
