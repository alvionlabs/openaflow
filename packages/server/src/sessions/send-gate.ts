// The gate of every send into a live session: is it safe to type this word there now? It reads the hook file and the
// transcripts from disk, never from the Board; the docs and PRs come from the Board. Each failed check has one word.
// The rules are sprint card-actions's shared contract §4 and §5; the why is in .openaflow/workflows/claude-pod/state/research/automatic-input.md.

import { autoWillSend, runStep, turnNow, type Board, type BoardRepo, type HostedSession, type SendBlock, type SendWord } from '@openaflow/model'
import { sentPrompts, type HookState, type Rest } from './hook-state.ts'
import { hostedSession, type HookReader, type StoredSession } from './session-store.ts'
import type { Key } from './terminal-channel.ts'

/** Auto-continue only: how long after your last key it waits. */
export const TYPING_WAIT_MS = 30_000
/** The host joins keys of one kind this close into one entry, with the newest key's time (typing-log.ts). */
const KEY_JOIN_MS = 1_000

export type SendAsk = { repoId: string; run: string; word: SendWord; key: string; marker: string; auto: boolean }
/** What the terminal says of the input box. `wordLeft`: a send before this one may have left its word there. */
export type InputBox = { keys: readonly Key[]; wordLeft: boolean }
/** `prompts`: how many prompt lines of yours or the app's the hook file held (`sentPrompts`). */
export type GateAnswer = { reason?: SendBlock; prompts: number }

export type SendGateDeps = {
  board(): Board
  sessions(): readonly StoredSession[]
  hooks: Pick<HookReader, 'read'>
  /** The session's transcripts have been quiet for a minute (session-activity.ts). */
  idle(repo: Pick<BoardRepo, 'path'>, session: string): boolean
  /** The turn's end alone says that nothing of the session runs (session-rest.ts). */
  rested(repo: Pick<BoardRepo, 'path'>, session: string, rest: Rest | undefined): boolean
  now(): number
}

/**
 * Whether text may be half typed: a key is left once the ones that something else explains are taken out. In doubt it
 * reads as a draft, because a missed send is safe.
 */
export function hasDraft(keys: readonly Key[], hook: Pick<HookState, 'events' | 'prompts' | 'questions'>): boolean {
  const times = (event: string) => hook.events.filter((e) => e.event === event).map((e) => e.at)
  const starts = times('SessionStart')
  const firstStart = starts.length > 0 ? Math.min(...starts) : Number.NEGATIVE_INFINITY
  const lastInterrupt = Math.max(...times('Interrupt'))
  const explained = new Set<Key>(keys.filter((k) => k.kind === 'esc' && k.at <= lastInterrupt))
  // The trust prompt comes before the first start. Its other answer is an Enter, which `sent` takes out. Text typed after
  // it, or while a session resumes, goes into the box.
  if (keys[0]?.kind === 'digit' && keys[0].at < firstStart) explained.add(keys[0])

  // An Enter that answers a question sends nothing from the box.
  const answers = new Set<Key>()
  for (const { from, to = Number.POSITIVE_INFINITY } of hook.questions) {
    // A text entry this close to the question may have begun in the box before it.
    const span = keys.filter((k) => (k.kind === 'text' ? k.at - KEY_JOIN_MS : k.at) >= from && k.at <= to)
    for (const k of span.slice(0, span.findLastIndex((k) => k.kind === 'enter') + 1)) explained.add(k)
    for (const k of span) if (k.kind === 'enter') answers.add(k)
    if (span[0]?.kind === 'digit') explained.add(span[0])
  }

  // A queued prompt's line comes long after its Enter: text typed since then stays.
  const lastStart = Math.max(...starts)
  const prompts = sentPrompts(hook)
  const wasSent = (k: Key) => k.at <= lastStart || prompts.some((p) => p.enterFrom <= k.at && k.at <= p.at)
  const sent = keys.findLastIndex((k) => k.kind === 'enter' && wasSent(k) && !answers.has(k))
  return keys.some((k, i) => i > sent && !explained.has(k))
}

/** The Claude sessions of the terminal that got a prompt. After a `/clear`, the old one's work can still run. */
export function promptedSessions(s: Pick<HostedSession, 'liveSession'>, hook: Pick<HookState, 'prompts'>): Set<string> {
  return new Set(hook.prompts.map((p) => p.session || s.liveSession))
}

/** A question, a permission request, or a plan waits for the user. */
export const isAsking = (hook: Pick<HookState, 'turn' | 'questions'> | undefined): boolean =>
  hook?.turn?.state === 'asks' || hook?.questions.some((q) => q.to === undefined) === true

/** The Board's repo with each session read again from its record and its hook file. One with no record is left out. */
export function withFreshSessions(repo: BoardRepo, records: readonly StoredSession[], hooks: ReadonlyMap<string, HookState | undefined>): BoardRepo {
  const hosted = (repo.hosted ?? []).flatMap((h) => {
    const record = records.find((r) => r.marker === h.marker)
    return record ? [{ ...hostedSession(record, hooks.get(h.marker)), ...(h.resume ? { resume: h.resume } : {}) }] : []
  })
  return { ...repo, hosted }
}

/** The first check that fails. With no `box`, the last look before Enter: the host holds the user's keys then. */
export function createSendGate(d: SendGateDeps): (ask: SendAsk, box?: InputBox) => Promise<GateAnswer> {
  return async (ask, box) => {
    const onBoard = d.board().repos.find((r) => r.id === ask.repoId)
    const hooks = new Map<string, HookState | undefined>()
    for (const marker of new Set([ask.marker, ...(onBoard?.hosted ?? []).map((h) => h.marker)])) hooks.set(marker, await d.hooks.read(marker))
    const hook = hooks.get(ask.marker)
    const records = d.sessions()
    const now = d.now()

    const fail = (reason: SendBlock): GateAnswer => ({ reason, prompts: hook ? sentPrompts(hook).length : 0 })
    if (!onBoard || records.find((r) => r.marker === ask.marker)?.state !== 'live') return fail('closed')
    const repo = withFreshSessions(onBoard, records, hooks)
    const target = repo.hosted?.find((h) => h.marker === ask.marker)

    if (isAsking(hook)) return fail('asks')
    if (!target || !hook || turnNow(repo, target, now) !== 'stopped') return fail('busy')
    // A command writes no transcript, so quiet files don't show it. The user can press in spite of it, but nothing goes out by itself.
    if (ask.auto && hook.commands) return fail('busy')
    // A press needs no quiet minute when the turn's end says that nothing runs. Auto-continue always waits for it.
    const isQuiet = (session: string) => (!ask.auto && d.rested(repo, session, hook.rests?.[session])) || d.idle(repo, session)
    if (![...promptedSessions(target, hook)].every(isQuiet)) return fail('busy')

    // Auto-continue sends less than a press, so its own rule reads the fresh turn too.
    const step = runStep(repo, ask.run, now)
    const send = ask.auto ? autoWillSend(repo, { repoId: ask.repoId, run: ask.run }, now) : step?.kind === 'send' ? step.send : undefined
    if (send?.word !== ask.word || send.key !== ask.key || send.marker !== ask.marker) return fail('changed')

    if (box) {
      if (box.wordLeft || hasDraft(box.keys, hook)) return fail('draft')
      if (ask.auto && box.keys.some((k) => now - k.at < TYPING_WAIT_MS)) return fail('typing')
    }
    return { prompts: sentPrompts(hook).length }
  }
}
