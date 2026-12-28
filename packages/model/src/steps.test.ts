import { describe, expect, it } from 'vitest'
import {
  currentCard,
  isReached,
  settleCards,
  settleSteps,
  slotParts,
  type CardFlow,
  type CardState,
  type FlowCard,
  type Stage,
  type Step,
  type StepsState,
  type StepState,
  type WaitingSession,
} from './steps.ts'

const step = (state: StepState, over: Partial<Step> = {}): Step => ({ key: state, label: state, state, detail: 'as it was', ...over })
const PR = { waitsOnPr: true, merge: { number: 7 } } as const
const DETOUR = { detourOf: 's:done' }
const asks: WaitingSession = { marker: 'm1', is: 'asking', says: 'has a question' }
const stopped: WaitingSession = { marker: 'm2', is: 'stopped', says: 'was interrupted' }

/** The steps, in two stages, once settled. */
const settled = (steps: Step[], state: StepsState, session?: WaitingSession): Step[] => {
  const stages: Stage[] = [
    { key: 's', caption: 'S', steps: steps.slice(0, 2) },
    { key: 't', caption: 'T', steps: steps.slice(2) },
  ]
  const out = settleSteps(stages, state, session)
  expect(out.map((s) => [s.key, s.caption])).toEqual([['s', 'S'], ['t', 'T']])
  return out.flatMap((s) => s.steps)
}
const states = (...args: Parameters<typeof settled>) => settled(...args).map((s) => s.state)

describe('the steps agree with the state of the run', () => {
  it('works between two agents: the next step is live, and never a detour', () => {
    const steps = [step('done'), step('wait', DETOUR), step('wait'), step('wait')]
    expect(states(steps, 'running')).toEqual(['done', 'wait', 'live', 'wait'])
    expect(settled(steps, 'running')[2]!.detail).toMatch(/prepares/)
    // One that waits before a step that ran is passed over.
    expect(states([step('wait'), step('unknown'), step('wait')], 'running')).toEqual(['wait', 'unknown', 'live'])
    // Live steps are one parallel group, and all stay.
    const live = [step('done'), step('live'), step('live'), step('wait')]
    expect(settled(live, 'running')).toEqual(live)
  })

  it('works with every step done: the last one is live, and it finishes up', () => {
    const steps = settled([step('done'), step('done'), step('skipped', DETOUR)], 'running')
    expect(steps.map((s) => s.state)).toEqual(['done', 'live', 'skipped'])
    expect(steps[1]!.detail).toMatch(/finishes/)
  })

  it('asks: the current step needs you in its terminal, also beside a PR that waits', () => {
    expect(settled([step('done'), step('live'), step('wait')], 'needs-you', asks)[1]).toEqual({ ...step('live'), state: 'you', detail: 'has a question', terminal: 'm1' })
    const beside = settled([step('done'), step('you', PR), step('wait')], 'needs-you', asks)
    expect(beside[1]).toEqual(step('you', PR))
    expect(beside[2]).toMatchObject({ state: 'you', detail: 'has a question', terminal: 'm1' })
    // No other step is left: the question comes before the PR, which then doesn't hold the step.
    expect(settled([step('done'), step('you', PR)], 'needs-you', asks)[1]).toEqual({ ...step('you'), detail: 'has a question', terminal: 'm1' })
    // An orange step comes before a live one.
    expect(settled([step('live'), step('you'), step('wait')], 'needs-you', asks).map((s) => s.terminal)).toEqual([undefined, 'm1', undefined])
  })

  it('stopped: the current step needs you in its terminal, and a PR that waits needs no terminal', () => {
    for (const second of ['wait', 'you'] as const) {
      expect(settled([step('done'), step(second), step('wait')], 'needs-you', stopped)[1], second).toMatchObject({ state: 'you', detail: 'was interrupted', terminal: 'm2' })
    }
    const pr = [step('done'), step('you', PR), step('wait')]
    expect(settled(pr, 'needs-you', stopped)).toEqual(pr)
    // Nothing says which session: the step is orange all the same.
    const none = settled([step('done'), step('wait')], 'needs-you')
    expect(none[1]!.state).toBe('you')
    expect(none[1]).not.toHaveProperty('terminal')
  })

  it('blocked: a step is blocked, unless one says already where the run stands', () => {
    expect(states([step('done'), step('live'), step('wait')], 'blocked')).toEqual(['done', 'blocked', 'wait'])
    for (const held of [step('blocked'), step('you', PR)]) expect(settled([step('done'), step('wait'), held], 'blocked', stopped)[2]).toEqual(held)
  })

  it('idle: nothing changes, and no step is live', () => {
    const steps = [step('done'), step('unknown'), step('wait')]
    expect(settled(steps, 'idle', stopped)).toEqual(steps)
    expect(states([step('done'), step('live')], 'idle')).toEqual(['done', 'unknown'])
    expect(settleSteps([], 'running')).toEqual([])
  })
})

const card = (key: string, state: CardState, over: Partial<FlowCard> = {}): FlowCard => ({ key, label: key, who: { icon: 'ai', name: 'Claude' }, state, detail: 'as it was', ...over })
/** One slot for each list of cards. */
const flow = (...slots: FlowCard[][]): CardFlow => ({ slots: slots.map((cards, i) => ({ key: `s${i}`, cards })) })
const keys = (cards: FlowCard[]) => cards.map((c) => c.key)
const cardsOf = (f: CardFlow) => f.slots.flatMap((s) => s.cards)
const cardStates = (...args: Parameters<typeof settleCards>) => cardsOf(settleCards(...args)).map((c) => c.state)

describe('the stack', () => {
  it('has the done cards from two on, with the last to finish on top', () => {
    const others = (['held', 'you', 'blocked', 'unknown', 'live', 'wait', 'skipped'] as const).map((s) => card(s, s, { endedAt: 99 }))
    const done = [card('a', 'done', { endedAt: 2 }), card('b', 'done'), card('c', 'done', { endedAt: 3 }), card('d', 'done'), card('e', 'done', { endedAt: 3 })]
    const slot = { key: 's', cards: [done[0]!, ...others, ...done.slice(1)] }
    const parts = slotParts(slot)
    // Without a time a card is below the others, and the later in the list is above on a tie.
    expect(keys(parts.stack)).toEqual(['e', 'c', 'a', 'd', 'b'])
    expect(parts.cards).toEqual(others)
    expect(keys(slot.cards)[0]).toBe('a')
    const one = [done[0]!, ...others]
    expect(slotParts({ key: 's', cards: one })).toEqual({ stack: [], cards: one })
  })
})

describe('the path', () => {
  it('is bright up to the last slot that began or is held, also past a skipped one', () => {
    const bright = (...states: CardState[]) => {
      const f = flow(...states.map((s, i) => [card(`${i}`, s)]))
      return f.slots.map((_, i) => isReached(f, i))
    }
    expect(bright('done', 'skipped', 'live', 'skipped', 'wait')).toEqual([true, true, true, false, false])
    for (const state of ['done', 'live', 'you', 'blocked', 'unknown', 'held'] as const) expect(bright('wait', state, 'wait'), state).toEqual([true, true, false])
    // Any card of the slot is enough.
    expect(isReached(flow([card('a', 'wait'), card('b', 'live')]), 0)).toBe(true)
  })
})

describe('which card asks', () => {
  const log = (agent: string, terminal?: string) => ({ log: { agent, ...(terminal ? { terminal } : {}) } })
  const working = flow(
    [card('plan', 'done', log('a0', 'm1'))],
    [card('one', 'live', log('a1', 'm1')), card('two', 'live', log('a2')), card('other', 'live', log('a3', 'm9')), card('bare', 'live')],
    [card('next', 'wait')],
  )
  const orange = (f: CardFlow, session: WaitingSession, state: StepsState = 'needs-you') => keys(cardsOf(settleCards(f, state, session)).filter((c) => c.state === 'you' && c.terminal === 'm1'))

  it('is the named agent alone', () => {
    for (const state of ['needs-you', 'blocked'] as const) expect(orange(working, { ...asks, agents: ['a2', 'gone'] }, state)).toEqual(['two'])
    expect(orange(working, { ...asks, agents: ['a1', 'a2'] })).toEqual(['one', 'two'])
    const asked = settleCards(working, 'needs-you', { ...asks, agents: ['a1'] }).slots[1]!.cards[0]
    expect(asked).toEqual({ ...card('one', 'you', log('a1', 'm1')), detail: 'has a question', terminal: 'm1' })
  })

  it('is each working agent of the session when nobody knows', () => {
    // An agent with a finished card can't be the one that asks.
    for (const agents of [undefined, [], ['gone'], ['a0']]) expect(orange(working, { ...asks, ...(agents ? { agents } : {}) }), `${agents}`).toEqual(['one', 'two'])
  })

  it('is the current card when no agent works', () => {
    expect(orange(flow([card('a', 'done')], [card('b', 'held')], [card('c', 'wait')]), asks)).toEqual(['b'])
    expect(orange(flow([card('a', 'live')], [card('b', 'wait')]), asks)).toEqual(['a'])
    // A PR keeps its own card, unless no other is left.
    const beside = flow([card('pr', 'you', { waitsOnPr: true })], [card('b', 'wait')])
    expect(orange(beside, asks)).toEqual(['b'])
    expect(settleCards(beside, 'needs-you', asks).slots[0]).toEqual(beside.slots[0])
    const last = settleCards(flow([card('a', 'done')], [card('pr', 'you', { waitsOnPr: true })], [card('c', 'skipped')]), 'needs-you', asks)
    expect(last.slots[1]!.cards[0]).toEqual({ ...card('pr', 'you'), detail: 'has a question', terminal: 'm1' })
  })
})

describe('the cards agree with the state of the run', () => {
  it('works: a card is always live, and parallel ones all stay', () => {
    expect(cardStates(flow([card('a', 'done')], [card('b', 'wait')], [card('c', 'wait')]), 'running')).toEqual(['done', 'live', 'wait'])
    expect(cardStates(flow([card('a', 'done'), card('fix', 'done')], [card('b', 'held')], [card('c', 'wait')]), 'running')).toEqual(['done', 'done', 'live', 'wait'])
    expect(cardStates(flow([card('a', 'done', { endedAt: 5 })], [card('b', 'skipped')]), 'running')).toEqual(['live', 'skipped'])
    const parallel = { ...flow([card('a', 'live'), card('b', 'live')], [card('c', 'held')]), back: { from: 's1', to: 's0', rest: 'at rest', active: 'now' } }
    expect(settleCards(parallel, 'running')).toEqual(parallel)
  })

  it('idle: no card is live, and no work goes back', () => {
    const back = { from: 's1', to: 's0', rest: 'at rest' }
    const idle = settleCards({ ...flow([card('a', 'live'), card('b', 'live')], [card('c', 'held')]), back: { ...back, active: 'now' } }, 'idle')
    expect(cardsOf(idle).map((c) => c.state)).toEqual(['unknown', 'unknown', 'held'])
    expect(idle.back).toEqual(back)
    expect(settleCards(flow(), 'running')).toEqual(flow())
  })

  it('stopped or blocked: a card says so, unless one does already', () => {
    const held = flow([card('a', 'done')], [card('b', 'held')])
    expect(settleCards(held, 'needs-you', stopped).slots[1]!.cards[0]).toMatchObject({ state: 'you', detail: 'was interrupted', terminal: 'm2' })
    expect(cardStates(held, 'needs-you')).toEqual(['done', 'you'])
    expect(cardStates(held, 'blocked')).toEqual(['done', 'blocked'])
    expect(settleCards(flow([card('a', 'you')]), 'needs-you', stopped).slots[0]!.cards[0]).toMatchObject({ state: 'you', terminal: 'm2' })
    // A stop never takes the PR from its card, also when that is the last one.
    for (const after of [[card('b', 'wait')], []]) {
      const pr = flow([card('pr', 'you', { waitsOnPr: true })], after)
      expect(settleCards(pr, 'needs-you', stopped)).toEqual(pr)
    }
  })

  it('is at the card that needs the user first, then at the one that works, then at the next one', () => {
    const pr = card('pr', 'you', { waitsOnPr: true })
    const rest = [card('w', 'wait'), card('z', 'skipped')]
    const at = (...cards: FlowCard[]) => currentCard(flow(cards, rest))?.key
    expect(at(card('l', 'live'), pr, card('b', 'blocked'))).toBe('b')
    expect(at(card('l', 'live'), pr)).toBe('pr')
    expect(at(card('h', 'held'), card('l', 'live'))).toBe('l')
    expect(at(card('h', 'held'), card('u', 'unknown'))).toBe('w')
    expect(currentCard(flow([card('h', 'held'), card('d', 'done')], [card('z', 'skipped')]))?.key).toBe('d')
  })
})
