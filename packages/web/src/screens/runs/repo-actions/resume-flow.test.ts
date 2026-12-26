import { afterEach, describe, expect, it, vi } from 'vitest'
import { TROUBLE_TITLE, type Board, type ResumeSessionResult, type RunStep, type RunSummary, type SendBlock, type SendResult } from '@openaflow/model'
import { NEED_RELOAD, RESTARTED, UNREACHABLE, type ActionReply } from '../../../actions-client.ts'
import { RELOAD, TRY_AGAIN } from '../../../add-repo.ts'
import {
  BLOCK_WORDS,
  SEND_HOLD_MS,
  createStepFlow,
  createToggleFlow,
  reduceToggle,
  stepView,
  switchView,
  toggleView as rawToggleView,
  type Post,
  type RunTarget,
  type Sent,
  type StepState,
  type ToggleState,
} from './resume-flow.ts'
import { toggleText, warnToggle } from './AutoContinueSwitch.tsx'

const T: RunTarget = { repoId: 'r1', run: 'alpha' }
/** The view as the button builds it, with its real refusal words. */
const toggleView = (boardOn: boolean, s: ToggleState) => rawToggleView(boardOn, s, toggleText)

type Call = { path: string; body: object; resolve: (r: ActionReply<unknown>) => void }

/** A post that records each call and answers only when the test says so. */
function fakePost() {
  const calls: Call[] = []
  const post: Post = <T,>(path: string, body: object) =>
    new Promise<ActionReply<T>>((resolve) => calls.push({ path, body, resolve: resolve as (r: ActionReply<unknown>) => void }))
  return { calls, post }
}

const tick = () => new Promise((r) => setTimeout(r, 0))
const ok = <T,>(data: T): ActionReply<T> => ({ ok: true, data })
const fail = (status: number, message: string): ActionReply<never> => ({ ok: false, status, message })

const runOf = (over: Partial<RunSummary> = {}): RunSummary => ({ repoId: 'r1', repo: 'r', plan: 'alpha', where: 'one · wave 1/1', state: 'needs-you', ...over })
const boardOf = (autoContinue?: Board['autoContinue']): Board => ({ generatedAt: 0, gh: 'ok', repos: [], ...(autoContinue ? { autoContinue } : {}) })

describe('auto-continue switch', () => {
  it('switch state from the Board', () => {
    const on = boardOf([{ repoId: 'r1', run: 'alpha' }])
    expect(switchView(runOf(), on)).toEqual({ on: true })
    // A fix run takes its claim name as its run.
    expect(switchView(runOf({ plan: 'fix-scroll', fix: 'scroll' }), boardOf([{ repoId: 'r1', run: 'fix-scroll' }]))).toEqual({ on: true })
    // Off when the run isn't in the list: another run, another repo with the same plan, or an empty list.
    expect(switchView(runOf(), boardOf([{ repoId: 'r1', run: 'beta' }]))).toEqual({ on: false })
    expect(switchView(runOf(), boardOf([{ repoId: 'r2', run: 'alpha' }]))).toEqual({ on: false })
    expect(switchView(runOf(), boardOf([]))).toEqual({ on: false })
    // Off when the field is absent (all off), or before the first Board.
    expect(switchView(runOf(), boardOf())).toEqual({ on: false })
    expect(switchView(runOf(), undefined)).toEqual({ on: false })
    // None for a repo row, or with no run selected.
    expect(switchView(runOf({ plan: undefined, where: 'no active plan', state: 'idle' }), on)).toBeUndefined()
    expect(switchView(undefined, on)).toBeUndefined()
  })

  it('toggle posts and reverts on failure', async () => {
    const p = fakePost()
    const seen: ToggleState[] = []
    const flow = createToggleFlow(T, (s) => seen.push(s), p.post)
    expect(toggleView(false, flow.state())).toEqual({ on: false, disabled: false })

    // Press: posts the flipped value, shows it, and is off while the request runs.
    flow.board(false)
    flow.press()
    expect(p.calls).toHaveLength(1)
    expect(p.calls[0]).toMatchObject({ path: 'auto-continue', body: { repoId: 'r1', run: 'alpha', on: true } })
    expect(toggleView(false, flow.state())).toEqual({ on: true, disabled: true })
    // A second press while saving sends nothing.
    flow.press()
    expect(p.calls).toHaveLength(1)

    // It fails: back to the previous state, with the message.
    p.calls[0]!.resolve(fail(500, "Couldn't save the toggle."))
    await tick()
    expect(toggleView(false, flow.state())).toEqual({ on: false, disabled: false, error: TRY_AGAIN })
    expect(flow.state()).toMatchObject({ kind: 'error', on: false })

    // The action client's own failures read the same way.
    flow.press()
    p.calls[1]!.resolve(fail(0, UNREACHABLE))
    await tick()
    expect(toggleView(false, flow.state())).toEqual({ on: false, disabled: false, error: TRY_AGAIN })

    // Pressing again clears the message and sends again; this time it saves.
    flow.press()
    expect(toggleView(false, flow.state())).toEqual({ on: true, disabled: true })
    p.calls[2]!.resolve(ok({ on: true }))
    await tick()
    // The Board may lag the reply: the saved value shows until the Board agrees.
    expect(toggleView(false, flow.state())).toEqual({ on: true, disabled: false })
    flow.board(true)
    expect(flow.state().kind).toBe('idle')
    expect(toggleView(true, flow.state())).toEqual({ on: true, disabled: false })

    // Turning off posts on false.
    flow.press()
    expect(p.calls[3]).toMatchObject({ path: 'auto-continue', body: { repoId: 'r1', run: 'alpha', on: false } })
    // The Board already agrees when the reply lands (it was rebuilt before the response).
    flow.board(false)
    p.calls[3]!.resolve(ok({ on: false }))
    await tick()
    expect(flow.state().kind).toBe('idle')
    expect(toggleView(false, flow.state())).toEqual({ on: false, disabled: false })
    // Later the Board changes (another tab): the switch follows it.
    flow.board(true)
    expect(toggleView(true, flow.state()).on).toBe(true)
    expect(p.calls).toHaveLength(4)
    expect(seen.length).toBeGreaterThan(0)
  })

  it('a failure reverts to the Board even when it flipped', async () => {
    // Off, pressed on, fails while the Board stays off: the switch reads off.
    const p = fakePost()
    const flow = createToggleFlow(T, () => {}, p.post)
    flow.board(true)
    flow.press()
    expect(p.calls[0]!.body).toEqual({ repoId: 'r1', run: 'alpha', on: false })
    p.calls[0]!.resolve(fail(404, 'not a run'))
    await tick()
    expect(toggleView(true, flow.state())).toEqual({ on: true, disabled: false, error: 'This run is already gone' })
  })

  describe('a refused reply', () => {
    afterEach(() => vi.restoreAllMocks())

    /** Presses once, answers with `reply`, and returns what the button shows and what went to the console. */
    async function refuse(reply: ActionReply<never>) {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
      const p = fakePost()
      const flow = createToggleFlow(T, () => {}, p.post, { onRefused: warnToggle })
      flow.board(false)
      flow.press()
      p.calls[0]!.resolve(reply)
      await tick()
      // Each render reads the view again: the warning must not follow it.
      toggleView(false, flow.state())
      const view = toggleView(false, flow.state())
      return { error: view.error, warns: warn.mock.calls.map((c) => String(c[0])) }
    }

    it('shows the short, warm words for the route words it knows, with no warning', async () => {
      expect(await refuse(fail(403, RESTARTED))).toEqual({ error: RELOAD, warns: [] })
      expect(await refuse(fail(0, NEED_RELOAD))).toEqual({ error: RELOAD, warns: [] })
      expect(await refuse(fail(404, 'not a run'))).toEqual({ error: 'This run is already gone', warns: [] })
      expect(await refuse(fail(400, 'bad request'))).toEqual({ error: "Something's off. Please reload and try again", warns: [] })
    })

    it('shows the try-again words for any other word, and warns once with the raw word and status', async () => {
      for (const [status, word] of [
        [500, 'HTTP 500'],
        [0, UNREACHABLE],
        [409, 'some new word'],
      ] as const) {
        const { error, warns } = await refuse(fail(status, word))
        expect(error).toBe(TRY_AGAIN)
        expect(warns).toHaveLength(1)
        expect(warns[0]).toContain(word)
        expect(warns[0]).toContain(`HTTP ${status}`)
        vi.restoreAllMocks()
      }
    })

    it('a saved reply and a later Board warn nothing', async () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
      const p = fakePost()
      const flow = createToggleFlow(T, () => {}, p.post, { onRefused: warnToggle })
      flow.board(false)
      flow.press()
      p.calls[0]!.resolve(fail(500, 'HTTP 500'))
      await tick()
      flow.board(false)
      flow.board(true)
      flow.press()
      p.calls[1]!.resolve(ok({ on: false }))
      await tick()
      expect(warn).toHaveBeenCalledTimes(1)
    })
  })

  it('a reply for an older press is dropped', () => {
    // Not reachable through the switch (disabled while saving), but the reducer guards it.
    const saving: ToggleState = { kind: 'saving', seq: 2, on: true }
    expect(reduceToggle(saving, { type: 'reply', seq: 1, reply: fail(500, 'late'), boardOn: false })).toBe(saving)
    const saved: ToggleState = { kind: 'saved', seq: 2, on: true }
    expect(reduceToggle(saved, { type: 'reply', seq: 2, reply: fail(500, 'late'), boardOn: false })).toBe(saved)
  })

  it('never posts go or resume', async () => {
    const p = fakePost()
    const flow = createToggleFlow(T, () => {}, p.post)
    for (let i = 0; i < 4; i++) {
      flow.board(i % 2 === 0)
      flow.press()
      p.calls[i]!.resolve(ok({ on: i % 2 !== 0 }))
      await tick()
    }
    expect(p.calls.map((c) => c.path)).toEqual(['auto-continue', 'auto-continue', 'auto-continue', 'auto-continue'])
    for (const c of p.calls) expect(Object.keys(c.body).sort()).toEqual(['on', 'repoId', 'run'])
  })
})

describe('the step button', () => {
  const MARK = '6c1f0b1e-0b7a-4a53-9f0c-3a4f1f0a2b11'
  const send = (word: 'continue' | 'go' | 'autopilot', key = 'wave-merged:7'): RunStep => ({ kind: 'send', send: { word, key, marker: MARK } })
  const RESUME: RunStep = { kind: 'resume', marker: MARK, word: 'continue' }
  const sendResult = (over: Partial<SendResult> = {}): SendResult => ({ outcome: 'sent', logged: true, ...over })
  const resumed: ResumeSessionResult = { outcome: 'started', marker: 'next', logged: true }

  function setup(step: RunStep = send('continue')) {
    const p = fakePost()
    const sent: Sent[] = []
    const seen: StepState[] = []
    const flow = createStepFlow(T, (s) => seen.push(s), { post: p.post, onSent: (x) => sent.push(x), now: () => 42 })
    flow.board(step, 'needs-you')
    /** Presses `step` and answers. */
    const press = async (reply: ActionReply<unknown>, at = step) => {
      flow.press(at)
      p.calls.at(-1)!.resolve(reply)
      await tick()
      return stepView(flow.state(), at)
    }
    return { flow, calls: p.calls, sent, seen, press }
  }
  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('one post per press', async () => {
    for (const [step, path, body, label, busy] of [
      [send('continue'), 'send', { repoId: 'r1', run: 'alpha', word: 'continue', key: 'wave-merged:7' }, 'Continue', 'Sending…'],
      [send('go', 'not-started:alpha'), 'send', { repoId: 'r1', run: 'alpha', word: 'go', key: 'not-started:alpha' }, 'Go', 'Sending…'],
      [send('autopilot', `limit:${MARK}:5`), 'send', { repoId: 'r1', run: 'alpha', word: 'autopilot', key: `limit:${MARK}:5` }, 'Resume autopilot', 'Sending…'],
      [RESUME, 'resume-session', { repoId: 'r1', marker: MARK }, 'Resume', 'Resuming…'],
    ] as const) {
      const { flow, calls } = setup(step)
      expect(calls).toHaveLength(0)
      expect(stepView(flow.state(), step)).toEqual({ label, disabled: false })
      flow.press(step)
      // Presses while it runs, of any step, post nothing.
      flow.press(step)
      flow.press(RESUME)
      flow.press(send('go'))
      expect(calls.map((c) => ({ path: c.path, body: c.body }))).toEqual([{ path, body }])
      expect(stepView(flow.state(), step)).toEqual({ label: busy, disabled: true })
    }
  })

  it('stays off until the Board shows a new state or key, for 60 s at most', async () => {
    const step = send('continue')
    const { flow, calls, sent, press } = setup(step)
    expect(await press(ok(sendResult()))).toEqual({ label: 'Continue', disabled: true })
    expect(sent).toEqual([{ text: 'continue', at: 42, logged: true }])
    // The same Board again changes nothing, and neither does a press.
    flow.board(step, 'needs-you')
    flow.press(step)
    expect(calls).toHaveLength(1)
    // A new stop gives the button back; so does a new run state.
    flow.board(send('continue', 'wave-merged:8'), 'needs-you')
    expect(stepView(flow.state(), send('continue', 'wave-merged:8')).disabled).toBe(false)
    const other = setup(step)
    await other.press(ok(sendResult()))
    other.flow.board(step, 'idle')
    expect(stepView(other.flow.state(), step).disabled).toBe(false)
    // The Board moved on before the answer came: nothing to wait for.
    const fast = setup(step)
    fast.flow.press(step)
    fast.flow.board(undefined, 'running')
    fast.calls[0]!.resolve(ok(sendResult()))
    await tick()
    expect(fast.flow.state()).toEqual({ kind: 'idle' })
    // The Board never moves: the button is back after 60 s.
    vi.useFakeTimers()
    const slow = setup(step)
    slow.flow.press(step)
    slow.calls[0]!.resolve(ok(sendResult()))
    await vi.advanceTimersByTimeAsync(SEND_HOLD_MS - 1)
    expect(SEND_HOLD_MS).toBe(60_000)
    expect(stepView(slow.flow.state(), step).disabled).toBe(true)
    await vi.advanceTimersByTimeAsync(1)
    expect(stepView(slow.flow.state(), step).disabled).toBe(false)
  })

  it('Resume reads Resuming… until the session is back, and sends no word', async () => {
    const { flow, calls, sent, press } = setup(RESUME)
    expect(await press(ok(resumed), RESUME)).toEqual({ label: 'Resuming…', disabled: true })
    flow.board(undefined, 'idle')
    flow.board(send('continue', 'stop:next:9'), 'needs-you')
    expect(stepView(flow.state(), send('continue', 'stop:next:9'))).toEqual({ label: 'Continue', disabled: false })
    expect(calls.map((c) => c.path)).toEqual(['resume-session'])
    expect(sent).toEqual([])
  })

  it('a blocked send says why', async () => {
    const step = send('continue')
    const { flow, calls, sent, press } = setup(step)
    const reasons: SendBlock[] = ['unavailable', 'closed', 'asks', 'busy', 'changed', 'draft', 'typing']
    for (const reason of reasons) {
      // Its words, and the button works again.
      expect(await press(ok(sendResult({ outcome: 'blocked', reason }))), reason).toEqual({ label: 'Continue', disabled: false, message: { tone: 'needs-you', text: BLOCK_WORDS[reason] } })
    }
    expect(calls).toHaveLength(reasons.length)
    expect(new Set(Object.values(BLOCK_WORDS)).size).toBe(reasons.length)
    expect(sent).toEqual([])
    // A new press clears the words, and so does a Board that moved on.
    flow.press(step)
    expect(stepView(flow.state(), step)).not.toHaveProperty('message')
    calls.at(-1)!.resolve(ok(sendResult({ outcome: 'blocked', reason: 'draft' })))
    await tick()
    flow.board(send('go'), 'needs-you')
    expect(flow.state()).toEqual({ kind: 'idle' })
  })

  it('a send that went wrong says so, and stays off until the Board shows its card', async () => {
    for (const outcome of ['left', 'differs', 'unconfirmed'] as const) {
      const { sent, press } = setup()
      expect(await press(ok(sendResult({ outcome })))).toEqual({ label: 'Continue', disabled: true, message: { tone: 'needs-you', text: TROUBLE_TITLE[outcome] } })
      expect(sent).toEqual([])
    }
  })

  it('a refused request shows warm words, never the raw one, and the button works again', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { press } = setup()
    for (const [status, word, text] of [
      [409, 'send in progress', 'A send is already on its way. Please wait'],
      [404, 'not waiting on you', BLOCK_WORDS.changed],
      [409, 'no terminal host', "The terminals aren't running. Restart the app and try again"],
      [400, 'bad request', "Something's off. Please reload and try again"],
      [0, UNREACHABLE, "Can't reach the board. Please try again"],
      [0, NEED_RELOAD, RELOAD],
    ] as const) {
      expect(await press(fail(status, word)), word).toEqual({ label: 'Continue', disabled: false, message: { tone: 'blocked', text } })
    }
    expect(warn).not.toHaveBeenCalled()
    expect((await press(fail(500, 'HTTP 500'))).message?.text).toBe(TRY_AGAIN)
    expect(warn).toHaveBeenCalledTimes(1)
    // Resume says what the Terminal tab's Resume says.
    const r = setup(RESUME)
    expect((await r.press(fail(409, "can't resume: no folder"), RESUME)).message?.text).toBe('The repo folder is gone.')
    expect((await r.press(fail(500, 'run wrapper: exit 1'), RESUME)).message).toEqual({ tone: 'blocked', text: "The session didn't resume", wrapper: { line: 'Your run wrapper failed:', code: 'exit 1' } })
  })

  it('drops an answer that comes after the user left the run', async () => {
    const { flow, calls, sent, seen } = setup()
    flow.press(send('continue'))
    flow.dispose()
    const before = seen.length
    calls[0]!.resolve(ok(sendResult()))
    await tick()
    expect(seen).toHaveLength(before)
    expect(sent).toEqual([])
  })
})
