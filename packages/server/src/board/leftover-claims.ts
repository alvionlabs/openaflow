// The port claims that a run left behind, which Remove repo deletes. A claim can belong to a pod run in another terminal or
// in another version of the app, which this app doesn't show, and a deleted one gives its ports to the next run. So a claim is
// a leftover only when the files prove it. In doubt it stays.

import { readdir, readFile, stat, unlink } from 'node:fs/promises'
import path from 'node:path'
import { buildRepoModel, oneOffKind, type Claim, type RepoModel } from '@openaflow/model'
import { createBranchReader, readRemoteBranches } from '../repos/local-branches.ts'
import { docsOf, isPlanNameInUse, type RepoDocs } from '../repos/plan-name-use.ts'
import { readRepoFiles } from '../repos/repo-files.ts'
import { ignoresCase as probeIgnoresCase, sameRepoPath } from '../repos/repo-paths.ts'
import { projectDirName } from '../sessions/session-paths.ts'
import { parseClaim, readClaims } from './claims.ts'

/** How long the repo's agents, and the claim itself, must be quiet. A new run claims its ports before it has a branch or an agent. */
const QUIET_MS = 2 * 60 * 60 * 1000

export type LeftoverDeps = { portsDir: string; claudeDir: string; platform: NodeJS.Platform; now(): number; ignoresCase?: (dir: string) => Promise<boolean> }
/** A claim file as it was when it was judged. */
export type ClaimFile = Claim & { text: string; mtimeMs: number }

type Place = { path: string; caseless: boolean }

export type LeftoverClaims = {
  /** Marks the claims of the repo that are leftovers, or each one when the docs can't be read. `claims`: those of the repo, as `readClaims` gives them. */
  mark(repo: Place, model: RepoModel, claims: readonly Claim[]): Promise<Claim[]>
  /** The repo's claims, all read anew. */
  read(repoPath: string): Promise<{ leftover: ClaimFile[]; kept: Claim[] }>
  /** Deletes the file, but only while it is as it was judged. `false`: it stayed. */
  remove(claim: ClaimFile): Promise<boolean>
}

const isGone = (err: unknown) => (err as NodeJS.ErrnoException | undefined)?.code === 'ENOENT'

export function createLeftoverClaims(d: LeftoverDeps): LeftoverClaims {
  const localBranches = createBranchReader()
  const fileOf = (portBase: number) => path.join(d.portsDir, String(portBase))

  async function readFileOf({ portBase }: Pick<Claim, 'portBase'>): Promise<{ text: string; mtimeMs: number }> {
    const { mtimeMs } = await stat(fileOf(portBase))
    return { text: await readFile(fileOf(portBase), 'utf8'), mtimeMs }
  }

  /** An agent of the repo wrote since `at`, pod's or not, or this can't tell. */
  async function workedSince(repoPath: string, at: number): Promise<boolean> {
    const project = path.join(d.claudeDir, 'projects', projectDirName(repoPath))
    try {
      for (const session of await readdir(project, { withFileTypes: true })) {
        if (!session.isDirectory()) continue
        const dir = path.join(project, session.name, 'subagents')
        const files = await readdir(dir, { recursive: true }).catch((err: unknown) => {
          if (isGone(err)) return []
          throw err
        })
        for (const file of files) if (file.endsWith('.jsonl') && (await stat(path.join(dir, file))).mtimeMs >= at) return true
      }
      return false
    } catch (err) {
      return !isGone(err)
    }
  }

  /**
   * Nothing of the run is there: its branch is gone, here and on the remote, no plan at work can have the name, and a plan is
   * archived. With no pod docs in any checkout there is no plan, so any name can be over. pod archives a plan before its last PR merges, and can have its branch on the remote only.
   */
  async function isOver(repoPath: string, model: RepoModel, docs: RepoDocs, name: string): Promise<boolean> {
    const plan = model.plans.find((p) => p.slug === name)
    if (plan ? plan.status !== 'archived' : oneOffKind(name) === undefined && docs !== 'none') return false
    if ((await localBranches(repoPath, [name]))?.length !== 0) return false
    if ((await readRemoteBranches(repoPath, [name]))?.length !== 0) return false
    return !(await isPlanNameInUse(repoPath, name))
  }

  async function leftoverOf({ path: repoPath, caseless }: Place, model: RepoModel, docs: RepoDocs, claims: readonly Claim[]): Promise<ClaimFile[]> {
    // The model skips docs that lead out of the repo, for one: then nobody knows its plans.
    if (docs === 'unread' || model.docs.supported !== (docs === 'read')) return []
    const quietSince = d.now() - QUIET_MS
    const over: ClaimFile[] = []
    for (const claim of claims) {
      const file = await readFileOf(claim).catch(() => undefined)
      const now = file && parseClaim(String(claim.portBase), file.text)
      // The file can be another run's by now, also one of another repo.
      if (!file || !now || file.mtimeMs >= quietSince || now.plan !== claim.plan || !sameRepoPath(now.repoPath, repoPath, d.platform, caseless)) continue
      if (await isOver(repoPath, model, docs, claim.plan)) over.push({ ...claim, ...file })
    }
    return over.length > 0 && !(await workedSince(repoPath, quietSince)) ? over : []
  }

  return {
    async mark(repo, model, claims) {
      if (claims.length === 0) return []
      const docs = await docsOf(repo.path)
      if (docs === 'unread') return claims.map((c) => ({ ...c, unread: true as const }))
      const over = new Set((await leftoverOf(repo, model, docs, claims).catch(() => [])).map((c) => c.portBase))
      return claims.map((c) => (over.has(c.portBase) ? { ...c, leftover: true as const } : c))
    },
    async read(repoPath) {
      const caseless = await (d.ignoresCase ?? probeIgnoresCase)(repoPath)
      const claims = (await readClaims(d.portsDir)).filter((c) => sameRepoPath(c.repoPath, repoPath, d.platform, caseless))
      const model = claims.length === 0 ? undefined : await readRepoFiles(repoPath).then(buildRepoModel, () => undefined)
      const leftover = model ? await leftoverOf({ path: repoPath, caseless }, model, await docsOf(repoPath), claims) : []
      return { leftover, kept: claims.filter((c) => !leftover.some((l) => l.portBase === c.portBase)) }
    },
    async remove(claim) {
      try {
        const now = await readFileOf(claim)
        if (now.text !== claim.text || now.mtimeMs !== claim.mtimeMs) return false
        await unlink(fileOf(claim.portBase))
        return true
      } catch (err) {
        return isGone(err)
      }
    },
  }
}
