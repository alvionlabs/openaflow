import { describe, expect, it } from 'vitest'
import { HEIGHT_KEY, dragHeight, keyHeight, readHeight, saveHeight } from './canvas-height.ts'

const store = (value?: string) => {
  const data = new Map(value === undefined ? [] : [[HEIGHT_KEY, value]])
  return { data, getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v), removeItem: (k: string) => void data.delete(k) }
}
const no = () => {
  throw new Error('SecurityError')
}
const broken = { getItem: no, setItem: no, removeItem: no }

describe('canvas height', () => {
  it('reads and saves a height from 300 to 600 px, and 400 px for anything it cannot read', () => {
    for (const [stored, height] of [['540', 540], ['299', 300], ['-300', 300], ['9000', 600]] as const) expect(readHeight(store(stored)), stored).toBe(height)
    for (const junk of [undefined, '', 'tall', '300px', 'NaN', 'Infinity', '{}']) expect(readHeight(store(junk)), junk).toBe(400)
    const s = store()
    saveHeight(s, 9000)
    expect(s.data.get(HEIGHT_KEY)).toBe('600')
    // A browser that blocks its storage.
    expect(readHeight(broken)).toBe(400)
    expect(() => saveHeight(broken, 300)).not.toThrow()
    expect(readHeight(undefined)).toBe(400)
  })

  it('a drag adds its distance, and a key steps or resets; both stop at the ends', () => {
    expect([dragHeight(400, 50.4), dragHeight(400, -1000), dragHeight(400, 1000)]).toEqual([450, 300, 600])
    expect([keyHeight(400, 'ArrowDown'), keyHeight(400, 'ArrowUp'), keyHeight(540, 'Home')]).toEqual([416, 384, 400])
    expect([keyHeight(600, 'ArrowDown'), keyHeight(300, 'ArrowUp')]).toEqual([600, 300])
    for (const key of ['ArrowLeft', 'ArrowRight', 'Tab', 'Enter']) expect(keyHeight(400, key), key).toBeUndefined()
  })
})
