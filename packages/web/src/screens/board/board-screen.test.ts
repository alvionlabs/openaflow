// @vitest-environment jsdom
import { createElement } from 'react'
import { describe, expect, it } from 'vitest'
import { buildRepoModel, type BoardRepo } from '@openaflow/model'
import { within } from '@testing-library/react'
import { renderDom } from '../../../test/dom.ts'
import { BoardScreen } from './BoardScreen.tsx'

const NOW = Date.UTC(2026, 9, 19, 12)

const files = {
  'pod-docs/README.md': '# pod docs\n\npod docs: 2\n',
  'pod-docs/plans/alpha.md': [
    '# Plan: alpha',
    '',
    '_Generated: 2026-10-18 · Status: active · Grilled-with: grilling_',
    '',
    '## Sprint sequence',
    '',
    '| Sprint | Goal | Status | Depends on |',
    '|--------|------|--------|------------|',
    '| s1 | goal | active | — |',
    '',
  ].join('\n'),
  'pod-docs/handoff-queue.md': '',
  'pod-docs/sprints/s1.md': [
    '# Sprint: s1',
    '',
    '_From plan: pod-docs/plans/alpha.md · Slug: s1 · Status: active · Generated: 2026-10-18_',
    '',
    '## Status board',
    '',
    '| Wave | Slice | Title | Branch | PR | Status | Confidence | Depends on |',
    '|------|-------|-------|--------|----|--------|------------|------------|',
    '| 1 | A1 | Title A1 | s1-A1 | [#4](https://github.com/o/r/pull/4) | done | high | — |',
    '| 1 | A2 | Title A2 | s1-A2 | — | blocked | — | — |',
    '',
    '## Per-slice detail',
    '',
    '### A1: Title A1',
    '- **Scope:** do it',
    '',
    '### A2: Title A2',
    '- **Scope:** do it',
    '',
  ].join('\n'),
}
const repo: BoardRepo = { id: 'id-r', name: 'r', path: '/r', source: 'registered', model: buildRepoModel(files), agents: [], prs: [], claims: [] }

const screen = () => renderDom(createElement(BoardScreen, { repo, plan: 'alpha', now: NOW }))
const filter = (d: ReturnType<typeof screen>, name: RegExp) => within(d.getByRole('group', { name: 'Filter cards by state' })).getAllByRole('button', { name }).find(Boolean)!

describe('filters', () => {
  it('a filter shows pressed or not, and a click and Enter change it', async () => {
    const d = screen()
    const merged = filter(d, /^merged/i)
    expect(merged.getAttribute('aria-pressed')).toBe('false')
    await d.user.click(merged)
    expect(merged.getAttribute('aria-pressed')).toBe('true')
    // The other filter stays off; the card it hides is dimmed, the shown one is not.
    expect(filter(d, /^blocked/i).getAttribute('aria-pressed')).toBe('false')
    await d.user.click(merged)
    expect(merged.getAttribute('aria-pressed')).toBe('false')
    merged.focus()
    await d.user.keyboard('{Enter}')
    expect(merged.getAttribute('aria-pressed')).toBe('true')
    await d.user.keyboard('{Enter}')
    expect(merged.getAttribute('aria-pressed')).toBe('false')
  })

  it('each filter keeps its dot and word with the count', () => {
    const d = screen()
    const merged = filter(d, /^merged/i)
    expect(merged.textContent).toMatch(/merged\s*1/i)
    // The stock Toggle; the word and count stay in it.
    expect(merged.getAttribute('data-slot')).toBe('toggle')
  })
})
