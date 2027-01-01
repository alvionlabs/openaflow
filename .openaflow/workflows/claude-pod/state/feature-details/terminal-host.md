# Terminal host

## What it is

The desktop app runs each `claude` session in its own process, the pty host. A session lives in the host, not in the window, so it outlives a reload, a hidden or closed window, and a server crash. The window reads and types through a `MessagePort`. The server starts sessions and keeps their records ([hosted-sessions.md](hosted-sessions.md)); the page shows them in the Terminal tab. Windows and Linux are real targets; the browser build has no terminal.

## How it works

```mermaid
flowchart LR
  Web[Terminal tab] -->|New session| Server[Server routes]
  Server -->|start, list, sweep| Main[Electron main]
  Main -->|start, kill, flush| Host[Pty host: node-pty + xterm buffer]
  Web <-->|MessagePort: replay, data, input, resize| Host
  Host -->|exit, heartbeat| Main
  Main -->|quit, leftovers| Ender[Session ender]
```

- **Host** (`packages/pty-host`): a second `utilityProcess` with `node-pty@1.2.0-beta.18` (pinned) and a headless xterm per session. `started` waits for the pid (about 1 s on Windows). It beats every 5 s. Scrollback comes from the start spec (default 5,000).
- **Window port** (`terminal-port*.ts`): only the app window's main frame gets one. It may only `beat`, `attach`, `detach`, `input`, `resize`, `ack`; it can't ask for a send. A message type of main's own answers `not allowed`, and any other `bad message`. `attach` sends one `replay`, then live `data`, so a window sends `resize` first.
- **Flow control** (`session.ts`): a port over 100,000 unacked characters pauses the pty; it resumes once every port is under 5,000. The page beats on its port every 5 s (`PAGE_BEAT_MS`, defined once in model's `intervals.ts`; `protocol.ts` re-exports it). A port silent for 150 s (`DEAD_PORT_MS`), beats included, is dead: it counts toward neither rule until it speaks again, from 0.
- **Sizes on Windows** (`session.ts`, `conpty.ts`): after each new size, the console (ConPTY) sends its whole screen for that size, from the top. The host gives it one size at a time, and its terminal takes that size where the screen starts in the output, or after 1 s without one. That screen has exactly as many rows as the size, so a program's own frame for the size before isn't taken for it. A frame that has too few rows so far, or has them but no end mark yet (a last row that fills the width counts as one), is held back for 100 ms and 200,000 characters at most, because the rest can come in the next read. Both waits stop while flow control pauses the pty. The start of an escape sequence is held back until its end comes. A `size` message tells the window, whose terminal follows the host's. `replay` carries the host's size and the Windows build for xterm's `windowsPty`. On Linux and macOS the window sizes its own terminal.
- **Starter** (`pty-host-starter.ts`): forks the host after the server is ready, watches the beat (`unresponsive` at 11 s), and restarts a dead host up to 5 times. After that it is `failed`.
- **Saved screens**: the host writes each screen to `<config>/screens/<marker>.txt` every 10 s, at exit, and at quit (0600).
- **Ending sessions** (`session-ender.ts`, `quit-sequence.ts`, `windows-jobs.ts`): a quit asks first. A yes flushes screens, runs the record's stop command, then SIGHUP, SIGTERM, SIGKILL on the pty group, its descendants, and anything with the run marker in its env. Windows uses a Job Object helper.
- **Hooks plugin** (`packages/hooks-plugin`): `record.sh` (POSIX `sh`) appends each hook event to `<config>/hooks/<marker>.jsonl`, folder 0700, file 0600. It also records `StopFailure` (an API error) and `Interrupt` (Claude Code 2.1.335 or later).
- **App input** (`session.ts`, `typing-log.ts`): the server asks, through main, for `keys`, `type`, `enter`, `release`. `type` takes only the three send texts, refuses if you typed since `keys`, and holds your input 3 s at most. The host logs the time and kind of each key, in memory, never the text ([resume.md](resume.md)).
- **Start command** (`session-command.ts`): `claude --session-id <id> --plugin-dir <dir> "/pod:<skill> <text>"`. No print, permission, or model flag. A set-up repo also gets its workflow's flags ([hosted-sessions.md](hosted-sessions.md)).

**Worked example.** You pick Plan and type "add tags". The server saves a `starting` record and sends `start` with the argv. Main asks the host, which spawns `claude` in the repo and answers `started` with its pid. The tab attaches and replays. The `SessionStart` hook line marks the record hooked. Kill the host: the record reads `stopped · terminals restarted`, and Resume runs `claude --resume`.

## Why it's this way

- **Own process, not the main process:** a server crash or reload never ends a session, and a node-pty crash never takes the board down. Terminal bytes skip main.
- **node-pty upstream, pinned** ([decision](../decisions.md#2026-11-13--keep-node-pty-after-the-windows-test-human-decision)): VS Code's terminal runs on it. Turned down: forks with prebuilds and `zigpty`; `@lydell/node-pty` is the fallback.
- **One narrow automatic input** (run-from-board, replaces "no automatic input"): only the send path types, only three texts, one Enter ([automatic-input.md](../research/automatic-input.md)). The start skill still goes in the start argument.
- **Quit asks, then ends the tree:** a session's dev servers would otherwise outlive the app. Turned down: leaving them running.
- **Linux as an AppImage:** no root, updatable in place. Turned down: `.deb`, `.rpm`, Flatpak.

## Watch out

- A quit ends every process the session started, dev servers included.
- A `--test-hooks` build exposes `__openaflowTest.terminals`. Never ship or install one; `release:check` refuses it.
- Tests use a fake `claude` behind `OPENAFLOW_CLAUDE_BIN`. `real-claude-start` needs `OPENAFLOW_REAL_CLAUDE=1` and its own signed-in `OPENAFLOW_REAL_CLAUDE_CONFIG_DIR`. Never use `~/.claude`.
- Never stop `openaflow-run-*` scopes by wildcard: your own sessions use that prefix.
- A kill while a session waits for its pid can let the program run a moment on Windows.
- On Windows a program's children can start before the job assign (0.4-1.4 s); the helper adds them later. The helper's C# travels encoded; keep its command line under 24,000 characters.
- `pnpm test:electron <name>` matches by substring: `real-terminal` also runs `real-terminal-tab`.
- A window hidden to the tray runs its timers once a minute after about 1 minute hidden, so its beats come 60 s apart. `DEAD_PORT_MS` must stay over two of those gaps, or a live hidden window loses flow control.
- On Windows, never resize a terminal ahead of the console: a screen for 34 rows on a terminal of 30 scrolls four rows away, and the next screen shows them again. Neither xterm's `windowsPty` nor an empty write queue prevents that.
- On Windows, a new width can still lose some lines above the screen, or show one twice, when long lines wrap or output runs: the console and xterm wrap them differently.
- Not in CI: `real-layout` (run it by hand), and every real-`claude` proof. The Windows hand checks are in the queue.

## History

- 2026-11-14 · host-core N1: node-pty proved in Electron, unpackaged and packaged; test hooks and the Electron harness.
- 2026-11-14 · host-core C1: `real-start` (the app starts on Linux and its server follows it) and the folder bridge test on Linux.
- 2026-11-14 · host-core K1: the hooks plugin and the hook-state reader.
- 2026-11-14 · host-core H1: the full host protocol: attach and replay, input, resize, flow control, heartbeat, kill, dispose, list.
- 2026-11-14 · host-core S1: the starter (ready wait, heartbeat, 5 restarts, stop) and the window link.
- 2026-11-14 · host-core P1: the Linux AppImage, the release workflow's Linux build, and `verify (ubuntu-latest)`.
- 2026-11-14 · host-core A1: the start command and the skill list, proved with real `claude` on Linux.
- 2026-11-14 · host-core E1: `real-terminal`, the `electron` CI jobs on both systems, and this page.
- 2026-11-14 · terminal-tab X1: `real-claude-start` runs only with `OPENAFLOW_REAL_CLAUDE_CONFIG_DIR`, a separate signed-in Claude Code config folder it gives `claude` as `CLAUDE_CONFIG_DIR`. It refuses `~/.claude`, the home folder, and the caller's own `CLAUDE_CONFIG_DIR`, and says why it skips. Proofs added for `SessionStart` around the trust prompt and the tool hooks; not run yet.
- 2026-11-15 · terminal-tab E2: `real-session` (hosted sessions through the routes, with a fake `claude`, unpackaged and packaged; the Windows npm shim and `cmd.exe` routes), the harness's `dir` option, and its CI steps.
- 2026-11-15 · session-life X2: `real-quit` and `real-resume` with the `life-claude.mjs` fixture, their CI steps (`real-resume` also packaged), the real-`claude` Resume proof (not run yet), and the harness reads main's process once, at launch.
- 2026-11-15 · session-life W3-fix: on Windows, the job helper also puts the children a session started before its assign in the job, so a quit and a crash end them. The harness's `pid`, `exited()`, and fallback kill act on main, not on Playwright's `cmd.exe`. On Windows, `real-quit` prints each child's spawn time and the job lines.
- 2026-11-15 · settings W1-fix: on Windows, a session whose program ended before its job assign (a host crash while the helper starts) keeps its job, and its children join by parent pid, so close and the helper's exit end them. A failed assign names its Win32 call. `real-quit` › `host crash before the job`, and the fixture's `early-gate`.
- 2026-11-15 · settings H3: a session's scrollback comes from `StartSpec.scrollback`, with `bad scrollback` after `bad screen file`; absent, the host's own value.
- 2026-11-18 · settings X3: `real-settings` with the `settings-claude.mjs` fixture; `real-folder-bridge` and `real-settings` join both `electron` CI jobs.
- 2026-11-19 · plan fix: `record.sh` keeps the hooks folder 0700 and the hook file 0600 on POSIX (`record.test.ts` › `record.sh file modes`).
- 2026-11-19 · plan terminal-host complete · rewrote this page to the current state; plan fix keeps the hook file private · [report](../reports/terminal-host.html), [PR #155](https://github.com/alvionlabs/openaflow/pull/155)
- 2026-11-27 · task pre-v010-fixes · tested: `real-quit` › `quit ends an orphan` (a grandchild whose parent ended before the quit) and › `quit ends a child with its own console` (Windows; `Start-Process -WindowStyle Hidden`, its own conhost.exe; skipped with a printed reason elsewhere). Both start their children after the session joins its job; on Windows both pass. `life-claude.mjs` gained the `orphan` and `console` kinds and each child's `ppid`.
- 2026-12-06 · task pty-page-beat · the page beats on its port every 5 s, and a port silent for 150 s is dead at any count, so a dead window no longer keeps a paused session paused. Replaces the 30 s stale rule over 100,000. The 150 s comes from beats measured 60 s apart in a hidden window (Windows, Electron 45).
- 2026-12-13 · task page-beat-once · `PAGE_BEAT_MS` is defined once, in model's `intervals.ts`: pty-host's `protocol.ts` re-exports it, with model as a devDependency and pty-host → model in `ALLOWED`. `test/one-page-beat.test.ts` fails on a second binding of the name in any package (a declaration in a list, a destructured name, a function, a class, an enum, a parameter, or an alias); the desktop equality test is gone. Model's `"sideEffects": false` lets esbuild drop all model code it doesn't use, so `pty-host.cjs` stays byte-identical to the build before.
- 2026-12-23 · task fewer-desktop-tests · changed: with `OPENAFLOW_PACKAGED_APP`, `real-resume` runs one test, `resume args`. The other tests repeat the unpackaged run.
- 2026-12-26 · run-from-board · the host types the app's word with your keys held, logs key kinds, and records errors and interrupts · [report](../reports/run-from-board.html)
- 2026-12-31 · task windows-line-twice ([#349](https://github.com/alvionlabs/openaflow/issues/349)) · on Windows, the host's and the window's terminals take a new size only where the console's screen for it starts, so quick resizes no longer show lines twice. Recorded on build 26100.
- 2026-12-31 · task wide-text-saved-screen · a wrapped line of wide characters has no gap of spaces in the saved screen: its rows join with only the cells that were written, also after a wider size.
