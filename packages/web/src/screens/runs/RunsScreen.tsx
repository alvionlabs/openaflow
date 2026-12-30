import { useEffect, useMemo, useRef, useState, type CSSProperties, type MouseEvent } from 'react'
import { ArrowLeft, Plus, X } from 'lucide-react'
import { isUnanswered, sessionView, buildFixPipeline, buildPipeline, isRepoRow, listRows, rowSessions, runCards, sessionState, sessionThatLeft, shownSession, terminalSession, type Board, type BoardRepo, type CardFlow, type HostedSession, type RunSummary } from '@openaflow/model'
import type { StreamState } from '../../board-stream.ts'
import { hashFor, newSessionHash, SETTINGS_HASH, type View } from '../../selection.ts'
import { AlertMessage } from '../../components/AlertMessage.tsx'
import { ConfirmDialog } from '../../components/ConfirmDialog.tsx'
import { Status } from '../../components/Status.tsx'
import { Button, buttonVariants } from '../../components/ui/Button.tsx'
import { cn } from '../../components/ui/cn.ts'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '../../components/ui/Tabs.tsx'
import { terminalBridge } from '../../desktop-bridge.ts'
import { Logo } from '../../theme/Logo.tsx'
import { archiveHash } from '../archive/archive-view.ts'
import { ArchiveLink } from '../archive/ArchiveLink.tsx'
import { ArchiveScreen } from '../archive/ArchiveScreen.tsx'
import { WaveBoard } from '../board/WaveBoard.tsx'
import { SettingsScreen } from '../settings/SettingsScreen.tsx'
import { AddRepoDialog } from './repo-actions/AddRepoDialog.tsx'
import { AutoContinueSwitch } from './repo-actions/AutoContinueSwitch.tsx'
import { HeaderMenu, MENU_TRIGGER_ID } from './header/HeaderMenu.tsx'
import { useCanvasHeight } from './flow/canvas-height.ts'
import { RunFlow, type Split } from './flow/RunFlow.tsx'
import { MainColumn } from './MainColumn.tsx'
import { Notice } from './Notice.tsx'
import { elsewhere } from './header/elsewhere.ts'
import { FilesTab } from './files/FilesTab.tsx'
import { LogTab } from './log/LogTab.tsx'
import { NextStepCard } from './flow/NextStepCard.tsx'
import { createDraftStore, type DraftStore } from './sessions/draft.ts'
import { NewSessionPage } from './sessions/NewSessionPage.tsx'
import { focusOnArrival, opensHere } from './header/open-focus.ts'
import type { ArchiveTarget } from './repo-actions/archive-flow.ts'
import { cardTerminal, nextSteps } from './flow/next-step.ts'
import { cardFor, cardOf, flowTone, slotsOf, workOf } from './flow/card-view.ts'
import { PanelTitle } from './flow/FlowSplit.tsx'
import { AgentList } from './agents/AgentList.tsx'
import { AgentLog } from './agents/AgentLog.tsx'
import { runHeader } from './flow/plan-view.ts'
import { switchView } from './repo-actions/resume-flow.ts'
import { useStepFlow } from './repo-actions/use-step-flow.ts'
import { moreButtonId, removeTarget, repoOfRun } from './repo-actions/remove-flow.ts'
import { useRemovalConfirm, type RemovalConfirm } from './repo-actions/use-removal-confirm.ts'
import { RunHeader } from './header/RunHeader.tsx'
import { RunsList } from './list/RunsList.tsx'
import { SidebarHandle } from './list/SidebarHandle.tsx'
import { UrgentBanner } from './header/UrgentBanner.tsx'
import { readFolded, saveFolded } from './list/folded-repos.ts'
import { repoGroups, sidebarOrder } from './list/sidebar-view.ts'
import { readWidth, saveWidth } from './list/sidebar-width.ts'
import { hasFilesTab, tabsFor, type Tab, type TabStorage } from './tab-memory.ts'
import { useAskedSession, useRunKey } from './use-asked-session.ts'
import { closesSide, useSidePanel, type SideShown } from './use-side-panel.ts'
import { useOpenTab } from './use-open-tab.ts'
import { TopBanners } from './header/HostBanner.tsx'
import { watchBanner, watchOverlay } from './header/host-banner.ts'
import { QuitOverlay } from './header/QuitOverlay.tsx'
import { guardHeldKeys } from './terminal/held-keys.ts'
import { hasTerminalTab, pageSessions, stopWork, tabDot } from './terminal/terminal-tab.ts'
import { SessionPicker } from './terminal/SessionPicker.tsx'
import { BAR_ARCHIVE_ID, TerminalNote, TerminalTab } from './terminal/TerminalTab.tsx'
import { WaitingTab } from './waiting/WaitingTab.tsx'
import { banners, connectionStatus, runChip, runStatus } from './runs-view.ts'
import type { ReloadFlag } from '../../reload-flag.ts'

type Props = {
  board: Board | undefined
  stream: StreamState
  runs: RunSummary[]
  selected: RunSummary | undefined
  view: View
  slice: string | undefined
  /** The open agent of a fix run. */
  agent?: string | undefined
  now: number
  /** Where the open tab is remembered; the page's local storage when not given. */
  storage?: TabStorage | undefined
  /** Sets the run the page falls back to while a remove is in flight (`resolveSelection`'s fallback); undefined clears it. */
  planFallback?: (hash: string | undefined) => void
  /** Moves the page to a hash now ('' for none). */
  navigate?: (hash: string) => void
  /** On `#settings`: the settings page takes the main column, and Back goes to `back`. */
  settings?: { back: string } | undefined
  /** On `#new`: the New session page takes the main column, for the repo that the hash names. */
  newSession?: { repoId?: string } | undefined
  /** On `#archive`: the Archive takes the main column. */
  archive?: { id?: string } | undefined
  /** The New session page's text and pick, which the page's caller keeps; this screen's own when not given. */
  draft?: DraftStore | undefined
  /** The flag that shows the Reload banner; the page's when not given. */
  reloadFlag?: ReloadFlag | undefined
}

/** The page's local storage, or nothing where there is none or it throws. */
function pageStorage(): TabStorage | undefined {
  try {
    return typeof window === 'undefined' ? undefined : window.localStorage
  } catch {
    return undefined
  }
}

const NO_FLOW: CardFlow = { slots: [] }

/** The repo as if no run had the session, and the repo's own row then. `undefined`: no run has it. */
function withOwnSession(repo: BoardRepo, session: HostedSession, now: number): { repo: BoardRepo; row: RunSummary } | undefined {
  if (sessionThatLeft(repo, session, now) === undefined) return undefined
  const saved = repo.saved?.map((r) => ({ ...r, sessions: r.sessions.filter((m) => m !== session.marker) }))
  // Its plans and its Claude sessions, whose agents a run has, are what joins it to one.
  const free: BoardRepo = { ...repo, ...(saved ? { saved } : {}), hosted: repo.hosted!.map((s) => (s.marker === session.marker ? { ...s, plans: [], sessions: [] } : s)) }
  const row = listRows({ generatedAt: now, gh: 'unknown', repos: [free] }, now).find(isRepoRow)
  return row && { repo: free, row }
}

const TAB_LABELS: Record<Tab, string> = { waiting: 'Waiting', log: 'Log', files: 'Files', terminal: 'Terminal' }

/**
 * Screen 1: a sidebar as high as the window (the title, New session, the repos with their runs, and Add repo) beside one main column: the run header,
 * the flow, the Next step card, and the tabs. The sidebar is 200 to 400 px wide (sidebar-width.ts). In a window whose
 * page is under 768 px, narrower than the app allows, the sidebar sits on top instead.
 */
export function RunsScreen({ board, stream, runs, selected, view, slice, agent, now, storage, planFallback, navigate, settings, newSession, archive, draft, reloadFlag }: Props) {
  const store = useRef(storage ?? pageStorage())
  const [picking, setPicking] = useState(false)
  const canvas = useCanvasHeight(store.current)
  const [sideWidth, setSideWidth] = useState(() => readWidth(store.current))
  // The desktop app's terminal bridge is there or not for the page's life; the browser build has none.
  const [bridge] = useState(() => terminalBridge())
  // The terminal host's heartbeat banner and the quit overlay: the desktop app only, since the browser has no bridge.
  const [hostDown, setHostDown] = useState(false)
  useEffect(() => watchBanner(bridge, setHostDown), [bridge])
  // On the New session page too: a key held on Start is still down when its terminal opens.
  useEffect(() => guardHeldKeys(window), [])
  const [quitting, setQuitting] = useState<number | undefined>(undefined)
  useEffect(() => watchOverlay(bridge, setQuitting), [bridge])
  const repoButton = useRef<HTMLButtonElement>(null)
  const settingsButton = useRef<HTMLButtonElement>(null)
  const runTitle = useRef<HTMLHeadingElement>(null)
  // The hash the urgent banner's Open run went to, so focus lands on that run's title.
  const focusFor = useRef<string | undefined>(undefined)

  const repo = repoOfRun(board?.repos ?? [], selected)
  const isFix = selected?.fix !== undefined
  const fixPipeline = repo && isFix && selected?.plan !== undefined ? buildFixPipeline(repo, selected.plan, now) : undefined
  const pipeline = repo && !isFix && selected?.plan !== undefined ? buildPipeline(repo, selected.plan, now) : undefined
  const toggle = board?.autoContinue?.find((t) => t.repoId === selected?.repoId && t.run === selected?.plan)
  const runKey = useRunKey(selected)
  const runHash = selected ? hashFor(selected) : 'none'
  // The run's hosted session, or the one that Open terminal asked for, and where it shows: desktop app only.
  const { session: rowSession, beside, card: pressed, show, close: closeSplit } = useAskedSession(
    runKey,
    selected,
    (asked) => (repo && selected ? terminalSession(repo, selected, now, asked) : undefined),
    (before) => (repo && selected && isRepoRow(selected) ? sessionThatLeft(repo, before, now) : undefined),
  )
  // A repo's page that keeps a session which has a run by now goes on as before, so nothing over the terminal moves.
  const own = repo && selected && rowSession && isRepoRow(selected) ? withOwnSession(repo, rowSession, now) : undefined
  const header = runHeader(own?.row ?? selected, own?.repo ?? repo, now, board?.transcriptDays)
  const steps = nextSteps(own?.row ?? selected, own?.repo ?? repo, now, toggle)
  const terminal = hasTerminalTab(bridge !== undefined, rowSession)
  const files = !isFix && hasFilesTab(selected, repo?.model.plans ?? [])
  const tabs = tabsFor({ terminal, files })
  const dot = tabDot(rowSession, now)
  const { shown, press, askTerminal, focusTerminal, focusDone } = useOpenTab({ storage: store.current, selected, runKey, view, agent, terminal, files })
  // The browser build shows the session under the card; the card may already say to open the desktop app.
  const cardNote = steps !== undefined && cardTerminal(steps.card, false).note !== undefined
  const notices = banners(board, stream)
  const lost = connectionStatus(stream)
  const waitsText = stream === 'lost' ? 'Waiting for the server…' : 'Connecting to the server…'
  const autoSwitch = switchView(selected, board)
  // The header's status: the word of the selected run's sign, and on a repo's own page the word of its session's sign. A
  // repo with no session says why its docs can't be read, or nothing: its runs may be at work.
  const ownSession = repo && selected && isRepoRow(selected) ? shownSession(rowSessions(own?.repo ?? repo, undefined, now)) : undefined
  const status = ownSession
    ? runChip(sessionState(ownSession, now))
    : selected && (!isRepoRow(selected) || selected.state !== 'idle')
      ? runChip(runStatus(selected), selected.unsupported)
      : undefined
  // Screen 1 only: the wave board and the engineer view have no urgent banner.
  const urgentSlot = board !== undefined && selected !== undefined && repo !== undefined && view !== 'board'
  const urgent = urgentSlot ? elsewhere(runs, board, selected, now) : undefined

  useEffect(() => {
    const pending = focusFor.current
    focusFor.current = undefined
    if (focusOnArrival(pending, runHash)) runTitle.current?.focus()
  }, [runHash])
  // The cards of any run. A repo's own page has none.
  const flow = useMemo(() => (repo && selected ? runCards(repo, selected, now) : NO_FLOW), [repo, selected, now])
  // A page with a flow says its status on the flow. Every other page, the wave board view too, says it in the title row.
  const onFlow = slotsOf(flow).length > 0
  // One terminal for a session on the page: beside the flow, or in its tab.
  const split = beside && terminal && onFlow && shown !== 'terminal' ? rowSession?.marker : undefined
  // A log or a list takes the same place. What opens last shows there.
  const side = useSidePanel(runKey, flow)
  // Each ask for the terminal's focus. One that comes before the page draws that the last was taken changes nothing else.
  const [asks, setAsks] = useState(0)
  const openTerminal = (marker: string, at: 'tab' | 'beside' = marker === split || cardFor(flow, marker) ? 'beside' : 'tab', card?: string) => {
    if (at === 'beside') side.close()
    show(marker, at === 'beside', card)
    askTerminal(at)
    setAsks((n) => n + 1)
  }
  const openCard = side.shown?.opened ?? (split === undefined ? undefined : cardOf(flow, split, pressed)?.key)
  // The press that opens the Terminal tab brings the terminal into view. A tab that is open already, or opens by itself, doesn't.
  const tabPanel = useRef<HTMLDivElement>(null)
  const revealTerminal = useRef(false)
  const pressTab = (t: Tab) => {
    if (t === 'terminal') closeSplit()
    revealTerminal.current = t === 'terminal' && shown !== t
    press(t)
  }
  useEffect(() => {
    if (shown !== 'terminal' || !revealTerminal.current) return
    revealTerminal.current = false
    // Without the focus, which stays on the tab. The panel starts with the stop bar of an ended session.
    tabPanel.current?.querySelector('[data-slot="terminal-panel"]')?.scrollIntoView?.({ block: 'nearest' })
  }, [shown])
  // A started session whose page has no flow, such as the page of its repo: the tab has its terminal.
  const noFlow = beside && terminal && !onFlow
  useEffect(() => {
    if (noFlow && rowSession) openTerminal(rowSession.marker, 'tab')
  }, [noFlow])

  const repos = board?.repos ?? []
  // New session starts in the repo of the run you were on, also from the settings page; else in the first repo.
  const lastRepo = useRef<string | undefined>(undefined)
  if (selected) lastRepo.current = selected.repoId
  const firstPick = (repos.find((r) => r.id === lastRepo.current) ?? repos[0])?.id
  const startIn = newSession?.repoId ?? firstPick
  const [ownDraft] = useState(createDraftStore)
  const [focusAsk, setFocusAsk] = useState(0)
  // A click in the sidebar that opens the New session page here, also when it is open already.
  const askFocus = (e: MouseEvent) => opensHere(e) && setFocusAsk((n) => n + 1)

  const groups = useMemo(() => repoGroups(repos, runs, now), [board, runs, now])
  const [folded, setFolded] = useState(() => readFolded(store.current))
  const latestFolded = useRef(folded)
  const fold = (path: string, on: boolean) => {
    const next = new Set(latestFolded.current)
    if (on) next.add(path)
    else next.delete(path)
    latestFolded.current = next
    setFolded(next)
    saveFolded(store.current, next)
  }

  // The button that had the focus can leave with its run or with the message: the title of the page then takes it.
  const focusTitle = () =>
    setTimeout(() => {
      if (document.activeElement === null || document.activeElement === document.body) (runTitle.current ?? document.getElementById(MENU_TRIGGER_ID))?.focus()
    }, 0)
  // After a removal or an archive, the page goes to the next run in the sidebar.
  const showsNoRun = settings !== undefined || newSession !== undefined || archive !== undefined
  const removal = useRemovalConfirm({ runs: sidebarOrder(groups, selected), selected, runKey, showsNoRun, planFallback, navigate, onArchived: focusTitle })
  const toRemove = removeTarget(repo, { repos, runs, returnTo: MENU_TRIGGER_ID })
  const sideTarget = (r: BoardRepo) => removeTarget(r, { repos, runs, returnTo: moreButtonId(r) })
  const archiveTarget = (from: ArchiveTarget['from'], returnTo: string): ArchiveTarget | undefined =>
    selected?.id !== undefined && header ? { repoId: selected.repoId, id: selected.id, name: header.title, from, returnTo } : undefined
  const fromMenu = archiveTarget('menu', MENU_TRIGGER_ID)
  const fromBar = archiveTarget('bar', BAR_ARCHIVE_ID)

  const commitWidth = (w: number) => {
    setSideWidth(w)
    saveWidth(store.current, w)
  }
  const go = (hash: string) => {
    if (navigate) navigate(hash)
    else window.location.hash = hash
  }
  // `#new` names no repo: the one it shows goes in the hash at once, so no later Board can change where Start starts.
  const settleOn = newSession && newSession.repoId === undefined ? startIn : undefined
  useEffect(() => {
    if (settleOn !== undefined) go(newSessionHash(settleOn))
  }, [settleOn])
  // One step at most, on the card or in the Waiting tab: held here, so a press lasts when the step moves between them.
  const step = steps && [steps.card, ...steps.rest].find((i) => i.step)?.step
  const control = useStepFlow(selected, step, go)
  /** Back on the settings page: its button leaves, so focus goes to the sidebar's Settings button. */
  const leaveSettings = () => {
    if (!settings) return
    go(settings.back)
    setTimeout(() => settingsButton.current?.focus(), 0)
  }
  const closePicker = () => {
    setPicking(false)
    repoButton.current?.focus()
  }

  const terminalPanel = (at: { beside?: boolean; hold?: boolean }) =>
    repo &&
    rowSession && (
      <TerminalTab
        key={runKey}
        repoId={repo.id}
        repoPath={repo.path}
        session={rowSession}
        now={now}
        bridge={bridge}
        work={() => stopWork(repo, selected!, rowSession, now)}
        {...(fromBar
          ? { archive: { press: () => removal.archive.press(fromBar), busy: removal.archive.busy, error: removal.archive.failure('bar'), clear: removal.archive.clearFailure } }
          : {})}
        focus={focusTerminal}
        asks={asks}
        onFocusDone={focusDone}
        {...at}
      />
    )

  /** Whether this page can show the terminal of a session: the desktop app has it, and the session is on this run. */
  const canShow = (marker: string) => bridge !== undefined && repo !== undefined && selected !== undefined && terminalSession(repo, selected, now, marker)?.marker === marker
  const sidePart = (shown: SideShown): Pick<Split, 'before' | 'title' | 'closeLabel' | 'panel'> => {
    if (shown.kind === 'list') {
      const items = shown.cards.map((card) => {
        const { text, time } = workOf(card)
        return { key: card.key, text, ...(time === undefined ? {} : { time }), hasLog: card.log !== undefined }
      })
      const row = items.find((i) => i.key === shown.row && i.hasLog)?.key
      return {
        title: (
          <PanelTitle takesFocus={row === undefined} count={items.length}>
            {shown.cards[0]?.label}
          </PanelTitle>
        ),
        closeLabel: 'Close the list',
        panel: () => <AgentList items={items} focusKey={row} onPick={(key) => side.openLog(key, shown.slot)} />,
      }
    }
    const { card, log, back } = shown
    const agent = repo?.agents.find((a) => a.id === log.agent)
    const { text, time } = workOf(card)
    const { terminal: marker } = log
    return {
      before: back !== undefined && (
        <Button variant="ghost" size="sm" className="-ml-2" onClick={() => side.openList(back, card.key)}>
          <ArrowLeft data-icon="inline-start" />
          Back to the list
        </Button>
      ),
      title: (
        <PanelTitle takesFocus line={[text, time].filter(Boolean).join(' · ')}>
          {card.label}
        </PanelTitle>
      ),
      closeLabel: 'Close the log',
      panel: (_hold, reveal) =>
        repo && (
          <AgentLog
            repoId={repo.id}
            agent={agent ?? { id: log.agent, ended: true }}
            // The agent's own kind: the card can be one of its results, such as a plan.
            label={agent?.type.split(':').at(-1)?.replaceAll('-', ' ') || card.label}
            onReady={reveal}
            {...(marker !== undefined && canShow(marker) ? { onTerminal: () => openTerminal(marker, 'beside', card.key) } : {})}
          />
        ),
    }
  }
  // A log or a list that closes stays as it was until the panel is closed.
  const lastSide = useRef<ReturnType<typeof sidePart>>(undefined)
  if (side.shown) lastSide.current = sidePart(side.shown)
  else if (split !== undefined) lastSide.current = undefined

  const menu = (
    <HeaderMenu
      key={runKey}
      portBase={selected?.portBase}
      {...(fromMenu ? { archive: { onPick: () => removal.archive.press(fromMenu) } } : {})}
      {...(toRemove ? { remove: { onPick: () => removal.openRemove(toRemove) } } : {})}
    />
  )
  // Auto-continue (plan and fix runs), in the header's progress row. Keyed by run, so a failed save's message stays
  // with its own run; its own key, since the ⋯ menu is keyed by run too. Undefined, never false, so a repo row gets
  // no empty progress row.
  const auto =
    selected?.plan !== undefined && autoSwitch ? (
      <AutoContinueSwitch key={`auto:${runKey}`} target={{ repoId: selected.repoId, run: selected.plan }} on={autoSwitch.on} />
    ) : undefined

  return (
    <div className="@container/app min-h-dvh bg-background">
      <div className="grid grid-cols-[var(--side-width)_minmax(0,1fr)] items-start @max-3xl/app:grid-cols-1" data-slot="screen-body" style={{ '--side-width': `${sideWidth}px` } as CSSProperties}>
        {/* The fill marks the sidebar as one group beside the page. */}
        <aside
          className="sticky top-0 col-start-1 row-start-1 grid h-dvh min-w-0 grid-rows-[auto_minmax(0,1fr)_auto] gap-6 overflow-y-auto border-r bg-card px-4 py-5 @max-3xl/app:static @max-3xl/app:h-auto @max-3xl/app:gap-4 @max-3xl/app:overflow-visible @max-3xl/app:border-r-0 @max-3xl/app:border-b @max-3xl/app:px-5 @max-3xl/app:py-4 @max-md/app:gap-3 @max-md/app:px-4 @max-md/app:py-3"
          id="side"
        >
          <div className="grid min-w-0 gap-4">
            <div className="flex min-h-8 flex-wrap items-center justify-between gap-2">
              <Logo />
              {lost && (
                <Status tone={lost.cls} role="status">
                  {lost.label}
                </Status>
              )}
            </div>
            <a className={cn(buttonVariants(), 'no-underline')} href={newSessionHash(repos.some((r) => r.id === startIn) ? startIn : firstPick)} aria-current={newSession ? 'page' : undefined} onClick={askFocus}>
              <Plus data-icon="inline-start" />
              New session
            </a>
          </div>
          <RunsList
            groups={groups}
            selected={selected}
            folded={folded}
            onFold={fold}
            removable={(r) => sideTarget(r) !== undefined}
            onRemove={(r) => {
              const t = sideTarget(r)
              if (t) removal.openRemove(t)
            }}
            auto={(r) => switchView(r, board)?.on === true}
            onNewSession={askFocus}
          />
          <div className="grid min-w-0 gap-2">
            {board?.archive && <ArchiveLink rows={board.archive} open={archive !== undefined} />}
            {/* Under about 240 px of sidebar the two don't fit on one row, and Settings wraps. */}
            <div className="flex min-w-0 flex-wrap gap-2">
              <Button ref={repoButton} variant="outline" className="flex-auto" aria-haspopup="dialog" onClick={() => setPicking(true)}>
                <Plus data-icon="inline-start" />
                Add repo
              </Button>
              {/* While its page is open it keeps the hover fill. */}
              <Button
                ref={settingsButton}
                variant="ghost"
                className="flex-auto aria-[current=page]:bg-muted"
                aria-current={settings ? 'page' : undefined}
                onClick={() => {
                  if (!settings) go(SETTINGS_HASH)
                }}
              >
                Settings
              </Button>
            </div>
          </div>
        </aside>
        <SidebarHandle width={sideWidth} onResize={setSideWidth} onCommit={commitWidth} />
        {settings ? (
          <MainColumn size="page">
            <TopBanners reloadFlag={reloadFlag} hostDown={hostDown} />
            <SettingsScreen onBack={leaveSettings} />
          </MainColumn>
        ) : newSession ? (
          <MainColumn size="page">
            <TopBanners reloadFlag={reloadFlag} hostDown={hostDown} />
            {board ? (
              <NewSessionPage
                repos={repos}
                repoId={startIn}
                onPick={(id) => go(newSessionHash(id))}
                {...(board.workflow ? { workflow: board.workflow } : {})}
                draft={draft ?? ownDraft}
                focusAsk={focusAsk}
              />
            ) : (
              <p className="text-muted-foreground">{waitsText}</p>
            )}
          </MainColumn>
        ) : archive ? (
          // One run has its flow, so it is as wide as the run page.
          <MainColumn size={archive.id === undefined ? 'page' : 'run'}>
            <TopBanners reloadFlag={reloadFlag} hostDown={hostDown} />
            {board ? (
              <ArchiveScreen
                rows={board.archive}
                now={now}
                runId={archive.id}
                canvas={canvas}
                live={(id) => {
                  const run = runs.find((r) => r.id === id || r.was?.includes(id))
                  return run && hashFor(run)
                }}
                onOpen={go}
              />
            ) : (
              <p className="text-muted-foreground">{waitsText}</p>
            )}
          </MainColumn>
        ) : (
          <MainColumn size={view === 'board' ? 'board' : 'run'}>
            <TopBanners reloadFlag={reloadFlag} hostDown={hostDown} />
            {urgentSlot && (
              <div className="min-w-0" role="status">
                {urgent && <UrgentBanner at={urgent} onOpen={(href) => (focusFor.current = href)} />}
              </div>
            )}
            {notices.length > 0 && (
              <div className="mb-6 grid gap-2">
                {notices.map((b) => (
                  <Notice key={b.chip.label} notice={b} role="status" />
                ))}
              </div>
            )}
            {!board ? (
              <p className="text-muted-foreground">{waitsText}</p>
            ) : !selected || !repo ? (
              <div className="grid gap-2">
                <div className="flex min-w-0 items-start justify-between gap-3">
                  <h1 className="text-2xl leading-tight font-semibold tracking-tight">No repos yet</h1>
                  {menu}
                </div>
                <p className="text-muted-foreground">Press Add repo in the sidebar and pick a repo's folder to see its pod runs.</p>
              </div>
            ) : view === 'board' && pipeline && selected.plan !== undefined ? (
              <>
                {header && <RunHeader header={header} runKey={runKey} status={status} actions={menu} auto={auto} />}
                <p className="mb-6 text-sm">
                  <a href={hashFor(selected)}>Back to the run</a>
                </p>
                <WaveBoard repo={repo} plan={selected.plan} {...(slice === undefined ? {} : { slice })} now={now} />
              </>
            ) : (
              <>
                {header && (
                  <RunHeader header={header} runKey={runKey} status={onFlow ? undefined : status} titleRef={runTitle} actions={menu} auto={auto} {...(pipeline ? { boardHref: hashFor(selected, 'board') } : {})} />
                )}
                <RunFlow
                  key={`flow:${runKey}`}
                  flow={flow}
                  canvas={canvas}
                  status={status}
                  tone={flowTone(runStatus(selected))}
                  split={{
                    open: side.shown !== undefined || split !== undefined,
                    hasTerminal: bridge !== undefined,
                    ask: side.shown?.ask,
                    ...(lastSide.current ?? {
                      // A live terminal needs no title. One that ended, or that gave no answer, has text at its top, which Close must not cover.
                      title: rowSession && (['ended', 'stopped'].includes(sessionView(rowSession, now)) || isUnanswered(rowSession, now)) && <PanelTitle takesFocus={false}>Terminal</PanelTitle>,
                      closeLabel: 'Close the terminal',
                      // Never two terminals of one session, also while the panel closes.
                      panel: terminal && shown !== 'terminal' ? (hold) => terminalPanel({ beside: true, hold }) : undefined,
                    }),
                    card: openCard,
                    closes: (at) => (side.shown ? closesSide(flow, side.shown, at) : at.kind !== 'list' && at.card === openCard),
                    onOpen: (at) => {
                      if (at.kind === 'terminal') return openTerminal(at.session, 'beside', at.card)
                      closeSplit()
                      // A terminal that was still on its way must not take the focus later.
                      focusDone()
                      if (at.kind === 'log') side.openLog(at.card)
                      else side.openList(at.slot)
                    },
                    onClose: () => {
                      side.close()
                      closeSplit()
                      focusDone()
                    },
                    onLeave: () => runTitle.current?.focus(),
                  }}
                />
                {steps && <NextStepCard key={runKey} repo={repo} run={selected} card={steps.card} control={control} openTerminal={openTerminal} />}
                {!bridge && rowSession && <TerminalNote session={rowSession} now={now} note={!cardNote} />}
                {/* The tabs can all be closed: the value is then null. A press on the open tab closes it, and only onClick hears that. */}
                <Tabs value={shown ?? null} className="mt-10">
                  <TabsList variant="line" aria-label="More about this run">
                    {tabs.map((t) => (
                      <TabsTrigger key={t} value={t} onClick={() => pressTab(t)}>
                        {t === 'terminal' && dot && <Status tone={dot} aria-hidden="true" />}
                        {TAB_LABELS[t]}
                        {t === 'waiting' && (
                          <>
                            {' '}
                            <span className="font-mono text-xs">{steps?.rest.length ?? 0}</span>
                          </>
                        )}
                      </TabsTrigger>
                    ))}
                  </TabsList>
                  {shown && (
                    <TabsContent ref={tabPanel} value={shown}>
                      {shown === 'waiting' && <WaitingTab key={runKey} repo={repo} run={selected} items={steps?.rest ?? []} control={control} openTerminal={openTerminal} />}
                      {shown === 'log' && (
                        <LogTab
                          repo={repo}
                          run={selected}
                          {...(pipeline ? { pipeline } : {})}
                          {...(fixPipeline ? { fixPipeline } : {})}
                          {...(view === 'agent' && agent !== undefined ? { agent } : {})}
                          now={now}
                          actions={board.actions ?? []}
                        />
                      )}
                      {shown === 'files' && selected && <FilesTab key={runKey} repo={repo} run={selected} />}
                      {shown === 'terminal' && rowSession && (
                        <>
                          {/* It asks for no focus: the next key must not go to Claude. */}
                          <SessionPicker sessions={pageSessions(repo, selected, rowSession.marker, board.archive ?? [], now)} shown={rowSession.marker} onPick={(marker) => show(marker, false)} />
                          {terminalPanel({})}
                        </>
                      )}
                    </TabsContent>
                  )}
                </Tabs>
              </>
            )}
          </MainColumn>
        )}
      </div>
      {removal.dialog && <ConfirmDialog key={removal.dialog.key} {...removal.dialog.view} onConfirm={removal.dialog.onConfirm} onCancel={removal.dialog.onCancel} />}
      <ArchiveMessage archive={removal.archive} onLeft={focusTitle} />
      {quitting !== undefined && <QuitOverlay count={quitting} />}
      {picking && <AddRepoDialog onClose={closePicker} />}
    </div>
  )
}

/**
 * The short message in the corner after Archive by hand: the run, and a link to it in the Archive. Archive from the ⋯ menu
 * that failed says why in the same place. It lies over the page, so nothing moves, and it never takes the focus.
 */
function ArchiveMessage({ archive: { moved, message, failure, clearFailure }, onLeft }: { archive: RemovalConfirm['archive']; onLeft: () => void }) {
  const failed = failure('menu')
  const close = (end: () => void) => (
    <Button
      variant="ghost"
      size="icon-sm"
      aria-label="Close"
      onClick={() => {
        end()
        onLeft()
      }}
    >
      <X />
    </Button>
  )
  return (
    <div className="pointer-events-none fixed right-4 bottom-4 z-40 grid w-96 max-w-[calc(100vw-2rem)] gap-2">
      {failed !== undefined && (
        <div className="pointer-events-auto flex items-start gap-2 rounded-lg border bg-popover py-2 pr-2 pl-4 shadow-lg">
          <AlertMessage message={failed} className="flex-1" />
          {close(clearFailure)}
        </div>
      )}
      <div
        className={moved && 'pointer-events-auto flex items-start gap-2 rounded-lg border bg-popover py-2 pr-2 pl-4 shadow-lg'}
        onPointerEnter={() => message.hold('pointer', true)}
        onPointerLeave={() => message.hold('pointer', false)}
        onFocus={() => message.hold('focus', true)}
        onBlur={() => message.hold('focus', false)}
      >
        {/* The live region is there before its first message, so a screen reader hears it. */}
        <p className={cn('min-w-0 flex-1 text-sm wrap-anywhere', moved && 'py-1')} role="status" data-slot="archive-message">
          {moved && (
            <>
              <span className="font-semibold">"{moved.name}"</span> moved to the Archive.{' '}
              <a href={archiveHash(moved.id)} onClick={message.close}>
                Open it there
              </a>
            </>
          )}
        </p>
        {moved && close(message.close)}
      </div>
    </div>
  )
}
