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
```

- **Which runs show:** each saved run that isn't archived, plus each plan or one-off run that an app session worked on and that still has work or its local branch. Port claims don't count. The server sends them as `repo.refs` (`found-runs.ts`, `run-work.ts`).
- **An old PR:** a PR that merged before the run began never finishes it, and isn't its PR (`isBeforeRun`). A builder that started after the merge, or only later starts, say so.
- **Finished** (`isFinished`): gh says the run's PR merged, pod's cleanup turn ended (branch gone, or a `continue` after the merge ended), no session works or asks, no `BLOCKED` waits, and no staging PR waits. It is saved once and never taken back.
- **Archive** saves a record (name, cards, PR, what was left), turns off the run's Auto-continue, and deletes nothing.
- **Session end:** when all runs of a session are archived, the session ends, but only if `session-check.ts` says `free`. In doubt it stays open, and the server tries again each 30 s, until you type a prompt there.
- **A session that goes on after that** gets a new run, a talk, at the first prompt that you send there (`user-prompts.ts`, and the keeper). The terminal's keys say that you sent it after the archive: a word of the app, a wake-up, and a prompt that waited since before don't count. Nor do `/exit`, `/quit`, and `/clear`. With no answer about the keys, only a prompt that can't be from before counts. Its name is your first line, then Claude's title if a new one comes. The archived run stays as it is, and **Restore** still works. A prompt that names a plan leads to the run of that plan. A repo's page that shows the session keeps it until you leave the page.
- **Restore** brings back the same run: id, name, start, and sessions, with Auto-continue off. It starts no session. An ended one shows **Resume**. A newer live run with the same plan or task, or with a branch of it, refuses it, also under another spelling of the repo's path.
- **An ended run takes no new work.** A reused plan or task name makes a new run.
- **Name:** the first line of your text, cut to 120 characters. Then Claude's session title, once. Your own name always wins, and a name that you are typing stays when the run joins a plan.
- **Store:** `run-store.ts` is the interface. `sqlite/` is the only provider, and the only folder with SQL. Only a server with a terminal channel writes. The keeper (`run-keeper.ts`) is the one writer of runs. When another server saved since the read, the keeper plans the change again, so two servers save each run once.
- **First start after the update:** when `sessions.json` can't be read, or was written anew after that, no run counts as dismissed, and the first start isn't over.
- **Open sessions of archived runs** stay on the repo's page. With more than one, a list picks which (`SessionPicker.tsx`).

**Worked example.** A `task-clock` run's PR #41 merges. You press **Continue**, and pod deletes the branch. The page says **Finished**. You open another run: the page posts `archive-run` with `by: 'leave'`. The sidebar link shows `Archive 1`. Claude's session ends if nothing works, asks, or is typed.

### Whose agent

One file answers which run an agent belongs to: `packages/model/src/run-agents.ts`. The keeper calls `ownAgents` with every saved run, also the archived ones. It writes `AgentRun.runs`, the ids of the agent's runs. Every view then asks `runAgents`.

1. **The session decides.** An agent that a run's session started belongs to that run: with no branch, with another branch, and with any other name in its dispatch. After `/clear` and Resume it's the same session.
2. **An agent of another run's session is never shown,** also when it names this run's branch, sprint, or PR.
3. **A name tells two runs of one session apart.** An agent that names one of the session's runs belongs to that one.
4. **An agent with no name** belongs to the run that the session worked on then:
   - The app knows when a job began (`HostedSession.jobs`): you typed a pod command, or Claude loaded a pod skill.
   - After you typed `/pod:task`, an agent with no name is never work of the job before.
   - After Claude loaded the skill itself, it's work of the run before, until the new job has a name. It can be one more change to that run.
   - When the first word of a task is its review, the last engineer with no name before it built that task. Plain words can begin a job, and then nothing else says so.
5. **An ended run takes no more,** and neither does a run whose PR merged, unless the agent names it.
6. **Work that moved to another branch** in the middle of a job counts for the first task too. Not when that task has its own PR, or was being built when the other branch began: then those are two tasks. See [Branches of a run](#branches-of-a-run).
7. **A session of a normal terminal** belongs to no run of the app. Its agents count by name, and only those that started before the app went on with the run.
8. **An agent whose session can't be read** is in no saved run.

A session with a run of its own joins another run only when you name that plan in a command, or Claude writes the plan's file. An agent's dispatch moves it only to a plan, and only when the session did nothing else in that job. So a second session whose engineer names your task's branch stays a run of its own.

**A PR that another run works on:** the second run stays apart, but the PR isn't offered while a running agent of another session names its branch or its number (`worksElsewhere`). This holds the Merge card, the Next step card, Auto-continue, the toasts, and the merge route. The Merge card says "PR #7 · another session works on it", and the run reads idle. The hold ends when that agent ends, goes quiet, or its session stops. For a plan it covers the wave PRs and the final PR, also for a fix or a review of the plan. When `gh` gives no branch for the final PR, only the plan's own branch name counts, and an agent that names no branch never holds a PR. It doesn't cover the staging PR. A session of a normal terminal holds too, but not one whose folder the app can't read: it can be in another repo.

A run with no plan and no branch yet shows its engineer and its review. It can't know its PR.

### Branches of a run

A task's run keeps its first name (`ref`) for good: its ID, name, link, and Auto-continue use that. Its work can move to other branches. The run has them in `branches`, and the last one is where the work is now. `run-branches.ts` is the one place that answers which branches and which PR a run has. Never take the `ref` for the branch.

**When a branch is attached.** `movedBranches` in `run-agents.ts` says it, by rule 6 above. The keeper saves it once, and the branch then stays: also with no transcript, after a restart, `/clear`, and Resume. All of these must be true. Else the branch is a run of its own:
- No other run has the name, or had it. A reused name makes a new run.
- The first agent that names it is of a session of the task, in the same job. Nothing but that task was named in the job before, and no other session named the branch by a command.
- No branch of the task has a PR, also not a closed one. Only one that merged before the run began doesn't count. GitHub must have said so after the work moved, and the app goes by the answers that the Board read with its PRs (`answeredAt`), never by a newer one.
- No other engineer of the session was at work when the other branch began, also not one that began in the same moment. And no engineer of any session works on a branch of the task at the same time as one on the new branch. A record must say so: its hand-back, or a line that it runs no more, from before that moment (`overAt`). Silence proves nothing, however long it is, because a command can take long and a computer can sleep.
- The PR on the new branch isn't older than the job. With no time from GitHub, it may be.
- A name that isn't `task-…` or `fix-…` needs one thing more: a task review in that session that names the branch and links the PR on it. Without that, the run stays one row, and doesn't know the PR.

**While the app can't tell**, the branch waits. Its agents show in the first run, and there is no second row. After 10 minutes with no answer, it is a run of its own (`MOVE_WAIT_MS`). When the app made no Board for 2 minutes, such as while the computer slept, the 10 minutes begin anew. So does a restart. GitHub is asked again before they end.

**An engineer that was stopped or crashed** writes no end. When its session said before the new branch began that no agent is left, or a Resume came between, the new branch is attached. Else nobody knows, and the new branch gets its own row after the 10 minutes.

**The run's PR** is the one on the branch where the work is now. When GitHub says that this branch has none, it is an open or merged one on an earlier branch. The newest agent that names a branch of the run says where the work is, so it can go back to the first name.

**Finished** needs the PR's local branch and the newest branch to be gone. An older branch can stay, and the Archive names it under **Left behind**.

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
- **Never guess an end:** work with no PR ends only when you archive it. Turned down: a time limit.
- **Session ends at the archive**, so you can still answer pod's last question. Turned down: end at once.
- **Restore only for a hand archive** ([decision](../decisions.md#2026-12-28--a-run-that-you-archived-by-hand-can-come-back-human)). A finished run has none.

## Watch out

- **Two jobs in one session with no signal:** when plain words begin the second job, its engineer with no name counts for the first task until a review names the second one. Seen on real data.
- **Other activity** in the Log tab has each agent with no run (`runs: []`), and each one that no view of its run lists: a scout, or a task's researcher (`isListed`).

- **When an old merge counts** (`isBeforeRun` in `run-work.ts`): a PR that merged before the run began is not its PR, with one exception. A finished plan with all sprints done keeps it while only a reviewer or a reporter started since the merge: its new session is there to clean up. So a finished plan that you extend can say **Finished** too early, when you type `continue` before pod adds the sprint ([review](https://github.com/alvionlabs/openaflow/pull/331#issuecomment-8168426141)).
- A plan that gets another sprint after its merge has a Merge card that waits again. Runs saved twice before the fix stay double.
- **In doubt, keep:** a broken or locked store never hides a run, and a session that the app can't read is never ended without a question.
- **A replaced name is cleaned out of the file** (`VACUUM`), because it can be your own words. The file has mode `0600`. No name goes to a log.
- **The lock** (`runs.db.lock`) is empty and stays. Only a server with the lock alone moves a damaged file.
- **Storage only adds tables**, so the older version still opens the file. That version doesn't know `run_branches`, so it makes a run of an attached branch. Back in this version, that run has the branch alone, and both rows stay.
- **Rows that were doubled before 2027-01-01 stay double.** No rule joins two saved runs.
- **A second task that plain words begin, before the first one has a PR,** counts as a moved branch. Nothing says otherwise.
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
- 2027-01-01 · task run-branches-attached · changed: a branch and a PR are facts of a run. When an agent changes its branch in the middle of a task, the run stays one row and goes on to review, merge, and Finished. Before, the new branch made a second row, and the first one never finished · [issue #357](https://github.com/alvionlabs/openaflow/issues/357), step 2
