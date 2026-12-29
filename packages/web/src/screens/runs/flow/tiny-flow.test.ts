// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { within } from '@testing-library/react'
import { createElement, Fragment } from 'react'
import { sentBack, settleCards, type CardFlow, type FlowCard, type StepsState, type WaitingSession } from '@openaflow/model'
import { renderDom } from '../../../../test/dom.ts'
import { ArchivedRunPage } from '../../archive/ArchivedRunPage.tsx'
import { ProgressStrip } from '../header/ProgressStrip.tsx'
import { useCanvasHeight } from './canvas-height.ts'
import { cardSegments, flowTone } from './card-view.ts'
import { RunFlow } from './RunFlow.tsx'

// A second way of working, only here: one agent, then one PR. It proves that the page draws any cards.

type Work = { agent?: 'works' | 'ended'; pr?: 'open' | 'merged' }

const card = (key: string, state: FlowCard['state'], over: Partial<FlowCard> = {}): FlowCard => ({ key, label: key, who: { icon: 'claude', name: 'Claude' }, state, detail: '', ...over })

/** Its whole translator. */
const translate = ({ agent, pr }: Work): CardFlow =>
  agent === undefined
    ? { slots: [{ key: 'start', cards: [card('Start', 'wait')] }] }
    : {
        slots: [
          { key: 'write', cards: [card('Writer', agent === 'works' ? 'live' : 'done', { log: { agent: 'w' } })] },
          { key: 'pr', cards: [card('PR', pr === 'open' ? 'you' : pr ? 'done' : 'wait', { who: { icon: 'person', name: 'you' }, ...(pr === 'open' ? { waitsOnPr: true } : {}) })] },
        ],
      }

/** A third one: work that another agent checks and sends back. */
const checked = ({ writes, times, is }: { writes?: true; times: number; is?: 'needed' | 'made' }): CardFlow => ({
  slots: [
    { key: 'write', cards: [card('Writer', writes ? 'live' : 'done')] },
    { key: 'check', cards: [card('Check', is === 'needed' ? 'held' : 'live')] },
  ],
  back: sentBack('check', 'write', { times, fixes: 1, ...(is === undefined ? {} : { is }) }),
})

const Page = ({ work, state, session }: { work: Work; state: StepsState; session?: WaitingSession | undefined }) => {
  const flow = settleCards(translate(work), state, session)
  const canvas = useCanvasHeight(window.localStorage)
  return createElement(Fragment, null, createElement(ProgressStrip, { segments: cardSegments(flow) }), createElement(RunFlow, { flow, canvas, tone: flowTone(state) }))
}

describe("a flow that is not pod's", () => {
  it('goes from Start through a question to a merged PR, on the flow box and the strip', () => {
    const question: WaitingSession = { marker: 'm', is: 'asking', says: 'has a question' }
    const moments: [Work, StepsState, WaitingSession | undefined, string[], string | undefined, string | undefined][] = [
      [{}, 'running', undefined, ['live'], undefined, undefined],
      [{ agent: 'works' }, 'needs-you', question, ['you', 'wait'], '0 of 2 steps done', 'needs-you'],
      [{ agent: 'works' }, 'running', undefined, ['live', 'wait'], '0 of 2 steps done', undefined],
      [{ agent: 'ended' }, 'running', undefined, ['done', 'live'], '1 of 2 steps done', undefined],
      [{ agent: 'ended', pr: 'open' }, 'needs-you', undefined, ['done', 'you'], '1 of 2 steps done', 'needs-you'],
      [{ agent: 'ended', pr: 'merged' }, 'idle', undefined, ['done', 'done'], '2 of 2 steps done', undefined],
    ]
    const page = ([work, state, session]: (typeof moments)[number]) => createElement(Page, { work, state, session })
    const dom = renderDom(page(moments[0]!))
    const box = () => dom.container.querySelector<HTMLElement>('[data-slot="flow-canvas"]')!
    const first = box()
    for (const moment of moments) {
      dom.rerender(page(moment))
      const cards = [...dom.container.querySelectorAll<HTMLElement>('[data-slot="flow-card"]')]
      expect(cards.map((c) => c.dataset['state'])).toEqual(moment[3])
      expect(dom.queryByRole('img')?.getAttribute('aria-label')).toBe(moment[4])
      expect(box().dataset['tone']).toBe(moment[5])
      if (moment[2]) expect(cards[0]!.textContent).toContain('has a question')
    }
    expect(box()).toBe(first)
  })

  it('counts the work that goes back from the second time on, with one arrow', () => {
    const Box = ({ flow }: { flow: CardFlow }) => createElement(RunFlow, { flow, canvas: useCanvasHeight(window.localStorage), tone: undefined })
    const dom = renderDom(createElement(Box, { flow: checked({ times: 0 }) }))
    const words = () => dom.container.querySelector('[data-slot="flow-slot"]')!.closest('ol')!.parentElement!.nextElementSibling?.textContent
    const says = (work: Parameters<typeof checked>[0]) => {
      dom.rerender(createElement(Box, { flow: checked(work) }))
      return words()
    }
    expect(words()).toBe('fixes, if needed')
    expect(says({ writes: true, times: 1, is: 'needed' })).toBe('1 fix needed')
    expect(says({ writes: true, times: 3, is: 'needed' })).toBe('1 fix needed · 3rd time')
    expect(says({ times: 3, is: 'made' })).toBe('1 fix made · 3rd time')
  })

  it('gives a stack words of its own, which no single card has', () => {
    const Box = ({ writers }: { writers: FlowCard[] }) =>
      createElement(RunFlow, { flow: settleCards({ slots: [{ key: 'write', cards: writers, stackSays: 'all texts are checked' }] }, 'running'), canvas: useCanvasHeight(window.localStorage), tone: undefined })
    const [first, second, late] = [card('First', 'done', { detail: 'the intro' }), card('Second', 'done', { detail: 'the end' }), card('Late', 'live', { detail: 'the title' })]
    const dom = renderDom(createElement(Box, { writers: [first, late] }))
    const texts = () => [...dom.container.querySelectorAll('[data-slot="flow-card"]')].map((c) => c.textContent)
    expect(texts()).toEqual([expect.stringContaining('the intro'), expect.stringContaining('the title')])
    dom.rerender(createElement(Box, { writers: [first, second, late] }))
    expect(texts()).toEqual([expect.stringContaining('all texts are checked'), expect.stringContaining('the title')])
    expect(texts()[0]).not.toContain('the end')
  })

  it('ends finished, with the green border, and shows the same on the archived page', async () => {
    const flow = settleCards(translate({ agent: 'ended', pr: 'merged' }), 'idle')
    const id = 'tiny'
    const ran = { id, repo: 'r', name: 'Tiny', about: 'Work', startedAt: 1, endedAt: 2, by: 'finish', left: [], flow }
    Object.assign(window, { openaflow: { events: () => () => {}, request: async () => ({ status: 200, body: JSON.stringify(ran) }) } })
    const Archived = () => createElement(ArchivedRunPage, { id, canvas: useCanvasHeight(window.localStorage), now: 3, live: () => undefined, onOpen: () => {} })
    const dom = renderDom(createElement(Archived))
    await dom.waitFor(() => expect(dom.container.querySelector('[data-slot="flow-canvas"]')).not.toBeNull())
    delete (window as { openaflow?: unknown }).openaflow
    expect(dom.container.querySelector('[data-slot="flow-canvas"]')!.getAttribute('data-tone')).toBe('finished')
    expect([...dom.container.querySelectorAll<HTMLElement>('[data-slot="flow-card"]')].map((c) => c.dataset['state'])).toEqual(['done', 'done'])
    expect(within(dom.getByRole('region', { name: 'Run flow' })).getByText('finished')).toBeTruthy()
  })
})
