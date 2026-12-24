# real-quit's app crash test fails now and then on Windows CI

Severity: medium
Status: fixed · found 2026-11-15 · seen again on PR #157 (run 44643647866) · fixed 2026-12-08 in task quit-leftover (PR https://github.com/alvionlabs/openaflow/pull/180)

**Who it affects:** anyone reading Windows CI. Users too: before the fix, a Windows app crash in the first ~0.5 s of a session could leave the session's child processes running.

**What you see:** `e2e (windows-latest)` fails (called `electron (windows-latest)` before 2026-11-19, so older logs use that name) `real-quit › app crash leftovers` with `timed out waiting for the leftover child ended`. `desktop.log` has no `session … in a job` line for that session. The same commit can pass in the next run.

**How to reproduce:** before the fix, not on demand. It was a timing race: the test crashes the app before the Windows job helper's first assign lands (0.4–0.5 s after a session starts).

**Cause:** a known gap, queued as "before hosting" (queue 2026-11-15, settings W1-fix). When main crashed before the session was in a job, the next start's sweep had only the session id, with no pid or start time, so it couldn't find the leftovers.

**Workaround:** none needed now. If this exact failure comes back, it is a new break: read `desktop.log` for `terminal host … in the app job`.

**Fix:** the outer job of [quit-leftover-processes.md](quit-leftover-processes.md). The pty host joins it before any session starts, so every session program is born inside it. The job helper is main's child: when main crashes, the helper's input ends, it exits, and Windows ends everything in the outer job. The leftovers end with main, before the next start. The job helper now also starts with the app, so a session usually joins its own job before its program runs. `real-quit › app crash in the first 0.5 s` checks it, with the session's job assign held back 5 s by the `delayAssigns` test hook, so only the outer job can end the leftover. The idea of a sweep by pid and start time (`start-server.ts`, `terminal-channel.ts`) was dropped by the human (2026-12-08): it would help only when the outer job failed, and that mostly means the helper failed too.

**The same message with another cause (2026-12-23):** in run 51266865138 the leftover child had ended, but Windows had given its process ID to the restarted app's terminal host, and the test checked the ID only. The tests now check that it is the same process (`packages/desktop/test/known-process.ts`), so this message again means a child that lives on.

**Evidence:** PR #157's pull_request run failed it, while the push run on the same commit (`610f97c`) passed. Details: [decisions/ci.md](../decisions/ci.md).
