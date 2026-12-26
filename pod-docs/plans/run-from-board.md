# Plan: Run pod from the board

_Generated: 2026-12-26 · Status: active_

Port base: 4200

<!-- autopilot-run: started=2026-12-26T00:19:29-08:00 sprints=1 waves=3 -->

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
| card-actions | The Next step card and Auto-continue send the run's next word into the app's session | planned | true-status |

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
