// The process IDs of the fake programs a test starts (`fake-claude.mjs` and the like), and the cleanup that ends
// them. Each fake appends its process ID to one file when it starts.

import { existsSync, readFileSync } from 'node:fs'

/** Whether a process with this ID runs now. `EPERM`: it runs, and it isn't ours to signal. */
export const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0)
    return true
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === 'EPERM'
  }
}

/** Every fake that started, in start order, from the file each one appends its process ID to. */
export const startedPids = (file: string): number[] =>
  existsSync(file) ? readFileSync(file, 'utf8').split('\n').filter(Boolean).map(Number) : []

/** Ends every fake in the file that still runs, and resolves once none runs. Rejects after `ms`. */
export async function stopFakes(file: string, ms = 20_000): Promise<void> {
  const pids = startedPids(file)
  for (const pid of pids) {
    try {
      if (alive(pid)) process.kill(pid)
    } catch {
      // Gone already.
    }
  }
  const end = Date.now() + ms
  while (!pids.every((pid) => !alive(pid))) {
    if (Date.now() > end) throw new Error(`fakes still running after ${ms} ms: ${pids.filter(alive).join(', ')}`)
    await new Promise((r) => setTimeout(r, 25))
  }
}
