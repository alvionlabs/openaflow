import { useId } from 'react'
import type { BoardRepo, RunSummary } from '@openaflow/model'
import { EMPTY, filesView } from './files-tab-view.ts'

type Props = { repo: BoardRepo; run: RunSummary }

/** The Files tab: a plan run's report, design drafts, research, and plan docs, or a task's report, each a link to the viewer. */
export function FilesTab({ repo, run }: Props) {
  const id = useId()
  const groups = filesView(repo, run)
  if (groups.length === 0) return <p data-slot="tab-empty" className="px-4 text-sm">{EMPTY}</p>
  return (
    <div data-slot="files-tab" className="grid min-w-0 gap-4 px-4 pt-4">
      {groups.map((g) => (
        <section key={g.kind} className="grid min-w-0" aria-labelledby={`${id}-${g.kind}`}>
          <h3 className="mb-1 text-[0.8125rem] font-normal text-muted-foreground" id={`${id}-${g.kind}`}>
            {g.heading}
          </h3>
          <ul className="min-w-0">
            {g.rows.map((r) => (
              <li key={r.path}>
                <a className="group grid min-w-0 gap-0.5 py-2.5 text-sm text-foreground no-underline hover:text-ring" href={r.href}>
                  <span className="font-medium wrap-anywhere group-hover:underline">{r.name}</span>
                  <span className="font-mono text-[0.8125rem] leading-[1.4] wrap-anywhere text-muted-foreground">{r.path}</span>
                </a>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  )
}
