import { describe, expect, it } from 'vitest'
import type { CardFlow, CardState, FlowCard } from '@openaflow/model'
import { cardFor, cardSegments, cardSummary } from './card-view.ts'

const card = (key: string, state: CardState, over: Partial<FlowCard> = {}): FlowCard => ({ key, label: key, who: { icon: 'ai', name: 'Claude' }, state, detail: `${key} detail`, ...over })
/** One slot for each list of states. A card's key is its place: `1.0` is the first card of the second slot. */
const flowOf = (...slots: CardState[][]): CardFlow => ({ slots: slots.map((states, i) => ({ key: `s${i}`, cards: states.map((state, j) => card(`${i}.${j}`, state)) })) })

describe('the strip and the summary', () => {
  it('has one segment for each slot, and names the current card', () => {
    const moments: [CardFlow, string[], string | undefined][] = [
      [flowOf(['skipped'], ['done'], ['done', 'live', 'live'], ['wait'], ['wait']), ['done', 'done', 'current', 'rest', 'rest'], '2.1'],
      // The review is on hold while the work goes back.
      [flowOf(['skipped'], ['done'], ['done', 'live'], ['held'], ['wait']), ['done', 'done', 'current', 'rest', 'rest'], '2.1'],
      [flowOf(['done'], ['done', 'done'], ['done'], ['you']), ['done', 'done', 'done', 'current'], '3.0'],
      [flowOf(['done'], ['done', 'done']), ['done', 'done'], '1.1'],
      // Nothing after the skipped one began, so it isn't done. An unknown one never is.
      [flowOf(['done'], ['skipped'], ['wait']), ['done', 'rest', 'current'], '2.0'],
      [flowOf(['done', 'unknown'], ['live']), ['rest', 'current'], '1.0'],
      // A slot with no cards isn't on the page.
      [flowOf(['done'], [], ['live']), ['done', 'current'], '2.0'],
      [flowOf(['live']), [], '0.0'],
      [flowOf(), [], undefined],
    ]
    for (const [flow, segments, key] of moments) {
      expect(cardSegments(flow), JSON.stringify(flow)).toEqual(segments)
      expect(cardSummary(flow)?.key).toBe(key)
    }
    expect(cardSummary(flowOf(['done'], ['held']))).toMatchObject({ label: '1.0', detail: '1.0 detail', state: 'held' })
  })

  it('finds the first orange card of a session', () => {
    const flow: CardFlow = { slots: [{ key: 's', cards: [card('a', 'live'), card('b', 'you', { terminal: 'one' }), card('c', 'you', { terminal: 'two' }), card('d', 'you', { terminal: 'two' })] }] }
    expect(['one', 'two', 'three'].map((session) => cardFor(flow, session)?.key)).toEqual(['b', 'c', undefined])
  })
})
