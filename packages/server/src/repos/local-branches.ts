// Which local git branches a repo has, read from its files: no git process, and nothing is written. pod's cleanup deletes a
// run's branch, so the board reads here that a run is over. The rules and why are in
// .openaflow/workflows/claude-pod/state/feature-details/runs-and-pipeline.md.

import { readdir, readFile, stat } from 'node:fs/promises'
import path from 'node:path'

const isMissing = (err: unknown) => (err as NodeJS.ErrnoException | undefined)?.code === 'ENOENT'

const isFile = async (file: string) => {
  try {
    return (await stat(file)).isFile()
  } catch (err) {
    if (isMissing(err) || (err as NodeJS.ErrnoException).code === 'ENOTDIR') return false
    throw err
  }
}

/** The folder that holds the repo's refs. In a worktree, `.git` is a file that names it. */
async function refsHome(repoPath: string): Promise<string> {
  const git = path.join(repoPath, '.git')
  if ((await stat(git)).isDirectory()) return git
  const dir = /^gitdir: (.+?)\s*$/m.exec(await readFile(git, 'utf8'))?.[1]
  if (dir === undefined) throw new Error('no gitdir')
  const own = path.resolve(repoPath, dir)
  return path.resolve(own, (await readFile(path.join(own, 'commondir'), 'utf8')).trim())
}

/**
 * `read(repoPath, names)`: which of `names` are local branches of the repo, in the order of `names`. `undefined`: no git folder, or one that this can't read, so nothing is known of any branch. `packed-refs`
 * can be large, so it is read again only when its size or time changed.
 */
export function createBranchReader(): (repoPath: string, names: readonly string[]) => Promise<string[] | undefined> {
  const cache = new Map<string, { stamp: string; packed: Set<string> }>()

  async function packedOf(home: string): Promise<Set<string> | undefined> {
    const file = path.join(home, 'packed-refs')
    try {
      const s = await stat(file)
      const stamp = `${s.size}:${s.mtimeMs}`
      const hit = cache.get(file)
      if (hit?.stamp === stamp) return hit.packed
      const packed = new Set([...(await readFile(file, 'utf8')).matchAll(/^[0-9a-f]+ refs\/heads\/(\S+)$/gm)].map((m) => m[1]!))
      cache.set(file, { stamp, packed })
      return packed
    } catch (err) {
      if (!isMissing(err)) throw err
      cache.delete(file)
      return undefined
    }
  }

  return async (repoPath, names) => {
    try {
      const home = await refsHome(repoPath)
      // The loose ones first: git packs a branch before it deletes its loose file, so this order never misses one.
      const loose = await readdir(path.join(home, 'refs', 'heads'))
      const deep = (await Promise.all(names.filter((name) => name.includes('/')).map(async (name) => ((await isFile(path.join(home, 'refs', 'heads', name))) ? [name] : [])))).flat()
      const packed = await packedOf(home)
      return names.filter((name) => loose.includes(name) || deep.includes(name) || packed?.has(name))
    } catch {
      return undefined
    }
  }
}

/** Which of `names` a remote of the repo has, as git last saw it: nothing is fetched. In doubt it has it. `undefined`: this can't tell. */
export async function readRemoteBranches(repoPath: string, names: readonly string[]): Promise<string[] | undefined> {
  const orNone = <T>(none: T) => (err: unknown) => {
    if (isMissing(err)) return none
    throw err
  }
  try {
    const home = await refsHome(repoPath)
    const remotes = path.join(home, 'refs', 'remotes')
    // A remote's name can hold a slash, so a ref is read by its last part. The branch `x/old` then counts as `old` too.
    const loose = (await readdir(remotes, { recursive: true }).catch(orNone([]))).filter((ref) => path.dirname(ref) !== '.').map((ref) => path.basename(ref))
    const packed = [...(await readFile(path.join(home, 'packed-refs'), 'utf8').catch(orNone(''))).matchAll(/^[0-9a-f]+ refs\/remotes\/\S+\/(\S+)$/gm)].map((m) => m[1]!)
    return names.filter((name) => loose.includes(name) || packed.includes(name))
  } catch {
    return undefined
  }
}

/** The main folder of the repo and each worktree that git knows, also one that is gone. It rejects when that can't be read. */
export async function checkoutsOf(repoPath: string): Promise<string[]> {
  const home = await refsHome(repoPath)
  const own = path.join(home, 'worktrees')
  const names = await readdir(own).catch((err: unknown) => {
    if (isMissing(err)) return []
    throw err
  })
  // `gitdir` names the `.git` file of the worktree. Its path can be relative to the folder it is in.
  const worktrees = await Promise.all(names.map(async (name) => path.dirname(path.resolve(own, name, (await readFile(path.join(own, name, 'gitdir'), 'utf8')).trim()))))
  return [...(path.basename(home) === '.git' ? [path.dirname(home)] : []), ...worktrees]
}
