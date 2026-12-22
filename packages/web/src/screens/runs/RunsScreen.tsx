import { useEffect, useMemo, useRef, useState, type ComponentProps, type CSSProperties } from 'react'
import { cva } from 'class-variance-authority'
import { Plus } from 'lucide-react'
import { buildFixPipeline, buildFlow, buildPipeline, rowSessions, shownSession, type Board, type RunSummary } from '@openaflow/model'
import type { StreamState } from '../../board-stream.ts'
import { hashFor, moveAfterRemoval, SETTINGS_HASH, type View } from '../../selection.ts'
import { ConfirmModal } from '../../components/ConfirmModal.tsx'
import { Status } from '../../components/Status.tsx'
import { Button } from '../../components/ui/Button.tsx'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '../../components/ui/Tabs.tsx'
import { terminalBridge } from '../../desktop-bridge.ts'
import { onTabRequest } from '../../open-tab.ts'
import { returnFocus } from '../../components/modal.ts'
import { BoardScreen } from '../board/BoardScreen.tsx'
import { SettingsScreen } from '../settings/SettingsScreen.tsx'
import { AddRepoDialog } from './repo-actions/AddRepoDialog.tsx'
import { AutoContinueButton } from './repo-actions/AutoContinueButton.tsx'
import { BarMenu } from './header/BarMenu.tsx'
import { Flow } from './flow/Flow.tsx'
import { Chip } from './Chip.tsx'
import { elsewhere } from './header/elsewhere.ts'
import { FilesTab } from './files/FilesTab.tsx'
import { LogTab } from './log/LogTab.tsx'
import { NextStepCard } from './flow/NextStepCard.tsx'
import { WorkflowContext } from './sessions/NewSessionForm.tsx'
import { focusOnArrival } from './header/open-focus.ts'
import {
  INITIAL as FORGET_IDLE,
  createForgetFlow,
  forgetTarget,
  forgetView,
  hashAfterForget,
  navigateAfterForget,
  type ForgetState,
} from './repo-actions/forget-flow.ts'
import { cardTerminal, nextSteps } from './flow/next-step.ts'
import { runHeader } from './flow/plan-view.ts'
import { switchView } from './repo-actions/resume-flow.ts'
import { MENU_TRIGGER_ID } from './header/BarMenu.tsx'
import {
  INITIAL as REMOVE_IDLE,
  confirmView as removeView,
  createRemoveFlow,
  hashAfterRemove,
  moreButtonId,
  navigateAfterRemove,
  removeTarget,
  repoOfRun,
  type RemoveState,
} from './repo-actions/remove-flow.ts'
import { RunHeader } from './header/RunHeader.tsx'
import { RunsList } from './list/RunsList.tsx'
import { SideHandle } from './list/SideHandle.tsx'
import { UrgentBanner } from './header/UrgentBanner.tsx'
import { readWidth, saveWidth } from './list/sidebar-width.ts'
import { hasFilesTab, readTab, saveTab, shownTab, tabRequest, tabsFor, type Tab, type TabStorage } from './tab-memory.ts'
import { TopBanners } from './header/HostBanner.tsx'
import { watchBanner, watchOverlay } from './header/host-banner.ts'
import { QuitOverlay } from './header/QuitOverlay.tsx'
import { focusRun, hasTerminalTab, keepFocusAsk, tabDot } from './terminal/terminal-tab.ts'
import { TerminalNote, TerminalTab } from './terminal/TerminalTab.tsx'
import { WaitingTab } from './waiting/WaitingTab.tsx'
import { banners, connectionStatus, runChip, tabPress, type Banner } from './runs-view.ts'
import './shared.css'
import './runs.css'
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

const TAB_LABELS: Record<Tab, string> = { waiting: 'Waiting', log: 'Log', files: 'Files', terminal: 'Terminal' }

// The column's most, 1120 px or 720 px, plus its 48 px on each side. The main element is the container for its content,
// and an element can't query itself, so its own padding follows the window (`app`).
const mainVariants = cva(
  '@container/main col-start-2 row-start-1 mx-auto grid w-full min-w-0 grid-cols-1 content-start px-12 pt-12 pb-16 @max-3xl/app:col-start-1 @max-3xl/app:row-start-2 @max-3xl/app:px-5 @max-3xl/app:pt-6 @max-3xl/app:pb-10 @max-md/app:px-4 @max-md/app:pt-5',
  { variants: { size: { run: 'max-w-304', board: '', settings: 'max-w-204' } } }
)

/**
 * The main column, centered in the space beside the sidebar. `run`: 1120 px of content, as wide as the run flow needs,
 * so every part has the same edges. `board`: the whole width. `settings`: 720 px. It sits in an `@container/app`.
 */
export function Main({ size, ...props }: Omit<ComponentProps<'main'>, 'className'> & { size: 'run' | 'board' | 'settings' }) {
  return <main {...props} className={mainVariants({ size })} />
}

/** One line on what is wrong: a dot and a word name it, and the frame stays plain. */
export function Notice({ notice, role }: { notice: Banner; role: 'status' | 'alert' }) {
  return (
    <p className="flex flex-wrap items-baseline gap-x-2 gap-y-1 rounded-sm border bg-card px-4 py-2 text-[0.8125rem] text-foreground" data-tone={notice.chip.cls} role={role}>
      <Chip chip={notice.chip} />
      <span className="min-w-0 grow basis-64">{notice.text}</span>
    </p>
  )
}

/**
 * Screen 1: a sidebar as high as the window (the title, the runs, and Add repo) beside one main column: the run header,
 * the flow, the Next step card, and the tabs. The sidebar is 200 to 400 px wide (sidebar-width.ts). In a window whose
 * page is under 768 px, narrower than the app allows, the sidebar sits on top instead.
 */
export function RunsScreen({ board, stream, runs, selected, view, slice, agent, now, storage, planFallback, navigate, settings, reloadFlag }: Props) {
  const store = useRef(storage ?? pageStorage())
  const [stored, setStored] = useState<Tab | undefined>(() => readTab(store.current))
  const [picking, setPicking] = useState(false)
  const [sideWidth, setSideWidth] = useState(() => readWidth(store.current))
  // The desktop app's terminal bridge is there or not for the page's life; the browser build has none.
  const [bridge] = useState(() => terminalBridge())
  // The terminal host's heartbeat banner and the quit overlay: the desktop app only, since the browser has no bridge.
  const [hostDown, setHostDown] = useState(false)
  useEffect(() => watchBanner(bridge, setHostDown), [bridge])
  const [quitting, setQuitting] = useState<number | undefined>(undefined)
  useEffect(() => watchOverlay(bridge, setQuitting), [bridge])
  const repoButton = useRef<HTMLButtonElement>(null)
  const settingsButton = useRef<HTMLButtonElement>(null)
  const runTitle = useRef<HTMLHeadingElement>(null)
  // The run (its `hashFor`) whose live terminal Open terminal or a started New session asked focus for. The Terminal
  // tab clears it once taken or dropped; a tab press or another run showing drops it.
  const [focusAsk, setFocusAsk] = useState<string | undefined>(undefined)
  // The hash the urgent banner's Open run went to, so focus lands on that run's title.
  const focusFor = useRef<string | undefined>(undefined)

  const repo = repoOfRun(board?.repos ?? [], selected)
  const isFix = selected?.fix !== undefined
  const fixPipeline = repo && isFix && selected?.plan !== undefined ? buildFixPipeline(repo, selected.plan, now) : undefined
  const pipeline = repo && !isFix && selected?.plan !== undefined ? buildPipeline(repo, selected.plan, now) : undefined
  const header = runHeader(selected, repo, now, board?.transcriptDays)
  const steps = nextSteps(selected, repo, now)
  // The row's hosted session (the one the Next step card reads), and its Terminal tab: desktop app only.
  const rowSession = repo && selected ? shownSession(rowSessions(repo, selected.plan, now)) : undefined
  const terminal = hasTerminalTab(bridge !== undefined, rowSession)
  const files = !isFix && hasFilesTab(selected, repo?.model.plans ?? [])
  const tabs = tabsFor({ terminal, files })
  const dot = tabDot(rowSession, now)
  const shown = shownTab(stored, { view, terminal, files })
  // The browser build shows the session under the card; the card may already say to open the desktop app.
  const cardNote = steps !== undefined && cardTerminal(steps.card, false).note !== undefined
  const notices = banners(board, stream)
  const lost = connectionStatus(stream)
  const autoSwitch = switchView(selected, board)
  // The header's status: the same word and class as the selected run's card.
  const status = selected ? runChip(selected.state, selected.unsupported) : undefined
  const runKey = selected ? hashFor(selected) : 'none'
  // Screen 1 only: the wave board and the engineer view have no urgent banner.
  const urgentSlot = board !== undefined && selected !== undefined && repo !== undefined && view !== 'board'
  const urgent = urgentSlot ? elsewhere(runs, board, selected, now) : undefined

  useEffect(() => {
    const pending = focusFor.current
    focusFor.current = undefined
    if (focusOnArrival(pending, runKey)) runTitle.current?.focus()
  }, [runKey])
  // A plan's full flow (Think → You → sprints → Check → Ship); a fix run's Build, Review, Ship.
  const stages = fixPipeline?.stages ?? (repo && pipeline && selected?.plan !== undefined ? (buildFlow(repo, selected.plan, now) ?? []) : [])

  // Remove repo, from the header's ⋯ or a sidebar card's ⋯: both open the one confirm modal.
  // After a removal the page moves on when the open run's repo left.
  const [removeState, setRemoveState] = useState<RemoveState>(REMOVE_IDLE)
  const latest = useRef({ planFallback, navigate, selected, view, agent, onSettings: settings !== undefined })
  latest.current = { planFallback, navigate, selected, view, agent, onSettings: settings !== undefined }
  const shownKey = useRef(runKey)
  shownKey.current = runKey
  // Open terminal and a started New session ask for the Terminal tab. It is stored, not applied to this row only: the
  // ⋯ New session moves the page in the same tick, and each row reads the stored tab as it can (`shownTab`).
  useEffect(
    () =>
      onTabRequest((t) => {
        const { view: v, selected: run, agent: id } = latest.current
        // An engineer's view always shows Log: go to its run, unless the page already moved on.
        const asked = tabRequest(t, { view: v, run, agent: id, hash: window.location.hash })
        saveTab(store.current, asked.save)
        setStored(asked.save)
        if (asked.go !== undefined) window.location.hash = asked.go
        setFocusAsk(focusRun(window.location.hash, shownKey.current))
      }),
    [],
  )
  useEffect(() => setFocusAsk((ask) => (keepFocusAsk(ask, runKey) ? ask : undefined)), [runKey])
  const removeFlow = useMemo(
    () =>
      createRemoveFlow(setRemoveState, (target, after) => {
        // `after` was planned when Remove was pressed: the new Board may have reached the page first, and
        // the user may have opened another run meanwhile, which stays.
        const go = moveAfterRemoval(navigateAfterRemove(latest.current.selected, target, after), latest.current.onSettings)
        if (go !== undefined) latest.current.navigate?.(go)
        latest.current.planFallback?.(undefined)
      }),
    [],
  )
  useEffect(() => removeFlow.cancel(), [runKey, removeFlow])
  // A failed or cancelled remove leaves no fallback behind.
  useEffect(() => {
    if (removeState.kind !== 'removing') latest.current.planFallback?.(undefined)
  }, [removeState.kind])
  /** Remove pressed: plan where the page goes from the runs and the selection now, before the Board changes. */
  const pressRemove = () => {
    if (removeState.kind !== 'confirm' && removeState.kind !== 'error') return
    const after = hashAfterRemove(runs, selected, removeState.target)
    planFallback?.(after)
    removeFlow.remove(after)
  }
  const repos = board?.repos ?? []
  const workflow = board?.workflow
  const workflowContext = useMemo(() => ({ repos, ...(workflow ? { workflow } : {}) }), [board])
  const toRemove = removeTarget(repo, { repos, runs, returnTo: MENU_TRIGGER_ID })
  const sideTarget = (run: RunSummary) => removeTarget(repoOfRun(repos, run), { repos, runs, returnTo: moreButtonId(run) })

  // Forget this run, from the header's ⋯ only, when forgetCheck allows it. The modal keeps the target taken at open.
  const [forgetState, setForgetState] = useState<ForgetState>(FORGET_IDLE)
  const forgetFlow = useMemo(
    () =>
      createForgetFlow(setForgetState, (target, after) => {
        const go = moveAfterRemoval(navigateAfterForget(latest.current.selected, target, after), latest.current.onSettings)
        if (go !== undefined) latest.current.navigate?.(go)
        latest.current.planFallback?.(undefined)
      }),
    [],
  )
  // A run change cancels: when the new Board comes first, the page has already moved to the planned run.
  useEffect(() => forgetFlow.cancel(), [runKey, forgetFlow])
  useEffect(() => {
    if (forgetState.kind !== 'forgetting') latest.current.planFallback?.(undefined)
  }, [forgetState.kind])
  const pressForget = () => {
    if (forgetState.kind !== 'confirm' && forgetState.kind !== 'error') return
    const after = hashAfterForget(runs, selected, forgetState.target)
    planFallback?.(after)
    forgetFlow.forget(after)
  }
  const toForget = header ? forgetTarget(repo, selected, header.title, now) : undefined

  // One confirm modal on the screen: at most one of the two is open, since the modal makes the page inert.
  const removing = removeView(removeState)
  const forgetting = forgetView(forgetState)
  const modal = removing
    ? { key: 'remove', view: removing, onConfirm: pressRemove, onCancel: () => removeFlow.cancel() }
    : forgetting
      ? { key: 'forget', view: forgetting, onConfirm: pressForget, onCancel: () => forgetFlow.cancel() }
      : undefined
  // The modal sends focus to its ⋯ button; when that left with its card, focus falls to the header's ⋯.
  const modalOpen = modal !== undefined
  const wasOpen = useRef(false)
  useEffect(() => {
    if (wasOpen.current && !modalOpen) setTimeout(() => returnFocus(MENU_TRIGGER_ID, document), 0)
    wasOpen.current = modalOpen
  }, [modalOpen])

  // After Dismiss the stop bar leaves with its button: focus goes to the run title, unless the user has moved to
  // another run since the press.
  const shownRun = useRef(runKey)
  shownRun.current = runKey
  const dismissedOn = (key: string) => () => {
    if (shownRun.current === key) runTitle.current?.focus()
  }

  const focusDone = useMemo(() => () => setFocusAsk(undefined), [])
  const press = (t: Tab) => {
    const next = tabPress(shown, t, view)
    // A tab press is the user's own move: a focus request not yet taken is dropped.
    setFocusAsk(undefined)
    saveTab(store.current, next.save)
    setStored(next.save)
    if (next.leave && selected) window.location.hash = hashFor(selected)
  }
  const commitWidth = (w: number) => {
    setSideWidth(w)
    saveWidth(store.current, w)
  }
  const go = (hash: string) => {
    if (navigate) navigate(hash)
    else window.location.hash = hash
  }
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

  const menu = (
    <BarMenu
      key={runKey}
      portBase={selected?.portBase}
      newSession={repo}
      {...(toForget ? { forget: { onPick: () => forgetFlow.open(toForget) } } : {})}
      {...(toRemove ? { remove: { onPick: () => removeFlow.open(toRemove) } } : {})}
    />
  )
  // Auto-continue (plan and fix runs), in the header's progress row. Keyed by run, so a failed save's message stays
  // with its own run; its own key, since the ⋯ menu is keyed by run too. Undefined, never false, so a repo row gets
  // no empty progress row.
  const auto =
    selected?.plan !== undefined && autoSwitch ? (
      <AutoContinueButton key={`auto:${runKey}`} target={{ repoId: selected.repoId, run: selected.plan }} on={autoSwitch.on} />
    ) : undefined

  const screen = (
    <div className="@container/app min-h-dvh bg-background">
      <div className="grid grid-cols-[var(--side-width)_minmax(0,1fr)] items-start @max-3xl/app:grid-cols-1" data-slot="screen-body" style={{ '--side-width': `${sideWidth}px` } as CSSProperties}>
        {/* The fill marks the sidebar as one group beside the page. */}
        <aside
          className="sticky top-0 col-start-1 row-start-1 grid h-dvh min-w-0 grid-rows-[auto_minmax(0,1fr)_auto] gap-6 overflow-y-auto border-r bg-card px-4 py-5 @max-3xl/app:static @max-3xl/app:h-auto @max-3xl/app:gap-4 @max-3xl/app:overflow-visible @max-3xl/app:border-r-0 @max-3xl/app:border-b @max-3xl/app:px-5 @max-3xl/app:py-4 @max-md/app:gap-3 @max-md/app:px-4 @max-md/app:py-3"
          id="side"
        >
          <div className="flex min-h-8 flex-wrap items-center justify-between gap-2">
            <span className="inline-flex items-center gap-2 text-base leading-none font-semibold tracking-tight whitespace-nowrap">
              <i className="size-4.5 shrink-0 bg-foreground [clip-path:polygon(50%_8%,96%_90%,4%_90%)]" aria-hidden="true" />
              OpenAFlow
            </span>
            {lost && (
              <Status tone={lost.cls} role="status">
                {lost.label}
              </Status>
            )}
          </div>
          <RunsList
            runs={runs}
            selected={selected}
            repos={repos}
            removable={(r) => sideTarget(r) !== undefined}
            onRemove={(r) => {
              const t = sideTarget(r)
              if (t) removeFlow.open(t)
            }}
            auto={(r) => switchView(r, board)?.on === true}
          />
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
        </aside>
        <SideHandle width={sideWidth} onResize={setSideWidth} onCommit={commitWidth} />
        {settings ? (
          <Main size="settings">
            <TopBanners reloadFlag={reloadFlag} hostDown={hostDown} />
            <SettingsScreen onBack={leaveSettings} />
          </Main>
        ) : (
          <Main size={view === 'board' ? 'board' : 'run'}>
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
              <p className="text-muted-foreground">{stream === 'lost' ? 'Waiting for the server…' : 'Connecting to the server…'}</p>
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
                {header && <RunHeader header={header} status={status} actions={menu} auto={auto} />}
                <p className="mb-6 text-sm">
                  <a href={hashFor(selected)}>Back to the run</a>
                </p>
                <BoardScreen repo={repo} plan={selected.plan} {...(slice === undefined ? {} : { slice })} now={now} />
              </>
            ) : (
              <>
                {header && (
                  <RunHeader header={header} status={status} titleRef={runTitle} actions={menu} auto={auto} {...(pipeline ? { boardHref: hashFor(selected, 'board') } : {})} />
                )}
                <Flow key={`flow:${runKey}`} stages={stages} />
                {steps && <NextStepCard key={runKey} repo={repo} run={selected} card={steps.card} />}
                {!bridge && rowSession && <TerminalNote session={rowSession} now={now} note={!cardNote} />}
                {/* The tabs can all be closed: the value is then null. A press on the open tab closes it, and only onClick hears that. */}
                <Tabs value={shown ?? null} className="mt-10">
                  <TabsList variant="line" aria-label="More about this run">
                    {tabs.map((t) => (
                      <TabsTrigger key={t} value={t} onClick={() => press(t)}>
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
                    <TabsContent value={shown}>
                      {shown === 'waiting' && <WaitingTab key={runKey} repo={repo} run={selected} items={steps?.rest ?? []} />}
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
                        <TerminalTab
                          key={runKey}
                          repoId={repo.id}
                          repoPath={repo.path}
                          session={rowSession}
                          now={now}
                          bridge={bridge}
                          onDismissed={dismissedOn(runKey)}
                          focus={focusAsk === runKey}
                          onFocusDone={focusDone}
                        />
                      )}
                    </TabsContent>
                  )}
                </Tabs>
              </>
            )}
          </Main>
        )}
      </div>
      {modal && <ConfirmModal key={modal.key} {...modal.view} onConfirm={modal.onConfirm} onCancel={modal.onCancel} />}
      {quitting !== undefined && <QuitOverlay count={quitting} />}
      {picking && <AddRepoDialog repoPaths={board?.repos.map((r) => r.path) ?? []} onClose={closePicker} />}
    </div>
  )
  // The New session form (card and ⋯ modal) reads the Board's bundle and repos here, for its workflow lines.
  return <WorkflowContext.Provider value={workflowContext}>{screen}</WorkflowContext.Provider>
}
