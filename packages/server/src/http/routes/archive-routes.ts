// The Archive's routes: archive-run, restore-run, and archive-seen, mounted at /api/actions behind the action guard, and
// `GET /api/archive/<id>` behind the read guard (app.ts). The rules are sprint run-end's shared contract §6 and §12
// (.openaflow/workflows/claude-pod/state/sprints/run-end.md). No log line holds a run's name.

import path from 'node:path'
import type { ArchiveRunResult, NewActionEntry, RestoreRunResult } from '@openaflow/model'
import { Hono, type Context } from 'hono'
import { NotSaved, type RunArchive } from '../../runs/run-archive.ts'
import type { RunKeeper } from '../../runs/run-keeper.ts'
import type { StoredRun } from '../../runs/run-store.ts'

export type ArchiveRouteDeps = {
  archive: Pick<RunArchive, 'archive' | 'restore' | 'seen' | 'page'>
  runs: Pick<RunKeeper, 'status'>
  /** Whether this server saves runs. */
  writable: boolean
  /** Rebuilds the Board and sends it to every client (the watcher's `rebuild`). */
  rebuild(): Promise<void>
  log: { append(entry: NewActionEntry): Promise<boolean> }
}

type Outcome = { action: 'archive-run'; result: 'archived' | 'failed' } | { action: 'restore-run'; result: 'restored' | 'failed' }

const isIds = (v: unknown): v is string[] => Array.isArray(v) && v.every((id) => typeof id === 'string')

export function createArchiveActions(deps: ArchiveRouteDeps): Hono {
  const noStore = (c: Context) => c.json({ error: 'no run store' }, 409)
  const isOff = () => !deps.writable || deps.runs.status()?.state === 'unavailable'
  /** The Board has the change before the response. A rebuild that fails changes nothing about it. */
  const rebuild = () => deps.rebuild().catch(() => {})

  /** Writes the action's line. A repo that left the Board has only its folder. */
  const logged = (outcome: Outcome, run: StoredRun, repo: { id: string; name: string } | undefined) =>
    deps.log
      .append({ ...outcome, repoId: repo?.id ?? '', repo: repo?.name ?? path.basename(run.repoPath), target: `${run.ref ?? run.kind} · ${run.id.slice(0, 8)}` })
      .catch(() => false)

  const notSaved = async (c: Context, err: unknown, action: Outcome['action']) => {
    if (err instanceof NotSaved) await logged({ action, result: 'failed' }, err.run, err.repo)
    return isOff() ? noStore(c) : c.json({ error: 'not saved' }, 500)
  }

  return new Hono()
    .post('/archive-run', async (c) => {
      const { repoId, id, by, end } = (await c.req.json()) as Record<string, unknown>
      if (typeof repoId !== 'string' || typeof id !== 'string' || (by !== 'leave' && by !== 'user') || (end !== undefined && end !== true)) return c.json({ error: 'bad request' }, 400)
      if (isOff()) return noStore(c)
      try {
        const answer = await deps.archive.archive({ repoId, id, by, end: end === true })
        if ('error' in answer) return c.json(answer, answer.error === 'not a run' ? 404 : 409)
        // A repeat has nothing to log.
        const isLogged = !answer.moved || (await logged({ action: 'archive-run', result: 'archived' }, answer.run, answer.repo))
        await rebuild()
        return c.json({ outcome: 'archived', logged: isLogged } satisfies ArchiveRunResult)
      } catch (err) {
        return notSaved(c, err, 'archive-run')
      }
    })
    .post('/restore-run', async (c) => {
      const { id } = (await c.req.json()) as Record<string, unknown>
      if (typeof id !== 'string') return c.json({ error: 'bad request' }, 400)
      if (isOff()) return noStore(c)
      try {
        const answer = await deps.archive.restore(id)
        if ('error' in answer) return c.json(answer, answer.error === 'not a run' ? 404 : 409)
        const isLogged = !answer.moved || (await logged({ action: 'restore-run', result: 'restored' }, answer.run, answer.repo))
        await rebuild()
        return c.json({ outcome: 'restored', logged: isLogged } satisfies RestoreRunResult)
      } catch (err) {
        return notSaved(c, err, 'restore-run')
      }
    })
    .post('/archive-seen', async (c) => {
      const { ids } = (await c.req.json()) as Record<string, unknown>
      if (!isIds(ids)) return c.json({ error: 'bad request' }, 400)
      if (isOff()) return noStore(c)
      try {
        await deps.archive.seen(ids)
      } catch {
        return isOff() ? noStore(c) : c.json({ error: 'not saved' }, 500)
      }
      await rebuild()
      return c.json({ outcome: 'seen' })
    })
}

/** One archived run, mounted at /api/archive. Any server that can read the store answers it. */
export function createArchiveRead(deps: Pick<ArchiveRouteDeps, 'archive'>): Hono {
  return new Hono().get('/:id', async (c) => {
    const page = await deps.archive.page(c.req.param('id')).catch(() => undefined)
    return page ? c.json(page) : c.json({ error: 'not found' }, 404)
  })
}
