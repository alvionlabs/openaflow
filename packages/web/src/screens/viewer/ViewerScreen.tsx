// The viewer screen (file-viewer, look pick 2 a): a top bar with the back link and Open in browser, a 200 px rail
// of the run's files, and the open file in a sandboxed frame, full window with no sidebar. The page never reads the
// frame, so a navigation inside it changes neither the hash nor the rail.

import { useEffect, useState } from 'react'
import type { Board, RunSummary } from '@openaflow/model'
import { terminalBridge } from '../../desktop-bridge.ts'
import type { ReloadFlag } from '../../reload-flag.ts'
import { Icon } from '../../theme/icons.tsx'
import { viewLink } from '../../view-client.ts'
import { TopBanners } from '../runs/header/HostBanner.tsx'
import { watchBanner, watchOverlay } from '../runs/header/host-banner.ts'
import { QuitOverlay } from '../runs/header/QuitOverlay.tsx'
import {
  FRAME_REFERRER,
  FRAME_SANDBOX,
  GONE,
  linkState,
  LOADING,
  NOT_IN_RUN,
  OPEN_IN_BROWSER,
  openUrl,
  shownLink,
  TRY_AGAIN,
  viewerView,
  type LinkAnswer,
  type RailGroup,
  type Viewer,
} from './viewer-view.ts'
import './viewer.css'

type ViewProps = { viewer: Viewer; onRetry: () => void; onOpen: () => void }

function Rail({ rail }: { rail: RailGroup[] }) {
  if (rail.length === 0) return null
  return (
    <nav className="viewer-rail" aria-label="Files">
      {rail.map((g) => (
        <section key={g.heading} className="viewer-group">
          <h2 className="viewer-heading">{g.heading}</h2>
          <ul>
            {g.rows.map((r) => (
              <li key={r.path}>
                <a href={r.href} title={r.path} {...(r.current ? { 'aria-current': 'page' as const } : {})}>
                  {r.name}
                </a>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </nav>
  )
}

/** The screen from its view-model alone, so tests render it. */
export function ViewerScreenView({ viewer, onRetry, onOpen }: ViewProps) {
  if (viewer.kind === 'loading') return <p className="viewer-note muted">{LOADING}</p>
  const ready = viewer.kind === 'ready' ? viewer : undefined
  return (
    <>
      <header className="viewer-bar">
        <a className="btn sm ghost lead viewer-back" href={viewer.back.href}>
          <Icon name="back" />
          {viewer.back.label}
        </a>
        {ready && (
          <button type="button" className="btn sm lead" disabled={ready.frame === undefined} onClick={onOpen}>
            <Icon name="external" />
            {OPEN_IN_BROWSER}
          </button>
        )}
      </header>
      <div className="viewer-body">
        {viewer.kind !== 'gone' && <Rail rail={viewer.rail} />}
        <div className="viewer-main">
          {viewer.kind === 'gone' ? (
            <p className="viewer-note">{GONE}</p>
          ) : viewer.kind === 'not-in-run' ? (
            <p className="viewer-note">{NOT_IN_RUN}</p>
          ) : viewer.frame !== undefined ? (
            <iframe key={viewer.frame} className="viewer-frame" src={viewer.frame} sandbox={FRAME_SANDBOX} referrerPolicy={FRAME_REFERRER} title={viewer.title} />
          ) : viewer.error ? (
            <div className="viewer-note">
              <p>{viewer.error.message}</p>
              {viewer.error.retry && (
                <button type="button" className="btn sm" onClick={onRetry}>
                  {TRY_AGAIN}
                </button>
              )}
            </div>
          ) : (
            <p className="viewer-note muted">{LOADING}</p>
          )}
        </div>
      </div>
    </>
  )
}

type Props = {
  board: Board | undefined
  /** The run the hash names, or undefined when the Board doesn't list it. */
  run: RunSummary | undefined
  repoId: string
  plan: string | undefined
  file: string
  reloadFlag?: ReloadFlag | undefined
  /** Goes up when the API may have restarted (App, `dropsLinks`): the screen asks for its view id again. */
  linkEpoch?: number
}

/** The viewer, with its one ask for the view link and the banners the runs screen also shows. */
export function ViewerScreen({ board, run, repoId, plan, file, reloadFlag, linkEpoch = 0 }: Props) {
  const key = { repoId, plan, file }
  const ask = (() => {
    const v = viewerView(board, run, key)
    return v.kind === 'ready' ? v.ask : undefined
  })()
  const askKey = ask && JSON.stringify([ask.repoId, ask.stateDir])
  // The answer for one repo and folder in one restart epoch; any other reads as still asking (`shownLink`).
  const [link, setLink] = useState<LinkAnswer>()
  const [tries, setTries] = useState(0)
  useEffect(() => {
    if (!ask || askKey === undefined) return
    let live = true
    void viewLink(ask.repoId, ask.stateDir).then((answer) => {
      if (live) setLink({ key: askKey, epoch: linkEpoch, state: linkState(answer) })
    })
    return () => {
      live = false
    }
    // `ask` is new on each render; its key says when it changes.
  }, [askKey, tries, linkEpoch])
  const viewer = viewerView(board, run, key, shownLink(link, askKey, linkEpoch))

  const [bridge] = useState(() => terminalBridge())
  const [hostDown, setHostDown] = useState(false)
  useEffect(() => watchBanner(bridge, setHostDown), [bridge])
  const [quitting, setQuitting] = useState<number | undefined>(undefined)
  useEffect(() => watchOverlay(bridge, setQuitting), [bridge])

  const onRetry = () => {
    setLink(undefined)
    setTries((n) => n + 1)
  }
  const onOpen = () => {
    if (viewer.kind === 'ready' && viewer.frame !== undefined) window.open(openUrl(viewer.frame, window.location.origin), '_blank', 'noopener,noreferrer')
  }

  return (
    <div className="viewer">
      <TopBanners reloadFlag={reloadFlag} hostDown={hostDown} />
      <ViewerScreenView viewer={viewer} onRetry={onRetry} onOpen={onOpen} />
      {quitting !== undefined && <QuitOverlay count={quitting} />}
    </div>
  )
}
