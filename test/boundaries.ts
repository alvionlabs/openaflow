import { posix } from 'node:path'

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

// Each pattern captures the quote, then the specifier. The `import()` pattern doesn't need `)` right after the
// quote, so `import('a', { with: … })` and `import(/* note */ 'a')` count too.
const PATTERNS = [
  // `import` then a space, `{`, or `*`: so `import{x}from'a'` counts, and `important` or `import(` don't.
  /\bimport(?=[\s{*])[^'"`;]*?\bfrom\s*(['"])([^'"]+)\1/g, // import x from 'a', import type { T } from 'a'
  /\bimport\s*(['"])([^'"]+)\1/g, // import 'a'
  /\bexport\s*(?:type\b\s*)?(?:\*(?:\s*as\s+[\w$]+)?|\{[^}]*\})\s*from\s*(['"])([^'"]+)\1/g, // export * from 'a', export { a } from 'a'
  /\bimport\s*\(\s*(?:\/\*[\s\S]*?\*\/\s*)?(['"`])([^'"`]+)\1/g, // import('a')
  /\brequire\s*\(\s*(['"`])([^'"`]+)\1/g, // require('a')
]

/**
 * The source with its comments taken out, so a commented-out import doesn't count and a comment inside an import
 * list (`a, // it's used`) can't break the match. Strings and templates stay whole, so `'http://x'` keeps its `//`.
 * A `\` outside a string skips the next character, so a regex literal such as `/\/\//` opens no comment. A `'` or
 * `"` string ends at the line end, so a quote in a regex literal or in JSX text affects that one line only.
 */
function withoutComments(source: string): string {
  let out = ''
  let i = 0
  while (i < source.length) {
    const c = source[i]
    const next = source[i + 1]
    if (c === '/' && next === '/') {
      const end = source.indexOf('\n', i)
      i = end === -1 ? source.length : end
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
      out += source.slice(i, j + 1)
      i = j + 1
    } else {
      out += c
      i += 1
    }
  }
  return out
}

/** Whether the scan reads a file with this name. */
export const isSourceFile = (name: string): boolean => /\.(?:[cm]?[jt]sx?)$/.test(name)

/**
 * Whether a repo-relative file is a test file: a `*.test.<ext>` file anywhere in a package, or any file under the
 * package's own top-level `test/` folder (helpers and fixtures). A `src/test/` folder does not count.
 */
export const isTestFile = (path: string): boolean => /^packages\/[^/]+\/(?:test\/.+|.+\.test\.[cm]?[jt]sx?)$/.test(path)

/** Every module specifier a source file imports, re-exports, requires, or loads with `import()`, in source order. */
export function specifiers(text: string): string[] {
  return scan(withoutComments(text))
}

/** The patterns' matches, in source order. */
function scan(source: string): string[] {
  // Keyed by where the specifier ends, so two patterns that reach the same string count it once.
  const found = new Map<number, string>()
  for (const pattern of PATTERNS) {
    for (const match of source.matchAll(pattern)) {
      const spec = match[2]
      // A template with `${…}` is computed at run time: no scan can name its target.
      if (spec !== undefined && !spec.includes('${')) found.set(match.index + match[0].length, spec)
    }
  }
  return [...found.entries()].sort(([a], [b]) => a - b).map(([, spec]) => spec)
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
    // The comment pass doesn't know regex literals, so a slip there could erase real code. The rules therefore run
    // on what the raw text and the comment-free text find together: a slip can add a hit, never hide one. Only the
    // comment-free text says whether a pin is still in use, so a commented-out import keeps no pin alive.
    const used = new Set(specifiers(file.source))
    for (const spec of new Set([...used, ...scan(file.source)])) {
      const id = key(file.path, spec)
      const fail = (why: string) => out.push(`${file.path} imports '${spec}': ${why}`)

      if (spec.startsWith('.')) {
        const target = posix.normalize(posix.join(posix.dirname(file.path), spec))
        if (target.startsWith(`${home}/`)) continue
        if (used.has(spec)) seen.add(id)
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
        if (used.has(spec)) seen.add(id)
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
