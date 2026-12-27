// The auto-continue switch's route, mounted at /api/actions behind the action guard. The repo comes from the current
// Board by id, never a path. The rules and why are in .openaflow/workflows/claude-pod/state/feature-details/resume.md.

import { listRuns, repoPathKey, type Board } from '@openaflow/model'
import { Hono } from 'hono'
import type { AutoContinueStore } from '../../auto-continue/auto-continue-store.ts'

export type ResumeRouteDeps = {
  /** The current Board. */
  board(): Board
  /** Rebuilds the Board and sends it to every client (the watcher's `rebuild`). */
  rebuild(): Promise<void>
  store: Pick<AutoContinueStore, 'set'>
  now?: () => number
}

export function createResumeRoutes(deps: ResumeRouteDeps): Hono {
  const now = deps.now ?? Date.now
  const app = new Hono()

  app.post('/auto-continue', async (c) => {
    const body = (await c.req.json()) as Record<string, unknown>
    const { repoId, run, on } = body
    if (typeof repoId !== 'string' || typeof run !== 'string' || typeof on !== 'boolean') return c.json({ error: 'bad request' }, 400)
    const repo = deps.board().repos.find((r) => r.id === repoId)
    if (!repo || !listRuns(deps.board(), now()).some((r) => r.repoId === repoId && r.plan === run)) return c.json({ error: 'not a run' }, 404)
    try {
      await deps.store.set(repoPathKey(repo), run, on)
    } catch {
      return c.json({ error: "Couldn't save the toggle." }, 500)
    }
    // The Board carries the toggle before the response, and its change wakes the automatic check.
    await settle(deps.rebuild)
    return c.json({ on })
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
