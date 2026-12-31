// The Terminal tab's panel (sprint terminal-tab T1, session-life W2, draft sections 1 and 3): the row's shown session
// as a live terminal, or the stop bar (which work it was, why and when it stopped, whether it is finished, Resume and
// Archive) over its faded last screen. Also the browser build's note in place of the tab. Glue: the rules are in
// terminal-tab.ts, archive-flow.ts, and resume-session-flow.ts.

import { sessionView, sessionWord, type HostedSession } from '@openaflow/model'
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Button } from '../../../components/ui/Button.tsx'
import { cn } from '../../../components/ui/cn.ts'
import { AlertMessage } from '../../../components/AlertMessage.tsx'
import { Status } from '../../../components/Status.tsx'
import type { WrapperError } from '../sessions/new-session-flow.ts'
import { WrapperErrorBox } from '../sessions/WrapperErrorBox.tsx'
import type { TerminalBridge } from '../../../desktop-bridge.ts'
import { createResumeFlow, resumeBusy, resumeError, resumeWrapper, type ResumeState, type ResumeTarget } from '../sessions/resume-session-flow.ts'
import { ARCHIVE_LINE, barStatus, browserView, canAttach, noAnswerLine, RESUME_LINE, SIDELOAD_FLAG, terminalBody, type StopBar, type StopWork } from './terminal-tab.ts'
import { TerminalView } from './TerminalView.tsx'

type Props = {
  repoId: string
  repoPath: string
  session: HostedSession
  now: number
  bridge: TerminalBridge | undefined
  /** What the stop bar says that the session is about. */
  work: () => StopWork
  /** Archive on the stop bar. Missing on a page with no saved run. */
  archive?: ArchiveControl | undefined
  /** Open terminal (or a started New session) asked for focus in the live terminal; `onFocusDone` once taken or dropped. */
  focus?: boolean
  /** Counts the asks, so a new one is taken also while `focus` is still true from the last (TerminalView.tsx). */
  asks?: number
  onFocusDone?: () => void
  /** Beside the flow, not in the tab. It then has no line of its own: the flow and the sidebar say how the session is. */
  beside?: boolean
  /** The box moves, so the terminal waits with its new size (TerminalView.tsx). */
  hold?: boolean
}

/** `clear` drops the failure of the last press, once another button is pressed. */
export type ArchiveControl = { press(): void; busy: boolean; error?: string | undefined; clear(): void }

/** The id of the stop bar's Archive button, which gets the focus back from the dialog. */
export const BAR_ARCHIVE_ID = 'stop-bar-archive'

export function TerminalTab({ repoId, repoPath, session, now, bridge, work, archive, focus = false, asks = 0, onFocusDone, beside = false, hold = false }: Props) {
  const body = terminalBody(session, now, bridge !== undefined)
  const ended = body.kind === 'stopped'
  // Resume lives here, not in the bar: the bar leaves once the new session shows, and the tab then focuses it.
  const [resume, setResume] = useState<ResumeState>({ kind: 'idle' })
  const [own, setOwn] = useState<string | undefined>(undefined)
  const resumeFlow = useMemo(() => createResumeFlow(setResume, setOwn), [])
  useEffect(() => () => resumeFlow.dispose(), [resumeFlow])
  useEffect(() => resumeFlow.seen(session.marker), [resumeFlow, session.marker])
  const ownFocus = own === session.marker
  const panel = useRef<HTMLDivElement>(null)
  // A focus request is the user's ask to see this terminal, also when an ended one drops it. xterm takes the focus
  // without a scroll, and draws nothing while it is out of view, so the page scrolls here.
  const focusDone = useCallback(() => {
    const split = panel.current?.closest('[data-slot="flow-split"]')
    // Beside or under the flow, the whole split, with its Close button. It just moved in, so the page doesn't jump either.
    if (split) split.scrollIntoView?.({ block: 'nearest', behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' })
    else panel.current?.scrollIntoView?.({ block: 'nearest' })
    setOwn(undefined)
    if (focus) onFocusDone?.()
  }, [focus, onFocusDone])
  const noAnswer = noAnswerLine(session, now)
  return (
    <div ref={panel} // On a short canvas, the stop bar with an error is higher than the panel, so the panel scrolls.
      className={beside ? cn('flex min-h-0 min-w-0 flex-1 flex-col gap-3', ended && 'overflow-y-auto *:shrink-0') : 'grid min-w-0 gap-3 pt-4'} data-slot="terminal-panel">
      {body.kind === 'stopped' && (
        <StopBarView
          // Not the view's key: two siblings with one key leave the old bar on the page when Resume moves to a new marker.
          key={`bar:${session.marker}`}
          bar={body.bar}
          work={work()}
          archive={archive}
          target={{ repoId, marker: session.marker }}
          resuming={resumeBusy(resume, session.marker)}
          resumeError={resumeError(resume, session.marker)}
          resumeWrapper={resumeWrapper(resume, session.marker)}
          onOpenSettings={resumeFlow.openSettings}
          onResume={resumeFlow.resume}
        />
      )}
      {noAnswer !== undefined && (
        <p className="text-sm text-muted-foreground" role="status">
          {noAnswer}
        </p>
      )}
      <TerminalView key={session.marker} id={session.marker} bridge={bridge} attach={canAttach(session)} ended={ended} scrollback={session.scrollback} focus={focus || ownFocus} asks={asks} onFocusDone={focusDone} beside={beside} hold={hold} />
      {!ended && !beside && <TerminalFoot session={session} repoPath={repoPath} now={now} />}
    </div>
  )
}

/** The line under the Terminal tab's terminal: the live session's dot and word, then where `claude` runs. The stop bar has the word of an ended one. */
function TerminalFoot({ session, repoPath, now }: { session: HostedSession; repoPath: string; now: number }) {
  const view = sessionView(session, now)
  return (
    <p className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-[0.8125rem] text-muted-foreground" data-slot="term-foot">
      {view !== 'ended' && view !== 'stopped' && (
        <>
          <Status tone={view === 'waiting' ? 's-you' : 's-run'} className="shrink-0">
            {sessionWord(session, now)}
          </Status>
          <span aria-hidden="true">·</span>
        </>
      )}
      <span className="min-w-0 wrap-anywhere">
        <code className="font-mono tabular-nums">claude</code> in <code className="font-mono tabular-nums">{repoPath}</code>
      </span>
    </p>
  )
}

type StopBarViewProps = {
  bar: StopBar
  work: StopWork
  archive: ArchiveControl | undefined
  target: ResumeTarget
  resuming: boolean
  resumeError: string | undefined
  /** The lines under `resumeError`, for a run wrapper or stop command refusal. */
  resumeWrapper: WrapperError | undefined
  onOpenSettings(): void
  onResume(target: ResumeTarget): void
}

function StopBarView({ bar, work, archive, target, resuming, resumeError, resumeWrapper, onOpenSettings, onResume }: StopBarViewProps) {
  // One alert box: the error of the button pressed last.
  const [last, setLast] = useState<'resume' | 'archive'>('archive')
  const { busy, error } = barStatus({ archiving: archive?.busy === true, archiveError: archive?.error, resuming, offers: bar.resume, resumeError, last })
  return (
    <StopBarPanel
      bar={bar}
      work={work}
      {...(busy ? { busy } : {})}
      {...(error ? { error } : {})}
      {...(error !== undefined && error === resumeError && resumeWrapper ? { wrapper: resumeWrapper } : {})}
      onOpenSettings={onOpenSettings}
      onResume={() => {
        setLast('resume')
        archive?.clear()
        onResume(target)
      }}
      {...(archive
        ? {
            onArchive: () => {
              setLast('archive')
              archive.press()
            },
          }
        : {})}
    />
  )
}

/**
 * The stop bar: which work it was, why and when its session stopped, whether it is finished, and what the buttons do. Then
 * Resume (primary, when the bar offers it) and Archive (when the page has a saved run); the alert box under it. While either
 * runs, both buttons are off.
 */
export function StopBarPanel({
  bar,
  work,
  busy,
  error,
  wrapper,
  onResume,
  onArchive,
  onOpenSettings,
}: {
  bar: StopBar
  work: StopWork
  busy?: 'resume' | 'archive'
  error?: string
  /** With `error` as the title: the wrapper error's lines, and Open settings. */
  wrapper?: WrapperError
  onResume(): void
  onArchive?: () => void
  onOpenSettings?: () => void
}) {
  const off = busy !== undefined
  const cant = bar.cant !== undefined && (bar.sideload ? withFlag(bar.cant) : bar.cant)
  const does: ReactNode[] = [bar.resume ? RESUME_LINE : cant, onArchive && ARCHIVE_LINE].filter(Boolean)
  return (
    <div className="grid min-w-0 gap-3">
      <div className="grid min-w-0 gap-3 rounded-md border border-line bg-background px-4 py-3 text-sm" data-slot="stop-bar">
        <p className="min-w-0 wrap-anywhere">
          <span className="font-semibold">{work.name}</span> <span className="text-muted-foreground">· {work.about}</span>
        </p>
        <div className="grid min-w-0 gap-1 text-muted-foreground">
          {/* The word in the text color: only the dot takes the status color. */}
          <Status tone={bar.dot} className="text-sm leading-normal whitespace-normal text-foreground">
            {bar.word}
          </Status>
          <p>{bar.line}</p>
          {work.finish !== undefined && <p className="text-foreground">{work.finish}</p>}
        </div>
        {does.length > 0 && (
          <p className="text-muted-foreground">
            {does.map((line, i) => (
              <span key={i}>
                {i > 0 && ' '}
                {line}
              </span>
            ))}
          </p>
        )}
        {(bar.resume || onArchive) && (
          <div className="flex flex-wrap gap-2">
            {bar.resume && (
              <Button disabled={off} aria-busy={busy === 'resume'} onClick={onResume}>
                {busy === 'resume' ? 'Resuming…' : 'Resume'}
              </Button>
            )}
            {onArchive && (
              <Button id={BAR_ARCHIVE_ID} variant="outline" disabled={off} aria-busy={busy === 'archive'} onClick={onArchive}>
                {busy === 'archive' ? 'Archiving…' : 'Archive'}
              </Button>
            )}
          </div>
        )}
      </div>
      {error && (wrapper && onOpenSettings ? <WrapperErrorBox title={error} wrapper={wrapper} onOpenSettings={onOpenSettings} /> : <AlertMessage message={error} />)}
    </div>
  )
}

/** The line with the setting's name in mono. */
function withFlag(line: string) {
  const [before = '', after = ''] = line.split(SIDELOAD_FLAG)
  return (
    <>
      {before}
      <code className="rounded-sm bg-hover px-1 font-mono text-[0.8125rem] leading-none wrap-anywhere text-foreground">{SIDELOAD_FLAG}</code>
      {after}
    </>
  )
}

/**
 * The browser build's line under the Next step card: the session's dot, word, and one line, then "Open the desktop
 * app to use the terminal." (`note` false when the card above already says it). No button.
 */
export function TerminalNote({ session, now, note = true }: { session: HostedSession; now: number; note?: boolean }) {
  const v = browserView(session, now)
  return (
    <div data-slot="term-note" className="mt-4 grid min-w-0 gap-1 text-sm" role="status">
      <Status tone={v.dot}>{v.word}</Status>
      <p className="text-muted-foreground">{v.line}</p>
      {note && <p className="text-muted-foreground">{v.note}</p>}
    </div>
  )
}
