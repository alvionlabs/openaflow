import { autoWillSend, type BoardRepo, type HostedSession, type NewActionEntry } from '@openaflow/model'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { M, MERGED, MIN, NOW, PATH, planAlpha, S, sendWorld, type SendWorld } from '../../test/send-world.ts'
import { createSendPath, type SendPath, type SendPathDeps } from '../sessions/send-path.ts'
import type { StartResult } from '../sessions/claude-runner.ts'
import { createAutoContinueStore } from './auto-continue-store.ts'
import { AUTO_TICK_MS, createAutoContinue, runResume, type AutoContinue, type AutoContinueDeps } from './auto-continue.ts'

let w: SendWorld
let path: SendPath
let auto: AutoContinue
let errors: unknown[]

/** A server's check and send path over the world. Again: a restart, with the toggles read from their file. */
async function serve(o: Partial<AutoContinueDeps> = {}, over: Partial<SendPathDeps> = {}) {
  w.store = createAutoContinueStore({ file: w.toggleFile })
  path = createSendPath({ ...w.deps(), ...over })
  auto = createAutoContinue({
    board: () => w.board,
    rebuild: w.rebuild,
    subscribe: (fn) => {
      w.subscribers.add(fn)
      return () => w.subscribers.delete(fn)
    },
    send: path,
    now: () => w.clock.now,
    onError: (e) => errors.push(e),
    ...o,
  })
  w.troubles = path.troubles
  w.isHeldByDraft = auto.isHeldByDraft
  w.toggles = path.toggles
  await w.rebuild()
}
const world = async (o?: Parameters<typeof sendWorld>[0]) => {
  w?.remove()
  w = sendWorld(o)
  await serve()
  await w.store.set(PATH, 'alpha', true)
  await w.rebuild()
}
/** Every check done, those that a new Board woke too. */
const quiet = async () => {
  await auto.check()
  await auto.settled()
}
const ONE = ['continue', '\r']
const entry = (result: string, over: Record<string, unknown> = {}) => ({ action: 'send', repoId: 'id-r', repo: 'r', target: 'alpha · continue', result, word: 'continue', auto: true, ...over })

beforeEach(() => {
  errors = []
  return world()
})
afterEach(async () => {
  vi.useRealTimers()
  auto.stop()
  path.stop()
  await auto.settled()
  w.remove()
})

describe('automatic check', () => {
  test('one send per stop, across restarts', async () => {
    // The server goes down after the Enter, before Claude's prompt line.
    await serve({}, { confirmMs: 60_000 })
    w.host.onSubmit = () => {}
    auto.start()
    await vi.waitFor(() => expect(w.host.writes).toEqual(ONE))
    auto.stop()
    path.stop()
    await auto.settled()
    expect(w.logged).toEqual([])

    // The session is still at that stop, as the new server sees it: no second word.
    await serve()
    auto.start()
    await quiet()
    await quiet()
    expect(w.host.writes).toEqual(ONE)
    expect(w.store.list()).toEqual([{ path: PATH, run: 'alpha', lastKey: MERGED }])

    // The next merge gets its own.
    w.host.onSubmit = (text) => w.hookLine(NOW, 'UserPromptSubmit', { prompt: text })
    w.repo = planAlpha({ pr: 8 })
    await w.rebuild()
    await quiet()
    expect(w.host.writes).toEqual([...ONE, ...ONE])
    expect(w.logged).toEqual([entry('sent')])

    // A safety limit gets none, nor a stop that waits for `go`.
    for (const o of [{ autopilot: true }, { fresh: true }]) {
      auto.stop()
      await world(o)
      auto.start()
      await quiet()
      expect(w.host.writes).toEqual([])
      expect(w.logged).toEqual([])
    }
  })

  test('a Board built in the middle of a send shows the toggle as it was, and the result with the new key', async () => {
    await w.store.saveKey(PATH, 'alpha', 'answered:alpha:1:a')
    await w.rebuild()
    const before = w.board.autoContinue
    const willSend = () => autoWillSend(w.board.repos[0]!, w.board.autoContinue![0]!, NOW)
    let middle = 0
    const look = async () => {
      expect(w.store.list()[0]!.lastKey).toBe(MERGED)
      await w.rebuild()
      expect(w.board.autoContinue).toEqual(before)
      // The tray raises nothing for a stop that this gives a send for.
      expect(willSend()).toMatchObject({ key: MERGED })
      middle++
    }
    w.host.on = { type: look, enter: look }
    await quiet()
    expect(errors).toEqual([])
    expect(middle).toBe(2)
    expect(w.logged).toEqual([entry('sent')])
    expect(w.board.autoContinue).toEqual([{ ...before![0], lastKey: MERGED }])

    // Refused for a draft: the stop is still due on the Board that says so.
    await world()
    w.host.on.type = () => {
      throw new Error('typed')
    }
    await quiet()
    expect(w.board.autoContinue).toEqual([{ repoId: 'id-r', run: 'alpha', blocked: 'draft' }])
    expect(willSend()).toMatchObject({ key: MERGED })
  })

  test('a Board that is behind sends no second word', async () => {
    const old = w.board
    await quiet()
    expect(w.host.writes).toEqual(ONE)
    // Claude finished that turn, and the rebuild after the send never came.
    w.hookLine(NOW + 1, 'Stop')
    w.clock.now = NOW + 5 * MIN
    w.board = old
    await auto.check()
    expect(w.host.writes).toEqual(ONE)
  })

  test('a blocked send waits', async () => {
    // The transcripts changed: tried again at each check, and logged once.
    w.transcript(NOW)
    await quiet()
    const { rebuilds } = w
    await quiet()
    expect(w.rebuilds).toBe(rebuilds)
    expect(w.logged).toEqual([entry('blocked', { message: 'busy' })])
    expect(w.store.list()).toEqual([{ path: PATH, run: 'alpha' }])

    // Another reason for the same stop has its own line, and a draft marks the toggle.
    w.transcript(NOW - 5 * MIN)
    w.host.press([NOW - 2 * MIN, 'text'])
    await quiet()
    await quiet()
    expect(w.logged.slice(1)).toEqual([entry('blocked', { message: 'draft' })])
    expect(w.board.autoContinue).toEqual([{ repoId: 'id-r', run: 'alpha', blocked: 'draft' }])

    // The user's own prompt takes the text out. The mark goes with the stop.
    w.host.press([NOW - MIN, 'enter'])
    w.hookLine(NOW - MIN + 1, 'UserPromptSubmit', { prompt: 'x' })
    await w.rebuild()
    await quiet()
    expect(w.board.autoContinue).toEqual([{ repoId: 'id-r', run: 'alpha' }])
    expect(w.host.writes).toEqual([])

    // The turn ends: the merge still waits for its `continue`, and now nothing holds it.
    w.hookLine(NOW - 30_000, 'Stop')
    w.clock.now = NOW + 2 * MIN
    await w.rebuild()
    await quiet()
    expect(w.host.writes).toEqual(ONE)
    expect(w.logged.at(-1)).toEqual(entry('sent'))
    expect(w.board.autoContinue).toEqual([{ repoId: 'id-r', run: 'alpha', lastKey: MERGED }])
  })

  test('after a trouble it sends nothing, also with the toggle on again', async () => {
    w.host.onSubmit = () => {}
    await quiet()
    expect(w.logged).toEqual([entry('unconfirmed')])
    expect(w.board.autoContinue).toEqual([])
    await w.store.set(PATH, 'alpha', true)
    await w.rebuild()
    await quiet()
    expect(w.host.writes).toEqual(ONE)
    expect(w.logged).toHaveLength(1)
  })

  test('checks on a tick and on a new Board, until it stops', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
    expect(AUTO_TICK_MS).toBe(15_000)
    w.transcript(NOW)
    auto.start()
    await auto.settled()
    expect(w.host.writes).toEqual([])
    // The session goes quiet; the Board doesn't change. The next tick sends.
    w.transcript(NOW - 5 * MIN)
    await vi.advanceTimersByTimeAsync(AUTO_TICK_MS - 1)
    await auto.settled()
    expect(w.host.writes).toEqual([])
    await vi.advanceTimersByTimeAsync(1)
    await auto.settled()
    expect(w.host.writes).toEqual(ONE)

    w.repo = planAlpha({ pr: 8 })
    w.hookLine(NOW - 2 * MIN, 'Stop')
    auto.stop()
    expect(w.subscribers.size).toBe(0)
    await w.rebuild()
    await vi.advanceTimersByTimeAsync(AUTO_TICK_MS * 2)
    expect(w.host.writes).toEqual(ONE)
  })

  test('sends only with the toggle on, as the owner, and with a terminal host', async () => {
    let owns = false
    await serve({ owner: () => owns })
    await quiet()
    expect(w.host.writes).toEqual([])
    owns = true
    await w.store.set(PATH, 'alpha', false)
    await w.rebuild()
    await quiet()
    expect(w.host.writes).toEqual([])
    await w.store.set(PATH, 'alpha', true)
    await w.rebuild()

    await serve({ send: undefined })
    await quiet()
    expect([w.host.writes, w.logged, w.store.list()]).toEqual([[], [], [{ path: PATH, run: 'alpha' }]])

    await serve({ owner: () => owns })
    await quiet()
    expect(w.host.writes).toEqual(ONE)
  })

  test('a check that throws is reported and stops nothing', async () => {
    await serve({ board: () => { throw new Error('no board') } })
    expect(() => auto.start()).not.toThrow()
    await auto.settled()
    expect(errors[0]).toMatchObject({ message: 'no board' })
    auto.stop()
    errors.length = 0
    await serve({ owner: () => { throw new Error('owner failed') } })
    await quiet()
    expect(errors.map((e) => (e as Error).message)).toEqual(['owner failed'])
    expect(w.host.writes).toEqual([])
  })
})

// The old `/resume` route's start, until that route goes.
describe('runResume', () => {
  /** A fake runner: records each start. No real claude, ever. */
  function fakeRunner() {
    const starts: unknown[] = []
    const start = async (r: unknown): Promise<StartResult> => (starts.push(r), { outcome: 'started' })
    return { starts, start, isRunning: () => false }
  }

  test('with no resolver it refuses a set-up repo', async () => {
    const runner = fakeRunner()
    const repo = planAlpha()
    const result = await runResume({ runner, log: { append: async () => true } }, { repo: { ...repo, model: { ...repo.model, openaflow: true } }, run: 'alpha', session: 'sess-1', word: 'go', auto: false })
    expect(result).toEqual({ outcome: 'failed', message: 'workflow missing', logged: true })
    expect(runner.starts).toEqual([])
  })

  test('refuses a hosted session', async () => {
    const hostedIn = (state: HostedSession['state']): BoardRepo => ({
      ...planAlpha(),
      hosted: [{ marker: M, sessionId: S, liveSession: 'sess-new', sessions: [S, 'sess-new'], skill: 'plan', startedAt: NOW, state, hooked: true, prompted: true }],
    })
    for (const state of ['starting', 'live', 'ended', 'stopped'] as const) {
      for (const word of ['continue', 'go'] as const) {
        const runner = fakeRunner()
        const logged: NewActionEntry[] = []
        const log = { append: async (e: NewActionEntry) => (logged.push(e), true) }
        const label = `${state} ${word}`
        // The run's agent writes under the id the session got after /clear.
        const result = await runResume({ runner, log }, { repo: hostedIn(state), run: 'alpha', session: 'sess-new', word, auto: false })
        expect(result, label).toEqual({ outcome: 'failed', message: 'hosted session', logged: true })
        expect(runner.starts, label).toEqual([])
        expect(logged, label).toEqual([{ action: 'resume', repoId: 'id-r', repo: 'r', target: `alpha · ${word}`, result: 'failed', message: 'hosted session', reply: word, auto: false }])
      }
    }
    // A session the app doesn't host, beside a hosted one in the same repo, still starts.
    const runner = fakeRunner()
    expect(await runResume({ runner, log: { append: async () => true } }, { repo: hostedIn('live'), run: 'alpha', session: 'sess-1', word: 'continue', auto: false })).toEqual({ outcome: 'started', logged: true })
    expect(runner.starts).toHaveLength(1)
  })
})
