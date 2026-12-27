// Whether a process that a test knew still runs. A process ID alone can't tell: Windows gives the ID of an ended
// process to a new one, often within seconds, and that can be a process of the restarted app itself
// (.openaflow/workflows/claude-pod/state/decisions/ci.md, run 51266865138). So a test keeps a time when the process ran for sure, and a process
// that started after that time is another one.

import { processStartTime } from '@openaflow/server/testing'

/** A process as a test knew it. */
export type KnownProcess = {
  pid: number
  /** A time when it ran for sure, in ms since the epoch: its own clock reading, or one taken while it answered. */
  ranAt: number
}

/** Node's clock can be a little behind the one that dates a process's start. */
export const CLOCK_SLACK_MS = 100

/** A process that runs now. */
export const knownNow = (pid: number): KnownProcess => ({ pid, ranAt: Date.now() })

/** Whether a process with this ID runs now. `EPERM`: it runs, and it isn't ours to signal. */
export const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0)
    return true
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === 'EPERM'
  }
}

/** The two reads of the rule. Its tests give their own. */
export type ProcessReads = { alive: (pid: number) => boolean; startTime: (pid: number) => number | undefined }

/**
 * Whether the process itself still runs, not a later one with its ID. A start time that can't be read counts as still
 * running, so a wait never passes on a guess; that is also the answer on Linux, where the ID alone is enough, because
 * Linux hands IDs out in order. On Windows a read takes about 0.8 s, and only a process that runs costs one: in a
 * wait, check what is cheap first, such as a port.
 */
export function stillRuns(p: KnownProcess, reads: ProcessReads = { alive, startTime: processStartTime }): boolean {
  if (!reads.alive(p.pid)) return false
  const started = reads.startTime(p.pid)
  // This way round, a line that lacks its time (NaN here) also counts as still running.
  return started === undefined || !(started > p.ranAt + CLOCK_SLACK_MS)
}
