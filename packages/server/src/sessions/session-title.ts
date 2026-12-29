// Reads the title that Claude Code gives a session, from the session's own file: the first line
// `{"type":"ai-title","aiTitle":"…"}`. Claude Code doesn't document that line, so nothing may depend on it: with none, a run
// keeps the name it has. Only the title leaves this file, never other text.

import { open } from 'node:fs/promises'

const CHUNK_BYTES = 64 * 1024
/** How far into a session's file to look. Claude writes the title near the start. */
export const TITLE_MAX_BYTES = 8 * 1024 * 1024

/** How much earlier than its hook line a prompt can be in Claude's file. */
const PROMPT_LAG_MS = 15_000

/**
 * `part`: the bytes after the last line end, read before the rest of their line was written. `from`: where the lines that count
 * begin, once they do. `old`: the last title before it.
 */
type Place = { file: string; at: number; part: Buffer[]; from?: number; old?: string; done?: { title?: string } }

export type TitleReader = {
  /**
   * The first good title in the file, or `undefined` while there is none. Each call reads on from where the last one
   * stopped. A file that is missing, or can't be read now, is tried again at the next call. `after`: only a title that Claude
   * wrote after that time, and not the one from before it again.
   */
  read(file: string, after?: number): Promise<string | undefined>
  /** Forgets every file not in the list. */
  retain(files: readonly string[]): void
}

export function createTitleReader(o: { maxBytes?: number } = {}): TitleReader {
  const maxBytes = o.maxBytes ?? TITLE_MAX_BYTES
  const places = new Map<string, Place>()

  async function readOn(place: Place, after: number | undefined): Promise<void> {
    const handle = await open(place.file, 'r')
    try {
      const left = () => (place.from === undefined ? CHUNK_BYTES : place.from + maxBytes - place.at)
      while (left() > 0) {
        const chunk = Buffer.alloc(Math.min(CHUNK_BYTES, left()))
        const { bytesRead } = await handle.read(chunk, 0, chunk.length, place.at)
        if (bytesRead === 0) return
        place.at += bytesRead
        let rest = chunk.subarray(0, bytesRead)
        for (let end = rest.indexOf(10); end !== -1; end = rest.indexOf(10)) {
          const line = Buffer.concat([...place.part, rest.subarray(0, end)]).toString('utf8')
          const title = titleOfLine(line)
          place.part = []
          rest = rest.subarray(end + 1)
          if (place.from === undefined && after !== undefined) {
            if (title !== undefined) place.old = title
            const at = timeOfLine(line)
            if (at !== undefined && at >= after - PROMPT_LAG_MS) place.from = place.at - rest.length
          } else if (title !== undefined && title !== place.old) {
            place.done = { title }
            return
          }
        }
        if (rest.length > 0) place.part.push(rest)
      }
      place.done = {}
      place.part = []
    } finally {
      await handle.close()
    }
  }

  return {
    async read(file, after) {
      const key = `${file}\n${after ?? ''}`
      const place = places.get(key) ?? { file, at: 0, part: [], ...(after === undefined ? { from: 0 } : {}) }
      places.set(key, place)
      if (!place.done) await readOn(place, after).catch(() => {})
      return place.done?.title
    },
    retain(files) {
      const keep = new Set(files)
      for (const [key, { file }] of places) if (!keep.has(file)) places.delete(key)
    },
  }
}

/** When Claude wrote the line. A quote inside a text is escaped, so this never matches one. */
function timeOfLine(line: string): number | undefined {
  const at = Date.parse(/"timestamp":"([^"]+)"/.exec(line)?.[1] ?? '')
  return Number.isNaN(at) ? undefined : at
}

// oxlint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/

function titleOfLine(line: string): string | undefined {
  // Most lines are long and hold no title, so they are never parsed.
  if (!line.includes('"ai-title"')) return undefined
  try {
    const row = JSON.parse(line) as { type?: unknown; aiTitle?: unknown } | null
    if (row?.type !== 'ai-title' || typeof row.aiTitle !== 'string') return undefined
    const title = row.aiTitle.trim()
    return title === '' || CONTROL.test(title) ? undefined : title
  } catch {
    return undefined
  }
}
