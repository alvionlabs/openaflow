// The automatic check: on each new Board and every 15 s, sends `continue` to each toggled run whose stop is new, through
// the one send path (sessions/send-path.ts). The rules and why are in .openaflow/workflows/claude-pod/state/research/automatic-input.md.

import { autoDue, autoWillSend, repoPathKey, type AutoToggleView, type Board, type BoardRepo } from '@openaflow/model'
import type { SendPath } from '../sessions/send-path.ts'
import type { AutoContinueStore } from './auto-continue-store.ts'

/** How often the check runs with no new Board: idle depends on time passing. */
export const AUTO_TICK_MS = 15_000

export type AutoContinue = {
  /** Sends what's due now. Resolves when every send it started has finished. */
  check(): Promise<void>
  /** Checks now, on each new Board, and every 15 s. */
  start(): void
  /** In place of `start`, on a server that never sends by itself: its Board says so. */
  standDown(): void
  stop(): void
  /** Resolves when every check started so far has finished. */
  settled(): Promise<void>
  /** Why nothing goes out by itself for this toggle, as the Board shows it. */
  blockedOf(path: string, run: string): AutoToggleView['blocked']
}

export type AutoContinueDeps = {
  /** The current Board. */
  board(): Board
  rebuild(): Promise<void>
  subscribe(fn: (b: Board) => void): () => void
  /** The one send path. None (no terminal host): the check does nothing. */
  send: Pick<SendPath, 'send' | 'retryOff' | 'mayAuto'> | undefined
  now?: () => number
  tickMs?: number
  /** Whether this server may send now (owner-file.ts). With none, it may. */
  owner?: () => boolean
  /** Reports a check that threw; logs to the console unless a test passes one. */
  onError?: (err: unknown) => void
}

/**
 * Gives the switch of a run to the name that it goes by now. `repo`: as the page has it, with that name. A word that the run
 * waits for at that moment stays yours to send: only the name changed.
 */
export const moveToggle =
  (store: Pick<AutoContinueStore, 'list' | 'move'>) =>
  async (repo: BoardRepo, from: string, to: string, now: number): Promise<void> => {
    const path = repoPathKey(repo)
    if (!store.list().some((t) => t.path === path && t.run === from)) return
    await store.move(path, from, to, autoWillSend(repo, { repoId: repo.id, run: to }, now)?.key)
  }

export function createAutoContinue(d: AutoContinueDeps): AutoContinue {
  const onError = d.onError ?? ((err: unknown) => console.error('openaflow auto-continue:', err))
  const now = d.now ?? Date.now
  let unsubscribe: (() => void) | undefined
  let timer: ReturnType<typeof setInterval> | undefined
  const pending = new Set<Promise<void>>()
  /** The toggles whose due send a draft holds. */
  const held = new Set<string>()
  const nameOf = (path: string, run: string) => `${path}\n${run}`

  /** This server sends nothing by itself: another one has the check, or it can't tell. */
  let noSender = false
  async function sayNoSender(is: boolean): Promise<void> {
    if (noSender === is) return
    noSender = is
    await d.rebuild()
  }

  async function checkNow(send: NonNullable<AutoContinueDeps['send']>): Promise<void> {
    const isOwner = d.owner?.() ?? true
    await sayNoSender(!isOwner)
    if (!isOwner) return
    await send.retryOff()
    const board = d.board()
    const due = autoDue(board, now()).filter((s) => send.mayAuto(s))
    const nameFor = (s: { repoId: string; run: string }) => nameOf(repoPathKey(board.repos.find((r) => r.id === s.repoId)!), s.run)
    const wanted = new Set(due.map(nameFor))
    let isNew = false
    for (const name of held) if (!wanted.has(name)) isNew = held.delete(name)
    await Promise.all(
      due.map(async (s) => {
        const { repoId, run, word, key, marker } = s
        const result = await send.send({ repoId, run, word, key, marker, auto: true })
        if (result === 'in progress') return
        const isDraft = result.reason === 'draft'
        if (isDraft === held.has(nameFor(s))) return
        if (isDraft) held.add(nameFor(s))
        else held.delete(nameFor(s))
        isNew = true
      }),
    )
    if (isNew) await d.rebuild()
  }

  function track(work: Promise<void>): Promise<void> {
    // From a timer, a throw here would crash the server.
    const done = work.catch(onError)
    pending.add(done)
    void done.finally(() => pending.delete(done))
    return done
  }

  function check(): Promise<void> {
    return d.send ? track(checkNow(d.send)) : Promise.resolve()
  }

  return {
    check,
    start() {
      if (timer !== undefined) return
      void check()
      unsubscribe = d.subscribe(() => void check())
      timer = setInterval(() => void check(), d.tickMs ?? AUTO_TICK_MS)
    },
    standDown: () => void track(sayNoSender(true)),
    stop() {
      if (timer !== undefined) clearInterval(timer)
      timer = undefined
      unsubscribe?.()
      unsubscribe = undefined
    },
    settled: async () => {
      while (pending.size > 0) await Promise.all(pending)
    },
    blockedOf: (path, run) => (noSender ? 'no sender' : held.has(nameOf(path, run)) ? 'draft' : undefined),
  }
}
