import { useId } from 'react'
import type { BoardRepo, RunSummary } from '@openaflow/model'
import { EMPTY, filesView } from './files-tab-view.ts'
import '../tabs.css'
import './files-tab.css'

type Props = { repo: BoardRepo; run: RunSummary }

/** The Files tab: the plan run's report, design drafts, research, and plan docs, each a link to the viewer. */
export function FilesTab({ repo, run }: Props) {
  const id = useId()
  const groups = filesView(repo, run)
  if (groups.length === 0) return <p className="tab-empty files-tab">{EMPTY}</p>
  return (
    <div className="tab-panel files-tab">
      {groups.map((g) => (
        <section key={g.kind} className="files-group" aria-labelledby={`${id}-${g.kind}`}>
          <h3 className="files-head" id={`${id}-${g.kind}`}>
            {g.heading}
          </h3>
          <ul className="files-list">
            {g.rows.map((r) => (
              <li key={r.path}>
                <a className="files-row" href={r.href}>
                  <span className="files-name">{r.name}</span>
                  <span className="files-path">{r.path}</span>
                </a>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  )
}
