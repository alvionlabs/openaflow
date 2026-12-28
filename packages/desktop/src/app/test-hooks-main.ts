// Only a test-hooks build calls this (`pnpm package --test-hooks`, or the Electron harness). Every other build drops
// it at bundle time, and the release check refuses a main.cjs that holds its name. The rules are in
// .openaflow/workflows/claude-pod/state/sprints/archive/host-core.md (§6).

import type { SessionInfo, StartSpec } from '@openaflow/pty-host/protocol'
import type { PtyHostStarter } from '../terminal/pty-host-starter.ts'
import type { QuitAnswer, QuitQuestion } from '../quit/quit-sequence.ts'
import type { JobControl } from '../terminal/windows-jobs.ts'

export type TestTerminals = {
  start(spec: StartSpec): Promise<{ pid: number }>
  snapshot(id: string): Promise<string | null>
  list(): Promise<SessionInfo[]>
  kill(id: string): Promise<void>
  /** The current host's process ID; it changes after a restart. */
  hostPid(): number | undefined
}

/** The quit question's answer in a test-hooks build, which never opens the native box. */
export type TestQuit = {
  /** The answer to the next question only; every later one is `end` again, so the harness's `close()` still quits. */
  answer(a: QuitAnswer): void
  /** Each question so far, in order. */
  asked(): QuitQuestion[]
}

/** Windows' job control in a test-hooks build. */
export type TestJobs = {
  /**
   * Holds each later session assign back this long, so a session's early children are born before its job: then only
   * the app job, which holds the pty host, can end the ones whose parent ended (real-quit). 0 ends the delay.
   */
  delayAssigns(ms: number): void
}

/** The system browser in a test-hooks build: each URL main would open, in order. None opens. */
export type TestExternal = { opened(): string[] }

type Hooks = { __openaflowTest?: { terminals?: TestTerminals; quit?: TestQuit; jobs?: TestJobs; external?: TestExternal } }

/**
 * Sets `globalThis.__openaflowTest.external` and returns the stand-in for `shell.openExternal`: it records the URL
 * and opens nothing, so a real test never starts a browser (file-viewer §8).
 */
export function recordExternalOpens(): (url: string) => void {
  const g = globalThis as Hooks
  g.__openaflowTest ??= {}
  const opened: string[] = []
  g.__openaflowTest.external = { opened: () => [...opened] }
  return (url) => void opened.push(url)
}

/**
 * Sets `globalThis.__openaflowTest.terminals`, `.quit`, and on Windows `.jobs`, which a Playwright test reaches with
 * `app.evaluate`. Returns the quit question's stand-in, and the job control for the session roster and ender.
 */
export function installTestHooks(starter: PtyHostStarter, jobs?: JobControl): { quitAnswer(q: QuitQuestion): Promise<QuitAnswer>; jobs?: JobControl } {
  const g = globalThis as Hooks
  g.__openaflowTest ??= {}
  let next: QuitAnswer = 'end'
  const asked: QuitQuestion[] = []
  g.__openaflowTest.quit = {
    answer(a) {
      if (a !== 'end' && a !== 'cancel') throw new Error('quit answer must be end or cancel')
      next = a
    },
    asked: () => [...asked],
  }
  g.__openaflowTest.terminals = {
    start: (spec) => starter.startSession(spec),
    snapshot: (id) => starter.snapshot(id),
    list: () => starter.list(),
    kill: (id) => starter.kill(id),
    hostPid: () => starter.pid(),
  }
  let assignDelayMs = 0
  if (jobs) g.__openaflowTest.jobs = { delayAssigns: (ms) => void (assignDelayMs = ms) }
  const hooked: JobControl | undefined = jobs && {
    ...jobs,
    async assign(id, pid, since) {
      if (assignDelayMs > 0) await new Promise((r) => setTimeout(r, assignDelayMs))
      return jobs.assign(id, pid, since)
    },
  }
  return {
    ...(hooked ? { jobs: hooked } : {}),
    quitAnswer: async (q) => {
      asked.push(q)
      const a = next
      next = 'end'
      return a
    },
  }
}
