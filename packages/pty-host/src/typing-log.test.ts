import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { createTypingLog, KEYS_MAX } from './typing-log.ts'

const T0 = 1_000_000
beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(T0)
})
afterEach(() => {
  vi.useRealTimers()
})

/** The kinds one chunk adds to a new log. */
const kinds = (data: string) => {
  const log = createTypingLog()
  log.note(data)
  expect(log.seq(), JSON.stringify(data)).toBe(log.keys().length)
  return log.keys().map((k) => k.kind)
}
/** Notes each key at its time, in ms after T0. */
const typed = (keys: [number, string][]) => {
  const log = createTypingLog()
  for (const [ms, data] of keys) {
    vi.setSystemTime(T0 + ms)
    log.note(data)
  }
  return log
}
const at = (log: ReturnType<typeof createTypingLog>) => log.keys().map((k) => [k.at - T0, k.kind])

describe('typing log', () => {
  test('what counts as a key', () => {
    for (const data of ['\r', 'go on\r']) expect(kinds(data), JSON.stringify(data)).toEqual(['enter'])
    for (const data of ['\x1b', '\x03']) expect(kinds(data), JSON.stringify(data)).toEqual(['esc'])
    for (const data of ['0', '9']) expect(kinds(data), data).toEqual(['digit'])
    // Letters, more than one digit, arrows, Backspace, a new line, and pastes, also one that ends in Enter or is one digit.
    for (const data of ['a', '12', '\x1b[A', '\x1bOB', '\x7f', '\n', '\x1b[200~ls\r\x1b[201~', '\x1b[200~1\x1b[201~', '\x1b[200~ls\x1b[201~\r', '\x1b[200~\x1b[I\x1b[201~', 'a\rb', '\x1b\x1b']) {
      expect(kinds(data), JSON.stringify(data)).toEqual(['text'])
    }
    // What the terminal sends by itself, each as xterm sends it.
    const reports = [
      ['focus', '\x1b[I', '\x1b[O'],
      ['device', '\x1b[?1;2c', '\x1b[>0;276;0c', '\x1b[0n', '\x1b[8;30;120t', '\x1b[4;600;800t', '\x1bP>|xterm.js(6.0.0)\x1b\\'],
      ['cursor', '\x1b[12;40R', '\x1b[?12;40R'],
      ['mode', '\x1b[?2026;2$y', '\x1b[4;2$y', '\x1bP1$r0m\x1b\\'],
      ['color', '\x1b]11;rgb:1e1e/1e1e/1e1e\x1b\\', '\x1b]4;1;rgb:cdcd/0000/0000\x07', '\x1b[?997;1n'],
      ['mouse', '\x1b[<0;10;5M', '\x1b[<0;10;5m', '\x1b[M !!'],
    ]
    for (const [name, ...all] of reports) for (const data of all) expect(kinds(data), `${name} ${JSON.stringify(data)}`).toEqual([])
    expect(kinds('')).toEqual([])
    // Several at once are still no key, and a key beside one still counts.
    expect(kinds('\x1b[I\x1b[?1;2c')).toEqual([])
    expect(kinds('\x1b[Ix')).toEqual(['text'])
    expect(kinds('\x1b[I\r')).toEqual(['enter'])
    // A new line in Claude's box, not a send: Alt+Enter, and an Enter right after a backslash, also a pasted one.
    const each = (...chunks: string[]) => typed(chunks.map((data, i) => [i * 2_000, data])).keys().map((k) => k.kind)
    expect.soft(kinds('\x1b\r')).toEqual(['text'])
    expect.soft(kinds('a\\\r')).toEqual(['text'])
    expect.soft(each('\\', '\r')).toEqual(['text', 'text'])
    expect.soft(each('go \\', '\x1b[I', '\r')).toEqual(['text', 'text'])
    expect.soft(each('\x1b[200~a\\\x1b[201~', '\r')).toEqual(['text', 'text'])
    // Any other key after the backslash, that Enter too, makes the next Enter a send again.
    expect.soft(each('\\', 'a', '\r')).toEqual(['text', 'text', 'enter'])
    expect.soft(each('\\', '\r', '\r')).toEqual(['text', 'text', 'enter'])
    // Digits never join: only the first one can be an answer.
    expect.soft(at(typed([[0, '1'], [200, '2']]))).toEqual([[0, 'digit'], [200, 'digit']])
    // Never the text.
    const log = typed([[0, 'my secret'], [10, '\x1b[200~pasted secret\x1b[201~'], [20, 'secret\r']])
    expect(JSON.stringify(log.keys())).not.toContain('secret')
    expect(log.keys().every((k) => Object.keys(k).sort().join() === 'at,kind')).toBe(true)
  })

  test('keys of one kind in one second are one entry, and no key hides behind an Enter', () => {
    // Text keeps its newest time, Enter its first: a prompt between the two then never hides the newer text.
    const log = typed([[0, 'a'], [400, 'b'], [999, 'c'], [1_000, 'd'], [1_100, '\r'], [1_500, '\r'], [1_600, 'e']])
    expect(at(log)).toEqual([[999, 'text'], [1_000, 'text'], [1_100, 'enter'], [1_600, 'text']])
    // Each key grows the sequence, also one that joins an entry.
    expect(log.seq()).toBe(7)
    // The clock went back: a new entry, not one that hides the key.
    expect(at(typed([[5_000, 'a'], [1_000, 'b']]))).toEqual([[5_000, 'text'], [1_000, 'text']])
  })

  test('a full log drops only what a newer text follows', () => {
    const log = typed([[0, '\r'], ...Array.from({ length: KEYS_MAX }, (_, i): [number, string] => [(i + 1) * 1_000, 'a'])])
    expect(log.keys()).toHaveLength(KEYS_MAX)
    expect(log.keys()[0]).toEqual({ at: T0 + 1_000, kind: 'text' })
    // No text after the first one: it stays, so the draft it stands for still shows.
    const menu = typed([[0, 'a'], ...Array.from({ length: KEYS_MAX + 5 }, (_, i): [number, string] => [(i + 1) * 1_000, '\r'])])
    expect(menu.keys()[0]).toEqual({ at: T0, kind: 'text' })
    menu.note('b')
    expect(menu.keys()).toHaveLength(KEYS_MAX)
  })
})
