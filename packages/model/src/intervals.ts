// Timings that the web page and the desktop shell share, so the two never drift apart.

/** How often live minutes recompute without a new Board: the page's clock and the shell's toast check. */
export const LIVE_TICK_MS = 30_000

/**
 * How often the page beats on its terminal port. The same value as `PAGE_BEAT_MS` in the pty host's protocol.ts,
 * which imports no package: the desktop's terminal-port test keeps the two equal.
 */
export const PAGE_BEAT_MS = 5_000
