import { useCallback, useEffect, useState } from 'react'
import { onTabRequest, requestTab } from '../../open-tab.ts'

export type AskedSession = {
  /** The marker of the session that Open terminal asked for on this run. */
  asked: string | undefined
  /** Open terminal on an item: opens the Terminal tab on the session it talks about. */
  openTerminal: (marker: string) => void
}

/**
 * The session the Terminal tab shows in place of the row's own pick (`shownSession`), until the user leaves the run
 * (`runKey`). A request that names no session, from a started New session, ends it: the tab then shows the new one.
 */
export function useAskedSession(runKey: string): AskedSession {
  const [ask, setAsk] = useState<{ runKey: string; marker: string } | undefined>()
  useEffect(() => onTabRequest(() => setAsk(undefined)), [])
  useEffect(() => setAsk((a) => (a?.runKey === runKey ? a : undefined)), [runKey])
  const openTerminal = useCallback(
    (marker: string) => {
      requestTab('terminal')
      setAsk({ runKey, marker })
    },
    [runKey],
  )
  return { asked: ask?.runKey === runKey ? ask.marker : undefined, openTerminal }
}
