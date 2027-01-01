// One send of the app's own word into a live session: the gate, the word, the gate again, one Enter, then Claude's own
// prompt line as the proof. The only module that types into a session. The rules are sprint card-actions's shared
// contract §7; the why is in .openaflow/workflows/claude-pod/state/research/automatic-input.md.

import { createHash } from 'node:crypto'
import { isTurnKey, repoPathKey, sendText, type AutoToggle, type Board, type BoardRepo, type NewActionEntry, type SendBlock, type SendOutcome, type SendResult, type SendTrouble } from '@openaflow/model'
import { createSendGate, type SendAsk, type SendGateDeps } from './send-gate.ts'
import { PROMPT_LINE_MS, sentPrompts } from './hook-state.ts'
import { NoAnswer, type TerminalChannel } from './terminal-channel.ts'

/** Between the word and Enter: in one write, Claude Code could take both as a paste. */
export const ENTER_PAUSE_MS = 300
/** How long Claude has to write the prompt line. */
export const CONFIRM_MS = PROMPT_LINE_MS
const CONFIRM_POLL_MS = 200

/** The toggle of one run, whatever name the run goes by later. */
type SwitchRef = { path: string; run: string; since: number }
/** What a send reads and writes of the toggles. The store is auto-continue-store.ts, whose folder uses this one. */
type ToggleStore = {
  list(): AutoToggle[]
  refOf(board: Board, repo: BoardRepo, run: string): SwitchRef
  nameOf(ref: SwitchRef): string
  turnOff(ref: SwitchRef): Promise<void>
  saveKey(path: string, run: string, key: string): Promise<boolean>
  putBack(path: string, run: string, key: string, before: AutoToggle): Promise<boolean>
}

export type SendPathDeps = SendGateDeps & {
  terminals: Pick<TerminalChannel, 'keys' | 'type' | 'enter' | 'release'>
  /** Rebuilds the Board and sends it to every client (the watcher's `rebuild`). */
  rebuild(): Promise<void>
  log: { append(entry: NewActionEntry): Promise<boolean> }
  store: ToggleStore
  pauseMs?: number
  confirmMs?: number
}

export type SendPath = {
  /** Sends the word. `in progress`: another send into this session runs, and this one did nothing. */
  send(ask: SendAsk): Promise<SendResult | 'in progress'>
  /** The sends that went wrong, each while its session is open and until its next prompt line. */
  troubles(): Promise<SendTrouble[]>
  /** Turns off each toggle that a trouble couldn't turn off before. */
  retryOff(): Promise<void>
  /** `false`: a trouble stands on the session, or its toggle still has to go off. */
  mayAuto(ask: Pick<SendAsk, 'repoId' | 'run' | 'marker'>): boolean
  /** A word of the app may be in the session's input box: a send into it runs, or one before left its word there. */
  mayHoldWord(marker: string): Promise<boolean>
  /** Ends each running send now, and takes no new one: a quit doesn't wait for a prompt line. */
  stop(): void
  /**
   * The toggles for the Board. While a send runs, its toggle is as before the stop's key was saved: the stop is not done
   * yet, and a saved key alone would read as one that Auto-continue leaves to you.
   */
  toggles(): AutoToggle[]
}

/** The app is going down: the send ends where it is, with no log entry. */
class Stopped extends Error {}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))
const words = (err: unknown) => (err instanceof Error ? err.message : '')

/** Runs `fn`; a throw is `undefined`. */
async function settle<T>(fn: () => Promise<T>): Promise<T | undefined> {
  try {
    return await fn()
  } catch {
    return undefined
  }
}

export function createSendPath(d: SendPathDeps): SendPath {
  const gate = createSendGate(d)
  const sending = new Set<string>()
  /** By marker. `prompts`: the prompt lines of yours or the app's there were, so one more ends the trouble. */
  const wrong = new Map<string, { trouble: SendTrouble; prompts: number }>()
  /** The toggles a trouble must turn off, until that is saved. */
  const offs = new Set<SwitchRef>()
  /** Each automatic block that is in the log. */
  const loggedBlocks = new Set<string>()

  /** By marker: the toggle before a running send saved `key`. */
  const unsaved = new Map<string, { key: string; before: AutoToggle }>()
  const toggles = () =>
    d.store.list().map((t) => [...unsaved.values()].find(({ key, before }) => before.path === t.path && before.run === t.run && t.lastKey === key)?.before ?? t)

  let stopped = false
  /** What each running wait does when the app stops. */
  const waits = new Set<() => void>()
  /** `p`, or a `Stopped` once the app stops. */
  const orStop = <T>(p: Promise<T>) =>
    new Promise<T>((resolve, reject) => {
      const end = () => reject(new Stopped())
      if (stopped) end()
      waits.add(end)
      p.then(resolve, reject).finally(() => waits.delete(end))
    })

  /** A send that ended so may have left its word in the box. */
  const leavesWord = (outcome: SendOutcome | undefined) => outcome === 'left' || outcome === 'unconfirmed'

  const isLive = (marker: string) => d.sessions().find((r) => r.marker === marker)?.state === 'live'

  async function troubles(): Promise<SendTrouble[]> {
    for (const [marker, { prompts }] of wrong) {
      const hook = await settle(() => d.hooks.read(marker))
      if (!isLive(marker) || (hook ? sentPrompts(hook).length : 0) > prompts) wrong.delete(marker)
    }
    return [...wrong.values()].map((w) => w.trouble)
  }

  async function retryOff(): Promise<void> {
    for (const ref of offs) {
      try {
        await d.store.turnOff(ref)
        offs.delete(ref)
      } catch {
        // Not saved: `mayAuto` stays false for the run, and the next check tries again.
      }
    }
  }

  /** The first prompt line after the first `seen`, past those that Claude Code wrote itself. `undefined`: none came in time. */
  async function newPrompt(marker: string, seen: number) {
    const end = performance.now() + (d.confirmMs ?? CONFIRM_MS)
    for (;;) {
      const live = isLive(marker)
      const hook = await settle(() => d.hooks.read(marker))
      const line = hook && sentPrompts(hook)[seen]
      if (line) return line
      if (!live || performance.now() >= end) return undefined
      await orStop(sleep(CONFIRM_POLL_MS))
    }
  }

  async function run(ask: SendAsk): Promise<SendResult> {
    const { marker, word, key, auto } = ask
    const quiet = (outcome: SendOutcome, reason?: SendBlock): SendResult => ({ outcome, ...(reason ? { reason } : {}), logged: false })
    const board = d.board()
    const repo = board.repos.find((r) => r.id === ask.repoId)
    if (stopped || !repo) return quiet('blocked', stopped ? 'unavailable' : 'changed')
    const path = repoPathKey(repo)
    // Taken now: the run can get another name while the send waits, and another run its old one.
    const ref = d.store.refOf(board, repo, ask.run)
    const text = sendText(word, ask.run)

    /** The log, the trouble, and the Board. `prompts`: the prompt lines read so far. */
    async function finish(outcome: SendOutcome, o: { reason?: SendBlock; prompts?: number } = {}): Promise<SendResult> {
      const { reason, prompts = 0 } = o
      if (outcome === 'left' || outcome === 'differs' || outcome === 'unconfirmed') {
        wrong.set(marker, { trouble: { run: ask.run, marker, at: d.now(), word, outcome }, prompts })
        offs.add(ref)
        await retryOff()
      }
      if (auto && reason) {
        // Tried again at each check: one line per stop and reason, and no new Board for the rest.
        const block = JSON.stringify([marker, key, reason])
        if (loggedBlocks.has(block)) return quiet(outcome, reason)
        loggedBlocks.add(block)
      }
      const entry: NewActionEntry = { action: 'send', repoId: ask.repoId, repo: repo!.name, target: `${ask.run} · ${text ?? word}`, result: outcome, word, auto }
      if (reason) entry.message = reason
      const logged = (await settle(() => d.log.append(entry))) === true
      // The Board with the result has the real toggle.
      unsaved.delete(marker)
      await settle(d.rebuild)
      return { outcome, ...(reason ? { reason } : {}), logged }
    }
    const blocked = (reason: SendBlock) => finish('blocked', { reason })
    if (text === undefined) return blocked('changed')

    const toggle = d.store.list().find((t) => t.path === path && t.run === ask.run)
    // The Board can be a moment old: the toggle went off, or this stop had its send.
    if (auto && (!toggle || toggle.lastKey === key || toggle.answeredKeys?.includes(key))) return quiet('blocked', 'changed')
    // Any other key would take the place of the last reply's, and Auto-continue would answer that reply again.
    const saves = toggle !== undefined && word === 'continue' && !isTurnKey(key)
    const putBack = async () => {
      if (saves) await settle(() => d.store.putBack(path, ask.run, key, toggle))
    }

    /** How far the send got: what a stop of the app must still do, and what it answers. */
    let phase: 'before' | 'typed' | 'entered' = 'before'
    try {
      let input: Awaited<ReturnType<TerminalChannel['keys']>>
      try {
        input = await orStop(d.terminals.keys(marker))
      } catch (err) {
        if (err instanceof Stopped) throw err
        return await blocked(words(err) === 'no session' ? 'closed' : 'unavailable')
      }
      await troubles()
      const before = wrong.get(marker)?.trouble.outcome
      const first = await orStop(gate(ask, { keys: input.keys, wordLeft: leavesWord(before) }))
      if (first.reason) return await blocked(first.reason)

      // The key goes first, so a server that dies in the middle never sends for this stop again by itself.
      if (saves) unsaved.set(marker, { key, before: toggle })
      if (saves && !(await settle(() => d.store.saveKey(path, ask.run, key))) && auto) return quiet('blocked', 'changed')
      if (stopped) throw new Stopped()

      phase = 'typed'
      try {
        await orStop(d.terminals.type(marker, text, input.seq))
      } catch (err) {
        if (err instanceof Stopped) throw err
        // The word may be there. The host ends its hold by itself.
        if (err instanceof NoAnswer) return await finish('left', { prompts: first.prompts })
        await putBack()
        const why: Record<string, SendBlock> = { typed: 'draft', 'no session': 'closed', 'terminals unavailable': 'unavailable' }
        return await blocked(why[words(err)] ?? 'changed')
      }
      await orStop(sleep(d.pauseMs ?? ENTER_PAUSE_MS))
      const again = await orStop(settle(() => gate(ask)))
      const prompts = again?.prompts ?? first.prompts
      if (!again || again.reason) {
        await settle(() => orStop(d.terminals.release(marker)))
        return await finish('left', { prompts })
      }

      phase = 'entered'
      try {
        await orStop(d.terminals.enter(marker))
      } catch (err) {
        if (err instanceof Stopped) throw err
        if (words(err) === 'not held' || words(err) === 'no session') return await finish('left', { prompts })
        // No answer: the Enter may have gone out. Claude's prompt line says.
      }
      const line = await newPrompt(marker, prompts)
      if (!line) return await finish('unconfirmed', { prompts })
      const isExact = line.hash === createHash('sha256').update(text).digest('hex')
      return await finish(isExact ? 'sent' : 'differs', { prompts: prompts + 1 })
    } catch (err) {
      if (!(err instanceof Stopped)) throw err
      if (phase === 'before') {
        await putBack()
        return quiet('blocked', 'unavailable')
      }
      if (phase === 'entered') return quiet('unconfirmed')
      d.terminals.release(marker).catch(() => {})
      return quiet('left')
    }
  }

  return {
    async send(ask) {
      if (sending.has(ask.marker)) return 'in progress'
      sending.add(ask.marker)
      try {
        return await run(ask)
      } finally {
        unsaved.delete(ask.marker)
        sending.delete(ask.marker)
      }
    },
    troubles,
    toggles,
    retryOff,
    mayAuto({ repoId, run, marker }) {
      const repo = d.board().repos.find((r) => r.id === repoId)
      return repo !== undefined && !wrong.has(marker) && ![...offs].some((ref) => ref.path === repoPathKey(repo) && d.store.nameOf(ref) === run)
    },
    async mayHoldWord(marker) {
      await troubles()
      return sending.has(marker) || leavesWord(wrong.get(marker)?.trouble.outcome)
    },
    stop() {
      stopped = true
      for (const end of waits) end()
    },
  }
}
