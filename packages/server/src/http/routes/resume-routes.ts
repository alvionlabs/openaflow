// The auto-continue switch's route, mounted at /api/actions behind the action guard. The repo comes from the current
// Board by id, never a path. The rules and why are in .openaflow/workflows/claude-pod/state/feature-details/resume.md.

import { listRuns, repoPathKey, rowOf, type Board } from '@openaflow/model'
import { Hono } from 'hono'
import type { AutoContinueStore } from '../../auto-continue/auto-continue-store.ts'

export type ResumeRouteDeps = {
  /** The current Board. */
  board(): Board
  /** Rebuilds the Board and sends it to every client (the watcher's `rebuild`). */
  rebuild(): Promise<void>
  store: Pick<AutoContinueStore, 'set' | 'refOf' | 'turnOff'>
  now?: () => number
}

export function createResumeRoutes(deps: ResumeRouteDeps): Hono {
  const now = deps.now ?? Date.now
  const app = new Hono()

  app.post('/auto-continue', async (c) => {
    const body = (await c.req.json()) as Record<string, unknown>
    const { repoId, run: pressed, on } = body
    if (typeof repoId !== 'string' || typeof pressed !== 'string' || typeof on !== 'boolean') return c.json({ error: 'bad request' }, 400)
    const board = deps.board()
    const repo = board.repos.find((r) => r.id === repoId)
    // The run can have got another name just before the press. An off press is never lost to that.
    const run = repo && !on ? rowOf(repo, pressed) : pressed
    if (!repo || !listRuns(board, now()).some((r) => r.repoId === repoId && r.plan === run)) return c.json({ error: 'not a run' }, 404)
    try {
      if (on) await deps.store.set(repoPathKey(repo), run, true)
      else await deps.store.turnOff(deps.store.refOf(board, repo, run))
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
