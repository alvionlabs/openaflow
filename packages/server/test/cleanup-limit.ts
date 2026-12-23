// Vitest puts `hookTimeout` on an `afterEach`, but no limit on a fixture's teardown. Without one, a process that never
// ends would hang the whole run with no result.

/** The same bound as `hookTimeout` in vitest.config.ts: it only catches a hang. */
const CLEANUP_MS = 30_000

/** Runs a fixture's cleanup, and fails the test when it takes longer than `ms`. */
export async function cleanupInTime(cleanup: () => Promise<void>, ms = CLEANUP_MS): Promise<void> {
  let timer: NodeJS.Timeout | undefined
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`the test's cleanup did not end in ${ms} ms`)), ms)
  })
  try {
    await Promise.race([cleanup(), late])
  } finally {
    clearTimeout(timer)
  }
}
