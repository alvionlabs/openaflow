# Live steps

## What it is

Each run has a flow from its first moment. Its steps always agree with what the run does, and a step that needs you opens its terminal beside the flow.

## How it works

- **General steps** (`packages/model/src/steps.ts`): a step is a key, a label, a state, a detail, and what it waits for. This file, everything in `screens/runs/flow/` that draws the flow, and `ProgressStrip.tsx` know nothing of pod. `test/general-steps.test.ts` fails on a pod word or a pod import there, and `flow/tiny-flow.test.ts` runs a flow with one agent and one PR.
- **Pod's translator** (`flow-steps.ts`, with `pipeline.ts` and `fix-runs.ts`): turns pod's files, agents, and PRs into steps. `runSteps(repo, run, now)` gives the steps of any run, and `RunsScreen.tsx` makes that one call.
- **The state of the run decides** (`settleSteps`): while it runs, a step is always live, also between agents. When it needs you, a step is orange. A blocked or orange step comes before a live one.
- **Signs:** an empty circle only means "not started yet". A circle with a line is a skipped step, with its reason. A question mark is a result that the app can't read. The app never makes up a reason, and never shows a step as done without proof.
- **What Claude wants:** the hook reader gives the open question a kind: a permission, a question, or a plan. The step and the Next step card take their words from one function (`askWords`). No text from the hook line leaves the reader. With an unknown kind, the words are "waits for your answer".
- **The run's state** after you answer a `BLOCKED` follows its session, so it is no longer red. The listing, the replies, the send keys, and Auto-continue still count the entry until pod resolves it: `isHalted` and `stopsRun` for those, `isHaltedNow` and `isAnsweredBlocked` for the look.
- **A run with no plan yet** follows its session's turn (`planlessState`). A talk whose turn ended is idle; other work needs you.
- **The split** (`FlowSplit.tsx`, desktop app only): a click on an orange step with a session, **Open terminal**, or **Start** opens the terminal beside the flow, and under it in a narrow column. The session gets one resize per opening, after the 200 ms move. The split and the Terminal tab never show together.
- **A held key never answers Claude** (`terminal/held-keys.ts`): a press that began outside a terminal sends nothing to it until the key is up.

## Why it's this way

- **Steps with no pod word:** more workflows will come, and the Archive must show an old run without pod's files (issue #289).
- **The terminal is outside the canvas:** pan and zoom would move it, and make typing and selecting hard.
- **Held keys:** before the fix, Enter held on the step sent 55 Enters to the session in the real app. In a permission box, the first choice is "Yes".

## Gotchas

- Claude Code sends no event when you approve a permission, so the words can stay until its next event.
- The kinds "question" and "plan" are tested with made-up hook lines, not with real ones.
- Don't run `agent-browser` while Electron tests run: it can hang.

## History

- 2026-12-27 · real-runs, sprint run-steps · added: true states, the border, the status word, and the signs (PR #315); general steps, the Start step, and the words of a question (PR #316); the split and the guard for held keys (PR 317).
