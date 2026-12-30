import { afterEach, describe, expect, test } from 'vitest'
import { M, MIN, NOTHING_LEFT, NOW, S, sendWorld, type SendWorld } from '../../test/send-world.ts'
import { createSendPath } from './send-path.ts'
import { createSessionCheck, type SessionAnswer } from './session-check.ts'
import { NoAnswer } from './terminal-channel.ts'

let w: SendWorld
afterEach(() => w?.remove())

const S2 = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
const SHELL = { id: 'b1', type: 'shell', status: 'running', description: 'serve the page', command: 'serve' }
const refuse = (err: Error) => () => {
  throw err
}

describe('can the session end', () => {
  const free = (seq = 0): SessionAnswer => ({ state: 'free', seq })
  const at = NOW - 2 * MIN
  /** A new hook file in place of the world's, whose turn is over. */
  const only = (w: SendWorld, ...lines: [at: number, event: string, payload?: Record<string, unknown>][]) => {
    w.records[0]!.marker = M2
    for (const [when, event, payload] of lines) w.hookLine(when, event, payload, M2)
  }
  const M2 = '22222222-2222-4222-8222-222222222222'
  /** Each starts from a session whose turn ended two minutes ago with nothing left, and quiet transcripts. */
  const cases: [name: string, want: SessionAnswer | SessionAnswer['state'], change?: (w: SendWorld) => void][] = [
    ['nothing holds it', free()],
    // Not open: nothing to end, whatever its files say.
    ['ended', { state: 'free' }, (w) => ((w.records[0]!.state = 'ended'), w.hookLine(NOW, 'UserPromptSubmit', { prompt: 'x' }))],
    ['stopped, with a host that is gone', { state: 'free' }, (w) => ((w.records[0]!.state = 'stopped'), (w.host.on.keys = refuse(new Error('no session'))))],
    ['no record', { state: 'free' }, (w) => void w.records.splice(0)],

    ['starting', 'unknown', (w) => void (w.records[0]!.state = 'starting')],
    ['no hook line yet, as at a trust prompt', 'unknown', (w) => only(w)],
    ['a hook file with no start of a session', 'unknown', (w) => only(w, [at, 'Stop', NOTHING_LEFT])],
    ['no answer from the host', 'unknown', (w) => void (w.host.on.keys = refuse(new NoAnswer('no answer')))],
    ['a host that does not have it', 'unknown', (w) => void (w.host.on.keys = refuse(new Error('no session')))],
    ['a question, but the host is silent', 'unknown', (w) => (w.hookLine(NOW, 'PermissionRequest', { tool_name: 'Bash' }), (w.host.on.keys = refuse(new NoAnswer('no answer'))))],
    ['a hook file that throws', 'unknown', (w) => void (w.hooks.read = () => Promise.reject(new Error('EIO')))],
    // Claude Code takes the start's own prompt a moment after its first line.
    ['a program that started a moment ago', 'unknown', (w) => only(w, [NOW - 5_000, 'SessionStart', { source: 'startup' }])],
    ['a program that started a while ago and got no prompt', free(), (w) => only(w, [at, 'SessionStart', { source: 'startup' }])],
    ['a resumed one with no prompt yet', free(), (w) => only(w, [NOW - 5_000, 'SessionStart', { source: 'resume' }])],
    // No list came, so a shell in the background may still run, also after the quiet minute.
    ['a quiet stop with no lists', 'unknown', (w) => w.hookLine(NOW - 1.5 * MIN, 'Stop')],
    ['Esc after a stop that left work', 'unknown', (w) => {
      w.hookLine(NOW - 1.9 * MIN, 'Stop', { ...NOTHING_LEFT, background_tasks: [{ id: 'x' }] })
      w.hookLine(NOW - 1.5 * MIN, 'Interrupt')
    }],

    ['a permission request', 'asks', (w) => w.hookLine(NOW, 'PermissionRequest', { tool_name: 'Bash' })],
    ['a question', 'asks', (w) => w.hookLine(NOW, 'PreToolUse', { tool_name: 'AskUserQuestion' })],
    ['a plan, with half-typed text', 'asks', (w) => (w.hookLine(NOW, 'PreToolUse', { tool_name: 'ExitPlanMode' }), w.host.press([NOW, 'text']))],

    ['a turn that runs', 'works', (w) => w.hookLine(NOW, 'UserPromptSubmit', { prompt: 'x' })],
    ['a turn that runs, with half-typed text', 'works', (w) => (w.hookLine(NOW - 10_000, 'UserPromptSubmit', { prompt: 'x' }), w.host.press([NOW, 'text']))],
    ['an agent in the background', 'works', (w) => w.hookLine(NOW - 1.5 * MIN, 'Stop', { ...NOTHING_LEFT, background_tasks: [{ id: 'x', type: 'subagent' }] })],
    // The end of the session would end the command too.
    ['a background command', 'command', (w) => w.hookLine(NOW - 1.5 * MIN, 'Stop', { ...NOTHING_LEFT, background_tasks: [SHELL] })],
    ['a background command, with half-typed text', 'command', (w) => (w.hookLine(NOW - 1.5 * MIN, 'Stop', { ...NOTHING_LEFT, background_tasks: [SHELL] }), w.host.press([NOW, 'text']))],
    ['Esc after a background command started', 'unknown', (w) => {
      w.hookLine(NOW - 1.9 * MIN, 'PreToolUse', { tool_name: 'Bash', tool_input: { command: 'serve', run_in_background: true } })
      w.hookLine(NOW - 1.5 * MIN, 'Interrupt')
    }],
    ['a background command from before a /clear', 'command', (w) => {
      w.hookLine(NOW - 1.9 * MIN, 'Stop', { ...NOTHING_LEFT, background_tasks: [SHELL] })
      w.hookLine(NOW - 1.8 * MIN, 'SessionStart', { source: 'clear', session_id: S2 })
    }],
    ['a wake-up', 'works', (w) => w.hookLine(NOW - 1.5 * MIN, 'Stop', { ...NOTHING_LEFT, session_crons: [{ id: 'x' }] })],
    ['a stop with no lists, inside the quiet minute', 'works', (w) => (w.hookLine(NOW - 5_000, 'Stop'), w.transcript(NOW - 5_000))],
    ['a stop a moment ago that lists nothing', free(), (w) => (w.hookLine(NOW - 5_000, 'Stop', NOTHING_LEFT), w.transcript(NOW - 5_000))],
    // Longer than the quiet minute, as an agent in a long test.
    ['Esc, with an agent that may be at work', 'works', (w) => (w.subagent('a', NOW - 5 * MIN, false), w.hookLine(NOW - 1.5 * MIN, 'Interrupt'))],
    ['Esc, with an agent that ended', free(), (w) => (w.subagent('a', NOW - 5 * MIN, true), w.hookLine(NOW - 1.5 * MIN, 'Interrupt'))],
    ['work left from before a /clear', 'unknown', (w) => {
      w.hookLine(NOW - 1.9 * MIN, 'Stop', { ...NOTHING_LEFT, background_tasks: [{ id: 'x' }] })
      w.hookLine(NOW - 1.8 * MIN, 'SessionStart', { source: 'clear', session_id: S2 })
    }],

    ['half-typed text', 'text', (w) => w.host.press([NOW - 5_000, 'text'])],
    ['an Enter whose prompt line has not come yet', 'text', (w) => w.host.press([NOW - 2_000, 'text'], [NOW - 1_000, 'enter'])],
    ['keys that were sent', free(2), (w) => w.host.press([NOW - 59 * MIN - 2_000, 'text'], [NOW - 59 * MIN - 1_000, 'enter'])],
  ]
  test.each(cases)('%s', async (_name, want, change) => {
    w = sendWorld()
    w.hookLine(at, 'Stop', NOTHING_LEFT)
    w.transcript(at)
    change?.(w)
    const { check } = createSessionCheck({ ...w.deps(), send: { mayHoldWord: async () => false } })
    expect(await check(w.records[0]?.marker ?? M)).toEqual(typeof want === 'string' ? { state: want } : want)
  })

  test('a word of the app: while a send runs, and after one that may have left it, until the next prompt', async () => {
    w = sendWorld()
    w.hookLine(at, 'Stop', NOTHING_LEFT)
    await w.rebuild()
    const send = createSendPath(w.deps())
    const { check } = createSessionCheck({ ...w.deps(), send })
    expect(await check(M)).toEqual(free())
    let during: SessionAnswer | undefined
    w.host.on.type = async () => void (during = await check(M))
    // Claude writes no prompt line after the Enter.
    w.host.onSubmit = () => {}
    const sent = await send.send({ repoId: 'id-r', run: 'alpha', word: 'continue', key: 'wave-merged:7', marker: M, auto: false })
    expect(sent).toMatchObject({ outcome: 'unconfirmed' })
    expect(during).toEqual({ state: 'text' })
    expect(await check(M)).toEqual({ state: 'text' })
    w.hookLine(NOW, 'UserPromptSubmit', { prompt: 'mine', session_id: S })
    w.hookLine(NOW + 1, 'Stop', NOTHING_LEFT)
    expect(await check(M)).toEqual(free())
  })
})
