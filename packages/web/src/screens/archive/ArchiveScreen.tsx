import { useEffect, useRef } from 'react'
import type { ArchivedRun } from '@openaflow/model'
import { Tag } from '../../components/Tag.tsx'
import { Sign } from '../runs/flow/CardDiagram.tsx'
import type { CanvasHeight } from '../runs/flow/canvas-height.ts'
import { ArchivedRunPage } from './ArchivedRunPage.tsx'
import { postSeen } from './archive-client.ts'
import { archiveHash, byDay } from './archive-view.ts'

type Props = {
  /** The Board's Archive. Missing: the server has no run store. */
  rows: readonly ArchivedRun[] | undefined
  now: number
  /** The run of `#archive/<id>`; none shows the list. */
  runId: string | undefined
  canvas: CanvasHeight
  live: (id: string) => string | undefined
  onOpen: (hash: string) => void
}

/**
 * The Archive. It stays mounted while the user is in it, so a run keeps its `new` tag until the user leaves, though the
 * server has it as seen by then.
 */
export function ArchiveScreen({ rows, now, runId, canvas, live, onOpen }: Props) {
  // The new runs that this visit has shown and posted.
  const seen = useRef(new Set<string>())
  useEffect(() => {
    if (runId !== undefined) return
    const ids = (rows ?? []).filter((r) => r.isNew && !seen.current.has(r.id)).map((r) => r.id)
    if (ids.length === 0) return
    for (const id of ids) seen.current.add(id)
    void postSeen(ids)
  }, [rows, runId])

  if (runId !== undefined) return <ArchivedRunPage key={runId} id={runId} canvas={canvas} now={now} live={live} onOpen={onOpen} />
  return (
    <div className="grid min-w-0 gap-6">
      <h1 className="text-lg leading-tight font-medium tracking-normal">Archive</h1>
      {rows === undefined ? (
        <p className="text-muted-foreground">The Archive can't be read right now.</p>
      ) : rows.length === 0 ? (
        <p className="text-muted-foreground">Nothing is in the Archive yet.</p>
      ) : (
        byDay(rows, now).map((day) => (
          <section key={day.label} className="grid min-w-0 gap-2">
            <h2 className="text-[0.8125rem] font-medium text-muted-foreground">{day.label}</h2>
            <ul className="min-w-0 divide-y overflow-hidden rounded-lg border bg-card">
              {day.rows.map((r) => (
                <Row key={r.id} row={r} isNew={r.isNew === true || seen.current.has(r.id)} />
              ))}
            </ul>
          </section>
        ))
      )}
    </div>
  )
}

/** `PR #7`, or `PR #7, #8` for a run with several. */
const prNumbers = ({ pr, prs = pr ? [pr] : [] }: ArchivedRun) => (prs.length > 0 ? `PR ${prs.map((p) => `#${p.number}`).join(', ')}` : null)

function Row({ row, isNew }: { row: ArchivedRun; isNew: boolean }) {
  return (
    <li className="min-w-0">
      <a className="flex min-w-0 items-start gap-2 px-3 py-2.5 text-sm text-foreground no-underline hover:bg-hover hover:text-foreground" href={archiveHash(row.id)}>
        <Sign state={row.by === 'finish' ? 'done' : 'wait'} />
        {row.by === 'finish' && <span className="sr-only">Finished: </span>}
        <span className="grid min-w-0 flex-1 gap-0.5">
          <span className="min-w-0 wrap-anywhere">
            {row.name} {isNew && <Tag className="ml-1">new</Tag>}
          </span>
          <span className="min-w-0 text-[0.8125rem] wrap-anywhere text-muted-foreground">
            {row.repo} · {row.about}
          </span>
        </span>
        <span className="shrink-0 font-mono text-xs/5 text-muted-foreground">
          {row.by === 'user' ? 'Archived by you' : prNumbers(row)}
        </span>
      </a>
    </li>
  )
}
