import { describe, expect, it } from 'vitest'
import { settleSteps, type Stage, type Step, type StepsState, type StepState, type WaitingSession } from './steps.ts'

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
