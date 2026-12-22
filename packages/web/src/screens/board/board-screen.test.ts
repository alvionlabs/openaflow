// @vitest-environment jsdom
import { createElement } from 'react'
import { describe, expect, it } from 'vitest'
import { buildRepoModel, type BoardRepo } from '@openaflow/model'
import { within } from '@testing-library/react'
import { renderDom } from '../../../test/dom.ts'
import { BoardScreen } from './BoardScreen.tsx'

const NOW = Date.UTC(2026, 9, 19, 12)

type Slice = { wave: number; code: string; status: string; needs: string }
// The longest chain is A1, B1, C1; A2 and B2 are a shorter one.
const SLICES: Slice[] = [
  { wave: 1, code: 'A1', status: 'done', needs: '—' },
  { wave: 1, code: 'A2', status: 'blocked', needs: '—' },
  { wave: 2, code: 'B1', status: 'pending', needs: 'A1' },
  { wave: 2, code: 'B2', status: 'done', needs: 'A2' },
  { wave: 3, code: 'C1', status: 'pending', needs: 'B1' },
]

const filesOf = (slices: Slice[]) => ({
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
    ...slices.map((s) => `| ${s.wave} | ${s.code} | Title ${s.code} | s1-${s.code} | — | ${s.status} | — | ${s.needs} |`),
    '',
    '## Per-slice detail',
    '',
    ...slices.flatMap((s) => [`### ${s.code}: Title ${s.code}`, '- **Scope:** do it', '']),
  ].join('\n'),
})
const repoOf = (slices: Slice[]): BoardRepo => ({ id: 'id-r', name: 'r', path: '/r', source: 'registered', model: buildRepoModel(filesOf(slices)), agents: [], prs: [], claims: [] })

type Shown = { slice?: string; slices?: Slice[] }
const screen = ({ slice, slices = SLICES }: Shown = {}) => renderDom(createElement(BoardScreen, { repo: repoOf(slices), plan: 'alpha', now: NOW, ...(slice === undefined ? {} : { slice }) }))
type Screen = ReturnType<typeof screen>

const filters = (d: Screen) => within(d.getByRole('group', { name: 'Filter cards by state' })).getAllByRole('button')
const filter = (d: Screen, name: RegExp) => filters(d).find((b) => name.test(b.textContent ?? ''))!
const cards = (d: Screen) => within(d.getByRole('region', { name: 'Waves' })).getAllByRole('button')
const codeOf = (card: HTMLElement) => card.getAttribute('aria-label')!.split(':')[0]!
const card = (d: Screen, code: string) => cards(d).find((c) => codeOf(c) === code)!
/** The codes of the cards that have this attribute. */
const having = (d: Screen, attr: string) => cards(d).filter((c) => c.hasAttribute(attr)).map(codeOf)

describe('filters', () => {
  it('a filter shows pressed or not, and a click and Enter change it', async () => {
    const d = screen()
    const merged = filter(d, /^merged/)
    expect(merged.getAttribute('aria-pressed')).toBe('false')
    await d.user.click(merged)
    expect(merged.getAttribute('aria-pressed')).toBe('true')
    expect(filter(d, /^blocked/).getAttribute('aria-pressed')).toBe('false')
    await d.user.click(merged)
    expect(merged.getAttribute('aria-pressed')).toBe('false')
    merged.focus()
    await d.user.keyboard('{Enter}')
    expect(merged.getAttribute('aria-pressed')).toBe('true')
    await d.user.keyboard('{Enter}')
    expect(merged.getAttribute('aria-pressed')).toBe('false')
  })

  it('a filter dims the cards it leaves out', async () => {
    const d = screen({ slice: 'B1' })
    // The stock Toggle holds each status: its tone, its word, and its count, also a count of 0.
    expect(filters(d).map((b) => b.getAttribute('data-slot'))).toEqual(Array(5).fill('toggle'))
    const shown = filters(d).map((b) => [b.querySelector('[data-slot="status"]')?.getAttribute('data-tone'), b.textContent])
    expect(shown).toEqual([
      ['s-you', 'needs you 0'],
      ['s-run', 'running 0'],
      ['s-idle', 'waiting 2'],
      ['s-bad', 'blocked 1'],
      ['s-ok', 'merged 2'],
    ])
    expect(having(d, 'data-dim')).toEqual([])

    await d.user.click(filter(d, /^merged/))
    // The open card dims as the others do.
    expect(having(d, 'data-dim')).toEqual(['A2', 'B1', 'C1'])
    expect(having(d, 'aria-current')).toEqual(['B1'])
    // A second filter adds its cards; the counts stay.
    await d.user.click(filter(d, /^blocked/))
    expect(having(d, 'data-dim')).toEqual(['B1', 'C1'])
    expect(filters(d).map((b) => b.textContent)).toEqual(shown.map((s) => s[1]))
    await d.user.click(filter(d, /^blocked/))
    await d.user.click(filter(d, /^merged/))
    expect(having(d, 'data-dim')).toEqual([])
    // A state that no card has dims them all.
    await d.user.click(filter(d, /^running/))
    expect(having(d, 'data-dim')).toEqual(['A1', 'A2', 'B1', 'B2', 'C1'])
  })
})

describe('cards', () => {
  it('the open card and the critical path', () => {
    const d = screen({ slice: 'A2' })
    expect(cards(d).map((c) => c.getAttribute('aria-current'))).toEqual([null, 'true', null, null, null])
    expect(having(d, 'data-critical')).toEqual(['A1', 'B1', 'C1'])
    // Its lines too, drawn last so they are on top.
    const lines = [...d.container.querySelectorAll('[data-slot="board-lines"] path')]
    expect(lines.map((l) => l.hasAttribute('data-critical'))).toEqual([false, true, true])
  })

  it('no open slice: no current card; no dependency: no critical card and no line', () => {
    const d = screen({ slices: SLICES.map((s) => ({ ...s, needs: '—' })) })
    expect(having(d, 'aria-current')).toEqual([])
    expect(having(d, 'data-critical')).toEqual([])
    expect(d.container.querySelectorAll('[data-slot="board-lines"] path')).toHaveLength(0)
  })

  it('cards open and close by keys', async () => {
    const d = screen()
    const at = () => window.location.hash
    await d.user.click(card(d, 'A1'))
    expect(at()).toBe('#/id-r/alpha/board/A1')
    card(d, 'B1').focus()
    await d.user.keyboard('{Enter}')
    expect(at()).toBe('#/id-r/alpha/board/B1')
    card(d, 'C1').focus()
    await d.user.keyboard(' ')
    expect(at()).toBe('#/id-r/alpha/board/C1')
    // Another key opens nothing. Escape does nothing while no slice is open.
    card(d, 'A2').focus()
    await d.user.keyboard('x{Escape}')
    expect(at()).toBe('#/id-r/alpha/board/C1')
    d.unmount()

    const open = screen({ slice: 'C1' })
    card(open, 'C1').focus()
    await open.user.keyboard('{Escape}')
    expect(at()).toBe('#/id-r/alpha/board')
  })
})
