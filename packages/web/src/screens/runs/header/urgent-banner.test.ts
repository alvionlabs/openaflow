import { describe, expect, it } from 'vitest'
import { createElement, isValidElement, type ReactElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { RunSummary } from '@openaflow/model'
import { primaryIn } from '../../../../test/markup.ts'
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
    expect(h).toMatch(/^<div class="urgent">/)
    expect(h).toMatch(/<span class="status s-bad">Blocked<\/span>/)
    expect(text(h)).toBe('Blocked Autopilot stopped: a slice is blocked · chess-web · Sparring ladder +2 more Open run')
    expect(h).toMatch(/class="urgent-title">Autopilot stopped: a slice is blocked</)
    const whereOf = (x: string) => text(/class="urgent-where muted">([\s\S]*?)<\/span>(?=<\/span> <span class="urgent-more|<\/span><a )/.exec(x)?.[1] ?? '')
    expect(whereOf(h)).toBe('· chess-web · Sparring ladder')
    // The repo in mono, as the Look says.
    expect(h).toMatch(/<span class="urgent-repo">chess-web<\/span>/)
    expect(h).toMatch(/class="urgent-more">\+2 more</)
    // No count at 0.
    const none = html(at())
    expect(none).not.toMatch(/urgent-more|more</)
    expect(text(none)).toBe('Blocked Autopilot stopped: a slice is blocked · chess-web · Sparring ladder Open run')
    // A repo row: its name only.
    const row = html(at({ name: 'chess-web', repo: undefined }))
    expect(whereOf(row)).toBe('· chess-web')
    expect(row).not.toMatch(/urgent-repo/)
    // Other statuses take their own class.
    expect(html(at({ item: { ...item, tier: 'merge', status: 'needs-you', title: 'Merge PR #78' } }))).toMatch(/<span class="status s-you">Needs you<\/span>/)
    expect(html(at({ item: { ...item, tier: 'reply', status: 'ready', title: 'Send continue' } }))).toMatch(/<span class="status s-ok">Ready<\/span>/)
    // A title link reads as text only: the one link is Open run.
    const linked = html(at({ item: { ...item, title: 'Autopilot held PR #80 for you to merge', titleLink: { text: 'PR #80', href: 'https://github.com/o/r/pull/80' } } }))
    expect(linked.match(/<a /g)).toHaveLength(1)
    expect(linked).not.toMatch(/github\.com/)
    expect(text(linked)).toMatch(/Autopilot held PR #80 for you to merge/)
  })

  it('stacks one layer for one other item, two for two or more, none for none', () => {
    const layersOf = (more: number) => [...html(at({ more })).matchAll(/<span class="urgent-layer urgent-layer-(\d)"([^>]*)>/g)]
    expect(layersOf(0).map((m) => m[1])).toEqual([])
    expect(layersOf(1).map((m) => m[1])).toEqual(['1'])
    expect(layersOf(2).map((m) => m[1])).toEqual(['1', '2'])
    expect(layersOf(5).map((m) => m[1])).toEqual(['1', '2'])
    // Decoration only: hidden from screen readers and empty, so the status region's text doesn't change.
    for (const m of layersOf(5)) expect(m[2]).toMatch(/aria-hidden="true"/)
    expect(html(at({ more: 5 }))).toMatch(/<span class="urgent-layer urgent-layer-2" aria-hidden="true"><\/span>/)
    // The root stays exactly class="urgent": the tones and runs-screen.test.ts read it.
    for (const more of [0, 1, 2, 5]) expect(html(at({ more }))).toMatch(/^<div class="urgent">/)
    // No other item: nothing is added to the markup.
    expect(html(at())).not.toMatch(/urgent-layer/)
  })

  it('the count is a pill right before open run, and stays in the status text', () => {
    const h = html(at({ more: 99 }))
    // A child of the banner, not of the text, immediately before the link.
    expect(h).toMatch(/Sparring ladder<\/span><\/span> <span class="urgent-more">\+99 more<\/span><a [^>]*urgent-open/)
    // A real space, so a screen reader doesn't read "Sparring ladder+99 more".
    expect(h.replace(/<[^>]*>/g, '')).toBe('BlockedAutopilot stopped: a slice is blocked · chess-web · Sparring ladder +99 moreOpen run')
    // Not muted: the pill's text is --fg.
    expect(h).not.toMatch(/urgent-more[^"]*muted/)
  })

  it("carries the item status's class, which urgent-banner.css tints by", () => {
    // The root stays exactly class="urgent" (runs-screen.test.ts pins it).
    const classOf = (status: NextItem['status']) => /^<div class="urgent"><span class="status (s-[a-z]+)"/.exec(html(at({ item: { ...item, status } })))?.[1]
    expect(classOf('blocked')).toBe('s-bad')
    expect(classOf('needs-you')).toBe('s-you')
    expect(classOf('ready')).toBe('s-ok')
    expect(classOf('running')).toBe('s-run')
    expect(classOf('idle')).toBe('s-idle')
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
      expect(text(h.replace(/<span class="urgent-title">[\s\S]*?<\/span>/, ''))).not.toMatch(/\b(Answer|Merge|Close|Keep|Continue|Go|Copy|Dismiss)\b/)
      expect(h).not.toMatch(/name="close"|M4 4l8 8/)
    }
  })
})
