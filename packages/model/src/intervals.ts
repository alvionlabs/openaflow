// Timings that the web page and the desktop shell share, so the two never drift apart.

/** How often live minutes recompute without a new Board: the page's clock and the shell's toast check. */
export const LIVE_TICK_MS = 30_000

/**
 * How often the page beats on its terminal port. The one definition: the pty host's protocol.ts re-exports it, and
 * the root test/one-page-beat.test.ts fails on a second binding of the name in any package.
 */
export const PAGE_BEAT_MS = 5_000
