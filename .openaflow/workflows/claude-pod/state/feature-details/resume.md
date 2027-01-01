# Resume

## What it is

The app moves a stopped run on by typing one word into the run's own live `claude` session: `continue`, `go`, or `/pod:autopilot <plan>`. You press **Continue**, **Go**, or **Resume autopilot**, or Auto-continue sends `continue`. An ended session gets **Resume** first. Desktop app only: the browser build has no terminal host. It starts no `claude -p`.

## How it works

```mermaid
sequenceDiagram
  participant C as Card or Auto-continue
  participant P as send-path.ts
  participant H as Terminal host
  participant S as Claude session
  C->>P: word and stop key
  P->>H: keys?
  P->>P: gate (disk, not the Board)
  P->>H: type the word, hold your keys (3 s at most)
  P->>P: wait 300 ms, gate again
  P->>H: one Enter
  S-->>P: UserPromptSubmit hook line (15 s at most)
  P->>P: compare its hash, log, rebuild
```

- **Which word** (`runStep` in `packages/model/src/send.ts`): none while any session of the run works or asks. The target is the session that touched the run last. A merged PR gives `continue`; a PR to merge, one that an agent still works on, or an unanswered `BLOCKED` gives nothing; an API error or interrupt gives `continue`; autopilot at its limit, or an empty conversation, gives `/pod:autopilot <plan>`.
- **Gate**, first failure is the reason: `unavailable`, `closed`, `asks`, `busy` (turn not stopped, or transcripts written in the last 60 s; a press skips the 60 s when nothing can still run), `changed` (the run is at another stop), `draft` (text may be in the input box), `typing` (Auto-continue only: a key in the last 30 s).
- **A press with no 60 s wait** (`rests` in `hook-state.ts`, `session-rest.ts`): the newest line of each prompted session of the terminal must be one of these. Auto-continue always waits.
  - A `Stop` whose `background_tasks` and `session_crons` are both there and empty, or list only background commands (`type: "shell"`).
  - After the end of the turn, a `SubagentStop` with the same empty lists. Claude Code runs short agents of its own after a turn, and an Esc stops the ones that Claude waited for. With work in its lists, or with no lists, the 60 s stay.
  - An `Interrupt` or a `StopFailure`, when no agent may be at work: the last `Stop` before it left nothing, no agent started in the last minute, and each transcript under `subagents/`, of any agent type, ended or is an hour old.
- **Outcomes:** `sent`; `blocked` (nothing typed); `left` (the word is in the box, no Enter); `differs` (Claude got another text); `unconfirmed` (no prompt line in 15 s). The last three are **trouble**: Auto-continue turns off for the run, the card and a toast say so, and nothing more goes to that session until its next prompt.
- **Auto-continue** (`autoDue`): only `continue` for a reply pod waits for, after a turn that ended by itself, once per stop key. Never while a background command may still run (`commands` in `hook-state.ts`), however long it is quiet: a command writes no transcript. Never after an error, interrupt, Resume, or `/clear`; never `go`; never restarts autopilot; a one-off run's merge only within 30 minutes.
- **Routes:** `POST /api/actions/send` (`repoId`, `run`, `word`, `key`) and `POST /api/actions/auto-continue`. The session comes from the Board, never from the request.
- **Toggles:** `<config dir>/auto-continue.json` keeps the last sent key and the newest 20 `answered` keys. When a run goes by another name, its toggle moves there, and the keys that it sent join that list. A trouble, or an off press, that still has the old name turns off the toggle of the same run under its new name (`turnOff` in the store), never one that another run has under the old name by then. The trouble's card moves to the new name too. One server per config folder runs the check (`auto-continue-owner.json`); it runs on each new Board and every 15 s.

**Worked example.** Pod hands back wave PR #78. You press **Merge** on the card. With Auto-continue on, the next check sends `continue` once, keyed `wave-merged:78`. With it off, the card shows **Continue**.

**Files:** `model/src/send.ts`; `server/src/sessions/send-path.ts` and `send-gate.ts`; `server/src/http/routes/send-routes.ts`; `server/src/auto-continue/`; `pty-host/src/session.ts` and `typing-log.ts`. Every input and its tests: [automatic-input.md](../research/automatic-input.md).

## On screen

How it looks and behaves. The rules that every screen shares are in `DESIGN.md`.

### Stop bar

- The stop bar takes the place of a terminal whose session ended, in the Terminal tab and in the side panel, over the faded last screen.
- It says three plain facts, from top to bottom:
  1. **Which work:** the run's name in bold, and its kind. Then why the Claude session stopped, with the session's dot, and when. A time on another day has its date.
  2. **Is it finished:** `Finished.`, `Not finished yet` with what it still waits for, or, for work with no PR, that only the user can say so.
  3. **What the buttons do:** Resume goes on with the same conversation. Archive moves the run out of the sidebar, and deletes nothing. When Resume can't start, the reason takes the place of its line.
- The buttons are in one row under the text: **Resume** as the main button, then **Archive** as `variant="outline"`. While one of them runs, both are off.
- On the page of a repo, a session that is in no run says so. It has no Archive.
- **A session that gets a run while the repo page shows it** stays there until the user leaves the page: the same terminal, the same focus, and nothing over it moves. The new run is in the sidebar. The stop bar then names that run, with **Resume** only: **Archive** is on the run's page.
- **Session list:** an archived run can leave its session open, and it then shows on the repo page. With more than one, a `Select` over the terminal lists each open session, newest first: the name of its run, and in muted text when it started. With one, there is no list. A pick leaves the focus on the list, so the next key never goes to Claude.

## Why it's this way

- **Into the live session, not `claude -p --resume`** (plan run-from-board): the app hosts the session, and a second process on it splits the conversation. Turned down: keeping `-p` for runs outside the app, which no longer show.
- **A send that isn't safe doesn't happen** (human): a wrong word can answer something you never saw. In doubt, typed text is a draft.
- **The word and Enter are two writes**, so Claude can't read them as a paste, and a state change between them leaves out the Enter.
- **The key is saved before the word is typed,** so a crash can't send one stop twice.
- **Resume and the word are two presses**, so you see the session before it gets input.
- **`go` only from a button** ([decision](../decisions.md#2026-10-21--go-only-from-a-button)); **off by default, per run** ([decision](../decisions.md#2026-10-21--a-continue-toggle-per-run)).

## Watch out

- An Esc also ends a subagent that Claude waited for, but its transcript has no end. Until its `SubagentStop` line comes with empty lists, it reads as one that may be at work, and the press waits for the 60 s.
- Only `send-path.ts` may call the channel's `type` or `enter`. A test holds this. The host accepts only the three texts, and a window's port can't ask.
- Two rare gaps: an Enter that picks from a menu (the `@` list) can leave text that goes out with the word; a dialog that opens in the last 300 ms may not be seen.
- After an update, a run whose last old-version send failed keeps Auto-continue on, but that stop isn't sent again. Press **Continue**.
- Old `resume-logs/` folders and `resume` log lines stay as they are.
- Tests use a fake `claude`, never a real one.
- **A toggle names a path, not an id:** `repoPathKey` (the normalized path, case-folded where the file system ignores case, with the drive letter always upper case). An id changes when a clash forms or ends, and another repo can take it, so never match a toggle by id. A toggle with no path (saved before this rule) reads off and sends nothing; it leaves the file at the next toggle change. Remove always forgets it, also for a repo a port claim still lists, so adding the folder again, or a claim ending, turns nothing back on. With no Remove, a claim-only repo whose claim ends reads off and reads on again when the claim comes back: the toggle was never turned off.
- **Unlisted runs:** the toggle route answers `404 not a run`, even to turn it off, unless the name is another one of a listed run; such a toggle stays in the file but never sends.
- **The start-time lookup costs about 0.8 s at a server's start.** It starts Windows PowerShell by its absolute path, with no window, and only when a live process holds the file. It reads `Win32_Process`, because `Get-Process` gives no start time for another account's process unless elevated. It blocks the start for up to 5 s.
- **Outside Windows, a reused process ID still reads as alive.** There is no lookup there, so the server logs `can't read when it started` and stays off until that process ends or you delete the file. The page shows no sign of this.

## History

- 2026-12-30 · task session-starts-at-once · changed: Resume starts with a read rule for the workflow folder in place of `--add-dir`, so it no longer asks to trust that folder.
- 2026-10-22 · resume-runs S1: the resume and auto-continue routes, the toggle store, the idle check, and the automatic check.
- 2026-10-22 · board-actions plan fix: the auto-continue toggle and `final-merged` now work on an archived plan after its final merge (the route answered `404 not a run`).
- 2026-10-23 · fix-answered-continue: `answered` is a sendable signal, so the Continue button and auto-continue resume a run once you answered what it stopped on.
- 2026-10-22 · board-actions · plan complete; final PR #33 passed review at round 2 after fix PR #34 · [report](../reports/board-actions.html)
- 2026-10-22 · fix-security-hardening: the runner drops every `ANTHROPIC_*` and `CLAUDE*` variable but `CLAUDE_CONFIG_DIR` (it dropped only the two key variables), starts `claude` and cmd.exe by absolute paths from absolute `PATH` entries only, and the spike uses the same env. Review fix: the child's `PATH` keeps only absolute entries, and on Windows `NoDefaultCurrentDirectoryInExePath=1` (a `node.bat` in the repo ran through an unreadable shim).
- 2026-10-25 · fix-background-loops: an automatic check that throws is logged and holds no session; the next check runs.
- 2026-10-26 · fix-resume-log-pruning: the runner keeps only the newest 20 resume logs; it never trimmed them.
- 2026-10-28 · calm-dashboard · the Auto-continue switch moved into the bar's ⋯ menu; Continue and Go sit on the reply in the Next step card or Waiting tab; the routes didn't change; final PR #54 passed review at round 1 · [report](../reports/calm-dashboard.html)
- 2026-11-02 · fix-repo-id · toggles are stored by repo path, so an id change or a same-id repo never moves one (a toggle with no path reads off, once); a send needs a session whose own file has its `cwd` in the repo. Remove forgets a repo's toggles.
- 2026-11-02 · outside-terminal T1: in production the runner takes its `claude` and its env from the tool finder at each start, so a resume works with an empty inherited `Path`.
- 2026-11-02 · outside-terminal C1: one server per config folder runs the automatic check, through `auto-continue-owner.json`. A stop by message or by a dead parent leaves a resumed run alive.
- 2026-11-03 · desktop-shell R1: under Electron a shim's script never falls back to `process.execPath`. With no node found, the start fails with `node not found`.
- 2026-11-03 · fix-ship-blockers · fixed: `CLAUDE_CODE_GIT_BASH_PATH` (absolute only) and `CLAUDE_CODE_MAX_OUTPUT_TOKENS` reach the resumed run, so a setting held only in the shell no longer stops it from starting.
- 2026-11-03 · windows-app plan fix · fixed: a stale owner file whose process ID now belongs to another program no longer turns auto-continue off. A start after the file's `startedAt` reads as stale, on Windows.
- 2026-11-03 · windows-app plan fix 2 · fixed: a stale owner file whose process ID went to a service process no longer turns auto-continue off, also after a restart.
- 2026-11-05 · fix-late-merge-continue · the automatic check no longer sends `fix-merged` on a merge over 30 minutes old, or with no merge time.
- 2026-11-13 · ui-rework N1 · the Next step card shows a "what happened" list: a merged merge closes its panel and a started send leaves no result block, each as a timed item; the send button reads `Sending…` in flight, also in the Waiting tab.
- 2026-11-13 · ui-rework w2-fix · after a merge, the card's reply row no longer names the PR the list shows merged: it reads `Continue so pod goes on.`
- 2026-11-13 · ui-rework w2-fix · after a started Continue or Go, the card hides that send button until the run state or the card changes, or for 60 s, so a second press no longer starts a second send.
- 2026-11-13 · ui-rework · plan complete: Merge, then Continue reads as one flow on the Next step card; final PR #108 passed review at round 2 · [report](../reports/ui-rework.html)
- 2026-11-14 · ui-rework K2 · the Auto-continue switch left the ⋯ menu for a toggle button in the run header (PR #114); the routes didn't change.
- 2026-11-14 · terminal-tab R1 · no `-p` send to a hosted session: the resume route answers `409 hosted session`, the automatic check skips it quietly, and `runResume` refuses before the runner starts, in any state, for every id the session held. After Dismiss, today's rules apply.
- 2026-11-24 · default-workflow plan fix · fixed: Continue and auto-continue in a set-up repo pass the hooks and bundled workflow plugin folders, so a run that the bundled `pod` started never continues with the installed claude-pod; with no bundle the send fails as `workflow missing`. A repo without `.openaflow/` keeps today's args.
- 2026-11-24 · default-workflow plan fix 2 · tested: a `startServer` test sends Continue in a set-up repo through the real resume route to a fake `claude` and checks both `--plugin-dir` flags, so the server's wiring of the plugin folders is covered.
- 2026-11-24 · task add-dir-workflow · fixed: a set-up repo's Continue and auto-continue `-p` run now passes `--add-dir <bundled workflow>` before the workflow's `--plugin-dir`, as hosted sessions do, so claude reads the workflow's own files with no prompt. A relative workflow folder fails as `bad plugin folder`, and one with cmd specials as `unsafe claude path`.
- 2026-11-27 · task pre-v010-fixes · fixed: a Continue or Go that fails as `workflow missing` shows "The app doesn't have this repo's workflow. Please reinstall it" in the Reply panel, the words New session and Resume use (shared from `workflow-missing.ts`); it showed the bare route word. Any other failed message still shows as it came.
- 2026-12-21 · shadcn-look · the Auto-continue toggle button left the header's top row for a switch in the progress row (blue when on); the routes didn't change · [report](../reports/shadcn-look.html)
- 2026-12-26 · run-from-board · Continue, Go, Resume autopilot, and Auto-continue type into the live session through one gated send path; `claude -p --resume` removed · [report](../reports/run-from-board.html)
- 2026-12-26 · task-runs-without-claim · a press right after a stop goes out at once when nothing of the session can still run ([decision](../decisions.md#2026-12-26--a-press-doesnt-wait-for-60-s-of-quiet-when-nothing-can-still-run-human)).
- 2026-12-28 · real-runs · changed: a restored or archived run has Auto-continue off; **Archive** turns the toggle off before it moves the run. · [report](../reports/real-runs.html), [PR #331](https://github.com/alvionlabs/openaflow/pull/331)
- 2026-12-30 · task true-run-states · changed: a press goes out with a background command left, and Auto-continue waits for it. **Archive** and quit name the command before they end its session ([decision](../decisions.md#2026-12-30--a-runs-state-says-only-what-is-known-background-commands-human-with-agent-defaults)).
