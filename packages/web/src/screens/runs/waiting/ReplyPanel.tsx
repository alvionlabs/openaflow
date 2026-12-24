import { useEffect, useMemo, useRef, useState } from 'react'
import { COPIED, COPIED_MS, COPY_FAILED, copyText, type CopyResult } from '../../../copy.ts'
import { ChevronDown, ChevronRight } from 'lucide-react'
import { DotLine } from '../../../components/DotLine.tsx'
import { Eyebrow } from '../../../components/Eyebrow.tsx'
import { InlinePanel } from '../../../components/InlinePanel.tsx'
import { ResultLine } from '../../../components/ResultLine.tsx'
import { Button, buttonVariants } from '../../../components/ui/Button.tsx'
import { cn } from '../../../components/ui/cn.ts'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '../../../components/ui/Collapsible.tsx'
import { Input } from '../../../components/ui/Input.tsx'
import type { ReplyPanelView } from './reply-view.ts'
import type { ResumeResult } from '@openaflow/model'
import {
  RESUME_INITIAL,
  createResumeFlow,
  resumeView,
  sendLabel,
  type ResumeFlow,
  type ResumeState,
  type ResumeView,
  type ResumeWord,
  type RunTarget,
} from '../repo-actions/resume-flow.ts'

/** The chat to paste a reply in, under a dashed line. */
const chatClass = 'grid min-w-0 gap-2 border-t border-dashed pt-2'
const noteClass = 'text-[0.8125rem] text-muted-foreground'
/** Text and its buttons on one line, which wraps; in a narrow column they stack. */
const lineClass = 'flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 @max-sm/main:flex-col @max-sm/main:items-stretch'
/** The text of such a line: it takes the room, and wraps before its buttons do. Stacked, it is as high as its words. */
const textClass = 'min-w-0 flex-[1_1_14rem] text-[0.8125rem] wrap-anywhere @max-sm/main:flex-none'

/** Marks a card's primary button, so focus can find it without reading a class (NextStepCard's `cardFocusRoot`). */
export const PRIMARY_MARK = 'data-primary'

/** A quiet Copy button. `Copied` for COPIED_MS; on a failed copy, the text shown selected to copy by hand. */
function CopyButton({ text, what }: { text: string; what: string }) {
  const [result, setResult] = useState<CopyResult | undefined>()
  const fieldRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (result !== 'copied') return
    const t = setTimeout(() => setResult(undefined), COPIED_MS)
    return () => clearTimeout(t)
  }, [result])
  useEffect(() => {
    if (result === 'failed') fieldRef.current?.select()
  }, [result])

  return (
    <span className="inline-flex max-w-full min-w-0 flex-wrap items-center gap-x-2 gap-y-1 @max-sm/main:w-full">
      <Button variant="ghost" className="@max-sm/main:w-full" aria-label={`Copy ${what}`} onClick={() => void copyText(text).then(setResult)}>
        {result === 'copied' ? COPIED : 'Copy'}
      </Button>
      {result === 'copied' && (
        <span className="sr-only" role="status">
          {COPIED}
        </span>
      )}
      {result === 'failed' && (
        <span className="inline-flex max-w-full min-w-0 flex-wrap items-center gap-x-2 gap-y-1" role="alert">
          <Input ref={fieldRef} className="max-w-full min-w-0 flex-[1_1_12rem]" readOnly value={text} aria-label={what} onFocus={(e) => e.currentTarget.select()} />
          <span className={noteClass}>{COPY_FAILED}</span>
        </span>
      )}
    </span>
  )
}

/** The result of the last Continue or Go, in place: its status, chip and words, or the error, with Close. */
function ResumeOutcome({ view, flow }: { view: ResumeView; flow: ResumeFlow }) {
  if (view.status) {
    return (
      <p className={cn(noteClass, 'min-w-0')} role="status">
        {view.status}
      </p>
    )
  }
  if (!view.result && !view.error) return null
  return (
    <div className={lineClass}>
      {view.result && <ResultLine result={view.result} className={textClass} />}
      {view.error && (
        <DotLine tone="blocked" role="alert" className={textClass}>
          {view.error}
        </DotLine>
      )}
      <Button variant="ghost" onClick={() => flow.close()}>
        Close
      </Button>
    </div>
  )
}

/**
 * The chat to paste a reply in: the session line, `cd` and `claude --resume`, each with Copy; or the
 * no-session note. A folder with no safe `cd` shows as plain text, with no Copy.
 */
export function ReplyChat({ view }: { view: ReplyPanelView }) {
  const s = view.session
  if (!s) return <p className={cn(noteClass, chatClass)}>{view.noSession}</p>
  return (
    <div className={chatClass}>
      <p className={cn(noteClass, 'wrap-anywhere')}>
        Paste it in <span className="font-mono">{s.line}</span>
        {s.time && <span> · {s.time}</span>}
      </p>
      {s.cd ? (
        <div className={lineClass} data-slot="reply-cmd">
          <code className={cn(textClass, 'font-mono')}>{s.cd}</code>
          <CopyButton text={s.cd} what="cd command" />
        </div>
      ) : (
        <p className={cn(noteClass, 'wrap-anywhere')}>
          Open this folder yourself: <span className="font-mono">{s.path}</span>
        </p>
      )}
      {s.resume && (
        <div className={lineClass} data-slot="reply-cmd">
          <code className={cn(textClass, 'font-mono')}>{s.resume}</code>
          <CopyButton text={s.resume} what="resume command" />
        </div>
      )}
    </div>
  )
}

/** `Run it yourself`: a closed disclosure over the chat to paste the reply in. */
function RunItYourself({ view }: { view: ReplyPanelView }) {
  const [open, setOpen] = useState(false)
  return (
    <Collapsible className="grid min-w-0 justify-items-start gap-2" open={open} onOpenChange={setOpen}>
      <CollapsibleTrigger className={buttonVariants({ variant: 'ghost', size: 'sm' })}>
        Run it yourself
        {open ? <ChevronDown data-icon="inline-end" /> : <ChevronRight data-icon="inline-end" />}
      </CollapsibleTrigger>
      <CollapsibleContent className="min-w-0 justify-self-stretch">
        <ReplyChat view={view} />
      </CollapsibleContent>
    </Collapsible>
  )
}

/**
 * The reply pod waits for on the selected run, and the chat to paste it in. A row the board may
 * send, on a run with a session the runner accepts, gets Continue or Go beside its Copy; it sends
 * only on a press. Every row keeps Copy. The last send's result stays
 * after the Board drops the reply, until you close it. The chat to paste it in sits behind
 * `Run it yourself`. `framed={false}` drops the frame and the heading, for use inside a card.
 * `onSent` takes each result instead (the Next step card's list): a started send then shows no result here.
 */
export function ReplyPanel({
  view,
  target,
  framed = true,
  onSent,
}: {
  view: ReplyPanelView | undefined
  target: RunTarget
  framed?: boolean
  onSent?: (word: ResumeWord, at: number, result: ResumeResult) => void
}) {
  const [state, setState] = useState<ResumeState>(RESUME_INITIAL)
  // Read at the reply, so the flow made once per run calls the latest one.
  const sent = useRef(onSent)
  useEffect(() => {
    sent.current = onSent
  })
  const hooked = onSent !== undefined
  const flow = useMemo(
    () => createResumeFlow(target, setState, undefined, hooked ? { onSent: (w, at, r) => sent.current?.(w, at, r) } : {}),
    [target.repoId, target.run, hooked],
  )
  const resume = resumeView(state, view?.session?.resume)
  const outcome = <ResumeOutcome view={resume} flow={flow} />
  // In the Next step card the panel keeps 24 px from what is above it; in a row, the row's own gap does.
  const Box = framed ? InlinePanel : 'section'
  const box = {
    'data-slot': 'reply-panel',
    'data-framed': framed ? '' : undefined,
    'aria-label': 'Reply pod waits for',
    className: cn('max-w-190', !framed && 'grid min-w-0 gap-3', 'in-data-[slot=next-step]:mt-6'),
  }
  if (!view) {
    return resume.word ? (
      <Box {...box}>
        {outcome}
      </Box>
    ) : null
  }
  const shownUnderRow = view.rows.some((r) => r.send !== undefined && r.send === resume.word)
  return (
    <Box {...box}>
      {framed && <Eyebrow>Reply pod waits for</Eyebrow>}
      <ul className="grid gap-2">
        {view.rows.map((r) => (
          <li key={r.key} className="grid min-w-0 gap-1">
            <div className={lineClass}>
              <code className="rounded-sm border bg-background px-2 py-0.5 font-mono text-[0.8125rem] font-medium">{r.word}</code>
              <span className={textClass}>{r.why}</span>
              <span className={cn(lineClass, 'inline-flex max-w-full')}>
                <CopyButton text={r.word} what={r.word} />
                {r.send && (
                  <Button {...{ [PRIMARY_MARK]: '' }} disabled={resume.busy} onClick={() => flow.press(r.send!)}>
                    {sendLabel(resume, r.send)}
                  </Button>
                )}
              </span>
            </div>
            {r.send !== undefined && r.send === resume.word && outcome}
          </li>
        ))}
      </ul>
      {!shownUnderRow && outcome}
      <RunItYourself view={view} />
    </Box>
  )
}

