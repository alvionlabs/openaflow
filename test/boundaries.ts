import { posix } from 'node:path'
import { parseSync } from 'oxc-parser'

// Pure checks for test/package-boundaries.test.ts. Each takes plain data (packages, file sources), so the test can
// run them on synthetic input as well as on the real repo.

/** One workspace folder under packages/. `name` and `exports` are missing when it has no package.json. */
export type Pkg = {
  /** The folder name, such as `web`. The allow-list and the messages use it. */
  folder: string
  name?: string
  deps: string[]
  /** The names in `dependencies` alone, not `devDependencies`: what the package needs at run time. */
  runtimeDeps?: string[]
  /** The keys of `exports`, such as `.` or `./config`. No workspace package uses a `*` pattern, so the check takes none. */
  exports?: string[]
}

/** A source file, by its repo-relative path with forward slashes, such as `packages/web/src/App.tsx`. */
export type SourceFile = { path: string; source: string }

/** A baselined import: the importing file and the specifier, exactly as written. */
export type Pin = { file: string; specifier: string }

export type Rules = {
  /** Package folder → the package folders it may import. */
  allowed: Record<string, string[]>
  /** Packages that no other package should import. Each such import today is pinned in `wrongWay`. */
  internal: string[]
  /** An INTERNAL package's public doors: the `exports` keys any other package may import, with no pin. */
  doors: Record<string, string[]>
  /** A package's testing doors: `exports` keys that only test files may import. */
  testingDoors: Record<string, string[]>
  /** Package folder → the package folders its test files may import through a testing door, with no edge in `allowed`. */
  testEdges: Record<string, string[]>
  wrongWay: Pin[]
  /** Relative imports that leave their own package today. */
  escapes: Pin[]
}

/** Whether the scan reads a file with this name. */
export const isSourceFile = (name: string): boolean => /\.(?:[cm]?[jt]sx?)$/.test(name)

/**
 * Whether a repo-relative file is a test file: a `*.test.<ext>` file anywhere in a package, or any file under the
 * package's own top-level `test/` folder (helpers and fixtures). A `src/test/` folder does not count.
 */
export const isTestFile = (path: string): boolean => /^packages\/[^/]+\/(?:test\/.+|.+\.test\.[cm]?[jt]sx?)$/.test(path)

// The scan parses each file with oxc, oxlint's own parser, and walks the tree. So a comment, a string, a template, or
// a regex literal can't hide an import or fake one, as they could with the regex scan before it. What counts as an
// import, by its specifier:
// - `import … from 'a'`, `import 'a'`, `export … from 'a'`, and `import x = require('a')`;
// - the type-only forms too: `import type`, `export type … from`, and `typeof import('a')`. A type import ties two
//   packages as much as a value import does, and the regex scan counted them as well;
// - `import('a')`, `require('a')`, `require.resolve('a')`, and `vi.mock`, `vi.doMock`, `vi.unmock`, `vi.doUnmock`,
//   `vi.importActual`, and `vi.importMock` with a specifier first;
// - `new URL('./a.ts', import.meta.url)`, when the path names a file (its last segment has an extension) beside the
//   module. A file reached this way, an asset too, ties the module to the package that holds it. A folder, such as
//   the licence test's `new URL('../../web', import.meta.url)`, names no file, so it doesn't count.
// A specifier is a string literal or a template with no `${…}`. A computed one in an import form throws: no scan can
// check where it leads. A computed URL is most often a runtime path, so it counts as nothing.

type Node = { type: string; start: number; [key: string]: unknown }

const isNode = (v: unknown): v is Node => typeof v === 'object' && v !== null && typeof (v as Node).type === 'string'
const isName = (v: unknown, name?: string): v is Node & { name: string } => isNode(v) && v.type === 'Identifier' && (name === undefined || v.name === name)

/** The text of a string literal, or of a template with no `${…}`. Undefined for anything computed. */
function literal(v: unknown): string | undefined {
  if (!isNode(v)) return undefined
  if (v.type === 'Literal' && typeof v.value === 'string') return v.value
  if (v.type === 'TemplateLiteral' && Array.isArray(v.expressions) && v.expressions.length === 0 && Array.isArray(v.quasis)) {
    const cooked = (v.quasis[0] as { value?: { cooked?: unknown } } | undefined)?.value?.cooked
    return typeof cooked === 'string' ? cooked : undefined
  }
  return undefined
}

const VI_CALLS = new Set(['mock', 'doMock', 'unmock', 'doUnmock', 'importActual', 'importMock'])

/** The name of a call that loads a module by its first argument, such as `require` or `vi.mock`. Undefined for any other call. */
function loaderOf(callee: unknown): string | undefined {
  if (isName(callee, 'require')) return 'require'
  if (!isNode(callee) || callee.type !== 'MemberExpression' || callee.computed === true) return undefined
  const { object, property } = callee
  if (!isName(object) || !isName(property)) return undefined
  if (object.name === 'require' && property.name === 'resolve') return 'require.resolve'
  if (object.name === 'vi' && VI_CALLS.has(property.name)) return `vi.${property.name}`
  return undefined
}

/** `import.meta.url` */
const isModuleUrl = (v: unknown): boolean =>
  isNode(v) && v.type === 'MemberExpression' && isNode(v.object) && v.object.type === 'MetaProperty' && isName(v.object.meta, 'import') && isName(v.property, 'url')

/** A percent-decoded path. A bad escape, such as `%zz`, decodes to nothing, so the path stays as written. */
function decoded(path: string): string {
  try {
    return decodeURIComponent(path)
  } catch {
    return path
  }
}

/**
 * The file path a relative URL names, as the URL parser reads it against the module's folder: `\` is `/`, `.` and
 * `..` segments fold, the `?query` and `#hash` drop, and the path is percent-decoded (`a%20b.json` is `a b.json`).
 * Relative to the module, as `./x` or `../x`. A folder keeps its trailing `/`.
 */
function filePath(url: string): string {
  // A stand-in for the module's folders: deeper than any `..` in the URL, so the parser never stops one at the root,
  // and named apart from every segment of the URL, so `../<name>/` can't land back in the stand-in.
  let name = 'm'
  while (decoded(url).includes(name)) name += 'm'
  const base = `/${`${name}/`.repeat(url.split(/[\\/]/).length + 1)}`
  const path = decoded(new URL(url, `file://${base}`).pathname)
  const rel = posix.relative(base, path)
  const out = rel.startsWith('../') || rel === '..' ? rel : `./${rel}`
  // `relative` drops the trailing `/` that marks a folder.
  return path.endsWith('/') && !out.endsWith('/') ? `${out}/` : out
}

/** The relative specifier of a `new URL(path, import.meta.url)` whose path names a file. Undefined for any other `new`. */
function urlFile(node: Node): string | undefined {
  const args = node.arguments as unknown[]
  if (!isName(node.callee, 'URL') || args.length !== 2 || !isModuleUrl(args[1])) return undefined
  const text = literal(args[0])
  // A scheme (`https:`, `file:`) or a leading `/` or `\` leaves the module's folder: it names nothing in the repo.
  if (text === undefined || /^[a-z][a-z\d+.-]*:/i.test(text) || /^[\\/]/.test(text)) return undefined
  const path = filePath(text)
  return posix.extname(path.slice(path.lastIndexOf('/') + 1)) === '' ? undefined : path
}

/**
 * Every module specifier a source file imports, re-exports, requires, mocks, or loads, in source order: one entry per
 * use, as written. `path` is the file's name: its extension picks the grammar (`.tsx` has JSX, `.ts` has `<T>x`
 * casts), and the errors name it. Throws when the file doesn't parse, or when an import form takes a computed specifier.
 */
export function specifiers(source: string, path: string): string[] {
  const { program, errors } = parseSync(path, source, { preserveParens: false })
  if (errors.length > 0) throw new Error(`${path} does not parse: ${errors.map((e) => e.message).join('; ')}`)
  // The walk visits a parent before its children, and children in source order, so `found` is in source order.
  const found: string[] = []
  const take = (arg: unknown, call: string): void => {
    const spec = literal(arg)
    if (spec !== undefined) found.push(spec)
    else if (isNode(arg)) {
      const line = source.slice(0, arg.start).split('\n').length
      throw new Error(`${path}:${line}: ${call} takes a computed specifier, so no scan can check where it leads. Write the specifier as a string literal.`)
    }
  }
  const visit = (node: Node): void => {
    switch (node.type) {
      case 'ImportDeclaration':
      case 'ExportAllDeclaration':
      case 'ExportNamedDeclaration':
      case 'TSImportType':
        // A local `export { a }` has a null source, which names nothing.
        take(node.source, 'import')
        break
      case 'TSExternalModuleReference':
        take(node.expression, 'require()')
        break
      case 'ImportExpression':
        take(node.source, 'import()')
        break
      case 'CallExpression': {
        const call = loaderOf(node.callee)
        const first = (node.arguments as unknown[])[0]
        // `vi.mock(import('./a'))` names its module in the `import()`, which the walk reaches on its own.
        if (call !== undefined && !(isNode(first) && first.type === 'ImportExpression')) take(first, `${call}()`)
        break
      }
      case 'NewExpression': {
        const spec = urlFile(node)
        if (spec !== undefined) found.push(spec)
        break
      }
    }
  }
  const walk = (v: unknown): void => {
    if (Array.isArray(v)) {
      for (const x of v) walk(x)
      return
    }
    if (typeof v !== 'object' || v === null) return
    if (isNode(v)) visit(v)
    for (const key in v) {
      const x = (v as Record<string, unknown>)[key]
      if (typeof x === 'object' && x !== null) walk(x)
    }
  }
  walk(program)
  return found
}

const key = (file: string, specifier: string) => `${file}\n${specifier}`
const folderOf = (path: string) => /^packages\/([^/]+)\//.exec(path)?.[1]

function landing(target: string): string {
  const folder = folderOf(`${target}/`)
  if (folder !== undefined) return `packages/${folder}`
  return target.startsWith('..') ? 'a folder outside the repo' : 'the repo root'
}

/** The broken rules, one plain line each. An empty list means the repo keeps its boundaries. */
export function checkBoundaries(packages: Pkg[], files: SourceFile[], rules: Rules): string[] {
  const byName = new Map(packages.flatMap((p) => (p.name === undefined ? [] : [[p.name, p] as const])))
  const wrongWay = new Set(rules.wrongWay.map((p) => key(p.file, p.specifier)))
  const escapes = new Set(rules.escapes.map((p) => key(p.file, p.specifier)))
  const seen = new Set<string>()
  const out: string[] = []

  for (const file of files) {
    const folder = folderOf(file.path)
    if (folder === undefined) continue
    const importer = packages.find((p) => p.folder === folder) ?? { folder, deps: [] }
    const home = `packages/${folder}`
    // A file the scan can't read (a parse error, a computed specifier) is one failure: the other files are still checked.
    let found: string[]
    try {
      found = specifiers(file.source, file.path)
    } catch (e) {
      out.push(e instanceof Error ? e.message : String(e))
      continue
    }
    for (const spec of new Set(found)) {
      const id = key(file.path, spec)
      const fail = (why: string) => out.push(`${file.path} imports '${spec}': ${why}`)

      if (spec.startsWith('.')) {
        const target = posix.normalize(posix.join(posix.dirname(file.path), spec))
        if (target.startsWith(`${home}/`)) continue
        seen.add(id)
        if (!escapes.has(id)) fail(`rule (e), a relative import leaves ${home} and lands in ${landing(target)}. Import the package by name instead.`)
        continue
      }

      const m = /^(@openaflow\/[^/]+)(?:\/(.+))?$/.exec(spec)
      if (m?.[1] === undefined) continue
      const name = m[1]
      const sub = m[2] === undefined ? '.' : `./${m[2]}`
      const target = byName.get(name)
      if (target === undefined) {
        fail(`no workspace package is named ${name}.`)
        continue
      }
      const self = target.folder === folder
      const test = isTestFile(file.path)
      const testing = (rules.testingDoors[target.folder] ?? []).includes(sub)

      if (!self) {
        if (importer.name === undefined) fail(`rule (a), ${home} has no package.json, so it can declare no dependency on ${name}.`)
        else if (!importer.deps.includes(name)) fail(`rule (a), ${importer.name} does not list ${name} in its package.json dependencies or devDependencies.`)
      }

      if (target.exports === undefined) fail(`rule (b), ${name} has no exports field in its package.json.`)
      else if (!target.exports.includes(sub)) fail(`rule (b), ${name} has no '${sub}' in its package.json exports.`)

      // Before the self check: a package's own non-test file may not take its testing door either.
      if (testing && !test) fail(`rule (f), '${sub}' is a testing door of ${target.folder}: only a test file (*.test.ts, or a file under the package's test/ folder) may import it.`)

      if (self) continue
      const row = rules.allowed[folder]
      if (row?.includes(target.folder) === true) {
        // An edge in ALLOWED.
      } else if (rules.testEdges[folder]?.includes(target.folder) === true) {
        if (!testing || !test) fail(`rule (c), ${folder} may import ${target.folder} only in TEST_EDGES: from a test file, through a testing door (${(rules.testingDoors[target.folder] ?? []).join(', ')}).`)
        else if (importer.runtimeDeps?.includes(name) === true) {
          fail(`rule (c), ${folder} reaches ${target.folder} only in TEST_EDGES, so ${importer.name} must list ${name} in devDependencies, not dependencies.`)
        }
      } else if (row === undefined) fail(`rule (c), ${folder} has no row in ALLOWED, so it may import no package.`)
      else fail(`rule (c), ${folder} may not import ${target.folder}. Allowed for ${folder}: ${row.length === 0 ? 'nothing' : row.join(', ')}.`)

      if (rules.internal.includes(target.folder)) {
        const doors = rules.doors[target.folder] ?? []
        if (doors.includes(sub) || testing) continue
        seen.add(id)
        if (wrongWay.has(id)) continue
        if (doors.length === 0) fail(`rule (d), ${target.folder} is internal and this import is not in WRONG_WAY. Import from a shared package instead.`)
        else fail(`rule (d), ${target.folder} is internal and '${sub}' is not its public door (${doors.join(', ')}), nor in WRONG_WAY. Import through the door instead.`)
      }
    }
  }

  for (const [list, pins] of [['WRONG_WAY', rules.wrongWay], ['ESCAPES', rules.escapes]] as const) {
    for (const pin of pins) {
      if (!seen.has(key(pin.file, pin.specifier))) {
        out.push(`${list} pins ${pin.file} importing '${pin.specifier}', but no file has that import now. Delete the pin: the baseline only shrinks.`)
      }
    }
  }
  return out
}
