# Sprint: Agent cards

_From plan: .openaflow/workflows/claude-pod/state/plans/real-runs.md · Slug: agent-cards · Status: archived · Generated: 2026-12-27_

## Status board

| Wave | Slice | Title | Branch | PR | Status | Depends on |
|------|-------|-------|--------|----|--------|------------|
| 1 | G1 | General cards: types, the stack rule, and one card always live | agent-cards-G1 | https://github.com/alvionlabs/openaflow/pull/318 | done | — |
| 1 | H1 | The Board says which agent asks, and how many fixes a review found | agent-cards-H1 | https://github.com/alvionlabs/openaflow/pull/318 | done | — |
| 1 | P1 | The agent's live log and the list of finished agents, as parts | agent-cards-P1 | https://github.com/alvionlabs/openaflow/pull/318 | done | — |
| 2 | M1 | pod's translator gives agent cards for every kind of run | agent-cards-M1 | https://github.com/alvionlabs/openaflow/pull/319 | done | G1, H1 |
| 2 | C1 | Draw cards, stack, background, and arrows on the canvas | agent-cards-C1 | https://github.com/alvionlabs/openaflow/pull/319 | done | G1 |
| 3 | S1 | The run page shows the cards, and the old steps go | agent-cards-S1 | https://github.com/alvionlabs/openaflow/pull/320 | done | M1, C1 |
| 4 | S2 | A click opens the log or the list in the side panel | agent-cards-S2 | https://github.com/alvionlabs/openaflow/pull/321 | done | S1, P1 |
| 4 | X1 | A task whose review found problems never says that its PR is ready | agent-cards-X1 | https://github.com/alvionlabs/openaflow/pull/321 | done | S1 |

Waves 1 and 2 add new parts beside the old ones, so the page doesn't change and every old test stays green. S1 switches the page, and it owns each test that pins the old layout.

## Shared contract

The design is the plan's `## Look` › **Agent cards**: its drawing and the human's seven rules. The rules below add what it leaves open.

**1. Types** (G1, in `packages/model/src/steps.ts`, beside today's types until S1 removes those):

```ts
export type CardState = StepState | 'held'          // held: its work is done for now, and it waits for something
export type Who = { icon: 'ai' | 'person'; name: string }
export type CardLog = {
  agent: string          // the id of the agent whose log opens
  time?: string          // '1 min so far', or '6 min' once it ended
  terminal?: string      // the marker of the session that started it, while the board has that session
}
export type FlowCard = {
  key: string            // unique in the flow. It stays when the state changes and when the card joins the stack
  label: string          // 'Engineer'
  who: Who
  state: CardState
  detail: string         // for 'skipped': only the reason, or ''
  log?: CardLog
  endedAt?: number       // orders the stack
  waitsOnPr?: true       // as in Step
  terminal?: string      // as in Step: the session that needs the user. Only settleCards sets it
}
export type FlowSlot = { key: string; cards: FlowCard[] }        // one place on the path, left to right
/** Work that goes back between two slots. `rest`: its words at rest. `active`: its words while work goes back now. */
export type FlowBack = { from: string; to: string; rest: string; active?: string }
export type CardFlow = { slots: FlowSlot[]; back?: FlowBack }

export function settleCards(flow: CardFlow, state: StepsState, session?: WaitingSession): CardFlow
export function currentCard(flow: CardFlow): FlowCard | undefined
export function slotParts(slot: FlowSlot): { stack: FlowCard[]; cards: FlowCard[] }
export function isReached(flow: CardFlow, slot: number): boolean
```

`WaitingSession` gets `agents?: string[]`: the ids of the agents that ask.

**2. General rules** (G1). Reading order is slot by slot, and in a slot as listed.

- **Stack:** the `done` cards of a slot, when there are two or more, newest `endedAt` first. Cards with no `endedAt` come last, and the later in the list goes first. Every other state stays a card. With fewer than two, `stack` is empty.
- **Current card,** first match: a `you` or `blocked` card without `waitsOnPr`; any `you` or `blocked` card; the first `live` card; the first `wait` or `held` card after the last card that began; the last card that isn't skipped.
- **Began:** every state but `wait`, `held`, and `skipped`.
- **Path:** the arrow into a slot is bright when that slot or a later one has a card that began or is `held` (`isReached`). Every other arrow is faint.
- **`settleCards`** keeps the rules of today's `settleSteps`, with these changes:
  - **The session asks:** each unfinished card whose `log.agent` is in `session.agents` turns `you`, with the session's `terminal` and words. No such card (no id, an unknown one, or the main Claude asks) → every `live` card with a `log` turns `you`, except one whose `log.terminal` names another session. None of those either → the current card does.
  - **`running`** with no `live` card: the current card turns `live`. This covers the time between two agents. Several `live` cards all stay.
  - **`idle`:** a `live` card turns `unknown`, and `back.active` goes.
  - A card that changes state keeps its `key`, `label`, `who`, and `log`.

**3. Who asks** (H1). A hook line from an agent has `agent_id`, which is the `<id>` of its `agent-<id>.jsonl` and so the `AgentRun.id`. The turn becomes `{ state: 'asks'; at; kind?; agents?: string[] }`: the ids of the agents with an open question, oldest first. The main Claude is not in it, and with no agent the field is missing. An id that doesn't match `^[A-Za-z0-9_-]{1,64}$` is left out.

**3a. How many fixes** (H1). `AgentRun` and `AgentTurn` get `fixes?: number`: how many `[FIX]` findings a `pod:reviewer` handed back, in its last turn and in each turn. Count only the lines of its report's **Findings** that start with `[FIX]` (after a list mark). Only the number leaves the transcript, never the text. With no hand-back yet, or no `Verdict` line in it, the field is missing. A verdict `pass` gives 0.

**4. pod's cards** (M1: `runCards(repo, run, now): CardFlow` in `packages/model/src/run-cards.ts`). The readings, their edges, and their tests in `pipeline.ts` and `fix-runs.ts` stay as they are. "Cut off" means `cutOffState`, as today.

| Slot | Who | Cards |
|---|---|---|
| `research` | Claude | **Researcher:** one card for each of the plan's researchers: `live`, `done` once it handed back, or cut off. With none: one card from today's Research reading. With no research it is `skipped` with no reason |
| `plan` | Claude, with you | **Plan:** see below |
| `build` | Claude | **Engineer:** see below |
| `review` | Claude | **Reviewer:** one card for all rounds: `live` (`round 1 · 6 min`), `held`, `done` (`passed in round 2` only when pod's note says so, else `2 rounds`), or `skipped`, `blocked`, and `unknown` as today |
| `merge` | you | **Merge:** the final PR, as today's Final PR step. `you` says `PR #80 is ready` |
| `main` | you | **Merge to main:** today's staging step, only in a repo with a staging branch |

- **A plan run** has the slots `research` to `main`. **A task or fix run** has `build`, `review`, and `merge`.
- **Plan card:**
  - `done` · `written`, plus the picked look when the plan names one (`written · direction B`). This is the home of Look picked.
  - `held` · `waits for your go` until today's Go reading is done. An autopilot run has no go. This is the home of Replied go.
  - `live` · `plans the next part` while the sprint-planner works, or cut off. Its log is the planner's.
- **Engineer cards of a plan,** in plan order, so no card changes place:
  - **One for each slice that began:** it has an agent, or its docs say pushed, done, or blocked. Its detail is the slice's title.
  - **First match for its state:** the docs call it blocked → `blocked`. Done or pushed, or its newest agent handed back → `done`. A stop names it → `you`. At work, by today's rule → `live`. Else cut off.
  - **Dispatched again, or continued:** still one card, with the newest agent's log. A continued engineer leaves the stack while it works.
  - **Transcript gone:** the docs alone decide, and the card has no `log`. A done sprint with no readable slices is one `done` card with the sprint's name.
  - **A wave's fix engineer** is a card of its own, `fixes the merged work`.
  - **A wave PR** is one card `Merge` in this slot, after the engineers. It is `you` with `waitsOnPr` and `PR #78 · you merge` when it waits on the user. It is Claude's and `live`, with `PR #78 · Claude merges`, when autopilot merges it. It leaves once the PR merged. Its engineers are `done`.
  - **Not started:** a slice that didn't begin has no card. When no card of the slot is unfinished and work is left, one `wait` card comes last: `not started`, or `more to come` after finished ones. The wave board lists the planned slices, as today.
- **Fix after a review** (plan, task, or fix run): a new Engineer card, `fixes 2 problems` by the same number, else `fixes the problems`, one for each round. A second dispatch in the same round stays on that card. For a continued engineer, the fix turn is its own card.
- **A task's builder** is one Engineer card, `builds the change`, from the newest build agent.
- **Reviewer `held`:** `waits for the fixes` while the fix isn't handed back, then `checks the fixes next` until round 2 begins.
- **Back arrow,** `review` → `build`: `rest` is `sends work back, 2 rounds at most`. `active` is `2 fixes needed · round <N> of 2` (`1 fix needed` for one) while the fix isn't handed back. N is the round that asked for it, and the number is the reviewer's `fixes` (contract 3a). With no number, or 0, it says `fixes needed`, with no number. A skipped review has no arrow.
- **Reporter:** once no review or fix is at work, Merge is `live` with `Claude writes the report` and the reporter's log. Beside a review, Merge stays `wait`, with that log.
- **Other agents** (scouts, for example) have no card, as today.
- **Start card** (`start`, Claude), alone in its slot:
  - **It leaves** when the plan is written, or when the task has its first engineer, reviewer, or PR. The written plan counts as the first agent's work.
  - **A run with no plan yet** follows today's Start rules. One started as `plan` or `ship` (the session's `skill`) leaves Start once a researcher of its sessions started: it then has all slots of a plan, with Plan and the later ones on `wait`. Every other kind (Talk, Research, Idea) then has only the `research` slot, because it has no path to a merge. With no researcher, a run keeps Start until it gets a plan or a task.
  - **A task with no agent and no PR yet:** `wait` before `settleCards`, and `unknown` in an idle run.
- **A repo page** has no slots.

**5. What a press does.** A card is a button only when it has one of these. First match:

| Card | Desktop app | Browser version |
|---|---|---|
| Has `terminal` | Opens that terminal beside the flow, as today | Next row |
| Has `log` | Opens the agent's log | Opens the log |
| Else, such as Plan, Merge, or a card not started | No button | No button |

The stack is always a button, and it opens the list. In a list, a row with no log is plain text.

**6. Where pod ends.** `steps.ts`, everything in `screens/runs/flow/` that isn't in the test's `PODS` list, and `ProgressStrip.tsx` have no pod word. `runCards` is the only place that turns pod's files and agents into cards.

**7. Privacy.** The log shows only tool names and safe short summaries, from the same route as the engineer view. No prompt, output, or path outside the repo.

**8. Tests.** AGENTS.md limits them: extend a test first, and pin no wording or styling. Find parts by role, name, or `data-slot`. Electron tests run after `pnpm build`, on a hidden screen, with a fake `claude` only.

## Per-slice detail

### G1: General cards: types, the stack rule, and one card always live
- **Scope:** contracts 1 and 2, pure code. Today's `Step`, `Stage`, `settleSteps`, and `currentStep` stay until S1, and `StepState` doesn't change. Add `researcher` to the words that `general-steps.test.ts` forbids.
- **Files owned:** `packages/model/src/steps.ts`, `packages/model/src/steps.test.ts`, `test/general-steps.test.ts`
- **Success criteria:**
  - `[test] Only done cards go on the stack, from two on, with the last to finish on top; one that is held, orange, blocked, or unknown stays a card — packages/model/src/steps.test.ts › the stack`
  - `[test] The named agent alone turns orange; with no name, or an unknown one, all working agents of that session do; with none at work, the current card does — packages/model/src/steps.test.ts › which card asks`
  - `[test] While the run works a card is live, also between two agents and with a held reviewer, two parallel ones both stay, and an idle run has none — packages/model/src/steps.test.ts › the cards agree with the state of the run`
  - `[test] The path is bright up to the last slot that began or is held, also past a skipped one — packages/model/src/steps.test.ts › the path`
- **Depends on:** —
- **One-way door:** none
- **Model:** top

### H1: The Board says which agent asks, and how many fixes a review found
- **Scope:** contract 3a in `transcript.ts`, with the types in `board.ts`: read the hand-back that the parser already finds (the `SubagentHandback` call, else the text of the last turn). And contract 3, in `readTurn` and the `SessionTurn` type. The id also comes from a cut line. An agent's id leaves the list with its question: at its own next line, at its end, or at the end of the turn. Nothing else of the line reaches the Board. Sends, toasts, and states don't change.
- **Files owned:** `packages/server/src/sessions/hook-state.ts`, `packages/server/src/sessions/hook-state.test.ts`, `packages/model/src/board.ts`, `packages/model/src/transcript.ts`, `packages/model/src/transcript.test.ts`
- **Success criteria:**
  - `[test] A question names its agent, two agents are named in order, the main Claude's own question names none, and an answered one leaves — packages/server/src/sessions/hook-state.test.ts › which agent asks`
  - `[test] A reviewer's hand-back gives the number of its FIX findings for each turn, 0 for a pass, and nothing without a verdict or for another agent; no text of the report is kept — packages/model/src/transcript.test.ts › the fixes of a review`
- **Depends on:** —
- **One-way door:** none
- **Model:** sonnet

### P1: The agent's live log and the list of finished agents, as parts
- **Scope:** two parts that S2 puts in the side panel. Nothing shows them yet.
  - **Shared log:** move the tool list of the engineer view, with its loading, missing, stale, and empty words, to `ToolLog.tsx`, with the loader in a hook `useTimeline(repoId, agent)`. The engineer view uses both and looks the same.
  - **Public interface** (`packages/web/src/screens/runs/agents/`):

    ```ts
    type AgentLogProps = {
      repoId: string
      agent: Pick<AgentRun, 'id' | 'lastAt' | 'ended'>
      label: string                 // 'Engineer'
      onTerminal?: () => void       // missing: no line about the terminal
    }
    type AgentListProps = {
      items: { key: string; text: string; time?: string; hasLog: boolean }[]
      onPick: (key: string) => void
    }
    ```
  - **`AgentLog`:** the log, newest row in view, then `To tell this engineer something, open Claude's terminal.` with the last three words as the button. The word for the agent comes from `label`.
  - **`AgentList`:** an ordered list, in the order it gets. A row with `hasLog` is a button.
  - **Another agent:** the old agent's log never shows under the new one, also when its answer comes late.
- **Files owned:** in `packages/web/src/screens/`: `engineer/EngineerView.tsx`, `engineer/ToolLog.tsx` (new), `engineer/engineer-screen.test.ts`, `runs/agents/AgentLog.tsx` (new), `runs/agents/AgentList.tsx` (new), `runs/agents/agent-panel.test.ts` (new)
- **Success criteria:**
  - `[test] The log follows its agent, drops a late answer for another one, and says when there is no transcript — packages/web/src/screens/runs/agents/agent-panel.test.ts › the log of an agent`
  - `[test] A row opens its agent, and one with no log is no button — packages/web/src/screens/runs/agents/agent-panel.test.ts › the list of finished agents`
- **Depends on:** —
- **One-way door:** none
- **Model:** sonnet

### M1: pod's translator gives agent cards for every kind of run
- **Scope:** contract 4, and `settleCards` on the result. `runCards` reads the same data as `runSteps` and asks for the state only from `run.state`. Export the helpers it needs from the files below; change no behavior there. `runSteps` and the page stay as they are. `log.time` uses `spend`, so idle gaps don't count. Move the cases of `flow-steps.test.ts` that still matter to the new test file, as cards: S1 deletes the old file.
- **Files owned:** in `packages/model/src/`: `run-cards.ts` (new), `run-cards.test.ts` (new), `flow-steps.ts`, `fix-runs.ts`, `pipeline.ts`, `index.ts`
- **Success criteria:**
  - `[test] Two engineers at work and five done give two live cards and five done ones, with their titles; a retry and a continued engineer stay one card — packages/model/src/run-cards.test.ts › the engineers of a plan`
  - `[test] A blocked slice, one cut off by the stop, and one with no transcript left each have the state that contract 4 gives, and none that stopped reads done — packages/model/src/run-cards.test.ts › an engineer that did not finish`
  - `[test] A wave PR is one Merge card, the user's by hand and Claude's under autopilot — packages/model/src/run-cards.test.ts › a wave PR`
  - `[test] A review that sends work back: the held reviewer, the new engineer card, and the back arrow's words, for a plan and for a task, from round 1 to the pass — packages/model/src/run-cards.test.ts › work that goes back`
  - `[test] Start is alone until the first agent, the written plan, or the task's PR, stays for a talk, and gives way to the Researcher card in a research run — packages/model/src/run-cards.test.ts › the Start card`
  - `[test] A plan run and a task run have a live card at every moment while Claude works: before the first agent, between two, while the next sprint is drafted, while the report is written, and in the cleanup turn — packages/model/src/run-cards.test.ts › one card is always live`
  - `[test] The go, the picked look, the final PR, and the staging PR are on the cards that contract 4 names — packages/model/src/run-cards.test.ts › nothing vanishes`
  - `[test] The engineer that asks is orange with its terminal, and all working ones are when nobody knows — packages/model/src/run-cards.test.ts › an engineer that asks`
- **Depends on:** G1, H1
- **One-way door:** none
- **Model:** top

### C1: Draw cards, stack, background, and arrows on the canvas
- **Scope:** the drawing, from any `CardFlow`. New files beside today's flow; the changes in `canvas/` only add. No page uses it yet.
  - **Public interface:**

    ```ts
    // card-view.ts, pure
    export type Press = { kind: 'terminal'; card: string; session: string } | { kind: 'log'; card: string } | { kind: 'list'; slot: string }
    export function pressOf(card: FlowCard, opens: ReadonlySet<Press['kind']>): Press | undefined   // contract 5
    export function cardFor(flow: CardFlow, session: string): FlowCard | undefined                  // the first orange card with that terminal
    export function cardSummary(flow: CardFlow): FlowSummary | undefined                            // the current card
    export function cardSegments(flow: CardFlow): Segment[]                                         // one for each slot
    export const stackId: (slot: string) => string
    // CardDiagram.tsx: takes the place of FlowDiagram in RunFlow.tsx
    type CardDiagramProps = {
      flow: CardFlow
      canvas: Omit<CanvasHeight, 'moving'>
      tone: FlowTone | undefined
      corner: ReactNode
      slide: Slide | undefined
      opens: ReadonlySet<Press['kind']>
      opened: string | undefined      // a card key or a stackId: what the side panel shows
      onPress: (press: Press) => void
    }
    ```
  - **Sizes from the drawing:** a card is 188 px wide and at least 84 px high, with 44 px between slots and 10 px between cards in a slot. The background has 12 px around its cards. The stack shows two more edges behind its top card, 6 px apart. Every slot is centered on one line, where the arrows run.
  - **Card:** sign, name, the icon with who does it, one detail. No captions. A `held` card has a half circle in blue and the plain border. The other signs, borders, and dimming are today's.
  - **Stack:** the newest finished card, with the number. **Background:** a quiet fill behind the boxes of a slot, only with two boxes or more (the stack counts as one). It is never a button.
  - **Arrows:** one between two slots, from and to the background when there is one. Bright is `--muted-foreground`, faint is `--line`.
  - **Back arrow:** under the cards, from the middle of `from` to the middle of `to`, with its words below. Faint with `rest`; blue (`--running`) with `active`. The view of the whole flow leaves room for the arrow and its words.
  - **View:** the canvas follows the current card, as today. With several live or orange cards that is the first one, so the view moves only when that one finishes. While `opened` is set, the split's slide keeps that card or stack in view in place of the current one.
  - **Keyboard and screen reader:** each button is in the Tab order, in reading order, with the normal focus ring and `aria-expanded`. Its name has the label, the state, the detail, and what it opens. The stack's name has its number. A held key presses once. A drag pans and presses nothing. A screen reader meets each card once: an ordered list of slots, then the words of the back arrow.
  - **Strip:** a slot is `done` when its cards are all done, or skipped with a later slot begun. `current` is the slot of the current card. Fewer than two slots give none.
- **Files owned:** in `packages/web/src/screens/runs/flow/`: `card-view.ts` (new), `card-view.test.ts` (new), `CardDiagram.tsx` (new), `card-diagram.test.ts` (new), `canvas/FlowCanvas.tsx`, `canvas/canvas-view.ts`, `canvas/canvas-view.test.ts`, `use-flow-layout.ts`; `packages/web/src/theme/plain/connectors.css`, `packages/web/src/theme/contrast.test.ts`
- **Success criteria:**
  - `[test] Two live and five done cards show two cards, a stack of 5, a background, and one arrow in and out; all done shows only the stack and no background — packages/web/src/screens/runs/flow/card-diagram.test.ts › the stack and its background`
  - `[test] Arrows are bright up to where the run is, and the back arrow says its reason while work goes back — packages/web/src/screens/runs/flow/card-diagram.test.ts › the arrows`
  - `[test] Each row of contract 5, by click and by key, with one press for a held key — packages/web/src/screens/runs/flow/card-diagram.test.ts › a press on a card`
  - `[test] A screen reader meets each card and the stack once, in order — packages/web/src/screens/runs/flow/card-diagram.test.ts › the list for a screen reader`
  - `[test] The strip has one segment for each slot, and the summary names the current card — packages/web/src/screens/runs/flow/card-view.test.ts › the strip and the summary`
  - `[test] The whole flow has room for the back arrow and stays clear of both corners — packages/web/src/screens/runs/flow/canvas/canvas-view.test.ts › the whole flow stays clear of the corners`
- **Depends on:** G1
- **One-way door:** none
- **Model:** top

### S1: The run page shows the cards, and the old steps go
- **Scope:** the page uses `runCards` and `CardDiagram`. Only terminals open in this slice: `opens` has `terminal` in the desktop app, and nothing in the browser version.
  - **`RunFlow.tsx`** takes `flow: CardFlow` in place of `stages`, and keeps its frame, fold, border, status word, and split.
  - **Split:** as today, by session. `opened` is the pressed card. After **Start** or **Open terminal** it is the first orange card with that session, or none. When two orange cards share a session, a press on the second one keeps the terminal, gives it the focus, and marks that card. A second press on the marked card closes the split.
  - **Focus after Close:** the marked card if it is still a button, else the run's title.
  - **When Start leaves for the cards,** the box, its height, the open split, and the open tab stay.
  - **The header's strip** reads the same cards. `Wave N of M` and the wave board link stay.
  - **Remove:** the old general types and functions in `steps.ts` (`Step`, `Stage`, `detourOf`, `settleSteps`, `currentStep`), `flow-view.ts`, `buildFlow`, `FLOW_STEPS`, and `runSteps`, with their tests. pod's readings in `pipeline.ts` and `fix-runs.ts` stay, so their step types move to `pipeline.ts`, without the detours. `stagingBranches` stays exported. `flowTone` and `Segment` move to `card-view.ts`.
  - **The second flow** (`tiny-flow.test.ts`: one agent, one PR) becomes a `CardFlow`.
  - **Tests that pin the old layout,** all owned here: `flow-steps.test.ts`, `flow-view.test.ts`, `run-flow.test.ts`, `plan-view.test.ts` (segments), `tiny-flow.test.ts`, `runs-screen.test.ts`, `run-state-agreement.test.ts`, `next-steps.test.ts` (two cases that read the flow), `board-service.test.ts` (two that call `buildFlow`), `real-session.test.ts`, and `real-terminal-tab.test.ts` (it counts more than 5 steps and knows the card's place).
  - **`DESIGN.md`:** the agent cards, the stack, the background, the arrows, `held`, and when Start leaves. Remove stages, detours, and the old sizes.
- **Files owned:** in `packages/model/src/`: `steps.ts`, `steps.test.ts`, `flow-steps.ts`, `flow-steps.test.ts`, `run-cards.ts`, `run-cards.test.ts`, `pipeline.ts`, `pipeline.test.ts`, `fix-runs.ts`, `fix-runs.test.ts`, `index.ts`, `next-steps.test.ts`; `packages/server/src/board/board-service.test.ts`; in `packages/web/src/screens/runs/`: `RunsScreen.tsx`, `runs-screen.test.ts`, `run-state-agreement.test.ts`, `use-asked-session.ts`, `flow/*`, `flow/canvas/*`, `header/ProgressStrip.tsx`, `header/RunHeader.tsx`, `header/run-header.test.ts`; `test/general-steps.test.ts`, `packages/desktop/test/real/real-session.test.ts`, `packages/desktop/test/real/real-terminal-tab.test.ts`, `DESIGN.md`
- **Success criteria:**
  - `[test] An orange card opens its own session's terminal, two that share one move the mark, and each way closes it with the focus on the card or the title — packages/web/src/screens/runs/runs-screen.test.ts › the terminal beside the flow`
  - `[test] The page keeps its box, its terminal, and its tab when Start gives way to the cards — packages/web/src/screens/runs/runs-screen.test.ts › the page stays when the run gets its plan`
  - `[test] The cards agree with the sidebar, the card, and the Log in each state that the file covers today — packages/web/src/screens/runs/run-state-agreement.test.ts › the session's turn`
  - `[test] The one-agent flow goes from Start through a question to a merged PR on the real box and strip — packages/web/src/screens/runs/flow/tiny-flow.test.ts › a flow that is not pod's`
  - `[test] No general file has a pod word or imports pod's code — test/general-steps.test.ts › general steps know nothing of pod`
  - `[test] In the real app, a question turns the card orange, a click opens the terminal with one resize, and typed text reaches it — packages/desktop/test/real/real-terminal-tab.test.ts › the terminal beside the flow`
  - `[manual] Moments 1 to 5 of the drawing, a task run, and a run with only Start look like the design — the browser version with made-up sessions (smoke recipe), in dark and light, at desktop width and 375 px`
- **Depends on:** M1, C1
- **One-way door:** none
- **Model:** top

### S2: A click opens the log or the list in the side panel
- **Scope:** the split becomes the side panel. It shows one thing at a time: a terminal, a log, or a list. Pass `log` and `list` in `opens`, also in the browser version.
  - **One panel:** what opens last takes the place of what shows, with no closing in between. A second press on the same card or stack closes it. So do the Close button, leaving the run, and a reload.
  - **With the tabs:** only a terminal and the Terminal tab exclude each other, as today. A log or a list can show beside an open tab.
  - **Log:** the title is the card's label, its detail, and `log.time`. Below it is `AgentLog`. The link to the terminal is there when the desktop app has the session of `log.terminal`: it puts that terminal in the panel, ready to type. An ended session shows its stop bar.
  - **List:** the title is the label and the number, and the rows are the stack, newest first. A row opens that agent's log, with **Back to the list** above it, which gives the focus back to the row.
  - **While a log is open:** it stays when its agent finishes, joins the stack, asks, or is dispatched again (the newest agent's log then shows). It never turns into a terminal by itself. It closes when its card or its log is gone.
  - **While a list is open:** it follows the stack. With one card left it still lists it, and with none it closes.
  - **Focus:** a log or a list takes it on its title. Escape closes them, but never a terminal. The focus then goes to the card; to the stack when the card is on it; else to the run's title. A panel that closes by itself moves the focus only if it had it.
  - **Layout:** the sizes, the 200 ms move, and reduced motion are the split's. In a narrow column the panel goes under the flow, and the page scrolls only as far as the panel needs. A long log or list scrolls inside the panel.
  - **Room for later:** the panel takes any content, so an agent can get its own terminal there (#297). Build nothing for it now.
  - **`DESIGN.md`:** the side panel in place of the split, and contract 5.
- **Files owned:** in `packages/web/src/screens/runs/`: `RunsScreen.tsx`, `runs-screen.test.ts`, `use-asked-session.ts`, `use-side-panel.ts` (new), `flow/RunFlow.tsx`, `flow/FlowSplit.tsx`, `flow/run-flow.test.ts`, `agents/AgentLog.tsx`, `agents/AgentList.tsx`, `agents/agent-panel.test.ts`; `packages/desktop/test/real/real-terminal-tab.test.ts`, `DESIGN.md`
- **Success criteria:**
  - `[test] A press on a working agent opens its log, the link puts the terminal in its place, and an orange agent opens the terminal at once — packages/web/src/screens/runs/runs-screen.test.ts › the side panel`
  - `[test] The stack lists its agents, a row opens one, and Back returns; the browser version has both, with no link to a terminal — packages/web/src/screens/runs/runs-screen.test.ts › the side panel`
  - `[test] A log stays open while its agent finishes and joins the stack, and closes when the agent is gone; Close and Escape give the focus back as the scope says — packages/web/src/screens/runs/runs-screen.test.ts › the side panel stays with its agent`
  - `[test] In the real app, the pressed card is in view after the move, and the panel is beside the flow at 1280 px and under it at 800 px — packages/desktop/test/real/real-terminal-tab.test.ts › the side panel`
  - `[manual] The log, the list, and the move look like moment 6 of the drawing, and nothing outside the box jumps — the browser version, in dark and light, at desktop width and 375 px`
- **Depends on:** S1, P1
- **One-way door:** none
- **Model:** top

### X1: A task whose review found problems never says that its PR is ready
- **Scope:** a bug that M1 found; the page shows it today too. A task's PR is open while pod reviews it. Between round 1 and its fix, `isWaiting` in `fix-runs.ts` counts any review that ended last, whatever it found. So Merge is orange with `PR #36 is ready`, and the Next step card offers the merge, while the review asked for fixes.
  - **Rule:** when the last review ended with `fixes` above 0 in round 1, and pod's session still works, the PR doesn't wait on the user yet. With no number, today's rule stays. When the session stopped, or after round 2, today's rule stays too: the user can always merge what pod left.
  - The sidebar, the Next step card, the cards, and the merge button follow this one rule. The send rules don't change.
- **Files owned:** `packages/model/src/fix-runs.ts`, `packages/model/src/fix-runs.test.ts`, `packages/model/src/waiting-prs.ts`, `packages/model/src/waiting-prs.test.ts`, `packages/model/src/run-cards.test.ts`
- **Success criteria:**
  - `[test] After round 1 with 2 fixes the run reads running and no PR waits, while the session works; after the stop, after round 2, and with no number, the PR waits as before — packages/model/src/fix-runs.test.ts › a review that found problems`
- **Depends on:** S1
- **One-way door:** none
- **Model:** top

## Notes from wave 3

- **For S2, from S1:**
  - `useAskedSession` also returns `card`, the pressed one, and `show(marker, beside, card?)` takes it.
  - `cardOf(flow, session, pressed)` in `card-view.ts` decides which card is marked.
  - `RunFlow`'s `Split` is `{ open: boolean, card, title, panel, onOpen(press), onClose, onLeave }`. Its `TERMINAL` and `NOTHING` sets are where `log` and `list` go.
- **For X1, from S1:** `NOT_OPEN` is exported from `pipeline.ts`, and `Step` and `Stage` live there now.
- **zsh:** a variable that holds a whole command doesn't split into words. Use a function, or bash.

## Notes from wave 2

- **For S1, from M1:**
  - `run-cards.ts` imports these from `flow-steps.ts`, so they must live on: `fromPipeline`, `readResearch`, `readStaging`, `researchersOf`, `waitingSession`, `planlessStart`, `isStepsState`, `FlowCtx`. It also reads the steps of `buildPipeline` and `buildFixPipeline` by key: `go`, `review`, `final-pr`, `pr`, `round-1`, `round-2`.
  - `flow-steps.test.ts` still has the cases for `readStaging` (a reused or closed PR, or one with no times), research, and `stagingBranches`. Keep those that still have code.
  - **Fix in S1:** a final Merge card that waits says `not started`, as the drawing does, not `not open yet`.
- **For S1, from C1:**
  - `cardSummary` gives no `mark`: use the exported `Sign` from `CardDiagram.tsx` for the summary line. `Segment` and `FlowSummary` are in `card-view.ts` already.
  - Canvas buttons are `button[data-slot="canvas-card"]`. `RunFlow.close()` still looks for `canvas-step`.
  - Keep `flow` and `opens` stable between renders (`useMemo`).
  - The old edge kinds and `data-walked` and `data-optional` in `FlowCanvas.tsx` and `connectors.css` can go.
- **For S1 and S2:** in jsdom, `user.click` on a canvas button raises an uncaught d3 error. Use `fireEvent.click`.
- **Contract 4, changed by M1:** a stop that names a slice, and an engineer at work, come before "pushed or handed back". So an engineer that handed back with a question never goes on the stack (the human's rule 1).

## Notes from wave 1

- **For M1 and C1:** `packages/web/src/screens/board/board-view.ts` also exports a `CardState`, for the wave board. Take the new one from `@openaflow/model`.
- **For M1:** `settleCards` reads `session.agents` only when `is` is `asking` and the run is `needs-you` or `blocked`. In a running run it ignores the session. When every card is skipped, there is no current card: never give such a flow.
- **For M1:** `AgentRun.fixes` and `AgentTurn.fixes` are missing with no hand-back, no verdict, or the verdict `incomplete`. A `fix` verdict with no readable finding gives 0: say it with no number.
- **For S2:** `AgentLog` and `AgentList` have no heading of their own: the panel gives the title. `AgentLog` makes "this engineer" from `label`. `useTimeline` and `ToolLog` are in `screens/engineer/ToolLog.tsx`.
- **Hidden screen for Electron tests:** `/tmp/claude-1000/s/484025002845/scratchpad/hidden-electron.sh <worktree> <display number> [test name]`, after `pnpm build`. Each agent takes its own display number.
- **A new worktree:** `packages/model/test/skills.test.ts` fails until `pnpm build` ran once.

## Notes for the orchestrator

- **Stop after this sprint** (human): close `agent-cards`, then stop and tell the human. Don't plan or start `run-end`.
- **Defaults taken here** (file them as one `PENDING` for the human):
  1. **One card for each piece of work.** A retry or a continued engineer stays the same card. A fix after a review is a new one.
  2. **Pieces that didn't start have no card.** The wave board lists them. After finished engineers, one quiet card says `more to come`.
  3. **A wave PR that you merge** (`/pod:code`) is an orange Merge card beside the engineers, not the last Merge card.
  4. **The number of fixes** comes from the reviewer's report. When the app can't read it, the arrow says `fixes needed · round 1 of 2`.
  5. **Look and go** are on the Plan card. The sprint-planner shows there too, as `plans the next part`. The reporter shows on Merge.
  6. **Merge to main** is a sixth card, only in a repo with a staging branch.
  7. **Start leaves** when the first agent starts or the plan is written. A Talk, Research, or Idea run then shows only its Researcher cards, because it has no path to a merge.
  8. **A question from the main Claude** while engineers work turns all of them orange (rule 4).
  9. **The browser version** opens logs and lists, but no terminal.
  10. **Focus and Escape:** a log or a list takes the focus, and Escape closes it. In a terminal, Escape stays Claude's.
  11. **The strip** in the header has one segment for each place on the path, so five for most plans.
  12. **Each researcher** is its own card, and finished ones go on a stack too.
- **Agent ids:** real hook lines of this project show that `agent_id` is the transcript's id, on `PreToolUse` and `SubagentStop`. Not proved: a real permission request from a background engineer. Without its id, rule 4 applies, so nothing breaks.
- **The queue:** K1's entry on a reused task name stays for `run-end`. No `BLOCKED` is pending.
- **Wave check:** all of `pnpm test` and `pnpm test:electron` in each wave. Don't run `agent-browser` beside Electron tests: it hangs. No slice touches what the app ships beside its code, so no packaging run is needed.
- **No look slice (`L1`):** the plan adds no color, font, or control.
- **Docs at the sprint's end:** `live-steps.md`, `runs-and-pipeline.md`, `engineer-view.md` (the shared log), `hosted-sessions.md` (who asks), `features.md`, and `codebase-structure.md`.

## Sprint summary

- **Synced with merge-target:** up to date
- **Slices shipped:** G1, H1, P1, M1, C1, S1, S2, X1
- **Queue entries:** resolved 1 (a task's PR that read ready too early), deferred 8: the defaults of the sprint, G1, C1, M1, S1, S2, and X1, and the height of the flow box with three engineers. K1's entry on a reused task name still waits for `run-end`.
- **Slice log:**
  - G1: top · not checked a real run · test-first yes · runtime none, pure code · 2 NOTEs · time lost none
  - H1: sonnet · not checked a real question from a background engineer · test-first yes · runtime the built server with made-up sessions · 2 NOTEs · time lost none
  - P1: sonnet · not checked the light theme · test-first yes · runtime a test page and the engineer view, pixel by pixel · 3 NOTEs · time lost 5 min (the hidden screen, and a plan with no session record)
  - M1: top · not checked real PRs · test-first yes · runtime this repo's real Board · 2 NOTEs · time lost none
  - C1: top · not checked a real screen reader · test-first yes · runtime a test page · 5 NOTEs · time lost 1 min
  - S1: top · not checked real `claude`, Windows · test-first partly, by red check · runtime the built server and the real app · 3 NOTEs · time lost 1 min
  - S2: top · not checked real background agents, Windows · test-first partly, by red check · runtime the browser version and the real app · 1 NOTE · time lost none
  - X1: top · not checked the page in a browser · test-first yes · runtime the built server's merge route · 3 NOTEs · time lost none
  - Wave fix: a comment with a pod word in a general file (inline, wave 4)
- **For `run-end`:** the flow is now a `CardFlow` of plain data (`runCards`), so the Archive saves that, not steps. `Step` and `Stage` live in `pipeline.ts` for pod's own screens. Nothing gives the border the tone `finished` yet.
- **Checks:** the full check runs in parallel parts, with the real desktop tests in four groups on their own hidden screens. No group disturbed another on Linux.
- **Agent context at hand-back:** about 2.2 million tokens over the planner and eight engineers — *each agent's final context size, not tokens billed*
