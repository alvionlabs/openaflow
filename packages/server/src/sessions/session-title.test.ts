import { appendFileSync, closeSync, mkdtempSync, openSync, rmSync, writeFileSync, writeSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { createTitleReader } from './session-title.ts'

let dir: string
let file: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'openaflow-title-'))
  file = join(dir, 's.jsonl')
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

const line = (row: unknown) => JSON.stringify(row) + '\n'
const title = (aiTitle: unknown) => line({ type: 'ai-title', aiTitle })

test('reads the title', async () => {
  const reader = createTitleReader()
  // No file yet: it is tried again.
  expect(await reader.read(file)).toBeUndefined()
  // Odd lines, and text that only looks like a title.
  writeFileSync(
    file,
    ['not json "ai-title"\n', 'null\n', '\n', title(''), title('  '), title(7), title('two\nlines'), line({ type: 'ai-title' }), line({ type: 'user', text: '"ai-title"', aiTitle: 'no' }), 'x'.repeat(200_000) + '\n'].join(''),
  )
  expect(await reader.read(file)).toBeUndefined()
  // The line comes in two parts, cut inside a character.
  const whole = Buffer.from(title(' Größe prüfen '))
  const cut = whole.indexOf(Buffer.from('ö')) + 1
  appendFileSync(file, whole.subarray(0, cut))
  expect(await reader.read(file)).toBeUndefined()
  // It reads on, and never looks again at what it read: a title written over the old text stays unseen.
  const over = openSync(file, 'r+')
  writeSync(over, title('From the start'), 0)
  closeSync(over)
  appendFileSync(file, Buffer.concat([whole.subarray(cut), Buffer.from(title('A second title'))]))
  expect(await reader.read(file)).toBe('Größe prüfen')
  // The first one stays, also after the file is gone.
  rmSync(file)
  expect(await reader.read(file)).toBe('Größe prüfen')

  // After a moment, only a title that is not the one from before it. The limit starts there too.
  const at = (ms: number) => line({ type: 'user', timestamp: new Date(ms).toISOString() })
  writeFileSync(file, [title('Old'), at(1_000), title('Older'), 'x'.repeat(200) + '\n', at(90_000), title('Older')].join(''))
  const later = createTitleReader({ maxBytes: 200 })
  expect(await later.read(file, 90_000)).toBeUndefined()
  appendFileSync(file, title('New'))
  expect(await later.read(file, 90_000)).toBe('New')
  expect(await later.read(file)).toBe('Old')
  rmSync(file)

  // It stops at its limit: a title past it is never found.
  writeFileSync(file, 'x'.repeat(50) + '\n' + title('Too late'))
  const short = createTitleReader({ maxBytes: 60 })
  expect(await short.read(file)).toBeUndefined()
  appendFileSync(file, title('Later still'))
  expect(await short.read(file)).toBeUndefined()
  expect(await createTitleReader().read(file)).toBe('Too late')
})
