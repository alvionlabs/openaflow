import { describe, expect, it } from 'vitest'
import type { CardFlow, CardState, FlowCard } from '@openaflow/model'
import { cardFor, cardSegments, cardSessions, cardSummary, listOf, workOf } from './card-view.ts'

const card = (key: string, state: CardState, over: Partial<FlowCard> = {}): FlowCard => ({ key, label: key, who: { icon: 'claude', name: 'Claude' }, state, detail: `${key} detail`, ...over })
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
      // At rest, but open: the run is still there.
      [flowOf(['done'], ['idle']), ['done', 'current'], '1.0'],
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

  it('gives each card the session that it waits in, else that of its agent, else the own one of the run', () => {
    const agent = (terminal?: string) => ({ log: { agent: 'x', ...(terminal === undefined ? {} : { terminal }) } })
    const cards = [card('asks', 'you', { ...agent('one'), terminal: 'two' }), card('old', 'done', agent('one')), card('elsewhere', 'live', agent('gone')), card('lost', 'unknown', agent()), card('merge', 'wait')]
    const flow: CardFlow = { slots: [{ key: 's', cards }] }
    // As the page does: a session that it doesn't have gives its own one.
    const shows = (asked?: string) => (asked === 'one' ? 'one' : 'two')
    expect([...cardSessions(flow, shows)]).toEqual([['asks', 'two'], ['old', 'one'], ['elsewhere', 'two'], ['lost', 'two'], ['merge', 'two']])
    // A run with no session, and the browser version.
    expect([...cardSessions(flow, () => undefined)]).toEqual([])
  })

  it('lists the finished cards of a slot, newest first, also the last one that is left', () => {
    const slot = (...cards: FlowCard[]): CardFlow => ({ slots: [{ key: 's', cards }] })
    const [a, b, c] = [card('a', 'done', { endedAt: 1 }), card('b', 'done', { endedAt: 2 }), card('c', 'live')]
    const keys = (flow: CardFlow) => listOf(flow, 's').map((x) => x.key)
    expect([keys(slot(a, b, c)), keys(slot(a, c)), keys(slot(c)), keys({ slots: [] })]).toEqual([['b', 'a'], ['a'], [], []])
  })

  it('says the time of a card once', () => {
    const at = (detail: string, time?: string) => workOf(card('a', 'live', { detail, log: { agent: 'x', ...(time === undefined ? {} : { time }) } }))
    expect([at('True states', '1 min so far'), at('6 min', '6 min so far'), at('True states')]).toEqual([{ text: 'True states', time: '1 min so far' }, { text: '6 min' }, { text: 'True states' }])
  })
})
