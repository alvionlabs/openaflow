import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, test } from 'vitest'
import { isSourceFile, specifiers, type SourceFile } from './boundaries.ts'
import { folderCycles, folderEdges, ROOT_NODE, type SelfPackage } from './folder-cycles.ts'

// No two top-level folders of packages/server/src import each other, directly or through other folders, whichever
// way the cycle runs. Oxlint bans the directions that once made a cycle (.openaflow/workflows/claude-pod/state/codebase-structure.md); this test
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

/** Every file under `dir`, source or not, as repo-relative paths: a JSON import names a file that isn't source. */
function allFilesIn(dir: string): string[] {
  if (!existsSync(dir)) return []
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const full = join(dir, e.name)
    if (e.isDirectory()) return allFilesIn(full)
    return e.isFile() ? [relative(REPO, full).replace(/\\/g, '/')] : []
  })
}

const realFiles = (): SourceFile[] =>
  sourcesIn(join(REPO, SERVER_SRC)).map((full) => ({ path: relative(REPO, full).replace(/\\/g, '/'), source: readFileSync(full, 'utf8') }))

const R = 'packages/server/src'
const file = (path: string, ...imports: string[]): SourceFile => ({ path: `${R}/${path}`, source: imports.join('\n') })
/** Empty files at these paths, so each import in a test names a file that exists. */
const stubs = (...paths: string[]): SourceFile[] => paths.map((p) => file(p))
const SELF: SelfPackage = { name: '@openaflow/server', dir: 'packages/server', exports: { './link': './src/link.ts', './testing': './src/testing.ts' } }
const edgeList = (files: SourceFile[]) =>
  [...folderEdges(files, R, specifiers, SELF)].flatMap(([from, to]) => [...to.keys()].map((t) => `${from} -> ${t}`)).sort()
const cycles = (files: SourceFile[]) => folderCycles(folderEdges(files, R, specifiers, SELF))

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
      "const h = require('../h/x.ts')",
      "vi.mock('../i/x.ts')",
      "const j = await vi.importActual('../j/x.ts')",
      "const k = require.resolve('../k/x.ts')",
      "const l = new URL('../l/x.ts', import.meta.url)",
    ].join('\n')
    const folders = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j', 'k', 'l']
    expect(edgeList([{ path: `${R}/main/x.ts`, source }, ...stubs(...folders.map((f) => `${f}/x.ts`))])).toEqual(folders.map((f) => `main -> ${f}`))
  })

  test('a URL with a query, a hash, an escape, or backslashes ends its edge at the file it names', () => {
    const source = [
      "readFileSync(new URL('../b/data.json?v=1', import.meta.url))",
      "readFileSync(new URL('../c/data.json#top', import.meta.url))",
      "readFileSync(new URL('../d/a%20b.json', import.meta.url))",
      String.raw`readFileSync(new URL('..\\e\\data.json', import.meta.url))`,
    ].join('\n')
    const other = [`${R}/b/data.json`, `${R}/c/data.json`, `${R}/d/a b.json`, `${R}/e/data.json`]
    expect([...folderEdges([{ path: `${R}/main/x.ts`, source }], R, specifiers, SELF, other)].flatMap(([from, to]) => [...to.keys()].map((t) => `${from} -> ${t}`))).toEqual(['main -> b', 'main -> c', 'main -> d', 'main -> e'])
  })

  test('a regex literal with /* in it does not hide the import after it', () => {
    const source = "export const isSep = (s: string) => /[/*]/.test(s)\nimport { a } from '../a/x.ts'\n/** end */"
    expect(edgeList([{ path: `${R}/main/x.ts`, source }, ...stubs('a/x.ts')])).toEqual(['main -> a'])
  })

  test('a file that does not parse fails, and names the file', () => {
    expect(() => edgeList([{ path: `${R}/main/x.ts`, source: "import { a } from '../a/x.ts'\nconst = 1" }, ...stubs('a/x.ts')])).toThrow(/^packages\/server\/src\/main\/x\.ts does not parse: /)
  })

  test('a subfolder file counts for its top-level folder, and a root file is its own node', () => {
    expect(edgeList([file('a/deep/er/x.ts', "import { b } from '../../../b/y/z.ts'"), file('start.ts', "import { a } from './a/x.ts'"), ...stubs('a/x.ts', 'b/y/z.ts')])).toEqual([
      `${ROOT_NODE} -> a`,
      'a -> b',
    ])
  })

  test('no edge for an import within a folder, a package import, an import out of the root, or a commented-out one', () => {
    const files = [
      file('a/x.ts', "import { y } from './y.ts'", "import { z } from '../a/deep/z.ts'", "import { m } from '@openaflow/model'", "import fs from 'node:fs'"),
      file('a/out.ts', "import { w } from '../../../web/src/w.ts'", "// import { b } from '../b/x.ts'", "/* import { c } from '../c/x.ts' */"),
      { path: 'packages/web/src/b/x.ts', source: "import { a } from '../a/x.ts'" },
      ...stubs('a/y.ts', 'a/deep/z.ts'),
    ]
    expect(edgeList(files)).toEqual([])
  })

  test('a folder import reaches its index file, also as ..', () => {
    const files = [
      file('a/x.ts', "import { b } from '../b'"),
      file('b/index.ts', "import { a } from '../a/x.ts'"),
      file('c/x.ts', "import { r } from '..'"),
      file('index.ts', "import { c } from './c/x.ts'"),
    ]
    expect(edgeList(files)).toEqual([`${ROOT_NODE} -> c`, 'a -> b', 'b -> a', `c -> ${ROOT_NODE}`])
    expect(cycles(files)).toEqual([
      `${ROOT_NODE} -> c -> ${ROOT_NODE} (index.ts imports './c/x.ts'; c/x.ts imports '..').`,
      "a -> b -> a (a/x.ts imports '../b'; b/index.ts imports '../a/x.ts').",
    ])
  })

  test('an import with no extension, or with .js for a .ts file, reaches the file', () => {
    expect(edgeList([file('a/x.ts', "import { b } from '../b/y'", "import { c } from '../c/z.js'"), ...stubs('b/y.ts', 'c/z.ts')])).toEqual(['a -> b', 'a -> c'])
  })

  test('a JSON import inside one folder makes no edge; across folders it makes one, and it only ends an edge', () => {
    const files = [file('board/x.ts', 'import data from "./data.json" with { type: "json" }', "import more from '../settings/defaults.json' with { type: 'json' }")]
    const other = [`${R}/board/data.json`, `${R}/settings/defaults.json`]
    expect([...folderEdges(files, R, specifiers, SELF, other)].flatMap(([from, to]) => [...to.keys()].map((t) => `${from} -> ${t}`))).toEqual(['board -> settings'])
  })

  test('a folder import with a trailing slash reaches its index file', () => {
    expect(edgeList([file('a/x.ts', "import { b } from '../b/'"), ...stubs('b/index.ts')])).toEqual(['a -> b'])
  })

  test('an import of the own package by name is an edge, through its exports', () => {
    const files = [file('http/plant-link.ts', "import * as l from '@openaflow/server/link'"), file('http/x.test.ts', "import { t } from '@openaflow/server/testing'"), file('link.ts', "export { g } from './http/guard.ts'"), ...stubs('testing.ts', 'http/guard.ts')]
    expect(edgeList(files)).toEqual([`${ROOT_NODE} -> http`, `http -> ${ROOT_NODE}`])
    expect(cycles(files)).toEqual([`${ROOT_NODE} -> http -> ${ROOT_NODE} (link.ts imports './http/guard.ts'; http/plant-link.ts imports '@openaflow/server/link').`])
  })

  test('a target that names no scanned file, or a subpath the package does not export, fails loudly', () => {
    expect(() => edgeList([file('a/x.ts', "import { b } from '../b/gone.ts'")])).toThrowError("a/x.ts imports '../b/gone.ts', which names no scanned file under packages/server/src.")
    expect(() => edgeList([file('a/x.ts', "import { b } from '../b'")])).toThrowError(/names no scanned file/)
    expect(() => edgeList([file('a/x.ts', "import { s } from '@openaflow/server'")])).toThrowError("a/x.ts imports '@openaflow/server', but @openaflow/server exports no '.'.")
    expect(() => edgeList([file('a/x.ts', "import { s } from '@openaflow/server/http/app.ts'")])).toThrowError(/exports no '.\/http\/app.ts'/)
  })
})

describe('folder cycles', () => {
  test('no cycle: an empty list', () => {
    expect(cycles([file('a/x.ts', "import { b } from '../b/x.ts'"), file('b/x.ts', "import { c } from '../c/x.ts'"), file('main.ts', "import { a } from './a/x.ts'"), ...stubs('c/x.ts')])).toEqual([])
  })

  test('a two-folder cycle fails with its path and the import of each step', () => {
    expect(cycles([file('board/svc.ts', "import { s } from '../sessions/store.ts'"), file('sessions/store.ts', "import { p } from '../board/paths.ts'"), ...stubs('board/paths.ts')])).toEqual([
      "board -> sessions -> board (board/svc.ts imports '../sessions/store.ts'; sessions/store.ts imports '../board/paths.ts').",
    ])
  })

  test('a three-folder cycle fails with its path in order, also when a test file closes it', () => {
    expect(
      cycles([
        file('a/x.ts', "import { b } from '../b/x.ts'"),
        file('b/x.ts', "import type { C } from '../c/x.ts'"),
        file('c/x.test.ts', "const a = await import('../a/x.ts')"),
        ...stubs('c/x.ts'),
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
    const json = JSON.parse(readFileSync(join(REPO, 'packages/server/package.json'), 'utf8')) as { name: string; exports: Record<string, string> }
    const edges = folderEdges(files, SERVER_SRC, specifiers, { name: json.name, dir: 'packages/server', exports: json.exports }, allFilesIn(join(REPO, SERVER_SRC)))
    // The scan saw the real tree: these edges exist on purpose, so an empty scan can't pass.
    expect(files.length).toBeGreaterThan(50)
    expect(edges.get('board')?.has('sessions')).toBe(true)
    expect(edges.get('http')?.has('board')).toBe(true)
    expect(edges.get(ROOT_NODE)?.has('http')).toBe(true)
    expect(folderCycles(edges)).toEqual([])
  })
})
