# Live steps

## What it is

Each run has a flow from its first moment. It shows who works: a card for each agent, a stack for the finished ones, and an arrow back when a review sends work back. A click on a card opens Claude's terminal beside the flow. The design is [agent-cards-choices.html](../design-drafts/agent-cards-choices.html), part "The design".

## How it works

- **General cards** (`packages/model/src/steps.ts`): a flow is a list of slots, from left to right, and each slot has cards. A card has a name, who does it, a state, one line of detail, and maybe its agent. This file, everything in `screens/runs/flow/` that draws the flow, and `ProgressStrip.tsx` know nothing of pod. `test/general-steps.test.ts` fails on a pod word or a pod import there, and `flow/tiny-flow.test.ts` runs a flow with one agent and one PR.
- **Pod's translator** (`run-cards.ts`): `runCards(repo, run, now)` gives the cards of any run. It takes what a review, a PR, the go, and the research say from `pipeline.ts`, `fix-runs.ts`, and `flow-steps.ts`. The wave board and the Log tab still use `buildPipeline`.
- **Slots:** a plan has Researcher, Plan, Engineer, Final review, and Merge, then Merge to main in a repo with a staging branch. A one-off run has Engineer, Reviewer, and Merge. The Plan card also holds the picked look, the wait for the go, and the sprint-planner. The Merge card holds the reporter.
- **Start** is alone until the first agent starts, the plan is written, or a task has a PR. A Talk, Research, or Idea run then shows only its Researcher cards.
- **Stack** (`slotParts`): two or more `done` cards of a slot, the last to finish on top. One that waits, needs you, or failed never goes on it. With `stackSays` on its slot, the stack shows those words in place of its top card's detail. Pod's translator doesn't set it yet: no data proves that a wave's tests passed ([decision](../decisions.md#2026-12-28--the-stack-says-all-tests-passed-only-with-proof-human)).
- **The review** (`reviewCards`): in a plan it is `Final review`, in a one-off run `Reviewer`. It is orange with `1 problem left` when pod hands over a PR whose review still fails. Merge waits then (`mergeAfter`), and also while work goes back again. The Next step card reads the PR itself, so it still offers **Merge**, with a warning: `The final review still fails.` for a plan, and for a one-off run how many problems are left, or that the app can't read what the review found (`reviewDoubt`). `ownReason` keeps these words when the session stops.
- **The arrow back** (`sentBack`): it gets how many times work went back, how many fixes, and whether they are needed or made. A fix that never handed back is never `made`. It counts from the second time on.
- **The rounds of a review** (`review-rounds.ts`): pod reviews three times at most (`MAX_ROUNDS`), with a fix pass after round 1 and round 2. A review that found problems holds the PR while the session works, but not after round 3. A reviewer's `round` field wins; without one, `roundsOf` counts. pod before 0.28.0 stopped after round 2, and no file says which pod made a run. So such a run says that its work goes back a second time until its session stops, and then the PR is the user's, with its problems left.
- **A change after a review that passed** (`reviewDoubt`): pod makes it with no review. Its card says `builds the change`, nothing counts as sent back, and the Reviewer card says `fixes not checked`. Once the session stopped, the PR is the user's to merge, with that as a warning.
- **The state of the run decides** (`settleCards`): while it runs, a card is always live, also between agents. When it needs you, a card is orange.
- **What still runs** (`still`): `runCards` puts the line of the Next step card (`stillRunning` in `hosted.ts`) on the current card, after the cards are settled. A stack shows it for any of its cards.
- **Who asks:** the hook lines carry the agent's id, and the Board sends the ids of the agents that ask (`turn.agents`). Only their cards turn orange. With no id, all working engineers of that session do.
- **Fixes:** the transcript parser counts the `[FIX]` findings in a reviewer's report (`AgentRun.fixes`). Only the number leaves the transcript. 0 means only that the review passed: a `fix` whose findings can't be read has no number. Without one, the arrow says `fixes needed`.
- **Signs:** a card that works has the turning ring of the sidebar (`StatusSign`). An empty circle only means "not started yet". A circle with a line is skipped. A half circle is done for now, and it says what it waits for. A gray dot is open and at rest (`idle`). A question mark is a result that the app can't read. The app never shows a card as done without proof.
- **The side panel** (`FlowSplit.tsx`, `use-side-panel.ts`): one thing at a time, beside the flow, and under it in a narrow column. `pressOf` in `card-view.ts` decides what a press opens: a terminal, or the list of a stack. `cardSessions` gives each card its session. The browser version has lists, but no terminal.
- **A press on a card never pans:** each card and stack takes the press itself, also one that is no button, and has React Flow's `nopan` class. Its shared background (`isBackground`) lets the press through to the canvas. `nopan` doesn't cover the middle button, so `FlowCanvas` stops that press. It also stops the browser's own scroll by that button, everywhere in the canvas.
- **A terminal** gets one resize per opening, after the 200 ms move or when it takes the place of a list. The side panel's terminal and the Terminal tab never show together.
- **What Claude wants:** the hook reader gives the open question a kind: a permission, a question, or a plan. The card and the Next step card take their words from one function (`askWords`). With an unknown kind, the words are "waits for your answer".
- **The run's state** after you answer a `BLOCKED` follows its session, so it is no longer red. The listing, the replies, the send keys, and Auto-continue still count the entry until pod resolves it: `isHalted` and `stopsRun` for those, `isHaltedNow` and `isAnsweredBlocked` for the look.
- **A run with no plan yet** follows its session's turn (`planlessState`). A talk whose turn ended is idle; other work needs you. The Start card of an idle talk is `idle` while its session is open, and `done` once it ended.
- **A held key never answers Claude** (`terminal/held-keys.ts`): a press that began outside a terminal sends nothing to it until the key is up.

## On screen

How it looks and behaves. The rules that every screen shares are in `DESIGN.md`.

### Run flow canvas

- Under 384 px of main column (`@sm/main`), the run flow folds to the flow summary: one line that names the current card.
- The run flow sits in the run flow canvas: a box as wide as the shared column, with the page color, a thin border, and a dot grid.
- The run flow canvas is 500 px high by default for every run, so the Next step card stays in the same place. The canvas handle on its bottom edge resizes it from 300 to 600 px. The height is one for all runs, and each browser keeps it. The handle lies on the border and below it, never over the canvas.
- On the canvas, a card is 188 px wide, at every width of the page, and at least 84 px high. Slots sit 44 px apart, and the boxes in a slot 10 px apart. Every slot is centered on one line, where the arrows run. So five slots fit the 1120 px column at about 95%.
- The canvas opens on the whole flow when it fits at 75% zoom or more. Below that, it opens at 100%, centered on the current card. The whole flow never sits under the zoom bar or the status word.
- The status word sits in the top right corner of the run flow canvas, with its dot. It takes no pointer events. In a narrow main column, it sits in the flow summary line instead, also while the flow is open.
- **Flow border:** the run flow canvas always has the plain border, in every state. Only cards have a color: a softer blue on a card that works (45% of the status color, mixed into `--border`), the full orange on one that needs you, and the full red on a blocked one. So what needs you stands out first. While the flow is folded, no card shows, so the flow summary line has the color of the run's state: red, orange, or green when finished, at 45%. A border never pulses.
- The canvas follows the current card until the user pans or zooms. **Go to the current step** turns that on again. A Board refresh with the same current card moves the view only when a new card doesn't fit in it. The line of the arrows stays in place when a slot gets higher. While the canvas gets higher or lower, the view keeps what it shows: the current card in the middle, the whole flow, or the place the user moved it to.
- The plain wheel scrolls the page. Ctrl and the wheel zooms the canvas.

### Side panel

- **Side panel:** it shows one thing at a time, beside the run flow: a terminal (desktop app only) or the list of a stack. What opens last takes the place of what shows, and the panel doesn't close in between.
  - **What a press opens.** In the desktop app, each card opens a terminal while the run has a session, in every state of the card. The first match counts:
    1. The session that the card waits in.
    2. The session that started its agent, if this page can show it.
    3. The run's own session: the newest open one, else the newest.
  - Several cards can open the same terminal. A session that ended shows its last screen with **Resume**.
  - A card is no button when the run has no session, and in the browser version, which has no terminal.
  - A stack is always a button. It opens its list, never a terminal.
  - A press that starts on a card or a stack never drags the flow. If it ends on the same card, it is a click, also when it moved. A drag on the empty background pans, also between two cards of one slot.
  - The card or the stack that the panel belongs to is marked: it has the hover fill. That is the pressed one, or the stack once the card is on it. After **Start** or **Open terminal**, it is the first orange card with that session. A press on another card of the same session keeps the terminal, moves the mark, and gives the focus to the terminal.
  - Close, a second press on the marked card or stack, leaving the run, and a reload close the panel.
  - The focus then goes to the marked card, to its stack, or to the run's title when neither is a button. A panel that closes by itself moves the focus only if it had it.
  - From 768 px of main column (`@3xl/main`), the flow is at the left, and the panel takes the rest, as high as the canvas. The flow takes 40% at first. The handle in the gap between them changes that, and works as the sidebar's does: a drag, Left and Right, and Home or a double-click to reset. The browser remembers it as a share, one for all runs. The flow keeps 320 px and the panel 432 px, in every window. During a drag, the terminal waits and takes its new size once, at the end. In a narrower column, the panel goes under the flow. It is never inside the pan and zoom area.
  - The move takes 200 ms. The flow slides, and the marked card, else the current one, stays in view, also when the user had moved the view. Nothing outside the box moves. A press during the move turns it around. With reduced motion, everything changes at once.
  - The page scrolls only as far as the panel needs to be in the window.
- **A list in the side panel:**
  - It takes the focus on its title, and Escape closes it. It can show beside an open tab, also the Terminal tab.
  - The title has the number, and the rows are the stack, newest first: the work and its time. A row is plain text and opens nothing. The Archive shows the same list.
  - The list follows its stack, down to the last card. A long one scrolls inside the panel.
- **A terminal in the side panel** (desktop app only):
  - After **Start**, it is open from the first moment, though no card needs you.
  - In a narrow column, it is as high as in its tab.
  - It has no title and no status line: the flow and the sidebar say how the session is. Close is over its top right corner, left of the scroll bar. A terminal that ended has the title "Terminal" beside Close, so Close never covers the stop bar.
  - A session has one terminal on the page: the side panel's terminal and the Terminal tab never show together. The Terminal tab closes it, and so does a session that is gone. Escape belongs to Claude.
  - A key that is still down when the focus moves into a terminal sends nothing to Claude until it is up. This covers every way in: the card, **Open terminal**, **Start**, and **Resume**.
  - It stays open when Claude goes on, when the run gets its plan, when another session asks, and when its card finishes or joins the stack.
  - The session gets its size once: after the move, or when the terminal takes the place of a list.

### Agent cards

The design is [agent-cards-choices.html](../design-drafts/agent-cards-choices.html), part **The design**.

- **A card**, from top to bottom: its sign and its name, an icon with who does it (`Claude`, `Claude, with you`, or `you`), and one line of detail. The card where the run is now can have one more line (see **Still running**). No captions, and no sprint or wave.
- **The path of a plan:** Researcher, Plan, Engineer, Final review, and Merge, then Merge to main in a repo with a staging branch. **A one-off run:** Engineer, Reviewer, and Merge.
- **Side by side:** each engineer that isn't finished has its own card, one above the other. Its detail is the title of its work.
- **Stack:** two or more finished cards of a slot become one, above the others. It has their number. The edges of one more card, or of two from three on, show behind it, each 6 px down and to the right, as on the urgent banner. The top card gives up that room, so the stack is as wide as a card. It shows the detail of its top card, or words for all of them (`stackSays`) when data proves them. One finished card is a normal card. A card that waits, needs you, or failed never goes on the stack.
- **Shared background:** the raised fill, 12 px around the boxes of a slot, only with two boxes or more. A stack counts as one box. It is never a button.
- **Arrows:** one from each slot to the next, from and to the shared background when there is one. An arrow is bright (`--muted-foreground`) up to where the run got to, and faint (`--line`) ahead.
- **The review of a plan** says `the whole plan`, then `waits for the fixes`, `checks the fixes`, and `passed`. When it still finds a problem and pod hands over, it is orange: `1 problem left`. Merge then waits. The reviewer of a one-off run follows the same rules, but it shows its time in the first review.
- **Back arrow:** under the cards, from the review to the engineers, with its words below. There is one arrow, however often work goes back. At rest it is faint: `fixes, if needed`, or `2 fixes made`. While work goes back it is blue (`--running`): `2 fixes needed`. It counts from the second time on: `1 fix needed · 2nd time`. When the review found nothing, the arrow is gone. The flow never says "round".
- **Start:** a run whose work has not begun shows only the Start card. The cards take its place when the plan is written, or when the first agent starts. The box, its height, the side panel, and the open tab stay. In an open talk the card is at rest when Claude's turn ends, and before the first message. It is done only when the session has ended.
- Cards, slots, stacks, and arrows are general: only pod's translator (`run-cards.ts`) knows pod's words. `general-steps.test.ts` checks this.

### Card signs

Each state of a card has its own sign, so color is never the only sign. The flow summary uses the same signs and words.

| State | Sign | Meaning |
|---|---|---|
| Waiting | Empty circle | Nothing of it has begun. It means only that |
| Running | Turning blue ring, the one of the sidebar (`StatusSign`), as large as the other signs. With reduced motion it stands still | Claude works on it, or prepares it |
| On hold (`held`) | Blue half circle (`Contrast`) | Its work is done for now, and it waits for something. The card says for what, and keeps the plain border |
| Needs you | Alert | It needs you |
| Blocked | Circle with a slash (`Ban`) | It is blocked |
| At rest (`idle`) | Solid gray dot, the one of "idle" in the corner of the flow | It is open, and nothing works on it now, such as a talk after Claude's answer. The card keeps the plain border |
| Done | Check | It happened, and it is over |
| Skipped | Circle with a line across (`CircleMinus`) | It will not run. The card says `Skipped · <reason>`, or only `Skipped` when the reason isn't known |
| Unknown | Question mark | It began or should have ended, and the result can't be read |

- **One card is always live** while Claude works, also between two agents: the current card then says that Claude prepares it. When every card is done, the last one says that Claude finishes up. An idle run has no live card.
- When a run needs you, a card is orange, and it says why in a few plain words, such as `asks for permission`, `has a question`, or `has a plan for you to approve`. The Next step card says the same. When the app can't tell which engineer asks, all working engineers are orange. A card with a PR to merge names the PR.
- The flow and the strip show the run's settled cards, so they always agree with the status word.
- Text on a card is for the user: plain words, with no option names or code words.
- Dim a card by color, never by opacity. A skipped card is dimmed as a whole: the page color as its fill, and muted text. A waiting card keeps the fill and the normal text color on its label, so the two differ clearly. An unknown card's label is muted.

### Still running

- While a background command is left after Claude's turn ended, the Next step card and the card where the run is now have one more muted line under their detail: **Still running: 1 background command**. Both show it and drop it together. On a stack, the stack has it. It has the number and never the command's text, so it has one length. It is no status, so it has no dot, and the sign of the card stays: a command alone never gives the turning ring.

## Why it's this way

- **Agents, not sprints and waves:** the user wants to see who works. How pod groups the work is on the wave board ([decision](../decisions.md#2026-12-27--the-run-flow-shows-agents-with-a-stack-and-a-side-panel-human)).
- **Cards with no pod word:** more workflows will come, and the Archive must show an old run without pod's files (issue #289).
- **The side panel is outside the canvas:** pan and zoom would move it, and make typing and selecting hard. It takes any content, so an agent can get its own terminal there later (#297).
- **A card opens the terminal, not a log:** a log line such as "Bash: command" told the user nothing ([decision](../decisions.md#2026-12-30--a-card-opens-the-terminal-in-every-state-and-its-log-is-gone-human-with-agent-defaults)).
- **Held keys:** before the fix, Enter held on the step sent 55 Enters to the session in the real app. In a permission box, the first choice is "Yes".

## Gotchas

- **The middle button does more than press.** On Windows, a press and a move scrolls the page, and the flow moves with it. `preventDefault()` on the press stops that, but it also keeps the focus where it was. On Linux, the button pastes into what has the focus, so a press on a card would paste into Claude's terminal. So `FlowCanvas` moves the focus itself. To get the Windows scroll on Linux, start Electron with `--enable-blink-features=MiddleClickAutoscroll`.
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
- 2026-12-30 · task card-opens-terminal · changed: a card opens Claude's terminal in every state, and a press on it never drags the flow. Removed: the agent's log in the side panel, and the rows that opened it ([decision](../decisions.md#2026-12-30--a-card-opens-the-terminal-in-every-state-and-its-log-is-gone-human-with-agent-defaults)).
- 2026-12-30 · task pod-0-29-0 · changed: a review can send the work back twice, as pod 0.28.0 does. A stop after any fix that no review checked now says `fixes not checked`, also after the first one.
- 2026-12-30 · task pod-0-29-0 · fixed: after a change that the user asked for once the review passed, Merge is the user's, and the Reviewer card says `fixes not checked`.
- 2026-12-30 · task pod-0-29-0 · fixed: the Next step card of a one-off run whose last review still finds problems no longer says only that the PR is reviewed.
- 2026-12-31 · task middle-press-moves-card · fixed: on Windows, a middle press in the flow and a move scrolled the page, so the cards moved.
