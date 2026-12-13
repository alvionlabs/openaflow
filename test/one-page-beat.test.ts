import { readdirSync, readFileSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseSync } from 'oxc-parser'
import { describe, expect, test } from 'vitest'

// `PAGE_BEAT_MS` has one home, model's intervals.ts. The page (web), the shell (desktop), and the pty host (through
// protocol.ts) all import it from there. A second binding of the name anywhere else could let the host's idea of the
// beat drift from the page's, so this test parses every package's code and fails on one.

const NAME = 'PAGE_BEAT_MS'
const HOME = 'packages/model/src/intervals.ts'

// What counts as a binding of the name, on oxlint's own parser (oxc), so regex literals, templates, and JSX can't hide
// code:
// - a declared name: `const`/`let`/`var` (each name of a list, and each name a destructuring pattern binds, with
//   rest and defaults), a function, a class, an enum, an interface, a type alias, or a namespace;
// - a parameter of a function, an arrow (with or without parentheses), a constructor parameter property, or `catch`;
// - a class field or accessor, with any modifiers, and an enum member;
// - a name that holds another value: `import { X as NAME }`, `import NAME from`, `import * as NAME`, and
//   `export { X as NAME }`.
// Not a binding: a plain `import { NAME }` or `export { NAME }` (it hands on the one value), a read or an assignment
// of the name (an assignment needs a binding, which counts on its own), a property key (`{ NAME: x }`, a destructured
// key, `x.NAME`), and a method (`{ NAME() {} }`, `class { NAME() {} }`, a getter): a method is a property's function,
// not a beat value.

type Node = { type: string; [key: string]: unknown }

const isNode = (v: unknown): v is Node => typeof v === 'object' && v !== null && typeof (v as Node).type === 'string'
const named = (v: unknown, name: string): boolean => isNode(v) && v.type === 'Identifier' && v.name === name
/** The name of an import or export: an identifier or a string literal. */
const nameOf = (v: unknown): unknown => (isNode(v) ? (v.type === 'Identifier' ? v.name : v.value) : undefined)

/** The identifiers that a binding pattern binds. Default values and computed keys are expressions: they bind nothing. */
function patternNames(p: unknown, out: Node[]): void {
  if (!isNode(p)) return
  switch (p.type) {
    case 'Identifier':
      out.push(p)
      return
    case 'ObjectPattern':
      for (const prop of p.properties as Node[]) patternNames(prop.type === 'RestElement' ? prop.argument : prop.value, out)
      return
    case 'ArrayPattern':
      for (const el of p.elements as unknown[]) patternNames(el, out)
      return
    case 'RestElement':
      patternNames(p.argument, out)
      return
    case 'AssignmentPattern':
      patternNames(p.left, out)
      return
    case 'TSParameterProperty':
      patternNames(p.parameter, out)
      return
  }
}

/** The identifiers that `node` itself binds, not those of its children. */
function bound(node: Node): Node[] {
  const out: Node[] = []
  switch (node.type) {
    case 'VariableDeclarator':
      patternNames(node.id, out)
      break
    case 'FunctionDeclaration':
    case 'FunctionExpression':
    case 'ArrowFunctionExpression':
    case 'TSDeclareFunction':
      if (isNode(node.id)) out.push(node.id)
      for (const p of node.params as unknown[]) patternNames(p, out)
      break
    case 'CatchClause':
      patternNames(node.param, out)
      break
    case 'ClassDeclaration':
    case 'ClassExpression':
    case 'TSEnumDeclaration':
    case 'TSEnumMember':
    case 'TSInterfaceDeclaration':
    case 'TSTypeAliasDeclaration':
    case 'TSModuleDeclaration':
      if (isNode(node.id)) out.push(node.id)
      break
    case 'PropertyDefinition':
    case 'AccessorProperty':
    case 'TSAbstractPropertyDefinition':
    case 'TSAbstractAccessorProperty':
      if (!node.computed && isNode(node.key)) out.push(node.key)
      break
    case 'ImportSpecifier':
      if (nameOf(node.imported) !== nameOf(node.local) && isNode(node.local)) out.push(node.local)
      break
    case 'ImportDefaultSpecifier':
    case 'ImportNamespaceSpecifier':
      if (isNode(node.local)) out.push(node.local)
      break
    case 'ExportSpecifier':
      if (nameOf(node.exported) !== nameOf(node.local) && isNode(node.exported)) out.push(node.exported)
      break
  }
  return out
}

/** The bindings of `name` in a file, by start offset. Throws when the file does not parse, so a scan is never blind. */
export function bindings(filename: string, source: string, name = NAME): number[] {
  const { program, errors } = parseSync(filename, source)
  if (errors.length > 0) throw new Error(`${filename} does not parse: ${errors.map((e) => e.message).join('; ')}`)
  const found: number[] = []
  const walk = (v: unknown): void => {
    if (Array.isArray(v)) {
      for (const x of v) walk(x)
      return
    }
    if (!isNode(v)) return
    for (const id of bound(v)) if (named(id, name)) found.push(id.start as number)
    for (const key of Object.keys(v)) if (key !== 'type' && typeof v[key] === 'object') walk(v[key])
  }
  walk(program)
  return found.sort((a, b) => a - b)
}

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const SOURCE = /\.(?:[cm]?[jt]sx?)$/
const SKIPPED = /(?:^|[/\\])(?:node_modules|dist|release)(?:[/\\]|$)/

/** Every package's files under src/, scripts/, and test/, by repo-relative path with forward slashes. */
export function packageSources(): string[] {
  const packages = join(ROOT, 'packages')
  return readdirSync(packages, { withFileTypes: true })
    .filter((e) => e.isDirectory())
    .flatMap((e) =>
      ['src', 'scripts', 'test'].flatMap((dir) => {
        const full = join(packages, e.name, dir)
        try {
          return readdirSync(full, { recursive: true, encoding: 'utf8' })
            .filter((f) => SOURCE.test(f) && !SKIPPED.test(f))
            .map((f) => relative(ROOT, join(full, f)).replace(/\\/g, '/'))
        } catch {
          return []
        }
      }),
    )
}

describe('bindings', () => {
  const count = (source: string) => bindings('case.tsx', source).length

  test('finds every kind of binding', () => {
    const cases = [
      `const PAGE_BEAT_MS = 5_000`,
      `export const PAGE_BEAT_MS: number = 5_000`,
      `export const SOME_OTHER = 1, PAGE_BEAT_MS = 5_000`,
      `export const SOME_OTHER = 1,\n  PAGE_BEAT_MS = 5_000`,
      `let a, PAGE_BEAT_MS`,
      `let a = f(1, 2),\n  PAGE_BEAT_MS`,
      `for (const PAGE_BEAT_MS of beats) {}`,
      `export const { PAGE_BEAT_MS } = { PAGE_BEAT_MS: 5_000 }`,
      `const { a, b: { PAGE_BEAT_MS } } = x`,
      `const { a: PAGE_BEAT_MS } = x`,
      `const { PAGE_BEAT_MS = 5_000 } = x`,
      `const { ...PAGE_BEAT_MS } = x`,
      `const [a, PAGE_BEAT_MS] = x`,
      `const [...PAGE_BEAT_MS] = x`,
      `export function PAGE_BEAT_MS() {}`,
      `async function PAGE_BEAT_MS() {}`,
      `function* PAGE_BEAT_MS() {}`,
      `const f = function PAGE_BEAT_MS() {}`,
      `class PAGE_BEAT_MS {}`,
      `const C = class PAGE_BEAT_MS {}`,
      `enum PAGE_BEAT_MS { A }`,
      `enum Beats { PAGE_BEAT_MS = 5_000 }`,
      `class Beats { PAGE_BEAT_MS = 5_000 }`,
      `class Beats { private PAGE_BEAT_MS: number = 5_000 }`,
      `class Beats { static readonly PAGE_BEAT_MS = 5_000 }`,
      `class Beats { accessor PAGE_BEAT_MS = 5_000 }`,
      `abstract class Beats { abstract PAGE_BEAT_MS: number }`,
      `class Beats { constructor(private readonly PAGE_BEAT_MS = 5_000) {} }`,
      `type PAGE_BEAT_MS = 5_000`,
      `interface PAGE_BEAT_MS {}`,
      `namespace PAGE_BEAT_MS {}`,
      `export { BEAT as PAGE_BEAT_MS }`,
      `export { BEAT as PAGE_BEAT_MS } from './a.ts'`,
      `import { BEAT as PAGE_BEAT_MS } from './a.ts'`,
      `import * as PAGE_BEAT_MS from './a.ts'`,
      `import PAGE_BEAT_MS from './a.ts'`,
      `const f = (PAGE_BEAT_MS) => 1`,
      `const f = PAGE_BEAT_MS => 1`,
      `const f = (a: number, PAGE_BEAT_MS: number): number => a`,
      `function f(a, { PAGE_BEAT_MS }) {}`,
      `function f(PAGE_BEAT_MS = 5_000) {}`,
      `try {} catch (PAGE_BEAT_MS) {}`,
      // Round 2: a regex literal with a backtick or a quote must not hide the code after it.
      'const r = /[`]/\nconst PAGE_BEAT_MS = 5_000',
      `const r = /'/\nconst PAGE_BEAT_MS = 5_000`,
      `const r = /"/\nconst PAGE_BEAT_MS = 5_000`,
      'const s = `${a}`\nconst PAGE_BEAT_MS = 5_000',
      `const v = <p>don't</p>\nconst PAGE_BEAT_MS = 5_000`,
    ]
    for (const source of cases) expect(count(source), source).toBe(1)
  })

  test('skips imports, re-exports, uses, assignments, keys, methods, comments, and strings', () => {
    const cases = [
      `import { PAGE_BEAT_MS } from '@openaflow/model'`,
      `import { type PAGE_BEAT_MS, b } from '@openaflow/model'`,
      `import { PAGE_BEAT_MS as HOST_PAGE_BEAT_MS } from '@openaflow/pty-host/protocol'`,
      `export { PAGE_BEAT_MS } from '@openaflow/model'`,
      `import { PAGE_BEAT_MS } from '@openaflow/model'\nexport { PAGE_BEAT_MS }`,
      `setInterval(beat, PAGE_BEAT_MS)`,
      `await vi.advanceTimersByTimeAsync(PAGE_BEAT_MS * 2 - 1)`,
      `for (let t = 0; t < DEAD_PORT_MS * 3; t += PAGE_BEAT_MS) {}`,
      `if (PAGE_BEAT_MS === 5_000 || PAGE_BEAT_MS >= x) {}`,
      `const x = ok ? PAGE_BEAT_MS : 0`,
      `const o = { every: PAGE_BEAT_MS, PAGE_BEAT_MS }`,
      `const o = { PAGE_BEAT_MS: 5_000 }`,
      `const o = { PAGE_BEAT_MS() {} }`,
      `class Beats { PAGE_BEAT_MS() {} }`,
      `class Beats { get PAGE_BEAT_MS() { return 1 } }`,
      `const { PAGE_BEAT_MS: beat } = model`,
      `const { a = PAGE_BEAT_MS } = x`,
      `const f = (a = PAGE_BEAT_MS) => a`,
      `function f(a: typeof PAGE_BEAT_MS) {}`,
      `PAGE_BEAT_MS = 5_000`,
      `;({ PAGE_BEAT_MS } = x)`,
      `;[a, PAGE_BEAT_MS] = x`,
      `x[PAGE_BEAT_MS] = 1`,
      `model.PAGE_BEAT_MS = 1`,
      `const n = model?.PAGE_BEAT_MS`,
      `// const PAGE_BEAT_MS = 5_000`,
      `/* export const PAGE_BEAT_MS = 5_000 */`,
      `it('const PAGE_BEAT_MS = 5_000', () => {})`,
      'const s = `let PAGE_BEAT_MS = 1`',
      `const r = /const PAGE_BEAT_MS = 1/`,
      `const MY_PAGE_BEAT_MS = 1, PAGE_BEAT_MS_X = 2`,
    ]
    for (const source of cases) expect(count(source), source).toBe(0)
  })

  test('a file that does not parse fails, never counts as clean', () => {
    expect(() => bindings('bad.ts', 'const = 5_000')).toThrow(/^bad\.ts does not parse: /)
  })
})

describe('the real repo', () => {
  test(`binds ${NAME} in ${HOME} alone`, () => {
    const found: Record<string, number> = {}
    for (const file of packageSources()) {
      const count = bindings(file, readFileSync(join(ROOT, file), 'utf8')).length
      if (count > 0) found[file] = count
    }
    // The scan must see the home binding, or it is blind.
    expect(found).toEqual({ [HOME]: 1 })
  })
})
