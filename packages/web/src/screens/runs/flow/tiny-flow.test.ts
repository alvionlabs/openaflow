// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { createElement, Fragment } from 'react'
import { settleSteps, type Stage, type StepsState, type WaitingSession } from '@openaflow/model'
import { renderDom } from '../../../../test/dom.ts'
import { ProgressStrip } from '../header/ProgressStrip.tsx'
import { useCanvasHeight } from './canvas-height.ts'
import { flowTone, segments } from './flow-view.ts'
import { RunFlow } from './RunFlow.tsx'

// A second way of working, only here: one agent, then one PR. It proves that the page draws any steps.

type Work = { agent?: 'works' | 'ended'; pr?: 'open' | 'merged' }

/** Its whole translator. */
const translate = ({ agent, pr }: Work): Stage[] => [
  {
    key: 'work',
    caption: 'Work',
    steps: [
      { key: 'start', label: 'Start', state: 'done', detail: 'started' },
      { key: 'write', label: 'Write', state: agent === 'works' ? 'live' : agent ? 'done' : 'wait', detail: '' },
    ],
  },
  {
    key: 'merge',
    caption: 'Merge',
    steps: [{ key: 'pr', label: 'PR', ...(pr === 'open' ? { state: 'you', detail: 'you merge', waitsOnPr: true } : pr ? { state: 'done', detail: 'merged' } : { state: 'wait', detail: 'not open yet' }) }],
  },
]

const Page = ({ work, state, session }: { work: Work; state: StepsState; session?: WaitingSession | undefined }) => {
  const stages = settleSteps(translate(work), state, session)
  const canvas = useCanvasHeight(window.localStorage)
  return createElement(Fragment, null, createElement(ProgressStrip, { segments: segments(stages) }), createElement(RunFlow, { stages, canvas, tone: flowTone(state) }))
}

describe("a flow that is not pod's", () => {
  it('goes from Start through a question to a merged PR, on the flow box and the strip', () => {
    const question: WaitingSession = { marker: 'm', is: 'asking', says: 'has a question' }
    const moments: [Work, StepsState, WaitingSession | undefined, string[], string, string | undefined][] = [
      [{}, 'running', undefined, ['done', 'live', 'wait'], '1 of 3 steps done', undefined],
      [{ agent: 'works' }, 'needs-you', question, ['done', 'you', 'wait'], '1 of 3 steps done', 'needs-you'],
      [{ agent: 'works' }, 'running', undefined, ['done', 'live', 'wait'], '1 of 3 steps done', undefined],
      [{ agent: 'ended' }, 'running', undefined, ['done', 'done', 'live'], '2 of 3 steps done', undefined],
      [{ agent: 'ended', pr: 'open' }, 'needs-you', undefined, ['done', 'done', 'you'], '2 of 3 steps done', 'needs-you'],
      [{ agent: 'ended', pr: 'merged' }, 'idle', undefined, ['done', 'done', 'done'], '3 of 3 steps done', undefined],
    ]
    const page = ([work, state, session]: (typeof moments)[number]) => createElement(Page, { work, state, session })
    const dom = renderDom(page(moments[0]!))
    const box = () => dom.container.querySelector<HTMLElement>('[data-slot="flow-canvas"]')!
    const first = box()
    for (const moment of moments) {
      dom.rerender(page(moment))
      const cards = [...dom.container.querySelectorAll<HTMLElement>('[data-slot="flow-step"]')]
      expect(cards.map((c) => c.dataset['state'])).toEqual(moment[3])
      expect(dom.getByRole('img', { name: moment[4] })).toBeTruthy()
      expect(box().dataset['tone']).toBe(moment[5])
      if (moment[2]) expect(cards[1]!.textContent).toContain('has a question')
    }
    expect(box()).toBe(first)
  })
})
