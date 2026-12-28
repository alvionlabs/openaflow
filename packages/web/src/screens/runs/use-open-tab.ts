import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { RunSummary } from '@openaflow/model'
import { onTabRequest } from '../../open-tab.ts'
import { hashFor, type View } from '../../selection.ts'
import { tabPress } from './runs-view.ts'
import { readTab, saveTab, shownTab, tabRequest, type Tab, type TabStorage } from './tab-memory.ts'
import { asksFocusOn, focusRun } from './terminal/terminal-tab.ts'

type Page = {
  storage: TabStorage | undefined
  selected: RunSummary | undefined
  /** The run's key on the page (`useRunKey`). */
  runKey: string
  view: View
  /** The open agent of a fix run. */
  agent: string | undefined
  /** Whether the row has the Terminal tab, and the Files tab. */
  terminal: boolean
  files: boolean
}

export type OpenTab = {
  /** The tab that shows on this row; undefined while all are closed. */
  shown: Tab | undefined
  press: (tab: Tab) => void
  /** Open terminal: opens the Terminal tab, or closes it for the terminal beside the flow, and asks for the terminal's focus. */
  askTerminal: (at: 'tab' | 'beside') => void
  /** The terminal takes the focus: Open terminal or a started New session asked for this run's live terminal. */
  focusTerminal: boolean
  /** The terminal took the focus, or dropped the request. */
  focusDone: () => void
}

/** The run screen's open tab: remembered per browser (tab-memory.ts), and changed by a press or by a request for the terminal. */
export function useOpenTab({ storage, selected, runKey, view, agent, terminal, files }: Page): OpenTab {
  const [stored, setStored] = useState<Tab | undefined>(() => readTab(storage))
  // The run (its `hashFor`) whose live terminal Open terminal or a started New session asked focus for. The terminal
  // clears it once taken or dropped; a tab press or another run showing drops it.
  const [focusAsk, setFocusAsk] = useState<string | undefined>(undefined)
  const shown = shownTab(stored, { view, terminal, files })

  const latest = useRef({ storage, selected, view, agent })
  latest.current = { storage, selected, view, agent }
  const askTerminal = useCallback((at: 'tab' | 'beside') => {
    const { view: v, selected: run, agent: id, storage: store } = latest.current
    if (at === 'tab') {
      // An engineer's view always shows Log: go to its run, unless the page already moved on.
      const asked = tabRequest('terminal', { view: v, run, agent: id, hash: window.location.hash })
      saveTab(store, asked.save)
      setStored(asked.save)
      if (asked.go !== undefined) window.location.hash = asked.go
    } else if (readTab(store) === 'terminal') {
      saveTab(store, undefined)
    }
    if (at === 'beside') setStored((t) => (t === 'terminal' ? undefined : t))
    setFocusAsk(focusRun(window.location.hash, run ? hashFor(run) : 'none'))
  }, [])
  // A started New session: its terminal opens beside the flow. It moves the page in the same tick, before the screen shows it.
  useEffect(() => onTabRequest(() => askTerminal('beside')), [askTerminal])
  useEffect(() => setFocusAsk((ask) => (asksFocusOn(ask, latest.current.selected) ? ask : undefined)), [runKey])

  const press = (t: Tab) => {
    const next = tabPress(shown, t, view)
    // A tab press is the user's own move: a focus request not yet taken is dropped.
    setFocusAsk(undefined)
    saveTab(storage, next.save)
    setStored(next.save)
    if (next.leave && selected) window.location.hash = hashFor(selected)
  }
  const focusDone = useMemo(() => () => setFocusAsk(undefined), [])
  return { shown, press, askTerminal, focusTerminal: asksFocusOn(focusAsk, selected), focusDone }
}
