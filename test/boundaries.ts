import { posix } from 'node:path'

// Pure checks for test/package-boundaries.test.ts. Each takes plain data (packages, file sources), so the test can
// run them on synthetic input as well as on the real repo.

/** One workspace folder under packages/. `name` and `exports` are missing when it has no package.json. */
export type Pkg = {
  /** The folder name, such as `web`. The allow-list and the messages use it. */
  folder: string
  name?: string
  deps: string[]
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
  wrongWay: Pin[]
  /** Relative imports that leave their own package today. */
  escapes: Pin[]
}

// Each pattern captures the quote, then the specifier. The `import()` pattern doesn't need `)` right after the
// quote, so `import('a', { with: … })` and `import(/* note */ 'a')` count too.
const PATTERNS = [
  /\bimport\s+(?:type\s+)?[^'"`;]*?\bfrom\s*(['"])([^'"]+)\1/g, // import x from 'a', import type { T } from 'a'
  /\bimport\s*(['"])([^'"]+)\1/g, // import 'a'
  /\bexport\s+(?:type\s+)?(?:\*(?:\s+as\s+\w+)?|\{[^}]*\})\s*from\s*(['"])([^'"]+)\1/g, // export * from 'a', export { a } from 'a'
  /\bimport\s*\(\s*(?:\/\*[\s\S]*?\*\/\s*)?(['"`])([^'"`]+)\1/g, // import('a')
  /\brequire\s*\(\s*(['"`])([^'"`]+)\1/g, // require('a')
]

/** Every module specifier a source file imports, re-exports, requires, or loads with `import()`, in source order. */
export function specifiers(source: string): string[] {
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
    for (const spec of specifiers(file.source)) {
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

      if (!self) {
        if (importer.name === undefined) fail(`rule (a), ${home} has no package.json, so it can declare no dependency on ${name}.`)
        else if (!importer.deps.includes(name)) fail(`rule (a), ${importer.name} does not list ${name} in its package.json dependencies or devDependencies.`)
      }

      if (target.exports === undefined) fail(`rule (b), ${name} has no exports field in its package.json.`)
      else if (!target.exports.includes(sub)) fail(`rule (b), ${name} has no '${sub}' in its package.json exports.`)

      if (self) continue
      const row = rules.allowed[folder]
      if (row === undefined) fail(`rule (c), ${folder} has no row in ALLOWED, so it may import no package.`)
      else if (!row.includes(target.folder)) fail(`rule (c), ${folder} may not import ${target.folder}. Allowed for ${folder}: ${row.length === 0 ? 'nothing' : row.join(', ')}.`)

      if (rules.internal.includes(target.folder)) {
        seen.add(id)
        if (!wrongWay.has(id)) fail(`rule (d), ${target.folder} is internal and this import is not in WRONG_WAY. Import from a shared package instead.`)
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
