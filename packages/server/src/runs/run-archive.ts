// Moves a run to the Archive and back, and ends the sessions that only archived runs have: only when nothing is lost, or
// when the user said so. It tries again until the session ended, its run came back, or the user typed a prompt in it.
// The rules are sprint run-end's shared contract §4 and §12 (.openaflow/workflows/claude-pod/state/sprints/run-end.md).

import { type ArchivedPage, type Board, type BoardRepo, type SessionWhy } from '@openaflow/model'
import { sentPrompts } from '../sessions/hook-state.ts'
import type { SessionCheck } from '../sessions/session-check.ts'
import type { HookReader, StoredSession } from '../sessions/session-store.ts'
import type { TerminalChannel } from '../sessions/terminal-channel.ts'
import type { RunKeeper } from './run-keeper.ts'
import type { StoredRun } from './run-store.ts'

/** How often the app tries again to end a session. */
export const END_RETRY_MS = 30_000

export type ArchiveAsk = { repoId: string; id: string; by: 'leave' | 'user'; end: boolean }
/** `moved: false`: it was so already. `repo`: missing when the run's repo isn't on the Board. */
type Moved = { moved: true; run: StoredRun; repo?: BoardRepo } | { moved: false }
export type ArchiveAnswer = Moved | { error: 'not a run' | 'not finished' } | { error: 'session at work'; why: SessionWhy }
export type RestoreAnswer = Moved | { error: 'not a run' | 'finished' | 'newer run' | 'nothing to restore' }

/** A change that wasn't saved, with the run that it was for. */
export class NotSaved extends Error {
  override name = 'NotSaved'
  constructor(
    readonly run: StoredRun,
    readonly repo: BoardRepo | undefined,
  ) {
    super('the run was not saved')
  }
}

export type RunArchiveDeps = {
  runs: Pick<RunKeeper, 'find' | 'archive' | 'restore' | 'seen' | 'leftSessions' | 'page'>
  board(): Board
  sessions(): readonly StoredSession[]
  hooks: Pick<HookReader, 'read'>
  /** Left out: no terminal host, so no session is open here. */
  terminals?: Pick<TerminalChannel, 'end'> & SessionCheck
  now(): number
  retryMs?: number
}

export type RunArchive = {
  /** Rejects when the store fails, with a `NotSaved` once the run is known. The end of the run's sessions goes on after the answer. */
  archive(ask: ArchiveAsk): Promise<ArchiveAnswer>
  restore(id: string): Promise<RestoreAnswer>
  seen(ids: readonly string[]): Promise<void>
  page(id: string): Promise<ArchivedPage | undefined>
  /** Tries to end each session that is left, now and every `retryMs`. */
  start(): void
  /** Ends no session any more. Call it before the store closes. */
  stop(): void
  /** Resolves once no try runs. */
  settled(): Promise<void>
}

const isOpen = (r: StoredSession) => r.state === 'starting' || r.state === 'live'
/** The reason to tell the user, when several sessions have one. */
const WHYS: readonly SessionWhy[] = ['works', 'command', 'asks', 'text', 'unknown']

export function createRunArchive(d: RunArchiveDeps): RunArchive {
  const tries = new Set<Promise<void>>()
  /** The sessions that an end or a try is at. */
  const busy = new Set<string>()
  let timer: NodeJS.Timeout | undefined
  let stopped = false

  const openOf = (markers: Iterable<string>) => {
    const open = new Set(d.sessions().filter(isOpen).map((r) => r.marker))
    return [...markers].filter((m) => open.has(m))
  }

  /** Ends the session if nothing is lost by it. A refusal, or a host with no answer, leaves it open for the next try. */
  async function tryEnd(marker: string, terminals: NonNullable<RunArchiveDeps['terminals']>): Promise<void> {
    const answer = await terminals.check(marker)
    if (answer.state !== 'free' || answer.seq === undefined) return
    const hook = await d.hooks.read(marker)
    // Last, and then nothing waits: a run that came back keeps its session.
    const archivedAt = (await d.runs.leftSessions()).get(marker)
    if (stopped || !hook || archivedAt === undefined || sentPrompts(hook).some((p) => p.at > archivedAt)) return
    await terminals.end(marker, answer.seq)
  }

  /** Runs one end at a time for each session. */
  function run(marker: string, end: () => Promise<void>): void {
    if (stopped || busy.has(marker)) return
    busy.add(marker)
    const done = end()
      .catch(() => {})
      .finally(() => {
        busy.delete(marker)
        tries.delete(done)
      })
    tries.add(done)
  }

  /** `asked`: the sessions that the user said to end in any case. */
  async function endLeft(asked: readonly string[] = []): Promise<void> {
    const { terminals } = d
    if (!terminals) return
    const left = await d.runs.leftSessions()
    if (stopped) return
    for (const marker of openOf(left.keys())) run(marker, () => (asked.includes(marker) ? terminals.end(marker) : tryEnd(marker, terminals)))
  }

  const track = (job: Promise<void>) => {
    const done = job.catch(() => {}).finally(() => tries.delete(done))
    tries.add(done)
  }

  const repoOf = (id: string) => d.board().repos.find((r) => r.saved?.some((s) => s.id === id))

  return {
    async archive({ repoId, id, by, end }) {
      const found = await d.runs.find(id)
      if (!found) return { error: 'not a run' }
      const { run: saved, alone } = found
      if (saved.archivedAt !== undefined) return { moved: false }
      const repo = repoOf(saved.id)
      if (repo?.id !== repoId) return { error: 'not a run' }
      if (by === 'user' && !end && d.terminals) {
        const answers = await Promise.all(openOf(alone).map((m) => d.terminals!.check(m)))
        const why = WHYS.find((w) => answers.some((a) => a.state === w))
        if (why) return { error: 'session at work', why }
      }
      const outcome = await d.runs.archive(repo, saved.id, by === 'leave' ? 'finish' : 'user', d.now()).catch(() => {
        throw new NotSaved(saved, repo)
      })
      if (outcome === 'repeat') return { moved: false }
      if (outcome !== 'archived') return { error: outcome }
      track(endLeft(end ? alone : []))
      return { moved: true, run: saved, repo }
    },
    async restore(id) {
      const found = await d.runs.find(id)
      if (!found) return { error: 'not a run' }
      const repo = d.board().repos.find((r) => r.path === found.run.repoPath)
      const outcome = await d.runs.restore(id, d.sessions(), d.board().repos).catch(() => {
        throw new NotSaved(found.run, repo)
      })
      if (outcome === 'repeat') return { moved: false }
      if (outcome !== 'restored') return { error: outcome }
      return { moved: true, run: found.run, ...(repo ? { repo } : {}) }
    },
    seen: (ids) => d.runs.seen(ids),
    page: (id) => d.runs.page(id, d.board().repos, d.sessions()),
    start() {
      if (stopped || timer) return
      track(endLeft())
      timer = setInterval(() => track(endLeft()), d.retryMs ?? END_RETRY_MS)
      timer.unref()
    },
    stop() {
      stopped = true
      clearInterval(timer)
    },
    async settled() {
      while (tries.size > 0) await Promise.all(tries)
    },
  }
}
