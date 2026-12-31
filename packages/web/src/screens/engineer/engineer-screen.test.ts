// @vitest-environment jsdom
import { createElement, Profiler } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { buildRepoModel, type AgentRun, type AgentTimeline, type BoardRepo } from '@openaflow/model'
import { renderDom, type Dom } from '../../../test/dom.ts'
import { EngineerView } from './EngineerView.tsx'

const NOW = Date.UTC(2026, 9, 19, 12)
const LOADING = 'Loading the timeline…'
const CANT_LOAD = "Can't load the timeline. It retries when the engineer writes again."
const NEWEST = "Can't load the newest steps. Showing the last ones read."
const LINES = ['No engineer has started on this slice yet.', 'No transcript found for this engineer.', LOADING, CANT_LOAD, 'No tool calls yet.']

const repo: BoardRepo = { id: 'r1', name: 'r', path: '/r', source: 'registered', model: buildRepoModel({}), agents: [], prs: [], claims: [] }
const agent = (lastAt: number): AgentRun => ({ id: 'a1', session: 's', type: 'pod:engineer', tokens: 0, ended: false, lastAt })

const EVENTS: AgentTimeline['events'] = [
  { at: NOW, tool: 'Read', summary: 'Read a.ts', result: 'ok' },
  { at: NOW, tool: 'Bash', summary: 'Bash: pnpm test', result: 'failed' },
  { at: NOW, tool: 'Edit', summary: 'Edit b.ts' },
]
const timeline = (over: Partial<AgentTimeline> = {}): AgentTimeline => ({ agentId: 'a1', events: EVENTS, total: EVENTS.length, tests: { testFiles: 0, runs: 0, failedRuns: 0 }, ...over })

// The server's answers, one request at a time.
let answers: ((r: Response | Error) => void)[] = []
beforeEach(() => {
  answers = []
  vi.stubGlobal('fetch', () => new Promise<Response>((resolve, reject) => answers.push((r) => (r instanceof Error ? reject(r) : resolve(r)))))
})
afterEach(() => {
  vi.unstubAllGlobals()
})
const ok = (t: AgentTimeline) => new Response(JSON.stringify(t))
const failed = () => new Response('', { status: 500 })

const view = (a?: AgentRun) => createElement(EngineerView, { repo, code: 'T1', title: 'Clock', chip: { cls: 's-run', label: 'running' }, agent: a, now: NOW })
/** The empty states' lines that show now. */
const shown = (d: Dom) => LINES.filter((l) => d.queryByText(l))
const rows = (d: Dom) => d.queryAllByRole('listitem').map((li) => li.textContent)

describe('timeline', () => {
  it('one line for each empty state', async () => {
    const none = renderDom(view())
    expect(shown(none)).toEqual([LINES[0]])
    expect(answers).toHaveLength(0)
    none.unmount()

    const cases: [() => Response | Error, string][] = [
      [() => new Response('', { status: 404 }), LINES[1]!],
      [failed, CANT_LOAD],
      [() => new Error('network down'), CANT_LOAD],
      [() => ok(timeline({ events: [], total: 0 })), LINES[4]!],
    ]
    for (const [answer, line] of cases) {
      const d = renderDom(view(agent(1)))
      expect(shown(d)).toEqual([LOADING])
      answers.at(-1)!(answer())
      await d.waitFor(() => expect(shown(d)).toEqual([line]))
      expect(d.queryByRole('status')).toBeNull()
      expect(rows(d)).toEqual([])
      d.unmount()
    }
  })

  it('a failed reload keeps the timeline', async () => {
    const d = renderDom(view(agent(1)))
    answers[0]!(ok(timeline({ total: 5 })))
    await d.waitFor(() => expect(rows(d)).toHaveLength(4))
    expect(rows(d)[0]).toBe('2 earlier steps not shown')
    expect(d.queryByRole('status')).toBeNull()
    const kept = rows(d)

    // The engineer writes again: the rows stay while the next load runs, and after it fails.
    d.rerender(view(agent(2)))
    expect(answers).toHaveLength(2)
    expect(rows(d)).toEqual(kept)
    answers[1]!(failed())
    const line = await d.findByRole('status')
    expect(line.textContent).toBe(`stale ${NEWEST}`)
    const word = line.querySelector('[data-slot="status"]')
    expect([word?.textContent, word?.getAttribute('data-tone')]).toEqual(['stale', 's-you'])
    expect(rows(d)).toEqual(kept)
    expect(shown(d)).toEqual([])

    // The next good load takes the line away.
    d.rerender(view(agent(3)))
    answers[2]!(ok(timeline()))
    await d.waitFor(() => expect(rows(d)).toHaveLength(3))
    expect(d.queryByRole('status')).toBeNull()
  })

  it('drops a late answer for another engineer, and never shows the rows of the first, not for one frame', async () => {
    // What each commit put on the page.
    let commits: number[] = []
    const seen = (a: AgentRun) => createElement(Profiler, { id: 'view', onRender: () => void commits.push(document.querySelectorAll('li').length) }, view(a))
    const d = renderDom(seen(agent(1)))
    answers[0]!(ok(timeline()))
    await d.waitFor(() => expect(rows(d)).toHaveLength(3))
    d.rerender(seen(agent(2)))
    // The slice is dispatched again while a load of the first one is on its way.
    commits = []
    d.rerender(seen({ ...agent(1), id: 'a2' }))
    expect([commits.length > 0, commits.some((n) => n > 0), shown(d)]).toEqual([true, false, [LOADING]])
    answers[2]!(ok(timeline({ agentId: 'a2', events: EVENTS.slice(0, 1), total: 1 })))
    await d.waitFor(() => expect(rows(d)).toHaveLength(1))
    answers[1]!(ok(timeline()))
    await new Promise((r) => setTimeout(r))
    expect(rows(d)).toHaveLength(1)
  })

  it('timeline results', async () => {
    const d = renderDom(view(agent(1)))
    answers[0]!(ok(timeline()))
    const list = await d.findByRole('group', { name: 'Tool calls, oldest first' })
    const results = [...list.querySelectorAll('li')].map((li) => [...li.querySelectorAll('[data-slot="status"]')].map((s) => [s.textContent, s.getAttribute('data-tone')]))
    expect(results).toEqual([[['→ ok', 's-ok']], [['→ failed', 's-bad']], []])
    expect(rows(d).map((r) => r!.slice(5))).toEqual(['Read a.ts → ok', 'Bash: pnpm test → failed', 'Edit b.ts'])
  })
})
