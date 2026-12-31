// Timings that the web page and the desktop shell share, so the two never drift apart.

/** How often live minutes recompute without a new Board: the page's clock and the shell's toast check. */
export const LIVE_TICK_MS = 30_000

/**
 * How long a live session can go without a sign from Claude before it needs you: from its start to its `SessionStart` line,
 * and from there to the prompt that the start carried. Twice the slowest start in the app's own records (4.7 s, a Resume
 * that may have had a question). The slowest one measured without a question took 2.4 s (decisions.md, 2026-12-30).
 */
export const WAITING_AFTER_MS = 10_000

/** How long the server waits for the terminal's answer to a start. After it, the session no longer reads as starting. */
export const START_ANSWER_MS = 30_000

/**
 * How often the page beats on its terminal port. The one definition: the pty host's protocol.ts re-exports it, and
 * the root test/one-page-beat.test.ts fails on a second binding of the name in any package.
 */
export const PAGE_BEAT_MS = 5_000
