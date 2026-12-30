# Live steps

## What it is

Each run has a flow from its first moment. It shows who works: a card for each agent, a stack for the finished ones, and an arrow back when a review sends work back. A click on an agent opens its log or its terminal beside the flow. The design is [agent-cards-choices.html](../design-drafts/agent-cards-choices.html), part "The design".

## How it works

- **General cards** (`packages/model/src/steps.ts`): a flow is a list of slots, from left to right, and each slot has cards. A card has a name, who does it, a state, one line of detail, and maybe a log. This file, everything in `screens/runs/flow/` that draws the flow, and `ProgressStrip.tsx` know nothing of pod. `test/general-steps.test.ts` fails on a pod word or a pod import there, and `flow/tiny-flow.test.ts` runs a flow with one agent and one PR.
- **Pod's translator** (`run-cards.ts`): `runCards(repo, run, now)` gives the cards of any run. It takes what a review, a PR, the go, and the research say from `pipeline.ts`, `fix-runs.ts`, and `flow-steps.ts`. The wave board and the Log tab still use `buildPipeline`.
- **Slots:** a plan has Researcher, Plan, Engineer, Final review, and Merge, then Merge to main in a repo with a staging branch. A one-off run has Engineer, Reviewer, and Merge. The Plan card also holds the picked look, the wait for the go, and the sprint-planner. The Merge card holds the reporter.
- **Start** is alone until the first agent starts, the plan is written, or a task has a PR. A Talk, Research, or Idea run then shows only its Researcher cards.
- **Stack** (`slotParts`): two or more `done` cards of a slot, the last to finish on top. One that waits, needs you, or failed never goes on it. With `stackSays` on its slot, the stack shows those words in place of its top card's detail. Pod's translator doesn't set it yet: no data proves that a wave's tests passed ([decision](../decisions.md#2026-12-28--the-stack-says-all-tests-passed-only-with-proof-human)).
- **The review** (`reviewCards`): in a plan it is `Final review`, in a one-off run `Reviewer`. It is orange with `1 problem left` when pod hands over a PR whose review still fails. Merge waits then (`mergeAfter`), and also while work goes back again. The Next step card reads the PR itself, so it still offers **Merge**. `ownReason` keeps these words when the session stops.
- **The arrow back** (`sentBack`): it gets how many times work went back, how many fixes, and whether they are needed or made. A fix that never handed back is never `made`. It counts from the second time on.
- **The state of the run decides** (`settleCards`): while it runs, a card is always live, also between agents. When it needs you, a card is orange.
- **What still runs** (`still`): `runCards` puts the line of the Next step card (`stillRunning` in `hosted.ts`) on the current card, after the cards are settled. A stack shows it for any of its cards.
- **Who asks:** the hook lines carry the agent's id, and the Board sends the ids of the agents that ask (`turn.agents`). Only their cards turn orange. With no id, all working engineers of that session do.
- **Fixes:** the transcript parser counts the `[FIX]` findings in a reviewer's report (`AgentRun.fixes`). Only the number leaves the transcript. 0 means only that the review passed: a `fix` whose findings can't be read has no number. Without one, the arrow says `fixes needed`.
- **Signs:** a card that works has the turning ring of the sidebar (`StatusSign`). An empty circle only means "not started yet". A circle with a line is skipped. A half circle is done for now, and it says what it waits for. A gray dot is open and at rest (`idle`). A question mark is a result that the app can't read. The app never shows a card as done without proof.
- **The side panel** (`FlowSplit.tsx`, `use-side-panel.ts`): one thing at a time, beside the flow, and under it in a narrow column. `pressOf` in `card-view.ts` decides what a press opens: a terminal, a log, or the list of a stack. `agents/AgentLog.tsx` shows the same tool log as the engineer view (`engineer/ToolLog.tsx`), so no prompt or output shows. The browser version has logs and lists, but no terminal.
- **A terminal** gets one resize per opening, after the 200 ms move or when it takes the place of a log. The side panel's terminal and the Terminal tab never show together.
- **What Claude wants:** the hook reader gives the open question a kind: a permission, a question, or a plan. The card and the Next step card take their words from one function (`askWords`). With an unknown kind, the words are "waits for your answer".
- **The run's state** after you answer a `BLOCKED` follows its session, so it is no longer red. The listing, the replies, the send keys, and Auto-continue still count the entry until pod resolves it: `isHalted` and `stopsRun` for those, `isHaltedNow` and `isAnsweredBlocked` for the look.
- **A run with no plan yet** follows its session's turn (`planlessState`). A talk whose turn ended is idle; other work needs you. The Start card of an idle talk is `idle` while its session is open, and `done` once it ended.
- **A held key never answers Claude** (`terminal/held-keys.ts`): a press that began outside a terminal sends nothing to it until the key is up.

## Why it's this way

- **Agents, not sprints and waves:** the user wants to see who works. How pod groups the work is on the wave board ([decision](../decisions.md#2026-12-27--the-run-flow-shows-agents-with-a-stack-and-a-side-panel-human)).
- **Cards with no pod word:** more workflows will come, and the Archive must show an old run without pod's files (issue #289).
- **The side panel is outside the canvas:** pan and zoom would move it, and make typing and selecting hard. It takes any content, so an agent can get its own terminal there later (#297).
- **Held keys:** before the fix, Enter held on the step sent 55 Enters to the session in the real app. In a permission box, the first choice is "Yes".

## Gotchas

- Claude Code sends no event when you approve a permission, so the words can stay until its next event.
- A real question from the main Claude turned the Start card orange with "has a question" (2026-12-28, in OpenAFlow Dev).
- A finished run's cards are saved settled as `idle` for the Archive, with no agent logs there.
- Real hook lines show that an agent's id is its transcript's id. A real permission request from a background engineer was not seen yet: the tests use made-up lines.
- An engineer that handed back with an open question is not `done`: `sliceState` reads the stop before the hand-back.
- The box is 500 px high by default, so a stack and four working engineers fit. With more, the canvas opens on the current card at 100%, and some engineers are out of view. **Fit the whole flow** shows all.
- In jsdom, `user.click` on a canvas button raises a d3 error. Use `fireEvent.click`.
- Don't run `agent-browser` while Electron tests run: it can hang.

## History

- 2026-12-27 · real-runs, sprint run-steps · added: true states, the border, the status word, and the signs (PR #315); general steps, the Start step, and the words of a question (PR #316); the split and the guard for held keys (PR 317).
- 2026-12-27 · real-runs, sprint agent-cards · changed: agent cards in place of sprints and waves, with a stack, a shared background, and an arrow back (PRs #318, #319, #320); the side panel with an agent's log and the list of finished agents (PR #321).
- 2026-12-28 · real-runs · changed: the run flow box is 500 px high by default, in place of 400 (PR #322).
- 2026-12-28 · real-runs · changed: the stack steps down and to the right, like the urgent banner (PR #323).
- 2026-12-28 · real-runs · changed: the flow takes 40% of the width beside the side panel, and the cards show Claude's logo (PR #325).
- 2026-12-28 · real-runs · changed: a finished run turns the border green, and the Archive shows the saved cards, read-only. · [report](../reports/real-runs.html), [PR #331](https://github.com/alvionlabs/openaflow/pull/331)
- 2026-12-29 · task flow-words · changed: a working card has the turning ring of the sidebar, in place of the blue dot.
- 2026-12-29 · task flow-words · changed: **Final review** in a plan, a problem left is orange, and the arrow back says what was fixed and counts from the second time on.
- 2026-12-29 · task flow-words · added: a stack can have words of its own (`stackSays`). Pod's flow keeps the title of the last work.
- 2026-12-29 · task flow-borders · changed: the flow box keeps the plain border in every state, and a working card has a softer blue one.
- 2026-12-30 · task true-run-states · changed: the Merge card keeps "merged" while Claude works on, and a wave's merged PR stays until pod writes it down. The card of a stopped agent has no turning ring.
- 2026-12-30 · task terminal-split-width · added: a handle between the flow and the side panel, with a smallest width for both (`flow-share.ts`, `SplitHandle.tsx`). A live terminal there has no line over it, and Close is over its corner.
- 2026-12-30 · task talk-start-card · fixed: the Start card of an open talk has a gray dot while Claude rests, in place of the green check ([decision](../decisions.md#2026-12-30--the-start-card-of-an-open-talk-is-at-rest-not-done-human-with-an-agent-default)).
- 2026-12-30 · task talk-start-card · added: the card where the run is now names a background command that still runs ([decision](../decisions.md#2026-12-30--a-step-card-names-a-background-command-and-shows-no-ring-for-it-human-with-agent-defaults)).
