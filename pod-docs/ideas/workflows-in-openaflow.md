# Idea: Read and edit workflows in OpenAFlow

Status: parked

## The idea
The user clicks a step in the run flow, reads its instructions, and changes them in a separate edit mode. `.openaflow/` is the home of every workflow, and pod is one of them. The rules are in the [2026-12-25 decision](../decisions.md#2026-12-25--workflows-are-copied-into-openaflow-and-users-can-read-and-edit-them-human). This file holds the order of the work and what a plan needs to know.

## Order
1. **Latest pod.** The board reads the latest pod correctly, and the app ships it.
2. **Read.** A click on a step opens its instructions, from the shipped files.
3. **Copy.** The app copies pod into `.openaflow/`, with the on/off switch.
4. **Edit.** The edit mode, with a frozen copy per session.
5. **Status events.** Earlier if step 1 shows that reading pod's text keeps breaking.

## Step 1: who does what

| Work | Who | When |
|---|---|---|
| The board test: which screens are wrong with files from pod v0.26.21 | linux-machine | now |
| Raise the shipped pod version (`packages/workflow`) | windows-machine | now |
| Fix how the board reads pod's files (`packages/model`) | windows-machine | after the board test's results |
| One small real pod run, to confirm | the maintainer, with an agent | after the fixes |

- The board test changes no app code. Its results go on [PR #260](https://github.com/alvionlabs/openaflow/pull/260).
- Merge the version change together with the board fixes, not before. Until the fixes are in, the app can show a wrong status.

**What the board test covers:** a wave that runs, a PR that waits for a merge, an autopilot run that stopped, a blocked engineer, and a finished plan. It compares each screen with what it should say. Its files come from pod's templates and rules, not from a real run, so the real run is still needed.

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
It needs a plan. Step 1 waits for the board test's results.

## What would make it worth building
The human chose this direction on 2026-12-25. Plan it once the board test's results are on PR #260.
