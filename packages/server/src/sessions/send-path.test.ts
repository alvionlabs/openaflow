import { readdirSync, readFileSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { SendWord } from '@openaflow/model'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { M, MERGED, MIN, NOW, PATH, sendWorld, type SendWorld } from '../../test/send-world.ts'
import type { SendAsk } from './send-gate.ts'
import { createSendPath, type SendPath } from './send-path.ts'
import { NoAnswer } from './terminal-channel.ts'

let w: SendWorld
let path: SendPath

/** A new send path over the world, as a new server would make. */
const connect = () => {
  path = createSendPath(w.deps())
  w.troubles = path.troubles
}
const world = async (o?: Parameters<typeof sendWorld>[0]) => {
  w?.remove()
  w = sendWorld(o)
  connect()
  await w.rebuild()
}
beforeEach(() => world())
afterEach(() => w.remove())

const ASK: SendAsk = { repoId: 'id-r', run: 'alpha', word: 'continue', key: MERGED, marker: M, auto: false }
const press = (over: Partial<SendAsk> = {}) => path.send({ ...ASK, ...over })
const never = () => new Promise<void>(() => {})
const refuse = (word: string) => () => {
  throw new Error(word)
}
const sent = { outcome: 'sent', logged: true }
const entry = (result: string, over: Record<string, unknown> = {}) => ({ action: 'send', repoId: 'id-r', repo: 'r', target: 'alpha · continue', result, word: 'continue', auto: false, ...over })
const TOGGLE = { path: PATH, run: 'alpha' }

describe('one send', () => {
  test('types the word once and one Enter, and reads sent on the exact prompt', async () => {
    expect(await press()).toEqual(sent)
    expect(w.host.writes).toEqual(['continue', '\r'])
    expect(w.logged).toEqual([entry('sent')])
    // The Board carries the running turn before the answer.
    expect(w.board.repos[0]!.hosted![0]!.turn).toMatchObject({ state: 'working' })
    expect(w.board.repos[0]).not.toHaveProperty('sendTrouble')

    for (const [o, word, key, text] of [
      [{ fresh: true }, 'go', 'not-started:alpha', 'go'],
      [{ autopilot: true }, 'autopilot', `limit:${M}:${NOW - 5 * MIN}`, '/pod:autopilot alpha'],
    ] as [Parameters<typeof sendWorld>[0], SendWord, string, string][]) {
      await world(o)
      expect(await press({ word, key }), word).toEqual(sent)
      expect(w.host.writes, word).toEqual([text, '\r'])
      expect(w.logged, word).toEqual([entry('sent', { target: `alpha · ${text}`, word })])
    }
  })

  test("a prompt line of Claude Code's own after the Enter is no answer: the next one is", async () => {
    const own = () => w.hookLine(NOW, 'UserPromptSubmit', { prompt: '<agent-message from="e1">done' })
    w.host.onSubmit = (text) => {
      own()
      setTimeout(() => w.hookLine(NOW + 1, 'UserPromptSubmit', { prompt: text }), 50)
    }
    expect(await press()).toEqual(sent)

    await world()
    w.host.onSubmit = own
    expect(await press()).toMatchObject({ outcome: 'unconfirmed' })
  })

  test('a second send into the session while one runs does nothing', async () => {
    const first = press()
    expect(await press({ auto: true })).toBe('in progress')
    expect(await first).toEqual(sent)
    expect(w.host.writes).toEqual(['continue', '\r'])
    expect(w.logged).toHaveLength(1)
  })

  test('a blocked or refused send types nothing and gives the toggle its old key back', async () => {
    await w.store.set(PATH, 'alpha', true)
    await w.store.saveKey(PATH, 'alpha', 'sprint-done:zero')
    const old = [{ ...TOGGLE, lastKey: 'sprint-done:zero' }]
    for (const [step, word, reason] of [
      ['keys', 'terminals unavailable', 'unavailable'],
      ['keys', 'no session', 'closed'],
      ['type', 'typed', 'draft'],
      ['type', 'busy', 'changed'],
      ['type', 'bad text', 'changed'],
      ['type', 'no session', 'closed'],
      ['type', 'terminals unavailable', 'unavailable'],
    ] as const) {
      w.host.on = { [step]: refuse(word) }
      w.logged.length = 0
      expect(await press(), `${step}: ${word}`).toEqual({ outcome: 'blocked', reason, logged: true })
      expect(w.logged).toEqual([entry('blocked', { message: reason })])
      expect(w.store.list(), word).toEqual(old)
    }
    w.host.on = { keys: () => Promise.reject(new NoAnswer('no answer')) }
    expect(await press()).toMatchObject({ reason: 'unavailable' })
    expect(w.host.writes).toEqual([])
    expect(await path.troubles()).toEqual([])

    // A key between the check and the word: the host refuses it by its number.
    const saveKey = w.store.saveKey
    w.host.on = {}
    w.store.saveKey = async (...a) => {
      w.host.press([NOW, 'text'])
      return saveKey(...a)
    }
    expect(await press()).toMatchObject({ outcome: 'blocked', reason: 'draft' })
    expect(w.host.writes).toEqual([])
    expect(w.store.list()).toEqual(old)
  })

  test("the stop's key is saved before the word; with no saved key a press goes on, and Auto-continue stops", async () => {
    await w.store.set(PATH, 'alpha', true)
    let atType: unknown
    w.host.on.type = () => void (atType = JSON.parse(readFileSync(w.toggleFile, 'utf8')))
    expect(await press()).toEqual(sent)
    expect(atType).toEqual({ runs: [{ ...TOGGLE, lastKey: MERGED }] })

    await world()
    await w.store.set(PATH, 'alpha', true)
    w.store.saveKey = () => Promise.reject(new Error('disk full'))
    expect(await press({ auto: true })).toEqual({ outcome: 'blocked', reason: 'changed', logged: false })
    expect(w.host.writes).toEqual([])
    expect(await press()).toEqual(sent)
  })
})

describe('the state changes in the middle', () => {
  test('leaves out the Enter', async () => {
    const changes: [string, () => void][] = [
      ['a permission request', () => w.hookLine(NOW, 'PermissionRequest')],
      ['a turn that started', () => w.hookLine(NOW, 'PreToolUse', { tool_name: 'Bash' })],
      ['transcripts that changed', () => w.transcript(NOW)],
      ['the session closed', () => void (w.records[0]!.state = 'ended')],
      ['another stop', () => void (w.board.repos[0]!.prs = [])],
    ]
    for (const [name, change] of changes) {
      await world()
      const { type } = w.host.terminals
      w.host.terminals.type = async (...a) => {
        await type(...a)
        change()
      }
      connect()
      expect(await press(), name).toEqual({ outcome: 'left', logged: true })
      // The word, with no Enter, and the hold ended.
      expect(w.host.writes, name).toEqual(['continue'])
      expect(w.host.held, name).toBeUndefined()
    }
  })

  test('a hold that ended before the Enter leaves the word', async () => {
    w.host.on.enter = refuse('not held')
    expect(await press()).toEqual({ outcome: 'left', logged: true })
    expect(w.host.writes).toEqual(['continue'])
  })
})

describe('a send that went wrong', () => {
  const trouble = (outcome: string) => [{ run: 'alpha', marker: M, at: NOW, word: 'continue', outcome }]
  const ways: [string, () => void][] = [
    ['left', () => (w.host.on.type = () => Promise.reject(new NoAnswer('no answer')))],
    ['differs', () => (w.host.onSubmit = (text) => w.hookLine(NOW, 'UserPromptSubmit', { prompt: `my draft ${text}` }))],
    ['unconfirmed', () => (w.host.onSubmit = () => {})],
  ]
  test.each(ways)('%s turns Auto-continue off and shows, until the next prompt', async (outcome, arrange) => {
    for (const auto of [false, true]) {
      await world()
      await w.store.set(PATH, 'alpha', true)
      arrange()
      const ask = { ...ASK, auto }
      expect(await path.send(ask)).toEqual({ outcome, logged: true })
      expect(w.logged).toEqual([entry(outcome, { auto })])
      expect(w.store.list()).toEqual([])
      expect(w.board.repos[0]!.sendTrouble).toEqual(trouble(outcome))
      expect(path.mayAuto(ask)).toBe(false)
      // It stands through other lines, and through a toggle turned on again.
      w.hookLine(NOW + 1, 'Notification', { notification_type: 'idle_prompt' })
      w.hookLine(NOW + 1, 'UserPromptSubmit', { prompt: '<task-notification>' })
      await w.store.set(PATH, 'alpha', true)
      w.clock.now = NOW + MIN
      expect(await path.troubles()).toEqual(trouble(outcome))
      expect(path.mayAuto(ask)).toBe(false)
      // The next prompt line, a late one for the word too, ends it.
      w.hookLine(NOW + 2, 'UserPromptSubmit', { prompt: 'continue' })
      expect(await path.troubles()).toEqual([])
      expect(path.mayAuto(ask)).toBe(true)
    }
  })

  test('a cut prompt line differs, and never puts its text in the log', async () => {
    w.host.onSubmit = () => w.hookLine(NOW, 'UserPromptSubmit')
    expect(await press()).toMatchObject({ outcome: 'differs' })
    await world()
    w.host.onSubmit = () => w.hookLine(NOW, 'UserPromptSubmit', { prompt: 'zq-secret' })
    await press()
    expect(JSON.stringify([w.logged, w.board])).not.toContain('zq-secret')
  })

  test('no answer to the Enter: the prompt line still says', async () => {
    const { enter } = w.host.terminals
    w.host.terminals.enter = async () => {
      await enter()
      throw new NoAnswer('no answer')
    }
    connect()
    expect(await press()).toEqual(sent)
  })

  test('a word that may still be in the box blocks the next press', async () => {
    w.host.onSubmit = () => {}
    expect(await press()).toMatchObject({ outcome: 'unconfirmed' })
    expect(await press()).toMatchObject({ outcome: 'blocked', reason: 'draft' })
    expect(w.host.writes).toEqual(['continue', '\r'])
  })

  test('a closed session shows none', async () => {
    w.host.onSubmit = () => {}
    await press()
    w.records[0]!.state = 'ended'
    expect(await path.troubles()).toEqual([])
  })

  test('a toggle that could not go off is tried again, and sends nothing until then', async () => {
    await w.store.set(PATH, 'alpha', true)
    const { turnOff } = w.store
    w.store.turnOff = () => Promise.reject(new Error('disk full'))
    w.host.onSubmit = () => {}
    expect(await press()).toMatchObject({ outcome: 'unconfirmed' })
    // The trouble ends, and the toggle is still on.
    w.hookLine(NOW + 1, 'UserPromptSubmit', { prompt: 'x' })
    await path.troubles()
    await path.retryOff()
    expect(path.mayAuto(ASK)).toBe(false)
    w.store.turnOff = turnOff
    await path.retryOff()
    expect(w.store.list()).toEqual([])
    expect(path.mayAuto(ASK)).toBe(true)
  })
})

describe('the app stops', () => {
  const settled = async (p: Promise<unknown>) => {
    const late = Symbol('late')
    const got = await Promise.race([p, new Promise((r) => setTimeout(() => r(late), 150))])
    expect(got).not.toBe(late)
    return got
  }

  test('before the Enter: none goes out, and the hold ends', async () => {
    await w.store.set(PATH, 'alpha', true)
    path = createSendPath({ ...w.deps(), pauseMs: 60_000 })
    const send = press()
    await vi.waitFor(() => expect(w.host.writes).toEqual(['continue']))
    path.stop()
    expect(await settled(send)).toEqual({ outcome: 'left', logged: false })
    await vi.waitFor(() => expect(w.host.held).toBeUndefined())
    expect(w.host.writes).toEqual(['continue'])
    expect(w.logged).toEqual([])
    // The saved key stops a second automatic send after the restart.
    expect(w.store.list()).toEqual([{ ...TOGGLE, lastKey: MERGED }])
    expect(await press()).toEqual({ outcome: 'blocked', reason: 'unavailable', logged: false })
  })

  test('while the key is saved: nothing is typed, and the toggle is as before', async () => {
    await w.store.set(PATH, 'alpha', true)
    const { saveKey } = w.store
    w.store.saveKey = async (...a) => {
      const saved = await saveKey(...a)
      path.stop()
      return saved
    }
    expect(await press()).toEqual({ outcome: 'blocked', reason: 'unavailable', logged: false })
    expect(w.host.writes).toEqual([])
    expect(w.store.list()).toEqual([TOGGLE])
  })

  test('after the Enter, or with a host that answers nothing: it ends at once, with no log entry', async () => {
    path = createSendPath({ ...w.deps(), confirmMs: 60_000 })
    w.host.onSubmit = () => {}
    const send = press()
    await vi.waitFor(() => expect(w.host.writes).toHaveLength(2))
    path.stop()
    expect(await settled(send)).toEqual({ outcome: 'unconfirmed', logged: false })

    await world()
    w.host.on.keys = never
    const waits = press()
    path.stop()
    expect(await settled(waits)).toMatchObject({ outcome: 'blocked', logged: false })
    expect(w.logged).toEqual([])
  })
})

test('the only sender', () => {
  const src = join(dirname(fileURLToPath(import.meta.url)), '..')
  const files = readdirSync(src, { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts'))
  const senders = files.filter((f) => /\.(?:type|enter)\s*\(|\[['"](?:type|enter)['"]\]/.test(readFileSync(join(src, f), 'utf8')))
  expect(senders.map((f) => relative('.', f).replaceAll('\\', '/'))).toEqual(['sessions/send-path.ts'])
})

test('the prompt of another Claude session in the terminal counts as the answer too', async () => {
  // After a /clear the new session's id differs from the one the app started.
  const S2 = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
  await world({ autopilot: true })
  w.records[0]!.plans = [{ slug: 'alpha', at: 1 }]
  w.hookLine(NOW - 2 * MIN, 'SessionStart', { source: 'clear', session_id: S2 })
  await w.rebuild()
  w.host.onSubmit = (text) => w.hookLine(NOW, 'UserPromptSubmit', { prompt: text, session_id: S2 })
  expect(await press({ word: 'autopilot', key: `limit:${M}:${NOW - 2 * MIN}` })).toEqual(sent)
})
