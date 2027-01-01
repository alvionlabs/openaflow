import { writeFileSync } from 'node:fs'
import { autoWillSend } from '@openaflow/model'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { M, MERGED, MIN, NOW, PATH, planAlpha, sendWorld, type SendWorld } from '../../test/send-world.ts'
import { createSendPath, type SendPath, type SendPathDeps } from '../sessions/send-path.ts'
import { createAutoContinueStore } from './auto-continue-store.ts'
import { AUTO_TICK_MS, createAutoContinue, type AutoContinue, type AutoContinueDeps } from './auto-continue.ts'

let w: SendWorld
let path: SendPath
let auto: AutoContinue
let errors: unknown[]

/** A server's check and send path over the world. Again: a restart, with the toggles read from their file. */
async function serve(o: Partial<AutoContinueDeps> = {}, over: Partial<SendPathDeps> = {}, store = createAutoContinueStore({ file: w.toggleFile })) {
  w.store = store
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
  w.blockedOf = auto.blockedOf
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

    // You press Continue after an API error, and the server goes down in the middle. The docs are as they were at the end
    // of that turn: the sprint's stop had its word already.
    auto.stop()
    await world({ nextSprint: true })
    await quiet()
    const done = [{ path: PATH, run: 'alpha', lastKey: 'sprint-done:one' }]
    expect([w.host.writes, w.store.list()]).toEqual([ONE, done])
    w.hookLine(NOW + 1, 'StopFailure')
    w.clock.now = NOW + 5 * MIN
    await serve({}, { confirmMs: 60_000 })
    const press = path.send({ repoId: 'id-r', run: 'alpha', word: 'continue', key: `stop:${M}:${NOW + 1}`, marker: M, auto: false })
    await vi.waitFor(() => expect(w.host.writes).toEqual([...ONE, ...ONE]))
    path.stop()
    await press
    w.hookLine(NOW + 6 * MIN, 'UserPromptSubmit', { prompt: 'continue' })
    w.hookLine(NOW + 7 * MIN, 'Stop')
    w.clock.now = NOW + 10 * MIN
    await serve()
    await quiet()
    expect(w.host.writes).toEqual([...ONE, ...ONE])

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

    // The run goes by another name while the send waits for its prompt line. Another run then has a switch under the old name.
    await world()
    w.host.onSubmit = () => {}
    w.host.on.enter = async () => {
      await w.store.move(PATH, 'alpha', 'beta')
      await w.store.set(PATH, 'alpha', true)
    }
    await quiet()
    expect(w.logged).toEqual([entry('unconfirmed')])
    expect(w.store.list()).toEqual([{ path: PATH, run: 'alpha' }])

    // That can't be saved: nothing goes out for the run by its new name, and the next check tries again.
    await world()
    let isFull = false
    w.store = createAutoContinueStore({
      file: w.toggleFile,
      write: async (file, text) => {
        if (isFull) throw new Error('disk full')
        writeFileSync(file, text)
      },
    })
    await serve({}, {}, w.store)
    w.host.onSubmit = () => {}
    w.host.on.enter = async () => {
      await w.store.move(PATH, 'alpha', 'beta')
      isFull = true
    }
    await quiet()
    // Your next prompt ends the trouble, but not the switch.
    w.hookLine(NOW + 1, 'UserPromptSubmit', { prompt: 'x' })
    await path.troubles()
    const may = () => path.mayAuto({ repoId: 'id-r', run: 'beta', marker: M })
    expect([w.store.list().map((t) => t.run), may()]).toEqual([['beta'], false])
    isFull = false
    await quiet()
    expect([w.store.list(), may()]).toEqual([[], true])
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
    const blocked = () => w.board.autoContinue![0]!.blocked
    await serve({ owner: () => owns })
    expect(blocked()).toBeUndefined()
    await quiet()
    expect(w.host.writes).toEqual([])
    // The Board says so, for the tray: nothing sends for this stop.
    expect(blocked()).toBe('no sender')
    w.transcript(NOW)
    owns = true
    await quiet()
    expect(blocked()).toBeUndefined()
    w.transcript(NOW - 5 * MIN)
    await w.store.set(PATH, 'alpha', false)
    await w.rebuild()
    await quiet()
    expect(w.host.writes).toEqual([])
    await w.store.set(PATH, 'alpha', true)
    await w.rebuild()

    w.logged.length = 0
    await serve({ send: undefined })
    await quiet()
    auto.standDown()
    await auto.settled()
    expect(blocked()).toBe('no sender')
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
