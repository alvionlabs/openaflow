// The rename-run route, mounted at /api/actions behind the action guard (app.ts). It gives a saved run the user's own
// name (sprint saved-runs, shared contract §7). The name is the user's text: no log line holds it, and it writes no
// action log line.

import type { Board, RenameRunResult } from '@openaflow/model'
import { Hono } from 'hono'
import type { RunKeeper } from '../../runs/run-keeper.ts'

export type RenameRunRouteDeps = {
  /** The current Board. */
  board(): Board
  /** Rebuilds the Board and sends it to every client (the watcher's `rebuild`). */
  rebuild(): Promise<void>
  runs: Pick<RunKeeper, 'rename' | 'status'>
  /** Whether this server saves runs. */
  writable: boolean
}

const NAME_MAX = 120
/** A control character, or one of the two Unicode line breaks. */
const NOT_IN_A_NAME = /[\p{Cc}\u2028\u2029]/u

export function createRenameRunRoutes(deps: RenameRunRouteDeps): Hono {
  return new Hono().post('/rename-run', async (c) => {
    const { repoId, id, name: asked } = (await c.req.json()) as Record<string, unknown>
    const name = typeof asked === 'string' ? asked.trim() : ''
    if (typeof repoId !== 'string' || typeof id !== 'string' || name === '' || name.length > NAME_MAX || NOT_IN_A_NAME.test(name)) {
      return c.json({ error: 'bad request' }, 400)
    }
    const noStore = () => c.json({ error: 'no run store' }, 409)
    // Before the look on the Board: a store that can't be used puts no run on it.
    if (!deps.writable || deps.runs.status()?.state === 'unavailable') return noStore()
    const isOfRepo = deps.board().repos.some((r) => r.id === repoId && r.saved?.some((s) => s.id === id || s.was?.includes(id)))
    if (!isOfRepo) return c.json({ error: 'not a run' }, 404)
    try {
      if (!(await deps.runs.rename(id, name))) return c.json({ error: 'not a run' }, 404)
    } catch {
      return noStore()
    }
    // The Board has the name before the response. A rebuild that fails changes nothing about the saved name.
    await deps.rebuild().catch(() => {})
    return c.json({ outcome: 'renamed', name } satisfies RenameRunResult)
  })
}
