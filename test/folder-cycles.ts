import { posix } from 'node:path'
import type { SourceFile } from './boundaries.ts'

// Pure checks for test/server-folder-cycles.test.ts. They take plain data (file sources), so the test can run them on
// synthetic input as well as on the real repo.

/** The name of the node for the files directly in the scanned folder, such as `start-server.ts`. */
export const ROOT_NODE = '(root files)'

/** One import that crosses folders: the importing file, relative to the scanned folder, and the specifier as written. */
export type Via = { file: string; specifier: string }

/** Folder → folder it imports → the imports that make that edge, in file order. */
export type FolderEdges = Map<string, Map<string, Via[]>>

/** The top-level folder of a path relative to the scanned folder, or ROOT_NODE for a file directly in it. */
const nodeOf = (rel: string): string => (rel.includes('/') ? rel.slice(0, rel.indexOf('/')) : ROOT_NODE)

/** The package whose files are scanned: an import of it by name, such as `@openaflow/server/link`, is an edge too. */
export type SelfPackage = {
  name: string
  /** Its repo-relative folder, such as `packages/server`. */
  dir: string
  /** Its package.json `exports`: key (`.` or `./link`) → file, relative to `dir`. */
  exports: Record<string, string>
}

const EXTENSIONS = ['ts', 'tsx', 'mts', 'cts', 'js', 'jsx', 'mjs', 'cjs']
/** TypeScript reads `x.js` as `x.ts` too, and so on. */
const TS_FOR_JS: Record<string, string[]> = { '.js': ['.ts', '.tsx'], '.jsx': ['.tsx'], '.mjs': ['.mts'], '.cjs': ['.cts'] }

/**
 * The scanned file a target path names, as Bundler resolution finds it: the path itself, its TypeScript twin of a
 * `.js` spelling, `<target>.<ext>`, then `<target>/index.<ext>`. Undefined when none is in `known`.
 */
function resolveFile(target: string, known: Set<string>): string | undefined {
  const ext = posix.extname(target)
  const twins = (TS_FOR_JS[ext] ?? []).map((ts) => target.slice(0, -ext.length) + ts)
  const candidates = [target, ...twins, ...EXTENSIONS.map((e) => `${target}.${e}`), ...EXTENSIONS.map((e) => `${target}/index.${e}`)]
  return candidates.find((c) => known.has(c))
}

/**
 * Every import between top-level folders of `root` (a repo-relative folder, such as `packages/server/src`): relative
 * imports, and imports of `self` by name through its `exports`. `specifiersOf` lists a file's specifiers, from its
 * source and its repo-relative path (the path picks the grammar). An import within one folder, another package's
 * import, and a relative import that leaves `root` make no edge. A target in
 * `root` that is none of `files` or `otherFiles`, or a name `self` doesn't export, throws, so it can't hide an edge.
 * `otherFiles`: the repo-relative paths of the files under `root` that aren't scanned, such as a `.json` file. An
 * import can reach one, so it can end an edge, but it imports nothing.
 */
export function folderEdges(
  files: SourceFile[],
  root: string,
  specifiersOf: (source: string, path: string) => string[],
  self?: SelfPackage,
  otherFiles: string[] = [],
): FolderEdges {
  const edges: FolderEdges = new Map()
  const known = new Set([...files.map((f) => f.path), ...otherFiles])
  const inRoot = (p: string) => p === root || p.startsWith(`${root}/`)
  for (const file of files) {
    if (!file.path.startsWith(`${root}/`)) continue
    const rel = file.path.slice(root.length + 1)
    for (const specifier of specifiersOf(file.source, file.path)) {
      let target: string
      if (specifier.startsWith('.')) {
        target = posix.normalize(posix.join(posix.dirname(file.path), specifier))
      } else if (self && (specifier === self.name || specifier.startsWith(`${self.name}/`))) {
        const key = specifier === self.name ? '.' : `.${specifier.slice(self.name.length)}`
        const exported = self.exports[key]
        if (exported === undefined) throw new Error(`${rel} imports '${specifier}', but ${self.name} exports no '${key}'.`)
        target = posix.normalize(posix.join(self.dir, exported))
      } else continue
      if (!inRoot(target)) continue
      // `'../b/'` names the folder, as `'../b'` does.
      const found = resolveFile(target.replace(/\/+$/, ''), known)
      if (found === undefined) throw new Error(`${rel} imports '${specifier}', which names no scanned file under ${root}.`)
      const from = nodeOf(rel)
      const to = nodeOf(found.slice(root.length + 1))
      if (from === to) continue
      const out = edges.get(from) ?? new Map<string, Via[]>()
      edges.set(from, out)
      out.set(to, [...(out.get(to) ?? []), { file: rel, specifier }])
    }
  }
  return edges
}

/** The strongly connected groups of two or more folders (Tarjan), each sorted, in name order. */
function cycleGroups(edges: FolderEdges): string[][] {
  const nodes = [...new Set([...edges.keys(), ...[...edges.values()].flatMap((m) => [...m.keys()])])].sort()
  const index = new Map<string, number>()
  const low = new Map<string, number>()
  const stack: string[] = []
  const onStack = new Set<string>()
  const groups: string[][] = []
  const visit = (v: string) => {
    index.set(v, index.size)
    low.set(v, index.get(v)!)
    stack.push(v)
    onStack.add(v)
    for (const w of [...(edges.get(v)?.keys() ?? [])].sort()) {
      if (!index.has(w)) {
        visit(w)
        low.set(v, Math.min(low.get(v)!, low.get(w)!))
      } else if (onStack.has(w)) low.set(v, Math.min(low.get(v)!, index.get(w)!))
    }
    if (low.get(v) === index.get(v)) {
      const group: string[] = []
      let w: string
      do {
        w = stack.pop()!
        onStack.delete(w)
        group.push(w)
      } while (w !== v)
      if (group.length > 1) groups.push(group.sort())
    }
  }
  for (const v of nodes) if (!index.has(v)) visit(v)
  return groups.sort((a, b) => a[0]!.localeCompare(b[0]!))
}

/** The shortest path in `group` from its first folder back to itself (breadth-first), first and last folder the same. */
function cyclePath(edges: FolderEdges, group: string[]): string[] {
  const start = group[0]!
  const inGroup = new Set(group)
  const previous = new Map<string, string>()
  const queue = [start]
  while (queue.length > 0) {
    const v = queue.shift()!
    for (const w of [...(edges.get(v)?.keys() ?? [])].sort()) {
      if (!inGroup.has(w)) continue
      if (w === start) {
        const between: string[] = []
        for (let p = v; p !== start; p = previous.get(p)!) between.unshift(p)
        return [start, ...between, start]
      }
      if (!previous.has(w)) {
        previous.set(w, v)
        queue.push(w)
      }
    }
  }
  return [start]
}

/**
 * One line per folder cycle, with its path and the first import of each step:
 * `board -> sessions -> board (board/a.ts imports '../sessions/b.ts'; sessions/b.ts imports '../board/c.ts')`.
 * An empty list means the folders form no cycle.
 */
export function folderCycles(edges: FolderEdges): string[] {
  return cycleGroups(edges).map((group) => {
    const path = cyclePath(edges, group)
    const steps = path.slice(1).map((to, i) => {
      const via = edges.get(path[i]!)!.get(to)![0]!
      return `${via.file} imports '${via.specifier}'`
    })
    const also = group.length > path.length - 1 ? ` The cycle group also holds: ${group.filter((f) => !path.includes(f)).join(', ')}.` : ''
    return `${path.join(' -> ')} (${steps.join('; ')}).${also}`
  })
}
