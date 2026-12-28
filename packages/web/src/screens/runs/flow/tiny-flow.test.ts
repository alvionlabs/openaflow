// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { createElement, Fragment } from 'react'
import { settleCards, type CardFlow, type FlowCard, type StepsState, type WaitingSession } from '@openaflow/model'
import { renderDom } from '../../../../test/dom.ts'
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
})
