# Idea: A database for runs, fed by reported facts

Status: planned — .openaflow/workflows/claude-pod/state/plans/real-runs.md (runs, sessions, and steps only)

## The idea
The app gets a SQLite database on the user's machine. It holds each run's current state and its history. Pod and Claude Code report facts to it, so the app no longer works out a run's state from sentences.

The database alone doesn't make the status right: it would store the same guesses. The two parts belong together.

## Why now
The human, 2026-12-26: "the more features we built into this, I feel like text from docs and signal from terminals are not reliable enough, and I feel like we need a database", and "with a database, we can check the history of our run".

What the code shows:
- **No record of a run.** The app rebuilds each run from plan tables, queue sentences, agent prompts, file times, and PRs. Which session belongs to which run is worked out too (`joinedRun`, on `true-status-F1`).
- **The cost.** The history of the run rules in `packages/model` has more than 30 fixes for a wrong status. The board test on PR #260 found four more cases.
- **Separate files.** Repos, sessions, auto-continue, actions, settings, and hook events each have their own file, and most have their own safe-save code. No change can cover two of them at once.
- **More to remember.** Which workflow the user trusts, which instructions a session used, and what the app sent to Claude.

## What reports the facts

| Source | Trust | Use |
|---|---|---|
| Claude Code hooks | high: code sends them | a turn ended, an agent started or finished, a question is open |
| GitHub | high | PR state |
| A report command that the workflow calls | medium: Claude can forget it | a wave handed back, with its PR and reason; a sprint done; a safety limit reached |
| Time ("quiet for 60 minutes") | low | only as a last resort |
| Sentences in Markdown | lowest | no longer decide the state |

- The report command takes fixed values, never a sentence. For example: `openaflow report wave-handed-back --plan meals --wave 2 --pr 41 --reason check-failed`.
- It appends one line to the same folder as the hooks, so it works while the app is closed. Only the server reads that folder and writes the database.
- A fact is missing → the app says "unknown". It doesn't guess.

## What goes where

| Stays | Moves to the database |
|---|---|
| Plans, sprints, decisions, and the queue: Markdown in the repo, shared with Git, and pod reads them to resume | Each run: its state, wave, PR, and sessions |
| Workflow instructions: files that the user edits | Events: what happened, and when |
| PR state: GitHub is the truth | The last PR state that the app saw |
| Claude's transcripts: Claude Code owns them | Sent commands, auto-continue, trusted workflows, and the instruction version of each session |

The database holds no prompt text, no tool input or output, and no secrets, as the board does today.

## A run in the database
- **One row per run,** with its current state. Several runs can be active, and a new run never replaces an old one.
- **A list of events per run:** started, wave handed back, merged, stopped, resumed, finished. Tool calls aren't stored.

## What the history must answer
The human agreed to these five questions on 2026-12-26. The app can't look back at data that it didn't save, so they decide what to store from the first day.

| Question | Data it needs |
|---|---|
| 1. What did this run build, and which PRs did it make? | the plan's name and goal, and each PR with its result |
| 2. How long did it take, and how long did it wait for me? | the start and end, and each change between running and needs you |
| 3. How many tokens did it use? | a total per run, from the transcripts, before Claude Code deletes them |
| 4. Where did it stop, and why? | each stop with its reason |
| 5. Which instructions did it use, and did my edit make runs better or worse? | the instruction version of each session, and counts to compare: stops, review fixes, blocked slices, and time |

- All five belong in the summary, which is always kept. So the summary holds the counts and the stop reasons, and doesn't need the event list after 30 days.
- "Better or worse" is a hint, not a proof: runs differ in size, and a few runs are too few to compare.
- The app doesn't compare runs for the user in the first version. It saves the data, and a finished run only says which instructions it used.

A first draft of the history screen showed two more things to save:
- **The result of each step** (research, each wave, the review, the final PR), in the summary. Without it, the app must read the plan files again to draw a finished run's flow, and they can change.
- **The text of the instructions that a run used,** not only a version code. Then a click on a step in an old run shows the right text. Each text is saved once and shared by every run that used it.

The human reviews the history screen again before it is built.

## Size, and what is kept
Measured on 39 past pod sessions: 22,072 tool calls. At about 150 bytes per event, and three events per tool call, all of them would take about 10 MB. The largest session would take about 1 MB. The transcripts of the same sessions take 539 MB.

| Data | Kept |
|---|---|
| Run summary: name, dates, PRs, time, tokens, result (about 1 KB) | always |
| Event list | 30 days after the run finishes |
| Raw hook files, up to 64 KB per event | until the database has read them and the session is over |

The human agreed with these times on 2026-12-26. A **Delete history** button in Settings can come later.

## Ready for a team later
The human wants teammates to see each other's runs later, and wants to keep open that they continue each other's runs ([team-runs](team-runs.md)). Nothing of that is built now. These rules keep both possible:
1. **Unique IDs.** A run and an event get an ID that is unique on every computer, not 1, 2, 3.
2. **Origin.** Each event has the computer and the developer that it came from.
3. **Add only.** An event is never changed. A correction is a new event. The clean-up after 30 days is the only delete.
4. **The repo by its Git remote,** beside its local path. The path is different on each computer.
5. **One owner at a time.** A run has one owner computer, and only that one changes its state. The owner is a field that an event can change, never part of the ID, so a handover stays possible.
6. **A session belongs to a computer.** A run keeps a list of sessions, each with its computer, so a second computer can add its own.

## Which SQLite
`node:sqlite`, which is built into Node, so there is no new dependency. Tested in Electron 45.2.1 (Node 24.22.1) on Linux: it works, and 100,000 inserts in one transaction took about 0.1 seconds. The Node 26 docs call it a release candidate, so one small module wraps it. Not tested: Windows, and the packaged app.

## When
After plan `run-from-board`, and before step 3 of [workflows-in-openaflow](workflows-in-openaflow.md). The hook work of that plan becomes the first source of facts. Step 3 is the first step that needs the database, for trusted workflows and instruction versions. There is no release yet, so no user data has to move.

## Not chosen
- **Only an event log** (the first proposal, 2026-12-25). It has no safe update of the current state, and each question reads the whole log again.
- **Plans and sprints in the database.** Git can't merge them, a team can't share them, and pod couldn't read them to resume.
- **Remove a run's data when it finishes.** The size doesn't need it, and the history and the cause of a wrong status would be lost.

## Open questions
1. **Who adds the report calls to pod?** The app's copy step can add them to its copy, or pod can have them itself ([claude-pod issue 212](https://github.com/iamphduc/claude-pod/issues/212) asks for a similar record). If the copy step adds them, a change in pod's text can break it.
2. **How does the command reach Claude's shell on Windows, Linux, and macOS?** A plugin's `bin/` folder is one option. Not tested.
3. **When does a run start?** With **New session**, or once a plan exists? One run can use several sessions, and one session can start several runs.
4. **Two servers on one config folder** (dev and production): which one reads the hook folder?
5. **What if a report and the Markdown disagree?** The proposal: the report wins for what is happening now, and the Markdown wins for what is planned.
6. **What if the database is damaged or deleted?** The app must still start. What can it rebuild, and what is lost?

## Why it's on hold
It waits for plan `run-from-board`, and for a challenge of this proposal.

## What would make it worth building
The human wants it (2026-12-26). Plan it when `run-from-board` is done.
