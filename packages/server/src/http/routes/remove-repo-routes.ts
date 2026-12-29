// The remove-repo route, mounted at /api/actions behind the action guard (app.ts), beside the merge,
// answer, and resume routes. It takes a repo out of the board's config.json, and deletes the port claims that its runs
// left behind (leftover-claims.ts): never the repo's files or transcripts. The repo comes from the current Board by id and path. The rules
// and why are in .openaflow/workflows/claude-pod/state/feature-details/server.md.

import { repoPathKey, type Board, type NewActionEntry, type RemoveRepoResult } from '@openaflow/model'
import { Hono } from 'hono'
import type { LeftoverClaims } from '../../board/leftover-claims.ts'
import type { RemoveRepoError } from '../../repos/repos-config.ts'

export type RemoveRepoRouteDeps = {
  /** The current Board. */
  board(): Board
  /** Takes the path out of the config (`removeRepo` in repos-config.ts). */
  removeRepo(path: string): Promise<{ path: string } | { error: RemoveRepoError }>
  /** Rebuilds the Board and sends it to every client (the watcher's `rebuild`). */
  rebuild(): Promise<void>
  /** Forgets the repo's auto-continue toggles (the store's `forgetPath`). */
  forgetToggles(pathKey: string): Promise<void>
  claims: Pick<LeftoverClaims, 'read' | 'remove'>
  log: { append(entry: NewActionEntry): Promise<boolean> }
}

/** The port bases of a body: whole numbers. */
const isPorts = (v: unknown): v is number[] => Array.isArray(v) && v.every((n) => Number.isSafeInteger(n))
const sameSet = (a: readonly number[], b: readonly number[]) => new Set(a).size === new Set(b).size && a.every((n) => b.includes(n))
const claimWords = (claims: readonly { portBase: number }[]) => `port ${claims.length === 1 ? 'claim' : 'claims'} ${claims.map((c) => c.portBase).join(', ')}`

const STATUS = { 'not registered': 404, 'config unreadable': 500 } as const

export function createRemoveRepoRoutes(deps: RemoveRepoRouteDeps): Hono {
  const app = new Hono()

  app.post('/remove-repo', async (c) => {
    // `claims`: the port bases that the dialog said go, and `kept` those that stay. With neither, no claim goes.
    const { repoId, path, claims, kept } = (await c.req.json()) as Record<string, unknown>
    if (typeof repoId !== 'string' || (path !== undefined && typeof path !== 'string')) return c.json({ error: 'bad request' }, 400)
    if ((claims !== undefined || kept !== undefined) && !(isPorts(claims) && isPorts(kept))) return c.json({ error: 'bad request' }, 400)
    // Board ids are unique (`repoIds`), so this is a safety check: the path must match when it's sent, and an id
    // that names two repos is refused rather than guessed.
    const withId = deps.board().repos.filter((r) => r.id === repoId)
    if (path === undefined && withId.length > 1) return c.json({ error: 'ambiguous repo' }, 409)
    const repo = path === undefined ? withId[0] : withId.find((r) => r.path === path)
    if (!repo) return c.json({ error: 'not on the board' }, 404)
    // A claim-only repo isn't in the config, so with no claim to delete there is nothing to do.
    if (repo.source === 'claim' && !(isPorts(claims) && claims.length > 0)) return c.json({ error: 'not registered' }, 404)

    // The user agreed to what the dialog named. When the files say something else by now, nothing changes.
    let old: Awaited<ReturnType<LeftoverClaims['read']>>['leftover'] = []
    if (isPorts(claims) && isPorts(kept)) {
      const now = await deps.claims.read(repo.path)
      const bases = (xs: readonly { portBase: number }[]) => xs.map((x) => x.portBase)
      if (!sameSet(bases(now.leftover), claims) || !sameSet(bases(now.kept), kept)) {
        await settle(deps.rebuild)
        return c.json({ error: 'claims changed' }, 409)
      }
      old = now.leftover
    }

    const base = { action: 'remove-repo', repoId, repo: repo.name, target: repo.path } as const
    let result: Awaited<ReturnType<RemoveRepoRouteDeps['removeRepo']>>
    try {
      result = repo.source === 'claim' ? { path: repo.path } : await deps.removeRepo(repo.path)
    } catch {
      await settle(() => deps.log.append({ ...base, result: 'failed', message: 'config unwritable' }))
      await settle(deps.rebuild)
      return c.json({ error: 'config unwritable' }, 500)
    }
    // A refusal changed nothing, so it isn't logged.
    if ('error' in result) return c.json({ error: result.error }, STATUS[result.error])

    const stuck: typeof old = []
    for (const claim of old) if (!(await deps.claims.remove(claim))) stuck.push(claim)

    // Remove always forgets the repo's toggles, also when a port claim still lists it, so none comes back on by itself.
    const forgot = await settle(async () => (await deps.forgetToggles(repoPathKey(repo)), true))
    if (stuck.length > 0) {
      await settle(() => deps.log.append({ ...base, result: 'failed', message: `Couldn't delete ${claimWords(stuck)}.` }))
      await settle(deps.rebuild)
      return c.json({ error: 'claims unwritable' }, 500)
    }
    const words = [...(old.length > 0 ? [`Deleted ${claimWords(old)}.`] : []), ...(forgot ? [] : ["Couldn't clear its auto-continue toggle."])]
    const logged = await settle(() => deps.log.append({ ...base, result: 'removed', ...(words.length > 0 ? { message: words.join(' ') } : {}) }))
    // The Board drops the repo, and carries the log entry, before the response.
    await settle(deps.rebuild)
    return c.json({ outcome: 'removed', path: result.path, logged: logged === true } satisfies RemoveRepoResult)
  })

  return app
}

/** Runs `fn`; a throw is `undefined`, so the response still goes out. */
async function settle<T>(fn: () => Promise<T>): Promise<T | undefined> {
  try {
    return await fn()
  } catch {
    return undefined
  }
}
