import { Fragment, useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import { runSessions, shownSession, type BoardRepo, type RunSummary } from '@openaflow/model'
import { Card } from '../../../components/Card.tsx'
import { Eyebrow } from '../../../components/Eyebrow.tsx'
import { InlinePanelActions } from '../../../components/InlinePanelActions.tsx'
import { Status } from '../../../components/Status.tsx'
import { StopList } from '../../../components/StopList.tsx'
import { terminalBridge } from '../../../desktop-bridge.ts'
import { FileText, Plus, TriangleAlert } from 'lucide-react'
import { Button, buttonVariants } from '../../../components/ui/Button.tsx'
import { cn } from '../../../components/ui/cn.ts'
import { AnswerForm } from '../waiting/AnswerForm.tsx'
import { INITIAL, createAnswerFlow, formView, type AnswerState } from '../waiting/answer-flow.ts'
import { MergeConfirm, mergeButtonId, useMergeFlow } from '../repo-actions/MergeConfirm.tsx'
import { cardButtons, cardTerminal, codeParts, terminalOf, type NextItem } from './next-step.ts'
import { TYPE_UNKNOWN, TYPED } from '../sessions/new-session-flow.ts'
import { answerNote } from '../waiting/queue-view.ts'
import { ReplyPanel } from '../waiting/ReplyPanel.tsx'
import { INITIAL_RESOLVE, createResolveFlow, triageTarget, type ResolveState } from '../waiting/resolve-flow.ts'
import { stepView } from '../repo-actions/resume-flow.ts'
import type { StepControl } from '../repo-actions/use-step-flow.ts'
import { NextStepButton, NextStepMessage } from './NextStepButton.tsx'
import { EMPTY_LOG, cardDetail, cardPanel, focusAfterMerge, logMerged, logRunState, logSent, PRIMARY_MARK, stopView, type StopLog } from './stop-log.ts'
import { TriageButton, TriageError, TriageLine } from '../waiting/Triage.tsx'
import { nextStatus } from '../runs-view.ts'

/** `control`: the run's step button, which the screen holds for this card and the Waiting tab. `openTerminal`: opens the Terminal tab on an item's session. */
type Props = { repo: BoardRepo; run: RunSummary; card: NextItem; control?: StepControl | undefined; openTerminal?: ((marker: string) => void) | undefined }

/** The muted lines under the title. */
const detailClass = 'mt-2 max-w-[72ch] text-sm leading-normal wrap-anywhere text-muted-foreground'

/**
 * The Next step card: its label, status, title, detail and one action. Answer and Merge open their
 * panel in place under the card, with the card's own flows, so a result stays after the Board moves
 * the item on. A stopped run's step is its main button, with Open terminal after it. A merged merge closes in place and
 * shows with a sent word in the "what happened" list under the title (stop-log.ts). Key it per run, so a run switch starts a new list.
 */
export function NextStepCard({ repo, run, card, control, openTerminal }: Props) {
  const [answer, setAnswer] = useState<AnswerState>(INITIAL)
  const answerFlow = useMemo(() => createAnswerFlow(setAnswer), [])
  const [log, setLog] = useState<StopLog>(EMPTY_LOG)
  const onMerged = useCallback((number: number, at: number) => setLog((l) => logMerged(l, number, at)), [])
  const [merge, mergeFlow] = useMergeFlow(onMerged)
  const [resolve, setResolve] = useState<ResolveState>(INITIAL_RESOLVE)
  const resolveFlow = useMemo(() => createResolveFlow(setResolve), [])
  const answerButton = useRef<HTMLButtonElement>(null)
  const cardRef = useRef<HTMLElement>(null)
  const titleId = useId()
  // The desktop app's terminal bridge is there or not for the page's life.
  const [terminals] = useState(() => terminalBridge() !== undefined)

  // The first Board out of running starts a new stop.
  useEffect(() => setLog((l) => logRunState(l, run.state)), [run.state])
  // A word sent before this card came (a stop ago, on the way back from the wave board) isn't this list's.
  const sent = control?.sent
  const lastSent = useRef(sent)
  useEffect(() => {
    if (sent === undefined || sent === lastSent.current) return
    lastSent.current = sent
    setLog((l) => logSent(l, sent))
  }, [sent])

  const answerLine = answer.kind === 'idle' ? undefined : answer.target.line
  const quote = formView(answer)?.entry
  // Focus goes back to the card's Answer button when the form closes, if it's still there.
  useEffect(() => {
    if (answerLine === undefined) return
    return () => answerButton.current?.focus()
  }, [answerLine])

  const a = card.action
  const status = nextStatus(card.status)
  // The start card has a button: it is an action card, drawn solid, not the calm Nothing to do.
  const calm = card.tier === 'nothing' && a.kind === 'none'
  // One queue write at a time: Answer, Close and Keep wait for each other.
  const saving = answer.kind === 'saving' || resolve.kind === 'saving'
  const triage = a.kind === 'answer' ? triageTarget(card.entry, repo.id) : undefined
  const term = cardTerminal(card, terminals)
  const step = term.step
  const stops = stopView(log, card, step !== undefined && control !== undefined && stepView(control.state, step).disabled)
  // A reply for another terminal draws its panel. Its rows each say why, so its detail would only repeat the first one.
  const terminal = terminalOf(card)
  const panel = terminal === undefined ? cardPanel(log, card) : undefined
  const detail = cardDetail(log, term.detail) ?? (panel ? undefined : card.detail)
  // The line to type yourself, while the card's session (else the row's) is open and not yet prompted (new-session-flow.ts).
  const shown = shownSession(runSessions(repo, run, Date.now()), terminal)
  const typeLine = shown && TYPED.line(shown)
  // Merge hides while the card still names a PR the list shows merged: the Board hasn't caught up.
  const buttons = cardButtons(card, terminals).filter((b) => b.kind !== 'merge' || !stops.hideMerge)
  const acts = buttons.length > 0 && (
    <InlinePanelActions className="mt-6 @max-sm/main:mt-4">
      {buttons.map((b) => {
        const mark = b.primary ? { [PRIMARY_MARK]: '' } : {}
        const look = { variant: b.primary ? ('default' as const) : ('outline' as const) }
        if (b.kind === 'new-session' || b.kind === 'start-another') {
          return (
            <a key={b.kind} className={cn(buttonVariants(look), 'no-underline')} href={b.href}>
              <Plus data-icon="inline-start" />
              {b.kind === 'new-session' ? 'New session' : 'Start another'}
            </a>
          )
        }
        if (b.kind === 'pr') {
          return (
            <a key={b.href} className={cn(buttonVariants(look), 'no-underline')} href={b.href} target="_blank" rel="noreferrer">
              {b.number === undefined ? 'Open PR' : `Open PR #${b.number}`}
            </a>
          )
        }
        if (b.kind === 'report') {
          return (
            // cn merges the variant's border color over the base's transparent one, as `Button` does; no-underline drops the page's link underline.
            <a key="report" className={cn(buttonVariants(look), 'no-underline')} href={b.href}>
              <FileText data-icon="inline-start" />
              Open report
            </a>
          )
        }
        if (b.kind === 'answer' && a.kind === 'answer') {
          return (
            <Fragment key="answer">
              <Button
                ref={answerButton}
                {...look}
                {...mark}
                aria-expanded={answerLine === a.line}
                disabled={saving}
                onClick={() => answerFlow.open({ repoId: a.repoId, line: a.line, ...(card.entry ? { entry: card.entry.text } : {}) })}
              >
                Answer
              </Button>
              {triage && <TriageButton target={triage} state={resolve} flow={resolveFlow} busy={saving} size="md" />}
            </Fragment>
          )
        }
        if (b.kind === 'merge' && a.kind === 'merge') {
          return (
            <Button
              key="merge"
              id={mergeButtonId(a.number)}
              {...look}
              {...mark}
              aria-expanded={merge.kind !== 'idle' && merge.target.number === a.number}
              disabled={merge.kind === 'merging'}
              onClick={() => mergeFlow.open({ repoId: a.repoId, number: a.number })}
            >
              Merge
            </Button>
          )
        }
        if (b.kind === 'step') return control && <NextStepButton key="step" step={b.step} control={control} {...look} {...mark} />
        if (b.kind === 'open-terminal') {
          return (
            <Button key="terminal" {...look} {...mark} onClick={() => terminal !== undefined && openTerminal?.(terminal)}>
              Open terminal
            </Button>
          )
        }
        return null
      })}
    </InlinePanelActions>
  )
  return (
    <>
      <Card ref={cardRef} calm={calm} className="gap-0 @max-sm/main:px-5 @max-sm/main:py-4" data-slot="next-step" aria-labelledby={titleId}>
        <div className="mb-4 flex flex-wrap items-center justify-between gap-x-3 gap-y-2 @max-sm/main:mb-2">
          <Eyebrow>Next step</Eyebrow>
          <Status tone={status.cls}>{status.label}</Status>
        </div>
        {/* A queue entry's kind, as a dot and word like the Waiting rows. A kind is no live state, so its dot is still. */}
        {card.kind && (
          <p className="mb-2 text-xs leading-normal">
            <Status tone={card.kind.cls} still className="font-mono text-xs">
              {card.kind.label}
            </Status>
          </p>
        )}
        {/* tabIndex: focus lands here after a merge when the card has no primary button. */}
        <h2 id={titleId} className="max-w-[72ch] text-xl leading-tight font-semibold wrap-anywhere" data-slot="next-title" tabIndex={-1}>
          <CardTitle title={card.title} link={card.titleLink} />
        </h2>
        {detail && (
          <p className={detailClass}>
            <CodeText text={detail} />
          </p>
        )}
        {card.still && <p className={detailClass}>{card.still}</p>}
        {card.left && <p className={detailClass}>Left behind: {card.left.join(', ')}.</p>}
        {card.warnings && (
          <ul className="mt-3 grid max-w-[72ch] gap-1.5" data-slot="next-warnings">
            {card.warnings.map((w) => (
              <li key={w} className="flex gap-2 text-sm leading-normal">
                {/* 2 px down: the mark's center sits on the first line's. */}
                <TriangleAlert className="mt-0.5 size-4 shrink-0 text-needs-you" />
                <span className="min-w-0 wrap-anywhere">{w}</span>
              </li>
            ))}
          </ul>
        )}
        {typeLine && (
          <p className={detailClass}>
            {typeLine.line === undefined ? (
              TYPE_UNKNOWN
            ) : (
              <>
                Type <code className="font-mono">{typeLine.line}</code> in the terminal.
              </>
            )}
          </p>
        )}
        {a.kind === 'answer' && card.entry && <TriageLine row={card.entry} />}
        <StopList items={stops.items} className="mt-4 max-w-[72ch] @max-sm/main:mt-3" />
        {/* Open report follows a reply's panel. */}
        {panel && <ReplyPanel view={panel} framed={false} />}
        {acts}
        {step && control && (
          <div className="mt-3 empty:hidden">
            <NextStepMessage step={step} control={control} />
          </div>
        )}
        {term.note && <p className={detailClass}>{term.note}</p>}
      </Card>
      {/* The form quotes the entry it opened for, never the card's current one: the Board can move the card on. */}
      {answer.kind !== 'idle' && <AnswerForm state={answer} flow={answerFlow} note={answerNote(run)} {...(quote === undefined ? {} : { entry: quote })} />}
      {/* A failed Close or Keep stays under the card, even after the Board moves the card on. */}
      <TriageError state={resolve} flow={resolveFlow} />
      {merge.kind !== 'idle' && (
        <MergeConfirm state={merge} flow={mergeFlow} label={`PR #${merge.target.number}`} returnFocus={() => focusAfterMerge(cardRef.current, document)} />
      )}
    </>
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

/** The title, with `link.text` (the first time it appears) as a link. */
function CardTitle({ title, link }: { title: string; link: NextItem['titleLink'] }) {
  const at = link ? title.indexOf(link.text) : -1
  if (!link || at < 0) return <>{title}</>
  return (
    <>
      {title.slice(0, at)}
      <a href={link.href} target="_blank" rel="noreferrer">
        {link.text}
      </a>
      {title.slice(at + link.text.length)}
    </>
  )
}
