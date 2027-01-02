import { createHash } from 'node:crypto'
import { describe, expect, test } from 'vitest'
import * as hookState from './hook-state.ts'

const { readHookState } = hookState

const row = (at: number, payload: Record<string, unknown> | null) => JSON.stringify({ v: 1, at, payload })
const text = (...rows: string[]) => rows.join('\n') + '\n'
const start = (at: number, session: string, source: string) => row(at, { hook_event_name: 'SessionStart', session_id: session, source })

// The shapes that Claude Code 2.1.358 sends in "what is left", recorded from real sessions. The values are made up.
const SHELL = { id: 'b1', type: 'shell', status: 'running', description: 'serve the page', command: 'serve' }
const AGENT = { id: 'a1', type: 'subagent', status: 'running', description: 'build it', agent_type: 'pod:engineer' }
const WAKE_UP = { id: 'c1', schedule: '5 0 1 1 *', recurring: false, prompt: 'hello', next_fire_at: 2_000_000 }

describe('readHookState', () => {
  test('the live session follows SessionStart', () => {
    // Spike check 9: start A, /clear gives B, /resume A gives A again with cause resume.
    const state = readHookState(text(start(1000, 'A', 'startup'), start(10_000, 'B', 'clear'), start(20_000, 'A', 'resume')))
    expect(state.live).toEqual({ session: 'A', cause: 'resume', at: 20_000 })
    expect(state.events.map((e) => [e.event, e.session, e.source])).toEqual([
      ['SessionStart', 'A', 'startup'],
      ['SessionStart', 'B', 'clear'],
      ['SessionStart', 'A', 'resume'],
    ])
    // Other events never change the live session.
    const more = readHookState(text(start(1000, 'A', 'startup'), row(2000, { hook_event_name: 'Stop', session_id: 'Z' })))
    expect(more.live).toEqual({ session: 'A', cause: 'startup', at: 1000 })
  })

  test('duplicate events', () => {
    const stop = (at: number) => row(at, { hook_event_name: 'Stop', session_id: 'A' })
    expect(readHookState(text(stop(1000), stop(2500))).events).toHaveLength(1)
    expect(readHookState(text(stop(1000), stop(4000))).events).toHaveLength(2)
    // The kept event is the first one.
    expect(readHookState(text(stop(1000), stop(2500))).events[0]!.at).toBe(1000)
    // A different name, session, source, notification type, or tool never merges.
    const merged = readHookState(
      text(
        row(1000, { hook_event_name: 'Stop', session_id: 'A' }),
        row(1100, { hook_event_name: 'SubagentStop', session_id: 'A' }),
        row(1200, { hook_event_name: 'Stop', session_id: 'B' }),
        row(1300, { hook_event_name: 'SessionStart', session_id: 'A', source: 'startup' }),
        row(1400, { hook_event_name: 'SessionStart', session_id: 'A', source: 'resume' }),
        row(1500, { hook_event_name: 'Notification', session_id: 'A', notification_type: 'permission_prompt' }),
        row(1600, { hook_event_name: 'Notification', session_id: 'A', notification_type: 'idle_prompt' }),
        row(1700, { hook_event_name: 'PreToolUse', session_id: 'A', tool_name: 'Bash' }),
        row(1800, { hook_event_name: 'PreToolUse', session_id: 'A', tool_name: 'Read' }),
      ),
    )
    expect(merged.events).toHaveLength(9)
    expect(merged.events.find((e) => e.kind === 'idle_prompt')).toMatchObject({ event: 'Notification', kind: 'idle_prompt' })
    expect(merged.events.find((e) => e.tool === 'Read')).toMatchObject({ event: 'PreToolUse', tool: 'Read' })
  })

  test('bad and cut lines', () => {
    expect(readHookState('')).toEqual({ events: [], prompts: [], questions: [] })
    expect(readHookState('\n\n')).toEqual({ events: [], prompts: [], questions: [] })
    const good = start(1000, 'A', 'startup')
    const half = row(5000, { hook_event_name: 'Stop', session_id: 'A' }).slice(0, 30)
    const state = readHookState(
      text(good, 'not json', '[1,2]', 'null', JSON.stringify({ v: 1, payload: { hook_event_name: 'Stop' } }), row(1500, null)) + half,
    )
    expect(state.events).toHaveLength(1)
    expect(state.live).toEqual({ session: 'A', cause: 'startup', at: 1000 })
    // A cut line keeps its event and session.
    const cut = readHookState(text(JSON.stringify({ v: 1, at: 3000, cut: true, event: 'PreToolUse', session: 'A' })))
    expect(cut.events).toEqual([{ at: 3000, event: 'PreToolUse', session: 'A', cut: true }])
    expect(cut.live).toBeUndefined()
  })

  test('no prompt text', () => {
    const prompt = 'my secret prompt text'
    const state = readHookState(text(row(1000, { hook_event_name: 'UserPromptSubmit', session_id: 'A', prompt })))
    expect(state.events[0]!.promptHash).toBe(createHash('sha256').update(prompt).digest('hex'))
    expect(JSON.stringify(state)).not.toContain('secret')
    expect(Object.keys(state.events[0]!)).not.toContain('prompt')
    // Of a pod command, a plan file, and a question, only the slugs leave: no other word, path, or tool input.
    const more = JSON.stringify(
      readHookState(
        text(
          row(1, { hook_event_name: 'SessionStart', session_id: 'A', source: 'startup', cwd: '/home/secret/repo' }),
          row(2, { hook_event_name: 'UserPromptSubmit', session_id: 'A', prompt: '/pod:code my-plan secret words' }),
          row(3, { hook_event_name: 'PreToolUse', session_id: 'A', tool_name: 'Write', tool_input: { file_path: '/home/secret/repo/pod-docs/plans/tags.md', content: 'secret' } }),
          row(4, { hook_event_name: 'PreToolUse', session_id: 'A', tool_name: 'AskUserQuestion', tool_input: { questions: ['secret?'] } }),
          row(5, { hook_event_name: 'Stop', session_id: 'A', last_assistant_message: 'secret', background_tasks: [{ command: 'secret' }], session_crons: [{ prompt: 'secret' }] }),
        ),
      ),
    )
    expect(more).toContain('my-plan')
    expect(more).toContain('tags')
    expect(more).not.toContain('secret')
  })
})

test('how a session rests once its turn ended', () => {
  const S = 1000
  const ev = (at: number, name: string, more: Record<string, unknown> = {}, session = 'A') => row(at * S, { hook_event_name: name, session_id: session, ...more })
  const none = { background_tasks: [], session_crons: [] }
  const rests = (...rows: string[]) => readHookState(text(start(0, 'A', 'startup'), ev(1, 'UserPromptSubmit', { prompt: 'x' }), ...rows)).rests
  const listed = { A: { why: 'listed' } }
  const unlisted = { A: { why: 'unlisted' } }

  expect(rests(ev(2, 'Stop', none), ev(62, 'Notification', { notification_type: 'idle_prompt' }), ev(70, 'SessionEnd'))).toEqual(listed)
  // Work is left, or the line has no list: a cut one, or one of an older Claude Code.
  for (const more of [{ ...none, background_tasks: [{ id: 'x' }] }, { ...none, session_crons: [{ id: 'x' }] }, {}, { background_tasks: [] }]) expect(rests(ev(2, 'Stop', more)), JSON.stringify(more)).toBeUndefined()
  expect(rests(JSON.stringify({ v: 1, at: 2 * S, cut: true, event: 'Stop', session: 'A' }))).toBeUndefined()
  // A background command alone: the turn rests, but not the terminal.
  const shells = { A: { why: 'shells' } }
  expect(rests(ev(2, 'Stop', { ...none, background_tasks: [SHELL] }))).toEqual(shells)
  for (const more of [{ ...none, background_tasks: [SHELL, AGENT] }, { background_tasks: [SHELL], session_crons: [WAKE_UP] }, { background_tasks: [SHELL] }]) expect(rests(ev(2, 'Stop', more)), JSON.stringify(more)).toBeUndefined()
  expect(rests(ev(2, 'Stop', none), ev(3, 'SubagentStop', { ...none, agent_id: 'y', background_tasks: [SHELL] }))).toEqual(shells)
  // Anything newer, of the main agent, of a subagent, or of a session that the line doesn't name.
  for (const later of [ev(3, 'UserPromptSubmit', { prompt: 'x' }), ev(3, 'PreToolUse', { tool_name: 'Read', agent_id: 'y' }), ev(3, 'SubagentStop', { agent_id: 'y' }), ev(3, 'SubagentStop', { ...none, agent_id: 'y', background_tasks: [{ id: 'x' }] }), ev(3, 'UserPromptSubmit', { prompt: 'x' }, '')]) expect(rests(ev(2, 'Stop', none), later)).toBeUndefined()
  // Claude Code runs short agents of its own after a turn. The lists on the line of one's end say that nothing else runs.
  const agentEnd = (at: number) => ev(at, 'SubagentStop', { ...none, agent_id: 'y', agent_type: '' })
  expect(rests(ev(2, 'Stop', none), agentEnd(3))).toEqual(listed)
  // Not in a turn that runs, nor for what comes after it.
  expect(rests(agentEnd(3))).toBeUndefined()
  for (const later of [ev(4, 'UserPromptSubmit', { prompt: 'x' }), ev(4, 'PreToolUse', { tool_name: 'Read', agent_id: 'z' })]) {
    expect(rests(ev(2, 'Stop', none), agentEnd(3), later)).toBeUndefined()
    expect(rests(ev(2, 'Stop', none), later, agentEnd(5))).toBeUndefined()
  }

  for (const end of ['Interrupt', 'StopFailure']) {
    expect(rests(ev(2, end))).toEqual(unlisted)
    // The list of an earlier turn says nothing for this one, unless it says that work was left.
    expect(rests(ev(2, 'Stop', none), ev(3, 'UserPromptSubmit', { prompt: 'x' }), ev(4, end))).toEqual(unlisted)
    expect(rests(ev(2, 'Stop', { ...none, background_tasks: [{ id: 'x' }] }), ev(3, 'UserPromptSubmit', { prompt: 'x' }), ev(4, end))).toBeUndefined()
    // A subagent that wrote and didn't stop, until the end of one lists nothing.
    const sub = [ev(2, 'PreToolUse', { tool_name: 'Agent' }), ev(3, 'PreToolUse', { tool_name: 'Read', agent_id: 'y' }), ev(4, end)]
    expect(rests(...sub)).toEqual({ A: { why: 'unlisted', agentAt: 3 * S, launchedAt: 2 * S } })
    for (const more of [{}, { ...none, background_tasks: [{ id: 'x' }] }]) expect(rests(...sub, ev(5, 'SubagentStop', { ...more, agent_id: 'y' }))).toBeUndefined()
    expect(rests(...sub, agentEnd(5))).toEqual(listed)
  }
  // After a /clear, each session stands on its own.
  expect(rests(ev(2, 'Stop', none), ev(3, 'SessionEnd'), start(4 * S, 'B', 'clear'), ev(5, 'UserPromptSubmit', { prompt: 'x' }, 'B'))).toEqual(listed)
})

test('the sessions whose background commands may still run', () => {
  const ev = (at: number, name: string, more: Record<string, unknown> = {}, session = 'A') => row(at, { hook_event_name: name, session_id: session, ...more })
  const lists = (...tasks: unknown[]) => ({ background_tasks: tasks, session_crons: [] })
  const commands = (...rows: string[]) => readHookState(text(start(0, 'A', 'startup'), ...rows)).commands
  const launch = ev(1, 'PreToolUse', { tool_name: 'Bash', tool_input: { command: 'serve', run_in_background: true } })
  const listed = ev(2, 'Stop', lists(SHELL))
  const note = (id: string, session = 'A') => ev(5, 'UserPromptSubmit', { prompt: `<task-notification>\n<task-id>${id}</task-id>\n<status>completed</status>` }, session)
  expect(commands(launch)).toEqual(['A'])
  expect(commands(listed)).toEqual(['A'])
  // What lists nothing doesn't end it, and neither does a /clear. The new conversation's own list says nothing of the old one's.
  const cut = JSON.stringify({ v: 1, at: 3, cut: true, event: 'Stop', session: 'A' })
  for (const end of [ev(3, 'Interrupt'), ev(3, 'StopFailure'), ev(3, 'Stop'), cut, start(3, 'B', 'clear') + '\n' + ev(4, 'Stop', lists(), 'B')]) {
    for (const from of [launch, listed]) expect(commands(from, end), end).toEqual(['A'])
  }
  // A newer list without it does, and so does Claude Code's own note about it, in either conversation.
  expect(commands(launch, ev(3, 'Stop', lists()))).toBeUndefined()
  expect(commands(listed, ev(3, 'SubagentStop', { ...lists(AGENT), agent_id: 'a1' }))).toBeUndefined()
  expect(commands(listed, note('b1'))).toBeUndefined()
  expect(commands(listed, start(3, 'B', 'clear'), note('b1', 'B'))).toBeUndefined()
  expect(commands(listed, note('b2'))).toEqual(['A'])
  // An agent is none, nor is a command that Claude waited for.
  expect(commands(ev(1, 'PreToolUse', { tool_name: 'Agent', tool_input: { run_in_background: true } }), ev(1, 'PreToolUse', { tool_name: 'Bash', tool_input: { command: 'x' } }), ev(2, 'Stop', lists(AGENT)))).toBeUndefined()
})

test('what the lines say of an agent, which may have written no end', () => {
  const ev = (at: number, name: string, more: Record<string, unknown> = {}, session = 'A') => row(at, { hook_event_name: name, session_id: session, ...more })
  const lists = (...tasks: unknown[]) => ({ background_tasks: tasks, session_crons: [] })
  const two = { ...AGENT, id: 'a2' }
  const LAST = 5000
  const work = (rows: string[], over: { id?: string; session?: string; lastAt?: number } = {}) => hookState.agentWork(readHookState(text(start(0, 'A', 'startup'), ...rows)), { id: 'a1', session: 'A', lastAt: LAST, ...over })
  const listed = ev(1000, 'Stop', lists(AGENT, two))
  // Recorded on a real stop of two agents: no SubagentStop came, only a note that says killed, then a Stop that lists nothing.
  const killed = (id: string, at: number) => ev(at, 'UserPromptSubmit', { prompt: `<task-notification>\n<task-id>${id}</task-id>\n<status>killed</status>\n<summary>secret</summary>` })
  expect(work([listed])).toBe('on')
  expect(work([listed, killed('a1', 5500)])).toBe('over')
  expect(work([listed, killed('a1', 5500)], { id: 'a2' })).toBe('on')
  // A list that leaves it out, also with another one at work.
  expect(work([listed, ev(6000, 'Stop', lists())])).toBe('over')
  expect(work([listed, ev(6000, 'Stop', lists(two, SHELL))])).toBe('over')
  expect(work([listed, ev(6000, 'SubagentStop', { ...lists(two), agent_id: 'a2' })])).toBe('over')
  // Never listed: only a turn's end with no agent left says it. One that is left can have agents of its own, which no list names.
  expect(work([ev(6000, 'Stop', lists(SHELL))])).toBe('over')
  for (const row of [ev(6000, 'Stop', lists(two)), ev(6000, 'SubagentStop', { ...lists(), agent_id: 'a2' }), ev(6000, 'Stop'), ev(6000, 'Interrupt'), ev(6000, 'Stop', lists(), 'B'), ev(6000, 'Stop', lists({ id: 'n', type: 'new' }))]) expect(work([row]), row).toBeUndefined()
  // It wrote again after that, so it was sent on.
  expect(work([listed, ev(6000, 'Stop', lists())], { lastAt: 60_000 })).toBeUndefined()
  expect(work([listed, ev(6000, 'Stop', lists()), ev(9000, 'PreToolUse', { tool_name: 'Read', agent_id: 'a1' })])).toBeUndefined()
  // At its own end, its line still lists it. Its transcript says how that stands.
  expect(work([listed, ev(6000, 'SubagentStop', { ...lists(AGENT), agent_id: 'a1' })])).toBeUndefined()
  // After a /clear, no list of its own conversation comes any more. A whole list of the new one that leaves it out proves nothing, so its last write counts.
  const next = (more: Record<string, unknown>) => [listed, start(5500, 'B', 'clear'), ev(6000, 'Stop', more, 'B')]
  expect(work(next(lists()))).toBeUndefined()
  expect(work(next(lists(two, SHELL)))).toBeUndefined()
  expect(work(next(lists(AGENT)))).toBe('on')
  for (const more of [{}, { background_tasks: [] }]) expect(work(next(more)), JSON.stringify(more)).toBe('on')
  // Esc, an error, and a cut line list nothing, so the last list counts.
  for (const end of [ev(6000, 'Interrupt'), ev(6000, 'StopFailure'), JSON.stringify({ v: 1, at: 6000, cut: true, event: 'Stop', session: 'A' })]) expect(work([listed, end]), end).toBe('on')
  expect(JSON.stringify(readHookState(text(listed, killed('a1', 5500))))).not.toContain('secret')
})

test('the newest continue whose turn ended by itself', () => {
  const ev = (at: number, name: string, more: Record<string, unknown> = {}, session = 'A') => row(at, { hook_event_name: name, session_id: session, ...more })
  const says = (at: number, prompt: string, session = 'A') => ev(at, 'UserPromptSubmit', { prompt }, session)
  const at = (...rows: string[]) => readHookState(text(start(0, 'A', 'startup'), ...rows)).continuedAt
  expect(at(says(1, 'continue'), ev(2, 'Stop'))).toBe(1)
  expect(at(says(1, 'Continue, please'), ev(2, 'Stop'), says(3, 'what is next?'), ev(4, 'Stop'))).toBe(1)
  // Still at work, cut off, with work left, in another session, or another word.
  expect(at(says(1, 'continue'))).toBeUndefined()
  expect(at(says(1, 'continue'), ev(2, 'Interrupt'), says(3, 'x'), ev(4, 'Stop'))).toBeUndefined()
  for (const task of [AGENT, SHELL]) expect(at(says(1, 'continue'), ev(2, 'Stop', { background_tasks: [task] })), task.type).toBeUndefined()
  expect(at(says(1, 'continue'), ev(2, 'Stop', {}, 'B'))).toBeUndefined()
  expect(at(says(1, 'do not continue'), ev(2, 'Stop'))).toBeUndefined()
})

test('the newest time that Claude stopped', () => {
  const ev = (at: number, name: string, more: Record<string, unknown> = {}) => row(at, { hook_event_name: name, session_id: 'A', ...more })
  const at = (...rows: string[]) => readHookState(text(start(1, 'A', 'startup'), ev(2, 'UserPromptSubmit', { prompt: 'secret' }), ...rows)).stoppedAt
  // A start stands still until a prompt comes.
  expect(at()).toBe(1)
  // A new turn doesn't take it back.
  for (const name of ['Stop', 'StopFailure', 'Interrupt']) expect(at(ev(3, name), ev(4, 'UserPromptSubmit', { prompt: 'why?' }), ev(5, 'PreToolUse', { tool_name: 'Bash' })), name).toBe(3)
  expect(at(ev(3, 'Stop', { background_tasks: [SHELL], session_crons: [] }))).toBe(3)
  // Work is left, a subagent ended, or a compact came in the middle: Claude goes on.
  for (const left of [{ background_tasks: [AGENT] }, { session_crons: [WAKE_UP] }]) expect(at(ev(3, 'Stop', left))).toBe(1)
  expect(at(ev(3, 'Stop', { agent_id: 'a1' }), ev(4, 'SubagentStop', { agent_id: 'a1' }), ev(5, 'SessionStart', { source: 'compact' }))).toBe(1)
})

test('prompts and questions', () => {
  const ev = (at: number, name: string, more: Record<string, unknown> = {}, session = 'A') => row(at, { hook_event_name: name, session_id: session, ...more })
  const says = (at: number, prompt: string, session = 'A') => ev(at, 'UserPromptSubmit', { prompt }, session)
  const cut = (at: number, event: string, more: Record<string, unknown> = {}) => JSON.stringify({ v: 1, at, cut: true, event, session: 'A', ...more })
  const hash = (prompt: string) => createHash('sha256').update(prompt).digest('hex')
  // Every prompt in time order, of any session, also two of the same within 2 s. A cut line has no hash.
  // Claude Code's own have a mark: they start with one of its tags.
  const own = ['<task-notification>\nsecret', '<agent-message from="secret">']
  const state = readHookState(text(says(3000, 'secret go'), says(1000, 'continue'), says(1500, 'continue'), says(5000, 'secret', 'B'), cut(4000, 'UserPromptSubmit'), says(6000, own[0]!), says(7000, own[1]!), says(8000, `see ${own[0]}`)))
  expect(state.prompts.map(({ enterFrom: _, ...p }) => p)).toEqual([
    { at: 1000, session: 'A', hash: hash('continue') },
    { at: 1500, session: 'A', hash: hash('continue') },
    { at: 3000, session: 'A', hash: hash('secret go') },
    { at: 4000, session: 'A' },
    { at: 5000, session: 'B', hash: hash('secret') },
    { at: 6000, session: 'A', hash: hash(own[0]!), byClaude: true },
    { at: 7000, session: 'A', hash: hash(own[1]!), byClaude: true },
    { at: 8000, session: 'A', hash: hash(`see ${own[0]}`) },
  ])
  // They count for the turn as any other.
  expect(readHookState(text(start(0, 'A', 'startup'), says(10, own[0]!))).turn).toEqual({ state: 'working', at: 10 })
  expect(JSON.stringify(state)).not.toContain('secret')

  // The Enter that sent a prompt came just before it, or in the turn that it waited for.
  const S = 1000
  const turns = [
    says(100 * S, 'x'), // At the box: 15 s back.
    says(200 * S, 'in the turn'),
    ev(300 * S, 'Stop'),
    says(301 * S, 'after the turn'),
    ev(310 * S, 'Stop', { background_tasks: [{ id: 'y' }] }),
    ev(800 * S, 'PreToolUse', { tool_name: 'Read', agent_id: 'y' }), // Work in the background is no turn.
    says(900 * S, 'a wake-up'),
  ]
  expect(readHookState(text(start(0, 'A', 'startup'), ...turns)).prompts.map((p) => p.enterFrom / S)).toEqual([85, 100, 100, 885])

  const questions = (...rows: string[]) => readHookState(text(start(0, 'A', 'startup'), ...rows)).questions
  const ask = ev(2000, 'PreToolUse', { tool_name: 'AskUserQuestion', tool_input: { questions: ['secret?'] } })
  const sub = ev(2500, 'PermissionRequest', { tool_name: 'Bash', agent_id: 'x' })
  const note = ev(3000, 'Notification', { notification_type: 'permission_prompt' })
  expect(questions(ask)).toEqual([{ from: 2000 }])
  // Its own agent's next line ends it. A note, or another agent's line, doesn't.
  expect(questions(ask, note, ev(3500, 'PreToolUse', { tool_name: 'Read', agent_id: 'y' }))).toEqual([{ from: 2000 }])
  expect(questions(ask, note, ev(4000, 'PreToolUse', { tool_name: 'Read' }))).toEqual([{ from: 2000, to: 4000 }])
  expect(questions(ask, sub, ev(4000, 'PreToolUse', { tool_name: 'Read' }), cut(5000, 'PreToolUse', { agent: 'x', tool: 'Write' }))).toEqual([{ from: 2000, to: 4000 }, { from: 2500, to: 5000 }])
  // The turn's end, a close, and a new session end them all; a stop with that agent still at work doesn't.
  for (const end of [ev(4000, 'Stop'), ev(4000, 'Interrupt'), ev(4000, 'StopFailure'), ev(4000, 'SessionEnd'), start(4000, 'B', 'clear')]) {
    expect(questions(sub, end), end).toEqual([{ from: 2500, to: 4000 }])
  }
  expect(questions(sub, ev(4000, 'Stop', { background_tasks: [{ id: 'x' }] }))).toEqual([{ from: 2500 }])
  // One question right after another is two.
  expect(questions(ask, ev(2010, 'PermissionRequest', { tool_name: 'AskUserQuestion' }))).toEqual([{ from: 2000, to: 2010 }, { from: 2010 }])
})

describe('the turn', () => {
  type P = Record<string, unknown>
  const ev = (at: number, name: string, more: P = {}) => row(at, { hook_event_name: name, session_id: 'A', ...more })
  const tool = (at: number, name: string, more: P = {}) => ev(at, 'PreToolUse', { tool_name: name, ...more })
  const stop = (at: number, tasks: unknown[] = [], crons: unknown[] = []) => ev(at, 'Stop', { background_tasks: tasks, session_crons: crons })
  /** The turn after a start, a prompt at 1000, and these lines. */
  const turn = (...rows: string[]) => readHookState(text(start(0, 'A', 'startup'), ev(1000, 'UserPromptSubmit'), ...rows)).turn

  test('how the turn ended', () => {
    expect(readHookState('').turn).toBeUndefined()
    // Claude waits at an empty prompt.
    for (const source of ['startup', 'resume', 'clear'] as const) {
      expect(readHookState(text(start(5, 'A', source))).turn).toEqual({ state: 'ended', why: 'done', at: 5, atStart: source })
    }
    // A start with a source the app doesn't know, or none, reads as a new session. It stays one until a prompt or a tool comes.
    expect(readHookState(text(start(5, 'A', 'other'), ev(9, 'StopFailure'))).turn).toEqual({ state: 'ended', why: 'error', at: 9, atStart: 'startup' })
    // Resume of the same session after a stop: the stop keeps its time.
    expect(turn(stop(2000), start(5000, 'A', 'resume'))).toEqual({ state: 'ended', why: 'done', at: 2000, atStart: 'resume' })
    expect(turn()).toEqual({ state: 'working', at: 1000 })
    expect(turn(stop(2000))).toEqual({ state: 'ended', why: 'done', at: 2000 })
    // Work or a wake-up left: it goes on by itself, until a newer stop has none.
    expect(turn(stop(2000, [{ id: 't' }]))).toEqual({ state: 'working', at: 2000 })
    expect(turn(stop(2000, [], [{ id: 'c' }]))).toEqual({ state: 'working', at: 2000 })
    expect(turn(stop(2000, [{ id: 't' }]), stop(9000))).toEqual({ state: 'ended', why: 'done', at: 9000 })
    // A background command is no work: the turn ended, with their number. Beside an agent, a wake-up, or a type that the app doesn't know, the work decides.
    const left = (shells: number, at = 2000) => ({ state: 'ended', why: 'done', at, shells })
    expect(turn(stop(2000, [SHELL]))).toEqual(left(1))
    expect(turn(stop(2000, [SHELL, { ...SHELL, id: 'b2' }]))).toEqual(left(2))
    for (const [tasks, crons] of [[[AGENT], []], [[SHELL, AGENT], []], [[], [WAKE_UP]], [[SHELL], [WAKE_UP]], [[SHELL, { ...SHELL, type: 'new' }], []], [['x'], []]]) {
      expect(turn(stop(2000, tasks, crons)), JSON.stringify([tasks, crons])).toEqual({ state: 'working', at: 2000 })
    }
    // A newer list has the newer number, and it is still the same stop. A line with no list says nothing of them.
    const agentEnd = (tasks?: unknown[]) => ev(3000, 'SubagentStop', { agent_id: 'x', ...(tasks ? { background_tasks: tasks, session_crons: [] } : {}) })
    expect(turn(stop(2000, [SHELL, { ...SHELL, id: 'b2' }]), agentEnd([SHELL]))).toEqual(left(1))
    expect(turn(stop(2000, [SHELL]), agentEnd([]))).toEqual({ state: 'ended', why: 'done', at: 2000 })
    expect(turn(stop(2000, [SHELL]), agentEnd())).toEqual(left(1))
    // A new prompt, Esc, an error, a cut line, and a resume: nothing says that it still runs.
    expect(turn(stop(2000, [SHELL]), ev(3000, 'UserPromptSubmit'))).toEqual({ state: 'working', at: 3000 })
    for (const end of [ev(4000, 'Interrupt'), ev(4000, 'StopFailure'), ev(4000, 'Stop'), JSON.stringify({ v: 1, at: 4000, cut: true, event: 'Stop', session: 'A' }), start(4000, 'A', 'resume')]) {
      expect(turn(stop(2000, [SHELL]), ev(3000, 'UserPromptSubmit'), end), end).not.toHaveProperty('shells')
    }
    expect(turn(ev(2000, 'StopFailure', { error: 'rate_limit' }))).toEqual({ state: 'ended', why: 'error', at: 2000 })
    expect(turn(ev(2000, 'Interrupt', { source: 'user' }))).toEqual({ state: 'ended', why: 'interrupted', at: 2000 })
    // A cut stop, or one with neither list, is done.
    expect(turn(JSON.stringify({ v: 1, at: 2000, cut: true, event: 'Stop', session: 'A' }))).toEqual({ state: 'ended', why: 'done', at: 2000 })
    expect(turn(ev(2000, 'Stop'))).toEqual({ state: 'ended', why: 'done', at: 2000 })
    // Two stops within 2 s: the newer one counts, both ways.
    expect(turn(stop(2000, [{ id: 't' }]), stop(3000))).toEqual({ state: 'ended', why: 'done', at: 3000 })
    expect(turn(stop(2000), stop(3000, [{ id: 't' }]))).toEqual({ state: 'working', at: 3000 })
    // Lines out of order: the time decides, then the place in the file.
    expect(turn(stop(3000), tool(2000, 'Bash'))).toEqual({ state: 'ended', why: 'done', at: 3000 })
    expect(turn(tool(3000, 'Bash'), stop(3000))).toEqual({ state: 'ended', why: 'done', at: 3000 })
    // Once the turn ended, a late line moves nothing: it is the same stop. The same end again doesn't either.
    const ends = [['done', stop(2000)], ['error', ev(2000, 'StopFailure')], ['interrupted', ev(2000, 'Interrupt')]] as const
    const late = [ev(3000, 'SubagentStop', { agent_id: 'x' }), ev(3000, 'Notification', { notification_type: 'other' }), ev(3000, 'SessionEnd')]
    for (const [why, end] of ends) {
      for (const line of [...late, end.replace('2000', '3000')]) expect(turn(end, line), `${why}: ${line}`).toEqual({ state: 'ended', why, at: 2000 })
      // What starts a new state does: a prompt, a question, another end, and a tool line, also of a subagent that still works.
      expect(turn(end, late[0]!, ev(4000, 'UserPromptSubmit'))).toEqual({ state: 'working', at: 4000 })
      expect(turn(end, tool(4000, 'Read', { agent_id: 'x' }))).toEqual({ state: 'working', at: 4000 })
      expect(turn(end, ev(4000, 'PermissionRequest', { agent_id: 'x' }))).toEqual({ state: 'asks', at: 4000, agents: ['x'] })
      const [other, next] = why === 'error' ? (['interrupted', 'Interrupt'] as const) : (['error', 'StopFailure'] as const)
      expect(turn(end, ev(4000, next))).toEqual({ state: 'ended', why: other, at: 4000 })
    }
    // While it works, any line is activity.
    expect(turn(stop(2000, [{ id: 'x' }]), late[0]!)).toEqual({ state: 'working', at: 3000 })
    // A close in the middle of a turn keeps that turn's own time.
    expect(turn(stop(2000), ev(3000, 'UserPromptSubmit'), ev(4000, 'SessionEnd'))).toEqual({ state: 'working', at: 3000 })
    expect(turn(stop(2000), ev(62_000, 'Notification', { notification_type: 'idle_prompt' }))).toEqual({ state: 'ended', why: 'done', at: 2000 })
    // A compact in the middle of a turn, and a subagent's own API error, end nothing.
    expect(turn(start(2000, 'A', 'compact'))).toEqual({ state: 'working', at: 2000 })
    expect(turn(ev(2000, 'StopFailure', { agent_id: 'x' }))).toEqual({ state: 'working', at: 2000 })
    // After /clear, only the new session's lines count.
    expect(turn(start(2000, 'B', 'clear'), tool(3000, 'Bash'))).toEqual({ state: 'ended', why: 'done', at: 2000, atStart: 'clear' })
  })

  test('an open question', () => {
    const secret = { tool_input: { command: 'secret', questions: ['secret?'], plan: 'secret' } }
    const asks = [
      ['permission', ev(2000, 'PermissionRequest', { tool_name: 'Bash', ...secret })],
      ['question', tool(2000, 'AskUserQuestion', secret)],
      ['plan', tool(2000, 'ExitPlanMode', secret)],
    ] as const
    for (const [kind, ask] of asks) {
      // The whole turn: a fixed kind, and nothing from the tool's input.
      expect(turn(ask)).toEqual({ state: 'asks', at: 2000, kind })
      // Another agent at work, or the note about the prompt, doesn't answer it. The agent's own next line does.
      expect(turn(ask, tool(3000, 'Read', { agent_id: 'x' }), ev(4000, 'Notification', { notification_type: 'permission_prompt' }))).toEqual({ state: 'asks', at: 4000, kind })
      expect(turn(ask, tool(3000, 'Read'))).toEqual({ state: 'working', at: 3000 })
      expect(turn(ask, stop(3000))).toEqual({ state: 'ended', why: 'done', at: 3000 })
    }
    // A subagent's question: the main agent's next tool, or its stop with that agent left, keeps it open.
    const sub = ev(2000, 'PermissionRequest', { tool_name: 'Bash', agent_id: 'x' })
    expect(turn(sub, tool(3000, 'Read'))).toEqual({ state: 'asks', at: 3000, kind: 'permission', agents: ['x'] })
    expect(turn(sub, stop(3000, [{ id: 'x' }]))).toEqual({ state: 'asks', at: 3000, kind: 'permission', agents: ['x'] })
    // With only a command left, no agent is there to get an answer.
    expect(turn(sub, stop(3000, [SHELL]))).toEqual({ state: 'ended', why: 'done', at: 3000, shells: 1 })
    // A cut line says which agent it is from.
    expect(turn(sub, JSON.stringify({ v: 1, at: 3000, cut: true, event: 'PreToolUse', session: 'A', agent: 'x', tool: 'Write' }))).toEqual({ state: 'working', at: 3000 })
    expect(turn(sub, ev(3000, 'SubagentStop', { agent_id: 'x' }))).toEqual({ state: 'working', at: 3000 })
    expect(turn(sub, ev(3000, 'Interrupt'))).toEqual({ state: 'ended', why: 'interrupted', at: 3000 })
  })

  test('what an open question is for', () => {
    // The dialog of a question or a plan can raise a permission line too. Hooks run side by side, so either line can be first.
    for (const [name, kind] of [['AskUserQuestion', 'question'], ['ExitPlanMode', 'plan']] as const) {
      const request = (at: number) => ev(at, 'PermissionRequest', { tool_name: name })
      expect(turn(tool(2000, name), request(2010))).toEqual({ state: 'asks', at: 2010, kind })
      expect(turn(request(2000), tool(2010, name))).toEqual({ state: 'asks', at: 2010, kind })
    }
    // Several agents ask: the oldest that is still open. An answer to one leaves the other.
    const main = tool(2000, 'AskUserQuestion')
    const sub = ev(2500, 'PermissionRequest', { tool_name: 'Bash', agent_id: 'x' })
    expect(turn(main, sub)).toMatchObject({ state: 'asks', kind: 'question' })
    expect(turn(main, sub, tool(3000, 'Read'))).toEqual({ state: 'asks', at: 3000, kind: 'permission', agents: ['x'] })
    expect(turn(main, sub, tool(3000, 'Read', { agent_id: 'x' }))).toEqual({ state: 'asks', at: 3000, kind: 'question' })
    // A cut line names its tool. With none it can be a question as well as a permission, so it has no kind.
    const cut = (more: P) => JSON.stringify({ v: 1, at: 2000, cut: true, event: 'PermissionRequest', session: 'A', ...more })
    expect(turn(cut({ tool: 'Write' }))).toEqual({ state: 'asks', at: 2000, kind: 'permission' })
    expect(turn(cut({ tool: 'ExitPlanMode' }))).toEqual({ state: 'asks', at: 2000, kind: 'plan' })
    expect(turn(cut({}))).toEqual({ state: 'asks', at: 2000 })
  })

  test('which agent asks', () => {
    const request = (at: number, agent?: string) => ev(at, 'PermissionRequest', { tool_name: 'Bash', ...(agent === undefined ? {} : { agent_id: agent }) })
    const agents = (...rows: string[]) => {
      const t = turn(...rows)
      return t?.state === 'asks' ? t.agents : t?.state
    }
    // The main Claude's own question names nobody: the field is missing.
    expect(turn(request(2000))).not.toHaveProperty('agents')
    expect(agents(request(2000, 'a1'))).toEqual(['a1'])
    // Two agents, oldest first. The main Claude is not in the list.
    const two = [request(2000, 'b-2'), request(2100), request(2200, 'a_1')]
    expect(agents(...two)).toEqual(['b-2', 'a_1'])
    // Each one leaves with its question: at its own next line, at its end, or at the end of the turn.
    expect(agents(...two, tool(3000, 'Read', { agent_id: 'b-2' }))).toEqual(['a_1'])
    expect(agents(...two, ev(3000, 'SubagentStop', { agent_id: 'a_1' }))).toEqual(['b-2'])
    expect(agents(...two, tool(3000, 'Read', { agent_id: 'b-2' }), tool(3100, 'Read', { agent_id: 'a_1' }))).toEqual(undefined)
    expect(agents(...two, ev(3000, 'Interrupt'))).toBe('ended')
    // A cut line says which agent asks too.
    const cut = JSON.stringify({ v: 1, at: 2000, cut: true, event: 'PermissionRequest', session: 'A', agent: 'c3', tool: 'Write' })
    expect(agents(cut)).toEqual(['c3'])
    // Only an id of the known form is passed on. The turn still asks.
    for (const bad of ['../x', 'a b', 'x'.repeat(65)]) {
      expect(turn(request(2000, bad))).toEqual({ state: 'asks', at: 2000, kind: 'permission' })
      expect(agents(request(2000, bad), request(2100, 'x'.repeat(64)))).toEqual(['x'.repeat(64)])
    }
  })
})
