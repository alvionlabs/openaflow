import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, test } from 'vitest'
import { BEAT_MS, DEAD_PORT_MS, HIDDEN_BEAT_GAP_MS, MAIN_ONLY, PAGE_BEAT_MS, specError } from './protocol.ts'

const o = { isAbsolute: (p: string) => p.startsWith('/'), isDir: () => true }
const base = { id: 'run-1', program: '/bin/sh', args: [], cwd: '/work', env: {}, cols: 80, rows: 24 }

describe('specError', () => {
  test('scrollback rule', () => {
    for (const scrollback of [99, 100_001, 1.5, '5000', null, Number.NaN]) {
      expect(specError({ ...base, scrollback }, o), String(scrollback)).toBe('bad scrollback')
    }
    for (const scrollback of [100, 100_000, undefined]) {
      expect(specError({ ...base, scrollback }, o), String(scrollback)).toBeUndefined()
    }
    expect(specError(base, o)).toBeUndefined()
    // A bad screen file comes first.
    expect(specError({ ...base, screenFile: 'rel.txt', scrollback: 99 }, o)).toBe('bad screen file')
  })
})

describe('page beat', () => {
  test('a window may send beat', () => {
    expect(MAIN_ONLY.has('beat')).toBe(false)
  })

  test('a live page in a hidden window can miss one wake-up and still not be dead', () => {
    expect(DEAD_PORT_MS).toBeGreaterThan(HIDDEN_BEAT_GAP_MS * 2)
    expect(HIDDEN_BEAT_GAP_MS).toBeGreaterThan(PAGE_BEAT_MS)
    // The page's beat is not the host's beat to main.
    expect(PAGE_BEAT_MS).toBeGreaterThan(0)
    expect(BEAT_MS).toBeGreaterThan(0)
  })
})

describe('one PAGE_BEAT_MS', () => {
  // The page's beat lives in model's intervals.ts alone; protocol.ts re-exports it. A second definition here would
  // let the host's idea of the beat drift from the page's.
  const pkg = join(import.meta.dirname, '..')
  const sources = (dir: string): string[] =>
    readdirSync(join(pkg, dir), { recursive: true, encoding: 'utf8' })
      .filter((f) => /\.[cm]?[jt]sx?$/.test(f))
      .map((f) => join(dir, f))
  const DEFINES = /\b(?:const|let|var|function|class|enum)\s+PAGE_BEAT_MS\b|\bas\s+PAGE_BEAT_MS\b/

  test('pty-host defines no PAGE_BEAT_MS of its own', () => {
    const files = ['src', 'scripts', 'test'].flatMap(sources)
    expect(files).toContain(join('src', 'protocol.ts'))
    expect(files.filter((f) => DEFINES.test(readFileSync(join(pkg, f), 'utf8')))).toEqual([])
  })

  test("protocol.ts hands on model's PAGE_BEAT_MS", () => {
    expect(readFileSync(join(pkg, 'src', 'protocol.ts'), 'utf8')).toMatch(/^export \{ PAGE_BEAT_MS \} from '@openaflow\/model'$/m)
  })
})
