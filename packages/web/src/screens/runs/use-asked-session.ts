import { useCallback, useEffect, useRef, useState } from 'react'
import type { HostedSession, RunSummary } from '@openaflow/model'
import { onTabRequest } from '../../open-tab.ts'
import { hashFor, sameRun } from '../../selection.ts'
import { asksFocusOn, focusRun } from './terminal/terminal-tab.ts'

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
  /** The session that the page shows: beside the flow, or in the Terminal tab. */
  session: HostedSession | undefined
  /** Its terminal is beside the flow. */
  beside: boolean
  /** The card of the flow whose press opened it there. */
  card: string | undefined
  /** Shows one session of the run, beside the flow or not. `card`: the pressed one. */
  show: (marker: string, beside: boolean, card?: string) => void
  /** Closes the terminal beside the flow. The Terminal tab still has its session. */
  close: () => void
}

/**
 * The session of the page's one terminal: `pick` gives the run's own, or the one it is asked for. Open terminal and a press
 * on a card ask for one, until the user leaves the run (`runKey`). So does a run that is folded into another one, for the
 * session that the page showed. A started New session names none, and opens the new one beside the flow.
 *
 * Beside the flow, the session stays until it is gone: another one that starts, asks, or ends never takes its place. A
 * resumed session goes on with it. When it is gone, the terminal beside the flow closes.
 *
 * `follow`: on a repo's own page, the session that showed and that a run has by now. The page keeps it.
 */
export function useAskedSession(runKey: string, selected: RunSummary | undefined, pick: (asked: string | undefined) => HostedSession | undefined, follow?: (shown: HostedSession) => HostedSession | undefined): AskedSession {
  const runId = selected?.id
  const [ask, setAsk] = useState<{ runKey: string; marker: string } | undefined>()
  // `run`: the hash of the run that a start goes to, before the page shows it. `runKey`: once it does.
  const [open, setOpen] = useState<{ run: string } | { runKey: string; card?: string | undefined } | undefined>()
  const latest = useRef(selected)
  latest.current = selected
  useEffect(
    () =>
      onTabRequest(() => {
        setAsk(undefined)
        setOpen({ run: focusRun(window.location.hash, latest.current ? hashFor(latest.current) : 'none') })
      }),
    [],
  )
  const isHere = open !== undefined && ('run' in open ? asksFocusOn(open.run, selected) : open.runKey === runKey)
  useEffect(() => {
    setAsk((a) => (a?.runKey === runKey ? a : undefined))
    setOpen(isHere ? { runKey } : undefined)
  }, [runKey])

  const shown = useRef<{ runKey: string; runId: string | undefined; session: HostedSession | undefined }>({ runKey, runId, session: undefined })
  const { session: before, ...at } = shown.current
  const isFolded = at.runKey === runKey && at.runId !== undefined && at.runId !== runId
  // Now, before anything is drawn: with another session for one draw, the terminal would be a new one.
  if (isFolded && before !== undefined && ask?.runKey !== runKey) setAsk({ runKey, marker: before.marker })
  const asked = ask?.runKey === runKey ? ask.marker : undefined
  const session = pick(asked)
  if (at.runKey === runKey && before !== undefined && (asked === undefined || session?.marker !== asked)) {
    const kept = follow?.(before)
    if (kept) setAsk({ runKey, marker: kept.marker })
  }
  let beside = isHere && session !== undefined
  if (beside && session && session.marker !== asked) {
    const goesOn = asked === undefined || (before !== undefined && session.sessions.includes(before.liveSession))
    if (goesOn) setAsk({ runKey, marker: session.marker })
    else beside = false
  }
  // A session that is gone closes it for good.
  const isGone = isHere && asked !== undefined && !beside
  useEffect(() => {
    if (isGone) setOpen(undefined)
  }, [isGone])
  useEffect(() => {
    shown.current = { runKey, runId, session }
  })
  const show = useCallback(
    (marker: string, on: boolean, card?: string) => {
      setAsk({ runKey, marker })
      setOpen(on ? { runKey, card } : undefined)
    },
    [runKey],
  )
  const close = useCallback(() => setOpen(undefined), [])
  const card = beside && open && 'card' in open ? open.card : undefined
  return { session, beside, card, show, close }
}
