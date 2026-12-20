import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, test } from 'vitest'
import { checkBoundaries, isSourceFile, isTestFile, specifiers, type Pin, type Pkg, type Rules, type SourceFile } from './boundaries.ts'

// Which workspace package may import which. A new edge fails here: add it to this table on purpose, or don't add it.
// Rules: (a) an `@openaflow/*` import is declared in the importer's package.json; (b) a subpath names a key in the
// target's `exports`; (c) the edge is in ALLOWED, or in TEST_EDGES for a test file's import of a testing door; (d) nothing
// imports an INTERNAL package, except through its DOORS, its TESTING_DOORS, or the pins in WRONG_WAY; (e) no relative
// import leaves its package, except the pins in ESCAPES; (f) only test files import a testing door (TESTING_DOORS).
// The two baselines only shrink: a pin that no file uses any more fails too, so delete it with the import.
const ALLOWED: Record<string, string[]> = {
  model: [],
  // `PAGE_BEAT_MS` alone: protocol.ts re-exports model's, so the host and the page share one value. The bundle inlines
  // whatever model code it keeps, so pty-host.cjs needs no workspace package at run time (a devDependency).
  'pty-host': ['model'],
  workflow: [],
  'hooks-plugin': [],
  server: ['model'],
  web: ['model', 'server'],
  desktop: ['model', 'pty-host', 'server'],
}

// `server` and `web` are apps, not libraries: other packages should not reach into them.
const INTERNAL = ['server', 'web']

// The public doors of an INTERNAL package: the only `exports` keys another package may import without a pin.
// Each internal package's `exports` holds exactly its doors (tested below), so a new subpath can't slip in.
const DOORS: Record<string, string[]> = {
  // The desktop shell and web's dev server start, stop, and link to the server process on purpose: config paths, the
  // stop message, the drain cap, and the token page. `src/link.ts` re-exports exactly those. Its only other subpath is
  // its testing door (TESTING_DOORS), for test files alone.
  server: ['./link'],
}

// Testing doors: `exports` keys that hand other packages' tests a helper or internals. Rule (f): only a test file
// (`*.test.ts` anywhere, or any file under the package's own `test/` folder) may import one, the package's own
// non-test files included. A testing door of an INTERNAL package passes rule (d) like a door.
// Not a testing door: pty-host's `./build` (its bundler, which desktop's licence test runs) is an ordinary export.
// pty-host is not INTERNAL and desktop → pty-host is in ALLOWED, so rules (a) to (c) cover it like `./protocol`.
const TESTING_DOORS: Record<string, string[]> = {
  // `loadFixture`: the fixture repos for web's and desktop's tests. It reads files, so it stays in model's test/, out
  // of src/, which does no I/O (no-io.test.ts).
  model: ['./testing'],
  // The server internals that desktop's and pty-host's real-`claude` and Electron tests use: the start and resume
  // commands, the bin search, the hook file, and the transcript folder. Also `test/owned-pids.ts`, the cleanup that
  // ends only the processes a test still owns. `src/testing.ts` re-exports exactly those.
  server: ['./testing'],
}

// Test-only edges: package folder → the packages its test files may import through a testing door, though the edge
// is not in ALLOWED. The edge must be a devDependency. Any other import along it fails rule (c).
const TEST_EDGES: Record<string, string[]> = {
  // pty-host's real-`claude` tests drive the server's own start and resume commands through a real pty. pty-host's
  // code imports only model (see ALLOWED); only those tests reach the server, through `@openaflow/server/testing`.
  'pty-host': ['server'],
}

// Imports of an INTERNAL package that don't go through a door, by importing file and specifier. Empty: the shell
// takes shared logic from model and the server's process link from its door. A new pin needs a reason beside it.
const WRONG_WAY: Pin[] = []

// Relative imports that leave their package, by importing file and specifier. Empty: other packages' tests take
// helpers through testing doors, and desktop takes pty-host's bundler through `@openaflow/pty-host/build`. A new pin
// needs a reason beside it.
const ESCAPES: Pin[] = []

const RULES: Rules = { allowed: ALLOWED, internal: INTERNAL, doors: DOORS, testingDoors: TESTING_DOORS, testEdges: TEST_EDGES, wrongWay: WRONG_WAY, escapes: ESCAPES }

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const PACKAGES = join(ROOT, 'packages')
const SCANNED = ['src', 'scripts', 'test']
const SKIPPED = new Set(['node_modules', 'dist'])

function sourcesIn(dir: string, deep: boolean): string[] {
  if (!existsSync(dir)) return []
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const full = join(dir, e.name)
    if (e.isDirectory()) return deep && !SKIPPED.has(e.name) ? sourcesIn(full, true) : []
    return e.isFile() && isSourceFile(e.name) ? [full] : []
  })
}

function realPackages(): Pkg[] {
  return readdirSync(PACKAGES, { withFileTypes: true })
    .filter((e) => e.isDirectory())
    .map((e) => {
      const file = join(PACKAGES, e.name, 'package.json')
      if (!existsSync(file)) return { folder: e.name, deps: [] }
      const json = JSON.parse(readFileSync(file, 'utf8')) as {
        name?: string
        dependencies?: Record<string, string>
        devDependencies?: Record<string, string>
        exports?: Record<string, string>
      }
      return {
        folder: e.name,
        ...(json.name !== undefined && { name: json.name }),
        deps: [...Object.keys(json.dependencies ?? {}), ...Object.keys(json.devDependencies ?? {})],
        runtimeDeps: Object.keys(json.dependencies ?? {}),
        ...(json.exports !== undefined && { exports: Object.keys(json.exports) }),
      }
    })
}

/** Each package's own top-level files (such as vite.config.ts) and everything under src/, scripts/, and test/. */
function realFiles(packages: Pkg[]): SourceFile[] {
  return packages.flatMap((p) => {
    const dir = join(PACKAGES, p.folder)
    return [...sourcesIn(dir, false), ...SCANNED.flatMap((f) => sourcesIn(join(dir, f), true))].map((full) => ({
      path: relative(ROOT, full).replace(/\\/g, '/'),
      source: readFileSync(full, 'utf8'),
    }))
  })
}

describe('specifier scanner', () => {
  // The scan parses with the file's name, so `a.ts` is TypeScript with no JSX. A case that needs another kind names it.
  const scan = (source: string, path = 'a.ts') => specifiers(source, path)

  test('sees every import form', () => {
    const cases: [string, string[]][] = [
      [`import x from 'a'`, ['a']],
      [`import * as ns from "a"`, ['a']],
      [`import x, { y } from 'a'`, ['a']],
      [`import 'a'`, ['a']],
      [`import "./side-effect.css"`, ['./side-effect.css']],
      [`const m = await import('a')`, ['a']],
      [`const m = await import(\n  "a"\n)`, ['a']],
      [`const m = await import('a', { with: { type: 'json' } })`, ['a']],
      [`const m = await import(/* @vite-ignore */ 'a')`, ['a']],
      ['const m = await import(`a`)', ['a']],
      [`const m = await import(('a'))`, ['a']],
      [`const m = require('a')`, ['a']],
      [`const m = require( "a" )`, ['a']],
      ['const m = require(`a`)', ['a']],
      [`import m = require('a')`, ['a']],
      [`import {\n  a,\n  b,\n  type C,\n} from '../../model/test/load-fixture.ts'`, ['../../model/test/load-fixture.ts']],
      [`import data from './data.json' with { type: 'json' }`, ['./data.json']],
      // Minified or hand-packed code: no space after the keyword.
      [`import{x}from'a'`, ['a']],
      [`import*as ns from'a'`, ['a']],
      [`export{a}from'a'`, ['a']],
      [`export*from'a'`, ['a']],
    ]
    for (const [source, expected] of cases) expect(scan(source), source).toEqual(expected)
  })

  test('sees a re-export, in each form', () => {
    const cases: [string, string[]][] = [
      [`export * from 'a'`, ['a']],
      [`export * as ns from 'a'`, ['a']],
      [`export { a } from 'a'`, ['a']],
      [`export { a as default, b } from 'a'`, ['a']],
      [`export*as ns from'a'`, ['a']],
      // A local export names no module.
      [`const a = 1\nexport { a }`, []],
    ]
    for (const [source, expected] of cases) expect(scan(source), source).toEqual(expected)
  })

  // A type-only import ties two packages as much as a value import does: it breaks when the target moves. So it
  // counts, as it did with the regex scan.
  test('counts a type-only import, re-export, and import type', () => {
    const cases: [string, string[]][] = [
      [`import type { T } from 'a'`, ['a']],
      [`import type{T}from'a'`, ['a']],
      [`import { type T, v } from '@openaflow/model'`, ['@openaflow/model']],
      [`export type { T } from 'a'`, ['a']],
      [`export type{T}from'a'`, ['a']],
      [`type M = typeof import('a')`, ['a']],
      [`let t: import('a').T`, ['a']],
    ]
    for (const [source, expected] of cases) expect(scan(source), source).toEqual(expected)
  })

  test('sees require.resolve, the vi module calls, and a URL to a file next to the module', () => {
    const cases: [string, string[]][] = [
      [`const p = require.resolve('a')`, ['a']],
      [`const p = require.resolve('a/package.json', { paths: [x] })`, ['a/package.json']],
      [`vi.mock('a')`, ['a']],
      [`vi.mock(import('./b.ts'), () => ({}))`, ['./b.ts']],
      [`vi.mock('./b.ts', async (original) => ({ ...(await original()) }))`, ['./b.ts']],
      [`vi.doMock('a')`, ['a']],
      [`vi.unmock('a')`, ['a']],
      [`vi.doUnmock('a')`, ['a']],
      [`const m = await vi.importActual('a')`, ['a']],
      [`const m = await vi.importMock('a')`, ['a']],
      // vi.mock with a type argument, and the `import()` that types its factory: both name the module.
      [`vi.mock('./b.ts', async (o) => ({ ...(await o<typeof import('./b.ts')>()) }))`, ['./b.ts', './b.ts']],
      [`const u = new URL('./b.ts', import.meta.url)`, ['./b.ts']],
      [`const u = new URL('../../web/src/a.tsx', import.meta.url)`, ['../../web/src/a.tsx']],
      [`const u = new URL('../x/data.json', import.meta.url)`, ['../x/data.json']],
      // A bare path resolves next to the module, as `./` does.
      [`const u = new URL('b.css', import.meta.url)`, ['./b.css']],
      // A query or a hash is no part of the file's path, and the path is percent-decoded, as the URL reads it.
      [`const u = new URL('../x/data.json?v=1', import.meta.url)`, ['../x/data.json']],
      [`const u = new URL('../x/data.json#top', import.meta.url)`, ['../x/data.json']],
      [`const u = new URL('./b.svg?url#icon', import.meta.url)`, ['./b.svg']],
      [`const u = new URL('./a%20b.json', import.meta.url)`, ['./a b.json']],
      // A bad escape decodes to nothing, so the path stays as written.
      [`const u = new URL('./a%zz.json', import.meta.url)`, ['./a%zz.json']],
      // The URL parser reads a backslash as `/` in a file URL, and folds `.` and `..` segments.
      [String.raw`const u = new URL('..\\..\\web\\src\\a.ts', import.meta.url)`, ['../../web/src/a.ts']],
      [String.raw`const u = new URL('.\\b\\c.ts', import.meta.url)`, ['./b/c.ts']],
      [`const u = new URL('./x/../b.ts', import.meta.url)`, ['./b.ts']],
      // Out of the module's folder and back into a folder of any name: the path keeps both steps.
      [`const u = new URL('../m/b.ts', import.meta.url)`, ['../m/b.ts']],
      [`const u = new URL('../../mm/m/b.ts', import.meta.url)`, ['../../mm/m/b.ts']],
      [`const u = new URL('./a b.json', import.meta.url)`, ['./a b.json']],
    ]
    for (const [source, expected] of cases) expect(scan(source), source).toEqual(expected)
  })

  test('a URL counts only when it names a file next to the module', () => {
    for (const source of [
      // A folder: the licence test reads a whole package this way. No module and no file, so no import.
      `new URL('../../web', import.meta.url)`,
      `new URL('../../web/', import.meta.url)`,
      `new URL('../../web?v=1', import.meta.url)`,
      `new URL('../../web/#top', import.meta.url)`,
      `new URL('.', import.meta.url)`,
      `new URL('./', import.meta.url)`,
      // Another base, or none: the URL is not relative to the module.
      `new URL('./b.ts', 'http://x/')`,
      `new URL('./b.ts', origin)`,
      `new URL('./b.ts')`,
      // An absolute URL or path names nothing in the repo.
      `new URL('https://example.com/a.js', import.meta.url)`,
      `new URL('file:///a.js', import.meta.url)`,
      `new URL('/a.js', import.meta.url)`,
      String.raw`new URL('\\a.js', import.meta.url)`,
      String.raw`new URL('..\\..\\web\\', import.meta.url)`,
      `new URL('./b.ts/', import.meta.url)`,
      // A computed URL is most often a runtime path, so it is not an import, and it does not fail.
      `new URL(name, import.meta.url)`,
      'new URL(`./${name}.ts`, import.meta.url)',
    ]) {
      expect(scan(source), source).toEqual([])
    }
  })

  test('finds each import of a file once, in source order', () => {
    expect(scan(`import a from 'a'\nimport 'b'\nexport * from 'c'\nconst d = require('d')\nawait import('e')\nvi.mock('f')`)).toEqual(['a', 'b', 'c', 'd', 'e', 'f'])
    // Two imports of one module are two uses, as written.
    expect(scan(`import a from 'a'\nimport type { B } from 'a'`)).toEqual(['a', 'a'])
    expect(scan(`// tests import this\nexport { b } from './c'`)).toEqual(['./c'])
  })

  test('sees an import whose list holds a comment', () => {
    const cases: [string, string[]][] = [
      [`import {\n  LIVE_TICK_MS, // it's used\n} from '@openaflow/web/selection'`, ['@openaflow/web/selection']],
      [`import { a /* b; c */ } from 'a'`, ['a']],
      ['import {\n  a, // see "b"\n  c, // and `d`\n} from \'a\'', ['a']],
    ]
    for (const [source, expected] of cases) expect(scan(source), source).toEqual(expected)
  })

  test('ignores an import in a comment or a string, but keeps comment marks inside strings', () => {
    const cases: [string, string[]][] = [
      [`// import x from 'a'`, []],
      [`/* import 'a' */`, []],
      [`/*\n * await import('a')\n */`, []],
      [`// vi.mock('a')`, []],
      [`/** {@link import('a').T} */\nconst x = 1`, []],
      [`const r = require('a') // require('b')`, ['a']],
      [`const s = "import x from 'a'"`, []],
      [`const s = "vi.mock('a'); require.resolve('b')"`, []],
      ['const t = `import(\'a\')`', []],
      ['const t = `${"import x from \'a\'"}`', []],
      [`const u = 'http://x/*'\nimport y from 'b'`, ['b']],
      ['const t = `// not a comment`\nimport y from "b"', ['b']],
      [`import x from 'a//b'`, ['a//b']],
      // A regex literal with a quote, an escaped `//`, a `/*`, or a backtick in it: the code after it still counts.
      [String.raw`const r = /["']x\/\//` + `\nimport y from 'b'`, ['b']],
      [String.raw`const r = /x\/\//; import y from 'b'`, ['b']],
      [`const q = /'/\n// import x from 'a'\nimport y from 'b'`, ['b']],
      ["const r = /[/*]/g\nimport y from './b'\n/** end */", ['./b']],
      ["const r = /[*`]/g\nvi.mock('./b')\nconst t = `x`", ['./b']],
    ]
    for (const [source, expected] of cases) expect(scan(source), source).toEqual(expected)
  })

  test('reads every JavaScript and TypeScript file kind', () => {
    for (const name of ['a.ts', 'a.tsx', 'a.mts', 'a.cts', 'a.d.ts', 'a.js', 'a.jsx', 'a.mjs', 'a.cjs']) expect(isSourceFile(name), name).toBe(true)
    for (const name of ['a.json', 'a.md', 'a.css', 'a.sh', 'a.ts.snap', 'a.tsv', 'ts']) expect(isSourceFile(name), name).toBe(false)
  })

  test('parses each file kind by its name', () => {
    const cases: [string, string, string[]][] = [
      ['a.tsx', `import x from 'a'\nconst e = <p>important from 'Bob'</p>`, ['a']],
      ['a.jsx', `import x from 'a'\nconst e = <p>{x}</p>`, ['a']],
      // `<T>x` is a type cast in .ts, and would be JSX in .tsx.
      ['a.ts', `import x from 'a'\nconst n = <number>x`, ['a']],
      ['a.mts', `import x from 'a'\nexport const y = await import('b')`, ['a', 'b']],
      ['a.cts', `import x = require('a')`, ['a']],
      ['a.cjs', `const x = require('a')\nmodule.exports = { x }`, ['a']],
      ['a.mjs', `import x from 'a'\nconst u = new URL('./b.js', import.meta.url)`, ['a', './b.js']],
      ['a.js', `import x from 'a'`, ['a']],
      ['a.d.ts', `declare module 'x' { export const y: number }\nexport type { T } from 'a'`, ['a']],
    ]
    for (const [path, source, expected] of cases) expect(scan(source, path), path).toEqual(expected)
  })

  test('a file that does not parse fails, and names the file', () => {
    expect(() => scan(`import x from 'a'\nconst = 1`, 'packages/web/src/broken.ts')).toThrow(/^packages\/web\/src\/broken\.ts does not parse: /)
    // JSX in a .ts file is a parse error: the name decides the grammar.
    expect(() => scan(`const e = <p>x</p>`, 'packages/web/src/a.ts')).toThrow(/^packages\/web\/src\/a\.ts does not parse: /)
  })

  test('a computed specifier fails, and names the file, the line, and the call', () => {
    const cases: [string, string][] = [
      ['\nconst m = await import(`./${name}.ts`)', 'import()'],
      [`\nconst m = await import(name)`, 'import()'],
      [`\nconst m = await import('./' + name)`, 'import()'],
      [`\nconst m = require(name)`, 'require()'],
      [`\nconst m = require.resolve(name)`, 'require.resolve()'],
      [`\nvi.mock(name)`, 'vi.mock()'],
      [`\nconst m = await vi.importActual(name)`, 'vi.importActual()'],
    ]
    for (const [source, call] of cases) {
      expect(() => scan(source, 'packages/web/src/a.ts'), source).toThrow(
        `packages/web/src/a.ts:2: ${call} takes a computed specifier, so no scan can check where it leads. Write the specifier as a string literal.`,
      )
    }
  })

  test('ignores text that only looks like an import', () => {
    for (const source of [
      `const s = 'pnpm --filter @openaflow/server test'`,
      `// see the @openaflow/web package`,
      `const imported = from('a')`,
      `const important = from + 'a'`,
      `const exports = { a } ; from('a')`,
      `const s = typeof {a} + from + 'a'`,
      // Calls that look like the import forms but are not: another object, a local name, no argument.
      `x.mock('a')`,
      `vi.mocked(a)`,
      `vi.fn('a')`,
      `x.require('a')`,
      `require.cache['a']`,
      `const m = require()`,
      `vi.mock()`,
    ]) {
      expect(scan(source), source).toEqual([])
    }
  })
})

const pkg = (folder: string, deps: string[] = [], exports?: string[]): Pkg => ({
  folder,
  name: `@openaflow/${folder}`,
  deps: deps.map((d) => `@openaflow/${d}`),
  ...(exports && { exports }),
})

const SYNTH: Pkg[] = [
  pkg('model', [], ['.']),
  pkg('server', ['model'], ['./config']),
  pkg('web', ['model', 'server'], ['./next-step']),
  pkg('desktop', ['model', 'server', 'web']),
  { folder: 'hooks-plugin', deps: [] },
]
const SYNTH_RULES: Rules = {
  allowed: { model: [], server: ['model'], web: ['model', 'server'], desktop: ['model', 'server', 'web'], 'hooks-plugin': [] },
  internal: ['server', 'web'],
  doors: {},
  testingDoors: {},
  testEdges: {},
  wrongWay: [],
  escapes: [],
}
const file = (path: string, source: string): SourceFile => ({ path, source })
const check = (files: SourceFile[], rules: Partial<Rules> = {}, packages = SYNTH) => checkBoundaries(packages, files, { ...SYNTH_RULES, ...rules })

describe('boundary rules', () => {
  test('a clean tree passes', () => {
    expect(
      check([
        file('packages/server/src/a.ts', `import { x } from '@openaflow/model'\nimport { y } from './b.ts'`),
        file('packages/web/src/screens/a.ts', `import { y } from '../../src/b.ts'`),
      ]),
    ).toEqual([])
  })

  test('(a) an undeclared dependency fails', () => {
    const out = check([file('packages/server/src/a.ts', `import { x } from '@openaflow/model'`)], {}, [pkg('model', [], ['.']), pkg('server', [], ['./config'])])
    expect(out).toEqual([
      `packages/server/src/a.ts imports '@openaflow/model': rule (a), @openaflow/server does not list @openaflow/model in its package.json dependencies or devDependencies.`,
    ])
  })

  test('(a) a folder with no package.json can declare nothing', () => {
    const out = check([file('packages/hooks-plugin/test/a.test.ts', `import { x } from '@openaflow/model'`)], {
      allowed: { ...SYNTH_RULES.allowed, 'hooks-plugin': ['model'] },
    })
    expect(out).toEqual([
      `packages/hooks-plugin/test/a.test.ts imports '@openaflow/model': rule (a), packages/hooks-plugin has no package.json, so it can declare no dependency on @openaflow/model.`,
    ])
  })

  test('an import of a package that is not in the workspace fails', () => {
    expect(check([file('packages/server/src/a.ts', `import x from '@openaflow/nope'`)])).toEqual([
      `packages/server/src/a.ts imports '@openaflow/nope': no workspace package is named @openaflow/nope.`,
    ])
  })

  test('(b) an unknown subpath fails', () => {
    expect(check([file('packages/desktop/src/a.ts', `import { c } from '@openaflow/server/nope'`)], { wrongWay: [{ file: 'packages/desktop/src/a.ts', specifier: '@openaflow/server/nope' }] })).toEqual([
      `packages/desktop/src/a.ts imports '@openaflow/server/nope': rule (b), @openaflow/server has no './nope' in its package.json exports.`,
    ])
  })

  test('(b) a bare import needs a "." export', () => {
    expect(check([file('packages/desktop/src/a.ts', `import { c } from '@openaflow/server'`)], { wrongWay: [{ file: 'packages/desktop/src/a.ts', specifier: '@openaflow/server' }] })).toEqual([
      `packages/desktop/src/a.ts imports '@openaflow/server': rule (b), @openaflow/server has no '.' in its package.json exports.`,
    ])
  })

  test('(b) a package with no exports field takes no import', () => {
    const packages = [...SYNTH.filter((p) => p.folder !== 'server'), pkg('server', ['model', 'desktop'])]
    const out = check([file('packages/server/src/a.ts', `import x from '@openaflow/desktop/main'`)], { allowed: { ...SYNTH_RULES.allowed, server: ['model', 'desktop'] } }, packages)
    expect(out).toEqual([`packages/server/src/a.ts imports '@openaflow/desktop/main': rule (b), @openaflow/desktop has no exports field in its package.json.`])
  })

  test('(c) an edge that is not allowed fails, even when declared', () => {
    const packages = [...SYNTH.filter((p) => p.folder !== 'model'), pkg('model', ['web'], ['.'])]
    expect(check([file('packages/model/src/a.ts', `import { n } from '@openaflow/web/next-step'`)], { wrongWay: [{ file: 'packages/model/src/a.ts', specifier: '@openaflow/web/next-step' }] }, packages)).toEqual([
      `packages/model/src/a.ts imports '@openaflow/web/next-step': rule (c), model may not import web. Allowed for model: nothing.`,
    ])
  })

  test('(c) a package with no row in the allow-list fails', () => {
    const packages = [...SYNTH, pkg('extra', ['model'])]
    expect(check([file('packages/extra/src/a.ts', `import x from '@openaflow/model'`)], {}, packages)).toEqual([
      `packages/extra/src/a.ts imports '@openaflow/model': rule (c), extra has no row in ALLOWED, so it may import no package.`,
    ])
  })

  test('(d) a new import of an internal package fails', () => {
    expect(check([file('packages/desktop/src/a.ts', `import { c } from '@openaflow/server/config'`)])).toEqual([
      `packages/desktop/src/a.ts imports '@openaflow/server/config': rule (d), server is internal and this import is not in WRONG_WAY. Import from a shared package instead.`,
    ])
  })

  test('(d) a pinned import passes', () => {
    const pin = { file: 'packages/desktop/src/a.ts', specifier: '@openaflow/server/config' }
    expect(check([file(pin.file, `import { c } from '@openaflow/server/config'`)], { wrongWay: [pin] })).toEqual([])
  })

  test('(d) an import through a public door passes, with no pin', () => {
    const packages = [...SYNTH.filter((p) => p.folder !== 'server'), pkg('server', ['model'], ['./config', './link'])]
    expect(check([file('packages/desktop/src/a.ts', `import { c } from '@openaflow/server/link'`)], { doors: { server: ['./link'] } }, packages)).toEqual([])
  })

  test('(d) a package with a door: any other subpath fails, even one it exports', () => {
    const packages = [...SYNTH.filter((p) => p.folder !== 'server'), pkg('server', ['model'], ['./config', './link'])]
    expect(check([file('packages/desktop/src/a.ts', `import { c } from '@openaflow/server/config'`)], { doors: { server: ['./link'] } }, packages)).toEqual([
      `packages/desktop/src/a.ts imports '@openaflow/server/config': rule (d), server is internal and './config' is not its public door (./link), nor in WRONG_WAY. Import through the door instead.`,
    ])
  })

  test('(d) a door of one package opens no other: web has none', () => {
    expect(check([file('packages/desktop/src/a.ts', `import { n } from '@openaflow/web/next-step'`)], { doors: { server: ['./next-step'] } })).toEqual([
      `packages/desktop/src/a.ts imports '@openaflow/web/next-step': rule (d), web is internal and this import is not in WRONG_WAY. Import from a shared package instead.`,
    ])
  })

  test('(d) a pin is keyed by file: the same import in a new file fails', () => {
    const pin = { file: 'packages/desktop/src/a.ts', specifier: '@openaflow/server/config' }
    const out = check(
      [file(pin.file, `import { c } from '@openaflow/server/config'`), file('packages/desktop/src/b.ts', `import { c } from '@openaflow/server/config'`)],
      { wrongWay: [pin] },
    )
    expect(out).toEqual([
      `packages/desktop/src/b.ts imports '@openaflow/server/config': rule (d), server is internal and this import is not in WRONG_WAY. Import from a shared package instead.`,
    ])
  })

  test('(e) a relative import that leaves its package fails, and names where it lands', () => {
    expect(check([file('packages/web/src/screens/runs/a.test.ts', `import { loadFixture } from '../../../../model/test/load-fixture.ts'`)])).toEqual([
      `packages/web/src/screens/runs/a.test.ts imports '../../../../model/test/load-fixture.ts': rule (e), a relative import leaves packages/web and lands in packages/model. Import the package by name instead.`,
    ])
  })

  test('(e) an import that leaves packages/ entirely fails', () => {
    expect(check([file('packages/web/src/a.ts', `import p from '../../../package.json'`)])).toEqual([
      `packages/web/src/a.ts imports '../../../package.json': rule (e), a relative import leaves packages/web and lands in the repo root. Import the package by name instead.`,
    ])
  })

  test('(e) a near-miss name stays outside: packages/web-extra is not packages/web', () => {
    expect(check([file('packages/web/src/a.ts', `import x from '../../web-extra/src/b.ts'`)])).toEqual([
      `packages/web/src/a.ts imports '../../web-extra/src/b.ts': rule (e), a relative import leaves packages/web and lands in packages/web-extra. Import the package by name instead.`,
    ])
  })

  test('(e) an import that leaves the repo names no package', () => {
    expect(check([file('packages/web/src/a.ts', `import x from '../../../../elsewhere/x.ts'`)])).toEqual([
      `packages/web/src/a.ts imports '../../../../elsewhere/x.ts': rule (e), a relative import leaves packages/web and lands in a folder outside the repo. Import the package by name instead.`,
    ])
  })

  test('(e) a pinned escape passes', () => {
    const pin = { file: 'packages/web/src/a.test.ts', specifier: '../../model/test/load-fixture.ts' }
    expect(check([file(pin.file, `import { f } from '../../model/test/load-fixture.ts'`)], { escapes: [pin] })).toEqual([])
  })

  test('a stale baseline entry fails, in either baseline', () => {
    const out = check([], {
      wrongWay: [{ file: 'packages/desktop/src/gone.ts', specifier: '@openaflow/web/next-step' }],
      escapes: [{ file: 'packages/web/src/a.test.ts', specifier: '../../model/test/load-fixture.ts' }],
    })
    expect(out).toEqual([
      `WRONG_WAY pins packages/desktop/src/gone.ts importing '@openaflow/web/next-step', but no file has that import now. Delete the pin: the baseline only shrinks.`,
      `ESCAPES pins packages/web/src/a.test.ts importing '../../model/test/load-fixture.ts', but no file has that import now. Delete the pin: the baseline only shrinks.`,
    ])
  })

  // Each import form the regex scan missed: a plant of it that leaves its package must fail, and name the plant.
  test.each([
    `vi.mock('../../web/src/a.ts')`,
    `vi.doMock('../../web/src/a.ts', () => ({}))`,
    `const m = await vi.importActual('../../web/src/a.ts')`,
    `const m = await vi.importMock('../../web/src/a.ts')`,
    `const p = require.resolve('../../web/src/a.ts')`,
    `const u = new URL('../../web/src/a.ts', import.meta.url)`,
    `const m = await import(('../../web/src/a.ts'))`,
  ])('a plant of a form the regex scan missed fails, and names it: %s', (source) => {
    expect(check([file('packages/server/src/zz.test.ts', source)])).toEqual([
      `packages/server/src/zz.test.ts imports '../../web/src/a.ts': rule (e), a relative import leaves packages/server and lands in packages/web. Import the package by name instead.`,
    ])
  })

  test('a URL written with backslashes is checked where the URL parser lands it', () => {
    const source = String.raw`const u = new URL('..\\..\\web\\src\\a.ts', import.meta.url)`
    expect(check([file('packages/server/src/zz.test.ts', source)])).toEqual([
      `packages/server/src/zz.test.ts imports '../../web/src/a.ts': rule (e), a relative import leaves packages/server and lands in packages/web. Import the package by name instead.`,
    ])
  })

  test('a vi.mock of another package by name meets every rule an import does', () => {
    expect(check([file('packages/model/src/zz.test.ts', `vi.mock('@openaflow/web/selection', () => ({}))`)])).toEqual([
      `packages/model/src/zz.test.ts imports '@openaflow/web/selection': rule (a), @openaflow/model does not list @openaflow/web in its package.json dependencies or devDependencies.`,
      `packages/model/src/zz.test.ts imports '@openaflow/web/selection': rule (b), @openaflow/web has no './selection' in its package.json exports.`,
      `packages/model/src/zz.test.ts imports '@openaflow/web/selection': rule (c), model may not import web. Allowed for model: nothing.`,
      `packages/model/src/zz.test.ts imports '@openaflow/web/selection': rule (d), web is internal and this import is not in WRONG_WAY. Import from a shared package instead.`,
    ])
  })

  test('a URL to a file in its own package passes, and a URL to a folder is no import', () => {
    expect(
      check([
        file('packages/web/src/a.test.ts', `readFileSync(new URL('./RunsScreen.tsx', import.meta.url))\nnew URL('../vite.config.ts', import.meta.url)`),
        file('packages/desktop/scripts/b.test.ts', `const web = fileURLToPath(new URL('../../web', import.meta.url))`),
      ]),
    ).toEqual([])
  })

  test('a regex with /* in it does not hide the import after it', () => {
    const source = "export const isSep = (s: string) => /[/*]/.test(s)\nimport { x } from '@openaflow/web/selection'\n/** end */"
    expect(check([file('packages/model/src/zz.ts', source)])).toEqual([
      `packages/model/src/zz.ts imports '@openaflow/web/selection': rule (a), @openaflow/model does not list @openaflow/web in its package.json dependencies or devDependencies.`,
      `packages/model/src/zz.ts imports '@openaflow/web/selection': rule (b), @openaflow/web has no './selection' in its package.json exports.`,
      `packages/model/src/zz.ts imports '@openaflow/web/selection': rule (c), model may not import web. Allowed for model: nothing.`,
      `packages/model/src/zz.ts imports '@openaflow/web/selection': rule (d), web is internal and this import is not in WRONG_WAY. Import from a shared package instead.`,
    ])
  })

  test('a regex with a backtick, then a template with /*, does not hide the import after them', () => {
    const source = "const tick = /`/\nconst t = `a /* b`\nimport { n } from '@openaflow/web/next-step'\n/** end */"
    expect(check([file('packages/desktop/src/zz.ts', source)])).toEqual([
      `packages/desktop/src/zz.ts imports '@openaflow/web/next-step': rule (d), web is internal and this import is not in WRONG_WAY. Import from a shared package instead.`,
    ])
  })

  test('a regex with [*`] in it does not hide the vi.mock after it', () => {
    const source = "const strip = (s: string) => s.replace(/[*`]/g, '')\nvi.mock('../../web/src/a.ts')\nconst t = `x`"
    expect(check([file('packages/server/src/zz.test.ts', source)])).toEqual([
      `packages/server/src/zz.test.ts imports '../../web/src/a.ts': rule (e), a relative import leaves packages/server and lands in packages/web. Import the package by name instead.`,
    ])
  })

  test('a comment inside an import list does not hide the import from the rules', () => {
    const source = "import {\n  nextSteps, // it's used\n} from '@openaflow/web/next-step'"
    expect(check([file('packages/desktop/src/zz.ts', source)])).toEqual([
      `packages/desktop/src/zz.ts imports '@openaflow/web/next-step': rule (d), web is internal and this import is not in WRONG_WAY. Import from a shared package instead.`,
    ])
  })

  test('an import in a comment or a string is no import', () => {
    for (const source of [
      `// import { c } from '@openaflow/server/config'`,
      `/* vi.mock('../../web/src/a.ts') */`,
      `const s = "import { c } from '@openaflow/server/config'"`,
      'const t = `await import(\'../../web/src/a.ts\')`',
    ]) {
      expect(check([file('packages/desktop/src/a.ts', source)]), source).toEqual([])
    }
  })

  test('a pin whose only use is a comment is stale', () => {
    const pin = { file: 'packages/desktop/src/a.ts', specifier: '@openaflow/server/config' }
    expect(check([file(pin.file, `// import { c } from '@openaflow/server/config'`)], { wrongWay: [pin] })).toEqual([
      `WRONG_WAY pins packages/desktop/src/a.ts importing '@openaflow/server/config', but no file has that import now. Delete the pin: the baseline only shrinks.`,
    ])
  })

  test('a file the scan cannot read fails, and names the file', () => {
    const out = check([
      file('packages/web/src/broken.ts', `import x from '@openaflow/model'\nconst = 1`),
      file('packages/web/src/computed.ts', `const m = await import(\`./\${name}.ts\`)`),
      file('packages/web/src/fine.ts', `import x from '../../model/src/a.ts'`),
    ])
    expect(out).toHaveLength(3)
    expect(out[0]).toMatch(/^packages\/web\/src\/broken\.ts does not parse: /)
    expect(out[1]).toBe(`packages/web/src/computed.ts:1: import() takes a computed specifier, so no scan can check where it leads. Write the specifier as a string literal.`)
    // One unreadable file does not stop the check of the others.
    expect(out[2]).toBe(`packages/web/src/fine.ts imports '../../model/src/a.ts': rule (e), a relative import leaves packages/web and lands in packages/model. Import the package by name instead.`)
  })

  test('a package may import itself by name, through its own exports', () => {
    expect(
      check([file('packages/model/src/a.ts', `import x from '@openaflow/model'\nimport y from '@openaflow/model/nope'`)]),
    ).toEqual([`packages/model/src/a.ts imports '@openaflow/model/nope': rule (b), @openaflow/model has no './nope' in its package.json exports.`])
  })

  test('a test file is a *.test file anywhere, or any file under the package\'s own test/ folder', () => {
    for (const path of [
      'packages/web/src/a.test.ts',
      'packages/web/src/screens/runs/a.test.tsx',
      'packages/desktop/src/real-exit.test.mts',
      'packages/desktop/test/electron-harness.ts',
      'packages/desktop/test/fixtures/fake-claude.mjs',
      'packages/pty-host/test/real-claude-helpers.ts',
    ]) {
      expect(isTestFile(path), path).toBe(true)
    }
    for (const path of [
      'packages/server/src/testing.ts',
      'packages/pty-host/scripts/build.ts',
      'packages/web/src/contest/a.ts',
      'packages/web/src/latest.ts',
      'packages/web/src/a.test-utils.ts',
      'packages/web/src/test/a.ts',
      'packages/web/vite.config.ts',
      'packages/model/test.ts',
      'test/a.test.ts',
    ]) {
      expect(isTestFile(path), path).toBe(false)
    }
  })

  // A testing door: an `exports` key that hands other packages' tests a helper or internals. Tests only.
  const withTesting = (): Pkg[] => [
    pkg('model', [], ['.', './testing']),
    pkg('server', ['model'], ['./config', './link', './testing']),
    pkg('web', ['model', 'server'], ['./next-step']),
    pkg('desktop', ['model', 'server', 'web']),
    { ...pkg('pty-host', ['server'], ['./protocol']), runtimeDeps: [] },
    { folder: 'hooks-plugin', deps: [] },
  ]
  const testingRules: Partial<Rules> = {
    allowed: { ...SYNTH_RULES.allowed, 'pty-host': [] },
    doors: { server: ['./link'] },
    testingDoors: { model: ['./testing'], server: ['./testing'] },
    testEdges: { 'pty-host': ['server'] },
  }

  test('(f) a testing door passes from a test file and from a file under test/', () => {
    expect(
      check(
        [
          file('packages/web/src/screens/a.test.ts', `import { loadFixture } from '@openaflow/model/testing'`),
          file('packages/desktop/src/b.test.ts', `import { projectDirName } from '@openaflow/server/testing'`),
          file('packages/desktop/test/harness.ts', `import { projectDirName } from '@openaflow/server/testing'`),
          file('packages/pty-host/test/real-a.test.ts', `import { envKey } from '@openaflow/server/testing'`),
          file('packages/pty-host/test/helpers.ts', `import type { SessionCommand } from '@openaflow/server/testing'`),
        ],
        testingRules,
        withTesting(),
      ),
    ).toEqual([])
  })

  test('(f) a testing door fails from a non-test file', () => {
    const out = check(
      [
        file('packages/web/src/screens/a.ts', `import { loadFixture } from '@openaflow/model/testing'`),
        file('packages/desktop/src/main-helper.ts', `import { projectDirName } from '@openaflow/server/testing'`),
        file('packages/desktop/scripts/bundle.ts', `import { projectDirName } from '@openaflow/server/testing'`),
      ],
      testingRules,
      withTesting(),
    )
    expect(out).toEqual([
      `packages/web/src/screens/a.ts imports '@openaflow/model/testing': rule (f), './testing' is a testing door of model: only a test file (*.test.ts, or a file under the package's test/ folder) may import it.`,
      `packages/desktop/src/main-helper.ts imports '@openaflow/server/testing': rule (f), './testing' is a testing door of server: only a test file (*.test.ts, or a file under the package's test/ folder) may import it.`,
      `packages/desktop/scripts/bundle.ts imports '@openaflow/server/testing': rule (f), './testing' is a testing door of server: only a test file (*.test.ts, or a file under the package's test/ folder) may import it.`,
    ])
  })

  test('(f) a package may not take its own testing door into a non-test file', () => {
    // Model's helper reads files: through its own door, it would bring I/O into src/ past no-io.test.ts.
    expect(check([file('packages/model/src/a.ts', `import { loadFixture } from '@openaflow/model/testing'`)], testingRules, withTesting())).toEqual([
      `packages/model/src/a.ts imports '@openaflow/model/testing': rule (f), './testing' is a testing door of model: only a test file (*.test.ts, or a file under the package's test/ folder) may import it.`,
    ])
  })

  test('(f) a subpath named testing is no door unless TESTING_DOORS lists it', () => {
    const out = check([file('packages/desktop/src/a.test.ts', `import { x } from '@openaflow/server/testing'`)], { ...testingRules, testingDoors: {} }, withTesting())
    expect(out).toEqual([
      `packages/desktop/src/a.test.ts imports '@openaflow/server/testing': rule (d), server is internal and './testing' is not its public door (./link), nor in WRONG_WAY. Import through the door instead.`,
    ])
  })

  test('(c) a test-only edge opens only the testing door, and only from a test file', () => {
    const out = check(
      [
        file('packages/pty-host/test/a.test.ts', `import { x } from '@openaflow/server/link'`),
        file('packages/pty-host/src/session.ts', `import { x } from '@openaflow/server/testing'`),
      ],
      testingRules,
      withTesting(),
    )
    expect(out).toEqual([
      `packages/pty-host/test/a.test.ts imports '@openaflow/server/link': rule (c), pty-host may import server only in TEST_EDGES: from a test file, through a testing door (./testing).`,
      `packages/pty-host/src/session.ts imports '@openaflow/server/testing': rule (f), './testing' is a testing door of server: only a test file (*.test.ts, or a file under the package's test/ folder) may import it.`,
      `packages/pty-host/src/session.ts imports '@openaflow/server/testing': rule (c), pty-host may import server only in TEST_EDGES: from a test file, through a testing door (./testing).`,
    ])
  })

  test('(c) a test-only edge must be a devDependency, never a runtime dependency', () => {
    const packages = withTesting().map((p) => (p.folder === 'pty-host' ? { ...p, runtimeDeps: ['@openaflow/server'] } : p))
    expect(check([file('packages/pty-host/test/a.test.ts', `import { x } from '@openaflow/server/testing'`)], testingRules, packages)).toEqual([
      `packages/pty-host/test/a.test.ts imports '@openaflow/server/testing': rule (c), pty-host reaches server only in TEST_EDGES, so @openaflow/pty-host must list @openaflow/server in devDependencies, not dependencies.`,
    ])
  })

  test('(c) a test-only edge of one package opens it for no other', () => {
    const packages = withTesting().map((p) => (p.folder === 'model' ? pkg('model', ['server'], ['.', './testing']) : p))
    expect(check([file('packages/model/test/a.test.ts', `import { x } from '@openaflow/server/testing'`)], testingRules, packages)).toEqual([
      `packages/model/test/a.test.ts imports '@openaflow/server/testing': rule (c), model may not import server. Allowed for model: nothing.`,
    ])
  })

  test('a file outside packages/ is not checked', () => {
    expect(check([file('test/a.ts', `import x from '../packages/web/src/a.ts'`)])).toEqual([])
  })
})

describe('the real repo', () => {
  const packages = realPackages()
  const files = realFiles(packages)

  test('every package folder has a row in ALLOWED, and every row a folder', () => {
    expect(packages.map((p) => p.folder).sort()).toEqual(Object.keys(ALLOWED).sort())
  })

  test('the scan reaches the files it must', () => {
    const paths = files.map((f) => f.path)
    expect(paths).toContain('packages/web/vite.config.ts')
    expect(paths).toContain('packages/model/test/load-fixture.ts')
    expect(paths).toContain('packages/hooks-plugin/test/record.test.ts')
    // Fixture folders hold code too (fake `claude` scripts), so they are scanned like any other folder.
    expect(paths).toContain('packages/desktop/test/fixtures/fake-session-claude.mjs')
    const attention = files.find((f) => f.path === 'packages/desktop/src/tray/attention.ts')
    expect(specifiers(attention?.source ?? '', 'packages/desktop/src/tray/attention.ts')).toContain('@openaflow/model')
  })

  test('each internal package exports exactly its doors and its testing doors', () => {
    for (const folder of INTERNAL) {
      expect(packages.find((p) => p.folder === folder)?.exports ?? [], folder).toEqual([...(DOORS[folder] ?? []), ...(TESTING_DOORS[folder] ?? [])])
    }
  })

  test('reads which dependencies are runtime ones, apart from devDependencies', () => {
    // Rule (c) needs this split to hold a test-only edge to devDependencies.
    const byFolder = (folder: string) => packages.find((p) => p.folder === folder)
    expect(byFolder('server')?.runtimeDeps).toContain('@openaflow/model')
    expect(byFolder('pty-host')?.deps).toContain('@openaflow/server')
    expect(byFolder('pty-host')?.runtimeDeps).not.toContain('@openaflow/server')
  })

  test('each testing door is an export of its package', () => {
    for (const [folder, doors] of Object.entries(TESTING_DOORS)) {
      expect(packages.find((p) => p.folder === folder)?.exports ?? [], folder).toEqual(expect.arrayContaining(doors))
    }
  })

  test('keeps its package boundaries', () => {
    expect(checkBoundaries(packages, files, RULES)).toEqual([])
  })
})
