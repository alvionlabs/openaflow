# Sprint: True status

_From plan: pod-docs/plans/run-from-board.md · Slug: true-status · Status: archived · Generated: 2026-12-26_

## Status board

| Wave | Slice | Title | Branch | PR | Status | Depends on |
|------|-------|-------|--------|----|--------|------------|
| 1 | P1 | Ship claude-pod v0.26.22 | true-status-P1 | merged | done | — |
| 1 | S1 | Record and read how a session's turn ended | true-status-S1 | merged | done | — |
| 1 | G1 | Read current pod's queue: no gates, no guesses | true-status-G1 | merged | done | — |
| 2 | F1 | Show only runs of sessions started in OpenAFlow | true-status-F1 | merged | done | S1, G1 |
| 3 | R1 | A stopped session makes its run need you | true-status-R1 | merged | done | S1, G1, F1 |

## Real-session proof (orchestrator only, after the human says yes)

**This step is not a slice. It starts a real `claude` session and costs tokens.** The orchestrator asks the human first. No yes: don't run it, and don't hold the build. No engineer runs it, or any other real `claude` session.

- **When:** ask before wave 1. A later yes is fine, up to the sprint's end.
- **Set up:** in a scratch folder, copy `packages/hooks-plugin/plugin`. In the copy's `hooks/hooks.json`, add S1's new events, with names checked in the [hooks docs](https://code.claude.com/docs/en/hooks). Use an empty scratch git repo as the working folder.
- **Run** (PowerShell, in a real terminal, never `-p`):

  ```
  $env:OPENAFLOW_RUN='3f2b8c1e-5a47-4d9b-8e21-7c6d0a9b4f13'
  $env:OPENAFLOW_HOOKS_DIR='<scratch>\hooks'
  claude --model haiku --plugin-dir '<scratch>\plugin'
  ```

- **Four prompts, then read `<scratch>\hooks\*.jsonl`:**
  1. "Run `sleep 40` as a background command, then end your turn." → the `Stop` line has one item in `background_tasks`. When the command is done, a later `Stop` has none.
  2. "Start one background subagent that runs `sleep 40`, then end your turn." → the same.
  3. "Schedule a wake-up in 2 minutes, then end your turn." → the `Stop` line has one item in `session_crons`.
  4. "Run `sleep 60` in the foreground", then press Esc → the interrupt event is there, with no `Stop`.
- **Depends on the result:** S1 (the constant `STOP_LISTS_PROVED`) and, through it, R1. P1, G1, and F1 don't.
- **Passed (1 to 3):** set `STOP_LISTS_PROVED = true`, in S1 or in the next wave's fix.
- **Failed, or not run:** it stays `false`. A stop then also needs 60 s with no activity (contract 2), which is the plan's fallback. The build goes on. Not run by the sprint's end → a `PENDING` for the human.
- **Prompt 4 failed:** an interrupted run keeps reading as working until the next event. File a `PENDING`.

## Shared contract

**1. Turn data on the Board** (S1 adds it to `packages/model/src/board.ts`; server fills it from the hook file):

```ts
export type SessionTurn =
  | { state: 'working'; at: number }
  | { state: 'asks'; at: number }
  | { state: 'ended'; why: 'done' | 'error' | 'interrupted'; at: number }
// on HostedSession, both optional:
turn?: SessionTurn                      // absent: no hook line yet
plans?: { slug: string; at: number }[]  // plans this session named, each once with its newest time
```

- `at` is the time of the session's newest hook line. A `SessionEnd` line and the idle `Notification` don't move it, so one stop keeps one time (changed in R1: a closed terminal raised a second toast for the same stop). Only lines of the live session count (`liveSession`), so `/clear` starts fresh.
- The newest event that says something wins. Order is by `at`, then file order, because lines can arrive out of order.
- **working:** `UserPromptSubmit`, `PreToolUse`; also a `Stop` whose `background_tasks` or `session_crons` has an item. It stays working until a newer event.
- **asks:** `PermissionRequest`, or `PreToolUse` of `AskUserQuestion` or `ExitPlanMode`. A later event of the same agent (`agent_id`; none is the main agent) ends it. Known limit: after an approval, it can read `asks` until that agent's next event.
- **ended:** a `Stop` with nothing left (`done`), an API error (`error`), an interrupt (`interrupted`). A `Stop` that is cut, or has neither list, is `done`.
- `SessionStart` alone is `ended`, `done`: Claude waits at an empty prompt. `Notification`, `SubagentStop`, and `SessionEnd` change nothing.
- The 2 s duplicate rule never drops a turn end: of two, the newer one counts.
- **plans:** a slug comes from a prompt that starts with `/pod:code`, `/pod:autopilot`, or `/pod:sprint` and then a slug (a first word that starts with `--` is none), and from a `Write` or `Edit` of `<state folder>/plans/<slug>.md` in the session's own repo. Both slash styles count; `plans/archive/` doesn't. Slugs count from every session id the record held.
- Prompt text, tool input, and tool output never leave `readHookState`. Only the slug and times do.

**2. Reading a turn at a time `now`** (S1, new `packages/model/src/session-turn.ts`):

```ts
export const STOP_LISTS_PROVED = false
export const STOP_QUIET_MS = 60_000
export type TurnNow = 'working' | 'asks' | 'stopped'
export function turnNow(repo: Pick<BoardRepo, 'agents'>, s: HostedSession, now: number): TurnNow | undefined
```

- `ended` with `error` or `interrupted` → `stopped` at once.
- `ended`, `done` → `stopped` at once when `STOP_LISTS_PROVED`. Otherwise `working` until `STOP_QUIET_MS` after the newest of `turn.at` and the `lastAt` of the agents in the session's `sessions`.
- A record that is `ended` or `stopped` → `stopped`, whatever its turn says. No `turn` on an open record → `undefined`.

**3. App runs** (F1):

```ts
export function isAppRun(repo: BoardRepo, run: string): boolean
```

- True when a session in `repo.hosted`, in any state, named the plan (`plans`), or holds the session of one of the run's agents. Works for a plan slug and for `task-<slug>` or `fix-<slug>`.
- A session joins one run (`joinedRun`): the one with its newest agent `lastAt` or `plans[].at`.
- Dismiss removes the record, so its run leaves the board. Another app session of the same run keeps it.

**4. The run's turn** (R1): `runTurn(repo, run, now)` reads the sessions joined to the run. Open ones first: any `working` → `working`; else any `asks` → `asks`; else any `stopped` → `stopped`, with the `why` of the newest turn; else `undefined`. No open one → `stopped`, `why: 'session-ended'`. None joined → `undefined`, and the run reads as it does with no turn data.

**5. Pod's queue formats** (G1). The only sentences the board reads:

| Entry | Means |
|---|---|
| `BLOCKED` to human, or any pending `BLOCKED` from the orchestrator | The run stops |
| `PENDING`, orchestrator → human: `plan <slug> complete — final PR <url>, review <pass \| still failing>, …` | The plan ended, and the PR waits for you |
| `PENDING`, orchestrator → human: `one-way door in PR #<n> — <what>, undo: <how>` | A warning on that PR. It never stops a run |

- Any other `PENDING` never stops a run, whatever its words are, and also when it names an open slice or starts with `ask:`. It stays in the Waiting tab, and can still be answered.
- Backticks and bold around these words don't matter. A slug that isn't the plan's own is not its hand-back.

**6. Card fields** (G1 adds both to `NextStepItem`): `warnings?: string[]` (plain sentences, one line each, under the detail) and `mergeSecondary?: true` (Merge is not the main button).

**7. Test sessions** (F1): `withAppSession(repo: BoardRepo, run: string, over?: Partial<HostedSession>): BoardRepo` in `packages/model/test/load-fixture.ts`, exported by `@openaflow/model/testing`. It adds one live, hooked, prompted session that named the run, with no `turn`.

**8. Session records for a test board** (mock repo, linux-machine's 17 cases). In the board's config folder: one record per run in `sessions.json` (`{ "v": 1, "sessions": [...] }`, shape `StoredSession`), and `hooks/<marker>.jsonl` with these lines, in time order:

```
{"v":1,"at":<ms>,"payload":{"hook_event_name":"SessionStart","session_id":"<sessionId>","source":"startup"}}
{"v":1,"at":<ms>,"payload":{"hook_event_name":"UserPromptSubmit","session_id":"<sessionId>","prompt":"/pod:autopilot <plan>"}}
{"v":1,"at":<ms>,"payload":{"hook_event_name":"Stop","session_id":"<sessionId>","background_tasks":[],"session_crons":[]}}
```

**9. Left for the next sprint:** no button in this sprint types into a session. `claude -p --resume` and its Auto-continue stay as they are; a hidden run gets no send. Repo rows keep their rules, except for `asks`.

**10. Tests:** extend or replace a test before you add one. Delete or rewrite the tests of a removed rule. Test sessions use fake `claude` files or handwritten hook lines only.

## Per-slice detail

### P1: Ship claude-pod v0.26.22
- **Scope:** Pin v0.26.22 with `pnpm bump-workflow v0.26.22`, and make the build pass. Compare the plugin's parts with `PARTS` in `transform.ts`, and add one if the new version needs it. Check the New session list against the new skills: remove a skill that is gone, correct a line that is now wrong, and don't add a new entry (name candidates in a `NOTE`). `0.11.10` in other tests is sample data: leave it. Repos on 0.11.10 keep the version notice and its **Use** button.
- **Files owned:** `packages/workflow/workflow.lock.json`, `packages/workflow/src/transform.ts`, `packages/workflow/src/transform.test.ts`, `packages/workflow/src/build.test.ts`, `packages/workflow/src/lock.test.ts`, `packages/model/src/skills.ts`, `packages/model/test/skills.test.ts`
- **Success criteria:**
  - `[test] The lock pins tag v0.26.22 with a full commit id — packages/workflow/src/lock.test.ts › the committed lock pins the shipped pod`
  - `[test] Every command in the New session list is a skill of the shipped pod — packages/model/test/skills.test.ts › each skill exists in the shipped pod`
  - `[manual] The real build works — run pnpm --filter @openaflow/workflow build: it ends with no error, dist/claude-pod/.claude-plugin/plugin.json says 0.26.22, and no file in dist holds pod-docs`
- **Depends on:** —
- **One-way door:** none
- **Model:** sonnet

### S1: Record and read how a session's turn ended
- **Scope:** Contract 1 and 2. The hook recorder also records the API error and the interrupt. Take the two event names and their fields from the [hooks docs](https://code.claude.com/docs/en/hooks), not from memory; if the docs have no event for one, don't invent it: report a `PENDING`. A turn end over 64 KB still gives a readable line. `readHookState` reads the turn and the plans, `hostedSession` puts them on the Board, and `turnNow` reads them at a time. Use the proof's result if you were given one. Don't change any run rule or screen.
- **Files owned:** `packages/hooks-plugin/plugin/hooks/hooks.json`, `packages/hooks-plugin/plugin/scripts/record.sh`, `packages/hooks-plugin/test/record.test.ts`, `packages/server/src/sessions/hook-state.ts`, `packages/server/src/sessions/hook-state.test.ts`, `packages/server/src/sessions/session-store.ts`, `packages/server/src/sessions/session-store.test.ts`, `packages/model/src/board.ts`, `packages/model/src/session-turn.ts` (new), `packages/model/src/session-turn.test.ts` (new), `packages/model/src/index.ts`
- **Success criteria:**
  - `[test] The plugin registers the turn-end events, and each one becomes a line — packages/hooks-plugin/test/record.test.ts › every turn end is recorded`
  - `[test] A turn reads working with background work or a wake-up left, ended with neither, and ended for an error and an interrupt — packages/server/src/sessions/hook-state.test.ts › how the turn ended`
  - `[test] A permission request, a question, and a plan approval each read asks, until that agent goes on — packages/server/src/sessions/hook-state.test.ts › an open question`
  - `[test] A session names plans by pod command and by plan file, not by an archived plan or another repo's — packages/server/src/sessions/session-store.test.ts › plans a session named`
  - `[test] No prompt text or tool input is in the hook state or the hosted session — packages/server/src/sessions/hook-state.test.ts › no prompt text`
  - `[test] With the lists not proved, a done turn is stopped only after 60 s with no hook line and no agent write; an error, an interrupt, and a closed session stop at once — packages/model/src/session-turn.test.ts › when a turn reads stopped`
- **Depends on:** — (the proof sets one constant; don't wait for it)
- **One-way door:** none
- **Model:** top

### G1: Read current pod's queue: no gates, no guesses
- **Scope:** Contract 5 and 6.
  - **Remove from the model:** `haltGate`, `isAutopilotStopped`, `gateTitle`, and every other gate rule; `ASKS`, `isPlainAsk`, `isMarkedAsk`, and the rule that a `PENDING` naming an open slice stops the run. Their tests go or are rewritten. `stopsRun` and `holdsRun` keep their names. Until R1, autopilot's wave PR waits for you only when the run is halted.
  - **Close (`doneReason`):** a plan-complete entry whose final PR merged, or a door entry whose PR merged. The server asks gh about those PRs while the entry is pending. An unknown PR state is not done.
  - **Plan interview:** reads done once the plan exists. `Grilled-with:` and `grilledWith` go.
  - **Merge card:** `warnings` gets the door text of that PR, and `A check failed.` when gh says so. The door entry offers no main action of its own while its PR waits.
  - **`review still failing`:** the flow's Final review step reads `blocked`, detail `still failing`. The final PR's card has the warning `The final review still fails.` and `mergeSecondary`: **Open report** is then the main button. With no report, Merge is there, but not primary. `review pass` reads as today.
  - **Not in scope:** session turns, which runs show, and staging PRs found by branch. The `ask` label in `entry-kind.ts` stays a label only.
- **Files owned:** `packages/model/src/pipeline.ts`, `packages/model/src/pipeline.test.ts`, `packages/model/src/autopilot.test.ts`, `packages/model/src/queue-triage.ts`, `packages/model/src/queue-triage.test.ts`, `packages/model/src/queue-answer.test.ts`, `packages/model/src/entry-kind.ts`, `packages/model/src/next-steps.ts`, `packages/model/src/next-steps.test.ts`, `packages/model/src/flow-steps.ts`, `packages/model/src/flow-steps.test.ts`, `packages/model/src/formats.ts`, `packages/model/src/formats.test.ts`, `packages/model/src/run-model.ts`, `packages/model/src/run-model.test.ts`, `packages/model/src/replies.ts`, `packages/model/src/replies.test.ts`, `packages/model/src/reply-panel.test.ts`, `packages/model/src/auto-continue.test.ts`, `packages/model/src/dispatch.test.ts`, `packages/model/src/runs.test.ts`, `packages/model/src/waiting-prs.test.ts`, `packages/model/test/fixtures.test.ts`, `packages/server/src/board/board-service.ts`, `packages/server/src/board/board-service.test.ts`, `packages/server/src/http/routes/resolve-routes.test.ts`, `packages/server/src/http/routes/resume-routes.test.ts`, `packages/desktop/src/tray/attention.test.ts`, `packages/web/src/screens/board/board-view.ts`, `packages/web/src/screens/board/board-view.test.ts`, and in `packages/web/src/screens/runs/`: `flow/next-step.ts`, `flow/next-step.test.ts`, `flow/NextStepCard.tsx`, `flow/run-flow.test.ts`, `flow/plan-view.test.ts`, `log/log-tab.test.ts`, `header/elsewhere.test.ts`, `run-state-agreement.test.ts`, `runs-screen.test.ts`, `waiting/waiting-tab.ts`, `waiting/waiting-tab.test.ts`, `waiting/entry-kind.test.ts`, `waiting/queue-view.test.ts`, `waiting/reply-view.test.ts`, `waiting/resolve-flow.test.ts`, `waiting/waiting-panel.test.ts`
- **Success criteria:**
  - `[test] A PENDING that asks something, starts with ask:, names an open slice, or starts with a gate leaves the run running and is in the Waiting tab; a BLOCKED to you stops it — packages/web/src/screens/runs/run-state-agreement.test.ts › only BLOCKED and plan complete stop a run`
  - `[test] A door PR on the card offers Merge with the door text as a warning, and a failed check adds its own — packages/model/src/next-steps.test.ts › warnings on a merge card`
  - `[test] A close-out with review still failing shows on the flow and the card, and one with review pass doesn't — packages/model/src/next-steps.test.ts › the final review still fails`
  - `[test] With mergeSecondary, Merge is never the primary button, with and without a report — packages/web/src/screens/runs/flow/next-step.test.ts › merge is not the main button`
  - `[test] The interview step is done for any plan — packages/model/src/flow-steps.test.ts › plan interview`
  - `[test] Close is offered once the final PR, or the door's PR, merged — packages/model/src/queue-triage.test.ts › done when its PR merged`
  - `[manual] Warnings are easy to see and follow DESIGN.md — open a door PR's card and a failed-review card in the browser version, in dark and light, at desktop width and 375 px`
- **Depends on:** —
- **One-way door:** none
- **Model:** top

### F1: Show only runs of sessions started in OpenAFlow
- **Scope:** Contract 3, 7, and 8. A run that isn't an app run shows nowhere: not in the runs list, the PRs waiting on you, replies, Auto-continue, toasts, or the banner. Its queue entries and its agents under Other activity don't show either. The same rule holds with and without `.openaflow/`. The server still reads its files and claims.
  - **Empty repo row:** its message says that only runs started in OpenAFlow show here, and that runs from another terminal don't.
  - **Tests:** give a run its session with `withAppSession`, so the other tests keep their meaning. A fake `claude` in the desktop tests writes what its run needs.
  - **Mock repo:** add session records (contract 8) for each plan of the local mock repo. Its path is only in `CLAUDE.local.md`: never write it in a committed file.
- **Files owned:** in `packages/model/`: `src/pipeline.ts`, `src/fix-runs.ts`, `src/hosted.ts`, `src/runs.ts`, `src/waiting-prs.ts`, `src/replies.ts`, `src/auto-continue.ts`, `src/next-steps.ts`, every `src/*.test.ts` and `test/*.test.ts`, `test/load-fixture.ts`; `packages/server/src/board/board-service.test.ts`, `packages/server/src/auto-continue/auto-continue.test.ts`, `packages/server/src/start-server.test.ts`, every `packages/server/src/http/routes/*.test.ts`, `packages/desktop/src/tray/attention.test.ts`, everything in `packages/desktop/test/`, and every `*.test.ts` in `packages/web/src/`
- **Success criteria:**
  - `[test] A plan run and a task run from another terminal don't show; each shows once an app session holds one of its agents, with and without .openaflow — packages/model/src/runs.test.ts › only app runs are listed`
  - `[test] A plan with no agent yet shows when an app session named it — packages/model/src/runs.test.ts › a new plan is listed`
  - `[test] A session that worked on two plans joins the one it touched last — packages/model/src/hosted.test.ts › join follows the newest work`
  - `[test] A hidden run gives no PR to merge, no reply, no automatic send, and no Other activity — packages/model/src/waiting-prs.test.ts › a hidden run asks nothing`
  - `[test] After Dismiss, the run is off the board — packages/server/src/board/board-service.test.ts › a dismissed session's run leaves`
  - `[test] A BLOCKED on a hidden run sends no toast — packages/desktop/src/tray/attention.test.ts › a hidden run is silent`
  - `[manual] The mock repo's three plans show with their records, and the empty row's message reads well — run the browser version on the mock repo, then move one hook file and one record away`
- **Depends on:** S1, G1
- **One-way door:** none
- **Model:** top

### R1: A stopped session makes its run need you
- **Scope:** Contract 4. The session's turn decides over the age of agent transcripts. Blocked still reads first.
  - **`working`:** the run reads running, also with no agent at work. An open plan-complete entry doesn't hold it, because pod went on. Autopilot's wave PR is then pod's, not yours. A `BLOCKED` still holds it.
  - **`asks`:** the run needs you, and the card is today's waiting card with **Open terminal**, with words that fit a question. A repo row reads the same.
  - **`stopped`:** no slice, wave, or agent reads running, and autopilot holds no pushed slice. A plan or one-off run that isn't finished needs you. The card is the first match:

    | The run | The card |
    |---|---|
    | Has a `BLOCKED`, a plan-complete entry, or an open PR handed back (also under autopilot) | That one, as today |
    | Its PR merged, and pod hasn't gone on (also under autopilot) | The reply `continue` |
    | Session ended | Says so, and points to **Resume** in the Terminal tab when it works |
    | API error, or interrupt | Says which, and to type `continue` |
    | Autopilot, turn done | `Autopilot stopped at its limit`, and to type `/pod:autopilot <plan>` |
    | Anything else | Today's reply if there is one; else that Claude waits in the terminal |

  - **New cards:** they name what to type and offer **Open terminal**. They raise the banner and a toast, as other stops do. The same stop never raises a second toast.
  - **`undefined`:** the run reads as before this slice.
  - **Finished:** a run whose final PR merged, or a merged one-off run, doesn't need you just because its session stopped.
  - The runs list, the flow, the Log, the wave board, the card, and the toasts read one rule. No button that sends.
- **Files owned:** in `packages/model/src/`: `pipeline.ts`, `hosted.ts`, `runs.ts`, `fix-runs.ts`, `waiting-prs.ts`, `replies.ts`, `reply-panel.ts`, `next-steps.ts`, `flow-steps.ts`, `index.ts`, `run-turn.ts` (new), and every `*.test.ts`; `packages/desktop/src/tray/attention.ts`, `packages/desktop/src/tray/attention.test.ts`, `packages/server/src/board/board-service.test.ts`, `packages/web/src/screens/board/board-view.ts`, `packages/web/src/screens/board/board-view.test.ts`, in `packages/web/src/screens/runs/`: `flow/next-step.ts`, `flow/NextStepCard.tsx`, `header/elsewhere.ts`, `terminal/terminal-tab.ts`, `terminal/TerminalTab.tsx`, and every `*.test.ts`
- **Success criteria:**
  - `[test] Working, asks, stopped, and no turn data each give one state on the runs list, the flow, the Log, and the wave board — packages/web/src/screens/runs/run-state-agreement.test.ts › the session's turn decides`
  - `[test] Autopilot stopped with an open wave PR, a one-way one included, offers Merge; while it works, it doesn't — packages/model/src/autopilot.test.ts › a stopped autopilot hands its PR over`
  - `[test] After that PR merged, the card says continue, not the limit — packages/model/src/autopilot.test.ts › merged while stopped`
  - `[test] Each other row of the card table gives its card, with the words to type — packages/model/src/next-steps.test.ts › the card of a stopped run`
  - `[test] A finished run with a stopped session doesn't need you — packages/model/src/runs.test.ts › finished stays finished`
  - `[test] Two sessions on one run: one that works beats one that stopped — packages/model/src/hosted.test.ts › any working session keeps the run running`
  - `[test] A new stop raises one toast, and none when the Board refreshes — packages/desktop/src/tray/attention.test.ts › a session stop raises one toast`
  - `[manual] Each new card reads well and Open terminal is the main button — change the hook lines of the mock repo (contract 8) for each row, at desktop width and 375 px`
- **Depends on:** S1, G1, F1 (and, for how fast a stop shows, the real-session proof)
- **One-way door:** none
- **Model:** top

## Notes for the orchestrator

- **Known issues to check at the sprint's end,** and close if the sprint fixed them: `question-in-other-words-reads-calm`, `dead-engineer-under-gate-reads-running`, `resume-past-gate-flips-run-state`, `dead-pod-reads-idle`, `real-stops-send-no-toast`.
- **Hidden runs:** say in the wave 2 PR that runs from a normal terminal leave the board, this repo's own included. The release notes need the same line.
- **linux-machine's 17 cases** need contract 8's records. Send it that section.
- **Default taken here:** pod writes nothing at a safety limit. So the card says "at its limit" when autopilot's turn ended normally and no `BLOCKED`, PR, or question explains it.

## Sprint summary

- **Synced with merge-target:** after this sprint, in branch `run-from-board-sync`
- **Slices shipped:** P1, S1, G1, F1, R1
- **Queue entries:** resolved 1, deferred 11 (see the entries with `sprint: true-status` in [handoff-queue.md](../../handoff-queue.md)). For the next sprint: a run with only one app session gets no Continue and no automatic send
- **Real-session proof:** not run, no answer from the human yet. `STOP_LISTS_PROVED` is `false`, so a normal stop shows after 60 quiet seconds
- **Known issues:** the five in the notes are closed
- **Slice log:**
  - `P1`: sonnet · not checked: the Use button on screen, a real package · test-first yes · runtime: setup and the version move on a dev server · 4 NOTEs · time lost none
  - `S1`: opus · not checked: a real `claude` session, Claude Code before 2.1.335 · test-first yes · runtime: handwritten events through the real recorder · 5 NOTEs · time lost none
  - `G1`: opus · not checked: pressing Merge or Close in the page · test-first yes · runtime: door, failed review, halted, and question runs · 3 NOTEs · time lost none
  - `F1`: opus · not checked: the install and update proofs · test-first yes · runtime: the mock repo with and without session records · 6 NOTEs · time lost none
  - `R1`: opus · not checked: a real `claude` session, a real toast for a stop, the install and update proofs · test-first partly (most code came before its tests; 20 pieces checked by taking them out) · runtime: each stop card on a copy of the mock repo · 5 NOTEs · time lost none
  - Wave 1 fix: pod v0.26.22 ships `known-issues/index.md`, so the list of empty template folders changed
  - Wave 2 fix: a desktop test expected an automatic send for a run that Dismiss now hides
  - No stalls
- **Agent context at hand-back:** 1,660,520 for the engineers and 310,221 for the planner. This is each agent's final context size, not tokens billed
