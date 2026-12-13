import { readdirSync, readFileSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, test } from 'vitest'

// `PAGE_BEAT_MS` has one home, model's intervals.ts. The page (web), the shell (desktop), and the pty host (through
// protocol.ts) all import it from there. A second binding of the name anywhere else could let the host's idea of the
// beat drift from the page's, so this test scans every package and fails on one.

const NAME = 'PAGE_BEAT_MS'
const HOME = 'packages/model/src/intervals.ts'

/**
 * The source with its comments and the insides of its strings and templates blanked to spaces, so positions and line
 * breaks stay. A `\` outside a string skips the next character. A `'` or `"` string ends at the line end.
 * Limit: a template's `${…}` is blanked too.
 */
function blank(source: string): string {
  let out = ''
  let i = 0
  while (i < source.length) {
    const c = source[i]
    const next = source[i + 1]
    if (c === '/' && next === '/') {
      const end = source.indexOf('\n', i)
      const stop = end === -1 ? source.length : end
      out += ' '.repeat(stop - i)
      i = stop
    } else if (c === '/' && next === '*') {
      const end = source.indexOf('*/', i + 2)
      const stop = end === -1 ? source.length : end + 2
      out += source.slice(i, stop).replace(/[^\n]/g, ' ')
      i = stop
    } else if (c === '\\') {
      out += source.slice(i, i + 2)
      i += 2
    } else if (c === "'" || c === '"' || c === '`') {
      let j = i + 1
      while (j < source.length && source[j] !== c && (c === '`' || source[j] !== '\n')) j += source[j] === '\\' ? 2 : 1
      j = Math.min(j, source.length)
      out += c + source.slice(i + 1, j).replace(/[^\n]/g, ' ') + (source[j] ?? '')
      i = j + 1
    } else {
      out += c
      i += 1
    }
  }
  return out
}

/** Words before a name that make it a binding: a declaration, an alias, or a default import. */
const BINDERS = new Set(['const', 'let', 'var', 'function', 'class', 'enum', 'interface', 'type', 'namespace', 'module', 'as', 'import'])
const ASSIGNS = /^\s*=(?![=>])/

/** The text from the last comma at depth 0 of the group that opens at `open`, up to `at`, with nested groups taken out. */
function slot(text: string, open: number, at: number): string {
  let depth = 0
  let out = ''
  for (let k = open + 1; k < at; k++) {
    const c = text.charAt(k)
    if ('([{'.includes(c)) depth += 1
    else if (')]}'.includes(c)) depth -= 1
    else if (depth === 0) out = c === ',' ? '' : out + c
  }
  return out
}

/** True when the comma before `at` belongs to a `const`, `let`, or `var` list. */
function inDeclarationList(text: string, at: number): boolean {
  let depth = 0
  for (let k = at - 1; k >= 0; k--) {
    const c = text.charAt(k)
    if (')]}'.includes(c)) depth += 1
    else if ('([{'.includes(c)) {
      if (depth === 0) return false
      depth -= 1
    } else if (depth === 0) {
      if (c === ';') return false
      // A new line goes on the same statement only after a comma.
      if (c === '\n' && !text.slice(0, k).trimEnd().endsWith(',')) return false
      const word = /(?:^|[^\w$])(const|let|var)$/.exec(text.slice(Math.max(0, k - 6), k + 1))
      if (word && !/[\w$]/.test(text[k + 1] ?? '')) return true
    }
  }
  return false
}

/** Words after which `[` opens an array or a pattern, not an index. */
const BEFORE_ARRAY = new Set(['const', 'let', 'var', 'return', 'typeof', 'in', 'of', 'case', 'await', 'yield', 'new', 'delete', 'void', 'else', 'do', 'export'])

/** True when a `[` after `before` indexes a value: `x[`, `f()[`, `a[0][`. */
function isIndex(before: string): boolean {
  const last = /([\w$]+|\S)\s*$/.exec(before)?.[1]
  if (last === undefined) return false
  if (last === ')' || last === ']') return true
  return /^[\w$]+$/.test(last) && !BEFORE_ARRAY.has(last)
}

type Hit = { at: number; open: number[] }

function isBinding(text: string, hit: Hit, close: Map<number, number>, length: number): boolean {
  const before = text.slice(0, hit.at)
  const after = text.slice(hit.at + length)
  // A member, `x.NAME` or `x?.NAME`, binds nothing. A rest element, `...NAME`, may.
  const dots = /(\.+)\s*$/.exec(before)
  if (dots && dots[1]?.length !== 3) return false
  const prev = /([\w$]+|\S)\s*$/.exec(before)?.[1]
  // `import { type NAME }`: the modifier, not a type alias.
  const modifier = prev === 'type' && /[{,]\s*type\s*$/.test(before)
  if (prev !== undefined && BINDERS.has(prev) && !modifier) return true
  if (prev === '*' && /\bfunction\s*\*\s*$/.test(before)) return true
  if (ASSIGNS.test(after)) return true
  if (prev === ',' && inDeclarationList(text, hit.at)) return true
  // Destructuring patterns and parameter lists, from the innermost group out.
  let child = hit.at
  for (const open of [...hit.open].reverse()) {
    const kind = text.charAt(open)
    const end = close.get(open)
    const s = slot(text, open, child)
    if (/=(?![=>])/.test(s.replace(/[=!<>]==?|=>/g, ''))) return false // a default value, not a name
    if (child === hit.at && /:/.test(s) === false && kind === '{' && /^\s*:/.test(after)) return false // `{ NAME: x }`: a key
    if (end === undefined) return false
    const rest = text.slice(end + 1)
    if (kind === '(') {
      if (/:/.test(s)) return false // a type annotation
      if (/^\s*(?::[^;{}()=]*)?=>/.test(rest) || /\b(?:function\s*\*?\s*[\w$]*|catch)\s*$/.test(text.slice(0, open))) return true
      return false
    }
    if (kind === '[' && isIndex(text.slice(0, open))) return false // `x[NAME]`: an index
    if (ASSIGNS.test(rest)) return true
    child = open
  }
  return false
}

/** Where `name` is bound in `source`: a declaration of any kind, a destructured name, a parameter, or an alias. */
export function bindings(source: string, name = NAME): number[] {
  const text = blank(source)
  const close = new Map<number, number>()
  const stack: number[] = []
  const hits: Hit[] = []
  const word = new RegExp(`(?<![\\w$])${name}(?![\\w$])`, 'y')
  for (let i = 0; i < text.length; i++) {
    const c = text.charAt(i)
    if ('([{'.includes(c)) stack.push(i)
    else if (')]}'.includes(c)) {
      const open = stack.pop()
      if (open !== undefined) close.set(open, i)
    } else {
      word.lastIndex = i
      if (word.test(text)) {
        hits.push({ at: i, open: [...stack] })
        i += name.length - 1
      }
    }
  }
  return hits.filter((h) => isBinding(text, h, close, name.length)).map((h) => h.at)
}

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const SOURCE = /\.(?:[cm]?[jt]sx?)$/
const SKIPPED = /(?:^|[/\\])(?:node_modules|dist|release)(?:[/\\]|$)/

function packageSources(): string[] {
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
  test('finds every kind of binding', () => {
    const cases = [
      `const PAGE_BEAT_MS = 5_000`,
      `export const PAGE_BEAT_MS: number = 5_000`,
      `export const SOME_OTHER = 1, PAGE_BEAT_MS = 5_000`,
      `export const SOME_OTHER = 1,\n  PAGE_BEAT_MS = 5_000`,
      `let a, PAGE_BEAT_MS`,
      `let a = f(1, 2),\n  PAGE_BEAT_MS`,
      `export const { PAGE_BEAT_MS } = { PAGE_BEAT_MS: 5_000 }`,
      `const { a, b: { PAGE_BEAT_MS } } = x`,
      `const { a: PAGE_BEAT_MS } = x`,
      `const [a, PAGE_BEAT_MS] = x`,
      `const [...PAGE_BEAT_MS] = x`,
      `;({ PAGE_BEAT_MS } = x)`,
      `export function PAGE_BEAT_MS() {}`,
      `async function PAGE_BEAT_MS() {}`,
      `function* PAGE_BEAT_MS() {}`,
      `class PAGE_BEAT_MS {}`,
      `enum PAGE_BEAT_MS { A }`,
      `enum Beats { PAGE_BEAT_MS = 5_000 }`,
      `class Beats { PAGE_BEAT_MS = 5_000 }`,
      `type PAGE_BEAT_MS = 5_000`,
      `export { BEAT as PAGE_BEAT_MS }`,
      `import { BEAT as PAGE_BEAT_MS } from './a.ts'`,
      `import * as PAGE_BEAT_MS from './a.ts'`,
      `import PAGE_BEAT_MS from './a.ts'`,
      `const f = (PAGE_BEAT_MS) => 1`,
      `const f = (a: number, PAGE_BEAT_MS: number): number => a`,
      `function f(a, { PAGE_BEAT_MS }) {}`,
      `try {} catch (PAGE_BEAT_MS) {}`,
      `PAGE_BEAT_MS = 5_000`,
    ]
    for (const source of cases) expect(bindings(source), source).toHaveLength(1)
  })

  test('skips imports, re-exports, uses, keys, comments, and strings', () => {
    const cases = [
      `import { PAGE_BEAT_MS } from '@openaflow/model'`,
      `import { type PAGE_BEAT_MS, b } from '@openaflow/model'`,
      `import { PAGE_BEAT_MS as HOST_PAGE_BEAT_MS } from '@openaflow/pty-host/protocol'`,
      `export { PAGE_BEAT_MS } from '@openaflow/model'`,
      `export { PAGE_BEAT_MS }`,
      `setInterval(beat, PAGE_BEAT_MS)`,
      `await vi.advanceTimersByTimeAsync(PAGE_BEAT_MS * 2 - 1)`,
      `for (let t = 0; t < DEAD_PORT_MS * 3; t += PAGE_BEAT_MS) {}`,
      `if (PAGE_BEAT_MS === 5_000 || PAGE_BEAT_MS >= x) {}`,
      `const x = ok ? PAGE_BEAT_MS : 0`,
      `const o = { every: PAGE_BEAT_MS, PAGE_BEAT_MS }`,
      `const { PAGE_BEAT_MS: beat } = model`,
      `const { a = PAGE_BEAT_MS } = x`,
      `const f = (a = PAGE_BEAT_MS) => a`,
      `function f(a: typeof PAGE_BEAT_MS) {}`,
      `x[PAGE_BEAT_MS] = 1`,
      `model.PAGE_BEAT_MS = 1`,
      `const n = model?.PAGE_BEAT_MS`,
      `// const PAGE_BEAT_MS = 5_000`,
      `/* export const PAGE_BEAT_MS = 5_000 */`,
      `it('const PAGE_BEAT_MS = 5_000', () => {})`,
      'const s = `let PAGE_BEAT_MS = 1`',
      `x = a, PAGE_BEAT_MS`,
      `const MY_PAGE_BEAT_MS = 1, PAGE_BEAT_MS_X = 2`,
    ]
    for (const source of cases) expect(bindings(source), source).toEqual([])
  })
})

describe('the real repo', () => {
  test(`binds ${NAME} in ${HOME} alone`, () => {
    const found: Record<string, number> = {}
    for (const file of packageSources()) {
      const count = bindings(readFileSync(join(ROOT, file), 'utf8')).length
      if (count > 0) found[file] = count
    }
    // The scan must see the home binding, or it is blind.
    expect(found).toEqual({ [HOME]: 1 })
  })
})
