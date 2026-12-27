// The remove-repo route, mounted at /api/actions behind the action guard (app.ts), beside the merge,
// answer, and resume routes. It takes a repo out of the board's config.json, and nothing else: never
// the repo's files, claims, or transcripts. The repo comes from the current Board by id and path. The rules
// and why are in .openaflow/workflows/claude-pod/state/feature-details/server.md.

import { repoPathKey, type Board, type NewActionEntry, type RemoveRepoResult } from '@openaflow/model'
import { Hono } from 'hono'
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
  log: { append(entry: NewActionEntry): Promise<boolean> }
}

const STATUS = { 'not registered': 404, 'config unreadable': 500 } as const

export function createRemoveRepoRoutes(deps: RemoveRepoRouteDeps): Hono {
  const app = new Hono()

  app.post('/remove-repo', async (c) => {
    const { repoId, path } = (await c.req.json()) as Record<string, unknown>
    if (typeof repoId !== 'string' || (path !== undefined && typeof path !== 'string')) return c.json({ error: 'bad request' }, 400)
    // Board ids are unique (`repoIds`), so this is a safety check: the path must match when it's sent, and an id
    // that names two repos is refused rather than guessed.
    const withId = deps.board().repos.filter((r) => r.id === repoId)
    if (path === undefined && withId.length > 1) return c.json({ error: 'ambiguous repo' }, 409)
    const repo = path === undefined ? withId[0] : withId.find((r) => r.path === path)
    if (!repo) return c.json({ error: 'not on the board' }, 404)
    // A claim-only repo isn't in the config; the board would list it again from the claim.
    if (repo.source === 'claim') return c.json({ error: 'not registered' }, 404)

    const base = { action: 'remove-repo', repoId, repo: repo.name, target: repo.path } as const
    let result: Awaited<ReturnType<RemoveRepoRouteDeps['removeRepo']>>
    try {
      result = await deps.removeRepo(repo.path)
    } catch {
      await settle(() => deps.log.append({ ...base, result: 'failed', message: 'config unwritable' }))
      await settle(deps.rebuild)
      return c.json({ error: 'config unwritable' }, 500)
    }
    // A refusal changed nothing, so it isn't logged.
    if ('error' in result) return c.json({ error: result.error }, STATUS[result.error])

    // Remove always forgets the repo's toggles, also when a port claim still lists it, so none comes back on by itself.
    const forgot = await settle(async () => (await deps.forgetToggles(repoPathKey(repo)), true))
    const logged = await settle(() => deps.log.append({ ...base, result: 'removed', ...(forgot ? {} : { message: "Couldn't clear its auto-continue toggle." }) }))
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
