import { describe, expect, it } from 'vitest'
import { buildRepoModel, listRuns, type BoardRepo, type RunSummary } from '@openaflow/model'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { loadFixture, withAppRuns } from '@openaflow/model/testing'
import { elementsIn } from '../../../../test/markup.ts'
import { FilesTab } from './FilesTab.tsx'

// chess-web as in next-step.test.ts: plan sparring-ladder, with its plan and sprint docs.
const NOW = Date.UTC(2026, 9, 20, 12)
const PLAN = 'sparring-ladder'

type Files = Record<string, string>
type Edit = (files: Files) => void

function chess(edits: Edit[] = [], extra: Partial<BoardRepo> = {}): BoardRepo {
  const files = loadFixture('chess-web')
  for (const e of edits) e(files)
  return withAppRuns({ id: 'chess', name: 'chess-web', path: '/c', source: 'registered', model: buildRepoModel(files), agents: [], prs: [], claims: [], ...extra })
}
const runOf = (repo: BoardRepo, plan: string | undefined = PLAN): RunSummary => {
  const r = listRuns({ generatedAt: NOW, gh: 'ok', repos: [repo] }, NOW).find((x) => x.plan === plan)
  if (!r) throw new Error(`no run ${plan}`)
  return r
}

describe('files tab panel', () => {
  it('lists links under headings, or says there are no files', () => {
    const repo = chess([(f) => void (f['pod-docs/reports/sparring-ladder.html'] = '<p>done</p>')])
    const html = renderToStaticMarkup(createElement(FilesTab, { repo, run: runOf(repo) }))
    // Each group is named by its heading.
    const report = elementsIn(html, 'section')[0]!
    const [head] = elementsIn(report.html, 'h3')
    expect(head!.text).toBe('Report')
    expect(report.attrs['aria-labelledby']).toBe(head!.attrs['id'])
    expect(elementsIn(report.html, 'a').map((a) => [a.attrs['href'], a.text])).toEqual([['#/chess/sparring-ladder/file/reports%2Fsparring-ladder.html', 'sparring-ladder.html pod-docs/reports/sparring-ladder.html']])
    expect(html).not.toContain('No files yet.')

    // A plan with no files listed (the server sent no `stateFiles`) says so.
    const bare = chess([], { model: { ...chess().model, stateFiles: [] } })
    const empty = renderToStaticMarkup(createElement(FilesTab, { repo: bare, run: runOf(bare) }))
    expect(empty).toContain('No files yet.')
    expect(elementsIn(empty, 'a')).toEqual([])
  })
})
