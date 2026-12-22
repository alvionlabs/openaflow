# Two server tests can fail on a busy machine

_Found: 2026-12-21 · sprint layouts-run-screen, slice N1_

**Symptom:** with five engineers at work on one Windows machine, a full `pnpm verify` failed in `owned-pids.test.ts` and `board-service.test.ts`. The slice had changed no server code.

**Likely cause:** not proved. Both tests pass alone, and a second full `pnpm verify` on the same commit passed.

**What to do:** run the failed file alone. If it passes, run the full `pnpm verify` once more and report both results. A second failure is real: look into it.
