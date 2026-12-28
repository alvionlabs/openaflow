# The release workflow tests need PowerShell

_Found: 2026-12-28 · sprint run-end, slices M1 and E1. Outcome: removed for pod runs, by a portable copy on `PATH`._

**Applies to:** a full `pnpm test` or `pnpm verify` on a Linux machine with no `pwsh`

**Symptom:** 11 tests in `packages/desktop/test/repo-checks/release-workflow.test.ts` fail with `spawn pwsh ENOENT`.

**What to do:** put a portable PowerShell for Linux (the `tar.gz` from its GitHub releases, unpacked in a scratch folder) on `PATH`, and run that file again. The failure says nothing about your change.
