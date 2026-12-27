import { describe, expect, it } from 'vitest'
import { createElement, isValidElement, type ReactElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { RunSummary } from '@openaflow/model'
import { partIn, partsIn, primaryIn, statusesIn } from '../../../../test/markup.ts'
import type { Elsewhere } from './elsewhere.ts'
import type { OpenClick } from './open-focus.ts'
import type { NextItem } from '../flow/next-step.ts'
import { UrgentBanner } from './UrgentBanner.tsx'

const run: RunSummary = { repoId: 'chess', repo: 'chess-web', plan: 'sparring-ladder', where: 'wave 3', state: 'blocked' }
const LINE = '- `[2026-10-19 · BLOCKED · orchestrator → human · plan: sparring-ladder]` Gate 1: T1 is blocked. **Resolution:** pending'
const item: NextItem = {
  key: `entry:${LINE}`,
  tier: 'blocked',
  status: 'blocked',
  title: 'Autopilot stopped: a slice is blocked',
  detail: 'The run is stopped until you answer.',
  action: { kind: 'answer', repoId: 'chess', line: LINE },
}
const at = (over: Partial<Elsewhere> = {}): Elsewhere => ({ run, item, name: 'Sparring ladder', repo: 'chess-web', more: 0, href: '#/chess/sparring-ladder', ...over })
const html = (e: Elsewhere) => renderToStaticMarkup(createElement(UrgentBanner, { at: e }))
const text = (h: string) => h.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim()
/** The "Open run" link's own markup. */
function openOf(h: string): string {
  const m = /<a [^>]*>[\s\S]*?<\/a>/.exec(h)
  expect(m, 'the Open run link').not.toBeNull()
  return m![0]
}

/** The first <a> element in a rendered tree. */
function linkOf(node: ReactNode): ReactElement {
  const walk = (n: ReactNode): ReactElement | undefined => {
    if (Array.isArray(n)) {
      for (const c of n) {
        const f = walk(c)
        if (f) return f
      }
      return undefined
    }
    if (!isValidElement(n)) return undefined
    if (n.type === 'a') return n
    return walk((n.props as { children?: ReactNode }).children)
  }
  const found = walk(node)
  expect(found, 'the Open run link').toBeDefined()
  return found!
}

describe('urgent banner', () => {
  it('renders the item, its run and the count', () => {
    const h = html(at({ more: 2 }))
    expect(partIn(h, 'urgent').attrs).not.toHaveProperty('role')
    expect(statusesIn(h)).toEqual([{ word: 'Blocked', tone: 's-bad' }])
    expect(text(h)).toBe('Blocked Autopilot stopped: a slice is blocked · chess-web · Sparring ladder +2 more Open run')
    expect(partIn(h, 'urgent-title').text).toBe('Autopilot stopped: a slice is blocked')
    const whereOf = (x: string) => partIn(x, 'urgent-where').text
    expect(whereOf(h)).toBe('· chess-web · Sparring ladder')
    // The repo is a part of its own.
    expect(partIn(h, 'urgent-repo').text).toBe('chess-web')
    expect(partIn(h, 'urgent-more').text).toBe('+2 more')
    // No count at 0.
    const none = html(at())
    expect(partsIn(none, 'urgent-more')).toEqual([])
    expect(text(none)).toBe('Blocked Autopilot stopped: a slice is blocked · chess-web · Sparring ladder Open run')
    // A repo row: its name only.
    const row = html(at({ run: { repoId: 'chess', repo: 'chess-web', where: '', state: 'idle' }, name: 'chess-web', repo: undefined, href: '#/chess' }))
    expect(whereOf(row)).toBe('· chess-web')
    expect(partsIn(row, 'urgent-repo')).toEqual([])
    expect(openOf(row)).toMatch(/aria-label="Open repo chess-web"/)
    // Other statuses take their own word and tone.
    expect(statusesIn(html(at({ item: { ...item, tier: 'merge', status: 'needs-you', title: 'Merge PR #78' } })))).toEqual([{ word: 'Needs you', tone: 's-you' }])
    expect(statusesIn(html(at({ item: { ...item, tier: 'reply', status: 'ready', title: 'Send continue' } })))).toEqual([{ word: 'Ready', tone: 's-ok' }])
    // A title link reads as text only: the one link is Open run.
    const linked = html(at({ item: { ...item, title: 'Autopilot held PR #80 for you to merge', titleLink: { text: 'PR #80', href: 'https://github.com/o/r/pull/80' } } }))
    expect(linked.match(/<a /g)).toHaveLength(1)
    expect(linked).not.toMatch(/github\.com/)
    expect(text(linked)).toMatch(/Autopilot held PR #80 for you to merge/)
  })

  it('stacks one layer for one other item, two for two or more, none for none', () => {
    const layersOf = (more: number) => partsIn(html(at({ more })), 'urgent-layer')
    expect([0, 1, 2, 5].map((more) => layersOf(more).length)).toEqual([0, 1, 2, 2])
    // Decoration only: hidden from screen readers and empty, so the status region's text doesn't change.
    for (const layer of layersOf(5)) expect(layer).toMatchObject({ html: '', attrs: { 'aria-hidden': 'true' } })
    // They sit behind the one banner.
    for (const more of [0, 1, 2, 5]) expect(partsIn(partIn(html(at({ more })), 'urgent').html, 'urgent-layer')).toEqual(layersOf(more))
  })

  it('the count is a pill right before open run, and stays in the status text', () => {
    const h = html(at({ more: 99 }))
    // A child of the banner, not of the text, immediately before the link.
    expect(partIn(h, 'urgent-more').text).toBe('+99 more')
    expect(h).toMatch(/Sparring ladder<\/span><\/span> <span [^>]*>\+99 more<\/span><a /)
    // A real space, so a screen reader doesn't read "Sparring ladder+99 more".
    expect(h.replace(/<[^>]*>/g, '')).toBe('BlockedAutopilot stopped: a slice is blocked · chess-web · Sparring ladder +99 moreOpen run')
  })

  it('carries the item status', () => {
    const statusOf = (status: NextItem['status']) => statusesIn(html(at({ item: { ...item, status } })))
    expect(statusOf('blocked')).toEqual([{ word: 'Blocked', tone: 's-bad' }])
    expect(statusOf('needs-you')).toEqual([{ word: 'Needs you', tone: 's-you' }])
    expect(statusOf('ready')).toEqual([{ word: 'Ready', tone: 's-ok' }])
    expect(statusOf('running')).toEqual([{ word: 'Running', tone: 's-run' }])
    expect(statusOf('idle')).toEqual([{ word: 'Idle', tone: 's-idle' }])
  })

  it('open run is a named quiet link with a right arrow', () => {
    const a = openOf(html(at()))
    expect(a).toMatch(/href="#\/chess\/sparring-ladder"/)
    expect(a).toMatch(/aria-label="Open run Sparring ladder"/)
    // The item's own action is the page's primary button, not this link.
    expect(primaryIn(a)).toEqual([])
    // The arrow comes after the label, and screen readers skip it.
    expect(a).toMatch(/>Open run<svg[^>]*lucide-arrow-right[^>]*aria-hidden="true"/)
    expect(text(a)).toBe('Open run')
    expect(a).not.toMatch(/[→›»↗+]|&gt;/)
  })

  it('open run reports its target only for a click that opens in this tab', () => {
    const opened: unknown[] = []
    const a = linkOf(UrgentBanner({ at: at(), onOpen: (href) => opened.push(href) }))
    const onClick = (a.props as { onClick: (e: OpenClick) => void }).onClick
    const click = (over: Partial<OpenClick> = {}): OpenClick => ({ button: 0, ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, defaultPrevented: false, ...over })
    // New tab, new window, download, middle click, or a click another handler took: this tab stays.
    for (const over of [{ ctrlKey: true }, { metaKey: true }, { shiftKey: true }, { altKey: true }, { button: 1 }, { defaultPrevented: true }]) onClick(click(over))
    expect(opened).toEqual([])
    onClick(click())
    expect(opened).toEqual(['#/chess/sparring-ladder'])
    // No onOpen: a click still works.
    const bare = linkOf(UrgentBanner({ at: at() }))
    expect(() => (bare.props as { onClick: (e: OpenClick) => void }).onClick(click())).not.toThrow()
  })

  it('navigation only', () => {
    for (const e of [at(), at({ more: 3 }), at({ item: { ...item, tier: 'merge', status: 'needs-you', title: 'Merge PR #78', action: { kind: 'merge', repoId: 'chess', number: 78 } } })]) {
      const h = html(e)
      expect(h).not.toMatch(/<button|<form|<input|<textarea/)
      expect(h.match(/<a /g)).toHaveLength(1)
      const labels = [...h.matchAll(/aria-label="([^"]*)"/g)].map((m) => m[1])
      expect(labels).toEqual(['Open run Sparring ladder'])
      // The item's own title may say Merge; nothing else names an action.
      expect(text(h.replace(partIn(h, 'urgent-title').html, ''))).not.toMatch(/\b(Answer|Merge|Close|Keep|Continue|Go|Copy|Dismiss)\b/)
      expect(h).not.toMatch(/name="close"|M4 4l8 8/)
    }
  })
})
