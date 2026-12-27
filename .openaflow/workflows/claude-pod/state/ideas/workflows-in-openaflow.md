# Idea: Read and edit workflows in OpenAFlow

Status: planned — .openaflow/workflows/claude-pod/state/plans/run-from-board.md (step 1 only)

## The idea
The user clicks a step in the run flow, reads its instructions, and changes them in a separate edit mode. `.openaflow/` is the home of every workflow, and pod is one of them. The rules are in the [2026-12-25 decision](../decisions.md#2026-12-25--workflows-are-copied-into-openaflow-and-users-can-read-and-edit-them-human). This file holds the order of the work and what a plan needs to know.

## Order
1. **Latest pod.** The board reads the latest pod correctly, with the session-stopped signal, and the app ships it.
2. **Read.** A click on a step opens its instructions, from the shipped files. The look is [picked](../decisions.md#2026-12-25--the-step-panel-read-a-steps-instructions-beside-the-run-flow-human).
3. **Copy.** The app copies pod into `.openaflow/`, with the on/off switch ([picked](../decisions.md#2026-12-26--the-workflow-onoff-switch-the-app-asks-on-the-next-step-card-human)). It also keeps pod's original text, which the edit mode compares with.
4. **Edit.** The edit mode, with a frozen copy per session. The look is [picked](../decisions.md#2026-12-26--the-edit-mode-simple-markdown-with-a-bar-for-unsaved-changes-human).
5. **Status events.** They grew into [run-database](run-database.md): reported facts, stored in a database. The human wants it before step 3. The session-stopped signal is in step 1.

## Step 1: who does what

| Work | Who | When |
|---|---|---|
| The board test: which screens are wrong with files from pod v0.26.21 | linux-machine | done, [results](https://github.com/alvionlabs/openaflow/pull/260#issuecomment-8086471767) |
| Raise the shipped pod version (`packages/workflow`) | windows-machine | now |
| Fix how the board reads pod's files (`packages/model`) | windows-machine | now |
| Use the session-stopped signal for autopilot stops | windows-machine | now, with the board fixes |
| One small real pod run, to confirm | the maintainer, with an agent | after the fixes |

- Merge the version change together with the board fixes, not before. Until the fixes are in, the app can show a wrong status.

**What the board test found** (17 cases, `main` at `d26c645a`, files as pod v0.26.21 writes them): `/pod:code`, `/pod:task`, and a normal plan end read correctly. Four things don't:
1. Autopilot hands a wave PR back, and the app says "running", then "idle", with "Nothing to do".
2. A one-way door PR under autopilot offers **Answer**, not **Merge**.
3. Autopilot stops at a safety bound, and the app says "Nothing to do".
4. A plan that ends with `review still failing` reads as reviewed.

The files came from pod's templates and rules, not from a real run, so the real run is still needed.

**The session-stopped signal** (the human, 2026-12-25): pod often writes nothing when autopilot stops, so files alone can't show it. The app reads Claude Code's `Stop` hook event too. An autopilot run is stopped when its session's turn ended **and** none of its agents is at work. The turn end alone isn't enough: Claude can end a turn while its agents work. It covers only sessions started in OpenAFlow. Runs that start outside OpenAFlow are ignored (the human, 2026-12-26). Not chosen: a guess from the PR, its checks, and the agents.

## What a plan needs to know
**The shipped copy:**
- `packages/workflow/`: `workflow.lock.json` pins v0.11.10. `src/transform.ts` renames `pod-docs` to the workflow's `state/` folder.
- `packages/server/src/repos/workflow-resolver.ts`: accepts only the source `claude-pod`.
- `packages/server/src/repos/workflow-flags.ts`: the `claude` flags that load the shipped plugin.
- `packages/server/src/http/routes/setup-routes.ts`: repo setup.
- `packages/web/src/screens/runs/sessions/new-session-flow.ts`: the version notice.

**Reading pod's files:**
- `packages/model/src/pipeline.ts` and `queue-triage.ts`: read states from sentences (the hand-back, gates 1 to 7, plan complete).
- `packages/model/src/transcript.ts`: ignores every agent whose type doesn't start with `pod:`.
- `packages/model/src/skills.ts`: the `/pod:` prefix and the New session list.
- `packages/model/src/flow-steps.ts`: the steps of the run flow. Step 2 needs an instruction file for each one.
- `packages/web/src/screens/board/board-view.ts`: reads sprints, waves, and slices directly.

**What changed in pod** (from its changelog):
- 0.14.0: `pod-staging` is gone, and autopilot no longer merges the final PR.
- 0.16.0: the numbered gates are gone. A stop in the middle of an autopilot run shows in the chat and a notification, with no `gate <N>` queue entry. A `BLOCKED` entry and the `plan <slug> complete` entry still exist.

**Folders today:** the board ignores `pod-docs/` in a repo that has `.openaflow/`. A repo without `.openaflow/` uses the installed pod and `pod-docs/`.

## Why it's on hold
It needs a plan.

## What would make it worth building
The human chose this direction on 2026-12-25. The board test's results are in, so step 1 can be planned now.
