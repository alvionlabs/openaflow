# Saved runs

## What it is

The app saves each run and talk itself, in `<config>/runs.db`. A run has a page and a name from the moment you press **Start**. It stays in the sidebar until it moves to the Archive: by itself when it is finished, or when you press **Archive**. You can restore a run that you archived by hand.

## How it works

```mermaid
stateDiagram-v2
  [*] --> live: Start, or a run that is found
  live --> finished: PR merged and cleanup ended
  finished --> archived: you leave its page
  live --> archived: Archive by hand
  archived --> live: Restore (by hand only, not finished)
  finished --> live: work goes on in its session
  archived --> live: work goes on in its session
```

- **Which runs show:** each saved run that isn't archived, plus each plan or one-off run that an app session worked on and that still has work or its local branch. Port claims don't count. The server sends them as `repo.refs` (`found-runs.ts`, `run-work.ts`).
- **An old PR:** a PR that merged before the run began never finishes it, and isn't its PR (`isBeforeRun`). A builder that started after the merge, or only later starts, say so.
- **Finished** (`isFinished`): gh says that the run's PRs merged ([several PRs](#several-prs-in-one-run)), pod's cleanup turn ended (branch gone, or a `continue` after the merge ended), no session works or asks, no `BLOCKED` waits, and no staging PR waits. It is saved once, and only new work in the run's session takes it back.
- **Archive** saves a record (name, cards, PR, what was left), turns off the run's Auto-continue, and deletes nothing.
- **Session end:** when all runs of a session are archived, the session ends, but only if `session-check.ts` says `free`. In doubt it stays open, and the server tries again each 30 s, until you type a prompt there.
- **Work after the end** makes the same run live again, with its id, name, and row (`goesOn` in the keeper). Three things count: a prompt that you send there (`user-prompts.ts`), a plan that the session names, and, in a run that finished, an agent that begins. The terminal's keys say that you sent a prompt after the end: a word of the app, a wake-up, and a prompt that waited since before don't count. Nor do `/exit`, `/quit`, and `/clear`. When you only asked something, the run finishes again once Claude's turn ends.
- **Restore** brings back the same run: id, name, start, and sessions, with Auto-continue off. It starts no session. An ended one shows **Resume**. A newer live run with the same plan or task refuses it, also under another spelling of the repo's path.
- **An ended run takes no work from another session.** A plan or task name that another session uses again makes a new run. When the old run then goes on, the newer one keeps the name.
- **Name:** the first line of your text, cut to 120 characters. Then Claude's session title, once. Your own name always wins, and a name that you are typing stays when the run joins a plan.
- **Store:** `run-store.ts` is the interface. `sqlite/` is the only provider, and the only folder with SQL. Only a server with a terminal channel writes. The keeper (`run-keeper.ts`) is the one writer of runs. When another server saved since the read, the keeper plans the change again, so two servers save each run once.
- **First start after the update:** when `sessions.json` can't be read, or was written anew after that, no run counts as dismissed, and the first start isn't over.
- **Open sessions of archived runs** stay on the repo's page. With more than one, a list picks which (`SessionPicker.tsx`).

**Worked example.** A `task-clock` run's PR #41 merges. You press **Continue**, and pod deletes the branch. The page says **Finished**. You open another run: the page posts `archive-run` with `by: 'leave'`. The sidebar link shows `Archive 1`. Claude's session ends if nothing works, asks, or is typed.

### Whose agent

**One session is one run.** All that happens in an app session belongs to its run: each agent, branch, plan, and PR. The app never guesses from a branch name or a time which run it is.

1. **An agent belongs to the run of the session that started it** (`ownAgents` in `run-agents.ts`, which writes `AgentRun.runs`): with no branch, with another branch, and with any name in its dispatch. After `/clear` and Resume it's the same session.
2. **A plan or a branch goes to the run of the session that worked on it first** (`changesOf` in the keeper). The first one is the run's `ref`, which its row and links go by. Each other one is in `others`, saved in the table `run_names`. They stay after a restart, and when the branch or the transcript is gone. A branch can have any name, but not `main`, `master`, `trunk`, `develop`, `dev`, or the staging branch: work goes into those.
3. **A plan comes before a branch in the row** (`main` in `run-work.ts`), because a plan shows sprints. Of several plans, the row goes by one whose final PR didn't merge, and of those by the one that an agent began to build last. Auto-continue stays as you set it: its switch goes to the new name (`moveSwitches` in the keeper), and what turns it off in that moment still does. The word that the new name waits for at that moment isn't sent by itself, and no word is sent twice.
4. **Another session joins a run only by a plan,** and only when it did nothing of its own yet: by a command, a plan file, or an agent that names the plan. A branch or a PR never joins it. A session with work of its own stays with its own run.
5. **A session that an older version gave two runs keeps both.** The newest one that is live takes new work. An agent that names one of them belongs to that one.
6. **A session of a normal terminal** belongs to no run of the app. Its agents count by name, and only those that started before the app went on with the run.
7. **An agent whose session can't be read** is in no saved run.

### Several PRs in one run

Each branch of a run that is no plan is a part (`runParts` in `run-parts.ts`), with its agents, its review, its PR, and its own Merge.

- **Whose part:** an agent is of the branch that it names. pod builds before it reviews. So a review takes the engineers that name no branch, when no engineer of its branch wrote since its last review. An engineer that died goes with the one that took over from it. A review with no engineer can also take those of a branch with no PR: the work moved.
- **While any engineer of the run works, none of these PRs is ready** (`engineerWorks` in `run-agents.ts`): whatever branch it names, and however the work began. An engineer of a plan in the run holds them too. The Merge card says "PR #7 · an engineer still works". The hold ends when the engineer ends, is quiet for 30 minutes, or its session stops. While an engineer in a normal terminal holds a PR and the run's own session stands still, the run reads idle, its Next step card says the same words, and no word goes out past the PR, as with one that another run works on. Only the `continue` for another PR that merged still does. The wave PRs and the final PR of a plan have their own rules.
- **Merge:** when no engineer works, each reviewed PR is offered, also while another branch is being reviewed. The Next step card has the first one, and the **Waiting** tab the others.
- **Work with no name yet:** an engineer that named no branch and is done can have changed any open PR. While Claude works, those PRs wait until a review names the branch. Once the session stops, they are offered, with "Fixes not checked" after a review that passed. So is a PR whose engineer was cut off.
- **Finished:** no PR is open, at least one merged, pod cleaned up after each merge, and no branch is there without a PR. A PR that was closed without a merge holds nothing.
- **A second PR on the same branch:** once an agent works on a branch after its PR merged, `gh` is asked about the branch again, and the run finishes only after that answer. The new PR takes the place of the merged one on the cards. The Archive and the Finished card name each PR of the run on the branch, also one that closed without a merge. An older PR counts only when an agent of the branch, or your command that named it in a session of this run, came before its merge. For one that closed, before it opened. An agent whose transcript is still empty has no time, so it proves nothing.
- **A plan whose file is gone,** as when the repo is on another branch: the flow shows only the run's other branches, and the run isn't finished until the plan's own PR merged.
- **Auto-continue** sends one `continue` for the newest merge. While other work is open, only for a merge that came after Claude's turn ended. In the middle of a plan it sends none for a branch.

**Worked example.** A `task-clock` run has PR #7 ready. You type "now also fix the login bug". The same row gets a second Engineer card, and #7 waits while that engineer works. Then it is done, and #7 is offered again. After its review, PR #8 is ready too. You merge #8 first: #7 is still offered. You merge #7, and Claude cleans up: the run says **Finished**, and the Archive says `PR #7, #8`.

**A PR that another run works on:** the second run stays apart, but the PR isn't offered while a running agent of another session names its branch or its number (`worksElsewhere`). This holds the Merge card, the Next step card, Auto-continue, the toasts, and the merge route. The Merge card says "PR #7 · another session works on it", and the run reads idle. The hold ends when that agent ends, goes quiet, or its session stops. For a plan it covers the wave PRs and the final PR, also for a fix or a review of the plan. When `gh` gives no branch for the final PR, only the plan's own branch name counts, and an agent that names no branch never holds a PR. It doesn't cover the staging PR. A session of a normal terminal holds too, but not one whose folder the app can't read: it can be in another repo.

A run with no plan and no branch yet shows its engineer and its review. It can't know its PR.

**Logic:** `packages/server/src/runs/` (`run-keeper.ts`, `run-archive.ts`), `sessions/session-check.ts`, `http/routes/archive-routes.ts`; `packages/model/src/archive.ts`, `run-work.ts`; `packages/web/src/screens/archive/`.

## On screen

How it looks and behaves. The rules that every screen shares are in `DESIGN.md`.

### Archive

- **Archive link:** a plain link under the runs list, with the number of runs that finished since the user last saw them. With none, only the word shows. The link's name says the number. With no run store, there is no link.
- **The list:** one list of all repos under `Today`, `Yesterday`, then the date, newest first. A row has a sign (a green check for a finished run, an empty circle for one that the user archived), the name, the repo and the kind of work, then the PR or `Archived by you`. A new run has a `new` tag until the user leaves the Archive. An empty Archive says so in one line.
- **One run:** read-only. **Back to the Archive**, then the name, the repo and the kind of work, when it started and ended, `Archived by you`, the PR, **Restore** for a run that can come back, and what was left behind. Then the saved steps in the run flow canvas, and the last terminal screen as text. A finished run has the word `finished`. Only a stack opens something: its list. The page says so when no steps or no screen were saved, or when the run isn't in the Archive.
- **Restore:** an outline button. After a press it is off, and the run's page opens when the run is back in the sidebar, unless the user went to another page. A refusal or a failure says why under the button.
- In the main column, the list has the width of the Settings page, and one run has the width of the run page.
- **A finished run** stays while its page is open, in every view: the wave board, an engineer, and the file viewer too. It moves when the user goes to another page, with no message. A finished run whose page isn't open moves at once.
- **Archive by hand:** **Archive this run** in the ⋯ menu, or **Archive** on the stop bar. One press archives. The page then goes to the next run in the sidebar, or to the page of the repo when there is none, with the focus on its title. If the user opened another page meanwhile, that one stays.
- **It asks first** only when a session of the run is at work. The dialog says why: Claude works, Claude asks something, the terminal may have text that isn't sent, or the app can't tell. It says that the session ends and that nothing is deleted. The buttons are Cancel, with the focus, and **End the session and archive**.
- **The message after it** (`archive-message`): one line in the bottom right corner, with the run's name in quotes, a link to it in the Archive, and Close. It lies over the page, so nothing moves. It is a `role="status"` and never takes the focus. It leaves after 8 s, and stays while the pointer or the focus is on it. The next Archive replaces it. A failed Archive shows the alert box there, or under the stop bar when it was pressed there.

## Why it's this way

- **SQLite behind an interface**, so another database can replace it. Turned down: `better-sqlite3` first (native code for each system), and a JSON file ([decision](../decisions.md#2026-12-27--the-app-saves-each-run-with-its-name-steps-and-end-human)).
- **One session is one run** ([decision](../decisions.md#2027-01-01--one-session-is-one-run-human)). Turned down: to guess from names and times if work moved or is a second task (PR #364).
- **Never guess an end:** work with no PR ends only when you archive it. Turned down: a time limit.
- **Session ends at the archive**, so you can still answer pod's last question. Turned down: end at once.
- **Restore only for a hand archive** ([decision](../decisions.md#2026-12-28--a-run-that-you-archived-by-hand-can-come-back-human)). A finished run has none.

## Watch out

- **Work that names no branch:** the app reads branches from the dispatch of pod's engineers and reviewers. It can't know a PR that Claude makes itself, or one of `/pod:task --no-review` whose engineer names no branch. The run then doesn't finish by itself.
- **Two or more tasks at once, typed for the same branch, with engineers that name none:** one can stay without a branch. The run then doesn't finish by itself.
- **An engineer that died without a word** holds each task PR of the run for up to 30 minutes, or until the session stops.
- **Other activity** in the Log tab has each agent with no run (`runs: []`), and each one that no view of its run lists: a scout, or a task's researcher (`isListed`).

- **When an old merge counts** (`isBeforeRun` in `run-work.ts`): a PR that merged before the run began is not its PR, with one exception. A finished plan with all sprints done keeps it while only a reviewer or a reporter started since the merge: its new session is there to clean up. So a finished plan that you extend can say **Finished** too early, when you type `continue` before pod adds the sprint ([review](https://github.com/alvionlabs/openaflow/pull/331#issuecomment-8168426141)).
- A plan that gets another sprint after its merge has a Merge card that waits again. Runs saved twice before the fix stay double.
- **In doubt, keep:** a broken or locked store never hides a run, and a session that the app can't read is never ended without a question.
- **A replaced name is cleaned out of the file** (`VACUUM`), because it can be your own words. The file has mode `0600`. No name goes to a log.
- **The lock** (`runs.db.lock`) is empty and stays. Only a server with the lock alone moves a damaged file.
- **Storage only adds tables**, so the older version still opens the file.
- A run that another process writes into `runs.db` (a test seed) shows on the Board only after the server restarts.
- Not proved: Windows for ending one session, an update with real files, and the packaged app.

## History

- 2026-12-27 · real-runs, sprint saved-runs · added: the store (PR #311), the keeper, names, and the rename (PR #314).
- 2026-12-27 · real-runs, sprint run-steps · changed: a run with no plan yet has a flow, and the keeper saves the state that the list shows · [live-steps.md](live-steps.md)
- 2026-12-28 · real-runs, sprint run-end · added: Finished, the Archive, **Restore**, the session end, and the new listing rule; removed: the old end rules (PRs #327 to #330) · [report](../reports/real-runs.html), [PR #331](https://github.com/alvionlabs/openaflow/pull/331)
- 2026-12-28 · real-runs, review fixes · fixed: a reused name, **Restore** under another path spelling, two servers, an unreadable session list, a typed name, and open sessions out of reach. · [report](../reports/real-runs.html), [PR #332](https://github.com/alvionlabs/openaflow/pull/332)
- 2026-12-28 · real-runs, last review fix · fixed: a finished plan that a new session closes out keeps its merged PR, and finishes · [PR #333](https://github.com/alvionlabs/openaflow/pull/333)
- 2026-12-29 · task archive-followups · added: a session that goes on after its run was archived gets a run of its own. Before, no page showed it once it closed. · [decision](../decisions.md#2026-12-28--three-choices-after-plan-real-runs-human)
- 2026-12-29 · task new-session-page · changed: a talk with no name is called **Talk**. The Archive also shows an older record of a talk with that name; the file keeps the old words.
- 2026-12-31 · task agents-from-sessions · changed: a run's agents come from its own sessions, not from branches and names. Before, the fix passes of a task didn't show, and the app could offer the merge while an engineer worked · [issue #357](https://github.com/alvionlabs/openaflow/issues/357), step 1
- 2027-01-01 · task one-session-one-run · changed: all that happens in a session belongs to its run, in one row, with a Merge for each PR, also after the run finished or was archived. Before, a second branch or task made a second row. · [decision](../decisions.md#2027-01-01--one-session-is-one-run-human), [issue #357](https://github.com/alvionlabs/openaflow/issues/357), step 2
