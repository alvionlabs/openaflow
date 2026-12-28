// The Terminal tab's panel (sprint terminal-tab T1, session-life W2, draft sections 1 and 3): the row's shown session
// as a live terminal, or the stop bar (dot, word, one muted line, Resume and Dismiss) over its faded last screen. Also
// the browser build's note in place of the tab. Glue: the rules are in terminal-tab.ts, dismiss-flow.ts, and
// resume-session-flow.ts.

import { sessionView, sessionWord, type HostedSession } from '@openaflow/model'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Button } from '../../../components/ui/Button.tsx'
import { cn } from '../../../components/ui/cn.ts'
import { AlertMessage } from '../../../components/AlertMessage.tsx'
import { Status } from '../../../components/Status.tsx'
import type { WrapperError } from '../sessions/new-session-flow.ts'
import { WrapperErrorBox } from '../sessions/WrapperErrorBox.tsx'
import type { TerminalBridge } from '../../../desktop-bridge.ts'
import { barStatus, createDismissFlow, type DismissState } from '../sessions/dismiss-flow.ts'
import { createResumeFlow, resumeBusy, resumeError, resumeWrapper, type ResumeState, type ResumeTarget } from '../sessions/resume-session-flow.ts'
import { browserView, canAttach, SIDELOAD_FLAG, terminalBody, type StopBar } from './terminal-tab.ts'
import { TerminalView } from './TerminalView.tsx'

type Props = {
  repoId: string
  repoPath: string
  session: HostedSession
  now: number
  bridge: TerminalBridge | undefined
  /**
   * After a dismissal (or a session already gone): the stop bar leaves, maybe already has, so the screen moves focus.
   * Called with the callback given when Dismiss was pressed, so the screen can tell the run has changed since.
   */
  onDismissed?: () => void
  /** Open terminal (or a started New session) asked for focus in the live terminal; `onFocusDone` once taken or dropped. */
  focus?: boolean
  /** Counts the asks, so a new one is taken also while `focus` is still true from the last (TerminalView.tsx). */
  asks?: number
  onFocusDone?: () => void
  /** Beside the flow, not in the tab. The line that TerminalFoot draws is then over it, in the split's own row. */
  beside?: boolean
  /** The box moves, so the terminal waits with its new size (TerminalView.tsx). */
  hold?: boolean
}

export function TerminalTab({ repoId, repoPath, session, now, bridge, onDismissed, focus = false, asks = 0, onFocusDone, beside = false, hold = false }: Props) {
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
  return (
    <div ref={panel} className={beside ? 'flex min-h-0 min-w-0 flex-1 flex-col gap-3' : 'grid min-w-0 gap-3 pt-4'} data-slot="terminal-panel">
      {body.kind === 'stopped' && (
        <StopBarView
          // Not the view's key: two siblings with one key leave the old bar on the page when Resume moves to a new marker.
          key={`bar:${session.marker}`}
          bar={body.bar}
          target={{ repoId, marker: session.marker }}
          resuming={resumeBusy(resume, session.marker)}
          resumeError={resumeError(resume, session.marker)}
          resumeWrapper={resumeWrapper(resume, session.marker)}
          onOpenSettings={resumeFlow.openSettings}
          onResume={resumeFlow.resume}
          {...(onDismissed ? { onDismissed } : {})}
        />
      )}
      <TerminalView key={session.marker} id={session.marker} bridge={bridge} attach={canAttach(session, now)} ended={ended} scrollback={session.scrollback} focus={focus || ownFocus} asks={asks} onFocusDone={focusDone} beside={beside} hold={hold} />
      {!ended && !beside && <TerminalFoot session={session} repoPath={repoPath} now={now} />}
    </div>
  )
}

/**
 * The line of a terminal: the live session's dot and word, then where `claude` runs. The stop bar has the word of an ended
 * one. `beside`: one line at every width, since a second one would resize the terminal under it.
 */
export function TerminalFoot({ session, repoPath, now, beside = false }: { session: HostedSession; repoPath: string; now: number; beside?: boolean }) {
  const view = sessionView(session, now)
  return (
    <p className={cn('flex min-w-0 items-center gap-x-3 gap-y-1 text-[0.8125rem] text-muted-foreground', !beside && 'flex-wrap')} data-slot="term-foot">
      {view !== 'ended' && view !== 'stopped' && (
        <>
          <Status tone={view === 'waiting' ? 's-you' : 's-run'} className="shrink-0">
            {sessionWord(session, now)}
          </Status>
          <span aria-hidden="true">·</span>
        </>
      )}
      <span className={cn('min-w-0', beside ? 'truncate' : 'wrap-anywhere')} title={beside ? repoPath : undefined}>
        <code className="font-mono tabular-nums">claude</code> in <code className="font-mono tabular-nums">{repoPath}</code>
      </span>
    </p>
  )
}

type StopBarViewProps = {
  bar: StopBar
  target: ResumeTarget
  resuming: boolean
  resumeError: string | undefined
  /** The lines under `resumeError`, for a run wrapper or stop command refusal. */
  resumeWrapper: WrapperError | undefined
  onOpenSettings(): void
  onResume(target: ResumeTarget): void
  onDismissed?: () => void
}

function StopBarView({ bar, target, resuming, resumeError, resumeWrapper, onOpenSettings, onResume, onDismissed }: StopBarViewProps) {
  const [state, setState] = useState<DismissState>({ kind: 'idle' })
  // The callback taken at the press: the flow outlives the bar when the new Board comes before the answer.
  const done = useRef<(() => void) | undefined>(undefined)
  const flow = useMemo(() => createDismissFlow(setState, () => done.current?.()), [])
  useEffect(() => () => flow.dispose(), [flow])
  // One alert box: the error of the button pressed last.
  const [last, setLast] = useState<'resume' | 'dismiss'>('dismiss')
  const { busy, error } = barStatus({ dismiss: state, resuming, offers: bar.resume, resumeError, last })
  return (
    <StopBarPanel
      bar={bar}
      {...(busy ? { busy } : {})}
      {...(error ? { error } : {})}
      {...(error !== undefined && error === resumeError && resumeWrapper ? { wrapper: resumeWrapper } : {})}
      onOpenSettings={onOpenSettings}
      onResume={() => {
        setLast('resume')
        onResume(target)
      }}
      onDismiss={() => {
        setLast('dismiss')
        done.current = onDismissed
        flow.dismiss(target)
      }}
    />
  )
}

/**
 * The stop bar (session-life §9): the dot, the word, one muted line, then Resume (primary, when the bar offers it) and
 * Dismiss; the alert box under it. While either runs, both buttons are off; Resume reads Resuming….
 */
export function StopBarPanel({
  bar,
  busy,
  error,
  wrapper,
  onResume,
  onDismiss,
  onOpenSettings,
}: {
  bar: StopBar
  busy?: 'resume' | 'dismiss'
  error?: string
  /** With `error` as the title: the wrapper error's lines, and Open settings. */
  wrapper?: WrapperError
  onResume(): void
  onDismiss(): void
  onOpenSettings?: () => void
}) {
  const off = busy !== undefined
  return (
    <div className="grid min-w-0 gap-3">
      <div className="flex min-w-0 items-center gap-x-4 gap-y-3 rounded-md border border-line bg-background px-4 py-3 @max-lg/main:flex-wrap" data-slot="stop-bar">
        {/* Narrow, the text takes the whole row, so the buttons wrap under it instead of squeezing it. */}
        <div className="grid min-w-0 flex-1 gap-1 @max-lg/main:basis-full">
          {/* The word in the text color, as a bold word: only the dot takes the status color. */}
          <Status tone={bar.dot} className="text-sm leading-tight whitespace-normal text-foreground">
            {bar.word}
          </Status>
          <p className="text-sm text-muted-foreground">{bar.sideload ? withFlag(bar.line) : bar.line}</p>
        </div>
        {bar.resume && (
          <Button disabled={off} aria-busy={busy === 'resume'} onClick={onResume}>
            {busy === 'resume' ? 'Resuming…' : 'Resume'}
          </Button>
        )}
        <Button variant="outline" disabled={off} aria-busy={busy === 'dismiss'} onClick={onDismiss}>
          Dismiss
        </Button>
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
