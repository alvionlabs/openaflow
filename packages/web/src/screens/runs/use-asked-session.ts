import { useCallback, useEffect, useRef, useState } from 'react'
import type { HostedSession, RunSummary } from '@openaflow/model'
import { onTabRequest, requestTab } from '../../open-tab.ts'
import { hashFor, sameRun } from '../../selection.ts'

/**
 * The key of the open run's parts on the page. It stays when the run gets a plan or is folded into another run, though its
 * hash and its id change then, so nothing on the page is drawn again.
 */
export function useRunKey(selected: RunSummary | undefined): string {
  const last = useRef<{ run: RunSummary; key: string } | undefined>(undefined)
  const kept = selected && last.current && sameRun(last.current.run, selected) ? last.current.key : undefined
  last.current = selected && { run: selected, key: kept ?? selected.id ?? hashFor(selected) }
  return last.current?.key ?? 'none'
}

export type AskedSession = {
  /** The session that the Terminal tab shows. */
  session: HostedSession | undefined
  /** Open terminal on an item: opens the Terminal tab on the session it talks about. */
  openTerminal: (marker: string) => void
}

/**
 * The session of the Terminal tab: `pick` gives the run's own, or the one it is asked for. Open terminal asks for one, until
 * the user leaves the run (`runKey`). So does a run that is folded into another one, for the session that the page showed.
 * A request that names no session, from a started New session, ends it: the tab then shows the new one.
 */
export function useAskedSession(runKey: string, runId: string | undefined, pick: (asked: string | undefined) => HostedSession | undefined): AskedSession {
  const [ask, setAsk] = useState<{ runKey: string; marker: string } | undefined>()
  useEffect(() => onTabRequest(() => setAsk(undefined)), [])
  useEffect(() => setAsk((a) => (a?.runKey === runKey ? a : undefined)), [runKey])
  const shown = useRef<{ runKey: string; runId: string | undefined; marker: string | undefined }>({ runKey, runId, marker: undefined })
  const { marker: before, ...at } = shown.current
  const isFolded = at.runKey === runKey && at.runId !== undefined && at.runId !== runId
  // Now, before anything is drawn: with another session for one draw, the terminal would be a new one.
  if (isFolded && before !== undefined && ask?.runKey !== runKey) setAsk({ runKey, marker: before })
  const session = pick(ask?.runKey === runKey ? ask.marker : undefined)
  useEffect(() => {
    shown.current = { runKey, runId, marker: session?.marker }
  })
  const openTerminal = useCallback(
    (marker: string) => {
      requestTab('terminal')
      setAsk({ runKey, marker })
    },
    [runKey],
  )
  return { session, openTerminal }
}
