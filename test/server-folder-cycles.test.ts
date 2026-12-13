import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, test } from 'vitest'
import { isSourceFile, specifiers, type SourceFile } from './boundaries.ts'
import { folderCycles, folderEdges, ROOT_NODE } from './folder-cycles.ts'

// No two top-level folders of packages/server/src import each other, directly or through other folders, whichever
// way the cycle runs. Oxlint bans the directions that once made a cycle (pod-docs/codebase-structure.md); this test
// catches any new one. Tests count: a test file's import ties its folder to the other one as much as code does.

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..')
const SERVER_SRC = 'packages/server/src'

function sourcesIn(dir: string): string[] {
  if (!existsSync(dir)) return []
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const full = join(dir, e.name)
    if (e.isDirectory()) return sourcesIn(full)
    return e.isFile() && isSourceFile(e.name) ? [full] : []
  })
}

const realFiles = (): SourceFile[] =>
  sourcesIn(join(REPO, SERVER_SRC)).map((full) => ({ path: relative(REPO, full).replace(/\\/g, '/'), source: readFileSync(full, 'utf8') }))

const R = 'packages/server/src'
const file = (path: string, ...imports: string[]): SourceFile => ({ path: `${R}/${path}`, source: imports.join('\n') })
const edgeList = (files: SourceFile[]) =>
  [...folderEdges(files, R, specifiers)].flatMap(([from, to]) => [...to.keys()].map((t) => `${from} -> ${t}`)).sort()
const cycles = (files: SourceFile[]) => folderCycles(folderEdges(files, R, specifiers))

describe('folder edges', () => {
  test('every relative import form makes an edge', () => {
    const source = [
      "import { a } from '../a/x.ts'",
      "import type { B } from '../b/x.ts'",
      "export { c } from '../c/x.ts'",
      "export * from '../d/x.ts'",
      "export type { E } from '../e/x.ts'",
      "const f = () => import('../f/x.ts')",
      "import '../g/x.ts'",
    ].join('\n')
    expect(edgeList([{ path: `${R}/main/x.ts`, source }])).toEqual(['main -> a', 'main -> b', 'main -> c', 'main -> d', 'main -> e', 'main -> f', 'main -> g'])
  })

  test('a subfolder file counts for its top-level folder, and a root file is its own node', () => {
    expect(edgeList([file('a/deep/er/x.ts', "import { b } from '../../../b/y/z.ts'"), file('start.ts', "import { a } from './a/x.ts'")])).toEqual([
      `${ROOT_NODE} -> a`,
      'a -> b',
    ])
  })

  test('no edge for an import within a folder, a package import, an import out of the root, or a commented-out one', () => {
    const files = [
      file('a/x.ts', "import { y } from './y.ts'", "import { z } from '../a/deep/z.ts'", "import { m } from '@openaflow/model'", "import fs from 'node:fs'"),
      file('a/out.ts', "import { w } from '../../../web/src/w.ts'", "// import { b } from '../b/x.ts'", "/* import { c } from '../c/x.ts' */"),
      { path: 'packages/web/src/b/x.ts', source: "import { a } from '../a/x.ts'" },
    ]
    expect(edgeList(files)).toEqual([])
  })
})

describe('folder cycles', () => {
  test('no cycle: an empty list', () => {
    expect(cycles([file('a/x.ts', "import { b } from '../b/x.ts'"), file('b/x.ts', "import { c } from '../c/x.ts'"), file('main.ts', "import { a } from './a/x.ts'")])).toEqual([])
  })

  test('a two-folder cycle fails with its path and the import of each step', () => {
    expect(cycles([file('board/svc.ts', "import { s } from '../sessions/store.ts'"), file('sessions/store.ts', "import { p } from '../board/paths.ts'")])).toEqual([
      "board -> sessions -> board (board/svc.ts imports '../sessions/store.ts'; sessions/store.ts imports '../board/paths.ts').",
    ])
  })

  test('a three-folder cycle fails with its path in order, also when a test file closes it', () => {
    expect(
      cycles([
        file('a/x.ts', "import { b } from '../b/x.ts'"),
        file('b/x.ts', "import type { C } from '../c/x.ts'"),
        file('c/x.test.ts', "const a = await import('../a/x.ts')"),
      ]),
    ).toEqual(["a -> b -> c -> a (a/x.ts imports '../b/x.ts'; b/x.ts imports '../c/x.ts'; c/x.test.ts imports '../a/x.ts')."])
  })

  test('a cycle through the root files counts', () => {
    expect(cycles([file('main.ts', "import { a } from './a/x.ts'"), file('a/x.ts', "import { m } from '../main.ts'")])).toEqual([
      `${ROOT_NODE} -> a -> ${ROOT_NODE} (main.ts imports './a/x.ts'; a/x.ts imports '../main.ts').`,
    ])
  })

  test('two separate cycles give two lines, and a larger group names the folders off the shortest path', () => {
    const out = cycles([
      file('a/x.ts', "import { b } from '../b/x.ts'"),
      file('b/x.ts', "import { a } from '../a/x.ts'", "import { c } from '../c/x.ts'"),
      file('c/x.ts', "import { a } from '../a/x.ts'"),
      file('p/x.ts', "import { q } from '../q/x.ts'"),
      file('q/x.ts', "export * from '../p/x.ts'"),
    ])
    expect(out).toEqual([
      "a -> b -> a (a/x.ts imports '../b/x.ts'; b/x.ts imports '../a/x.ts'). The cycle group also holds: c.",
      "p -> q -> p (p/x.ts imports '../q/x.ts'; q/x.ts imports '../p/x.ts').",
    ])
  })
})

describe('packages/server/src', () => {
  test('has no folder cycle', () => {
    const files = realFiles()
    const edges = folderEdges(files, SERVER_SRC, specifiers)
    // The scan saw the real tree: these edges exist on purpose, so an empty scan can't pass.
    expect(files.length).toBeGreaterThan(50)
    expect(edges.get('board')?.has('sessions')).toBe(true)
    expect(edges.get('http')?.has('board')).toBe(true)
    expect(edges.get(ROOT_NODE)?.has('http')).toBe(true)
    expect(folderCycles(edges)).toEqual([])
  })
})
