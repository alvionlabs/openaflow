import { useEffect, useMemo, useRef, useState } from 'react'
import { buildFixPipeline, listRows, type Board, type RunSummary } from '@openaflow/model'
import { ErrorBoundary } from './ErrorBoundary.tsx'
import { openBoardStream } from './board-client.ts'
import type { StreamState } from './board-stream.ts'
import { boardSlices } from './screens/board/board-view.ts'
import { RunsScreen } from './screens/runs/RunsScreen.tsx'
import { useLeaveRun } from './screens/runs/repo-actions/use-leave-run.ts'
import { useDraft, type DraftStore } from './screens/runs/sessions/draft.ts'
import { ViewerScreen } from './screens/viewer/ViewerScreen.tsx'
import { linkDropper, viewLink } from './view-client.ts'
import { backHash, followRepoId, nextBack, parseHash, rememberRepoPaths, resolveSelection, startClock, wakeAtSilence } from './selection.ts'

export function App() {
  const [board, setBoard] = useState<Board>()
  const [stream, setStream] = useState<StreamState>('connecting')
  const [now, setNow] = useState(() => Date.now())
  const [hash, setHash] = useState(() => window.location.hash)
  // Counts the stream changes that can mean an API restart, so the viewer drops its view ids and asks again.
  const [linkEpoch, setLinkEpoch] = useState(0)
  // Here, above every screen: the viewer takes the place of the runs screen, and the typed text must outlive it.
  const draft = useDraft()

  useEffect(() => {
    const dropLinks = linkDropper(viewLink, () => setLinkEpoch((n) => n + 1))
    const s = openBoardStream(
      (b) => {
        setBoard(b)
        setNow(Date.now())
      },
      (next) => {
        dropLinks(next)
        setStream(next)
      },
    )
    return () => s.stop()
  }, [])
  useEffect(() => startClock(setNow), [])
  useEffect(() => wakeAtSilence(board, now, setNow), [board, now])
  useEffect(() => {
    const onHash = () => setHash(window.location.hash)
    window.addEventListener('hashchange', onHash)
    return () => window.removeEventListener('hashchange', onHash)
  }, [])

  return (
    <ErrorBoundary resetKey={board?.generatedAt}>
      <BoardView board={board} stream={stream} now={now} hash={hash} setHash={setHash} linkEpoch={linkEpoch} draft={draft} />
    </ErrorBoundary>
  )
}

type BoardViewProps = { board: Board | undefined; stream: StreamState; now: number; hash: string; setHash: (h: string) => void; linkEpoch: number; draft: DraftStore }

/** Everything computed from the Board, inside the error boundary so a throw here can't unmount the stream. */
function BoardView({ board, stream, now, hash, setHash, linkEpoch, draft }: BoardViewProps) {
  const runs = useMemo(() => (board ? listRows(board, now) : []), [board, now])
  const slicesOf = (run: RunSummary) =>
    run.plan === undefined ? [] : boardSlices(board?.repos.find((r) => r.id === run.repoId), run.plan, now)
  const agentsOf = (run: RunSummary) => {
    const repo = board?.repos.find((r) => r.id === run.repoId)
    const fix = repo && run.plan !== undefined ? buildFixPipeline(repo, run.plan, now) : undefined
    return fix?.log.filter((x) => x.engineer).map((x) => x.agentId) ?? []
  }
  // While a remove is in flight, the run it planned to go to; the new Board can arrive before the reply.
  const [fallback, setFallback] = useState<string>()
  // Every repo id this page has seen, so a hash follows a repo whose id changed. Each Board only adds to it.
  const knownRepos = useRef(new Map<string, string>())
  rememberRepoPaths(knownRepos.current, board?.repos ?? [])
  const follow = (h: string) => followRepoId(h, knownRepos.current, board?.repos ?? [])
  // The hash before `#settings`, for the settings page's Back. A reload on `#settings` has none.
  const trail = useRef<{ hash: string; back: string | undefined }>({ hash, back: undefined })
  if (trail.current.hash !== hash) trail.current = { hash, back: nextBack(trail.current.back, trail.current.hash, hash) }
  const selection = resolveSelection(runs, follow(hash), slicesOf, agentsOf, fallback === undefined ? undefined : follow(fallback), board?.archive)
  // The file viewer counts as the run's page too.
  useLeaveRun(runs, selection.run)
  const navigate = (h: string) => {
    window.history.replaceState(null, '', h === '' ? window.location.pathname + window.location.search : h)
    setHash(h)
  }

  useEffect(() => {
    if (!board || selection.hash === undefined || selection.hash === hash) return
    // An empty hash drops the `#` too: replaceState with '#' would keep it.
    window.history.replaceState(null, '', selection.hash === '' ? window.location.pathname + window.location.search : selection.hash)
    setHash(selection.hash)
  }, [board, selection.hash, hash])

  // A `file` hash: the viewer takes the whole window, with no sidebar.
  const viewing = selection.view === 'file' && selection.file !== undefined ? parseHash(follow(hash)) : undefined
  if (viewing && selection.file !== undefined)
    return <ViewerScreen board={board} run={selection.run} repoId={viewing.repoId} plan={viewing.plan} file={selection.file} linkEpoch={linkEpoch} />

  return (
    <RunsScreen
      board={board}
      stream={stream}
      runs={runs}
      selected={selection.run}
      view={selection.view}
      slice={selection.slice}
      agent={selection.agent}
      now={now}
      planFallback={setFallback}
      navigate={navigate}
      newSession={selection.newSession}
      archive={selection.archive}
      draft={draft}
      settings={selection.settings ? { back: backHash(trail.current.back) } : undefined}
    />
  )
}
