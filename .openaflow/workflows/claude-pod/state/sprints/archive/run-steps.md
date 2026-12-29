# Sprint: Run steps

_From plan: .openaflow/workflows/claude-pod/state/plans/real-runs.md · Slug: run-steps · Status: archived · Generated: 2026-12-27_

## Status board

| Wave | Slice | Title | Branch | PR | Status | Depends on |
|------|-------|-------|--------|----|--------|------------|
| 1 | M1 | True states: an answered BLOCKED, and a run with no plan yet | run-steps-M1 | https://github.com/alvionlabs/openaflow/pull/315 | done | — |
| 1 | F1 | The flow box: border, status word, and the signs of the steps | run-steps-F1 | https://github.com/alvionlabs/openaflow/pull/315 | done | — |
| 2 | G1 | General steps, pod's translator, the Start step, and one step always live | run-steps-G1 | https://github.com/alvionlabs/openaflow/pull/316 | done | M1, F1 |
| 3 | T1 | A step that needs you opens its terminal beside the flow | run-steps-T1 | https://github.com/alvionlabs/openaflow/pull/317 | done | G1 |

Each wave leaves all of `pnpm test:electron` green on its own. So G1 changes the steps and the page that draws them in one slice.

## Shared contract

**1. A step** (G1, in `packages/model/src/steps.ts`). Today's `Step`, `Stage`, and `StepState` move there from `pipeline.ts` and keep their names. (`RunStep` in `send.ts` is something else.)

```ts
export type StepState = 'done' | 'live' | 'wait' | 'you' | 'blocked' | 'unknown' | 'skipped'
export type Step = {
  key: string
  label: string
  state: StepState
  detail: string              // for 'skipped': only the reason, or ''
  detourOf?: string           // '<stage key>:<step key>': runs only if that step sends the run here
  waitsOnPr?: true            // 'you' because a PR waits on the user's merge
  terminal?: string           // the session marker, when the step needs the user in that terminal
  merge?: { number: number }  // as today
}
export type Stage = { key: string; caption: string; steps: Step[] }
```

Steps are plain data, so sprint `run-end` can save them. Nothing saves them in this sprint.

**2. What each state means**

| State | Sign | When |
|---|---|---|
| `wait` | Empty circle | Nothing of the step has begun. It means only that |
| `live` | Blue dot, as today | Claude works on it, or prepares it |
| `you` | Alert, as today | It needs the user |
| `blocked` | As today | It is blocked |
| `done` | Check, as today | Data proves it |
| `skipped` | Circle with a line across (not `Ban`, which is the blocked sign) | It will not run. The card says `Skipped · <reason>`, or only `Skipped` when the reason isn't known. Never make up a reason |
| `unknown` | Question mark | It began or should have ended, and the result can't be read |

**3. The run's state** (M1). The sidebar, the status word, the border, and the steps all follow `RunSummary.state`.

- **An answered BLOCKED no longer makes a run red.** This holds for a plan and for a one-off run:

| The run's session | State after the answer |
|---|---|
| Works | `running` |
| Asks, or stopped | `needs-you` |
| Has no turn yet | By its agents, else `idle` |

  Another BLOCKED with no answer, or a slice that the docs call blocked, still wins. The answer changes only what the run looks like. The listing, the replies, the send keys, and what Auto-continue sends stay as they are. While pod works after the answer, a wave PR of autopilot is pod's again.
- **A run with no plan yet** follows its shown session's turn, no longer only "it is open":

| Its session | `work` | `talk` |
|---|---|---|
| Starts, works, or has no turn yet | `running` | `running` |
| Asks, or waits at a trust or sign-in prompt | `needs-you` | `needs-you` |
| Turn ended by itself, or no prompt yet after the start | `needs-you` | `idle` |
| Turn ended by an API error | `needs-you` | `needs-you` |
| Turn interrupted | `needs-you` | `idle` |
| Session ended or stopped | `idle` | `idle` |

  A repo's own page keeps today's rule. None of these raises a toast or a banner.

**4. The steps agree with the state** (G1, `settleSteps` in `steps.ts`). It takes the translated stages, the run's state, and the session that asks or stopped. First, the **current step** is the first match of:

1. The first `live`, `you`, or `blocked` step without `waitsOnPr`.
2. The first `wait` step after the last step that ran, leaving out detours.
3. The last step that isn't a detour.

Then:

- **The session asks:** the current step is `you`, with its `terminal`, also when a PR waits on another step.
- **`needs-you` or `blocked`,** and no step is `you` or `blocked`: the current step takes that state. When the session stopped, the step gets its `terminal`.
- **`running`,** and no step is `live`: the current step is `live` and says that Claude prepares it. When every step is done (pod's cleanup turn), the last one is `live` and says that Claude finishes up. Several `live` steps are one parallel group, and all stay.
- **`idle`:** nothing changes, and no step is `live`.

So while a run reads `running`, a step is always live, also between agents. When it needs the user, a step is always orange. A blocked or orange step comes before a live one.

**5. Where pod ends**

- **General, with no pod word** (pod, plan, sprint, wave, slice, autopilot, engineer, reviewer, queue), also in comments: `steps.ts`, everything in `screens/runs/flow/` that draws the flow, its canvas, and its split, and `ProgressStrip.tsx`. `steps.ts` imports nothing of pod.
- **Pod's:** the translator (`flow-steps.ts`, `pipeline.ts`, `fix-runs.ts`), the wave board with its link and `Wave N of M`, the engineer view, the Waiting, Log, and Files tabs, the words and sends of the Next step card, the kinds of work, and the small line under the title.
- **`RunsScreen.tsx` is the seam:** it asks the translator for the steps of any run with one call, and no longer picks by the kind of run.
- **The second flow** (one agent, one PR, no plan) is a test fixture only: a small translator that gives `Stage[]`. It ships nowhere.

**6. Tests.** AGENTS.md limits them: extend a test before you add one, and pin no wording or styling. Find parts by role, name, or `data-slot`. Electron tests run after `pnpm build`, on a hidden screen, with a fake `claude` only.

## Per-slice detail

### M1: True states: an answered BLOCKED, and a run with no plan yet
- **Scope:** contract 3, in the model. The page reads it with no change.
  - **Two meanings of "halted":** `isHalted` and `stopsRun` also decide listing, replies, and sends. Those keep reading every pending BLOCKED. Only the state, the steps, the Log's and the wave board's words, and the card's status read an unanswered one.
  - **An answered BLOCKED in the Waiting tab** is no longer red. It stays listed until pod resolves it.
  - **The card always agrees with the state:** a run that needs the user never says "Nothing to do". A stopped one-off run with an answered BLOCKED gets the stop card with **Open terminal**.
  - **Card of a run with no plan yet:** its status is the run's state, and it has **Open terminal**. After an ended turn it points to Claude's last message, not to a trust prompt. An idle talk doesn't say that a session runs.
  - **One rule:** the run keeper saves the same state that the list shows. Replace its own copy (`STATE_OF_DOT`) with the model's function.
  - **Skipped detail:** the no-review text in `fix-runs.ts` becomes only the reason (contract 1). F1 adds the word.
  - The join must still never read a run's turn (`run-turn.ts`).
- **Files owned:** in `packages/model/src/`: `pipeline.ts`, `pipeline.test.ts`, `fix-runs.ts`, `fix-runs.test.ts`, `runs.ts`, `runs.test.ts`, `hosted.ts`, `hosted.test.ts`, `next-steps.ts`, `next-steps.test.ts`, `replies.ts`, `replies.test.ts`, `send.ts`, `send.test.ts`, `run-model.test.ts`, `autopilot.test.ts`; `packages/server/src/runs/run-keeper.ts`, `packages/server/src/runs/run-keeper.test.ts`; in `packages/web/src/screens/`: `runs/run-state-agreement.test.ts`, `runs/list/runs-list.test.ts`, `runs/flow/next-step.test.ts`, `board/board-view.ts`, `board/board-view.test.ts`
- **Success criteria:**
  - `[test] After the answer to a BLOCKED, every view reads running, needs you, or idle by the session, and an unanswered one beside it still reads blocked — packages/web/src/screens/runs/run-state-agreement.test.ts › an answered BLOCKED`
  - `[test] The same for a one-off run, whose card then says how to go on — packages/model/src/fix-runs.test.ts › an answered BLOCKED`
  - `[test] The run stays listed, and gets the same reply and the same send key as before — packages/model/src/send.test.ts › an answered BLOCKED`
  - `[test] Each row of the second table in contract 3, for work and for a talk — packages/model/src/runs.test.ts › the state of a run with no plan`
  - `[test] The card has the state of the run, and no card of a run with no plan raises a toast — packages/model/src/next-steps.test.ts › a run with no plan yet`
  - `[test] The saved state is the one that the list shows, also with no plan — packages/server/src/runs/run-keeper.test.ts › saves the state that the list shows`
- **Depends on:** —
- **One-way door:** none
- **Model:** top

### F1: The flow box: border, status word, and the signs of the steps
- **Scope:** contract 2 (how it looks) and the plan's `## Look`: **Signs**, **Flow border**, and **Status word**. Web only, with the data that the page gets today.
  - **Border:** one map from the run's state to a tone: blocked, needs you, finished (green), or none for running and idle. The color is 45% of the status color, mixed into `--border`. The map holds `finished` already, but nothing gives it until `run-end`. The box says its tone in a data attribute. It never pulses.
  - **Status word:** on a page with a flow, it leaves the title row and sits in the top right corner of the box, with its dot. It takes no pointer events. The view of the whole flow stays clear of it, as it does of the zoom bar.
  - **In a narrow column,** the word is in the flow summary line, and that line has the border while the flow is folded. The open flow under it doesn't repeat the word.
  - **A page with no flow** (a repo page, the wave board view, a run with no steps) keeps the status in the title row. So the word is on the page exactly once.
  - **Signs:** contract 2. The flow summary uses the same signs and words.
  - **Dimming:** by color, never by opacity. The whole skipped card is dimmed: the page color as its fill, and muted text. A waiting card gets the normal text color on its label, so the two differ clearly. Every text pair must be in `contrast.test.ts` already. If one isn't, add it.
  - **`DESIGN.md`:** the signs, the border, and the new place of the status word. Also contract 3 in one line: what the state of a talk and of an answered run says.
- **Files owned:** in `packages/web/src/screens/runs/`: `RunsScreen.tsx`, `runs-screen.test.ts`, `flow/RunFlow.tsx`, `flow/run-flow.test.ts`, `flow/plan-view.ts`, `flow/plan-view.test.ts`, `flow/canvas/FlowCanvas.tsx`, `flow/canvas/canvas-view.ts`, `flow/canvas/canvas-view.test.ts`, `header/RunHeader.tsx`, `header/run-header.test.ts`; `packages/web/src/theme/contrast.test.ts`, `DESIGN.md`
- **Success criteria:**
  - `[test] Waiting, skipped, and unknown each have their own mark, and none of them is the blocked mark — packages/web/src/screens/runs/flow/plan-view.test.ts › flow columns`
  - `[test] A skipped card says Skipped with its reason, and only Skipped without one — packages/web/src/screens/runs/flow/plan-view.test.ts › a skipped step says why`
  - `[test] The box has the tone of the run's state: none while it runs or is idle — packages/web/src/screens/runs/flow/run-flow.test.ts › the border of the flow box`
  - `[test] The status is on the page once: in the flow box, in the summary line of a narrow column, and in the title row of a repo page and of the wave board — packages/web/src/screens/runs/runs-screen.test.ts › where the status is`
  - `[test] No node of the whole-flow view lies under the status word — packages/web/src/screens/runs/flow/canvas/canvas-view.test.ts › the whole flow stays clear of the corners`
  - `[manual] A skipped card is clearly quieter than a waiting one and still easy to read, and the border is subtle beside the full color of the step — the browser version, in dark and light, at desktop width and 375 px`
- **Depends on:** —
- **One-way door:** none
- **Model:** sonnet

### G1: General steps, pod's translator, the Start step, and one step always live
- **Scope:** contract 1, 2 (when each state applies), 4, and 5, in the model and on the page together.
  - **Public interface:** from `steps.ts`, the types and `settleSteps`. From `flow-steps.ts`, `runSteps(repo, run, now): Stage[]`: the settled steps of any `RunSummary`, and `[]` for a repo page.
  - **Start step:** each run's flow has it, as the first step of the first stage, so no stage is added. A run with no plan yet has one stage with only Start. It is there from the first Board with the run, before any agent or hook line, and also in a repo whose docs can't be read.
    - With no plan yet, Start follows the run's state. An idle talk reads `done`. After the session ended, it is `done` if Claude got a prompt, else `unknown`.
    - Once the run has a plan or a task, Start is `done`.
  - **When the run gets its plan,** the flow grows in the same box: the page, the height, and the open tab stay.
  - **Pod's translator**, on top of today's rules:
    - **Fix pass** (and a one-off run's Round 2) is `skipped`, with the reason that the review passed, once pod handed the PR over or it merged with no fix pass. With a no-review PR, the reason is that there was no review. If the final review still fails, it stays `wait`.
    - **A merged one-off run with no transcript left:** Fix pass and Round 2 are `unknown`. Engineer and Round 1 stay `done`, as today.
    - **Cut off:** a step whose agent never handed back is `you` while the run needs the user, else `unknown`. Never `wait`.
    - **A wave that began** (an agent, or a pushed or done slice) and stands still in an idle run is `unknown`.
    - **Replied go** is `wait` until a sprint is drafted, being drafted, or done. Then it is `done`, because that proves it.
    - **Research, Look, and each wave** keep their rules. Skipped details hold only the reason.
    - **Detours:** `detourOf` replaces the key table in the web view. Round 2 stays on the main path, as today, but it never becomes the current step while no fix pass ran.
  - **The page:** move the flow's part of `plan-view.ts` to `flow-view.ts`. The header's part stays. The progress strip reads the same settled steps, and shows for any run with two or more, so also for a one-off run.
  - **The second flow and the word check:** contract 5.
  - **`DESIGN.md`:** the Start step, "one step is always live", and where the progress strip shows.
- **Files owned:** in `packages/model/`: `src/steps.ts` (new), `src/steps.test.ts` (new), `src/flow-steps.ts`, `src/flow-steps.test.ts`, `src/pipeline.ts`, `src/pipeline.test.ts`, `src/fix-runs.ts`, `src/fix-runs.test.ts`, `src/index.ts`, `src/active-time.test.ts`, `src/autopilot.test.ts`, `src/dispatch.test.ts`, `src/next-steps.test.ts`, `test/continued.test.ts`, `test/fixtures.test.ts`; `packages/server/src/board/board-service.test.ts`; in `packages/web/src/screens/runs/`: `RunsScreen.tsx`, `runs-screen.test.ts`, `run-state-agreement.test.ts`, `flow/*`, `flow/canvas/*`, `flow/flow-view.ts` (new), `flow/flow-view.test.ts` (new, from `plan-view.test.ts`), `flow/tiny-flow.test.ts` (new), `header/ProgressStrip.tsx`, `header/RunHeader.tsx`, `header/run-header.test.ts`, `log/log-tab.test.ts`; `test/general-steps.test.ts` (new), `packages/desktop/test/real/real-session.test.ts`, `DESIGN.md`
- **Success criteria:**
  - `[test] Each rule of contract 4, on plain steps: works between agents, works with every step done, asks beside a waiting PR, stopped, blocked, and idle — packages/model/src/steps.test.ts › the steps agree with the state of the run`
  - `[test] A plan run and a one-off run each have a live step at every moment while Claude works: before the first agent, between two agents, and in the cleanup turn — packages/model/src/flow-steps.test.ts › one step is always live`
  - `[test] Start is live from the first Board, orange when Claude asks before any agent, and done once the run has a plan — packages/model/src/flow-steps.test.ts › the Start step`
  - `[test] Fix pass is skipped with its reason after a review that passed, waits while the review fails, and is unknown with no transcript — packages/model/src/flow-steps.test.ts › a step that did not run`
  - `[test] A step that was cut off never reads as waiting or done — packages/web/src/screens/runs/run-state-agreement.test.ts › a review or a fix pass cut off by the stop never reads done`
  - `[test] The one-agent flow goes from Start through a question to a merged PR on the real flow box and strip — packages/web/src/screens/runs/flow/tiny-flow.test.ts › a flow that is not pod's`
  - `[test] No general file has a pod word or imports pod's code, and the check finds a planted one — test/general-steps.test.ts › general steps know nothing of pod`
  - `[test] The page shows the flow of a run with no plan, and keeps the box when the plan comes — packages/web/src/screens/runs/runs-screen.test.ts › the page stays when the run gets its plan`
  - `[test] In the real app, a run started on the page shows its flow before any agent — packages/desktop/test/real/real-session.test.ts › a started run survives a restart`
  - `[manual] The flow of a new run, and a one-off run with its strip, look right — the browser version with a session record (smoke recipe), in dark and light, at desktop width and 375 px`
- **Depends on:** M1, F1
- **One-way door:** none
- **Model:** top

### T1: A step that needs you opens its terminal beside the flow
- **Scope:** the plan's `## Look`, **1 A, split** and **Transition**. Desktop app only: with no terminal bridge, no step is a button.
  - **What opens it:** a click on a `you` step with a `terminal`. A step that waits on a PR, and a blocked one, open nothing: the Next step card has their action. A drag that starts on the step pans the canvas and opens nothing.
  - **After Start,** the page opens the split with the new session's terminal and the focus in it, in place of the Terminal tab. G1 found that the tab scrolls the new flow out of view. So the split can also open on a step that is live, but only by Start: a click still needs an orange step. The page doesn't scroll while the split is in view. In a narrow column, where the terminal is under the flow, it scrolls only as far as the terminal needs. **Resume** keeps the place where the user pressed it.
  - **Open terminal on the Next step card** (issue #289: the card "opens the same terminal") does the same as a click on the step, when an orange step has that session. With no such step, it opens the Terminal tab, as today.
  - **By keyboard:** the step is a real button in the Tab order, with the normal focus ring and a name that says it opens the terminal. A screen reader meets the step once.
  - **Layout:** from 768 px of main column (`@3xl/main`), the flow is 320 px wide at the left, and the terminal takes the rest at the height of the canvas. Below that, the terminal goes under the flow, as high as in the tab. The fold of the flow follows the width of the whole box, so the split never folds it. The terminal is never inside the pan and zoom area.
  - **What it shows:** today's terminal panel for that session: the live terminal, or the stop bar with **Resume** and **Dismiss**. The focus goes into it, as with **Open terminal**.
  - **One terminal for a session on the page:** opening the split closes the Terminal tab. Opening that tab closes the split.
  - **Closing:** a Close button in the split, or a second click on the step. Escape belongs to Claude. The focus goes back to the step, or to the run's title when the step is no longer a button. Leaving the run or a reload also closes it, and so does a dismissed session.
  - **It stays open** when Claude goes on, when the run gets its plan, and when another session asks. A click on that other step then shows its session. After **Resume**, it shows the resumed session.
  - **Transition:** about 200 ms to open and to close. The flow slides, and the clicked step stays in view, also when the user had moved the view. The session gets exactly one resize for each opening, at the end, and none in between. A press during the move turns it around, still with one resize at most. A drag of the canvas handle resizes the terminal once, when it ends. With reduced motion, everything changes at once.
  - **`DESIGN.md`:** the name of the split, its rules, and the 768 px use of `@3xl/main`.
- **Files owned:** in `packages/web/src/screens/runs/`: `RunsScreen.tsx`, `runs-screen.test.ts`, `use-open-tab.ts`, `use-asked-session.ts`, `flow/*`, `flow/FlowSplit.tsx` (new), `flow/canvas/*`, `terminal/*`; `test/general-steps.test.ts`, `packages/desktop/test/real/real-terminal-tab.test.ts`, `packages/desktop/test/fixtures/tab-claude.mjs`, `DESIGN.md`
- **Success criteria:**
  - `[test] A click, and Enter, on the orange step, and **Open terminal** on the card, open its own session beside the flow, and a step that waits on a PR and the browser build open nothing — packages/web/src/screens/runs/runs-screen.test.ts › the terminal beside the flow`
  - `[test] After Start, the flow and the terminal are both in view, with the focus in the terminal — packages/desktop/test/real/real-terminal-tab.test.ts › the terminal beside the flow`
  - `[test] The split and the Terminal tab never show together, and the split closes by its button, by the step, by another run, and by Dismiss — packages/web/src/screens/runs/runs-screen.test.ts › the terminal beside the flow`
  - `[test] The same terminal element stays when Claude goes on and when the run gets its plan — packages/web/src/screens/runs/runs-screen.test.ts › the terminal beside the flow`
  - `[test] The clicked step is in view after the split, also after the user moved the view — packages/web/src/screens/runs/flow/run-flow.test.ts › follows the current step until you move the view, and again after Go to the current step`
  - `[test] In the real app, a question turns the step orange, a click opens its terminal with the focus in it, the session gets one resize, and typed text reaches it; with reduced motion too — packages/desktop/test/real/real-terminal-tab.test.ts › the terminal beside the flow`
  - `[manual] The move is smooth, nothing outside the box jumps, and the terminal goes under the flow in a narrow column — the desktop app from source (pnpm desktop:dev) with temp folders and a fake claude, in dark and light, at 1280, 800, and 375 px`
- **Depends on:** G1
- **One-way door:** none
- **Model:** top

## Notes from M1 for G1

- `isHalted` and `stopsRun` still count answered entries: they decide listing, replies, and sends. For what a run looks like, use `isHaltedNow`, `isAnsweredBlocked`, and `holdsRun`.
- `planlessState(repo, saved, now)` in `hosted.ts` gives the state and the shown session of a run with no plan. `endedTurn` gives its ended turn.
- The detail of a skipped Round 1 is now only `--no-review`. Reasons are read by the user, so say it in plain words, such as `no review asked`.

## Notes from F1 for G1

- The tone map `flowTone` is in `flow/plan-view.ts`, in the part that moves to `flow-view.ts`. `FlowTone` is in `canvas/canvas-view.ts`.
- In a blocked plan run, a wave with a PR stays orange inside the red box. Contract 4 decides what the steps say then.

## Notes from G1 for T1

- **From `@openaflow/model`:** `settleSteps(stages, state, session?)`, where `session` is `{ marker, is: 'asking' | 'stopped', says }`; `currentStep(steps)`, the index of the current step; `runSteps(repo, run, now)`, the settled steps of any run, `[]` for a repo page. `Step.terminal` is the session marker, only on a `you` step that needs the user there, never with `waitsOnPr`.
- **From `flow-view.ts`:** `flowStages`, `flowSummary`, `flowEdges`, `segments`, and `flowTone`. `FlowStep` has `detourOf` and `waitsOnPr`, but not `terminal` yet: add it in `flowStages`.
- **The first step's key changes** from `start:start` to `think:start` or `build:start` when the plan or the task comes. The split must stay open then.
- **`test/general-steps.test.ts`** treats each new file in `flow/` as general, so `FlowSplit.tsx` can't import from `terminal/`: pass the panel in.
- **Don't run `agent-browser` while Electron tests run:** it hung for 2 minutes.

## Notes for the orchestrator

- **Stop after this sprint (human, 2026-12-27):** close `run-steps`, then stop and tell the human. Don't plan or start `run-end` until they say so.

- **Steps are not saved in this sprint.** Nothing reads a saved step before the Archive, so the table, its migration, and the keeper's part go to `run-end`. Steps in the plan's **Data** have `who` and `next`. No screen of this sprint shows them, so contract 1 leaves them out: `run-end` adds what it saves.
- **Defaults taken here** (file them as one `PENDING`): a talk whose turn ended reads idle, and other work needs you. A PR step opens no terminal. **Open terminal** on the card opens the split when an orange step has that session, else the tab. The strip also shows on task runs. Replied go is done once a sprint is drafted. The split puts the terminal beside the flow from 768 px of main column.
- **After M1 merges,** resolve the queue entry of 2026-12-26 on PR #305 (an answered `BLOCKED` keeps a run red).
- **Wave check:** all of `pnpm test:electron` in each wave. No slice touches what the app ships beside its code, so no packaging run is needed.
- **No look slice (`L1`):** the plan adds no color, font, or control.
- **Docs at the sprint's end:** `runs-and-pipeline.md` (also its lines "An answer doesn't clear a stop" and the flow's keys), `saved-runs.md`, `queue-and-replies.md`, `hosted-sessions.md`, `features.md`, and `codebase-structure.md` (general steps and the translator).

## Sprint summary

- **Synced with merge-target:** up to date
- **Slices shipped:** M1, F1, G1, T1
- **Queue entries:** resolved 1 (the note of PR #305: an answered run stayed red), deferred 9: the defaults of the sprint, M1, F1, G1, the split after Start, and T1; the words after an approval; the window that closed once. K1's entry on a reused task name still waits for `run-end`.
- **Slice log:**
  - M1: top · not checked the new cards in the desktop window · test-first yes · runtime the built server with made-up sessions · 2 NOTEs · time lost 2 min
  - F1: sonnet · not checked the desktop window · test-first yes · runtime the built page on a made-up Board · 3 NOTEs · time lost none
  - G1: top · not checked real `claude` · test-first no, by red check · runtime the built server and the real app · 6 NOTEs · time lost 7 min (`agent-browser` beside Electron tests)
  - T1: top · not checked Windows, macOS, a physical keyboard · test-first no, by red check · runtime the real app on a hidden screen · 2 NOTEs · time lost 10 min on one failed run
  - Wave fixes: "answered" in the Waiting tab (inline); what Claude asks for (`w2-fix`); held keys never reach Claude (T1); a layout test that read two boxes at two moments (inline)
- **For `run-end`:** steps are plain data and are not saved yet. `who` and `next` are left out until something shows them. The border already has the tone `finished`, but nothing gives it.
- **Agent context at hand-back:** about 2.2 million tokens over the planner, four engineers, and the wave fixes — *each agent's final context size, not tokens billed*
