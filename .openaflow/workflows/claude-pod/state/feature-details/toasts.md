# Toasts

## What it is

The Electron shell's notifier reads the live Board in the main process, so it works while the window is hidden. It sends a Windows toast when something new needs the human, and it sets the tray dot. See [desktop.md](desktop.md) for the shell.

## How it works

**A draft PR** of a stopped run is a `reply` item (`draft:<number>:<turn time>`), so each stop on the same draft raises its own toast. Once it is ready, its merge is an item of its own, with a toast of its own.

**Items.** For each run of `listRuns(board, now)`, take `card` plus `rest` of the model's `nextStepItems` (the same items the web's Next step card shows, without its chips), and keep the tiers `blocked`, `trouble` (a send that went wrong), `merge`, and `reply` (a stopped session's card is one). `pending` and `info` never count. These cases give no item of their own:

- a reply on a PR that is already a merge item of that run
- a reply that Auto-continue is about to send (`autoWillSend`), unless half-typed text holds it (`blocked: 'draft'`). Any stop it won't send is an item
- a `fix-merged` whose key the run's toggle already sent (`lastKey` on `Board.autoContinue`), by the board or by your press
- anything from a repo in `error` or `unsupported`


**Identity.** `<repoId>\n<key>`, where the key is `entry:<line>`, `pr:<number>`, the model's key for one stop, or `trouble:<marker>:<time>`. One stop keeps one key, so it raises one toast. The seen set lasts the app run and only grows.

**A repo's first Board is its baseline.** The first Board that shows a repo with no `error` marks its items seen and sends none of them. The dot still counts them. On the app's first Board, this is every repo. A repo added later, or one that first shows with an `error`, gets the same rule on its own first readable Board. A repo leaves the Board when a Board doesn't list it, such as after Remove or when its claim ends. When it comes back, its first readable Board is its baseline again, so a re-add is the same as a first add. A repo that shows with an `error` is still on the Board, so a read error doesn't make it leave. The burst count leaves out the items of a repo's first Board.

```mermaid
flowchart TD
  P[Each Board, and every LIVE_TICK_MS] --> I[Work out items; dot on if any]
  I --> F[Fresh items are marked seen]
  F --> B{Is the item's repo on its first readable Board?}
  B -->|yes| Q[Send nothing. Note each ask of that repo that gh hasn't read yet]
  B -->|no| H{Would a Board without the PRs of noted asks have this item?}
  H -->|yes| S[Send]
  H -->|no| T[Old news: stays seen, no toast]
  S --> C{More than 3?}
  C -->|no| E[One toast each]
  C -->|yes| O[One toast: N items need you]
```

**Old news arriving late.** An item is part of the baseline if only a `gh` read that hadn't happened at its repo's first Board could name it. There is no timer.

- Each repo on the Board has `ghReads`: one row per PR the server asks about, by number or by head branch, with `read`. A failed read isn't a read. A branch list with no PR is. The read mark and the PR land in the same moment, so a Board never shows a read with its PR missing.
- A repo's first Board notes each of its rows with `read: false`. A later ask is never noted.
- Each pass works out the items twice: on the Board, and on the Board without the PRs of noted asks. A fresh item that only the first has is old news: it is marked seen, the dot counts it, and no toast sends. This covers a reply too, such as the `Send continue` a merged PR asks for.
- A noted row leaves the list on the Board that shows it read. So only its first read is old news: a later change sends.
- A row that goes missing from a Board stays noted, because a half-saved doc can drop it for one Board.
- A staging ask comes from another PR's base, so a noted read that found a PR also notes the staging asks that are unread on that Board.

**Old PR read late, or new PR?** The ask tells them apart. Its first read was still to come at its repo's first Board: old. Its first read came earlier and found no PR, or the ask came up after that Board: new.

**The stream.** A `fetch` of `GET /api/events` on the shell's port. Bad JSON is skipped. A failed or closed stream retries after 5 s. 45 s with no bytes counts as lost. `host.onReady` moves it to a new port. The clock waits while the stream is lost.

**A toast.** The title is the run's name, and the body is the item's title. Each send logs `openaflow desktop: toast sent`, with no entry text.

**A click.** The toast's XML (`toastXml`) has `launch="openaflow-toast:<hash>"`. A click on a live banner reaches the toast's `click` event and `Notification.handleActivation`. Both call `bus.showWindow(hash)`, which is safe to repeat. A click in the notification center reaches only `handleActivation`: Windows calls the activator (COM, by the CLSID on the Start-menu shortcut) with the `launch` text. A `launch` that isn't ours, such as on a toast from 0.1.0, opens the window on no run. A packaged app registers the activator at its start, with its own shortcut's CLSID (`activatorClsid`). So a click also works before this run's first toast, and on an app that isn't running: Windows starts it with `-Embedding`, which is a normal start.

**Example.** The app starts offline, with a queue `BLOCKED` open and the staging branch's PR #901 open on GitHub. The first Board marks the `BLOCKED` seen, lights the dot, and notes the staging ask. No toast. `gh auth status` fails, so `gh` reads `logged-out`. At 8 s a slice's row becomes `#78 | pushed`: the docs name that merge, so one toast sends at once. An hour later `gh` comes back, and the first read finds #901: seen, no toast. Later a new `BLOCKED` line arrives: one toast, and one log line. A click opens that run. After the human answers it, the plan's `Send continue` reply appears and sends one more toast.

**Linux and macOS.** Toast activation is Windows only (`usesToastActivation`). Elsewhere the shell skips it: no activator is registered, and a notification gets a plain title and body (`notificationOptions`), with no `launch` (#112).

**Logic lives in:** `packages/desktop/src/tray/`: `attention.ts`, `notifier.ts`, `board-stream.ts`, and `toast-activation.ts`. The read marks are in `packages/server/src/github/gh.ts` and `board/board-service.ts`.

## Why it's this way

- **The run in the toast's `launch`, not a table in memory.** A toast outlives the app run, and a file of ids would need its own cleanup. Trade-off: the shell writes the toast's XML itself, so it must escape the text and drop what XML can't hold: control characters, U+FFFE, U+FFFF, and a surrogate with no partner. One of these makes Windows refuse the whole toast, and the log reads `toast sent`, then `toast failed`.
- **One rule set.** `attention.ts` imports `nextStepItems`, `hashFor`, and `runName` from `@openaflow/model`, and the web page builds its card from the same `nextStepItems`. Turned down: a copy of the rules, and the shell importing web's own modules. Trade-off: the card's words (titles and details) live in the model; only the chips stay in web.
- **`fetch`, not `EventSource`.** The main process has no `EventSource`, and one can't send the token header that `/api/events` needs in the desktop app.
- **Only urgent tiers.** `pending` entries aren't urgent enough to interrupt. Trade-off: a pending decision never toasts.
- **Each item gets one try.** It is marked seen before its send, so a send that throws can't repeat on every tick.
- **A summary over 3 new items.** Agent default, so a burst doesn't fill the screen.
- **No toast for a repo you add.** Agent default: you added it, so the page shows its items, and the dot counts them. Turned down: one summary toast for each add, and a time window that sums up toasts over several passes.
- **A re-add is a fresh add.** The human's choice. Before, a repo removed and added again sent a toast for each item that arrived while it was gone, and several re-adds could add up to a flood. Only a Board that doesn't list the repo counts as a leave. A half-saved doc changes a repo's items, not whether the Board lists it, and a read error shows the repo with an `error`. Trade-off: a real new item that arrives while the repo is gone sends no toast. The dot and the card show it.
- **The server's reads, not a timer.** Only the server knows when a read ended, and a timer was wrong both ways: an offline start sent old PRs, and a new doc-named merge got no toast. Turned down: a longer hold, and a hold on the `merge` tier, because the docs alone can name a merge. Trade-off: one more field on the Board, and one more Board event when a read finds nothing.
- **A toast after you answer a `BLOCKED`.** [Agent default](../decisions.md#2026-11-03--toast-after-you-answer-a-plans-blocked-agent-default--override-anytime): it tells you a run can go on. Turned down: no toast for a reply you just caused.

## Watch out

- **A toast's `click` event ends when the toast leaves the screen.** Holding the `Notification` object doesn't help: a real activation after `close` fired no `click` on a held object. Only `handleActivation` hears it, and only the `launch` text says which run, because Electron's own toast has no `launch`.
- **Nothing registers the activator until the first `Notification` call.** Electron starts with a random CLSID, and takes the shortcut's CLSID only at that call. Before it, a click starts a second copy, which loses its run to the single-instance lock. That is why the shell calls `Notification.isSupported()` at the start.
- **`app.toastActivatorCLSID` can be stale for a moment.** When the exe's shortcut already holds a CLSID, Electron takes it a moment after that first call. It registers COM only for that CLSID, while the property still reads the random one. A packaged app sets its CLSID itself (`activatorClsid`), so it never changes. The test's probe saves the property again when it changes, and the test clicks only once that CLSID's `LocalServer32` key names its exe. A dev `Electron.lnk` left by an earlier run made the test click the random CLSID, which fails with `REGDB_E_CLASSNOTREG` ([known issue](../known-issues/toast-click-activation.md)).
- **That first call writes a Start-menu shortcut named for the exe,** so an unpackaged run would leave `Electron.lnk` at each start. Only a packaged app makes the call at its start (`activatorAtStart`). An unpackaged run (`pnpm desktop`) makes it only when it has a toast to send, because Windows shows a desktop app's toast only through a shortcut with its AppID. `real-toast.test.ts` turns it on. It sets an old `Electron.lnk` aside first, because an open Dev app can have the same CLSID and would get the click. Then it puts back the shortcut and its CLSID's key as they were.
- **Each new shortcut CLSID leaves a key** under `HKCU\Software\Classes\CLSID`, and uninstall doesn't remove it. Each toast from an unpackaged run or a temp install has left one. The key does nothing once its exe is gone.
- **A PR that opens while `gh` is out reads as old, on an ask noted at its repo's first Board.** Its first read is the only sign of it, so that first read can't tell "opened at 9:00" from "opened last week". The same holds for a PR that merged while `gh` was out. No toast sends, but the dot and the card show it. A PR on an ask that came up after that Board, or whose first read found no PR, always sends.
- **A really new staging PR can go quiet.** This happens only if its ask first shows on the same Board where a noted read found a PR.
- **A forgotten PR doesn't wait again.** A merge route's `forget` and a server restart both set `read` back to false. Only the first Board of each repo notes its asks, once per app run, and the seen set still covers what already showed.
- A PR `gh` can never read (a folder with no remote) stays `read: false` for good. It can't name an item, so this costs one Board row.
- A repo added after the start is the baseline on its first Board. Its open items send nothing, and neither do the PRs that `gh` first reads for it. Before this fix, each add was its own pass with up to 3 items, so the burst rule never applied: 5 repos sent 15 toasts. A repo that comes back after it left the Board is the baseline again.
- A repo id change reads as a new repo, so its items go quiet. A queue line someone edits sends again, because the identity changes.
- Items that arrive over several passes, up to 3 at a time, each send. Only the items of one pass make a burst. There is no timer.
- Never import `@openaflow/web`'s `.tsx` files or its package root. `notifier.test.ts` checks that the main bundle holds no React.
- **An unpackaged run has its own AppID,** `com.alvionlabs.openaflow.dev` (`IDENTITIES.dev` in `shell-config.ts`). Nightly also has its own, with its own shortcut, `OpenAFlow Nightly.lnk`. A Dev toast can leave `Electron.lnk` in the Start menu with that ID, and `Get-StartApps` then lists `Electron`. On the installed app's ID, that shortcut and its CLSID key took the installed app's toast clicks to a dev `electron.exe`, or to nothing once that checkout was gone. `real-toast.test.ts` checks that its `Electron.lnk` has the dev ID, and that only `OpenAFlow.lnk` has the installed one. A friend's machine has no unpackaged run.
- **An `Electron.lnk` from before the dev AppID still has the installed app's ID.** Delete it. Whether Electron rewrites the ID on an old shortcut is not checked.

### Human list

`pnpm test:install` proves the Start-menu AppID and one `toast sent` on the installed app. No agent can see the items below. Do them after the last proof, because a real install stops the proofs. First delete an `Electron.lnk` that has the ID `com.alvionlabs.openaflow` (see Watch out), then run `pnpm package`, run the installer, and open OpenAFlow from the Start menu.

1. Register a temp copy of the mock repo, and add a `BLOCKED · orchestrator → human` line to its queue. A toast shows, with the name `OpenAFlow` and its icon.
2. Hide the window. Add a second such line, and click its banner while it shows. The window opens on that run.
3. Hide the window. Add a third line, and wait for its banner to leave the screen. Click it in the notification center. The window opens on that run.
4. Quit from the tray. Click the toast from step 3 in the notification center. The app starts and opens on that run. If nothing opens, read `%APPDATA%\OpenAFlow\desktop.log`.
5. Right-click the tray icon. The menu holds Open and Quit, and their labels line up.
6. The taskbar and `OpenAFlow.exe` show the app icon.
7. A normal install opened the app by itself. Run the same installer again with the app open: one copy of the app runs after it ends.

To uninstall: Settings, Apps, Installed apps, OpenAFlow, Uninstall.

## History

- 2026-11-03 · windows-app plan fix · fixed: old items that only `gh` can name no longer send at every app start. The baseline holds merge and reply items until `gh` has answered or reads as unavailable.
- 2026-11-03 · windows-app · final PR #83, verdict fix at round 2, with the hold's timing open · [report](../reports/windows-app.html)
- 2026-11-03 · windows-app plan fix 2 · fixed: the 20 s hold is gone. The baseline now comes from gh's first read of each PR (`ghReads` on the Board). An old PR stays quiet when `gh` comes back, and a new doc-named merge sends at once.
- 2026-11-04 · fix-late-merge-continue · fixed: a click on a toast in the notification center opened nothing. The toast now carries its run, and `Notification.handleActivation` opens it, also from a closed app.
- 2026-11-04 · fix-late-merge-continue review · fixed: a queue line with U+FFFE, U+FFFF, or a surrogate with no partner sent no toast. Those characters now leave the toast, and an emoji stays.
- 2026-11-05 · fix-rename-open-aflow · renamed: a toast shows the app name Open AFlow, from the `Open AFlow.lnk` Start-menu shortcut and the app ID `com.alvionlabs.openaflow`.
- 2026-11-11 · fix-toast-burst · fixed: repos added one by one sent up to 3 toasts each (15 for 5 repos), because only the app's first Board was the baseline. Now the first readable Board of each repo is its baseline, also for the PRs that `gh` first reads for it.
- 2026-11-11 · fix-toast-burst review · fixed: a repo removed and added again sent a toast for each item that arrived while it was gone. Now its first readable Board after the return is its baseline again. A read error is not a leave.
- 2026-12-10 · task-fix-wrong-way-imports · changed: the shell reads its items, run hash, and run name from `@openaflow/model`, not from web. No change to which toasts send.
- 2026-12-13 · task-toast-click · fixed (test only): `real-toast` failed with `expected 1 to be +0` when a dev `Electron.lnk` was left over. The probe read the CLSID before Electron took the shortcut's. Clicking an old toast in the installed app was never affected. The test now starts the app twice, so the click always goes to a run that took an earlier shortcut's CLSID, and CI runs it on Windows.
- 2026-12-13 · task-dev-app-id · fixed: an unpackaged run (`pnpm desktop`, `pnpm test:electron`) used the installed app's AppID, so its `Electron.lnk` could take the installed app's toast clicks. It now uses `com.alvionlabs.openaflow.dev`. The installed app's ID is the same.
- 2026-12-26 · run-from-board · a stopped session and a failed send raise toasts; nothing for a stop that Auto-continue will answer · [report](../reports/run-from-board.html)
- 2026-12-26 · task sidebar-new-session · changed: a `BLOCKED` for the whole repo is an item of the repo's own page (`listRows`), so its one toast names the repo and opens that page. Before, it took the name and the page of the first run in the list.
- 2026-12-27 · task real-test-fixes · fixed (test only): `real-toast` timed out at "the run from the toast" while an OpenAFlow Dev was open, because the click went to that app. The test now makes its own shortcut and CLSID ([known issue](../known-issues/toast-click-activation.md)).
- 2026-12-27 · real-runs, sprint saved-runs · changed: a toast shows a run's saved name. A run with no plan yet raises none · [saved-runs.md](saved-runs.md)
- 2027-01-01 · task ci-once-when-ready · added: a toast for a stopped run whose PR is still a draft, and one more when it is ready. · [decision](../decisions.md#2027-01-01--ci-runs-once-when-a-pr-is-ready-human)
- 2027-01-02 · task pod-0-34-0 · changed: a second stop on the same draft PR raises a toast too.
