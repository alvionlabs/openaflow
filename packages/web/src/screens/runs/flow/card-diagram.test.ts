// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createElement } from 'react'
import { fireEvent } from '@testing-library/dom'
import type { CardFlow, CardState, FlowCard } from '@openaflow/model'
import { renderDom, type Dom } from '../../../../test/dom.ts'
import { useCanvasHeight } from './canvas-height.ts'
import type { Slide } from './canvas/FlowCanvas.tsx'
import { CardDiagram } from './CardDiagram.tsx'
import { stackId, type CardSessions, type Press } from './card-view.ts'

const card = (key: string, state: FlowCard['state'], over: Partial<FlowCard> = {}): FlowCard => ({ key, label: key, who: { icon: 'claude', name: 'Claude' }, state, detail: `${key} detail`, ...over })
const log = (agent: string) => ({ log: { agent } })
const done = (n: number) => Array.from({ length: n }, (_, i) => card(`Done ${i + 1}`, 'done', { ...log(`d${i + 1}`), endedAt: i + 1 }))
/** Draft, then Build with `build`, then Check and Ship. */
const flowOf = (build: FlowCard[], check: FlowCard['state'] = 'wait', active?: string): CardFlow => ({
  slots: [
    { key: 'draft', cards: [card('Draft', 'done')] },
    { key: 'build', cards: build },
    { key: 'check', cards: [card('Check', check, log('c'))] },
    { key: 'ship', cards: [card('Ship', 'wait', { who: { icon: 'person', name: 'you' } })] },
  ],
  back: { from: 'check', to: 'build', rest: 'sends work back', ...(active === undefined ? {} : { active }) },
})
const TWO_LIVE = [...done(5), card('One', 'live', log('one')), card('Two', 'live', log('two'))]
const sessionsOf = (flow: CardFlow): CardSessions => new Map(flow.slots.flatMap((s) => s.cards.map((c) => [c.key, c.terminal ?? 'own'])))

type Given = { flow: CardFlow; sessions?: CardSessions; opened?: string | undefined; slide?: Slide | undefined; onPress?: (press: Press) => void }
const Page = ({ flow, sessions = sessionsOf(flow), opened, slide, onPress = () => {} }: Given) =>
  createElement(CardDiagram, { flow, canvas: useCanvasHeight(window.localStorage), corner: undefined, slide, sessions, opened, onPress })

/** The width of the canvas on a page that lays the list out as the browser does: 188 by 84 cards. */
let width = 1000
let tell: (() => void)[] = []
function laidOut() {
  width = 1000
  tell = []
  vi.stubGlobal(
    'ResizeObserver',
    class {
      on = new Set<Element>()
      constructor(answer: ResizeObserverCallback) {
        tell.push(() => this.on.size > 0 && answer([...this.on].map((target) => ({ target, contentRect: new DOMRect(0, 0, width, 398) }) as unknown as ResizeObserverEntry), this as unknown as ResizeObserver))
      }
      observe(el: Element) {
        this.on.add(el)
      }
      unobserve(el: Element) {
        this.on.delete(el)
      }
      disconnect() {
        this.on.clear()
      }
    },
  )
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    if (this.getAttribute('data-slot') !== 'flow-card') return new DOMRect(0, 0, width, 500)
    const slot = this.closest('[data-slot="flow-slot"]')!
    const row = [...slot.querySelectorAll('[data-slot="flow-card"]')].indexOf(this)
    const count = slot.querySelectorAll('[data-slot="flow-card"]').length
    return new DOMRect(232 * [...slot.parentElement!.children].indexOf(slot), 400 - 47 * count + 94 * row, 188, 84)
  })
  // Reduced motion: the view is there at once.
  const media = window.matchMedia
  vi.spyOn(window, 'matchMedia').mockImplementation((query) => Object.assign(media(query), { matches: query.includes('reduced-motion') }))
}
afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

const inCanvas = (dom: Dom, slot: string) => [...dom.container.querySelectorAll<HTMLElement>(`[data-slot="flow-canvas"] [data-slot="${slot}"]`)]
/** The arrows of the canvas: how each one looks. */
const arrows = (dom: Dom) => inCanvas(dom, 'flow-edge').map((e) => e.dataset['look'])
const words = (dom: Dom) => inCanvas(dom, 'flow-edge').map((e) => e.querySelector('text')?.textContent).filter(Boolean)
const draw = (given: Given) => {
  laidOut()
  return renderDom(createElement(Page, given))
}
/** Where a box of the canvas is on the page, from every transform above it. */
function leftOf(el: Element) {
  let x = 0
  for (let at = el.parentElement; at; at = at.parentElement) {
    const [, dx, k] = /translate\((-?[\d.]+)px, ?-?[\d.]+px\)(?: scale\(([\d.]+)\))?/.exec(at.style.transform) ?? []
    if (dx !== undefined) x = x * Number(k ?? 1) + Number(dx)
  }
  return Math.round(x)
}

describe('the stack and its background', () => {
  it('two live and five done cards are two cards and a stack on one background; all done is only the stack', () => {
    const dom = draw({ flow: flowOf(TWO_LIVE) })
    expect(inCanvas(dom, 'canvas-card').map((e) => e.dataset['state'])).toEqual(['done', 'done', 'live', 'live', 'wait', 'wait'])
    const stack = dom.getByRole('button', { name: /5/ })
    // The last to finish is on top.
    expect(stack.textContent).toContain('Done 5')
    expect(inCanvas(dom, 'slot-background')).toHaveLength(1)
    // One arrow between two slots, from and to the background, and the one that goes back.
    expect(arrows(dom)).toHaveLength(4)
    const ends = inCanvas(dom, 'flow-edge').slice(0, 2).map((e) => e.querySelector('path')!.getAttribute('d')!.match(/-?[\d.]+/g)!.map(Number))
    expect(ends.map((d) => [d[0], d.at(-2)])).toEqual([[188, 220], [432, 464]])

    dom.rerender(createElement(Page, { flow: flowOf(done(7), 'live') }))
    expect(inCanvas(dom, 'canvas-card')).toHaveLength(4)
    expect(dom.getByRole('button', { name: /7/ })).toBeTruthy()
    expect(inCanvas(dom, 'slot-background')).toHaveLength(0)
    // One finished card is a card.
    dom.rerender(createElement(Page, { flow: flowOf(done(1), 'live') }))
    expect(dom.getByRole('button', { name: /Done 1/ })).toBeTruthy()
    expect(inCanvas(dom, 'slot-background')).toHaveLength(0)
  })
})

describe('the signs', () => {
  it('a card that works has the turning ring of the sidebar, and no other card has it', () => {
    const dom = draw({ flow: flowOf(TWO_LIVE) })
    const rings = inCanvas(dom, 'canvas-card').map((e) => e.querySelector('[data-slot="status-sign"]')?.getAttribute('data-sign'))
    expect(rings).toEqual([undefined, undefined, 'running', 'running', undefined, undefined])
    // Only with motion allowed does it turn.
    const ring = inCanvas(dom, 'status-sign')[0]!.firstElementChild!
    expect(ring.className.split(' ').filter((c) => c.includes('animate'))).toEqual([expect.stringMatching(/^motion-safe:animate-\[spin/)])
  })
})

describe('work that still runs behind a card', () => {
  it('is on its card, also on a stack where another card is on top', () => {
    const [first, ...others] = done(3)
    const dom = draw({ flow: flowOf([{ ...first!, still: 'Still running: 1 thing' }, ...others]) })
    const says = () => inCanvas(dom, 'canvas-card').filter((e) => e.textContent!.includes('Still running: 1 thing')).map((e) => e.textContent)
    expect(says()).toEqual([expect.stringContaining('Done 3')])
    dom.rerender(createElement(Page, { flow: flowOf([{ ...first!, state: 'idle', still: 'Still running: 1 thing' }, ...others]) }))
    expect(says()).toEqual([expect.stringMatching(/Done 1.*idle/)])
    dom.rerender(createElement(Page, { flow: flowOf(done(3)) }))
    expect(says()).toEqual([])
  })
})

describe('the arrows', () => {
  it('are bright up to where the run is, and the one that goes back says why while work goes back', () => {
    const dom = draw({ flow: flowOf(TWO_LIVE) })
    expect([arrows(dom), words(dom)]).toEqual([['bright', 'faint', 'faint', 'faint'], ['sends work back']])
    // The view has room for its words: the box is 498 px high.
    const [, , y, zoom] = /translate\((-?[\d.]+)px, ?(-?[\d.]+)px\) scale\(([\d.]+)\)/.exec(dom.container.querySelector<HTMLElement>('.react-flow__viewport')!.style.transform)!.map(Number)
    expect(Number(dom.container.querySelector('text')!.getAttribute('y')) * zoom! + y!).toBeLessThan(498)
    dom.rerender(createElement(Page, { flow: flowOf([...done(5), card('Fix', 'live')], 'held', '2 fixes needed') }))
    expect([arrows(dom), words(dom)]).toEqual([['bright', 'bright', 'faint', 'active'], ['2 fixes needed']])
    // An arrow back needs both its slots.
    const { back, slots } = flowOf(TWO_LIVE)
    dom.rerender(createElement(Page, { flow: { slots: slots.slice(1, 2), back: back! } }))
    expect([arrows(dom), dom.queryByText('sends work back')]).toEqual([[], null])
  })
})

/** A press on `el` that goes 60 px. Answers whether the browser may do its own part of the press, and what has the focus then. */
function drag(el: Element, button: number) {
  const page = document.defaultView!
  const send = (to: Element | Window, type: string, clientX: number) => {
    const event = new MouseEvent(type, { bubbles: true, cancelable: true, button, clientX, clientY: 100 })
    // The canvas's own drag needs the window of a real mouse event, and jsdom takes none here.
    Object.defineProperty(event, 'view', { value: page })
    return fireEvent(to, event)
  }
  const press = [send(el, 'mousedown', 100), document.activeElement]
  send(page, 'mousemove', 110)
  send(page, 'mousemove', 160)
  send(page, 'mouseup', 160)
  return press
}

describe('a press on a card', () => {
  const asks = card('Asks', 'you', { ...log('asks'), terminal: 'm' })
  const flow = flowOf([...done(2), asks, card('One', 'live', log('one')), card('Later', 'wait')])

  it('opens what the card has, by click and by key, and once for a held key', async () => {
    const onPress = vi.fn()
    const dom = draw({ flow, onPress })
    const rows: [RegExp, Press][] = [
      [/Draft/, { kind: 'terminal', card: 'Draft', session: 'own' }],
      [/2/, { kind: 'list', slot: 'build' }],
      [/Asks/, { kind: 'terminal', card: 'Asks', session: 'm' }],
      [/One/, { kind: 'terminal', card: 'One', session: 'own' }],
      [/Later/, { kind: 'terminal', card: 'Later', session: 'own' }],
      [/Check/, { kind: 'terminal', card: 'Check', session: 'own' }],
      [/Ship/, { kind: 'terminal', card: 'Ship', session: 'own' }],
    ]
    const buttons = () => inCanvas(dom, 'canvas-card').filter((e) => e.tagName === 'BUTTON')
    // In reading order, so the Tab key goes from one to the next.
    expect(buttons()).toEqual(rows.map(([name]) => dom.getByRole('button', { name })))
    for (const [name, press] of rows) {
      const button = dom.getByRole('button', { name })
      onPress.mockClear()
      // Not `user.click`: its press has no window, which the canvas's own drag needs.
      fireEvent.click(button)
      button.focus()
      await dom.user.keyboard('{Enter}')
      expect(onPress.mock.calls, press.kind).toEqual([[press], [press]])
      // A held key: the browser presses again for each repeat that nothing stops.
      expect(fireEvent.keyDown(button, { key: 'Enter', repeat: true })).toBe(false)
    }

    // In every state, also one that never had an agent.
    const states: CardState[] = ['wait', 'live', 'held', 'idle', 'you', 'blocked', 'done', 'skipped', 'unknown']
    dom.rerender(createElement(Page, { flow: flowOf(states.map((s) => card(`Card ${s}`, s))) }))
    expect(buttons().slice(1, -2).map((b) => b.dataset['state'])).toEqual(states)
    // The browser version has no terminal: only the stack opens.
    dom.rerender(createElement(Page, { flow, sessions: new Map() }))
    expect(buttons().map((b) => b.textContent)).toEqual([expect.stringMatching(/opens the list$/)])
  })

  it('never drags the flow, on a button or not, and a press on the empty background does', () => {
    const dom = draw({ flow })
    const view = () => dom.container.querySelector<HTMLElement>('.react-flow__viewport')!.style.transform
    /** Whether the view moved by a press on `el` that goes 60 px. */
    const pans = (el: Element, button = 0) => {
      const before = view()
      drag(el, button)
      return view() !== before
    }
    const cards = () => inCanvas(dom, 'canvas-card').map((e) => [pans(e), pans(e, 1)])
    const none = inCanvas(dom, 'canvas-card').map(() => [false, false])
    expect(cards()).toEqual(none)
    // The shared background of a slot is part of the empty one.
    expect([pans(inCanvas(dom, 'slot-background')[0]!), pans(dom.container.querySelector('.react-flow__pane')!)]).toEqual([true, true])
    dom.rerender(createElement(Page, { flow, sessions: new Map() }))
    expect(inCanvas(dom, 'canvas-card').filter((e) => e.tagName === 'DIV')).toHaveLength(6)
    expect(cards()).toEqual(none)
    // A press on a node that takes none goes through it to the pane.
    const through = (slot: string) => new Set(inCanvas(dom, slot).map((e) => e.closest<HTMLElement>('.react-flow__node')!.style.pointerEvents === 'none'))
    expect([[...through('canvas-card')], [...through('slot-background')]]).toEqual([[false], [true]])
  })

  // The browser's own scroll by the middle button moves the page, so also the card. jsdom has none: this pins what stops it.
  it('with the middle button never scrolls the page, and takes the focus out of the terminal, where the button pastes on Linux', () => {
    const dom = draw({ flow })
    const terminal = document.body.appendChild(document.createElement('textarea'))
    const press = (el: Element, button: number) => {
      terminal.focus()
      return drag(el, button)
    }
    const canvas = dom.getByRole('group', { name: 'Run flow canvas' })
    const asks = dom.getByRole('button', { name: /Asks/ })
    const pane = dom.container.querySelector('.react-flow__pane')!
    try {
      expect([press(asks.querySelector('span')!, 1), press(inCanvas(dom, 'slot-background')[0]!, 1), press(pane, 1)]).toEqual([[false, asks], [false, canvas], [false, canvas]])
      // The left button keeps all that the browser does.
      expect([press(asks, 0)[0], press(pane, 0)[0]]).toEqual([true, true])
    } finally {
      terminal.remove()
    }
  })

  it('marks what is open and keeps it in view in the narrow box, in place of the current card', async () => {
    const dom = draw({ flow })
    const open = (opened: string | undefined, to: number) => {
      width = to
      dom.rerender(createElement(Page, { flow, opened, slide: { to: to + 2, on: false } }))
      for (const answer of tell) answer()
    }
    const middle = (el: Element) => leftOf(el) + 94
    const asked = () => dom.getByRole('button', { name: /Asks/ })
    const check = () => dom.getByRole('button', { name: /Check/ })
    open('Check', 318)
    expect([check().getAttribute('aria-expanded'), asked().getAttribute('aria-expanded')]).toEqual(['true', 'false'])
    expect(middle(check())).toBe(159)
    // The current card is the one that asks. The zoom bar still goes there.
    await dom.user.click(dom.getByRole('button', { name: 'Go to the current step' }))
    expect(middle(asked())).toBe(159)
    open('Check', 300)
    open('Check', 318)
    expect(middle(check())).toBe(159)
    // A card on the stack is where its stack is, and one that is gone gives way to the current card.
    open('Done 1', 318)
    expect(middle(dom.getByRole('button', { name: /2/ }))).toBe(159)
    open(stackId('build'), 318)
    expect(dom.getByRole('button', { name: /2/ }).getAttribute('aria-expanded')).toBe('true')
    open('Gone', 318)
    expect(middle(asked())).toBe(159)
  })
})

describe('the list for a screen reader', () => {
  it('has each card and the stack once, in order, then the words of the arrow back', () => {
    const dom = draw({ flow: flowOf(TWO_LIVE) })
    /** What a screen reader meets: no hidden part, and an owned button in its place in the list. */
    const read = (node: Node): string => {
      if (node.nodeType === Node.TEXT_NODE) return node.textContent!
      if (!(node instanceof Element) || node.getAttribute('aria-hidden') === 'true' || node.getAttribute('data-slot') === 'flow-canvas') return ''
      // A list of ids, so an id with a space names nothing.
      const owned = node.getAttribute('aria-owns')?.split(' ') ?? []
      return [...node.childNodes].map(read).join('') + owned.map((id) => document.getElementById(id)?.textContent).join('')
    }
    const text = read(dom.container)
    const met = ['Draft', 'Done 5', 'One', 'Two', 'Check', 'Ship', 'sends work back']
    const places = met.map((name) => {
      // Its label and its detail, and no second time.
      expect(text.split(name).length - 1, name).toBe(name === 'sends work back' ? 1 : 2)
      return text.indexOf(name)
    })
    expect(places).toEqual([...places].sort((a, b) => a - b))
    expect(text).not.toContain('Done 4')
    // The canvas gives it only the buttons.
    for (const el of [...inCanvas(dom, 'canvas-card'), ...inCanvas(dom, 'flow-edge')]) expect(el.closest('[aria-hidden="true"]') === null, el.textContent!).toBe(el.tagName === 'BUTTON')
  })
})
