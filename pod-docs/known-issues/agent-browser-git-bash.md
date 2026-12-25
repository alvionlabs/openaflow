# agent-browser hangs now and then on Windows

_Found: 2026-10-18 · sprint bootstrap-model, slice B1 · rewritten 2026-12-24_

**Symptom:** on the Windows machine, an `agent-browser` call sometimes doesn't return. In October 2026 it hung from Git Bash more often. On 2026-12-24, a whole session of calls from Git Bash had no hang.

**What to do:**
- Run it from Git Bash. When PowerShell captures its output, it can hang, also inside `Start-Job` or `Start-Process`.
- Send one command per call, and give each call a time limit (`timeout 20 agent-browser …`).
- After one hang, close the session and switch to `chrome-devtools-axi`. If neither works, report the browser checks as not done.
