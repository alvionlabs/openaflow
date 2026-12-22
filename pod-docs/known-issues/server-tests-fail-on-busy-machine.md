# A few tests can time out on a busy machine

_Found: 2026-12-21 · sprint layouts-run-screen, slice N1_

**Symptom:** with five engineers at work on one Windows machine, a full `pnpm verify` failed in `owned-pids.test.ts` and `board-service.test.ts`. The slice had changed no server code.

**Also (2026-12-22, final review of plan shadcn-layouts):** `packages/web/src/vite-config.test.ts` (`keeps NO_FRAMING on the page`) timed out once at 30 s, in the first full run after a fresh install. The file alone passed three times, in under 1 s each, and three more full runs passed.

**Likely cause:** not proved. The tests pass alone, and a second full `pnpm verify` on the same commit passed.

**What to do:** run the failed file alone. If it passes, run the full `pnpm verify` once more and report both results. A second failure is real: look into it.
