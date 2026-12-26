// The automatic check: on each new Board and every 15 s, sends `continue` to each toggled run whose stop is new, through
// the one send path (sessions/send-path.ts). The rules and why are in pod-docs/research/automatic-input.md.
// `runResume` and `isResuming` are the old `/resume` route's.

import { autoDue, isHostedSession, repoPathKey, type Board, type BoardRepo, type NewActionEntry, type ResumeResult } from '@openaflow/model'
import type { AutoContinueStore } from './auto-continue-store.ts'
import type { ClaudeRunner, ResumeWord, StartResult } from '../sessions/claude-runner.ts'
import type { WorkflowResolver } from '../repos/workflow-resolver.ts'
import type { SendPath } from '../sessions/send-path.ts'

/** How often the check runs with no new Board: idle depends on time passing. */
export const AUTO_TICK_MS = 15_000

export type ResumeDeps = {
  /** The current Board. */
  board(): Board
  /** Rebuilds the Board and sends it to every client (the watcher's `rebuild`). */
  rebuild(): Promise<void>
  log: { append(entry: NewActionEntry): Promise<boolean> }
  runner: Pick<ClaudeRunner, 'start' | 'isRunning'>
  store: AutoContinueStore
  /** The session's files have been quiet for a minute (session-activity.ts). */
  idle(repo: BoardRepo, session: string): boolean
  /** Sessions with a resume request starting now. */
  inFlight: Set<string>
  /** The bundled workflow a set-up repo's run loads. With none, a set-up repo's run fails as `workflow missing`. */
  workflows?: Pick<WorkflowResolver, 'forRepo'>
  /** The hooks plugin folder; `undefined` when the server has none (the browser build). */
  pluginDir?: string | undefined
  now?: () => number
}

/**
 * The plugin folders a `-p` run in `repo` loads, as a hosted session's (sprint default-workflow §6, the same rule as
 * session-routes.ts `workflowOf`). A repo without `.openaflow/` gets none, so its args stay today's. A set-up repo gets
 * the hooks plugin (when there is one) and its workflows' bundle as `workflowDir`, which the runner passes as both
 * `--add-dir` and `--plugin-dir`; or `missing` when there is no bundle or no resolver.
 */
function pluginsOf(repo: BoardRepo, d: Pick<ResumeDeps, 'workflows' | 'pluginDir'>): { plugins?: string[]; workflowDir?: string } | 'missing' {
  if (repo.model.openaflow !== true) return {}
  const bundle = d.workflows?.forRepo(repo.model.workflows)
  if (bundle === undefined) return 'missing'
  return { ...(d.pluginDir === undefined ? {} : { plugins: [d.pluginDir] }), workflowDir: bundle.dir }
}

/** A resume request or a running child already holds this session. */
export const isResuming = (d: Pick<ResumeDeps, 'inFlight' | 'runner'>, session: string) => d.inFlight.has(session) || d.runner.isRunning(session)

/**
 * Starts the runner (a throw is a failed start) and logs one entry, whatever the result. A session in the app's
 * terminal host, in any state, never gets a `-p` send: the runner doesn't start, and the entry is `failed`, `hosted session`.
 * A set-up repo with no bundle doesn't start either: `failed`, `workflow missing`.
 */
export async function runResume(
  d: Pick<ResumeDeps, 'runner' | 'log' | 'workflows' | 'pluginDir'>,
  r: { repo: BoardRepo; run: string; session: string; word: ResumeWord; auto: boolean },
): Promise<ResumeResult> {
  let start: StartResult
  const plugins = pluginsOf(r.repo, d)
  if (isHostedSession(r.repo, r.session)) {
    start = { outcome: 'failed', message: 'hosted session' }
  } else if (plugins === 'missing') {
    start = { outcome: 'failed', message: 'workflow missing' }
  } else {
    try {
      start = await d.runner.start({ session: r.session, word: r.word, cwd: r.repo.path, ...plugins })
    } catch (err) {
      start = { outcome: 'failed', message: err instanceof Error ? err.message : String(err) }
    }
  }
  const entry: NewActionEntry = { action: 'resume', repoId: r.repo.id, repo: r.repo.name, target: `${r.run} · ${r.word}`, result: start.outcome, reply: r.word, auto: r.auto }
  if (start.message !== undefined) entry.message = start.message
  const logged = await settle(() => d.log.append(entry))
  const out: ResumeResult = { outcome: start.outcome, logged: logged === true }
  if (start.message !== undefined) out.message = start.message
  return out
}

export type AutoContinue = {
  /** Sends what's due now. Resolves when every send it started has finished. */
  check(): Promise<void>
  /** Checks now, on each new Board, and every 15 s. */
  start(): void
  stop(): void
  /** Resolves when every check started so far has finished. */
  settled(): Promise<void>
  /** A send is due for this toggle, and half-typed text in the terminal holds it. */
  isHeldByDraft(path: string, run: string): boolean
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

export function createAutoContinue(d: AutoContinueDeps): AutoContinue {
  const onError = d.onError ?? ((err: unknown) => console.error('openaflow auto-continue:', err))
  const now = d.now ?? Date.now
  let unsubscribe: (() => void) | undefined
  let timer: ReturnType<typeof setInterval> | undefined
  const pending = new Set<Promise<void>>()
  /** The toggles whose due send a draft holds. */
  const held = new Set<string>()
  const nameOf = (path: string, run: string) => `${path}\n${run}`

  async function checkNow(send: NonNullable<AutoContinueDeps['send']>): Promise<void> {
    if (d.owner && !d.owner()) return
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

  function check(): Promise<void> {
    if (!d.send) return Promise.resolve()
    // From a timer, a throw here would crash the server.
    const done = checkNow(d.send).catch(onError)
    pending.add(done)
    void done.finally(() => pending.delete(done))
    return done
  }

  return {
    check,
    start() {
      if (timer !== undefined) return
      void check()
      unsubscribe = d.subscribe(() => void check())
      timer = setInterval(() => void check(), d.tickMs ?? AUTO_TICK_MS)
    },
    stop() {
      if (timer !== undefined) clearInterval(timer)
      timer = undefined
      unsubscribe?.()
      unsubscribe = undefined
    },
    settled: async () => {
      while (pending.size > 0) await Promise.all(pending)
    },
    isHeldByDraft: (path, run) => held.has(nameOf(path, run)),
  }
}

/** Runs `fn`; a throw is `undefined`. */
async function settle<T>(fn: () => Promise<T>): Promise<T | undefined> {
  try {
    return await fn()
  } catch {
    return undefined
  }
}
