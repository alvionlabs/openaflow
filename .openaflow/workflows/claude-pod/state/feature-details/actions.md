# Actions

## What it is

Board actions change something outside the board: merge a PR that waits on you (a handed-back wave PR, a reviewed fix PR, or the final plan PR), append your answer to a queue entry that waits on you, and type a run's next word into its live session (see [resume.md](resume.md)). Every merge, answer, and send that passes its checks goes in the action log, and so does each repo removed from the board (Remove repo, [server.md](server.md)), each run archived or restored ([saved-runs.md](saved-runs.md)). A hosted session's New session and Resume (`POST /api/actions/resume-session`) log too ([hosted-sessions.md](hosted-sessions.md)), and so do Set up (create a repo's `.openaflow/`) and Use (a workflow's `version`). Server side: `packages/server/src` (the action, answer, queue-writer, and setup-routes modules); the routes sit behind the action guard ([server.md](server.md)). The screens are in [runs-and-pipeline.md](runs-and-pipeline.md).

## How it works

- **Target from the Board, never from the body.** A request names `repoId` and a PR number or a queue line; the server looks both up on the current Board. A PR must be in the model's `waitingPrs`, an entry must be `isAnswerable`, else `404 not waiting on you`. No `gh` command or file write runs before the checks pass. One merge per repo and PR, and one answer per repo, at a time (`409`).
- **Merge preview:** `gh pr view` gives title, head sha, mergeability, checks, and the draft flag for the confirm step. On a draft, the confirm's Merge is off and says why.
- **A draft:** it is never in `waitingPrs`, so both routes answer `404`. The Board can be 30 s old, so the merge reads the flag again: a draft → `failed`, no merge.
- **Merge:** a fresh read first. A failed read → `failed`, no merge. A head that moved since the confirm → `stale`, no merge. Else exactly `gh pr merge <url> --merge --match-head-commit <sha>` (merge commit; never `--admin`, `--auto`, `--squash`, or `--delete-branch`), then a re-read decides the result:
  - `merged` only when GitHub says `MERGED`; `auto-merge` when auto-merge is on; `queued` only when GraphQL shows a merge-queue entry.
  - `unconfirmed` when the call succeeded but GitHub doesn't show a result yet; `failed` with gh's trimmed stderr, or `PR is closed`.
- **Answer:** the text is cleaned (control characters dropped, whitespace folded to one line, at most 2000 characters, no `**Resolution:**` or `**Answer (` of its own; see [run-model.md](run-model.md)), then appended to the end of the entry's one line as ` **Answer (human):** <text>`. The writer works on bytes: it splices that one line and keeps line endings, BOM, and other bytes as they were. It writes a temp file beside the queue, reads the queue again, and renames only if nothing changed. Results: `answered`, `changed` (entry gone, duplicated, or the file changed while saving), or `failed`.
- **Resolve (Close and Keep):** `POST /api/actions/resolve` with `repoId`, `line`, and `kind` (`close` or `keep`); any other field counts for nothing. The entry must be `isAnswerable` (`404 not waiting on you`), and the server's own `triage` of it must give a Done reason for `close` or a value for `keep` (`409` with `The board no longer reads this entry as done.` or `This entry states no value in use.`). The writer rewrites the line's `**Resolution:** pending` to `**Resolution:** <local date> — closed from the board: <reason>` or `— kept: <value>`, with the answer's path and guards; a line that no longer reads as pending is `changed`. It shares the answer's one write per repo (`409 answer in progress`). Results: `closed`, `kept`, `changed`, or `failed`, logged as `resolve` with the entry's header as the target.
- **Archive and Restore** (`archive-routes.ts`): `archive-run`, `restore-run`, and `archive-seen`. They log `archive-run` (`archived` or `failed`) and `restore-run` (`restored` or `failed`), with the target `<plan or kind> · <id first 8>`, never the run's name. A repeat and a refusal log nothing. Old `forget-run` and `dismiss-session` lines are still read.
- **Where you press it:** Merge and Answer sit on the Next step card, or on a row in the Waiting tab, and open in place under it; the Action log is in the Log tab. Continue, Go, and Resume autopilot sit on the card or a reply ([resume.md](resume.md)).
- **Path:** exactly `<repo>/<stateDir>/handoff-queue.md`, whose real path must sit under the repo's real path. A missing file is never created. `stateDir` comes from the matched Board entry, never from the request: absent means `pod-docs`, else `.openaflow/workflows/<name>/state` ([run-model.md](run-model.md)). The writer refuses any other shape before a file call (`failed`, `bad state folder`). A line that is answerable in two entries (two state folders, or twice in one) is `changed` with `Two entries read the same. Answer it in the chat.`, and nothing is written; the request is logged.
- **Add repo's `openaflow` and `podDocs`:** `POST /api/repos` answers `201 { path, openaflow, podDocs }`. `openaflow` is true when `<repo>/.openaflow` exists as anything (`lstat`: a folder, a file, or a link, a broken one too), and also when the repo folder can't be read, so the page never offers a setup that can't work. `podDocs` is true when `<repo>/pod-docs` exists as anything, by the same rule, and also when the folder can't be read: setup hides a `pod-docs/` repo's runs, so the page sets up with no question only when both are false.
- **Set up** (`setup-routes.ts`, `POST /api/actions/setup-workflow { path }`): checks, first failure wins. `path` not a string or not absolute → `400 bad request`. Not a repo on the Board (by its own case rule) or in `config.json` (by `ignoresCase` of the listed path), with Add repo's identity rule → `404 not a repo`; the file system is asked only about registered paths, never the request's string, and the registered path is the one written to. A setup of the same repo already running → `409 setup in progress`. `<repo>/.openaflow` exists as anything → `409 already set up`. No bundle, or its template isn't a folder → `409 workflow missing`. Then it builds `<repo>/.openaflow.tmp-<hex>/workflows/claude-pod/` with `workflow.json` (`{ "source": "claude-pod", "version": "<bundled>" }`, 2-space JSON, final newline) and a copy of the template as `state/` (links copied as files), makes the template's empty folders in `state/` (`TEMPLATE_FOLDERS`: `plans`, `sprints/archive`, `ideas`, `feature-details`, each with a `.gitkeep`; the packaged app's template has none of them, because electron-builder drops every `.gitkeep`), and renames it to `.openaflow`. A test checks the list against the built workflow's template. A `.openaflow` made during the copy is kept: the temp folder goes and the answer is `409 already set up`. Any failure removes the temp folder → `500 setup failed: <code>` (`unknown` when the error has none). Success → log, rebuild, then `200 { outcome: 'created', logged }`.
- **Use** (`POST /api/actions/use-workflow-version { repoId, name }`): the repo must be on the Board and `name` one of its `model.workflows` whose `source` is `claude-pod` (a workflow with no `source` doesn't count) → else `404 not a workflow`. No bundle → `409 workflow missing`. The file is `<repo>/.openaflow/workflows/<name>/workflow.json`, read fresh: missing, not a plain file, a real path outside the repo, bad JSON, or JSON that isn't an object → `409 workflow.json unreadable`. Same version → `409 already current`. It sets `version`, keeps every other key in its place, and writes 2-space JSON through a temp file beside the real file and a rename. A failed write removes the temp file → `500 update failed: <code>`. Success → log, rebuild, then `200 { outcome: 'updated', logged }`.
- **Action log:** one JSON line per logged request in `<config dir>/actions.jsonl`, never in a repo. Merge, answer, resolve, `send` (`<run> · <text>`, the word, the outcome, `auto`; never the text Claude got), remove-repo entries (`removed` or `failed`, the target is the repo's path), archive and restore entries, and the hosted-session entries ([hosted-sessions.md](hosted-sessions.md)): `new-session` and `resume-session` (`started` or `failed`), whose target is `<skill command or plain> · <marker first 8>` (a Resume's names the new marker), never the typed text; `setup-workflow` (`created` or `failed`, the target is `.openaflow/workflows/claude-pod · <bundled version>`) and `use-workflow-version` (`updated` or `failed`, the target is `.openaflow/workflows/<name> · <old version or no version> → <bundled version>`). Each pair is an `action` with its own results. Set up and Use log only an attempted write (`created`, `updated`, or a `500`'s `failed`), never a `4xx` refusal; a refused start (`409`, such as `run wrapper: …`) and a settings change write no entry; the reader drops lines that don't fit. Old `resume` lines still read. `Board.actions` is the newest 50; after each logged action the server rebuilds the Board and sends it before it answers. A failed append gives `logged: false`.

## On screen

How it looks and behaves. The rules that every screen shares are in `DESIGN.md`.

### Next step buttons

- The Next step button is the main button of the Next step card, with **Open terminal** after it. A row in the Waiting tab has the same two buttons, both `variant="outline"` and `size="sm"`.
- One press does one thing. **Resume** only starts the session again. The card then shows the button for the word.
- While the request runs, the button reads `Sending…` or `Resuming…`. After a press that worked, it stays off until the run moves on, for 60 seconds at most.
- A word that Claude received joins the card's list as `Sent <text> · HH:MM`.
- When nothing was typed, one line under the buttons says why and what to do, with the needs-you dot. The button works again. A request that failed shows the alert box instead.
- Never tell the user to delete text in the terminal as the way to go on. The app can't see that the text is gone.
- The send trouble card comes before everything but a `BLOCKED`. It says what happened and that Auto-continue is off for the run. It has **Open terminal** only. While it shows, nothing else on the run offers to send.
- The browser version has no Next step button and no **Open terminal**. It shows the line that names the desktop app.
- A run whose chat is in another terminal has **Copy** and **Run it yourself**, and nothing that sends.
- **Open terminal** opens the session that the card or the row talks about, also when the run has a newer open one: in the side panel when an orange card has that session or the panel shows it already, else in the Terminal tab. The page keeps that session until the user leaves the run, or the session is gone. The page scrolls until the whole terminal, or the stop bar of an ended session, is in the window.

### Finished card

- The Next step card of a finished run says **Finished**, that the run moves to the Archive when you leave the page, and what was left behind.
- Its buttons are **Start another** (`Plus`), the main button, which opens the New session page for the repo, and **Open PR**, when the PR has a link. While Claude asks something in the run's session, the card says so, and **Open terminal** comes first as the main button.
- The browser version has only **Open PR**.
- The page, the flow, the tabs, and an open terminal don't move when a run finishes.

### Remove repo

- **Remove repo** lists each old port claim that goes, with its run's name, under Details. When a run may still hold one, a line names that run and says that the repo stays in the sidebar. When the app can't read the repo's docs, the line says that instead. When only such claims list the repo, there is nothing to confirm: the title says that the repo can't be removed yet, and the one button is **Close**.
- After a failed delete, focus returns to Cancel.

## Why it's this way

- **`merged` only from the re-read** ([plan](../plans/board-actions.md#key-decisions)): gh's exit code doesn't say what happened; a timeout can still merge and a success can mean queued. Turned down: trusting the exit code.
- **`queued` only from a merge-queue entry:** gh 2.92's `pr view --json` has no merge-queue field, and an open PR after a successful call can also be a lagging re-read. Calling that `queued` would be false, so it reads `unconfirmed` (merge-actions wave 2 fix).
- **`--match-head-commit`:** merges only the commit you saw, so a push after the confirm (autopilot racing you, say) is refused as `stale`.
- **The board writes only one line of the queue file: an answer, or a Close or Keep resolution** ([plan](../plans/board-actions.md#key-decisions)): this changes phase 1's "never writes into a repo" rule as little as possible. Turned down: editing plans, sprint docs, or the entry body. Since default-workflow, setup's `.openaflow/` (after you agree) and Use's `version` line are the only other writes ([decision](../decisions.md#2026-11-23--openaflow-and-claude-pod-are-separate-workflows-live-in-openaflowworkflows-human)).
- **Setup builds in a temp folder, then renames:** a failure midway leaves no half `.openaflow`, which would mark the repo as set up and hide its `pod-docs/` runs. The in-memory lock is the only guard while the copy runs, because `.openaflow` doesn't exist yet.
- **Build answers before pod reads them** ([decision](../decisions.md#2026-10-21--build-queue-answers-before-pod-reads-them)): the board wrote the master plan's format first; claude-pod 0.8.0+ (claude-pod #96) now reads it at wave start and on resume, so the form says to answer here, then Continue, with no chat step. On a fix run or repo row it says the next `/pod:code` wave reads it instead, since `/pod:fix` reads no answers.
- **A write by pod wins:** the re-read before the rename turns a race into `changed` instead of losing pod's line.
- **Retry only on `EPERM` and `EBUSY`:** on Windows an editor or a scanner can hold the file for a moment; other codes won't pass on a retry.

## Watch out

- Tests and smoke runs never merge a real PR (a fake gh exec; the smoke recipe checks only refusals) and never answer a real repo's queue.
- In the GraphQL call, owner and name go with `-f` (raw); `-F` would turn `123` into a number or `@file` into a file read.
- Git Bash mangles `→` in command arguments: send an answer body from a UTF-8 file (`--data-binary @body.json`).
- The answer clears nothing: the entry stays `needs you` until pod reads the line and resolves it.
- A queue body can quote `**Answer (human):**` (pod's own gate entries do). Only a marker after the entry's `**Resolution:**` is an answer.
- `actions.jsonl` sits in the watched config folder, but the filter keeps only `config.json`, so the route rebuilds the Board itself.
- The rename gives the queue a default file mode. The log is read once at start and never trimmed.
- On POSIX, `rename` replaces an empty folder, so setup checks for `.openaflow` again just before the rename. The gap between that check and the rename is still open, but only an empty folder made in it would be lost.

## History

- 2026-10-21 · merge-actions M1: merge-preview and merge routes, gh merge with a re-read, and the action log on the Board.
- 2026-10-21 · merge-actions wave 2 fix: `queued` only when GraphQL shows a merge-queue entry; an open PR after a successful call is otherwise `unconfirmed`.
- 2026-10-21 · queue-and-replies A1: the answer route, the queue writer, and answer entries in the action log.
- 2026-10-22 · resume-runs S1: resume entries in the action log.
- 2026-10-22 · board-actions · plan complete: merge, answer, and resume actions with one action log; final PR #33 passed review at round 2 after fix PR #34, which made a quoted answer marker count only after the Resolution · [report](../reports/board-actions.html)
- 2026-10-27 · fix-answer-note · the Answer form note now says to answer here, then Continue; claude-pod #96 reads the line, so no chat step. On a fix run or repo row it says pod reads it when a `/pod:code` run next starts a wave.
- 2026-10-28 · calm-dashboard · Merge and Answer moved to the Next step card and the Waiting tab, the Action log to the Log tab; the routes didn't change; final PR #54 passed review at round 1 · [report](../reports/calm-dashboard.html)
- 2026-10-31 · fix-queue-triage · added: the resolve route (Close and Keep) and `resolve` entries in the action log; the queue writer can rewrite an entry's pending Resolution as well as append an answer. The PRs the server asks gh about now include the staging PR a pending gate 7 entry names.
- 2026-10-31 · fix-queue-triage review round 1 · fixed: a staging PR asked by number (a pending gate 7 names it) no longer hides the same PR found by the staging branch.
- 2026-11-01 · fix-remove-repo · added: `remove-repo` entries (`removed`, `failed`) in the action log.
- 2026-11-12 · ui-rework F1 · added: `forgetCheck` in the model, and `forget-run` entries (`removed`, `failed`) in the action log.
- 2026-11-13 · ui-rework · plan complete: Forget run (route, log line, modal) and Remove repo's shared modal; final PR #108 passed review at round 2 after fix PR #110 · [report](../reports/ui-rework.html)
- 2026-11-14 · ui-rework H7 · the Forget modal's errors are short and warm, with no period at the end (for example `no claim` → "Already forgotten. Nothing to do"); any word the modal doesn't know, or no answer, shows "Something went wrong. Please try again" and the exact word and status go to the console.
- 2026-11-15 · terminal-tab S1 · added: `new-session` and `dismiss-session` entries in the action log.
- 2026-11-15 · session-life S3 · added: `resume-session` entries in the action log (Resume of a hosted session; the saved-screen route is in [hosted-sessions.md](hosted-sessions.md)).
- 2026-11-15 · settings S4 · a run wrapper or stop command refusal, and a change on the settings page, write no entry.
- 2026-11-23 · default-workflow S2 · changed: Answer, Close, and Keep write the queue of the entry's own state folder (`pod-docs` or `.openaflow/workflows/<name>/state`); a line in two state folders is `changed` and writes nothing.
- 2026-11-24 · default-workflow R1 · added: Set up (`setup-workflow`) and Use (`use-workflow-version`) routes and their action log entries; `POST /api/repos` answers `openaflow`.
- 2026-11-24 · default-workflow W4-fix · added: `POST /api/repos` answers `podDocs`, so Add repo sets up a repo with no `pod-docs/` with no question.
- 2026-11-24 · default-workflow plan fix · fixed: Set up makes the template's empty folders itself, so a repo set up from the installed app gets `plans/`, `sprints/archive/`, `ideas/`, `known-issues/`, and `feature-details/`, as one set up from the dev build does.
- 2026-11-24 · default-workflow · plan complete: Set up and Use routes, setup-by-default on Add repo, and state-folder queue writes; final PR [#166](https://github.com/alvionlabs/openaflow/pull/166), review round 1 `fix` (5 findings, fixed in #167), round 2 pending · [report](../reports/default-workflow.html)
- 2026-12-21 · shadcn-look · the Forget run dialog takes the calm panel: a filled details box, an outline Cancel, and a solid red action; the route and log entries didn't change · [report](../reports/shadcn-look.html)
- 2026-12-26 · run-from-board · sends replace resume runs in the action log; a merge card carries its warnings · [report](../reports/run-from-board.html)
- 2026-12-26 · task-runs-without-claim · Forget is refused, as `still listed`, on a run that stays on the board with no claim.
- 2026-12-28 · real-runs · removed: Forget run and its check. added: archive and restore log entries. · [report](../reports/real-runs.html), [PR #331](https://github.com/alvionlabs/openaflow/pull/331)
- 2027-01-01 · task ci-once-when-ready · added: a draft PR can't be merged from the app, also when it went back to draft after the preview. · [decision](../decisions.md#2027-01-01--ci-runs-once-when-a-pr-is-ready-human)
