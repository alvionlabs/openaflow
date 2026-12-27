import { mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { folderUser, markFolder, MARKS_DIR } from './folder-mark.ts'
import { OWNER_FILE } from './owner-file.ts'

let dir: string
beforeEach(() => void (dir = realpathSync(mkdtempSync(join(tmpdir(), 'openaflow-mark-')))))
afterEach(() => rmSync(dir, { recursive: true, force: true }))

test('each server has its own mark, and a stop removes only that one', () => {
  // Process 3 crashed: the next server removes its mark, and leaves any other file.
  const alive = (pid: number) => pid !== 3
  const o = { alive, startTime: () => 1 }
  markFolder(dir, { pid: 3 })
  writeFileSync(join(dir, MARKS_DIR, 'notes.txt'), '')
  expect(folderUser(dir, o)).toBeUndefined()
  const first = markFolder(dir, { pid: 1, alive })
  const second = markFolder(dir, { pid: 2, alive })
  expect(readdirSync(join(dir, MARKS_DIR)).map((n) => n.split('-')[0]).sort()).toEqual(['1', '2', 'notes.txt'])
  first()
  expect(folderUser(dir, o)).toBe(2)
  second()
  expect(folderUser(dir, o)).toBeUndefined()
  expect(readdirSync(join(dir, MARKS_DIR))).toEqual(['notes.txt'])
})

test('who uses a folder', () => {
  // Process 7 runs, since 10,000.
  const o = { alive: (pid: number) => pid === 7, startTime: () => 10_000 }
  const mark = (name: string) => [`${MARKS_DIR}/${name}`, ''] as const
  const owner = (text: string) => [OWNER_FILE, text] as const
  const cases: [file: readonly [string, string], user: number | undefined][] = [
    [mark('7-10001-a'), 7],
    [mark('8-10001-a'), undefined],
    // The process started long after this mark: its ID was another server's.
    [mark('7-1000-a'), undefined],
    [mark('notes.txt'), undefined],
    // An older version leaves only its owner file. One with no start time can't be told from a reused ID.
    [owner('{"pid":7,"startedAt":10001}'), 7],
    [owner('{"pid":7}'), 7],
    [owner('{"pid":7,"startedAt":1000}'), undefined],
    [owner('{"pid":8}'), undefined],
    [owner('not json'), undefined],
  ]
  for (const [[name, text], user] of cases) {
    rmSync(dir, { recursive: true, force: true })
    mkdirSync(join(dir, MARKS_DIR), { recursive: true })
    writeFileSync(join(dir, name), text)
    expect(folderUser(dir, o), `${name} ${text}`).toBe(user)
  }
  // A system that can't say when a process started: a live ID holds the folder.
  writeFileSync(join(dir, MARKS_DIR, '7-1000-a'), '')
  expect(folderUser(dir, { ...o, startTime: () => undefined })).toBe(7)
})

test('a mark that cannot be written is one log line, and the server goes on', () => {
  const logs: string[] = []
  writeFileSync(join(dir, MARKS_DIR), 'a file in the way')
  const unmark = markFolder(dir, { log: (l) => void logs.push(l) })
  expect(logs).toHaveLength(1)
  expect(logs[0]).toContain(dir)
  expect(unmark).not.toThrow()
  expect(folderUser(dir)).toBeUndefined()
  rmSync(join(dir, MARKS_DIR))
  mkdirSync(join(dir, MARKS_DIR))
  expect(folderUser(dir)).toBeUndefined()
})
