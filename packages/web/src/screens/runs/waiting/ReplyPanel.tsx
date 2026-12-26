import { useEffect, useRef, useState } from 'react'
import { COPIED, COPIED_MS, COPY_FAILED, copyText, type CopyResult } from '../../../copy.ts'
import { ChevronDown, ChevronRight } from 'lucide-react'
import { Eyebrow } from '../../../components/Eyebrow.tsx'
import { InlinePanel } from '../../../components/InlinePanel.tsx'
import { Button, buttonVariants } from '../../../components/ui/Button.tsx'
import { cn } from '../../../components/ui/cn.ts'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '../../../components/ui/Collapsible.tsx'
import { Input } from '../../../components/ui/Input.tsx'
import type { ReplyPanelView } from './reply-view.ts'

/** The chat to paste a reply in, under a dashed line. */
const chatClass = 'grid min-w-0 gap-2 border-t border-dashed pt-2'
const noteClass = 'text-[0.8125rem] text-muted-foreground'
/** Text and its buttons on one line, which wraps; in a narrow column they stack. */
const lineClass = 'flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 @max-sm/main:flex-col @max-sm/main:items-stretch'
/** The text of such a line: it takes the room, and wraps before its buttons do. Stacked, it is as high as its words. */
const textClass = 'min-w-0 flex-[1_1_14rem] text-[0.8125rem] wrap-anywhere @max-sm/main:flex-none'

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
 * The reply pod waits for on a run whose chat is in another terminal: each row's word with Copy, and the chat to paste it
 * in behind `Run it yourself`. The app can't send there. `framed={false}` drops the frame and the heading, for use inside a
 * card.
 */
export function ReplyPanel({ view, framed = true }: { view: ReplyPanelView; framed?: boolean }) {
  // In the Next step card the panel keeps 24 px from what is above it; in a row, the row's own gap does.
  const Box = framed ? InlinePanel : 'section'
  return (
    <Box
      data-slot="reply-panel"
      data-framed={framed ? '' : undefined}
      aria-label="Reply pod waits for"
      className={cn('max-w-190', !framed && 'grid min-w-0 gap-3', 'in-data-[slot=next-step]:mt-6')}
    >
      {framed && <Eyebrow>Reply pod waits for</Eyebrow>}
      <ul className="grid gap-2">
        {view.rows.map((r) => (
          <li key={r.key} className={lineClass}>
            <code className="rounded-sm border bg-background px-2 py-0.5 font-mono text-[0.8125rem] font-medium">{r.word}</code>
            <span className={textClass}>{r.why}</span>
            <CopyButton text={r.word} what={r.word} />
          </li>
        ))}
      </ul>
      <RunItYourself view={view} />
    </Box>
  )
}
