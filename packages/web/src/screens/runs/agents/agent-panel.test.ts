// @vitest-environment jsdom
import { createElement, Profiler } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AgentTimeline } from '@openaflow/model'
import { renderDom } from '../../../../test/dom.ts'
import { AgentList } from './AgentList.tsx'
import { AgentLog } from './AgentLog.tsx'

// The server's answers, one request at a time, with the URL that each one asked for.
let requests: { url: string; answer: (r: Response) => void }[] = []
beforeEach(() => {
  requests = []
  vi.stubGlobal('fetch', (url: string) => new Promise<Response>((answer) => requests.push({ url, answer })))
})
afterEach(() => {
  vi.unstubAllGlobals()
})
const ok = (agentId: string, ...summaries: string[]) => {
  const events = summaries.map((summary) => ({ at: 0, tool: 'Read', summary }))
  const timeline: AgentTimeline = { agentId, events, total: events.length, tests: { testFiles: 0, runs: 0, failedRuns: 0 } }
  return new Response(JSON.stringify(timeline))
}

/** The rows that show, without their time. */
const rows = () => [...document.querySelectorAll('li')].map((li) => li.textContent!.slice(5))

describe('the log of an agent', () => {
  it('follows its agent, drops a late answer for another one, and says when there is no transcript', async () => {
    const onTerminal = vi.fn()
    // What each commit put on the page: the old log must not show under the new agent, not even for one frame.
    let commits: string[][] = []
    const log = (id: string, lastAt: number, terminal?: () => void) =>
      createElement(Profiler, { id: 'log', onRender: () => void commits.push(rows()) }, createElement(AgentLog, { repoId: 'r1', agent: { id, lastAt, ended: false }, label: 'Reviewer', ...(terminal ? { onTerminal: terminal } : {}) }))

    const d = renderDom(log('a1', 1, onTerminal))
    expect(requests).toHaveLength(1)
    requests[0]!.answer(ok('a1', 'Read a.ts'))
    await d.waitFor(() => expect(rows()).toEqual(['Read a.ts']))
    expect(requests[0]!.url).toBe('/api/agents/r1/a1/timeline')
    expect(d.getByText(/this reviewer/)).toBeTruthy()
    await d.user.click(d.getByRole('button', { name: "open Claude's terminal" }))
    expect(onTerminal).toHaveBeenCalledTimes(1)

    // The agent writes again: a new load, and the rows stay while it runs.
    d.rerender(log('a1', 2))
    expect(requests).toHaveLength(2)
    expect(rows()).toEqual(['Read a.ts'])
    expect(d.queryByRole('button')).toBeNull()

    // Another agent, while the first one's load is still on its way.
    commits = []
    d.rerender(log('a2', 1))
    expect(commits.length).toBeGreaterThan(0)
    expect(commits.flat()).toEqual([])
    const second = requests.findIndex((r) => r.url === '/api/agents/r1/a2/timeline')
    requests[second]!.answer(ok('a2', 'Read b.ts'))
    await d.waitFor(() => expect(rows()).toEqual(['Read b.ts']))
    requests[1]!.answer(ok('a1', 'Read a.ts', 'Edit a.ts'))
    await new Promise((r) => setTimeout(r))
    expect(rows()).toEqual(['Read b.ts'])

    d.rerender(log('a3', 1))
    requests.at(-1)!.answer(new Response('', { status: 404 }))
    expect(await d.findByText('No transcript found for this reviewer.')).toBeTruthy()
    expect(rows()).toEqual([])
  })
})

describe('the list of finished agents', () => {
  it('a row opens its agent, and one with no log is no button', async () => {
    const onPick = vi.fn()
    const items = [
      { key: 'b', text: 'True states', time: '6 min', hasLog: true },
      { key: 'a', text: 'The stack rule', hasLog: false },
    ]
    const d = renderDom(createElement(AgentList, { items, onPick }))
    const listed = d.getAllByRole('listitem').map((li) => li.textContent)
    expect(listed).toEqual(['True states6 min', 'The stack rule'])
    expect(d.getAllByRole('button')).toHaveLength(1)
    await d.user.click(d.getByRole('button', { name: /True states/ }))
    expect(onPick.mock.calls).toEqual([['b']])
  })
})
