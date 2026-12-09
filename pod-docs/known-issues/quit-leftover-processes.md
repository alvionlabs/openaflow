# Quit can leave a program running on Windows

Severity: medium
Status: open · found 2026-11-27 · `real-quit` run in task pre-v010-fixes (PR #172) · before release

**Who it affects:** Windows desktop app users. A program that a session starts in its first ~0.5 s, and whose parent then exits, can survive Quit. Linux with the default run wrapper (`systemd-run` scope) is not affected.

**What you see:** after Quit, a program from a session keeps running with no window. It can hold a port ("port already in use" for your next dev server), use memory, or lock files.

**How to reproduce:** not on demand; it is a timing race. Seen once in the `real-quit` test on Windows: `left: {"alive":[43076],"openPorts":[50090]}`. The current `real-quit` cases wait for the session's `in a job` log line, so they test only the steady state.

**Cause:** confirmed in code. Each session's job is assigned about 0.4–0.5 s after it starts (`packages/desktop/src/windows-jobs.ts`). Programs started before that are found by walking parent IDs. A program whose parent has already exited can't be linked to the session, so it never joins the job, and Quit doesn't end it. A crash in the same half second is the related gap B: [real-quit-app-crash-flaky-on-windows.md](real-quit-app-crash-flaky-on-windows.md).

**Workaround:** after Quit, end the leftover in Task Manager.

**Fix idea:** put the pty host itself in a kill-on-close job when it starts, before any session, so every session program is born inside it. A spike must first check that ConPTY (node-pty) can't leave the job. Full write-up with diagrams: [quit-leftover-processes.html](quit-leftover-processes.html).

**Evidence:** one `real-quit` test run on Windows (queue entry 2026-11-27); the cause traced in code. Not reported by a user.
