// The keys a user typed into one session: when and what kind, never the text, and in memory only. The server reads it
// to tell whether text may be half typed. The rules are in .openaflow/workflows/claude-pod/state/sprints/archive/card-actions.md (§5).

import type { Key, KeyKind } from './protocol.ts'

export const KEYS_MAX = 1_000
/** Keys of one kind within this are one entry. Digits never join: the first can answer a question, the next is a draft. */
const JOIN_MS = 1_000

export type TypingLog = {
  /** A chunk as the window sent it. What the terminal sends by itself is no key. */
  note(data: string): void
  /** Text the app left in the input box. */
  noteText(): void
  keys(): Key[]
  /** Grows with each key, also one that joins an entry. */
  seq(): number
}

/**
 * What the terminal sends by itself. A cursor report on row 1 reads the same as F3 with a modifier: a report, because
 * F3 leaves no text.
 */
const REPORTS = new RegExp(
  [
    '\\x1b\\[[IO]', // focus
    '\\x1b\\[[?>=][\\d;]*c', // device attributes
    '\\x1b\\[\\??[\\d;]+n', // device status, color scheme
    '\\x1b\\[\\??\\d+;\\d+R', // cursor
    '\\x1b\\[[468];\\d+;\\d+t', // window size
    '\\x1b\\[\\??\\d+;\\d+\\$y', // mode
    '\\x1b\\[<\\d+;\\d+;\\d+[Mm]', // mouse
    '\\x1b\\[M[\\s\\S]{3}', // mouse, old form
    '\\x1b\\](?:4;\\d+|1[0-2]);rgb:[\\da-fA-F/]+(?:\\x07|\\x1b\\\\)', // color
    '\\x1bP(?:[01]\\$r|>\\|)[^\\x1b]*\\x1b\\\\', // setting, terminal name
  ].join('|'),
  'g',
)

/** A chunk without what the terminal sent by itself. Empty: no key. A paste stays whole. */
const keyOf = (data: string) => (data.includes('\x1b[200~') ? data : data.replace(REPORTS, ''))

/** Claude Code reads an Enter after a backslash as a new line. */
const endsInBackslash = (key: string) => key.endsWith('\\') || key.endsWith('\\\x1b[201~')

/** `escaped`: the key before this one ended in a backslash. */
function kindOf(key: string, escaped: boolean): KeyKind {
  if (key.includes('\x1b[200~')) return 'text'
  if (key === '\x1b' || key === '\x03') return 'esc'
  if (/^\d$/.test(key)) return 'digit'
  // An Enter inside the chunk too: a paste into a program that did not ask for marked pastes.
  if (key.indexOf('\r') !== key.length - 1) return 'text'
  // A new line, not a send: Alt+Enter, or an Enter after a backslash.
  const before = key.slice(0, -1)
  return before.endsWith('\x1b') || endsInBackslash(before) || (before === '' && escaped) ? 'text' : 'enter'
}

export function createTypingLog(): TypingLog {
  /** `from`: the entry's first key. */
  const entries: (Key & { from: number })[] = []
  let seq = 0
  /** Whether the last key ended in a backslash: this fact only, never its text. */
  let escaped = false

  const add = (kind: KeyKind) => {
    seq++
    const now = Date.now()
    const last = entries.at(-1)
    if (kind !== 'digit' && last?.kind === kind && now >= last.from && now - last.from < JOIN_MS) {
      // In doubt it reads as a draft: an Enter clears what is before it, so it keeps its first time; the rest take the newest.
      if (kind !== 'enter') last.at = now
      return
    }
    entries.push({ at: now, from: now, kind })
    // Only the oldest can go, and only while a newer text still says "draft" for it.
    while (entries.length > KEYS_MAX && entries.findLastIndex((e) => e.kind === 'text') > 0) entries.shift()
  }

  return {
    note(data) {
      const key = keyOf(data)
      if (key === '') return
      add(kindOf(key, escaped))
      escaped = endsInBackslash(key)
    },
    noteText() {
      add('text')
      escaped = false
    },
    keys: () => entries.map(({ at, kind }) => ({ at, kind })),
    seq: () => seq,
  }
}
