import { describe, expect, test, vi } from 'vitest'
import { createQuitFlow, quitQuestion, type LiveSession, type QuitAnswer, type QuitQuestion } from './quit-sequence.ts'
import type { QuitState } from '../terminal/terminal-relay.ts'

type Result = 'stopped' | 'killed' | 'not running'

function setup(stopImpl?: () => Promise<Result>) {
  let finish!: (r: Result) => void
  const stop = vi.fn(stopImpl ?? (() => new Promise<Result>((resolve) => (finish = resolve))))
  const hide = vi.fn()
  const quit = vi.fn()
  const flow = createQuitFlow({ stops: [stop], hide, quit })
  const event = () => ({ preventDefault: vi.fn() })
  return { stop, hide, quit, flow, event, finish: (r: Result) => finish(r) }
}
const settle = () => new Promise((r) => setTimeout(r, 0))

const open = (...labels: (string | undefined)[]): LiveSession[] => labels.map((label, i) => ({ id: `s${i + 1}`, state: 'live', ...(label === undefined ? {} : { label }) }))
const unknown = (...labels: (string | undefined)[]) => labels.map((label) => ({ label, state: 'unknown' as const }))
const says = (id: string, state: QuitState['state'], label = `repo · ${id}`): QuitState => ({ id, label, state })

/**
 * A flow with sessions: each ask waits until the test answers it; each endAll until the test ends it. `server`: what the
 * server says of the sessions; with none, it doesn't answer.
 */
function withSessions(o: { live?: LiveSession[]; failed?: boolean; server?: QuitState[] } = {}) {
  const order: string[] = []
  const state = { live: o.live ?? open('alpha-repo · alpha'), failed: o.failed ?? false, server: o.server }
  const answers: Array<(a: QuitAnswer) => void> = []
  const asked: QuitQuestion[] = []
  const ends: Array<() => void> = []
  const stops: Array<() => void> = []
  const stop = vi.fn(() => {
    order.push('stop')
    return new Promise<Result>((resolve) => stops.push(() => resolve('stopped')))
  })
  const hide = vi.fn(() => void order.push('hide'))
  const quit = vi.fn(() => void order.push('quit'))
  const log = vi.fn()
  const sessions = {
    live: vi.fn(() => state.live),
    states: vi.fn(async () => state.server),
    ask: vi.fn((q: QuitQuestion) => {
      order.push('ask')
      asked.push(q)
      return new Promise<QuitAnswer>((resolve) => answers.push(resolve))
    }),
    confirmed: vi.fn((count: number) => void order.push(`confirmed ${count}`)),
    silence: vi.fn(() => void order.push('silence')),
    endAll: vi.fn(() => {
      order.push('endAll')
      return new Promise<void>((resolve) =>
        ends.push(() => {
          // The roster marks every session ended.
          state.live = []
          resolve()
        }),
      )
    }),
    serverFailed: () => state.failed,
    log,
  }
  const flow = createQuitFlow({ stops: [stop], hide, quit, sessions })
  const event = () => ({ preventDefault: vi.fn() })
  return {
    flow,
    order,
    state,
    sessions,
    asked,
    stop,
    hide,
    quit,
    log,
    event,
    answer: (a: QuitAnswer) => answers.shift()!(a),
    endAll: () => ends.shift()!(),
    finishStops: () => stops.splice(0).forEach((f) => f()),
  }
}

describe('quit', () => {
  test('quit waits for the server', async () => {
    const s = setup()

    const first = s.event()
    s.flow.beforeQuit(first)
    expect(first.preventDefault).toHaveBeenCalledOnce()
    expect(s.hide).toHaveBeenCalledOnce()
    expect(s.stop).toHaveBeenCalledOnce()
    expect(s.quit).not.toHaveBeenCalled()

    // A repeat during the stop does nothing and never forces a quit.
    const repeat = s.event()
    s.flow.beforeQuit(repeat)
    expect(repeat.preventDefault).toHaveBeenCalledOnce()
    expect(s.stop).toHaveBeenCalledOnce()
    expect(s.hide).toHaveBeenCalledOnce()
    await settle()
    expect(s.quit).not.toHaveBeenCalled()

    s.finish('stopped')
    await settle()
    expect(s.quit).toHaveBeenCalledOnce()

    // The quit that follows goes through.
    const last = s.event()
    s.flow.beforeQuit(last)
    expect(last.preventDefault).not.toHaveBeenCalled()
    expect(s.stop).toHaveBeenCalledOnce()
    expect(s.quit).toHaveBeenCalledOnce()

    // Killed and not running quit too.
    for (const result of ['killed', 'not running'] as const) {
      const other = setup()
      other.flow.beforeQuit(other.event())
      other.finish(result)
      await settle()
      expect(other.quit).toHaveBeenCalledOnce()
    }
  })

  test('a failed stop or a failed hide still quits', async () => {
    const s = setup(() => Promise.reject(new Error('no')))
    s.flow.beforeQuit(s.event())
    await settle()
    expect(s.quit).toHaveBeenCalledOnce()

    const stop = vi.fn(async () => 'stopped' as const)
    const quit = vi.fn()
    const flow = createQuitFlow({
      stops: [stop],
      quit,
      hide: () => {
        throw new Error('window gone')
      },
    })
    flow.beforeQuit({ preventDefault: vi.fn() })
    await settle()
    expect(stop).toHaveBeenCalledOnce()
    expect(quit).toHaveBeenCalledOnce()
  })

  test('a quit stops the server and the terminal host together', async () => {
    // No live session: no question, no end, and today's stops at once.
    const none = withSessions({ live: [] })
    const e = none.event()
    none.flow.beforeQuit(e)
    expect(e.preventDefault).toHaveBeenCalledOnce()
    expect(none.order).toEqual(['hide', 'stop'])
    none.finishStops()
    await settle()
    expect(none.order).toEqual(['hide', 'stop', 'quit'])
    expect(none.sessions.ask).not.toHaveBeenCalled()
    expect(none.sessions.endAll).not.toHaveBeenCalled()
    expect(none.sessions.confirmed).not.toHaveBeenCalled()
    expect(none.log).not.toHaveBeenCalled()

    let endServer!: () => void
    let endHost!: () => void
    const server = vi.fn(() => new Promise<Result>((resolve) => (endServer = () => resolve('stopped'))))
    const host = vi.fn(() => new Promise<Result>((resolve) => (endHost = () => resolve('killed'))))
    const quit = vi.fn()
    const flow = createQuitFlow({ stops: [server, host], hide: vi.fn(), quit })
    flow.beforeQuit({ preventDefault: vi.fn() })
    // Both stops start at once: the host's does not wait for the server's 80 s.
    expect(server).toHaveBeenCalledOnce()
    expect(host).toHaveBeenCalledOnce()
    endHost()
    await settle()
    expect(quit).not.toHaveBeenCalled()
    endServer()
    await settle()
    expect(quit).toHaveBeenCalledOnce()

    // The same the other way round.
    const s = setup()
    let endOther!: () => void
    const other = vi.fn(() => new Promise<Result>((resolve) => (endOther = () => resolve('stopped'))))
    const both = createQuitFlow({ stops: [s.stop, other], hide: vi.fn(), quit: s.quit })
    both.beforeQuit(s.event())
    s.finish('stopped')
    await settle()
    expect(s.quit).not.toHaveBeenCalled()
    endOther()
    await settle()
    expect(s.quit).toHaveBeenCalledOnce()

    // One stop that throws or rejects keeps neither the other stop nor the quit from going on.
    for (const bad of [
      () => {
        throw new Error('sync')
      },
      () => Promise.reject(new Error('async')),
    ]) {
      let endGood!: () => void
      const good = vi.fn(() => new Promise<Result>((resolve) => (endGood = () => resolve('stopped'))))
      const q = vi.fn()
      const f = createQuitFlow({ stops: [bad, good], hide: vi.fn(), quit: q })
      f.beforeQuit({ preventDefault: vi.fn() })
      expect(good).toHaveBeenCalledOnce()
      await settle()
      expect(q).not.toHaveBeenCalled()
      endGood()
      await settle()
      expect(q).toHaveBeenCalledOnce()
    }
  })

  test("a Windows shutdown doesn't wait", async () => {
    const s = setup()
    s.flow.sessionEnd()
    const e = s.event()
    s.flow.beforeQuit(e)
    expect(e.preventDefault).not.toHaveBeenCalled()
    expect(s.stop).not.toHaveBeenCalled()
    expect(s.hide).not.toHaveBeenCalled()
    expect(s.quit).not.toHaveBeenCalled()
  })

  test('a session end during a stop lets the quit through', async () => {
    const s = setup()
    s.flow.beforeQuit(s.event())
    s.flow.sessionEnd()
    const e = s.event()
    s.flow.beforeQuit(e)
    expect(e.preventDefault).not.toHaveBeenCalled()
    expect(s.stop).toHaveBeenCalledOnce()
  })

  test('quit with live sessions', async () => {
    // The box: Cancel is the default, a session with no label still has a line, and only ten are listed.
    expect(quitQuestion(unknown('alpha-repo · alpha'))).toMatchObject({ detail: expect.stringMatching(/^alpha-repo · alpha/), defaultId: 1, cancelId: 1 })
    expect(quitQuestion(unknown('a · one', undefined, 'b · two')).detail.split('\n')[1]).toMatch(/^a session/)
    const twelve = unknown(...Array.from({ length: 12 }, (_, i) => `repo · run ${i + 1}`))
    const lines = (n: number) => quitQuestion(twelve.slice(0, n)).detail.split('\n')
    expect(lines(12)).toHaveLength(11)
    expect(lines(12).at(-1)).toBe('and 2 more')
    expect(lines(10).at(-1)).toMatch(/^repo · run 10/)

    const s = withSessions({ live: open('alpha-repo · alpha', undefined) })
    const first = s.event()
    s.flow.beforeQuit(first)
    expect(first.preventDefault).toHaveBeenCalledOnce()
    await settle()
    expect(s.asked).toEqual([quitQuestion(unknown('alpha-repo · alpha', undefined))])
    // A quit while the dialog is open is ignored: held, with no second dialog.
    const during = s.event()
    s.flow.beforeQuit(during)
    expect(during.preventDefault).toHaveBeenCalledOnce()
    await settle()
    expect(s.sessions.ask).toHaveBeenCalledOnce()

    // Cancel: nothing changes. No silence, no overlay, no end, no hide, no stop, no quit.
    s.answer('cancel')
    await settle()
    expect(s.order).toEqual(['ask'])
    expect(s.log).toHaveBeenCalledWith('openaflow desktop: quit asked about 2 sessions: cancel')

    // The next quit asks again.
    const again = s.event()
    s.flow.beforeQuit(again)
    expect(again.preventDefault).toHaveBeenCalledOnce()
    await settle()
    expect(s.sessions.ask).toHaveBeenCalledTimes(2)
    s.answer('cancel')
    await settle()
    expect(s.order).toEqual(['ask', 'ask'])

    // A dialog that fails reads as Cancel: nothing ends without a yes.
    s.sessions.ask.mockImplementationOnce(() => Promise.reject(new Error('no display')))
    s.flow.beforeQuit(s.event())
    await settle()
    expect(s.order).toEqual(['ask', 'ask'])
    expect(s.log).toHaveBeenLastCalledWith('openaflow desktop: quit question failed, so nothing ends: no display')
    // And the quit after it asks again.
    s.flow.beforeQuit(s.event())
    await settle()
    expect(s.sessions.ask).toHaveBeenCalledTimes(4)
  })

  test('confirm ends sessions first', async () => {
    const s = withSessions({ live: open('a · one', 'b · two', undefined) })
    s.flow.beforeQuit(s.event())
    await settle()
    s.answer('end')
    await settle()
    // The windows hear the count and the relay goes quiet, then the ends start; nothing hides or stops yet.
    expect(s.order).toEqual(['ask', 'confirmed 3', 'endAll'])
    expect(s.log).toHaveBeenCalledWith('openaflow desktop: quit asked about 3 sessions: end')
    // A quit during the ends is held and asks nothing.
    const during = s.event()
    s.flow.beforeQuit(during)
    expect(during.preventDefault).toHaveBeenCalledOnce()
    await settle()
    expect(s.order).toEqual(['ask', 'confirmed 3', 'endAll'])

    s.endAll()
    await settle()
    expect(s.order).toEqual(['ask', 'confirmed 3', 'endAll', 'hide', 'stop'])
    s.finishStops()
    await settle()
    expect(s.order).toEqual(['ask', 'confirmed 3', 'endAll', 'hide', 'stop', 'quit'])
    // The quit that follows goes through.
    const last = s.event()
    s.flow.beforeQuit(last)
    expect(last.preventDefault).not.toHaveBeenCalled()

    // An endAll that rejects still quits.
    const r = withSessions()
    r.sessions.endAll.mockImplementationOnce(() => {
      r.order.push('endAll')
      return Promise.reject(new Error('broken'))
    })
    r.flow.beforeQuit(r.event())
    await settle()
    r.answer('end')
    await settle()
    r.finishStops()
    await settle()
    expect(r.order).toEqual(['ask', 'confirmed 1', 'endAll', 'hide', 'stop', 'quit'])
  })

  test('server failed', async () => {
    const s = withSessions({ live: open('a · one', 'b · two'), failed: true })
    s.flow.beforeQuit(s.event())
    await settle()
    // The error box came first: no dialog, and the sessions end as after a confirm.
    expect(s.sessions.ask).not.toHaveBeenCalled()
    expect(s.order).toEqual(['confirmed 2', 'endAll'])
    s.endAll()
    await settle()
    s.finishStops()
    await settle()
    expect(s.order).toEqual(['confirmed 2', 'endAll', 'hide', 'stop', 'quit'])

    // endSessions after the failure asks nothing either.
    const t = withSessions({ failed: true })
    const ended = t.flow.endSessions()
    await settle()
    expect(t.sessions.ask).not.toHaveBeenCalled()
    t.endAll()
    expect(await ended).toBe(true)
  })

  test('end sessions', async () => {
    // None live: true, no dialog, nothing ends.
    const none = withSessions({ live: [] })
    expect(await none.flow.endSessions()).toBe(true)
    expect(none.order).toEqual([])

    // Cancel: false, and nothing changes.
    const s = withSessions()
    const no = s.flow.endSessions()
    await settle()
    expect(s.asked).toEqual([quitQuestion(unknown('alpha-repo · alpha'))])
    s.answer('cancel')
    expect(await no).toBe(false)
    expect(s.order).toEqual(['ask'])

    // Confirm: the overlay, the ends, then true. A second call while the first waits shares its answer.
    const yes = s.flow.endSessions()
    const twice = s.flow.endSessions()
    await settle()
    expect(s.sessions.ask).toHaveBeenCalledTimes(2)
    // A quit while this dialog is open is ignored too.
    const during = s.event()
    s.flow.beforeQuit(during)
    expect(during.preventDefault).toHaveBeenCalledOnce()
    s.answer('end')
    await settle()
    expect(s.order).toEqual(['ask', 'ask', 'confirmed 1', 'endAll'])
    s.endAll()
    expect(await yes).toBe(true)
    expect(await twice).toBe(true)
    expect(s.log).toHaveBeenCalledWith('openaflow desktop: quit asked about 1 sessions: end')
    // The quit that came during the dialog stays ignored: the caller (Restart now) quits its own way.
    await settle()
    expect(s.order).toEqual(['ask', 'ask', 'confirmed 1', 'endAll'])

    // The quit after it asks nothing and stops at once.
    s.flow.beforeQuit(s.event())
    expect(s.order).toEqual(['ask', 'ask', 'confirmed 1', 'endAll', 'hide', 'stop'])
    s.finishStops()
    await settle()
    expect(s.quit).toHaveBeenCalledOnce()
    expect(s.sessions.ask).toHaveBeenCalledTimes(2)
  })

  test('session end', async () => {
    const s = withSessions()
    s.flow.sessionEnd()
    // No dialog; the relay goes quiet and the ends start; nothing waits for them.
    expect(s.order).toEqual(['silence', 'endAll'])
    const e = s.event()
    s.flow.beforeQuit(e)
    expect(e.preventDefault).not.toHaveBeenCalled()
    await settle()
    expect(s.sessions.ask).not.toHaveBeenCalled()
    expect(s.stop).not.toHaveBeenCalled()

    // During an open dialog: the quit goes through, and a late answer does nothing.
    const t = withSessions()
    t.flow.beforeQuit(t.event())
    await settle()
    t.flow.sessionEnd()
    expect(t.order).toEqual(['ask', 'silence', 'endAll'])
    t.answer('end')
    await settle()
    expect(t.order).toEqual(['ask', 'silence', 'endAll'])
    expect(t.quit).not.toHaveBeenCalled()
  })
})

describe('asks only when needed', () => {
  const quits = async (s: ReturnType<typeof withSessions>) => {
    s.endAll()
    await settle()
    s.finishStops()
    await settle()
    expect(s.quit).toHaveBeenCalledOnce()
  }

  test('all done: no question, and every session still ends as after a confirm', async () => {
    const s = withSessions({ live: open('r · one', 'r · two'), server: [says('s1', 'done'), says('s2', 'done')] })
    s.flow.onThrough(() => void s.order.push('through'))
    s.flow.beforeQuit(s.event())
    await settle()
    expect(s.order).toEqual(['through', 'confirmed 2', 'endAll'])
    await quits(s)

    // Restart now: the same rule, and its own quit comes later.
    const r = withSessions({ server: [says('s1', 'done')] })
    const ended = r.flow.endSessions()
    await settle()
    expect(r.order).toEqual(['confirmed 1', 'endAll'])
    r.endAll()
    expect(await ended).toBe(true)
  })

  test('each other state is named with its own words, and the done ones are not', async () => {
    const states = ['works', 'command', 'done', 'asks', 'waits', 'text', 'unknown'] as const
    // The server's names win: the last labels may be old.
    const s = withSessions({ live: open(...states.map(() => 'old')), server: states.map((x, i) => says(`s${i + 1}`, x, `repo · ${x} run`)) })
    s.flow.beforeQuit(s.event())
    await settle()
    const lines = s.asked[0]!.detail.split('\n')
    expect(lines.map((l) => l.split(' run')[0])).toEqual(['repo · works', 'repo · command', 'repo · asks', 'repo · waits', 'repo · text', 'repo · unknown'])
    const [works, command, asks, waits, text, tell] = lines.map((l) => l.split(' run')[1])
    expect(asks).toBe(waits)
    expect(new Set([works, command, asks, text, tell]).size).toBe(5)
    // A confirm ends the done one too. No name goes to the log.
    s.answer('end')
    await settle()
    expect(s.order).toEqual(['ask', 'confirmed 7', 'endAll'])
    expect(JSON.stringify(s.log.mock.calls)).not.toMatch(/ run|old/)
    await quits(s)
  })

  test('a session that the answer misses is asked about, and one that already ends is only waited for', async () => {
    const s = withSessions({ live: [...open('r · one', 'r · two'), { id: 's3', state: 'ended', label: 'r · three' }], server: [says('s1', 'done')] })
    s.flow.beforeQuit(s.event())
    await settle()
    expect(s.asked).toEqual([quitQuestion(unknown('r · two'))])

    const e = withSessions({ live: [{ id: 's1', state: 'ended', label: 'r · one' }], server: [] })
    e.flow.beforeQuit(e.event())
    await settle()
    expect(e.order).toEqual(['confirmed 1', 'endAll'])
  })

  test('a repeat while the server is asked does nothing, and what changes meanwhile counts', async () => {
    const s = withSessions({ server: [says('s1', 'done')] })
    let tell!: (states: QuitState[]) => void
    const slow = () => s.sessions.states.mockImplementationOnce(() => new Promise((resolve) => (tell = resolve)))
    slow()
    s.flow.beforeQuit(s.event())
    const repeat = s.event()
    s.flow.beforeQuit(repeat)
    expect(repeat.preventDefault).toHaveBeenCalledOnce()
    expect(s.sessions.states).toHaveBeenCalledOnce()
    // Two start while the server thinks. Only one is in the answer, and neither is trusted.
    s.state.live = open('r · one', 'r · two', 'r · three')
    tell([says('s1', 'done'), says('s2', 'done', 'r · two')])
    await settle()
    expect(s.asked).toEqual([quitQuestion(unknown('r · two', 'r · three'))])
    s.answer('cancel')
    await settle()

    // A Windows shutdown during the wait: a late answer does nothing.
    slow()
    s.flow.beforeQuit(s.event())
    s.flow.sessionEnd()
    tell([says('s1', 'works')])
    await settle()
    expect(s.order).toEqual(['ask', 'silence', 'endAll'])
  })

  test('a session that began to work while the box was open gets its own question', async () => {
    const s = withSessions({ live: open('r · one', 'r · two'), server: [says('s1', 'works', 'r · one'), says('s2', 'done', 'r · two')] })
    s.flow.beforeQuit(s.event())
    await settle()
    expect(s.asked).toHaveLength(1)
    s.state.server = [says('s1', 'works', 'r · one'), says('s2', 'works', 'r · two')]
    s.answer('end')
    await settle()
    expect(s.asked[1]?.detail).toMatch(/r · one.*\nr · two/)
    expect(s.sessions.endAll).not.toHaveBeenCalled()
    s.answer('end')
    await settle()
    expect(s.order).toEqual(['ask', 'ask', 'confirmed 2', 'endAll'])

    // Its Cancel keeps all, also the ones the first box named.
    const c = withSessions()
    c.flow.beforeQuit(c.event())
    await settle()
    c.state.live = open('alpha-repo · alpha', 'r · new')
    c.answer('end')
    await settle()
    c.answer('cancel')
    await settle()
    expect(c.order).toEqual(['ask', 'ask'])
  })

  test('the server fails, or every session ends, while the quit waits: no question', async () => {
    const s = withSessions()
    s.sessions.states.mockImplementationOnce(async () => {
      s.state.failed = true
      return undefined
    })
    s.flow.beforeQuit(s.event())
    await settle()
    expect(s.order).toEqual(['confirmed 1', 'endAll'])

    const e = withSessions()
    e.sessions.states.mockImplementationOnce(async () => {
      e.state.live = []
      return undefined
    })
    e.flow.beforeQuit(e.event())
    await settle()
    expect(e.order).toEqual(['hide', 'stop'])
  })
})

describe('when the server says nothing', () => {
  test('every session is asked about by its last label, Cancel ends none, and the next quit asks the server again', async () => {
    const s = withSessions({ live: open('r · one', 'r · two') })
    s.flow.beforeQuit(s.event())
    await settle()
    expect(s.asked).toEqual([quitQuestion(unknown('r · one', 'r · two'))])
    s.answer('cancel')
    await settle()
    expect(s.order).toEqual(['ask'])

    // A question to the server that fails reads as no answer.
    s.sessions.states.mockImplementationOnce(() => Promise.reject(new Error('broken')))
    s.flow.beforeQuit(s.event())
    await settle()
    expect(s.asked[1]).toEqual(s.asked[0])
    s.answer('cancel')
    await settle()

    s.state.server = [says('s1', 'done'), says('s2', 'done')]
    s.flow.beforeQuit(s.event())
    await settle()
    expect(s.order).toEqual(['ask', 'ask', 'confirmed 2', 'endAll'])
  })
})

/** The modules that close at a quit (the window flow, the notifier, the updater) hear only a quit that goes through. */
describe('the quit goes through', () => {
  const heard = (s: { flow: { onThrough(fn: () => void): void }; order: string[] }) => s.flow.onThrough(() => void s.order.push('through'))

  test('a quit with no live session: once, before the hide and the stops', async () => {
    const s = withSessions({ live: [] })
    heard(s)
    s.flow.beforeQuit(s.event())
    expect(s.order).toEqual(['through', 'hide', 'stop'])
    s.finishStops()
    await settle()
    expect(s.quit).toHaveBeenCalledOnce()
    // The quit's own second `before-quit` is not a second signal.
    s.flow.beforeQuit(s.event())
    expect(s.order.filter((x) => x === 'through')).toHaveLength(1)

    // No sessions part at all: the same.
    const t = setup(async () => 'stopped')
    const order: string[] = []
    t.flow.onThrough(() => void order.push('through'))
    t.hide.mockImplementation(() => void order.push('hide'))
    t.flow.beforeQuit(t.event())
    expect(order).toEqual(['through', 'hide'])
  })

  test('cancel: never', async () => {
    const s = withSessions()
    heard(s)
    s.flow.beforeQuit(s.event())
    await settle()
    // A quit while the question is open is ignored.
    s.flow.beforeQuit(s.event())
    s.answer('cancel')
    await settle()
    expect(s.order).toEqual(['ask'])

    // A box that fails reads as Cancel.
    s.sessions.ask.mockImplementationOnce(() => Promise.reject(new Error('no display')))
    s.flow.beforeQuit(s.event())
    await settle()
    expect(s.sessions.ask).toHaveBeenCalledTimes(2)
    expect(s.order).toEqual(['ask'])

    // The next quit asks again, and a confirm goes through: once.
    s.flow.beforeQuit(s.event())
    await settle()
    s.answer('end')
    await settle()
    expect(s.order).toEqual(['ask', 'ask', 'through', 'confirmed 1', 'endAll'])
    s.endAll()
    await settle()
    s.finishStops()
    await settle()
    expect(s.quit).toHaveBeenCalledOnce()
    expect(s.order.filter((x) => x === 'through')).toHaveLength(1)
  })

  test('a confirm: at the confirm, before the ends, so no toast or update box opens during them', async () => {
    const s = withSessions()
    heard(s)
    s.flow.beforeQuit(s.event())
    await settle()
    expect(s.order).toEqual(['ask'])
    s.answer('end')
    await settle()
    expect(s.order).toEqual(['ask', 'through', 'confirmed 1', 'endAll'])
    s.endAll()
    await settle()
    expect(s.order).toEqual(['ask', 'through', 'confirmed 1', 'endAll', 'hide', 'stop'])
  })

  test('server failed: no question, and through before the ends', async () => {
    const s = withSessions({ failed: true })
    heard(s)
    s.flow.beforeQuit(s.event())
    await settle()
    expect(s.order).toEqual(['through', 'confirmed 1', 'endAll'])
  })

  test('a Windows shutdown: at once, also during the question, and only once', async () => {
    const s = withSessions()
    heard(s)
    s.flow.sessionEnd()
    expect(s.order).toEqual(['through', 'silence', 'endAll'])
    s.flow.beforeQuit(s.event())
    s.flow.sessionEnd()
    expect(s.order.filter((x) => x === 'through')).toHaveLength(1)

    const t = withSessions()
    heard(t)
    t.flow.beforeQuit(t.event())
    await settle()
    t.flow.sessionEnd()
    t.answer('end')
    await settle()
    expect(t.order).toEqual(['ask', 'through', 'silence', 'endAll'])

    // During the stops: no second signal.
    const u = withSessions({ live: [] })
    heard(u)
    u.flow.beforeQuit(u.event())
    u.flow.sessionEnd()
    expect(u.order.filter((x) => x === 'through')).toHaveLength(1)
  })

  test('Restart now: endSessions alone is not a quit; the quit after it goes through', async () => {
    const s = withSessions()
    heard(s)
    const cancelled = s.flow.endSessions()
    await settle()
    s.answer('cancel')
    expect(await cancelled).toBe(false)
    const ended = s.flow.endSessions()
    await settle()
    s.answer('end')
    await settle()
    s.endAll()
    expect(await ended).toBe(true)
    expect(s.order).toEqual(['ask', 'ask', 'confirmed 1', 'endAll'])

    // The updater's quit: no live session now, so it goes through.
    s.flow.beforeQuit(s.event())
    expect(s.order).toEqual(['ask', 'ask', 'confirmed 1', 'endAll', 'through', 'hide', 'stop'])

    // No live session: true at once, and nothing goes through until the quit.
    const t = withSessions({ live: [] })
    heard(t)
    expect(await t.flow.endSessions()).toBe(true)
    expect(t.order).toEqual([])
  })

  test('a quit during the Restart now question is ignored, so its confirm is not a quit', async () => {
    const s = withSessions()
    heard(s)
    const ended = s.flow.endSessions()
    await settle()
    s.flow.beforeQuit(s.event())
    s.answer('end')
    await settle()
    s.endAll()
    expect(await ended).toBe(true)
    expect(s.order).toEqual(['ask', 'confirmed 1', 'endAll'])
  })

  test('a listener added after the quit went through hears it at once', () => {
    const s = withSessions({ live: [] })
    s.flow.beforeQuit(s.event())
    const late = vi.fn()
    s.flow.onThrough(late)
    expect(late).toHaveBeenCalledOnce()
  })

  test('a listener that throws does not stop the quit or the others', async () => {
    const s = withSessions({ live: [] })
    s.flow.onThrough(() => {
      throw new Error('boom')
    })
    heard(s)
    s.flow.beforeQuit(s.event())
    expect(s.order).toEqual(['through', 'hide', 'stop'])
    expect(s.log).toHaveBeenCalledWith('openaflow desktop: a quit listener failed: boom')
  })
})
