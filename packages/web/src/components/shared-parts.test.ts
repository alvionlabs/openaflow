// @vitest-environment jsdom
import { createElement, createRef, type ComponentType, type HTMLAttributes } from 'react'
import { describe, expect, it } from 'vitest'
import { renderDom } from '../../test/dom.ts'
import { AlertBox } from './AlertBox.tsx'
import { Card } from './Card.tsx'
import { DotLine } from './DotLine.tsx'
import { Eyebrow } from './Eyebrow.tsx'
import { Facts } from './Facts.tsx'
import { FieldError } from './FieldError.tsx'
import { InlinePanel } from './InlinePanel.tsx'
import { InlinePanelActions } from './InlinePanelActions.tsx'
import { Status, type Tone } from './Status.tsx'
import { Tag } from './Tag.tsx'

/** The one element that carries `data-slot`, or null. */
const slot = (name: string) => document.querySelector<HTMLElement>(`[data-slot="${name}"]`)
const classes = (e: Element | null) => [...(e?.classList ?? [])]

/** Each tone with its dot's color, and whether its word stands out in the text color. */
const TONES: [tone: Tone, dot: string, strong: boolean][] = [
  ['s-run', 'before:bg-running', false],
  ['s-ok', 'before:bg-ready', false],
  ['s-you', 'before:bg-needs-you', true],
  ['s-bad', 'before:bg-blocked', true],
  ['s-idle', 'before:bg-idle', false],
]

describe('status', () => {
  for (const [tone, dot, strong] of TONES) {
    it(`${tone}: gives its word, its hook, and its own dot`, () => {
      const dom = renderDom(createElement(Status, { tone, id: 'st', title: 'why' }, 'wave 2'))
      const e = slot('status')
      expect(e).toBe(dom.getByText('wave 2'))
      expect([e?.tagName, e?.dataset['tone'], e?.id, e?.title]).toEqual(['SPAN', tone, 'st', 'why'])
      expect(classes(e).filter((c) => c.startsWith('before:bg-'))).toEqual([dot])
      expect(classes(e).filter((c) => c.startsWith('text-') && c.endsWith('foreground'))).toEqual([strong ? 'text-foreground' : 'text-muted-foreground'])
    })
  }

  it('with no words it adds no text, and keeps its hook and its dot', () => {
    for (const [tone, dot] of TONES) {
      const dom = renderDom(createElement(Status, { tone, 'aria-hidden': true }))
      const e = slot('status')
      expect([e?.dataset['tone'], e?.childNodes.length, e?.getAttribute('aria-hidden')], tone).toEqual([tone, 0, 'true'])
      expect(classes(e), tone).toContain(dot)
      dom.unmount()
    }
  })

  it('only a running dot breathes: not with still, and not under reduced motion', () => {
    const moving = (tone: Tone, still?: boolean) => {
      const dom = renderDom(createElement(Status, { tone, ...(still === undefined ? {} : { still }) }, 'x'))
      const found = classes(slot('status')).filter((c) => c.includes('animate'))
      dom.unmount()
      return found
    }
    for (const [tone] of TONES) {
      expect(moving(tone), tone).toEqual(tone === 's-run' ? ['motion-safe:before:animate-breathe'] : [])
      expect(moving(tone, false), tone).toEqual(moving(tone))
      expect(moving(tone, true), `${tone}, still`).toEqual([])
    }
  })
})

describe('parts pass what they are given', () => {
  it('a dot line passes its id and role, with a dot in its own color', () => {
    for (const [tone, dot] of [['blocked', 'before:bg-blocked'], ['needs-you', 'before:bg-needs-you']] as const) {
      const dom = renderDom(createElement(DotLine, { tone, id: 'why', role: 'alert' }, 'Checks are red.'))
      const e = dom.getByRole('alert')
      expect([e.id, e.dataset['slot'], e.dataset['tone'], e.textContent]).toEqual(['why', 'dot-line', tone, 'Checks are red.'])
      expect(classes(e).filter((c) => c.startsWith('before:bg-'))).toEqual([dot])
      dom.unmount()
    }
    // A reason is no alert unless its caller says so.
    const dom = renderDom(createElement(DotLine, { tone: 'needs-you' }, 'No review yet.'))
    expect(dom.queryByRole('alert')).toBeNull()
    expect(slot('dot-line')?.hasAttribute('id')).toBe(false)
  })

  it('a field error is an alert with one icon and its words, and passes its id and role', () => {
    const dom = renderDom(createElement(FieldError, { id: 'err' }, 'This repo is already here'))
    const e = dom.getByRole('alert')
    expect([e.id, e.dataset['slot'], e.textContent]).toEqual(['err', 'modal-field-error', 'This repo is already here'])
    expect([...e.querySelectorAll('svg')].map((s) => s.getAttribute('aria-hidden'))).toEqual(['true'])
    dom.unmount()
    const quiet = renderDom(createElement(FieldError, { id: 'err', role: 'status' }, 'x'))
    expect(quiet.getByRole('status').id).toBe('err')
    expect(quiet.queryByRole('alert')).toBeNull()
  })

  it('an alert box is an alert with one icon before its content', () => {
    const dom = renderDom(createElement(AlertBox, { id: 'box' }, createElement('p', {}, 'No program.'), createElement('button', {}, 'Open settings')))
    const e = dom.getByRole('alert')
    expect([e.id, e.dataset['slot'], e.textContent]).toEqual(['box', 'modal-alert', 'No program.Open settings'])
    expect([...e.children].map((c) => c.tagName.toLowerCase())).toEqual(['svg', 'p', 'button'])
    // Its small margin goes in a form, whose own gap spaces its parts.
    expect(classes(e).filter((c) => /(^|:)mt-/.test(c))).toEqual(['mt-1', 'in-[form]:mt-0'])
  })

  it('a card passes its ref, its name, and its own hook, and marks a calm one', () => {
    const ref = createRef<HTMLElement>()
    const dom = renderDom(createElement(Card, { ref, 'aria-label': 'Next step' }, 'Merge PR 7'))
    const e = dom.getByRole('region', { name: 'Next step' })
    expect(ref.current).toBe(e)
    expect([e.dataset['slot'], e.hasAttribute('data-calm'), e.textContent]).toEqual(['card', false, 'Merge PR 7'])
    expect(classes(e)).toContain('bg-card')
    dom.rerender(createElement(Card, { ref, 'aria-label': 'Next step', calm: true, 'data-slot': 'next-step' } as Parameters<typeof Card>[0], 'Nothing to do'))
    expect([e.dataset['slot'], e.hasAttribute('data-calm')]).toEqual(['next-step', true])
    // Calm: a dashed outline with no fill.
    expect(classes(e)).toContain('border-dashed')
    expect(classes(e)).not.toContain('bg-card')
  })

  it('facts open with their terms and values in order, each whole', () => {
    const long = `E:\\${'very-long-folder-name-'.repeat(20)}`
    renderDom(createElement(Facts, { facts: [{ label: 'Folder', value: long }, { label: 'Port base', value: '3400' }, { label: 'Port base', value: '3500' }] }))
    const box = slot('modal-details') as HTMLDetailsElement | null
    expect([box?.tagName, box?.open, box?.querySelector('summary')?.textContent]).toEqual(['DETAILS', true, 'Details'])
    expect([...(box?.querySelectorAll('dt, dd') ?? [])].map((e) => `${e.tagName} ${e.textContent}`)).toEqual(['DT Folder', `DD ${long}`, 'DT Port base', 'DD 3400', 'DT Port base', 'DD 3500'])
  })

  it('with no facts there is no list to open', () => {
    expect(renderDom(createElement(Facts, { facts: [] })).container.innerHTML).toBe('')
  })

  it('an inline panel passes its ref, name, and focus; its actions stack only in a narrow main column', async () => {
    const ref = createRef<HTMLElement>()
    const dom = renderDom(createElement(InlinePanel, { ref, 'aria-label': 'Merge PR 7', tabIndex: -1 }, createElement(InlinePanelActions, {}, createElement('button', {}, 'Cancel'), createElement('button', {}, 'Merge'))))
    const e = dom.getByRole('region', { name: 'Merge PR 7' })
    expect(ref.current).toBe(e)
    e.focus()
    expect(document.activeElement).toBe(e)
    expect(e.dataset['slot']).toBe('inline-panel')
    const acts = slot('inline-panel-actions')
    expect([...(acts?.children ?? [])].map((b) => b.textContent)).toEqual(['Cancel', 'Merge'])
    // A row by default, also in a dialog, which has no `main` around it.
    expect(classes(acts).filter((c) => /flex-(row|col)$/.test(c))).toEqual(['@max-sm/main:flex-col'])
  })

  it('a tag and an eyebrow give their words, with no state', () => {
    const dom = renderDom(createElement('div', {}, createElement(Tag, { title: 'kind' }, 'one-off'), createElement(Eyebrow, { id: 'head' }, 'Runs')))
    expect([slot('tag')?.textContent, slot('tag')?.title, slot('tag')?.hasAttribute('data-tone')]).toEqual(['one-off', 'kind', false])
    expect([slot('eyebrow')?.id, dom.getByText('Runs')]).toEqual(['head', slot('eyebrow')])
  })
})

describe('the caller places a part', () => {
  // Each part, one class it has, and a caller's class that conflicts with it.
  const PARTS: [name: string, part: ComponentType<HTMLAttributes<HTMLElement>>, own: string, callers: string][] = [
    ['status', (p) => createElement(Status, { tone: 's-run', ...p }), 'text-[0.8125rem]', 'text-xs'],
    ['tag', Tag, 'text-xs', 'text-sm'],
    ['eyebrow', Eyebrow, 'text-xs', 'text-sm'],
    ['card', Card as ComponentType<HTMLAttributes<HTMLElement>>, 'gap-2', 'gap-0'],
    ['inline-panel', InlinePanel as ComponentType<HTMLAttributes<HTMLElement>>, 'gap-3', 'gap-0'],
    ['inline-panel-actions', InlinePanelActions, 'gap-2', 'gap-0'],
    ['dot-line', (p) => createElement(DotLine, { tone: 'blocked', ...p }), 'text-[0.8125rem]', 'text-sm'],
    ['modal-alert', AlertBox, 'mt-1', 'mt-0'],
    ['modal-field-error', FieldError, 'text-sm', 'text-xs'],
    ['modal-details', (p) => createElement(Facts, { facts: [{ label: 'a', value: 'b' }], ...p }), 'px-4', 'px-0'],
  ]
  for (const [name, part, own, callers] of PARTS) {
    it(`${name}: the caller's class wins`, () => {
      const dom = renderDom(createElement(part, {}, 'x'))
      expect(classes(slot(name))).toContain(own)
      dom.rerender(createElement(part, { className: callers }, 'x'))
      expect(classes(slot(name))).toContain(callers)
      expect(classes(slot(name))).not.toContain(own)
    })
  }
})
