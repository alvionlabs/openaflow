import { describe, expect, it } from 'vitest'
import { CLOSED_KEY, readClosed, saveGroup, type GroupStorage } from './group-memory.ts'

/** A storage in memory, with `value` under the key. */
function memory(value?: string): GroupStorage & { value(): string | null } {
  let stored = value ?? null
  return {
    getItem: (key) => (key === CLOSED_KEY ? stored : null),
    setItem: (key, next) => {
      if (key === CLOSED_KEY) stored = next
    },
    value: () => stored,
  }
}
const kinds = (storage: GroupStorage | null | undefined) => [...readClosed(storage)]
const refuse = () => {
  throw new Error('storage is blocked')
}

describe('the closed groups', () => {
  it('reads closed groups', () => {
    expect(CLOSED_KEY).toBe('openaflow-viewer-closed')
    expect(kinds(memory('["research","plan"]'))).toEqual(['research', 'plan'])
    expect(kinds(memory('["report","design","research","plan"]'))).toEqual(['report', 'design', 'research', 'plan'])
    expect(kinds(memory('["plan","plan"]'))).toEqual(['plan'])
    // Nothing stored, or no storage at all.
    for (const none of [memory(), memory('[]'), null, undefined]) expect(kinds(none)).toEqual([])
    // Malformed JSON, or JSON that is not an array.
    for (const bad of ['', '{', '["plan"', 'null', '"plan"', '3', 'true', '{"0":"plan"}']) expect(kinds(memory(bad)), bad).toEqual([])
    // Unknown kinds, and entries that are no kind at all, are left out.
    expect(kinds(memory('["sprint","research","Plan","toString",null,7,["plan"]]'))).toEqual(['research'])
    expect(kinds({ getItem: refuse, setItem: refuse })).toEqual([])
  })

  it('saves one group', () => {
    const storage = memory()
    saveGroup(storage, 'plan', true)
    expect(storage.value()).toBe('["plan"]')
    // Another window closes Research meanwhile. Each save here leaves it alone.
    storage.setItem(CLOSED_KEY, '["plan","research"]')
    saveGroup(storage, 'design', true)
    expect(JSON.parse(storage.value()!)).toEqual(['plan', 'research', 'design'])
    saveGroup(storage, 'plan', false)
    expect(JSON.parse(storage.value()!)).toEqual(['research', 'design'])
    // The same save again changes nothing.
    saveGroup(storage, 'plan', false)
    saveGroup(storage, 'design', true)
    expect(kinds(storage)).toEqual(['design', 'research'])
    expect(JSON.parse(storage.value()!)).toHaveLength(2)
    // A kind that only a newer app knows stays stored too.
    const newer = memory('["sprint","plan"]')
    saveGroup(newer, 'plan', false)
    expect(newer.value()).toBe('["sprint"]')
    // A value that can't be read is replaced by a good one.
    for (const bad of ['{', 'null', '{"0":"plan"}']) {
      const broken = memory(bad)
      saveGroup(broken, 'report', true)
      expect(broken.value(), bad).toBe('["report"]')
    }
  })

  it('a storage that refuses is ignored', () => {
    expect(() => saveGroup({ getItem: () => '["plan"]', setItem: refuse }, 'report', true)).not.toThrow()
    expect(() => saveGroup({ getItem: refuse, setItem: refuse }, 'report', true)).not.toThrow()
    expect(() => saveGroup(undefined, 'report', true)).not.toThrow()
    // A read that fails must not wipe what is stored: nothing is written.
    const written: string[] = []
    saveGroup({ getItem: refuse, setItem: (_key, value) => void written.push(value) }, 'report', true)
    expect(written).toEqual([])
  })
})
