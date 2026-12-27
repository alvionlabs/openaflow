# Plan: Run pod from the board

_Generated: 2026-12-26 · Status: archived_

Port base: 4200

<!-- autopilot-run: started=2026-12-26T00:19:29-08:00 sprints=2 waves=6 -->

## Goal
The user watches the run flow and acts on the Next step card, and never needs the terminal to keep a run going. The board shows the true state of a run on the latest pod, and the card's buttons send the words that pod waits for.

## Why
- The human, 2026-12-26: "an ideal workflow is you should just monitor the run flow and checks the next step card". This is also the 2026-11-25 decision: the terminal is the fallback.
- The board test ([PR #260](https://github.com/alvionlabs/openaflow/pull/260#issuecomment-8086471767)) found that the app says "Nothing to do" while autopilot waits for the user, because pod 0.16.0 removed the numbered gates.
- For a session in the app, the card still says to type `continue` in the terminal.
- Success: autopilot runs a plan from start to end in the app, and the user types in the terminal only when Claude itself asks something.
- Constraint: a wrong automatic send can approve or answer something that the user never saw. A send that isn't safe doesn't happen.

## Scope
**In scope:**
- The app ships claude-pod v0.26.22, pinned.
- The board reads only the current pod. The numbered gates and their rules go.
- No guess from a note's words (sprint 1): the rules that read a `PENDING` queue note as "the run waits for you" go (`ASKS` and `isPlainAsk` in `packages/model/src/pipeline.ts`). The note stays in the Waiting tab.
- The four wrong cases of the board test, and the Plan interview step.
- The session-stopped signal, from Claude Code's hook events.
- Only runs from sessions that were started in OpenAFlow show on the board.
- Buttons on the Next step card that send `continue`, `go`, and `/pod:autopilot <plan>` into the app's session.
- Auto-continue for the app's sessions.

**Out of scope:**
- Claude's own questions, plan approvals, and permission requests as cards. They stay in the Terminal tab. This is the next plan.
- Reading, copying, or editing pod's instructions (steps 2 to 4 of [workflows-in-openaflow](../ideas/workflows-in-openaflow.md)), and other status events (step 5).
- Any support for pod sessions that start outside the app, or for older pod versions.

## How it fits together

**Parts:**

| Part | New or changed | Where (existing folder or module) | Does |
|------|----------------|-----------------------------------|------|
| Shipped pod | changed | `packages/workflow` | Pins and builds claude-pod v0.26.22. |
| Hook recorder | changed | `packages/hooks-plugin` | Also records an API error and an interrupt (Esc), which end a turn without a `Stop` event. |
| Session state | changed | `packages/server/src/sessions` | Reads the events and says if a session is working, stopped, or waits on a question. |
| Run rules | changed | `packages/model` | Decide a run's state from pod's files, the PR, and the session state. Drop the gate rules and runs from outside the app. |
| Send path | new | `packages/server/src/sessions`, `packages/pty-host` | The only code that types into a session for the user. Checks that it is safe, types one word and one Enter, and confirms what Claude received. |
| Auto-continue | changed | `packages/server/src/auto-continue` | Uses the send path. The old `claude -p --resume` sends go. |
| Next step card | changed | `packages/web/src/screens/runs` | Shows the stop, and the button that moves the run on. |

**How they connect:**

```mermaid
flowchart LR
  Pod[Shipped pod] -->|plans, queue| Rules[Run rules]
  Hooks[Hook recorder] -->|events| State[Session state]
  State -->|working, stopped, asks| Rules
  Rules -->|state, next step| Card[Next step card]
  Rules -->|a run waits| Auto[Auto-continue]
  Card -->|button press| Send[Send path]
  Auto -->|its own send| Send
  State -->|is it safe| Send
  Send -->|one word| Session[Claude session]
  Session -->|runs hooks| Hooks
```

**Main flow:** autopilot hands back a PR whose check failed, and the user moves the run on

```mermaid
sequenceDiagram
  actor You
  participant Card as Next step card
  participant App as OpenAFlow server
  participant Claude as Claude session (pod)
  Claude->>App: the turn ended, nothing runs in the background
  App->>Card: needs you: PR 41, a check failed
  You->>Card: merge PR 41
  Card->>App: merge
  App-->>Card: merged
  alt Auto-continue is on
    App->>Claude: continue
  else Auto-continue is off
    You->>Card: Continue
    Card->>App: continue
    App->>Claude: continue
  end
  Claude->>App: prompt received: continue
  App->>Card: running
```

**Data:** nothing new is stored. The hook files already hold the events. The session list (`sessions.json`) already says which sessions the app started, and it now decides which runs show. Each send goes in the action log, with its result and no typed text beyond the fixed word.

## Sprint sequence

| Sprint | Goal | Status | Depends on |
|--------|------|--------|------------|
| true-status | The board shows the true state of an app run on pod v0.26.22, stops included | done | — |
| card-actions | The Next step card and Auto-continue send the run's next word into the app's session | done | true-status |

Status: `planned` / `active` / `done`. `Depends on` is the only dependency between sprints.

## Look
none — no new look. The cards, buttons, and statuses are the ones in `DESIGN.md`.

## Key decisions
- **Buttons in this plan, Claude's questions in the next one** (human, 2026-12-26). The status comes first, because a button on a wrong status sends a wrong word.
- **Runs that start outside OpenAFlow are ignored** (human, 2026-12-26: "if I start pod session outside then just completely ignore it"). Read as: they don't show on the board at all. A run shows when one of its sessions was started in the app, in a repo with `.openaflow/` or without. This replaces the "watch-only" part of [2026-11-11](../decisions.md), and the "guess for a normal terminal" part of the idea file.
- **A run is stopped when its turn ended and nothing is left in the background.** Claude Code's `Stop` event lists the background work (`background_tasks`) and the scheduled wake-ups (`session_crons`). So an agent at work or a wait for CI isn't a stop. This comes from the [hooks docs](https://code.claude.com/docs/en/hooks), read through a summary, so sprint 1 proves it first.
- **An API error and an interrupt end a turn too** (human): both are recorded and show as stopped.
- **Current pod only** (human): no gate rules and no old formats.
- **A `PENDING` note never stops a run** (human, 2026-12-26). Current pod goes on with the value in use and halts only with `BLOCKED`. So the word rules (`ASKS`, `isPlainAsk`) go, and the note stays in the Waiting tab. The `ask:` marker (`isMarkedAsk`) and the rule for a `PENDING` that names an open slice go too, for the same reason (human). A one-way door still waits through its wave PR, and the `plan <slug> complete` entry still marks the end of a plan.
- **Safety limit:** the card says that autopilot stopped at its limit, with **Resume autopilot**. Auto-continue never restarts it, because the user set the limit (human).
- **After a merge on the card:** Auto-continue sends `continue`, or the card shows **Continue** when it is off (human).
- **Send rules:** the gate in [automatic-input.md](../research/automatic-input.md) stays: live session, idle, no open question or permission request, and no half-typed text. A blocked button says why and offers **Open terminal**. `/pod:autopilot <plan>` joins that doc's list as a new input.
- **Plan interview** reads as done once the plan exists: pod writes the plan only after the interview (human).
- **`review still failing`** in pod's close-out entry shows on the plan-complete card, and **Merge** is not the main button then. (default)
- **A one-way door PR** shows **Merge**, with the door text as a warning. (default)
- **Repos already set up with 0.11.10** keep the version notice with its **Use** button. (default)
- **A dismissed session's run leaves the board.** (default)
- **Pod feedback:** the app doesn't wait for it. Two requests are posted: write each autopilot stop to a file ([claude-pod issue 212](https://github.com/iamphduc/claude-pod/issues/212)), and address `BLOCKED` to `human` ([issue 213](https://github.com/iamphduc/claude-pod/issues/213)). The `ask:` request was dropped.
- The four wrong cases and the session-stopped rule come from [PR #260](https://github.com/alvionlabs/openaflow/pull/260), checked against the code. Research: [workflow-edit-mode.md](../research/workflow-edit-mode.md).

## Known risks
- **The `Stop` event doesn't list the background work as documented.** Sprint 1 starts with one small real session that checks it. If it fails, a stop also needs 60 s with no activity.
- **A wrong send.** One send path, a check before each write, and a check of what Claude received after it. If the received text differs, Auto-continue turns off for that run and the user is told.
- **Runs disappear for the user.** Every run from a normal terminal leaves the board, this repo's own included. The release notes and the empty state say why.
- **The test bench has no app sessions.** The mock repo and the fixtures need session records, or their runs don't show.
- **Pod changes 15 minor versions at once.** The build checks the plugin, and the New session list needs a look at pod's new and removed skills.

## Open questions
- Should the board later show a run of an app session after its Dismiss, for example until its final PR merges? The default is no.

## Verification
- `packages/workflow` pins v0.26.22, and the build passes.
- The board test's 17 cases, with session records added, read correctly on the plan branch. linux-machine runs them before the final merge.
- With the turn ended and background work listed, the run reads running. With none, it reads stopped, and the card names the PR or the command that moves it on.
- A run whose sessions were all started outside the app doesn't show, with and without `.openaflow/`.
- No code or test reads a numbered gate.
- An open `PENDING` note that asks something, such as "needs your call" or a question, leaves the run running and shows in the Waiting tab. A `BLOCKED` to the user stops the run.
- **Continue**, **Go**, and **Resume autopilot** each send their word once into a live fake session, and only the send path writes to a session for the user.
- Nothing is sent while a question or permission request is open, while text is half-typed, or while work runs in the background. Each case has a test.
- With Auto-continue on, a merge on the card leads to one `continue`. A safety-limit stop leads to none.
- One small real autopilot run in the private test repo goes from start to plan complete with no typing in the terminal, except for Claude's own questions. The human gives the go-ahead first, because it costs tokens.

## Queue log

- `[2026-12-26 · BLOCKED · engineer → orchestrator · plan: run-from-board · sprint: true-status · slice: S1]` the new `turn` field on a hosted session breaks one expectation in `packages/server/src/board/board-service.test.ts` (`hosted sessions`), a file that slice G1 owns. **Resolution:** 2026-12-26 — S1 now owns that one expectation, and G1 leaves it alone
- `[2026-12-26 · PENDING · engineer → human · plan: run-from-board · sprint: true-status · slice: S1]` decision: defaults for how a turn ends. The idle notice that Claude sends about 60 s after a turn changes nothing. A compact doesn't end a turn. A subagent's API error doesn't end the main turn. A question ends when its subagent stops, or when the main turn ends with nothing left. A plan file counts only in the folder where the session started. **Resolution:** 2026-12-26 — default recorded: the value in use; override anytime ([decision](decisions.md#2026-12-26--defaults-for-runs-stops-and-sends-agent-default--override-anytime))
- `[2026-12-26 · PENDING · orchestrator → human · plan: run-from-board · sprint: true-status]` now: one small real Claude session (Haiku, four short prompts, scratch folder) must check that the `Stop` event lists background work. It costs tokens, so it needs your yes. Value in use: not run, so a normal stop shows after 60 s with no activity. **Resolution:** 2026-12-26 — done with the human's yes: `Stop` lists background shells, agents, and wake-ups, and Esc writes `Interrupt` (Claude Code 2.1.358)
- `[2026-12-26 · PENDING · engineer → human · plan: run-from-board · sprint: true-status · slice: G1]` decision: defaults for pod's queue sentences. A one-way door note stays in the Waiting tab, and takes the Next step card only once its PR merged or closed. `still failing` leaves the flow once the final PR merged. A PR that isn't on the card keeps its warnings in its Waiting row. The Plan interview step reads `plan written`. A `BLOCKED` card shows pod's own words. **Resolution:** 2026-12-26 — default recorded: the value in use; override anytime ([decision](decisions.md#2026-12-26--defaults-for-runs-stops-and-sends-agent-default--override-anytime))
- `[2026-12-26 · PENDING · engineer → human · plan: run-from-board · sprint: true-status · slice: F1]` decision: what else hides with runs from another terminal. Other activity lists only agents whose session OpenAFlow started. A queue entry that names a one-off run shows only while an app session holds one of that run's agents, so its follow-up notes leave the Waiting tab after you dismiss the session; the queue file keeps them. An entry that names no run still shows on every row of its repo. **Resolution:** 2026-12-26 — default recorded: the value in use; override anytime ([decision](decisions.md#2026-12-26--defaults-for-runs-stops-and-sends-agent-default--override-anytime))
- `[2026-12-26 · PENDING · engineer → sprint-planner · plan: run-from-board · sprint: true-status · slice: w2-fix]` until sprint `card-actions` ships, a run with only one app session gets no Continue and no automatic send: the board refuses `claude -p --resume` to a session it hosts, ended ones included (`isHostedSession` in `auto-continue.ts` and `resume-routes.ts`), and Dismiss now hides the run. `card-actions` must cover a live session (its send path) and an ended one (Resume first). The final PR can't go to `main` without it. **Resolution:** 2026-12-26 — fixed: the card and Auto-continue send into the live session, and Resume comes first for an ended one (PRs https://github.com/alvionlabs/openaflow/pull/279 and https://github.com/alvionlabs/openaflow/pull/280)
- `[2026-12-26 · PENDING · engineer → human · plan: run-from-board · sprint: true-status · slice: R1]` decision: defaults for a stopped or working session. A manual wave, staging, or one-off PR stays yours while the session works. The final PR keeps Merge while pod works past the hand-back, and the card reads Running. A question from Claude takes the card before a PR or a note, after a `BLOCKED`, and raises no toast. When Resume can't work, the card names a New session with `/pod:code <plan>` or `/pod:autopilot <plan>`. A review, fix pass, or one-off step that a stop cut off reads `stopped`. **Resolution:** 2026-12-26 — default recorded: the value in use; override anytime ([decision](decisions.md#2026-12-26--defaults-for-runs-stops-and-sends-agent-default--override-anytime))
- `[2026-12-26 · PENDING · sprint-planner → human · plan: run-from-board · sprint: card-actions]` decision: defaults for the send buttons. Resume and the word are two separate presses. After an API error, an interrupt, a Resume, or a `/clear`, Auto-continue sends nothing and you press the button. When a send can't be confirmed, or Claude receives another text, Auto-continue turns off for that run, also after a press. **Resolution:** 2026-12-26 — default recorded: the value in use; override anytime ([decision](decisions.md#2026-12-26--defaults-for-runs-stops-and-sends-agent-default--override-anytime))
- `[2026-12-26 · PENDING · sprint-planner → human · plan: run-from-board · sprint: card-actions]` decision: Auto-continue waits 30 s after your last key in a terminal. The 2026-11-11 decision also wants this as a setting, but the plan's scope doesn't list one. Value in use: a fixed 30 s, no setting. **Resolution:** 2026-12-26 — default recorded: the value in use; override anytime ([decision](decisions.md#2026-12-26--defaults-for-runs-stops-and-sends-agent-default--override-anytime))
- `[2026-12-26 · PENDING · engineer → human · plan: run-from-board · sprint: card-actions · slice: H1]` decision: defaults for typing into a terminal. Your keys wait up to 3 s while the app types its word, then 100 ms after its Enter, and arrive in order. Without a running terminal host, a send is refused at once and never typed later. **Resolution:** 2026-12-26 — default recorded: the value in use; override anytime ([decision](decisions.md#2026-12-26--defaults-for-runs-stops-and-sends-agent-default--override-anytime))
- `[2026-12-26 · PENDING · engineer → human · plan: run-from-board · sprint: card-actions · slice: C1]` decision: defaults for which word a run gets. The word goes to the session that touched the run last; when that one has ended and can't resume, there is no button, even if an older session is open. An ended session offers Resume only when a word follows it. An empty conversation never gets `continue`. A task run is also held by an unanswered `BLOCKED` that names it. **Resolution:** 2026-12-26 — default recorded: the value in use; override anytime ([decision](decisions.md#2026-12-26--defaults-for-runs-stops-and-sends-agent-default--override-anytime))
- `[2026-12-26 · PENDING · engineer → human · plan: run-from-board · sprint: card-actions · slice: U1]` decision: defaults for the card's send buttons. After a Resume or a `/clear`, an autopilot run's title is "Claude waits for you in the terminal", not "Autopilot stopped at its limit". When a send went wrong, that card comes before Claude's own question, and the run's other reply is hidden until it is settled. When text may be left in the input box, the card tells you to send the reply in the terminal, because the app can't see that you deleted the text. **Resolution:** 2026-12-26 — default recorded: the value in use; override anytime ([decision](decisions.md#2026-12-26--defaults-for-runs-stops-and-sends-agent-default--override-anytime))
- `[2026-12-26 · PENDING · engineer → human · plan: run-from-board · sprint: card-actions · slice: P1]` decision: defaults for a send, all toward not sending. After a send went wrong, Auto-continue sends nothing in that session until its next prompt, also when you turn it on again. When the word may still be in the input box, a press is refused. An automatic send checks the newest session events again, and an error, an interrupt, or a Resume that the board hasn't shown yet stops it. After a `/clear`, the old conversation must be quiet too. **Resolution:** 2026-12-26 — default recorded: the value in use; override anytime ([decision](decisions.md#2026-12-26--defaults-for-runs-stops-and-sends-agent-default--override-anytime))
- `[2026-12-26 · PENDING · engineer → human · plan: run-from-board · sprint: card-actions · slice: R1]` decision: a run whose last automatic send failed in the old app version keeps Auto-continue on after the update, but that one old stop isn't sent again. You press Continue on the card. **Resolution:** 2026-12-26 — default recorded: the value in use; override anytime ([decision](decisions.md#2026-12-26--defaults-for-runs-stops-and-sends-agent-default--override-anytime))
- `[2026-12-26 · PENDING · orchestrator → human · plan: run-from-board]` now (product choice): the card shows its button as soon as Claude stops, but a press is refused for the first 60 s with "Claude may still be working", because the send check also waits for 60 s of quiet transcripts (seen in the real run after Esc). A real `Stop` event now proves that nothing runs, so a press could skip that wait. Value in use: the wait stays. **Resolution:** 2026-12-26 — fixed in PR https://github.com/alvionlabs/openaflow/pull/304 ([decision](decisions.md#2026-12-26--a-press-doesnt-wait-for-60-s-of-quiet-when-nothing-can-still-run-human))
- `[2026-12-26 · PENDING · orchestrator → human · plan: run-from-board]` now (product choice): when a plan is archived and waits for its final merge, its run shows only while pod's port claim is there. The OS can delete that file from the temp folder, and the run then leaves the board, although the app's own session named it (seen in the real run, where the test folder had no claim). OpenAFlow Dev reads `pod-ports-dev`, where pod never writes, so there every finished plan leaves the board before its final merge. **Resolution:** 2026-12-26 — fixed in PR https://github.com/alvionlabs/openaflow/pull/304 ([decision](decisions.md#2026-12-26--an-app-run-shows-until-its-pr-merged-and-pod-cleaned-up-also-with-no-port-claim-human))
- `[2026-12-26 · PENDING · engineer → human · plan: run-from-board · slice: plan-fix]` decision: defaults of the fix pass. A sent prompt explains an Enter only up to 15 s before it, or in the turn it waited for; if Claude's event comes later, the box reads as a draft until your next prompt. Resume keeps at most 20 old session ids. **Resolution:** 2026-12-26 — default recorded: the value in use; override anytime ([decision](decisions.md#2026-12-26--defaults-for-runs-stops-and-sends-agent-default--override-anytime))
- `[2026-12-26 · PENDING · engineer → human · plan: run-from-board · slice: plan-fix]` someday (no repro): the one-time copy of the old `pod-board` config folder checks the owner file to see that another server is live. A server with no terminal host no longer writes that file. If one runs on the old folder after a failed copy, a later start can copy the folder and lose that server's later writes (`packages/server/src/settings/config-move.ts`). **Resolution:** 2026-12-26 — fixed in PR https://github.com/alvionlabs/openaflow/pull/287: each server marks the folder it uses
- `[2026-12-26 · PENDING · orchestrator → human · plan: run-from-board]` plan run-from-board complete — final PR https://github.com/alvionlabs/openaflow/pull/283, review pass, 9 open entries sorted in the hand-back **Resolution:** 2026-12-27 — final PR merged
