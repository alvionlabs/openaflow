// One archived run, read-only: what the app kept of it. Nothing here opens a log or a terminal.

import { useEffect, useRef, useState, type ReactNode } from 'react'
import { ArrowLeft } from 'lucide-react'
import type { ArchivedPage, CardFlow } from '@openaflow/model'
import { RELOAD } from '../../actions-client.ts'
import { FieldError } from '../../components/FieldError.tsx'
import { Button } from '../../components/ui/Button.tsx'
import type { CanvasHeight } from '../runs/flow/canvas-height.ts'
import { flowTone, listOf, slotsOf, stackId, workOf } from '../runs/flow/card-view.ts'
import { PanelTitle } from '../runs/flow/FlowSplit.tsx'
import { RunFlow, type Split } from '../runs/flow/RunFlow.tsx'
import { postRestore, readArchived, type ArchivedRead } from './archive-client.ts'
import { archiveHash, dateTimeOf, restoreFailure } from './archive-view.ts'

type Props = {
  id: string
  canvas: CanvasHeight
  now: number
  /** The hash of the run's own page, while the Board lists it as live. */
  live: (id: string) => string | undefined
  onOpen: (hash: string) => void
}

/** The caller keys this by `id`, so an answer for another run finds no page to change. */
export function ArchivedRunPage({ id, canvas, now, live, onOpen }: Props) {
  const [read, setRead] = useState<ArchivedRead>()
  const [tries, setTries] = useState(0)
  useEffect(() => {
    let left = false
    setRead(undefined)
    void readArchived(id).then((r) => {
      if (!left) setRead(r)
    })
    return () => {
      left = true
    }
  }, [id, tries])

  return (
    <div className="grid min-w-0 gap-6">
      <p className="text-sm">
        <a className="inline-flex items-center gap-1.5" href={archiveHash()}>
          <ArrowLeft className="size-4" aria-hidden="true" />
          Back to the Archive
        </a>
      </p>
      {read === undefined ? (
        <p className="text-muted-foreground" role="status">
          Loading the run…
        </p>
      ) : 'page' in read ? (
        <Run
          page={read.page}
          screen={read.screen}
          canvas={canvas}
          now={now}
          restore={read.page.canRestore && <Restore id={read.page.id} live={live} onOpen={onOpen} />}
        />
      ) : read.failed === 'not there' ? (
        <p className="text-muted-foreground">This run isn't in the Archive.</p>
      ) : (
        <div className="grid justify-items-start gap-3">
          <p className="text-muted-foreground" role="status">
            Couldn't load this run.
          </p>
          <Button variant="outline" onClick={() => setTries((n) => n + 1)}>
            Try again
          </Button>
        </div>
      )}
    </div>
  )
}

const sectionTitle = 'text-[0.8125rem] font-medium text-muted-foreground'

function Run({ page, screen, canvas, now, restore }: { page: ArchivedPage; screen: string | undefined; canvas: CanvasHeight; now: number; restore: ReactNode }) {
  const title = useRef<HTMLHeadingElement>(null)
  // The row that was pressed left with the list, so the focus goes to the run's name.
  useEffect(() => {
    if (document.activeElement === document.body) title.current?.focus({ preventScroll: true })
  }, [])
  const { pr, left } = page
  const finished = page.by === 'finish'
  return (
    <>
      <div className="grid min-w-0 gap-1">
        <h1 ref={title} tabIndex={-1} className="text-xl leading-tight font-semibold wrap-anywhere outline-none @sm/main:text-2xl">
          {page.name}
        </h1>
        <p className="text-[0.8125rem] wrap-anywhere text-muted-foreground">
          {page.repo} · {page.about}
        </p>
        <p className="text-[0.8125rem] text-muted-foreground">
          Started {dateTimeOf(page.startedAt, now)} · Ended {dateTimeOf(page.endedAt, now)}
        </p>
        {page.by === 'user' && <p className="text-sm">Archived by you</p>}
        {pr && (
          <p className="text-sm">
            {pr.url?.startsWith('https://') ? (
              <a href={pr.url} target="_blank" rel="noreferrer">
                PR #{pr.number}
              </a>
            ) : (
              `PR #${pr.number}`
            )}
          </p>
        )}
      </div>
      {restore}
      {left.length > 0 && (
        <section className="grid min-w-0 gap-2">
          <h2 className={sectionTitle}>Left behind</h2>
          <ul className="grid min-w-0 gap-1 text-sm wrap-anywhere">
            {left.map((line, i) => (
              <li key={i}>{line}</li>
            ))}
          </ul>
        </section>
      )}
      {page.flow && slotsOf(page.flow).length > 0 ? (
        <SavedFlow flow={page.flow} finished={finished} canvas={canvas} onLost={() => title.current?.focus()} />
      ) : (
        <p className="text-muted-foreground">No steps were saved for this run.</p>
      )}
      <section className="grid min-w-0 gap-2">
        <h2 className={sectionTitle}>Last screen</h2>
        {screen === undefined ? <p className="text-muted-foreground">There is no saved screen to show.</p> : <LastScreen text={screen} />}
      </section>
    </>
  )
}

/**
 * Restore, and what it answered. After it, the run's own page opens once the Board lists the run as live: until then, the
 * link of an archived run leads back here. This leaves with the page, so a late answer moves nobody.
 */
function Restore({ id, live, onOpen }: Pick<Props, 'id' | 'live' | 'onOpen'>) {
  const [state, setState] = useState<'idle' | 'posting' | 'restored' | { failed: string }>('idle')
  // A second press while the first runs does nothing, also before the next render.
  const busy = useRef(false)
  const href = state === 'restored' ? live(id) : undefined
  useEffect(() => {
    if (href !== undefined) onOpen(href)
  }, [href])
  const press = async () => {
    if (busy.current) return
    busy.current = true
    setState('posting')
    const reply = await postRestore(id)
    if (reply.ok) return setState('restored')
    busy.current = false
    setState({ failed: reply.message === RELOAD ? RELOAD : restoreFailure(reply.message) })
  }
  const waits = state === 'posting' || state === 'restored'
  return (
    <div className="grid min-w-0 justify-items-start gap-2">
      {/* `aria-disabled`, so the button keeps the focus. */}
      <Button variant="outline" className="aria-disabled:opacity-50" aria-disabled={waits || undefined} onClick={() => void press()}>
        Restore
      </Button>
      {waits && (
        <p className="text-sm text-muted-foreground" role="status">
          {state === 'posting' ? 'Restoring…' : 'Restored. It opens when it shows in the sidebar.'}
        </p>
      )}
      {typeof state === 'object' && <FieldError>{state.failed}</FieldError>}
    </div>
  )
}

/** The saved cards. A stack opens its list, and nothing else opens. */
function SavedFlow({ flow, finished, canvas, onLost }: { flow: CardFlow; finished: boolean; canvas: CanvasHeight; onLost: () => void }) {
  // `ask` is new on each press, so the list takes the focus again. The slot stays while the panel closes.
  const [list, setList] = useState<{ slot: string; open: boolean; ask: object }>()
  // No card carries what a press would open.
  const quiet: CardFlow = { ...flow, slots: flow.slots.map((s) => ({ ...s, cards: s.cards.map(({ log: _log, terminal: _terminal, ...card }) => card) })) }
  const cards = list ? listOf(flow, list.slot) : []
  const close = () => setList((l) => l && { ...l, open: false })
  const split: Split = {
    open: list?.open === true,
    hasTerminal: false,
    ask: list?.ask,
    title: list && (
      <PanelTitle takesFocus count={cards.length}>
        {cards[0]?.label}
      </PanelTitle>
    ),
    closeLabel: 'Close the list',
    panel: list
      ? () => (
          <ol aria-label="Steps in this stack" className="max-h-88 min-h-0 min-w-0 divide-y overflow-auto rounded-md border bg-card px-3 @3xl/main:max-h-none">
            {cards.map((card) => {
              const { text, time } = workOf(card)
              return (
                <li key={card.key} className="flex min-w-0 items-baseline justify-between gap-3 py-2 text-sm">
                  <span className="min-w-0 wrap-anywhere">{text}</span>
                  {time && <span className="shrink-0 font-mono text-xs text-muted-foreground tabular-nums">{time}</span>}
                </li>
              )
            })}
          </ol>
        )
      : undefined,
    card: list?.open ? stackId(list.slot) : undefined,
    closes: (at) => at.kind === 'list' && at.slot === list?.slot,
    onOpen: (at) => {
      if (at.kind === 'list') setList({ slot: at.slot, open: true, ask: {} })
    },
    onClose: close,
    onLeave: onLost,
  }
  return <RunFlow flow={quiet} canvas={canvas} split={split} tone={finished ? flowTone('finished') : undefined} status={finished ? { cls: 's-ok', label: 'finished' } : undefined} />
}

/** The terminal's last screen as text, scrolled to its end, where the session stopped. */
function LastScreen({ text }: { text: string }) {
  const pre = useRef<HTMLPreElement>(null)
  useEffect(() => {
    const el = pre.current
    if (el) el.scrollTop = el.scrollHeight
  }, [text])
  return (
    <pre
      ref={pre}
      // A long screen scrolls by keys too.
      tabIndex={0}
      aria-label="Last terminal screen"
      className="max-h-120 min-w-0 overflow-auto rounded-md border bg-card px-4 py-3 font-mono text-[0.8125rem] leading-[1.2] wrap-anywhere whitespace-pre-wrap text-foreground"
    >
      {text}
    </pre>
  )
}
