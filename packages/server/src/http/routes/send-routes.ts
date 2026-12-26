// The send route, mounted at /api/actions behind the action guard: types a run's word into its live session. The
// session comes from the current Board's step for the run, never from the request. The rules are sprint
// card-actions's shared contract §8.

import { runStep, type Board, type SendWord } from '@openaflow/model'
import { Hono } from 'hono'
import type { SendPath } from '../../sessions/send-path.ts'

const WORDS: ReadonlySet<unknown> = new Set<SendWord>(['continue', 'go', 'autopilot'])

export type SendRouteDeps = {
  board(): Board
  /** None (dev, `pnpm start`): `409 no terminal host`. */
  send: Pick<SendPath, 'send'> | undefined
  now: () => number
}

export function createSendRoutes(d: SendRouteDeps): Hono {
  const app = new Hono()
  app.post('/send', async (c) => {
    const body = (await c.req.json().catch(() => undefined)) as Record<string, unknown> | null | undefined
    const { repoId, run, word, key } = body ?? {}
    if (typeof repoId !== 'string' || typeof run !== 'string' || typeof key !== 'string' || !WORDS.has(word)) return c.json({ error: 'bad request' }, 400)
    if (!d.send) return c.json({ error: 'no terminal host' }, 409)
    const repo = d.board().repos.find((r) => r.id === repoId)
    const step = repo && runStep(repo, run, d.now())
    if (step?.kind !== 'send') return c.json({ error: 'not waiting on you' }, 404)
    // The word and key as pressed: the gate refuses them when the run is at another stop by now.
    const result = await d.send.send({ repoId, run, word: word as SendWord, key, marker: step.send.marker, auto: false })
    return result === 'in progress' ? c.json({ error: 'send in progress' }, 409) : c.json(result)
  })
  return app
}
