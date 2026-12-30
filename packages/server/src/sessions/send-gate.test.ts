import type { SendBlock } from '@openaflow/model'
import { afterEach, describe, expect, test } from 'vitest'
import { M, MERGED, MIN, NOW, NOTHING_LEFT, planAlpha, S, sendWorld, type SendWorld } from '../../test/send-world.ts'
import { createSendGate, hasDraft, type SendAsk } from './send-gate.ts'
import type { HookState } from './hook-state.ts'
import type { Key } from './terminal-channel.ts'

let w: SendWorld
afterEach(() => {
  w?.remove()
})

const ASK: SendAsk = { repoId: 'id-r', run: 'alpha', word: 'continue', key: MERGED, marker: M, auto: false }
/** A background command in a list of what is left, as Claude Code 2.1.358 sends it. */
const SHELL = { id: 'b1', type: 'shell', status: 'running', description: 'serve the page', command: 'serve' }
const S2 = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'

describe('what blocks a send', () => {
  type Case = [name: string, reason: SendBlock | undefined, change?: (w: SendWorld) => void, ask?: Partial<SendAsk>]
  /** Each `change` comes after the Board was built: only the files can say it. */
  const cases: Case[] = [
    ['nothing: a quiet stop after a merge', undefined],
    ['the session closed', 'closed', (w) => void (w.records[0]!.state = 'ended')],
    ['a permission request', 'asks', (w) => w.hookLine(NOW - 2 * MIN, 'PermissionRequest', { tool_name: 'Bash' })],
    ['a question', 'asks', (w) => w.hookLine(NOW - 2 * MIN, 'PreToolUse', { tool_name: 'AskUserQuestion' })],
    ['a plan approval', 'asks', (w) => w.hookLine(NOW - 2 * MIN, 'PreToolUse', { tool_name: 'ExitPlanMode' })],
    ["a subagent's request", 'asks', (w) => w.hookLine(NOW - 2 * MIN, 'PermissionRequest', { tool_name: 'Bash', agent_id: 'a1' })],
    ['a new prompt', 'busy', (w) => w.hookLine(NOW - 2 * MIN, 'UserPromptSubmit', { prompt: 'x' })],
    ['a stop with work in the background', 'busy', (w) => w.hookLine(NOW - 2 * MIN, 'Stop', { background_tasks: [{ id: 1 }] })],
    ['transcripts that changed a moment ago', 'busy', (w) => w.transcript(NOW - 30_000)],
    ['no hook file', 'busy', (w) => w.hooks.read = async () => undefined],
    ['another stop by now', 'changed', undefined, { key: 'wave-merged:6' }],
    ['another word', 'changed', undefined, { word: 'go' }],
    ['a merge that is no longer on the Board', 'changed', (w) => void (w.board.repos[0] = { ...w.board.repos[0]!, prs: planAlpha({ prState: 'open' }).prs })],
    ['half-typed text', 'draft', (w) => w.host.press([NOW - 2 * MIN, 'text'])],
    // An Enter that only picked from a menu leaves the text. Claude Code then writes a prompt line of its own.
    ['a menu pick in the turn, then a background task that ended', 'draft', (w) => {
      w.host.press([NOW - 7 * MIN, 'text'], [NOW - 6 * MIN, 'enter'])
      w.hookLine(NOW - 5 * MIN + 1_000, 'UserPromptSubmit', { prompt: '<task-notification>\n<task-id>b1</task-id>' })
      w.hookLine(NOW - 2 * MIN, 'Stop')
    }],
    ['a menu pick after the turn, then a wake-up', 'draft', (w) => {
      w.host.press([NOW - 4.5 * MIN, 'text'], [NOW - 4 * MIN, 'enter'])
      w.hookLine(NOW - 3 * MIN, 'UserPromptSubmit', { prompt: 'check the build' })
      w.hookLine(NOW - 2 * MIN, 'Stop')
    }],
    ['nothing: a prompt that waited for the end of the turn', undefined, (w) => {
      w.host.press([NOW - 9 * MIN, 'text'], [NOW - 8 * MIN, 'enter'])
      w.hookLine(NOW - 5 * MIN + 1_000, 'UserPromptSubmit', { prompt: 'x' })
      w.hookLine(NOW - 2 * MIN, 'Stop')
    }],
  ]
  test('each reason', async () => {
    for (const [name, reason, change, over] of cases) {
      w = sendWorld()
      await w.rebuild()
      change?.(w)
      const answer = await createSendGate(w.deps())({ ...ASK, ...over }, { keys: w.host.keys, wordLeft: false })
      expect(answer.reason, name).toBe(reason)
      w.remove()
    }
  })

  test('a press right after a stop goes out when nothing can still run; Auto-continue waits a minute', async () => {
    type End = [name: string, press: SendBlock | undefined, end: (w: SendWorld) => void]
    const at = NOW - 10_000
    const sub = (w: SendWorld, name: string, ago: number, ended: boolean) => w.subagent(name, NOW - ago, ended)
    const agentEnd = (w: SendWorld, lists: Record<string, unknown>) => w.hookLine(at + 978, 'SubagentStop', { agent_id: 'a', agent_type: '', ...lists })
    const ends: End[] = [
      ['a stop that lists nothing', undefined, (w) => w.hookLine(at, 'Stop', NOTHING_LEFT)],
      ['a stop with no lists', 'busy', (w) => w.hookLine(at, 'Stop')],
      // The list says it all, also for an agent whose file has no end.
      ['a stop that lists nothing, with a quiet agent file', undefined, (w) => (sub(w, 'a', 20_000, false), w.hookLine(at, 'Stop', NOTHING_LEFT))],
      // Claude Code's own short agent ends about a second after the turn.
      ['a stop that lists nothing, then an agent end that lists nothing', undefined, (w) => (w.hookLine(at, 'Stop', NOTHING_LEFT), agentEnd(w, NOTHING_LEFT))],
      ['a stop that lists nothing, then an agent end with work left', 'busy', (w) => (w.hookLine(at, 'Stop', NOTHING_LEFT), agentEnd(w, { ...NOTHING_LEFT, background_tasks: [{ id: 'x' }] }))],
      ['a stop that lists nothing, then an agent end with no lists', 'busy', (w) => (w.hookLine(at, 'Stop', NOTHING_LEFT), agentEnd(w, {}))],
      ['Esc, then the end of the agent it stopped', undefined, (w) => (sub(w, 'a', 20_000, false), w.hookLine(at, 'Interrupt'), agentEnd(w, NOTHING_LEFT))],
      ['Esc, then an agent end with another one left', 'busy', (w) => (w.hookLine(at, 'Interrupt'), agentEnd(w, { ...NOTHING_LEFT, background_tasks: [{ id: 'x' }] }))],
      // The turn has ended, so a press goes out. Auto-continue: see below.
      ['a stop with only a background command left', undefined, (w) => w.hookLine(at, 'Stop', { ...NOTHING_LEFT, background_tasks: [SHELL] })],
      ['a stop with a background command and a wake-up left', 'busy', (w) => w.hookLine(at, 'Stop', { background_tasks: [SHELL], session_crons: [{ id: 'c' }] })],
      ['Esc', undefined, (w) => w.hookLine(at, 'Interrupt')],
      ['an API error', undefined, (w) => w.hookLine(at, 'StopFailure')],
      ['Esc, with agents that ended', undefined, (w) => (sub(w, 'a', 20_000, true), sub(w, 'nested/b', 20_000, true), w.hookLine(at, 'Interrupt'))],
      ['Esc, with an agent left dead long ago', undefined, (w) => (sub(w, 'a', 61 * MIN, false), w.hookLine(at, 'Interrupt'))],
      // Not a pod agent, and not on the Board. It is quiet for longer than a minute, as in a long test.
      ['Esc, with an agent that may be at work', 'busy', (w) => (sub(w, 'a', 5 * MIN, false), w.hookLine(at, 'Interrupt'))],
      ['an API error, with a nested agent that may be at work', 'busy', (w) => (sub(w, 'nested/b', 5 * MIN, false), w.hookLine(at, 'StopFailure'))],
      ['Esc, just after an agent started', 'busy', (w) => (w.hookLine(at - 1_000, 'PreToolUse', { tool_name: 'Agent' }), w.hookLine(at, 'Interrupt'))],
      ['Esc, with an agent that only the hook file knows', 'busy', (w) => (w.hookLine(at - 1_000, 'PreToolUse', { tool_name: 'Read', agent_id: 'x' }), w.hookLine(at, 'Interrupt'))],
    ]
    for (const [name, press, end] of ends) {
      w = sendWorld()
      w.hookLine(NOW - 4 * MIN, 'Stop', NOTHING_LEFT)
      w.hookLine(NOW - 20_000, 'UserPromptSubmit', { prompt: 'x' })
      end(w)
      w.transcript(at)
      await w.rebuild()
      const gate = createSendGate(w.deps())
      // The look before the word, and the last one before Enter.
      for (const box of [{ keys: [], wordLeft: false }, undefined]) {
        expect((await gate(ASK, box)).reason, name).toBe(press)
        expect((await gate({ ...ASK, auto: true }, box)).reason, `auto: ${name}`).toBe('busy')
      }
      w.remove()
    }
  })

  test('Auto-continue sends nothing while a background command may run, however long it is quiet', async () => {
    const left = { ...NOTHING_LEFT, background_tasks: [SHELL] }
    const at = NOW - 4 * MIN
    type Case = [name: string, auto: SendBlock | undefined, lines: (w: SendWorld) => void]
    const launch = (w: SendWorld) => w.hookLine(at, 'PreToolUse', { tool_name: 'Bash', tool_input: { command: 'serve', run_in_background: true } })
    const cleared = (w: SendWorld) => {
      w.hookLine(at + 3_000, 'SessionStart', { source: 'clear', session_id: S2 })
      w.hookLine(at + 4_000, 'UserPromptSubmit', { prompt: '/pod:code alpha', session_id: S2 })
      w.hookLine(at + 5_000, 'Stop', { ...NOTHING_LEFT, session_id: S2 })
      w.transcript(at + 5_000, S2)
    }
    const cases: Case[] = [
      ['listed', 'busy', (w) => w.hookLine(at, 'Stop', left)],
      ['listed, then a cut stop', 'busy', (w) => (w.hookLine(at, 'Stop', left), w.hookLine(at + 1_000, 'UserPromptSubmit', { prompt: 'x' }), w.hookLine(at + 2_000, 'Stop'))],
      ['listed, then an Esc and a /clear', 'busy', (w) => (w.hookLine(at, 'Stop', left), w.hookLine(at + 1_000, 'Interrupt'), cleared(w))],
      ['started, then an Esc and a /clear', 'busy', (w) => (launch(w), w.hookLine(at + 1_000, 'Interrupt'), cleared(w))],
      ['started, then an API error and a /clear', 'busy', (w) => (launch(w), w.hookLine(at + 1_000, 'StopFailure'), cleared(w))],
      ['ended', undefined, (w) => (w.hookLine(at, 'Stop', left), w.hookLine(at + 1_000, 'UserPromptSubmit', { prompt: '<task-notification>\n<task-id>b1</task-id>' }), w.hookLine(at + 2_000, 'Stop', NOTHING_LEFT))],
    ]
    for (const [name, auto, lines] of cases) {
      w = sendWorld()
      w.records[0]!.plans = [{ slug: 'alpha', at: 1 }]
      lines(w)
      w.transcript(at)
      await w.rebuild()
      const gate = createSendGate(w.deps())
      for (const box of [{ keys: [], wordLeft: false }, undefined]) {
        expect((await gate({ ...ASK, auto: true }, box)).reason, `auto: ${name}`).toBe(auto)
        expect((await gate(ASK, box)).reason, name).toBeUndefined()
      }
      w.remove()
    }
  })

  test('after a /clear, the old conversation is judged by its own end', async () => {
    const reason = async (oldEnd: Record<string, unknown>) => {
      w = sendWorld()
      w.hookLine(NOW - 50_000, 'UserPromptSubmit', { prompt: 'x' })
      w.hookLine(NOW - 40_000, 'Stop', oldEnd)
      w.transcript(NOW - 40_000)
      w.hookLine(NOW - 30_000, 'SessionStart', { source: 'clear', session_id: S2 })
      w.hookLine(NOW - 20_000, 'UserPromptSubmit', { prompt: '/pod:code alpha', session_id: S2 })
      w.hookLine(NOW - 10_000, 'Stop', { ...NOTHING_LEFT, session_id: S2 })
      w.transcript(NOW - 10_000, S2)
      await w.rebuild()
      const answer = await createSendGate(w.deps())(ASK)
      w.remove()
      return answer.reason
    }
    expect(await reason(NOTHING_LEFT)).toBeUndefined()
    expect(await reason({ ...NOTHING_LEFT, background_tasks: [{ id: 'x' }] })).toBe('busy')
  })

  test('the first reason wins', async () => {
    w = sendWorld()
    await w.rebuild()
    const gate = createSendGate(w.deps())
    const reason = async () => (await gate({ ...ASK, auto: true }, { keys: w.host.keys, wordLeft: false })).reason
    const at = NOW - 10_000
    w.host.press([at, 'text'])
    expect(await reason()).toBe('draft')
    w.board.repos[0]!.prs = []
    expect(await reason()).toBe('changed')
    w.transcript(NOW)
    expect(await reason()).toBe('busy')
    w.hookLine(at, 'PermissionRequest')
    expect(await reason()).toBe('asks')
    w.records[0]!.state = 'stopped'
    expect(await reason()).toBe('closed')
  })

  test('Auto-continue waits 30 s after your last key, and leaves an interrupt, an error, and a /resume to you', async () => {
    w = sendWorld()
    // Enter for a prompt 29 s ago leaves no draft.
    w.hookLine(NOW - 28_000, 'UserPromptSubmit', { prompt: 'x' })
    w.hookLine(NOW - 27_000, 'Stop')
    w.host.press([NOW - 29_000, 'enter'])
    await w.rebuild()
    const gate = createSendGate(w.deps())
    const box = () => ({ keys: w.host.keys, wordLeft: false })
    w.clock.now = NOW + 40_000
    expect(await gate({ ...ASK, auto: true }, box())).toEqual({ prompts: 2 })
    w.host.press([NOW + 11_000, 'enter'])
    w.hookLine(NOW + 11_001, 'SessionStart', { source: 'compact' })
    expect((await gate({ ...ASK, auto: true }, box())).reason).toBe('typing')
    expect((await gate(ASK, box())).reason).toBeUndefined()

    for (const [event, payload] of [['Interrupt', {}], ['StopFailure', {}], ['SessionStart', { source: 'resume' }]] as const) {
      w.remove()
      w = sendWorld()
      await w.rebuild()
      w.hookLine(NOW - 3 * MIN, 'UserPromptSubmit', { prompt: 'x' })
      w.hookLine(NOW - 2 * MIN, event, payload)
      const fresh = createSendGate(w.deps())
      expect((await fresh({ ...ASK, auto: true }, box())).reason, event).toBe('changed')
      expect((await fresh(ASK, box())).reason, event).toBeUndefined()
    }
  })

  test('a session with no prompt yet has no transcript to wait for; after a /clear the old one counts', async () => {
    w = sendWorld({ autopilot: true })
    w.records[0]!.plans = [{ slug: 'alpha', at: 1 }]
    const at = NOW - 2 * MIN
    w.hookLine(at, 'SessionStart', { source: 'clear', session_id: S2 })
    await w.rebuild()
    const ask: SendAsk = { ...ASK, word: 'autopilot', key: `limit:${M}:${at}` }
    expect((await createSendGate(w.deps())(ask)).reason).toBeUndefined()
    w.transcript(NOW - 5_000)
    expect((await createSendGate(w.deps())(ask)).reason).toBe('busy')
  })
})

describe('half-typed text', () => {
  type K = [at: number, kind: Key['kind']]
  type Hook = { starts?: number[]; prompts?: number[]; interrupts?: number[]; questions?: HookState['questions'] }
  const draft = (keys: K[], { starts = [], prompts = [], interrupts = [], questions = [] }: Hook = {}) =>
    hasDraft(keys.map(([at, kind]) => ({ at, kind })), {
      events: [...[1_000, ...starts].map((at) => ({ at, event: 'SessionStart', session: S })), ...interrupts.map((at) => ({ at, event: 'Interrupt', session: S }))],
      prompts: prompts.map((at) => ({ at, session: S, enterFrom: 0 })),
      questions,
    })
  const T = 100_000

  test('text with no Enter, or with an Enter that sent nothing, is a draft', () => {
    expect(draft([])).toBe(false)
    for (const kind of ['text', 'digit', 'enter', 'esc'] as const) expect(draft([[T, kind]]), kind).toBe(true)
    expect(draft([[T, 'text'], [T + 1, 'enter']])).toBe(true)
    // An Enter before the line of another prompt says nothing of the text after it.
    expect(draft([[T, 'text'], [T + 9, 'enter'], [T + 20, 'text']], { prompts: [T + 10] })).toBe(true)
    // Nothing is known of a file with no start.
    expect(hasDraft([{ at: T, kind: 'text' }], { events: [], prompts: [], questions: [] })).toBe(true)
  })

  test('a sent prompt, a /clear, and keys for the trust prompt leave none', () => {
    expect(draft([[T, 'text'], [T + 1, 'enter']], { prompts: [T + 5] })).toBe(false)
    expect(draft([[T, 'text'], [T + 1, 'enter']], { starts: [T + 5] })).toBe(false)
    // The trust prompt takes a digit, or arrows and an Enter.
    expect(draft([[500, 'digit']])).toBe(false)
    expect(draft([[500, 'text'], [600, 'enter']])).toBe(false)
  })

  test('text typed while a session starts or resumes stays a draft', () => {
    for (const keys of [
      [[999, 'text']],
      [[500, 'digit'], [999, 'text']],
      [[500, 'text'], [600, 'enter'], [999, 'text']],
      [[500, 'digit'], [900, 'digit']],
    ] as K[][]) expect(draft(keys), JSON.stringify(keys)).toBe(true)
  })

  test('text typed after a queued prompt stays a draft when that prompt goes out', () => {
    expect(draft([[T, 'text'], [T + 1, 'enter'], [T + 5_000, 'text']], { prompts: [T + 60_000] })).toBe(true)
    // An Enter that answered a question between them sent nothing from the box.
    const questions = [{ from: T + 10_000, to: T + 15_000 }]
    expect(draft([[T, 'text'], [T + 1, 'enter'], [T + 5_000, 'text'], [T + 12_000, 'enter']], { prompts: [T + 60_000], questions })).toBe(true)
  })

  test('an answered question leaves none, but text beside it stays', () => {
    const questions = [{ from: T, to: T + 20_000 }]
    expect(draft([[T + 3_000, 'digit']], { questions })).toBe(false)
    expect(draft([[T + 3_000, 'text'], [T + 4_000, 'enter']], { questions })).toBe(false)
    expect(draft([[T + 3_000, 'text'], [T + 4_000, 'digit'], [T + 5_000, 'enter']], { questions })).toBe(false)
    // Text before the question, or begun in the second before it, was for the box.
    expect(draft([[T - 5_000, 'text'], [T + 4_000, 'enter']], { questions })).toBe(true)
    expect(draft([[T + 500, 'text'], [T + 4_000, 'enter']], { questions })).toBe(true)
    // After the answer: a second digit, or text.
    expect(draft([[T + 3_000, 'digit'], [T + 3_500, 'digit']], { questions })).toBe(true)
    expect(draft([[T + 4_000, 'enter'], [T + 5_000, 'text']], { questions })).toBe(true)
    expect(draft([[T + 21_000, 'digit']], { questions })).toBe(true)
  })

  test('Esc in a turn leaves none; text beside it stays', () => {
    expect(draft([[T, 'esc']], { interrupts: [T + 5] })).toBe(false)
    expect(draft([[T, 'text'], [T + 1, 'esc']], { interrupts: [T + 5] })).toBe(true)
    expect(draft([[T + 9, 'esc']], { interrupts: [T + 5] })).toBe(true)
  })
})
