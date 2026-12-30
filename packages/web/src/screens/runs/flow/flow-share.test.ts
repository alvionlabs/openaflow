import { describe, expect, it } from 'vitest'
import { SHARE_KEY, flowWidth, keyShare, readShare, saveShare, shareOf } from './flow-share.ts'

const store = (value?: string) => {
  const data = new Map(value === undefined ? [] : [[SHARE_KEY, value]])
  return { data, getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v), removeItem: (k: string) => void data.delete(k) }
}
const no = () => {
  throw new Error('SecurityError')
}

describe('flow share', () => {
  it('leaves the flow 320 px and the panel 432 px at least, in every window from 768 px', () => {
    for (const split of [768, 900, 1100, 1600]) {
      for (const drag of [-1000, 0, 100, 500, 5000]) {
        const flow = flowWidth(split, shareOf(split, drag))
        expect(flow, `${drag} in ${split}`).toBeGreaterThanOrEqual(319.99)
        expect(split - 16 - flow, `${drag} in ${split}`).toBeGreaterThanOrEqual(431.99)
      }
    }
    // Inside the ends, the flow is as wide as the drag made it.
    expect(flowWidth(1100, shareOf(1100, 500))).toBeCloseTo(500)
    // A share from a wide window keeps both sides readable in a small one.
    expect([flowWidth(768, 80), flowWidth(768, 5)]).toEqual([320, 320])
  })

  it('a key steps from what shows, or resets', () => {
    expect(flowWidth(1100, keyShare(1100, 40, 'ArrowRight')!)).toBeCloseTo(456)
    expect(flowWidth(1100, keyShare(1100, 40, 'ArrowLeft')!)).toBeCloseTo(424)
    expect(flowWidth(768, keyShare(768, 90, 'ArrowRight')!)).toBeCloseTo(320)
    expect(keyShare(1100, 60, 'Home')).toBe(40)
    expect(keyShare(1100, 40, 'Tab')).toBeUndefined()
  })

  it('remembers the share, and takes the default for anything it cannot read', () => {
    const s = store()
    saveShare(s, 55.123)
    expect(readShare(s)).toBe(55.12)
    for (const junk of [undefined, '', '0', '100', '-5', 'wide', '40%', 'NaN']) expect(readShare(store(junk)), junk).toBe(40)
    const broken = { getItem: no, setItem: no, removeItem: no }
    expect(readShare(broken)).toBe(40)
    expect(() => saveShare(broken, 50)).not.toThrow()
  })
})
