import { mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { folderUser, markFolder, MARKS_DIR } from './folder-mark.ts'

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
