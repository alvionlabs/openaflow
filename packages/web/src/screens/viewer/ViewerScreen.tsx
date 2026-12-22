// The viewer screen (file-viewer, look pick 2 a): a top bar with the back link and Open in browser, the run's
// files (ViewerFiles), and the open file in a sandboxed frame, full window with no sidebar. The page never reads the
// frame, so a navigation inside it changes neither the hash nor the list.
// Two forms, by the page's own width. Wide: the list beside the frame, and the screen is exactly as high as the window.
// Narrow, below `@3xl/app`: a dropdown above the frame, and the page scrolls down.

import { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react'
import type { Board, RunSummary } from '@openaflow/model'
import { terminalBridge } from '../../desktop-bridge.ts'
import type { ReloadFlag } from '../../reload-flag.ts'
import { ChevronLeft, ExternalLink } from 'lucide-react'
import { Button, buttonVariants } from '../../components/ui/Button.tsx'
import { cn } from '../../components/ui/cn.ts'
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
  type Viewer,
} from './viewer-view.ts'
import { ViewerFiles } from './ViewerFiles.tsx'

/** The narrowest wide form, in px: `@3xl/app`, the size in the layout classes below. */
const WIDE_FROM = 768

/**
 * Whether `ref`'s element, the `app` container, is too narrow for the wide form. The layout classes ask the same
 * element, so the form and the layout switch together. It counts as wide until the first measure, and always where
 * there is no `ResizeObserver`. The two forms can't take turns: only the narrow one scrolls the page, and a scroll bar
 * makes the page narrower still.
 */
function useNarrow(ref: RefObject<HTMLElement | null>): boolean {
  const [narrow, setNarrow] = useState(false)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const measure = (width: number) => {
      // Not laid out: no measure.
      if (width > 0) setNarrow(width < WIDE_FROM)
    }
    // At once, so a narrow page never paints the list first.
    measure(el.getBoundingClientRect().width)
    const observer = new ResizeObserver((entries) => {
      for (const e of entries) measure(e.contentRect.width)
    })
    observer.observe(el)
    return () => observer.disconnect()
  }, [ref])
  return narrow
}

type ViewProps = { viewer: Viewer; onRetry: () => void; onOpen: () => void; banners?: ReactNode }

/** The screen from its view-model alone, so tests render it. */
export function ViewerScreenView({ viewer, onRetry, onOpen, banners }: ViewProps) {
  const appRef = useRef<HTMLDivElement>(null)
  const narrow = useNarrow(appRef)
  return (
    <div ref={appRef} className="@container/app">
      <div className="flex min-h-dvh min-w-0 flex-col @3xl/app:h-dvh">
        {banners}
        {viewer.kind === 'loading' ? <p className="p-4 text-muted-foreground">{LOADING}</p> : <ViewerParts viewer={viewer} narrow={narrow} onRetry={onRetry} onOpen={onOpen} />}
      </div>
    </div>
  )
}

type PartsProps = { viewer: Exclude<Viewer, { kind: 'loading' }>; narrow: boolean; onRetry: () => void; onOpen: () => void }

/** The top bar, the files, and the frame or a line in its place. A change of form keeps the frame, which would load again. */
function ViewerParts({ viewer, narrow, onRetry, onOpen }: PartsProps) {
  const ready = viewer.kind === 'ready' ? viewer : undefined
  return (
    <>
      <header className="flex items-center justify-between gap-2 border-b px-3 py-2">
        {/* The run's name may be long, so it gives way to the button. */}
        <a className={cn(buttonVariants({ variant: 'ghost', size: 'sm' }), 'min-w-0 shrink rounded-lg no-underline')} href={viewer.back.href}>
          <ChevronLeft data-icon="inline-start" className="size-4" />
          <span className="truncate">{viewer.back.label}</span>
        </a>
        {ready && (
          <Button variant="outline" size="sm" disabled={ready.frame === undefined} onClick={onOpen}>
            <ExternalLink data-icon="inline-start" />
            {OPEN_IN_BROWSER}
          </Button>
        )}
      </header>
      <div className="flex min-h-0 flex-auto flex-col @3xl/app:flex-row">
        {viewer.kind !== 'gone' && <ViewerFiles rail={viewer.rail} narrow={narrow} />}
        <div className="flex min-w-0 flex-auto">
          {viewer.kind === 'gone' ? (
            <p className="p-4">{GONE}</p>
          ) : viewer.kind === 'not-in-run' ? (
            <p className="p-4">{NOT_IN_RUN}</p>
          ) : viewer.frame !== undefined ? (
            // Narrow, the page scrolls, so the frame takes its height from the window: at least 80% of it.
            <iframe
              key={viewer.frame}
              className="w-full flex-auto @max-3xl/app:min-h-[80vh]"
              src={viewer.frame}
              sandbox={FRAME_SANDBOX}
              referrerPolicy={FRAME_REFERRER}
              title={viewer.title}
            />
          ) : viewer.error ? (
            <div className="p-4">
              <p className="mb-3">{viewer.error.message}</p>
              {viewer.error.retry && (
                <Button variant="outline" size="sm" onClick={onRetry}>
                  {TRY_AGAIN}
                </Button>
              )}
            </div>
          ) : (
            <p className="p-4 text-muted-foreground">{LOADING}</p>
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
    <>
      <ViewerScreenView viewer={viewer} onRetry={onRetry} onOpen={onOpen} banners={<TopBanners reloadFlag={reloadFlag} hostDown={hostDown} />} />
      {quitting !== undefined && <QuitOverlay count={quitting} />}
    </>
  )
}
