import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { BoardRepo, RunSummary } from '@openaflow/model'
import { terminalBridge } from '../../../desktop-bridge.ts'
import { requestTab } from '../../../open-tab.ts'
import { ChevronDown, ChevronRight } from 'lucide-react'
import { cn } from '../../../components/ui/cn.ts'
import { InlinePanelActions } from '../../../components/InlinePanelActions.tsx'
import { Status } from '../../../components/Status.tsx'
import { Button } from '../../../components/ui/Button.tsx'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '../../../components/ui/Collapsible.tsx'
import { AnswerForm } from './AnswerForm.tsx'
import { INITIAL, createAnswerFlow, type AnswerState } from './answer-flow.ts'
import { MergeConfirm, mergeButtonId, useMergeFlow } from '../repo-actions/MergeConfirm.tsx'
import { codeParts, hostedRow, type NextItem } from '../flow/next-step.ts'
import { answerNote, type WaitingRow } from './queue-view.ts'
import { ReplyPanel } from './ReplyPanel.tsx'
import { INITIAL_RESOLVE, createResolveFlow, resolveAnchor, triageTarget, type ResolveState } from './resolve-flow.ts'
import { TriageButton, TriageError, TriageLine } from './Triage.tsx'
import {
  NOTHING_ELSE,
  answerAnchor,
  groupOpen,
  keepOpen,
  kindChip,
  mergeAnchor,
  moreLabel,
  replyGhost,
  replySeen,
  rowMeta,
  toggleGroup,
  toggleOpen,
  waitGroups,
  wouldClamp,
  type ReplySeen,
} from './waiting-tab.ts'

/** A row of the tab. Its line spans the column; its text sits 16 px in, as the tab labels and the group headings do. */
const rowClass = 'grid min-w-0 gap-3 border-b p-4 text-sm last:border-b-0'
const detailClass = 'max-w-[72ch] wrap-anywhere text-muted-foreground'

type Props = { repo: BoardRepo; run: RunSummary; items: NextItem[] }

/** Whether a text is, or while open would be, cut: its full height against two lines. `ref` goes on the element that shows it. */
function useClamped(text: string): [clamped: boolean, ref: (el: HTMLElement | null) => (() => void) | undefined] {
  const [clamped, setClamped] = useState(false)
  // Measured on each element that takes the ref, on a new text, and again on each resize.
  const ref = useCallback(
    (el: HTMLElement | null) => {
      if (!el) return
      const measure = () => setClamped(wouldClamp(el.scrollHeight, parseFloat(getComputedStyle(el).lineHeight)))
      measure()
      const watch = new ResizeObserver(measure)
      watch.observe(el)
      return () => watch.disconnect()
    },
    [text],
  )
  return [clamped, ref]
}

/**
 * An entry's text behind one trigger. Closed, the trigger holds the meta line, the text cut to two lines, and `Show more`
 * when it is cut. Open, it holds the meta line and `Show less`, and the panel holds the whole text: the text shows once.
 */
function EntryToggle({ row, open, onToggle }: { row: WaitingRow; open: boolean; onToggle: () => void }) {
  const [clamped, textRef] = useClamped(row.text)
  const more = moreLabel(open, clamped)
  return (
    <Collapsible className="grid min-w-0 gap-1" open={open} onOpenChange={onToggle}>
      <CollapsibleTrigger className="group/entry grid w-full min-w-0 cursor-pointer gap-1 rounded-sm text-left">
        {/* The kind's dot and word lead the meta line: `decision · engineer → human · 2026-10-30`. */}
        <span className="flex flex-wrap items-center gap-x-3 font-mono text-xs/normal wrap-anywhere text-muted-foreground">
          <span>
            <KindTag row={row} />
            {rowMeta(row) && ` · ${rowMeta(row)}`}
          </span>
          {/* No higher than the meta line, so the text stays in its place as the row opens. */}
          {open && more && <MoreWord word={more} className="leading-none" />}
        </span>
        {!open && (
          <span ref={textRef} className="line-clamp-2 max-w-[72ch] leading-normal wrap-anywhere" data-slot="wait-body" data-clamp="">
            {row.text}
          </span>
        )}
        {!open && more && <MoreWord word={more} />}
      </CollapsibleTrigger>
      <CollapsibleContent>
        <p ref={textRef} className="max-w-[72ch] leading-normal wrap-anywhere" data-slot="wait-body">
          {row.text}
        </p>
      </CollapsibleContent>
    </Collapsible>
  )
}

/** `Show more` or `Show less`, with its chevron: part of the entry's trigger, so one control. */
function MoreWord({ word, className }: { word: string; className?: string }) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 justify-self-start font-sans text-sm font-medium text-muted-foreground group-hover/entry:text-foreground @max-sm/main:min-h-11',
        className,
      )}
    >
      {word}
      <ChevronDown className="size-4 shrink-0 group-aria-expanded/entry:rotate-180" />
    </span>
  )
}

/** Text with its backticked parts as code. */
function CodeText({ text }: { text: string }) {
  return (
    <>
      {codeParts(text).map((p, i) =>
        p.code ? (
          <code key={i} className="font-mono">
            {p.text}
          </code>
        ) : (
          <span key={i}>{p.text}</span>
        ),
      )}
    </>
  )
}

function KindTag({ row }: { row: WaitingRow }) {
  const k = kindChip(row)
  // `still`: a kind is not a live state, so the blue dot of a decision doesn't breathe.
  return (
    <Status tone={k.cls} still className="font-mono text-xs">
      {k.label}
    </Status>
  )
}

/**
 * The Waiting tab: everything else that waits on you, each row with its one action at its right end (under
 * it in a narrow column). The urgent rows first, then the pending entries grouped by kind, Someday closed.
 */
export function WaitingTab({ repo, run, items }: Props) {
  const [open, setOpen] = useState<ReadonlySet<string>>(() => new Set())
  const [answer, setAnswer] = useState<AnswerState>(INITIAL)
  const flow = useMemo(() => createAnswerFlow(setAnswer), [])
  const [merge, mergeFlow] = useMergeFlow()
  const [resolve, setResolve] = useState<ResolveState>(INITIAL_RESOLVE)
  const resolveFlow = useMemo(() => createResolveFlow(setResolve), [])
  const answerButtons = useRef(new Map<string, HTMLButtonElement>())
  // The desktop app's terminal bridge is there or not for the page's life; the browser build has none.
  const [terminals] = useState(() => terminalBridge() !== undefined)
  const [lastReply, setLastReply] = useState<ReplySeen | undefined>()
  // Groups whose open state differs from their start (Someday starts closed), kept by key like the rows.
  const [flipped, setFlipped] = useState<ReadonlySet<string>>(() => new Set())

  const keys = items.map((i) => i.key)
  const keyList = keys.join('\n')
  // An item that leaves takes its open state with it, so it comes back closed.
  useEffect(() => setOpen((o) => keepOpen(o, keys)), [keyList])
  const groups = waitGroups(items)
  const groupKeys = groups.map((g) => g.key)
  const groupList = groupKeys.join('\n')
  // A group that leaves takes its state with it, so Someday comes back closed.
  useEffect(() => setFlipped((f) => keepOpen(f, groupKeys)), [groupList])
  // The reply row stays mounted after the Board drops it, so a Continue or Go result isn't lost.
  const seen = replySeen(items)
  useEffect(() => {
    if (seen) setLastReply(seen)
  }, [seen?.key, seen?.target.repoId, seen?.target.run])
  const ghost = replyGhost(items, lastReply)

  const answerAt = answerAnchor(answer, items, repo.id)
  const mergeAt = mergeAnchor(merge, items, repo.id)
  const resolveAt = resolveAnchor(
    resolve,
    items.flatMap((i) => (i.entry ? [{ key: i.key, line: i.entry.line }] : [])),
    repo.id,
  )
  const answerLine = answer.kind === 'idle' ? undefined : answer.target.line
  // Focus goes back to the entry's Answer button when the form closes, if it's still there.
  useEffect(() => {
    if (answerLine === undefined) return
    return () => answerButtons.current.get(answerLine)?.focus()
  }, [answerLine])

  // One queue write at a time: Answer, Close and Keep wait for each other.
  const saving = answer.kind === 'saving' || resolve.kind === 'saving'
  const merging = merge.kind === 'merging'
  const form = <AnswerForm state={answer} flow={flow} note={answerNote(run)} />
  const confirm = merge.kind === 'idle' ? null : <MergeConfirm state={merge} flow={mergeFlow} label={`PR #${merge.target.number}`} />
  const shown = keepOpen(open, keys)
  const shownGroups = keepOpen(flipped, groupKeys)
  const anchors = [answerAt, mergeAt, resolveAt]
  const resolveError = <TriageError state={resolve} flow={resolveFlow} />

  const row = (item: NextItem): ReactNode => {
    const e = item.entry
    const a = item.action
    const isOpen = shown.has(item.key)
    // Close or Keep sits beside Answer, only on an entry you can answer.
    const triage = a.kind === 'answer' ? triageTarget(e, repo.id) : undefined
    // A hosted reply or a waiting card: Open terminal (the desktop note in the browser), never Copy or Run it yourself.
    const hosted = hostedRow(item, terminals)
    return (
      <li key={item.key} className={rowClass} data-slot="wait-row">
        {/* The entry and its action: side by side with the action centered, or the action under it in a narrow column. */}
        <div className="grid min-w-0 gap-x-4 gap-y-3 @lg/main:grid-cols-[minmax(0,1fr)_auto]">
          <div className="grid min-w-0 content-start gap-3">
            {e ? (
              <EntryToggle row={e} open={isOpen} onToggle={() => setOpen((o) => toggleOpen(o, item.key, keys))} />
            ) : (
              <div className="grid min-w-0 gap-1">
                <span className="max-w-[72ch] font-medium wrap-anywhere">{item.title}</span>
                {(hosted?.detail ?? item.detail) && (
                  <span className={detailClass}>
                    <CodeText text={(hosted?.detail ?? item.detail)!} />
                  </span>
                )}
              </div>
            )}
            {e && <TriageLine row={e} />}
          </div>
          {a.kind === 'answer' && answerAt !== item.key && (
            <InlinePanelActions className="self-center">
              <Button
                ref={(el) => {
                  if (el) answerButtons.current.set(a.line, el)
                  else answerButtons.current.delete(a.line)
                }}
                variant="outline"
                size="sm"
                disabled={saving}
                onClick={() => flow.open({ repoId: a.repoId, line: a.line })}
              >
                Answer
              </Button>
              {triage && <TriageButton target={triage} state={resolve} flow={resolveFlow} busy={saving} size="sm" />}
            </InlinePanelActions>
          )}
          {a.kind === 'merge' && (
            <InlinePanelActions className="self-center">
              <Button
                id={mergeButtonId(a.number)}
                variant="outline"
                size="sm"
                aria-expanded={mergeAt === item.key}
                disabled={merging}
                onClick={() => mergeFlow.open({ repoId: a.repoId, number: a.number })}
              >
                Merge
              </Button>
            </InlinePanelActions>
          )}
          {hosted?.openTerminal && (
            <InlinePanelActions className="self-center">
              <Button variant="outline" size="sm" onClick={() => requestTab('terminal')}>
                Open terminal
              </Button>
            </InlinePanelActions>
          )}
        </div>
        {e?.yourAnswer && (
          <p className="max-w-[72ch] wrap-anywhere">
            <span>{e.yourAnswer}</span> <span className="text-[0.8125rem] text-muted-foreground">{e.waiting}</span>
          </p>
        )}
        {hosted?.note && <p className={detailClass}>{hosted.note}</p>}
        {a.kind === 'reply' && !hosted && <ReplyPanel key="reply-panel" view={a.panel} target={a.panel.target} framed={false} />}
        {answerAt === item.key && form}
        {mergeAt === item.key && confirm}
        {resolveAt === item.key && resolveError}
      </li>
    )
  }

  const top = groups.find((g) => g.label === undefined)
  const kinds = groups.filter((g) => g.label !== undefined)

  return (
    <div className="grid min-w-0 gap-6 pt-4">
      {items.length === 0 && <p className="px-4 text-sm text-muted-foreground">{NOTHING_ELSE}</p>}
      {(top || ghost) && (
        <ul className="min-w-0">
          {[
            ...(top?.items ?? []).map(row),
            // One array with the rows: the ghost keeps the reply row's key, so React keeps its panel and the result in it.
            ghost && (
              <li key={ghost.key} className={cn(rowClass, 'empty:hidden')} data-slot="wait-row">
                <ReplyPanel key="reply-panel" view={undefined} target={ghost.target} framed={false} />
              </li>
            ),
          ]}
        </ul>
      )}
      {kinds.map((g) => {
        const isOpen = groupOpen(g, shownGroups, anchors)
        const Chevron = isOpen ? ChevronDown : ChevronRight
        return (
          <Collapsible
            key={g.key}
            render={<section />}
            className="grid min-w-0"
            aria-label={g.label}
            open={isOpen}
            onOpenChange={() => setFlipped((f) => toggleGroup(f, g, groupKeys, anchors))}
          >
            <h3 className="flex px-4 text-[0.8125rem] leading-tight font-medium tracking-normal">
              {/* -ms-1: the chevron's ink starts about 4 px into its box, so it lines up with the rows' text. */}
              <CollapsibleTrigger className="group/heading -ms-1 inline-flex cursor-pointer items-center gap-1 rounded-sm py-1 pe-1 @max-sm/main:min-h-11">
                <Chevron className="size-4 shrink-0 text-muted-foreground group-hover/heading:text-foreground" />
                <span>{g.label}</span>
                <span className="ms-1 font-mono text-xs font-normal text-muted-foreground">{g.items.length}</span>
              </CollapsibleTrigger>
            </h3>
            <CollapsibleContent>
              <ul className="min-w-0">{g.items.map(row)}</ul>
            </CollapsibleContent>
          </Collapsible>
        )
      })}
      {answerAt === 'end' && form}
      {mergeAt === 'end' && confirm}
      {resolveAt === 'end' && resolveError}
    </div>
  )
}
