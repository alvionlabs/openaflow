// Whether a plan at work can have a name, from the disk and not from the repo's model: the model keeps one plan for each name,
// and it leaves out docs that the app doesn't read. A pod run in another terminal can write its plan in any of them.
// In doubt, the name is in use.

import { lstat, readdir, readFile, stat } from 'node:fs/promises'
import path from 'node:path'
import { docsVersion, parsePlan } from '@openaflow/model'
import { checkoutsOf } from './local-branches.ts'
import { MAX_DOC_BYTES } from './repo-files.ts'

/** What `read` answers, or `none` when the file or the folder isn't there. Any other failure rejects. */
const orNone = <T, N>(read: Promise<T>, none: N): Promise<T | N> =>
  read.catch((err: unknown) => {
    if ((err as NodeJS.ErrnoException | undefined)?.code === 'ENOENT') return none
    throw err
  })

/** The folder of each workflow of a checkout, whatever its name. */
async function workflowsOf(checkout: string): Promise<string[]> {
  const dir = path.join(checkout, '.openaflow', 'workflows')
  const entries = await orNone(readdir(dir, { withFileTypes: true }), [])
  return entries.filter((e) => !e.isFile()).map((e) => path.join(dir, e.name))
}

/** The doc's text. It rejects for one that the app wouldn't read. */
async function textOf(file: string): Promise<string> {
  if ((await stat(file)).size > MAX_DOC_BYTES) throw new Error('too large')
  return readFile(file, 'utf8')
}

/** The docs of a state folder have the version that the app reads, so their plans are where it looks. */
const canRead = async (state: string) => docsVersion(await textOf(path.join(state, 'README.md'))).supported

/** The state folder has a plan doc with the name, and its status isn't `archived`. pod archives a plan in its place. */
async function hasPlanAtWork(state: string, name: string): Promise<boolean> {
  const file = path.join(state, 'plans', `${name}.md`)
  // A link that leads nowhere is there too, and can't be read.
  if (!(await orNone(lstat(file), undefined))) return false
  return parsePlan(await textOf(file), name).status !== 'archived'
}

/** Which pod docs a repo has. `elsewhere`: it has none, but a worktree of it can have some. `unread`: some that the app can't read. */
export type RepoDocs = 'read' | 'none' | 'elsewhere' | 'unread'

const isThere = async (file: string) => (await orNone(lstat(file), undefined)) !== undefined

/** The docs of one checkout. `none` only when no file or folder of them is there: a read that fails is `unread`. */
async function docsIn(checkout: string): Promise<'read' | 'none' | 'unread'> {
  try {
    const states = (await workflowsOf(checkout)).map((w) => path.join(w, 'state'))
    if (await isThere(path.join(checkout, 'pod-docs'))) states.push(path.join(checkout, 'pod-docs'))
    for (const state of states) if (!(await canRead(state))) return 'unread'
    if (states.length > 0) return 'read'
    // A set-up with no workflow, and pod's first docs, which were in `docs/`.
    const others = ['.openaflow', path.join('docs', 'codebase-structure.md'), path.join('docs', 'handoff-queue.md')]
    for (const other of others) if (await isThere(path.join(checkout, other))) return 'unread'
    return 'none'
  } catch {
    return 'unread'
  }
}

/** The worktrees say something only about a repo with no docs of its own: an old one can still have docs from before an update. */
export async function docsOf(repoPath: string): Promise<RepoDocs> {
  const own = await docsIn(repoPath)
  if (own !== 'none') return own
  try {
    const all = await Promise.all((await checkoutsOf(repoPath)).map(docsIn))
    return all.includes('unread') ? 'unread' : all.includes('read') ? 'elsewhere' : 'none'
  } catch {
    // Its worktrees can't be listed.
    return 'elsewhere'
  }
}

/**
 * A plan doc `<name>.md` that isn't archived, or that can't be read, is directly in a `plans/` folder of the repo or of one of
 * its worktrees. It says nothing about docs that can't be read (`docsOf`).
 */
export async function isPlanNameInUse(repoPath: string, name: string): Promise<boolean> {
  try {
    for (const checkout of new Set([path.resolve(repoPath), ...(await checkoutsOf(repoPath))])) {
      // A worktree whose folder went away, such as one on a drive that isn't there now.
      await stat(checkout)
      const states = [path.join(checkout, 'pod-docs'), ...(await workflowsOf(checkout)).map((w) => path.join(w, 'state'))]
      for (const state of states) if (await hasPlanAtWork(state, name)) return true
    }
    return false
  } catch {
    return true
  }
}
