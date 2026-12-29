# A few tests can time out on a busy machine

_Found: 2026-12-21 · sprint layouts-run-screen, slice N1. Fixed for `board-service.test.ts` on 2026-12-22; open for the tests listed below._

**Symptom:** a test that takes under 1 s alone passes its 30 s limit while other work, such as other test runs, uses the machine. The change under test touched no code near it.

**Fixed: `board-service.test.ts`, transcript cache, "byte for byte".** The cause was the number of disk calls, not a hang:

- One Board build reads every doc of the repo from disk, one call after another: about 160 calls for the sample repo, 137 of them for its docs. The test built the Board 24 times, so it made 4,132 calls in a row.
- With one script creating, renaming, deleting, and reading files at the same time, each call took about 7 ms and not 0.1 ms. The test then took up to 29 s. All 24 builds were slow (0.5 to 1.8 s each), and no single call took over 0.14 s. The build starts no process and has no timed wait.
- Large writes alone did not slow the test. Creating and deleting many small files did, and a full CPU made it worse.

The test is now four tests on a sample repo of three docs, with every comparison kept. The longest makes 648 calls and took 8 s at most under the same load. `sideload edges`, which builds the Board 10 times, uses the same small repo. In a new test with many builds, use `smallRepo`.

**Still open, cause not proved:** each of these failed once or twice in a full run and passed alone.

- `packages/server/test/owned-pids.test.ts`
- `packages/web/src/vite-config.test.ts` (`keeps NO_FRAMING on the page`, 30 s, in the first full run after a fresh install)
- `packages/desktop/src/terminal/windows-jobs.test.ts` (its `afterAll` hook, 30 s)
- `packages/server/test/repo-id-clash.test.ts`
- `packages/server/src/http/routes/resolve-routes.test.ts`
- `packages/server/src/board/watcher.test.ts`
- `packages/web/src/screens/runs/runs-screen.test.ts` (`Open terminal … › send`, a wait of 1 s, 2026-12-29)
- `packages/server/src/sessions/claude-runner.test.ts` (see also [claude-runner-test-failed-once](claude-runner-test-failed-once.md))

**What to do:** run the failed file alone, for example `pnpm vitest run packages/server/test/owned-pids.test.ts`. If it passes, also run `pnpm build`, because `pnpm verify` stops at a failed test, before its build step. Then report the test's name and its error, and go on. Don't run the whole suite again: that adds load to the machine and proves nothing about the test. If it fails alone, the failure is real: look into it.
