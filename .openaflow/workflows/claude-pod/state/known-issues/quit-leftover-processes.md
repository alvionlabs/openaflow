# Quit can leave a program running on Windows

Severity: medium
Status: fixed at Quit and at a crash of the app · found 2026-11-27 · `real-quit` run in task pre-v010-fixes (PR #172) · fixed 2026-12-08 in task quit-leftover (PR https://github.com/alvionlabs/openaflow/pull/180) · two limits stay (below)

**Who it affects:** Windows desktop app users. Before the fix, a program that a session started in its first ~0.5 s, and whose parent then exited, could survive Quit. Linux with the default run wrapper (`systemd-run` scope) is not affected.

**What you see:** after Quit, a program from a session keeps running with no window. It can hold a port ("port already in use" for your next dev server), use memory, or lock files.

**How to reproduce:** before the fix, not on demand; it was a timing race. Seen once in the `real-quit` test on Windows: `left: {"alive":[43076],"openPorts":[50090]}`. Now two `real-quit` cases start such programs first thing, hold the session's job assign back 5 s (the `delayAssigns` test hook), and check that Quit and a crash of main end them: only the app job can. Without the app job they fail with `left: …`.

**Cause:** each session's job was assigned about 0.4–0.5 s after it started, because the helper started (cold) at the first assign (`packages/desktop/src/terminal/windows-jobs.ts`). The helper now starts with the app, so an assign lands about 30 ms after a session starts; a cold or busy helper can still be slower. Programs started before that are found by walking parent IDs. A program whose parent has already exited can't be linked to the session, so it never joined the job, and Quit didn't end it. A crash in the same half second was the related gap B: [real-quit-app-crash-flaky-on-windows.md](real-quit-app-crash-flaky-on-windows.md).

**Fix:** the job helper puts each pty host in one kill-on-close outer job before the host gets any request (`hold`, and the starter's `prepare` gate). Every session program, its console host, and all their children are born inside it. They can't break away (error 5). When the app exits, or crashes, the helper exits and Windows ends everything in the outer job. The per-session jobs nest inside it. Full write-up with diagrams: [quit-leftover-processes.html](quit-leftover-processes.html).

**Limits that stay:**
- Ending one session closes only its own job. A program it started in its first 0.5 s, whose parent then exited, runs on until Quit. The human accepted this (2026-12-08): a fix needs the program created inside its job (a node-pty change or a native launcher).
- A program that WMI (`Win32_Process.Create`), Task Scheduler, or another service starts is not a child of the host, so no job holds it, and Quit doesn't end it. No fix.

**Workaround:** for a limit above, end the leftover in Task Manager.

**Evidence:** the spike in task quit-leftover (2026-12-08) measured the outer job on Windows 11 with Electron 45 and node-pty: every console and child in it, breakaway refused with error 5, nested session jobs, and nothing left 3 s after main was killed. The tests are listed in the HTML page's Status.
