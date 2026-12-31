# Hosted sessions

## What it is

A hosted session is an interactive `claude` that the app starts in the terminal host. The server keeps a record of each one, shows it on the Board as `repo.hosted`, and has two routes: New session and Resume. A session ends when its runs are archived ([saved-runs.md](saved-runs.md)). It also serves a session's saved screen. The terminal side is in [terminal-host.md](terminal-host.md).

## How it works

```mermaid
stateDiagram-v2
  [*] --> starting: New session or Resume
  starting --> live: started (pid)
  starting --> [*]: start-failed
  live --> ended: exit
  live --> stopped: host lost, or app closed
  ended --> starting: Resume
  stopped --> starting: Resume
```

- **Channel** (`terminal-channel.ts`): only a server that main started has one (a real `parentPort` and `OPENAFLOW_TERMINALS=1`). Dev and `pnpm start` have none, so New session answers `409 no terminal host`.
- **Store** (`session-store.ts`, `<config>/sessions.json`): written whole, by temp file and rename. Per record: repo, marker, pid, state, stop command, scrollback, times, and the plans it named (a Resume copies them). No typed text. A file that can't be read is noted (`gap`), and the file written after it says `partial`.
- **Runs:** only a run that one of these sessions worked on shows on the board. The Board also carries each session's `turn` and `plans`, read from its hook file. A closed session that only archived runs have is no longer on the Board.
- **Reconcile** at each start: asks the host to `list`. Listed and live stays `live`; listed and ended becomes `ended`; unlisted becomes `stopped · app closed`. Records that changed during the wait keep their state.
- **Plugins** (sprint default-workflow §6): every session loads the hooks plugin with `--plugin-dir`. A repo with `.openaflow/` (`model.openaflow`) also gets `--allowedTools "Read(//<workflow>/**)" --disallowedTools "Edit(//<workflow>/**)" --plugin-dir <workflow>` (`workflow-flags.ts`), right after the hooks plugin; a prompt stays last. The read rule lets claude read the workflow's own files (pod skills read `${CLAUDE_PLUGIN_ROOT}/…` early) with no "Do you want to proceed?" prompt, and with no question at the start. The one resolver (`workflow-resolver.ts`, from `OPENAFLOW_WORKFLOWS_DIR`) picks it. A repo without `.openaflow/` starts with the hooks plugin only, so an installed claude-pod writes `pod-docs/`.
- **Routes**: `new-session`, `resume-session`. First-match errors: `400 bad request`, `409 no terminal host`, `404`, `409 claude not found`, `409 workflow missing` (set-up repos only: no bundle, or only unknown sources), `409 run wrapper: …`, `409 session starting`, `409 too many sessions` (10 live or starting). Resume re-checks everything.
- **Signed commits** (`gpg-agent.ts`): `gpg-agent` remembers the user's passphrase. If a run's first signed commit starts it, it belongs to the run and ends with it. So New session and Resume first run `gpgconf --launch gpg-agent`, with the session's env and no run mark. With systemd, it gets a scope of its own, because the app itself can sit in a run's scope. This happens only when Git in that repo has `commit.gpgsign` on and `gpg.format` is `openpgp` or not set. An agent that already runs is left alone. All of it takes 3 s at most. On a failure, the log gets one line and the session starts without it. The app never asks for a passphrase and changes no setting.
- **Board**: `HostedSession` joins the hook file (`hooked`, `prompted`, `liveSession`) and carries no pid and no text. `Board.workflow` is the bundle's source and version. An `ended` session with no hook line and no prompt gets `blocked: 'sideload'` when Claude Code's managed settings file (`managed-settings.ts`) sets `disableSideloadFlags: true`. The Board reads that file at most once per build, and only when such a session exists. A session joins one run: the one it touched last, by an agent of that run that it started, or by a plan it named. `jobs` has the times when a pod command or a pod skill began a job. A Resume takes them along in the record, at most 20, because the old hook file goes.
- **A silent start:** a live session with no `SessionStart` line 10 s after its start reads as waiting: orange on the card and in the sidebar, and a press opens the terminal. The page wakes up at that moment (`wakeAtSilence`), because no new Board comes. The first signal takes the orange away.
- **A start with no answer:** a session that is still `starting` 30 s after its start (`START_ANSWER_MS`, the route's own limit) reads as waiting too, with the words "The terminal didn't answer". A press opens the terminal's place: the same words over an empty box. A late answer makes the session `live`, and the terminal shows there.
- **A prompt on its way:** `startText: 'prompt'` says that the start itself carried a prompt that Claude reports: a text, a `/pod:` command, or a path (`sendsPrompt`). Claude sends `SessionStart`, and takes the prompt up to a second later. Until then, for 10 s at most, the turn reads as working (`promptDueAt`, which `turnNow` reads, so every view does). After that the session reads as waiting (`isPromptLate`), also a talk, with the words "Claude hasn't taken your message yet" on the step, on the card, and in the Terminal tab. The user's own `SessionStart` hooks run before Claude takes the prompt, so it can still come, and then the orange goes away. No words tell the user to type the message.
- **Another slash text** (`startText: 'slash'`), such as `/help` or a command that the user made: only Claude knows if a prompt line comes. The talk rests at once, and says "has your text" on the step and "Claude has your text" on the card. Only a start with no text, a `/clear`, and a start line that the user types (`typeYourself`) ask for a first message.
- **Screen** (`screen-routes.ts`): `GET /api/sessions/<marker>/screen` with the token answers the saved text.

**Worked example.** New session with Plan and "add tags" saves `starting`. `started` makes it `live`. You kill the app. At the next start the reconcile finds it unlisted and writes `stopped · app closed`. The tab shows the faded saved screen with Resume. Resume starts `claude --resume <id>` as a new record; once it has started, the old record, hook file, and screen are deleted.

## On screen

How it looks and behaves. The rules that every screen shares are in `DESIGN.md`.

### New session page

- The New session page, from top to bottom: the heading, the repo list, the text field, the label "Use a skill" with the line of the picked skill beside it, the skill buttons, any error, then **Start** at the right. What concerns the repo's workflow comes last, under a line: the version, **Use**, and the setup offer with its warning before **Set up**.
- Nothing on the New session page ever covers the text field. The skills are all in view, and the repo list opens upward, over the heading.
- Nothing on the New session page moves when a skill's line, or the line about a text that is too long, comes or goes. The first shares the label's row, so it must fit there at 320 px. The second is beside **Start**. In a narrow column it is above **Start**, and its room is always kept.

## Why it's this way

- **A real `parentPort` turns the channel on:** the env alone would turn it on in a process that main never answers.
- **No typed text in `sessions.json` or a log:** only the start itself carries it. Since 2026-12-27, the first line of your text is the run's first name, in the run store and on the Board, until Claude's title replaces it ([saved-runs.md](saved-runs.md)).
- **Screens on disk, owner-only:** a Resume or restart needs something to show. Never on the Board or in a log; read with the token. Turned down: keeping no screen.
- **The record keeps its stop command** ([settings.md](settings.md)): a sweep after a crash must use the stop its start used. Turned down: the current setting.
- **A timeout keeps the record `starting`** ([decision](../decisions.md#2026-11-19--a-start-or-resume-that-times-out-keeps-the-record-starting-agent-default--override-anytime)). Turned down: dropping it.
- **A repo without `.openaflow/` starts as before** ([decision](../decisions.md#2026-11-24--a-repo-without-openaflow-starts-hosted-sessions-as-today-human)): blocking it until setup would take hosted sessions away from every `pod-docs/` repo. Turned down: block both until setup; block new sessions but allow Resume.
- **The managed settings file, not claude's printed text, marks a sideload block:** the text can change in any release.
- **Join by session ID, or by a named plan** ([decision](../decisions.md#2026-11-19--a-hosted-session-joins-a-run-only-through-an-agents-session-id-agent-default--override-anytime), widened by run-from-board so a new plan with no agent shows). Turned down: any mention in the transcript.

## Watch out

- `gpg-agent` still ends with a run in these cases: the run itself restarts it, only `git commit -S` signs, or a session gets another `GNUPGHOME` than the app has. On Windows, `gpgconf` must be on the PATH, and the one inside Git for Windows usually isn't. Nobody has tested this on Windows or macOS.
- xterm takes the focus without a scroll, and draws nothing while it is outside the window. So `TerminalTab` scrolls to itself when a focus request ends. A test that reads the terminal's text needs the terminal in the window.
- A `504` leaves the record `starting` and orange, so that repo answers `409 session starting` until a late answer or the next start.
- A late `started` after a Resume's 504 leaves the old record too.
- Remove repo while a session is live leaves it running with no row, and it still counts toward the 10 ([decision](../decisions.md#2026-11-19--remove-repo-while-a-session-is-live-agent-default--override-anytime)).
- `stopped · app closed` has no end time.
- The scope probe's first run can take about 6 s; the first New session waits for it.
- Records from before the settings sprint have no `stop`; the sweep sends none for them.
- **Several open sessions on a repo's page:** a list, with each start time, picks one (`SessionPicker.tsx`). The page's status follows only the newest.
- **The stop bar** (`TerminalTab.tsx`) names the run, says if it is finished, and offers **Resume** and **Archive**. Nothing removes a session record by hand any more.
- The app ends an open session only when every run that has it is archived and `session-check.ts` says `free`, or after you confirm. The end takes the keys' `seq`, and is refused if you typed since.
- Tests start sessions only with a fake `claude` behind `OPENAFLOW_CLAUDE_BIN`.
- Resume reads the repo as it is now: a session started before setup resumes with the workflow plugin.
- The settings preview shows the workflow folder whenever there is a bundle, even though a repo without `.openaflow/` doesn't load it.
- `--allowedTools` and `--disallowedTools` take every word up to the next flag. The workflow's `--plugin-dir` comes after them, so neither takes the prompt.
- The read rule covers what `--add-dir` covered, command for command: the Read tool, and `cat`, `sed -n`, `grep`, `ls`, `find`, `head`, a pipe, and `cd … && cat …`, in the main session and in an agent. `cp` out of the folder and `node <workflow>/…js` ask in the default mode, as they did with `--add-dir`.
- An allow rule holds only for a path with no link in it. So `workflow-resolver.ts` resolves the folder first.
- Claude still asks to read the workflow's files, or refuses, in these cases: the user's own `ask` or `deny` rule covers them; `permissions.blockReadsOutsideWorkingDirectories` is on; the organization sets `allowManagedPermissionRulesOnly`; the install folder is a network share; its path has a space after a `)`; or its path has a `?`. With a `?`, the edit rule doesn't hold either.
- The workflow's `Edit(//<workflow>/**)` deny rule (Windows: `//c/...`) makes an edit in the workflow folder a hard block, with no prompt. Without it, Claude Code already treats a file in a loaded `--plugin-dir` root as sensitive: in `acceptEdits` a `-p` run refuses the Edit ("… which is a sensitive file") and an interactive session asks, so a user could still say yes. A by-hand real run on 2026-11-30 (`real-workflow-deny.test.ts`, Windows) showed both forms (`--disallowedTools` and the cmd.exe path's `--settings` file) refuse with "denied by your permission settings". The test's two no-rule controls (plugin root, add-dir only) came after that run and have not run yet. Bash file commands are not covered.
- A session that starts through cmd.exe (a `.cmd` shim the app can't read, such as pnpm's) gets its read and edit rules from a settings file, `<config folder>\workflow-deny\<16 hex>.json`, passed with `--settings`, not as flags: node-pty quotes only an arg with a space, and a shim that runs `%*` inside a `( )` block would end the block at a rule's `)`. The file is written at each start; if it can't be, the start fails as `400 settings not written` (the page shows the try-again text).
- `blocked: 'sideload'` is only a guess from the file: any ended session that never hooked counts, whatever ended it.

## History

- 2026-12-30 · task gpg-agent-outside-run · fixed: the end of a run no longer forgets the GPG passphrase of signed commits. `gpg-agent` starts outside the run, before the session (#340). Turned down: leave helpers out when a run ends, which needs an exception in two places and a list of names.
- 2026-12-30 · task session-starts-at-once · fixed: a set-up repo's session no longer asks to trust the app's own workflow folder: a read rule replaces `--add-dir` (#342). A silent session turns orange at 10 s; before, the page waited for its next clock tick, up to 40 s after the start. A start that the terminal doesn't answer no longer reads running for good, and a normal start no longer turns orange between its first signal and its prompt.
- 2026-12-26 · task real-send-ci · fixed: **Open terminal**, a started New session, and Resume scroll the Terminal tab into the window. Before, a tab below the window's end opened with no sign, and took the keys unseen.
- 2026-11-30 · task real-claude-tests · changed: `real-workflow-deny.test.ts` has two no-rule controls, since a file in a `--plugin-dir` root is sensitive to Claude Code: the plugin-root control expects a refusal without the deny text, and the add-dir-only control expects the edit. Direct and settings now pass only on an edit try that failed with the deny text.
- 2026-11-30 · task real-claude-tests · added (not run yet): `real-workflow-deny.test.ts`, a by-hand real-`claude` check that both forms of the workflow's Edit deny rule refuse an Edit in `acceptEdits`, with a no-rule control; and the real workflow start's argv pin now expects `--disallowedTools <rule>`.
- 2026-11-30 · task real-claude-tests · added (not run yet): `real-workflow-resume.test.ts`, a by-hand real-`claude` check that a set-up repo's session resumes, with the workflow flags, both through the runner's `-p … --resume <id> continue` and through the hosted Resume's `--resume <id> …`.
- 2026-11-27 · task pre-v010-fixes fix pass · fixed: a New session or Resume that starts through cmd.exe also gets the workflow's Edit deny rule, from a settings file in the config folder passed with `--settings`; it had `--add-dir` with no rule.
- 2026-11-27 · task pre-v010-fixes · added: an `Edit(//<workflow>/**)` deny rule (`--disallowedTools`) after the workflow's `--add-dir`, from one builder (`workflow-flags.ts`) for New session, Resume, Continue, and the settings preview, so a session can't change the bundled workflow's files. Not on the cmd.exe start path. The preview quotes words with `( ) * ? [ ]`.
- 2026-11-24 · task add-dir-workflow · fixed: a set-up repo's session stalled on a read prompt for the bundled workflow's own files. New session, Resume, and the settings preview now add `--add-dir <workflow>` before the workflow's `--plugin-dir`. Proved with real `claude` in `real-workflow-start.test.ts`.
- 2026-11-24 · default-workflow · plan complete: the bundled workflow in hosted sessions and the sideload stop line; final PR [#166](https://github.com/alvionlabs/openaflow/pull/166), review round 1 `fix` (5 findings, fixed in #167), round 2 pending · [report](../reports/default-workflow.html)
- 2026-11-24 · default-workflow plan fix · fixed: the Terminal tab's Resume shows "The app doesn't have this repo's workflow. Please reinstall it" for `409 workflow missing`, as New session does; it showed the try-again text, and a retry never worked.
- 2026-11-24 · default-workflow S3 · added: a second `--plugin-dir` with the bundled workflow for repos with `.openaflow/`, `409 workflow missing`, `Board.workflow`, `blocked: 'sideload'` from the managed settings file, and the workflow folder in the settings preview. Repos without `.openaflow/` start as before.
- 2026-11-19 · plan terminal-host complete · rewrote this page to the current state · [report](../reports/terminal-host.html), [PR #155](https://github.com/alvionlabs/openaflow/pull/155)
- 2026-11-15 · settings S4 · changed: the start takes its run wrapper and stop command from `settings.json`, with a wrapper check for a changed wrapper and `409 run wrapper: …` / `409 stop command: …` refusals; the record keeps `scrollback` and `stop`, and the sweep sends each record's own `stop`.
- 2026-11-15 · session-life S3 · added: the Resume route, the `resume` check on the Board, saved screens and their route, the Linux run wrapper on New session and Resume, `sweep` after the reconcile, `labels` after each Board change, and `resume-session` log entries.
- 2026-11-15 · terminal-tab S1 · added: the session store, the terminal channel, the reconcile, the New session and Dismiss routes, `hosted` on the Board, the watch on hook files, and the two action log kinds.
- 2026-12-26 · run-from-board · a session's turn and named plans decide which runs show and their state; Resume keeps the plans · [report](../reports/run-from-board.html)
- 2026-12-26 · task sidebar-new-session · changed: a session starts from the New session page, no longer from a dialog or the Next step card. The routes didn't change.
- 2026-12-27 · real-runs, sprint saved-runs · changed: a Start also saves a run, and New session answers its id. Resume moves the run to the new session · [saved-runs.md](saved-runs.md)
- 2026-12-27 · real-runs, sprint run-steps · changed: the turn of a session that asks says what it asks for (`kind`), and a Start opens the terminal beside the flow · [live-steps.md](live-steps.md)
- 2026-12-27 · real-runs, sprint agent-cards · added: the turn of a session that asks names the agents that ask (`agents`) · [live-steps.md](live-steps.md)
- 2026-12-28 · real-runs · removed: the Dismiss route and button. added: the app ends the session of archived runs, and reads the session title for the run name (PRs #314, #327 to #330). · [report](../reports/real-runs.html), [PR #331](https://github.com/alvionlabs/openaflow/pull/331)
- 2026-12-28 · real-runs, review fixes · added: the list of open sessions on a repo's page, and the note of a session list that can't be read. · [report](../reports/real-runs.html), [PR #332](https://github.com/alvionlabs/openaflow/pull/332)
- 2026-12-29 · task archive-followups · changed: the press that opens the **Terminal** tab scrolls the terminal, or the stop bar, into the window. The focus stays on the tab. A tab that opens by itself scrolls nothing.
