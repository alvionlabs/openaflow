// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { buildRepoModel, type AgentRun, type BoardRepo, type RunSummary } from '@openaflow/model'
import { withAppRuns } from '@openaflow/model/testing'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { NO_SESSION, replyPanel } from './reply-view.ts'
import { renderDom } from '../../../../test/dom.ts'
import { buttonsIn, partIn, partsIn } from '../../../../test/markup.ts'
import { ReplyChat, ReplyPanel } from './ReplyPanel.tsx'

const NOW = Date.UTC(2026, 9, 21, 12)
const MIN = 60_000
const README = '# pod docs\n\npod docs: 2\n'

const PLAN = [
  '# Plan: alpha',
  '',
  '_Generated: 2026-10-21 · Status: active · Grilled-with: grilling_',
  '',
  '## Sprint sequence',
  '',
  '| Sprint | Goal | Status | Depends on |',
  '|--------|------|--------|------------|',
  '| one | goal | active | — |',
  '',
].join('\n')

const SPRINT = [
  '# Sprint: one',
  '',
  '_From plan: pod-docs/plans/alpha.md · Slug: one · Status: active · Generated: 2026-10-21_',
  '',
  '## Status board',
  '',
  '| Wave | Slice | Title | Branch | PR | Status | Confidence | Depends on |',
  '|------|-------|-------|--------|----|--------|------------|------------|',
  '| 1 | A1 | Title | one-A1 | [#7](https://github.com/o/r/pull/7) | pushed | medium | — |',
  '',
].join('\n')

const PATH = 'E:\\Projects\\some repo with a long folder name'

function repo(agents: AgentRun[] = [], path = PATH): BoardRepo {
  const model = buildRepoModel({ 'pod-docs/README.md': README, 'pod-docs/plans/alpha.md': PLAN, 'pod-docs/sprints/one.md': SPRINT })
  return withAppRuns({ id: 'id-r', name: 'r', path, source: 'registered', model, agents, prs: [], claims: [] })
}

const agent = (over: Partial<AgentRun>): AgentRun => ({ id: 'a1', session: 's', type: 'pod:engineer', tokens: 0, ended: true, plan: 'alpha', ...over })
const run = (over: Partial<RunSummary> = {}): RunSummary => ({ repoId: 'id-r', repo: 'r', plan: 'alpha', where: 'one · wave 1/1', state: 'needs-you', ...over })

describe('reply panel', () => {
  describe('the copied cd command', () => {
    it('an unsafe Windows path shows the folder, no cd in any row, and no empty row', () => {
      const unsafe = 'E:\\Projects\\a$(calc)'
      const panel = (id: string) => replyPanel(run(), repo([agent({ session: id, lastAt: NOW - 40 * MIN })], unsafe), NOW)!
      const withResume = renderToStaticMarkup(createElement(ReplyChat, { view: panel('s1') }))
      expect(withResume).not.toContain('aria-label="Copy cd command"')
      expect(withResume).not.toContain('cd &quot;')
      expect(withResume).toContain(unsafe)
      expect(withResume).toContain('claude --resume s1')
      // One row per command that exists: the resume line only.
      expect(partsIn(withResume, 'reply-cmd').map((r) => r.text)).toEqual(['claude --resume s1 Copy'])
      // Neither command: no row at all, only the session line and the folder.
      const bare = renderToStaticMarkup(createElement(ReplyChat, { view: panel('odd id') }))
      expect(partsIn(bare, 'reply-cmd')).toEqual([])
      expect(bare).toContain(unsafe)
    })

    it('a safe path keeps its cd row and shows no extra folder line', () => {
      const chat = renderToStaticMarkup(createElement(ReplyChat, { view: replyPanel(run(), repo([agent({ session: 's1', lastAt: NOW - 40 * MIN })]), NOW)! }))
      expect(chat).toContain('aria-label="Copy cd command"')
      expect(chat).not.toContain('Open this folder yourself')
    })
  })
})

const merged = (session: string): BoardRepo => {
  const r = repo([agent({ session, startedAt: NOW - 50 * MIN, lastAt: NOW - 40 * MIN })])
  r.prs = [{ number: 7, state: 'merged', checks: 'pass', checkedAt: NOW }]
  return r
}

describe('run it yourself', () => {
  const ID = '0f6c1e2a-5b7d-4c11-9a3e-2d4f6b8c0e1a'
  const render = (r: BoardRepo, framed?: boolean) => {
    const view = replyPanel(run(), r, NOW)
    return renderToStaticMarkup(createElement(ReplyPanel, { view: view!, ...(framed === undefined ? {} : { framed }) }))
  }

  it('run it yourself', () => {
    const page = render(merged(ID))
    // The commands sit behind a closed Run it yourself.
    expect(buttonsIn(page).find((b) => b.name === 'Run it yourself')!.attrs['aria-expanded']).toBe('false')
    expect(page).not.toContain(`Session ${ID}`)
    expect(page).not.toContain('aria-label="Copy cd command"')
    expect(page).not.toContain('aria-label="Copy resume command"')
    expect(page).not.toContain(`claude --resume ${ID}`)
    // The rows stay in view: word, why, and Copy. The chat is in another terminal, so nothing sends.
    expect(page).toContain('PR #7 merged.')
    expect(buttonsIn(page).map((b) => b.name)).toEqual(['Copy continue', 'Run it yourself'])

    // Framed by default: the panel's frame and heading. framed={false} drops both, for use in the card.
    expect(partIn(page, 'reply-panel').attrs).toHaveProperty('data-framed')
    expect(page).toContain('Reply pod waits for</span>')
    expect(render(merged(ID), true)).toBe(page)
    const bare = render(merged(ID), false)
    expect(partIn(bare, 'reply-panel').attrs).not.toHaveProperty('data-framed')
    expect(bare).not.toContain('Reply pod waits for</span>')
    expect(buttonsIn(bare).find((b) => b.name === 'Run it yourself')!.attrs['aria-expanded']).toBe('false')

    // What opens: the session line, cd and claude --resume, each with Copy.
    const s = replyPanel(run(), merged(ID), NOW)!
    const chat = renderToStaticMarkup(createElement(ReplyChat, { view: s }))
    expect(chat).toContain(`Session ${ID}`)
    expect(chat).toContain('aria-label="Copy cd command"')
    expect(chat).toContain(`claude --resume ${ID}`)
    expect(chat).toContain('aria-label="Copy resume command"')
    // No session: the no-session note is what opens.
    const lone = repo()
    lone.prs = [{ number: 7, state: 'merged', checks: 'pass', checkedAt: NOW }]
    expect(renderToStaticMarkup(createElement(ReplyChat, { view: replyPanel(run(), lone, NOW)! }))).toContain(NO_SESSION)
    expect(render(lone)).not.toContain(NO_SESSION)
  })
})

describe('reply controls', () => {
  const ID = '0f6c1e2a-5b7d-4c11-9a3e-2d4f6b8c0e1a'
  const view = () => replyPanel(run(), merged(ID), NOW)!

  it('Run it yourself starts closed and opens by a press', async () => {
    const dom = renderDom(createElement(ReplyPanel, { view: view(), framed: false }))
    const toggle = dom.getByRole('button', { name: 'Run it yourself' })
    // A Collapsible's trigger.
    expect(toggle.getAttribute('data-slot')).toBe('collapsible-trigger')
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
    expect(dom.queryByText(/claude --resume/)).toBeNull()
    await dom.user.click(toggle)
    expect(toggle.getAttribute('aria-expanded')).toBe('true')
    expect(dom.getByText(`claude --resume ${ID}`)).toBeTruthy()
    // Enter closes it again.
    toggle.focus()
    await dom.user.keyboard('{Enter}')
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
    expect(dom.queryByText(/claude --resume/)).toBeNull()
  })
})
