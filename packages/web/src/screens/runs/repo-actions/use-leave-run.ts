import { useEffect, useRef } from 'react'
import type { RunSummary } from '@openaflow/model'
import { postArchive, type ArchiveBody, type ArchiveReply } from '../terminal/archive-client.ts'

/** How long a finished run that is still there waits for the next try. */
export const LEAVE_RETRY_MS = 30_000

export type LeaveRuns = {
  /** The runs of the newest Board, and the one whose page is open. The page's clock calls it too, so a new try needs no Board. */
  update(runs: readonly RunSummary[], open: RunSummary | undefined): void
  stop(): void
}

/**
 * Moves each finished run whose page isn't open to the Archive. A run has one try at a time. One that still shows 30 s
 * after the answer, whatever that was, gets another. A server that saves no runs ends the tries.
 */
export function createLeaveRuns(post: (body: ArchiveBody) => Promise<ArchiveReply> = postArchive): LeaveRuns {
  const tried = new Set<string>()
  const timers = new Set<ReturnType<typeof setTimeout>>()
  let stopped = false
  return {
    update(runs, open) {
      if (stopped) return
      const left = runs.flatMap(({ repoId, id, finishedAt }) => (id === undefined || finishedAt === undefined || id === open?.id ? [] : [{ repoId, id }]))
      for (const { repoId, id } of left) {
        if (tried.has(id)) continue
        tried.add(id)
        void post({ repoId, id, by: 'leave' }).then((reply) => {
          if (!reply.ok && reply.message === 'no run store') stopped = true
          if (stopped) return
          const timer = setTimeout(() => {
            timers.delete(timer)
            tried.delete(id)
          }, LEAVE_RETRY_MS)
          timers.add(timer)
        })
      }
    },
    stop() {
      stopped = true
      for (const timer of timers) clearTimeout(timer)
    },
  }
}

/** Leaving the page of a finished run, and a finished run whose page was never open. `open`: the run of the page, in any of its views. */
export function useLeaveRun(runs: readonly RunSummary[], open: RunSummary | undefined): void {
  const leave = useRef<LeaveRuns>(undefined)
  useEffect(() => {
    const flow = createLeaveRuns()
    leave.current = flow
    return () => flow.stop()
  }, [])
  useEffect(() => leave.current?.update(runs, open), [runs, open])
}
