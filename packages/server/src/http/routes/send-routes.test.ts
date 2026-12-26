import { Hono } from 'hono'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { M, MERGED, MIN, NOW, planAlpha, sendWorld, type SendWorld } from '../../../test/send-world.ts'
import { createSendPath, type SendPath } from '../../sessions/send-path.ts'
import { createApp } from '../app.ts'
import { createSessionToken } from '../session-token.ts'
import { createSendRoutes } from './send-routes.ts'

const API = 3060
const TOKEN = createSessionToken()
let w: SendWorld
let send: SendPath | undefined

beforeEach(async () => {
  w = sendWorld()
  send = createSendPath(w.deps())
  await w.rebuild()
})
afterEach(() => w.remove())

/** The route behind the real app and guard. */
const post = async (body: unknown, token = TOKEN) => {
  const actions = new Hono().route('/', createSendRoutes({ board: () => w.board, send, now: () => w.clock.now }))
  const source = { board: () => w.board, subscribe: () => () => {} }
  const app = createApp({ ports: [API], token: TOKEN, source, actions } as unknown as Parameters<typeof createApp>[0])
  const headers = { host: `127.0.0.1:${API}`, origin: `http://127.0.0.1:${API}`, 'content-type': 'application/json', 'x-openaflow-token': token }
  const res = await app.request(`http://127.0.0.1:${API}/api/actions/send`, { method: 'POST', headers, body: JSON.stringify(body) })
  return [res.status, await res.json()]
}
const BODY = { repoId: 'id-r', run: 'alpha', word: 'continue', key: MERGED }

test('sends the word, and refuses a bad request, another run, and a server with no terminals', async () => {
  for (const bad of [null, {}, { ...BODY, word: 'yes' }, { ...BODY, word: 'continue\r' }, { ...BODY, key: 7 }, { ...BODY, run: undefined }]) expect(await post(bad)).toEqual([400, { error: 'bad request' }])
  expect((await post(BODY, 'wrong'))[0]).toBe(403)
  for (const over of [{ repoId: 'gone' }, { run: 'beta' }]) expect(await post({ ...BODY, ...over })).toEqual([404, { error: 'not waiting on you' }])
  expect(w.host.writes).toEqual([])

  expect(await post(BODY)).toEqual([200, { outcome: 'sent', logged: true }])
  expect(w.host.writes).toEqual(['continue', '\r'])
  // It runs now: no step.
  expect(await post(BODY)).toEqual([404, { error: 'not waiting on you' }])
  send = undefined
  expect(await post(BODY)).toEqual([409, { error: 'no terminal host' }])
})

test('one send at a time', async () => {
  let go!: () => void
  w.host.on.keys = () => new Promise<void>((r) => (go = r))
  const first = post(BODY)
  await vi.waitFor(() => expect(go).toBeTypeOf('function'))
  expect(await post(BODY)).toEqual([409, { error: 'send in progress' }])
  go()
  expect(await first).toEqual([200, { outcome: 'sent', logged: true }])
  expect(w.host.writes).toEqual(['continue', '\r'])
  expect(w.logged).toHaveLength(1)
})

test('a late press', async () => {
  // PR 7's stop was on the page; since then PR 8 merged, and the run stopped for that.
  w.repo = planAlpha({ pr: 8 })
  await w.rebuild()
  expect(await post(BODY)).toEqual([200, { outcome: 'blocked', reason: 'changed', logged: true }])
  // The stop's own time names it when there is no reply.
  w.repo = planAlpha({ autopilot: true })
  await w.rebuild()
  const limit = { ...BODY, word: 'autopilot', key: `limit:${M}:${NOW - 9 * MIN}` }
  expect(await post(limit)).toEqual([200, { outcome: 'blocked', reason: 'changed', logged: true }])
  expect(w.host.writes).toEqual([])
})
