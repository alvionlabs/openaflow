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
  'pty-host': [],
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
  // stop message, the drain cap, and the token page. `src/link.ts` re-exports exactly those. No other subpath opens.
  server: ['./link'],
}

// Testing doors: `exports` keys that hand other packages' tests a helper or internals. Rule (f): only a test file
// (`*.test.ts` anywhere, or any file under the package's own `test/` folder) may import one, the package's own
// non-test files included. A testing door of an INTERNAL package passes rule (d) like a door.
const TESTING_DOORS: Record<string, string[]> = {}

// Test-only edges: package folder → the packages its test files may import through a testing door, though the edge
// is not in ALLOWED. The edge must be a devDependency. Any other import along it fails rule (c).
const TEST_EDGES: Record<string, string[]> = {}

const pins = (file: string, ...specs: string[]): Pin[] => specs.map((specifier) => ({ file, specifier }))

// Imports of an INTERNAL package that don't go through a door, by importing file and specifier. Empty: the shell
// takes shared logic from model and the server's process link from its door. A new pin needs a reason beside it.
const WRONG_WAY: Pin[] = []

// Relative imports that leave their package today, by importing file and specifier. Later refactor steps remove them.
const ESCAPES: Pin[] = [
  // web tests → model's test helper.
  ...pins('packages/web/src/screens/runs/elsewhere.test.ts', '../../../../model/test/load-fixture.ts'),
  ...pins('packages/web/src/screens/runs/next-step.test.ts', '../../../../model/test/load-fixture.ts'),
  ...pins('packages/web/src/screens/runs/plan-view.test.ts', '../../../../model/test/load-fixture.ts'),
  ...pins('packages/web/src/screens/runs/runs-screen.test.ts', '../../../../model/test/load-fixture.ts'),
  ...pins('packages/web/src/screens/runs/tab-panels.test.ts', '../../../../model/test/load-fixture.ts'),
  // desktop tests → model's test helper, server's src, and pty-host's build script. Past every `exports`.
  ...pins('packages/desktop/src/attention.test.ts', '../../model/test/load-fixture.ts'),
  ...pins('packages/desktop/src/notifier.test.ts', '../../model/test/load-fixture.ts'),
  ...pins('packages/desktop/src/licence-notices.test.ts', '../../pty-host/scripts/build.ts'),
  ...pins('packages/desktop/src/proof-install.test.ts', '../../server/src/transcript-files.ts'),
  ...pins('packages/desktop/src/proof-update.test.ts', '../../server/src/transcript-files.ts'),
  ...pins('packages/desktop/src/real-exit.test.ts', '../../server/src/transcript-files.ts'),
  ...pins('packages/desktop/src/real-resume.test.ts', '../../server/src/workflow-flags.ts'),
  ...pins('packages/desktop/src/real-session.test.ts', '../../server/src/transcript-files.ts', '../../server/src/workflow-flags.ts'),
  ...pins('packages/desktop/src/real-terminal-tab.test.ts', '../../server/src/transcript-files.ts'),
  ...pins('packages/desktop/test/electron-harness.ts', '../../server/src/transcript-files.ts'),
  // pty-host tests → server's src. This direction is not in ALLOWED: pty-host imports nothing.
  ...pins('packages/pty-host/test/real-claude-helpers.ts', '../../server/src/bin-path.ts', '../../server/src/session-command.ts'),
  ...pins('packages/pty-host/test/real-claude-start.test.ts', '../../server/src/bin-path.ts', '../../server/src/hook-state.ts', '../../server/src/session-command.ts'),
  ...pins('packages/pty-host/test/real-workflow-deny.test.ts', '../../server/src/bin-path.ts', '../../server/src/session-command.ts', '../../server/src/workflow-flags.ts'),
  ...pins(
    'packages/pty-host/test/real-workflow-resume.test.ts',
    '../../server/src/bin-path.ts',
    '../../server/src/claude-runner.ts',
    '../../server/src/hook-state.ts',
    '../../server/src/session-command.ts',
    '../../server/src/workflow-flags.ts',
  ),
  ...pins('packages/pty-host/test/real-workflow-start.test.ts', '../../server/src/bin-path.ts', '../../server/src/session-command.ts', '../../server/src/workflow-flags.ts'),
]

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
  test('sees every import form', () => {
    const cases: [string, string[]][] = [
      [`import x from 'a'`, ['a']],
      [`import * as ns from "a"`, ['a']],
      [`import x, { y } from 'a'`, ['a']],
      [`import type { T } from 'a'`, ['a']],
      [`import { type T, v } from '@openaflow/model'`, ['@openaflow/model']],
      [`import 'a'`, ['a']],
      [`import "./side-effect.css"`, ['./side-effect.css']],
      [`export * from 'a'`, ['a']],
      [`export * as ns from 'a'`, ['a']],
      [`export { a } from 'a'`, ['a']],
      [`export type { T } from 'a'`, ['a']],
      [`const m = await import('a')`, ['a']],
      [`const m = await import(\n  "a"\n)`, ['a']],
      [`const m = await import('a', { with: { type: 'json' } })`, ['a']],
      [`const m = await import(/* @vite-ignore */ 'a')`, ['a']],
      [`type M = typeof import('a')`, ['a']],
      [`const m = require('a')`, ['a']],
      [`const m = require( "a" )`, ['a']],
      [`import {\n  a,\n  b,\n  type C,\n} from '../../model/test/load-fixture.ts'`, ['../../model/test/load-fixture.ts']],
      [`import data from './data.json' with { type: 'json' }`, ['./data.json']],
      // Minified or hand-packed code: no space after the keyword.
      [`import{x}from'a'`, ['a']],
      [`import*as ns from'a'`, ['a']],
      [`import type{T}from'a'`, ['a']],
      [`export{a}from'a'`, ['a']],
      [`export*from'a'`, ['a']],
      [`export*as ns from'a'`, ['a']],
      [`export type{T}from'a'`, ['a']],
    ]
    for (const [source, expected] of cases) expect(specifiers(source), source).toEqual(expected)
  })

  test('finds each import of a file once, in source order', () => {
    expect(specifiers(`import a from 'a'\nimport 'b'\nexport * from 'c'\nconst d = require('d')\nawait import('e')`)).toEqual(['a', 'b', 'c', 'd', 'e'])
  })

  test('counts a specifier once when two patterns reach it', () => {
    // The word "import" in the comment and the `from` of the export below meet in the first pattern too.
    expect(specifiers(`// tests import this\nexport { b } from './c'`)).toEqual(['./c'])
  })

  test('sees an import whose list holds a comment', () => {
    const cases: [string, string[]][] = [
      [`import {\n  LIVE_TICK_MS, // it's used\n} from '@openaflow/web/selection'`, ['@openaflow/web/selection']],
      [`import { a /* b; c */ } from 'a'`, ['a']],
      ['import {\n  a, // see "b"\n  c, // and `d`\n} from \'a\'', ['a']],
    ]
    for (const [source, expected] of cases) expect(specifiers(source), source).toEqual(expected)
  })

  test('ignores an import in a comment, but keeps comment marks inside strings', () => {
    const cases: [string, string[]][] = [
      [`// import x from 'a'`, []],
      [`/* import 'a' */`, []],
      [`/*\n * await import('a')\n */`, []],
      [`const r = require('a') // require('b')`, ['a']],
      [`const u = 'http://x/*'\nimport y from 'b'`, ['b']],
      ['const t = `// not a comment`\nimport y from "b"', ['b']],
      [`import x from 'a//b'`, ['a//b']],
      // A regex literal with a quote and an escaped `//` in it: the scan must not take either as a string or a comment.
      [String.raw`const r = /["']x\/\//` + `\nimport y from 'b'`, ['b']],
      [String.raw`const r = /x\/\//; import y from 'b'`, ['b']],
      // A lone quote in a regex literal: the comment on the next line still counts as a comment.
      [`const q = /'/\n// import x from 'a'\nimport y from 'b'`, ['b']],
    ]
    for (const [source, expected] of cases) expect(specifiers(source), source).toEqual(expected)
  })

  test('reads every JavaScript and TypeScript file kind', () => {
    for (const name of ['a.ts', 'a.tsx', 'a.mts', 'a.cts', 'a.d.ts', 'a.js', 'a.jsx', 'a.mjs', 'a.cjs']) expect(isSourceFile(name), name).toBe(true)
    for (const name of ['a.json', 'a.md', 'a.css', 'a.sh', 'a.ts.snap', 'a.tsv', 'ts']) expect(isSourceFile(name), name).toBe(false)
  })

  test('ignores text that only looks like an import', () => {
    for (const source of [
      `const s = 'pnpm --filter @openaflow/server test'`,
      `// see the @openaflow/web package`,
      `const imported = from('a')`,
      `const important = from + 'a'`,
      `<p>important from 'Bob'</p>`,
      `const exports = { a } ; from('a')`,
      `const s = typeof{a}from + 'a'`,
      'const m = await import(`./${name}.ts`)',
      `new URL('../../web', import.meta.url)`,
    ]) {
      expect(specifiers(source), source).toEqual([])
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

  // The comment pass does not know regex literals. A slip there may add a hit, but must never hide an import.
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

  test('a comment inside an import list does not hide the import from the rules', () => {
    const source = "import {\n  nextSteps, // it's used\n} from '@openaflow/web/next-step'"
    expect(check([file('packages/desktop/src/zz.ts', source)])).toEqual([
      `packages/desktop/src/zz.ts imports '@openaflow/web/next-step': rule (d), web is internal and this import is not in WRONG_WAY. Import from a shared package instead.`,
    ])
  })

  test('a commented-out import is still checked, but keeps no pin in use', () => {
    expect(check([file('packages/desktop/src/a.ts', `// import { c } from '@openaflow/server/config'`)])).toEqual([
      `packages/desktop/src/a.ts imports '@openaflow/server/config': rule (d), server is internal and this import is not in WRONG_WAY. Import from a shared package instead.`,
    ])
  })

  test('a pin whose only use is a comment is stale', () => {
    const pin = { file: 'packages/desktop/src/a.ts', specifier: '@openaflow/server/config' }
    expect(check([file(pin.file, `// import { c } from '@openaflow/server/config'`)], { wrongWay: [pin] })).toEqual([
      `WRONG_WAY pins packages/desktop/src/a.ts importing '@openaflow/server/config', but no file has that import now. Delete the pin: the baseline only shrinks.`,
    ])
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
    const attention = files.find((f) => f.path === 'packages/desktop/src/attention.ts')
    expect(specifiers(attention?.source ?? '')).toContain('@openaflow/model')
  })

  test('each internal package exports exactly its doors', () => {
    for (const folder of INTERNAL) {
      expect(packages.find((p) => p.folder === folder)?.exports ?? [], folder).toEqual(DOORS[folder] ?? [])
    }
  })

  test('keeps its package boundaries', () => {
    expect(checkBoundaries(packages, files, RULES)).toEqual([])
  })
})
