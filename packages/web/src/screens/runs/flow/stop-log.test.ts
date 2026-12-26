// @vitest-environment jsdom
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { buildRepoModel, type BoardRepo, type MergeResult, type RunSummary, type SendResult } from '@openaflow/model'
import { renderDom } from '../../../../test/dom.ts'
import type { ActionReply } from '../../../actions-client.ts'
import { createMergeFlow, type Post } from '../repo-actions/merge-flow.ts'
import type { NextItem } from './next-step.ts'
import { NOT_LOGGED, STEP_IDLE, createStepFlow, type Sent } from '../repo-actions/resume-flow.ts'
import { NextStepCard } from './NextStepCard.tsx'
import { StopList } from '../../../components/StopList.tsx'
import { ReplyPanel } from '../waiting/ReplyPanel.tsx'
import { EMPTY_LOG, FOCUS_PRIMARY, cardDetail, cardPanel, FOCUS_TITLE, focusAfterMerge, logMerged, logRunState, logSent, stopView, type StopLog } from './stop-log.ts'

// Local times, so HH:MM reads the same in any time zone.
const AT_1203 = new Date(2026, 10, 13, 12, 3, 41).getTime()
const AT_1205 = new Date(2026, 10, 13, 12, 5).getTime()
const AT_0907 = new Date(2026, 10, 13, 9, 7).getTime()

const mergeCard = (number: number): NextItem => ({
  key: `pr:${number}`,
  tier: 'merge',
  status: 'needs-you',
  title: `Merge PR #${number}`,
  action: { kind: 'merge', repoId: 'r', number },
})
const PANEL = { target: { repoId: 'r', run: 'alpha' }, rows: [{ key: 'x', word: 'continue' as const, why: 'pod waits for it.' }] }
/** A reply: to the run's own session with `send`, else to a chat in another terminal. */
const replyCard = (send: 'continue' | 'go' | undefined, title = 'Send continue'): NextItem => ({
  key: 'reply:alpha',
  tier: 'reply',
  status: 'needs-you',
  title,
  action: { kind: 'reply', panel: PANEL },
  ...(send ? { step: { kind: 'send', send: { word: send, key: 'k', marker: 'm' } } } : {}),
})
const answerCard: NextItem = {
  key: 'entry:a',
  tier: 'blocked',
  status: 'blocked',
  title: 'Pick the step size.',
  action: { kind: 'answer', repoId: 'r', line: 'a' },
}

const sentAt = (text: string, over: Partial<Sent> = {}): Sent => ({ text, at: AT_1205, logged: true, ...over })
/** `isOff`: the card's step button is off, as it is after a press until the Board moves on. */
const shown = (log: StopLog, card: NextItem, isOff = false) => stopView(log, card, isOff).items.map((i) => ({ label: i.label, time: i.time, state: i.state, ...(i.note ? { note: i.note } : {}) }))

type Call = { path: string; resolve: (r: ActionReply<unknown>) => void }
function fakePost() {
  const calls: Call[] = []
  const post: Post = <T,>(path: string) => new Promise<ActionReply<T>>((resolve) => calls.push({ path, resolve: resolve as (r: ActionReply<unknown>) => void }))
  return { calls, post }
}
const tick = () => new Promise((r) => setTimeout(r, 0))
const ok = <T,>(data: T): ActionReply<T> => ({ ok: true, data })
const PREVIEW = { number: 12, url: 'u', title: 't', headSha: 'a'.repeat(40), state: 'open', checks: 'pass', mergeable: 'mergeable', mergeState: 'CLEAN' } as const

describe('stop log', () => {
  it('merged item', () => {
    const log = logMerged(EMPTY_LOG, 12, AT_1203)
    // Once the Board moved the card on to the reply: the merge, then the reply's button.
    expect(shown(log, replyCard('continue'))).toEqual([
      { label: 'Merged PR #12', time: '12:03', state: 'done' },
      { label: 'Continue', time: '', state: 'current' },
    ])
    expect(stopView(log, replyCard('continue')).hideMerge).toBe(false)
    expect(shown(log, replyCard('go')).at(-1)?.label).toBe('Go')
    // A reply with no send button, or another card: the card's title.
    expect(shown(log, replyCard(undefined, 'Reply continue in the chat')).at(-1)?.label).toBe('Reply continue in the chat')
    expect(shown(log, answerCard).at(-1)?.label).toBe('Pick the step size.')
    // Another PR to merge next: its own Merge stays.
    expect(shown(log, mergeCard(13)).at(-1)?.label).toBe('Merge PR #13')
    expect(stopView(log, mergeCard(13)).hideMerge).toBe(false)
    // HH:MM is local and zero-padded; each item keeps its own key.
    const two = logMerged(log, 13, AT_0907)
    expect(shown(two, replyCard('continue')).map((i) => `${i.label} ${i.time}`)).toEqual(['Merged PR #12 12:03', 'Merged PR #13 09:07', 'Continue '])
    const keys = stopView(two, replyCard('continue')).items.map((i) => i.key)
    expect(new Set(keys).size).toBe(keys.length)
    // The log isn't changed in place.
    expect(EMPTY_LOG.done).toEqual([])
  })

  it('before the Board catches up', () => {
    const log = logMerged(EMPTY_LOG, 12, AT_1203)
    // The card still names the merged PR: the current item waits for the Board, and that Merge is hidden.
    expect(stopView(log, mergeCard(12))).toMatchObject({ hideMerge: true })
    expect(shown(log, mergeCard(12))).toEqual([
      { label: 'Merged PR #12', time: '12:03', state: 'done' },
      { label: 'Updating…', time: '', state: 'current' },
    ])
    // Merge on a card with no merged PR in the list shows as usual.
    expect(stopView(EMPTY_LOG, mergeCard(12)).hideMerge).toBe(false)
  })

  it('sent item', () => {
    const log = logSent(EMPTY_LOG, sentAt('continue'))
    // The run hasn't read running yet, so the card still shows the stop, with its button off: it is pod's turn.
    expect(shown(log, replyCard('continue'), true)).toEqual([
      { label: 'Sent continue', time: '12:05', state: 'done' },
      { label: 'pod runs', time: '', state: 'current' },
    ])
    // Pod works: no step. The button came back: the list names it again.
    expect(shown(log, answerCard).at(-1)?.label).toBe('pod runs')
    expect(shown(log, replyCard('continue')).at(-1)?.label).toBe('Continue')
    // A later send that went wrong is no running pod.
    expect(shown(log, { key: 't', tier: 'trouble', status: 'needs-you', title: 'Claude received other text', action: { kind: 'open-terminal', marker: 'm' } }).at(-1)?.label).toBe('Claude received other text')
    // The whole text that was typed; not logged adds a note.
    expect(shown(logSent(EMPTY_LOG, sentAt('/pod:autopilot alpha', { logged: false })), answerCard)[0]).toEqual({ label: 'Sent /pod:autopilot alpha', time: '12:05', state: 'done', note: NOT_LOGGED })
    // After a merge: both, in order, and pod runs is the current item.
    const both = logSent(logMerged(EMPTY_LOG, 12, AT_1203), sentAt('continue'))
    expect(shown(both, replyCard('continue'), true).map((i) => i.label)).toEqual(['Merged PR #12', 'Sent continue', 'pod runs'])
  })

  it('only results that happened', async () => {
    // Through the card's flows: only a merged merge and a word that Claude received reach the log.
    let log = EMPTY_LOG
    const mergeWith = async (reply: ActionReply<MergeResult>) => {
      const p = fakePost()
      const flow = createMergeFlow(() => {}, p.post, { onMerged: (n, at) => (log = logMerged(log, n, at)), now: () => AT_1203 })
      flow.open({ repoId: 'r', number: 12 })
      p.calls[0]!.resolve(ok(PREVIEW))
      await tick()
      flow.merge()
      p.calls[1]!.resolve(reply)
      await tick()
    }
    for (const outcome of ['queued', 'auto-merge', 'stale', 'failed', 'unconfirmed'] as const) await mergeWith(ok({ outcome, number: 12, logged: true }))
    await mergeWith({ ok: false, status: 0, message: "Can't reach the board." })
    const sendWith = async (reply: ActionReply<SendResult>) => {
      const p = fakePost()
      const flow = createStepFlow({ repoId: 'r', run: 'alpha' }, () => {}, { post: p.post, onSent: (x) => (log = logSent(log, x)), now: () => AT_1205 })
      flow.press(replyCard('continue').step!)
      p.calls[0]!.resolve(reply)
      await tick()
      flow.dispose()
    }
    for (const outcome of ['blocked', 'left', 'differs', 'unconfirmed'] as const) await sendWith(ok({ outcome, logged: true }))
    await sendWith({ ok: false, status: 409, message: 'send in progress' })
    expect(stopView(log, replyCard('continue')).items).toEqual([])

    // The same paths with a result that happened do add: the checks above aren't empty by accident.
    await mergeWith(ok({ outcome: 'merged', number: 12, logged: true }))
    await sendWith(ok({ outcome: 'sent', logged: true }))
    expect(shown(log, replyCard('continue'), true).map((i) => i.label)).toEqual(['Merged PR #12', 'Sent continue', 'pod runs'])
  })

  it('resets at a new stop', () => {
    let log = logRunState(EMPTY_LOG, 'needs-you')
    log = logMerged(log, 12, AT_1203)
    log = logSent(log, sentAt('continue'))
    // Still needs-you (the Board hasn't caught up), then running: the list stays.
    log = logRunState(log, 'needs-you')
    expect(log.done).toHaveLength(2)
    log = logRunState(log, 'running')
    log = logRunState(log, 'running')
    expect(log.done).toHaveLength(2)
    // The first Board where the run leaves running starts a new stop: the list is empty.
    log = logRunState(log, 'needs-you')
    expect(log.done).toEqual([])
    expect(stopView(log, replyCard('continue')).items).toEqual([])
    // A merge at that new stop shows, and later Boards that stay needs-you keep it.
    log = logRunState(logMerged(log, 13, AT_0907), 'needs-you')
    expect(log.done.map((d) => d.label)).toEqual(['Merged PR #13'])
    // Any state out of running counts: blocked, idle, error.
    for (const state of ['blocked', 'idle', 'error'] as const) {
      const l = logRunState(logRunState(logMerged(EMPTY_LOG, 1, AT_0907), 'running'), state)
      expect(l.done, state).toEqual([])
    }
    // A Board with no change gives the same log back, so the card doesn't draw again.
    expect(logRunState(log, 'needs-you')).toBe(log)
  })

  it('hidden when empty', () => {
    // No done item: no list at all, also no current item.
    for (const card of [replyCard('continue'), mergeCard(12), answerCard]) expect(stopView(EMPTY_LOG, card)).toEqual({ items: [], hideMerge: false })
    expect(stopView(logRunState(EMPTY_LOG, 'running'), replyCard('continue')).items).toEqual([])
    // One done item is enough for a list.
    expect(stopView(logMerged(EMPTY_LOG, 12, AT_1203), answerCard).items).toHaveLength(2)
  })

  it('the reply row names no PR the list shows merged', () => {
    const card = (why: string): NextItem => ({ ...replyCard(undefined), action: { kind: 'reply', panel: { ...PANEL, rows: [{ key: 'continue', word: 'continue', why }] } } })
    const whyOf = (log: StopLog, why: string) => cardPanel(log, card(why))!.rows[0]!.why
    const merged78 = logMerged(EMPTY_LOG, 78, AT_1203)
    // The model's wave-merged and fix-merged text, and its final-merged text with a tail.
    expect(whyOf(merged78, 'PR #78 merged.')).toBe('Continue so pod goes on.')
    expect(whyOf(merged78, 'PR #78 merged: pod cleans up.')).toBe('Continue so pod cleans up.')
    // Another PR, a PR whose number only starts the same, or no merge in the list: the model's text.
    expect(whyOf(logMerged(EMPTY_LOG, 7, AT_1203), 'PR #78 merged.')).toBe('PR #78 merged.')
    expect(whyOf(merged78, 'PR #7 merged.')).toBe('PR #7 merged.')
    expect(whyOf(EMPTY_LOG, 'PR #78 merged.')).toBe('PR #78 merged.')
    expect(whyOf(merged78, 'Sprint alpha is done.')).toBe('Sprint alpha is done.')
    // Only for the card: the panel the Waiting tab draws keeps the model's text.
    const c = card('PR #78 merged.')
    cardPanel(merged78, c)
    expect(c.action.kind === 'reply' && c.action.panel.rows[0]!.why).toBe('PR #78 merged.')
    expect(cardPanel(merged78, answerCard)).toBeUndefined()
    // The detail of a reply to the run's own session follows the same rule.
    expect(cardDetail(merged78, 'PR #78 merged.')).toBe('Continue so pod goes on.')
    expect(cardDetail(EMPTY_LOG, 'PR #78 merged.')).toBe('PR #78 merged.')

    // Drawn as on the card: the list names the PR once, and the reply row doesn't.
    const html =
      renderToStaticMarkup(createElement(StopList, { items: stopView(merged78, c).items })) +
      renderToStaticMarkup(createElement(ReplyPanel, { view: cardPanel(merged78, c)!, framed: false }))
    expect(html.match(/#78/g)).toHaveLength(1)
    expect(html).toContain('Continue so pod goes on.')
    // The Waiting tab's panel, with no card in between: the model's text.
    const waiting = renderToStaticMarkup(createElement(ReplyPanel, { view: c.action.kind === 'reply' ? c.action.panel : PANEL }))
    expect(waiting).toContain('PR #78 merged.')
  })

  it('focusAfterMerge', () => {
    const button = { focus: vi.fn() }
    const title = { focus: vi.fn() }
    const root = (primary: typeof button | null, heading: typeof title | null = title) => ({
      querySelector: (sel: string) => (sel === FOCUS_PRIMARY ? primary : sel === FOCUS_TITLE ? heading : null),
    })
    const body = {}
    // Focus fell to the body with the closed panel (null when nothing holds it).
    const fell = { activeElement: body, body }
    // The card's primary button (Continue, once the Board moved on) when there is one.
    focusAfterMerge(root(button), fell)
    expect(button.focus).toHaveBeenCalledTimes(1)
    expect(title.focus).not.toHaveBeenCalled()
    // None (Merge hidden while the Board catches up, or a disabled one): the title.
    focusAfterMerge(root(null), { activeElement: null, body })
    expect(title.focus).toHaveBeenCalledTimes(1)
    // You moved on while it merged (an answer box, say): focus stays there, so a key press never lands on Continue.
    focusAfterMerge(root(button), { activeElement: {}, body })
    expect(button.focus).toHaveBeenCalledTimes(1)
    expect(title.focus).toHaveBeenCalledTimes(1)
    // The card left the page: nothing throws.
    expect(() => focusAfterMerge(null, fell)).not.toThrow()
    expect(() => focusAfterMerge(root(null, null), fell)).not.toThrow()
    // A disabled button never counts.
    expect(FOCUS_PRIMARY).toMatch(/:not\(:disabled\)/)

    // On the page, both are found by their hooks, whatever classes they have.
    const repo: BoardRepo = { id: 'r', name: 'r', path: '/r', source: 'registered', model: buildRepoModel({ 'pod-docs/README.md': '# pod docs\n\npod docs: 2\n' }), agents: [], prs: [], claims: [] }
    const run: RunSummary = { repoId: 'r', repo: 'r', plan: 'alpha', where: '', state: 'needs-you' }
    const dom = renderDom(createElement(NextStepCard, { repo, run, card: mergeCard(78) }))
    for (const el of dom.container.querySelectorAll('[class]')) el.removeAttribute('class')
    const merge = dom.getByRole('button', { name: 'Merge' })
    const land = () => {
      ;(document.activeElement as HTMLElement | null)?.blur()
      focusAfterMerge(dom.container.querySelector('section'), document)
      return document.activeElement
    }
    expect(land()).toBe(merge)
    merge.setAttribute('disabled', '')
    expect(land()).toBe(dom.getByRole('heading', { name: 'Merge PR #78' }))
  })

  it('focus after a merge reaches Continue, once the Board moved the card on to the reply', () => {
    const repo: BoardRepo = { id: 'r', name: 'r', path: '/r', source: 'registered', model: buildRepoModel({ 'pod-docs/README.md': '# pod docs\n\npod docs: 2\n' }), agents: [], prs: [], claims: [] }
    const run: RunSummary = { repoId: 'r', repo: 'r', plan: 'alpha', where: '', state: 'needs-you' }
    ;(window as { openaflow?: unknown }).openaflow = { connectTerminals: async () => {} }
    const control = { state: STEP_IDLE, press: () => {}, openSettings: () => {} }
    const dom = renderDom(createElement(NextStepCard, { repo, run, card: replyCard('continue'), control }))
    delete (window as { openaflow?: unknown }).openaflow
    ;(document.activeElement as HTMLElement | null)?.blur()
    focusAfterMerge(dom.container.querySelector('section'), document)
    expect(document.activeElement).toBe(dom.getByRole('button', { name: 'Continue' }))
  })
})
