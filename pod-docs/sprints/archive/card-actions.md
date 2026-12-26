# Sprint: Card actions

_From plan: pod-docs/plans/run-from-board.md · Slug: card-actions · Status: archived · Generated: 2026-12-26_

## Status board

| Wave | Slice | Title | Branch | PR | Status | Depends on |
|------|-------|-------|--------|----|--------|------------|
| 1 | C1 | The rule for which word a run gets, and the session facts it needs | card-actions-C1 | merged | done | — |
| 1 | H1 | Terminal host: typing log, and type, Enter, release | card-actions-H1 | merged | done | — |
| 2 | P1 | Send path, its route, and Auto-continue through it | card-actions-P1 | merged | done | C1, H1 |
| 2 | U1 | Card buttons: Continue, Go, Resume autopilot, Resume | card-actions-U1 | merged | done | C1 |
| 3 | R1 | Remove the `claude -p --resume` sends | card-actions-R1 | merged | done | P1, U1 |
| 3 | E1 | Prove the sends in the real app with a fake `claude` | card-actions-E1 | merged | done | P1, U1 |

## Real sessions (orchestrator only, after the human says yes)

**No engineer starts a real `claude` session.** Neither step is a slice, and no slice waits for one. No yes: don't run it, and file a `PENDING`.

1. **`Stop` proof, any time.** The recipe is "Real-session proof" in [true-status](archive/true-status.md). Passed: set `STOP_LISTS_PROVED = true` in `packages/model/src/session-turn.ts` with the next wave. The send path is safe with both values, because its gate also needs 60 s of quiet transcripts (contract 4).
2. **One small autopilot run, after wave 3.** In the private test repo, with a one-line README change. It goes from start to plan complete with no typing in the terminal, except for Claude's own questions. Check also:
   - Each send becomes one prompt with the exact word.
   - Resume an ended session from the card, then send. Look for a dialog at the start of `claude --resume`, and note if `SessionStart` comes before it.
   - Press Esc in a turn, then press **Continue**. Note if Claude puts the old prompt back in the box.

## Shared contract

**1. Words** (C1, new `packages/model/src/send.ts`)

```ts
export type SendWord = 'continue' | 'go' | 'autopilot'
export function sendText(word: SendWord, run: string): string | undefined // 'autopilot' → `/pod:autopilot <run>`
```

The only texts the app ever types match `^(?:continue|go|/pod:autopilot [A-Za-z0-9_][\w-]{0,99})$`. `sendText` gives `undefined` for a run name that doesn't fit. The host has its own copy of this pattern and refuses any other text (it doesn't trust the server).

**2. Session facts** (C1)

```ts
// SessionTurn, state 'ended', gets one optional field:
atStart?: 'startup' | 'resume' | 'clear' // the end is a SessionStart: no prompt came after it
// StoredSession gets: plans?: { slug: string; at: number }[]   (newest 20)
// HookState gets, in time order, before the 2 s duplicate rule:
prompts: { at: number; session: string; hash?: string }[]  // every UserPromptSubmit; no hash: the line was cut
questions: { from: number; to?: number }[]                 // each open question, until its agent's next line
```

- `turnNow`: an `ended` turn with `atStart`, on a session with no prompt at all (`prompted` is false), reads `stopped` at once. Nothing can run in the background of a program that got no prompt.
- **Resume keeps the run:** the new record takes the plans that the old session named, because the old hook file is deleted. Without them, a run with no agent yet leaves the board.

**3. Which word a run gets** (C1, `send.ts`). The card, the route, and Auto-continue all use this one rule.

```ts
export type RunSend = { word: SendWord; key: string; marker: string }
export type RunStep = { kind: 'send'; send: RunSend } | { kind: 'resume'; marker: string; word: SendWord }
export function runStep(repo: BoardRepo, run: string, now: number): RunStep | undefined
export function autoDue(board: Board, now: number): (RunSend & { repoId: string; run: string })[]
export function autoWillSend(repo: BoardRepo, toggle: AutoToggleView, now: number): RunSend | undefined
```

- **Target session:** of the sessions joined to the run, the one that touched it last (the measure of `joinedRun`). So `continue` never goes to the planning session once another session builds. Any session of the run that works or asks: no step.
- **Target closed:** `resume` when its `resume` is `ok`, else nothing. `word` is what comes after it.
- **Target open and stopped,** first match:

  | The run | Word | Key |
  |---|---|---|
  | `atStart` is `startup` or `clear` (an empty conversation) | `autopilot` on an unfinished autopilot plan that nothing holds, else none | `limit:<marker>:<turn.at>` |
  | A PR merged and pod hasn't gone on | `continue` | the reply's key |
  | Held: an unanswered `BLOCKED`, a plan-complete entry, or a PR to merge | none | — |
  | Halted, and you answered | `continue` | the reply's key |
  | Finished | none | — |
  | API error, or interrupt | `continue` | `stop:<marker>:<turn.at>` |
  | Autopilot, its turn done | `autopilot` | `limit:<marker>:<turn.at>` |
  | A sendable reply | `continue` or `go` | the reply's key |
  | `atStart` is `resume` | `continue` | `stop:<marker>:<turn.at>` |
  | Anything else | none | — |

- **Auto-continue sends less.** Only `continue` from a reply's key, when `why` is `done`, there is no `atStart`, `autoMaySend` allows it, and the key is neither `lastKey` nor in `answeredKeys`. So it never sends after an error, an interrupt, a Resume, or a `/clear`, never restarts autopilot at its limit, and never resumes a session.
- **On the Board:** `autoContinue[]` (type `AutoToggleView`) also has `answeredKeys?: string[]` and `blocked?: 'draft'`. `BoardRepo` gets `sendTrouble?: { run: string; marker: string; at: number; word: SendWord; outcome: 'left' | 'differs' | 'unconfirmed' }[]`. C1 adds the types, and P1 fills them.

**4. The gate** (P1). All must hold. Each failed check has one word, and the first in this order is the reason:

| Reason | Fails when |
|---|---|
| `unavailable` | No terminal host, or no answer from it in 5 s |
| `closed` | The session isn't live |
| `asks` | A question, a permission request, or a plan approval is open |
| `busy` | The turn isn't `stopped`, or the session's transcripts changed in the last 60 s (`createIdleCheck`; not asked for a session with no prompt yet) |
| `changed` | `runStep` no longer gives this word with this key |
| `draft` | Text may be in the input box (contract 5) |
| `typing` | Auto-continue only: a key in the last 30 s (`TYPING_WAIT_MS`) |

The gate reads the hook file and the transcripts from disk at that moment, never from the Board. No hook state: `busy`.

**5. Half-typed text.** The host keeps, per session and in memory only, the time and kind of each user key: `{ at: number; kind: 'enter' | 'esc' | 'digit' | 'text' }`. Never the text.

- `enter` is `\r` alone or at the end of a chunk that isn't a paste. Alt+Enter (`\x1b\r`), and an Enter right after a backslash, are a new line in Claude Code, so they are `text`. `esc` is a lone Esc or Ctrl+C. `digit` is one digit alone. Everything else is `text`, arrows and pastes too. What the terminal sends by itself (focus, device, cursor, mode, color, and mouse reports) isn't a key.
- Keys of one kind in one second, next to each other, are one entry, but digits never join. Over 1,000 entries: drop the oldest that a newer `text` follows.
- **There is a draft** when a key is left after these are taken out:
  - every key before the first `SessionStart`
  - every key up to the newest `enter` at or before a later `SessionStart` or a prompt
  - in an open question's span: every key up to its newest `enter`, and a first key that is a `digit`
  - an `esc` at or before an `Interrupt`
- In doubt it reads as a draft. A missed send is safe. An Enter with no prompt after it (a new line, a menu) keeps the draft.

**6. Host requests** (H1). Server → main → host, one answer each, with the same `req`. On `TerminalChannel`:

```ts
keys(id): Promise<{ keys: Key[]; seq: number }>       // seq grows with each user key
type(id, text, seq): Promise<void>                    // writes the text, then holds the user's input
enter(id): Promise<void>                              // writes one '\r', waits 100 ms, then lets the held input through
release(id): Promise<void>                            // no '\r'; lets the held input through
```

- Errors: `no session` (unknown or ended), `bad text`, `typed` (`seq` is old: nothing written), `busy` (a hold is on), `not held`, `terminals unavailable`, `no answer` (after 5 s).
- **The hold** lasts 3 s at most, then ends as `release` does. So a server that dies between the word and Enter never leaves the terminal locked. An `enter` after that is `not held`.
- After a release with no Enter, the word counts as a `text` key, so the next send reads `draft`. Held keys count when they are written.
- The text and Enter are two writes, never one. A window's port can't send these requests.

**7. One send** (P1, new `packages/server/src/sessions/send-path.ts`). The only module that calls `type` or `enter`.

1. Take the session. A second press or an automatic send while one runs gets `send in progress`: nothing is typed or logged.
2. Read the keys, then check the gate.
3. If the toggle is on and the word is `continue`: save the stop's key. If the save fails, Auto-continue stops here and a press goes on.
4. `type`. A refusal: nothing was written, so put the toggle's old key back. The result is `blocked` (`typed` reads as `draft`, `busy` as `changed`).
5. Wait 300 ms, and check the gate again from disk, without `draft` and `typing`. It fails: `release`, and the result is `left`.
6. `enter`. A `not held` is `left`.
7. Wait up to 15 s for the session's first new prompt line, and compare its hash with the word's.
8. Log, set the trouble, rebuild the Board, and let the session go.

| Outcome | Means | Then |
|---|---|---|
| `sent` | Claude received exactly the word | The run reads running |
| `blocked` | Nothing was typed; has a `reason` | A press shows the reason. Auto-continue tries again at its next check |
| `left` | The word is in the box, with no Enter | Trouble |
| `differs` | Claude received another text, or a cut line | Trouble |
| `unconfirmed` | No prompt line came in 15 s | Trouble |

- **Trouble** turns Auto-continue off for that run, for a press too, and never sends again by itself. `sendTrouble` shows it while the session is open, until its next prompt line. So a late line for the word ends an `unconfirmed`.
- **No answer from the host** to `type`: `left`. To `enter`: go on with step 7.
- **The server or app stops:** before Enter, the hold ends with no Enter. After Enter, the send ends with no log entry. The saved key stops a second automatic send after the restart. The session itself ends with the app.
- **Log:** `{ action: 'send', target: '<run> · <text>', word, result: <outcome>, auto, message?: <reason> }`, never the received text. An automatic `blocked` is logged once per key and reason. Old `resume` lines still read.
- `blocked: 'draft'` on the toggle stands while Auto-continue is due and a draft holds it.

**8. Route** (P1). `POST /api/actions/send` with `{ repoId, run, word, key }` → `200 { outcome, reason?, logged }` (`SendResult` in `actions.ts`, C1). `400 bad request`, `404 not waiting on you` (no such run, or no `send` step), `409 send in progress`, `409 no terminal host`. An old `key` is `blocked`, `changed`: a late press never answers a newer stop.

**9. Tests.** Extend or replace a test before you add one (AGENTS.md). Fake `claude`, handwritten hook lines, and temp folders only. The Electron files named in a slice run with `pnpm build`, then `pnpm test:electron <name>`. The orchestrator runs `pnpm verify` and all of `pnpm test:electron` on each merged wave.

## Per-slice detail

### C1: The rule for which word a run gets, and the session facts it needs
- **Scope:** contract 1, 2, 3, and the log and result types of 7 and 8. Everything is added beside today's rules: no card, route, or send changes yet. `runStep` reads the same facts as today's stop card (`stopItem` in `next-steps.ts`), so the two agree. The action log reads and shows `send` lines. In the log list, `sent` is green, `blocked` and `unconfirmed` need you, and `left` and `differs` are red. Run also `real-session`, `real-resume`, and `real-terminal-tab`.
- **Files owned:** in `packages/model/src/`: `send.ts` (new), `send.test.ts` (new), `board.ts`, `actions.ts`, `session-turn.ts`, `session-turn.test.ts`, `index.ts`; in `packages/server/src/`: `sessions/hook-state.ts`, `sessions/hook-state.test.ts`, `sessions/session-store.ts`, `sessions/session-store.test.ts`, `http/routes/session-routes.ts`, `http/routes/session-routes.test.ts`, `board/action-log.ts`, `board/action-log.test.ts`, `board/board-service.test.ts`; `packages/web/src/screens/runs/log/action-log-view.ts`, `packages/web/src/screens/runs/log/action-log-view.test.ts`
- **Success criteria:**
  - `[test] Each row of the word table gives its word and key, and a run that works or asks gives none — packages/model/src/send.test.ts › the word a run gets`
  - `[test] The word goes to the session that touched the run last, not to its planning session — packages/model/src/send.test.ts › the target session`
  - `[test] Auto-continue is due once for a merge, and never at the safety limit, after an error, an interrupt, a Resume, or a /clear, or for go — packages/model/src/send.test.ts › what Auto-continue may send`
  - `[test] A text outside the three words is never built — packages/model/src/send.test.ts › only three texts`
  - `[test] A resumed session with no prompt reads stopped at once; a cleared one still waits for 60 s of quiet — packages/model/src/session-turn.test.ts › when a turn reads stopped`
  - `[test] Prompts and question spans are read, with no text — packages/server/src/sessions/hook-state.test.ts › prompts and questions`
  - `[test] After Resume, a run that only the old session named stays on the board — packages/server/src/http/routes/session-routes.test.ts › resume keeps the named plans`
- **Depends on:** —
- **One-way door:** none
- **Model:** top

### H1: Terminal host: typing log, and type, Enter, release
- **Scope:** contract 5 (the log only; the draft rule is P1's) and 6, through all three hops: pty host, desktop main, server channel. Main passes the requests on and keeps nothing. A host crash, a stop, or a failed host rejects the waiting requests. The user's own typing, replay, and resize work as before when no hold is on. Run also `real-pty-proof`, `real-terminal` (runs both terminal files), `real-session`, and `real-quit`.
- **Files owned:** in `packages/pty-host/src/`: `protocol.ts`, `protocol.test.ts`, `service.ts`, `service.test.ts`, `session.ts`, `session.test.ts`, `typing-log.ts` (new), `typing-log.test.ts` (new); in `packages/desktop/src/terminal/`: `pty-host-starter.ts`, `pty-host-starter.test.ts`, `terminal-relay.ts`, `terminal-relay.test.ts`; `packages/server/src/sessions/terminal-channel.ts`, `packages/server/src/sessions/terminal-channel.test.ts`
- **Success criteria:**
  - `[test] Keys are logged by time and kind, terminal reports are not keys, and no text is kept — packages/pty-host/src/typing-log.test.ts › what counts as a key`
  - `[test] The text and Enter are two writes, and keys typed between them arrive after Enter, in order — packages/pty-host/src/service.test.ts › a send holds the user's keys`
  - `[test] Nothing is written when the user typed since the check, the text isn't one of the three, a hold is on, or the session ended — packages/pty-host/src/service.test.ts › a send that is refused`
  - `[test] With no Enter in 3 s the held keys go through, a late Enter is refused, and the word counts as typed — packages/pty-host/src/service.test.ts › a hold ends by itself`
  - `[test] A window's port can't ask for keys, type, enter, or release — packages/pty-host/src/service.test.ts › a window can't send for the app`
  - `[test] Each request gets one answer through main, and an error on a host crash — packages/desktop/src/terminal/terminal-relay.test.ts › input requests`
  - `[test] A request with no answer rejects after 5 s — packages/server/src/sessions/terminal-channel.test.ts › input requests`
- **Depends on:** —
- **One-way door:** none
- **Model:** top

### P1: Send path, its route, and Auto-continue through it
- **Scope:** contract 4, 5 (the draft rule), 7, and 8, and the Board fields of 3.
  - **Auto-continue:** the check uses `autoDue` and the send path, and no longer starts `claude -p`. The owner file, the 15 s tick, and the check on each new Board stay. Without a terminal channel it does nothing.
  - **Leave for R1:** the old `/resume` route, `runResume`, `autoSends`, and the runner. They still build, and only that route uses them.
  - **Shutdown:** a running send ends as contract 7 says, so a quit doesn't wait 15 s for it.
  - **`pod-docs/research/automatic-input.md`:** update it to what is built: the third input, contract 4 and 5 as the gate, the outcomes, and fake sessions plus one real run as its tests. Mark each known gap as tested, or say why not. Add the two unknowns of "Real sessions", step 2.
  - Run also `real-session` (its last part expects a `-p` send after Dismiss: rewrite it to expect none), `real-exit`, and `real-quit`.
- **Files owned:** in `packages/server/src/`: `sessions/send-path.ts` (new), `sessions/send-path.test.ts` (new), `sessions/send-gate.ts` (new), `sessions/send-gate.test.ts` (new), `http/routes/send-routes.ts` (new), `http/routes/send-routes.test.ts` (new), `auto-continue/auto-continue.ts`, `auto-continue/auto-continue.test.ts`, `auto-continue/auto-continue-store.ts`, `auto-continue/auto-continue-store.test.ts`, `board/board-service.ts`, `board/board-service.test.ts`, `lifecycle/shutdown.ts`, `lifecycle/shutdown.test.ts`, `start-server.ts`, `start-server.test.ts`; `packages/desktop/test/real/real-session.test.ts`, `pod-docs/research/automatic-input.md`
- **Success criteria:**
  - `[test] Each reason of the gate blocks with nothing typed, with STOP_LISTS_PROVED on and off — packages/server/src/sessions/send-gate.test.ts › what blocks a send`
  - `[test] Half-typed text blocks; a sent prompt, an answered question, and Esc in a turn don't leave a draft — packages/server/src/sessions/send-gate.test.ts › half-typed text`
  - `[test] A send types the word once and one Enter, and reads sent on the exact prompt — packages/server/src/sessions/send-path.test.ts › one send`
  - `[test] A change between the word and Enter leaves out the Enter — packages/server/src/sessions/send-path.test.ts › the state changes in the middle`
  - `[test] left, differs, and unconfirmed each turn Auto-continue off and show the trouble, until the next prompt — packages/server/src/sessions/send-path.test.ts › a send that went wrong`
  - `[test] A second press while a send runs types nothing — packages/server/src/http/routes/send-routes.test.ts › one send at a time`
  - `[test] A press for an older stop is blocked — packages/server/src/http/routes/send-routes.test.ts › a late press`
  - `[test] A merge leads to one continue, also after a restart in the middle of the send; a safety limit leads to none — packages/server/src/auto-continue/auto-continue.test.ts › one send per stop, across restarts`
  - `[test] A blocked automatic send tries again later and is logged once per reason; a draft marks the toggle — packages/server/src/auto-continue/auto-continue.test.ts › a blocked send waits`
  - `[test] No other source file calls the channel's type or enter — packages/server/src/sessions/send-path.test.ts › the only sender`
- **Depends on:** C1, H1
- **One-way door:** none
- **Model:** top

### U1: Card buttons: Continue, Go, Resume autopilot, Resume
- **Scope:** the card reads `runStep`.
  - **`send` step:** the main button is **Continue**, **Go**, or **Resume autopilot**, with **Open terminal** after it. It replaces today's "type this" words. Titles stay, "Autopilot stopped at its limit" too.
  - **`resume` step:** the main button is **Resume**, which posts today's `resume-session`, with **Open terminal** after it. Once the session is back, the card shows the word's button. One press never does both.
  - **No step:** today's card.
  - **In flight:** the pressed button reads `Sending…` or `Resuming…`, and a second press does nothing. The button stays off until the Board shows a new state or key, 60 s at most (`SEND_HOLD_MS`).
  - **Result:** `sent` adds `Sent <text> · HH:MM` to the list. `blocked` says why in plain words under the buttons, and a new press is possible. A result that comes after the user went to another run doesn't show there.
  - **Trouble:** its own item, before all but a `BLOCKED`, on the card, with a toast: what happened, that Auto-continue is off for this run, and **Open terminal**. No send button beside it.
  - **Toasts and the tray dot:** no item when `autoWillSend` gives a send and the toggle has no `blocked`. A draft that holds Auto-continue raises the stop, and the card says why. Item keys stay, so one stop never raises two toasts. This fixes known issue `sent-answer-stop-stays-hidden`.
  - **Waiting tab:** a row with a step has the same buttons, not as main buttons.
  - **Browser build:** no send or Resume button; the desktop note as today.
  - **A run whose chat is in another terminal:** Copy and `Run it yourself` stay; its rows lose Continue and Go.
  - New names and rules go in `DESIGN.md`. Run also `real-terminal-tab`, `real-toast`, and `real-layout`.
- **Files owned:** in `packages/model/src/`: `next-steps.ts`, `next-steps.test.ts`, `reply-panel.ts`, `reply-panel.test.ts`, `autopilot.test.ts`; `packages/desktop/src/tray/attention.ts`, `packages/desktop/src/tray/attention.test.ts`; `packages/web/src/actions-client.ts`, `packages/web/src/actions-client.test.ts`, `packages/web/src/reload-words.test.ts`; everything in `packages/web/src/screens/runs/` except `log/action-log-view.ts` and its test; `DESIGN.md`
- **Success criteria:**
  - `[test] Each step gives its main button and Open terminal, on the card and in the Waiting tab; the browser build gives the note — packages/web/src/screens/runs/flow/next-step.test.ts › the button that moves the run on`
  - `[test] A press posts the word and the stop's key once, and a second press while it runs posts nothing — packages/web/src/screens/runs/repo-actions/resume-flow.test.ts › one post per press`
  - `[test] Each blocked reason shows its words, and the button works again — packages/web/src/screens/runs/repo-actions/resume-flow.test.ts › a blocked send says why`
  - `[test] An ended session offers Resume, then the word's button once it is back — packages/model/src/next-steps.test.ts › resume first, then the word`
  - `[test] Trouble is the card before a PR and after a BLOCKED, and has no send button — packages/model/src/next-steps.test.ts › a send that went wrong`
  - `[test] A stop that Auto-continue will send raises no toast; one it won't send, one held by a draft, and a trouble each raise one — packages/desktop/src/tray/attention.test.ts › what Auto-continue leaves to you`
  - `[manual] The buttons, each blocked reason, and the trouble card read well and follow DESIGN.md — render the card with sample Boards and a stand-in terminal bridge in the browser version, in dark and light, at desktop width and 375 px`
- **Depends on:** C1
- **One-way door:** none
- **Model:** top

### R1: Remove the `claude -p --resume` sends
- **Scope:** delete what P1 and U1 left with no user: `createClaudeRunner` and its logs, `runResume`, `pluginsOf`, the `/resume` route, `autoSends`, `ResumeResult`, `lastFailed` and `saveFailed`, `resume-spike.ts`, and their tests. Keep `/auto-continue`, the helpers that `session-command.ts` uses (`childEnv`, `cmdPath`, `shimTarget`, `resolveBin`, `claudeBin`), and reading old `resume` log lines. A saved toggle with `lastFailed` still loads. Never delete a user's `resume-logs` folder. Tests that used a `-p` run for another behavior (a clean stop, an exit, a repo id clash) keep that behavior with another trigger. Delete them only if the run itself was the point. Run also `real-exit` and `real-session`.
- **Files owned:** in `packages/server/`: `src/sessions/claude-runner.ts`, `src/sessions/claude-runner.test.ts`, `src/sessions/session-command.ts`, `src/repos/workflow-flags.ts`, `src/auto-continue/*`, `src/http/routes/resume-routes.ts`, `src/http/routes/resume-routes.test.ts`, `src/board/board-service.ts`, `src/board/board-service.test.ts`, `src/start-server.ts`, `src/start-server.test.ts`, `src/testing.ts`, `scripts/resume-spike.ts`, `test/clean-stop.test.ts`, `test/repo-id-clash.test.ts`, `test/fake-claude.mjs`; in `packages/model/src/`: `auto-continue.ts`, `auto-continue.test.ts`, `actions.ts`, `board.ts`; `packages/pty-host/test/real-workflow-resume.test.ts`; `packages/desktop/src/tray/attention.ts`, `packages/desktop/src/tray/attention.test.ts`, `packages/desktop/test/real/real-exit.test.ts`, `packages/desktop/test/proof/proof-install.test.ts`, `packages/desktop/test/proof/proof-update.test.ts`
- **Success criteria:**
  - `[test] The old resume route is gone, and the Auto-continue switch still saves — packages/server/src/http/routes/resume-routes.test.ts › toggles auto-continue`
  - `[test] A saved toggle from the last version still loads as on — packages/server/src/auto-continue/auto-continue-store.test.ts › an older file loads`
  - `[test] New session and Resume still start claude with the same command and env — packages/server/src/sessions/claude-runner.test.ts › the env a session starts from`
  - `[manual] No code starts claude with -p — search packages/*/src and packages/*/scripts for '-p': no claude start is left`
- **Depends on:** P1, U1
- **One-way door:** none
- **Model:** top

### E1: Prove the sends in the real app with a fake `claude`
- **Scope:** one new Electron test file and its fake `claude`. The fake reads its terminal, writes a `UserPromptSubmit` line for each line it gets, and writes other hook lines when a gate file asks. It records each line it received, so "once" is counted at Claude's side. Write hook lines and transcripts with old times, so the 60 s waits don't slow the test. Press the real buttons on the page where a button exists. If a case fails because of app code, don't fix it here: report it. Run `real-send` three times in a row.
- **Files owned:** `packages/desktop/test/real/real-send.test.ts` (new), `packages/desktop/test/fixtures/send-claude.mjs` (new), `.github/workflows/pod-ci.yml` (one line: the new test in the shorter e2e half, because `ci-workflow.test.ts` fails on a real test in no half)
- **Success criteria:**
  - `[test] Continue, Go, and Resume autopilot each reach a live session once, with the exact text — packages/desktop/test/real/real-send.test.ts › each button sends its word once`
  - `[test] An open question, an open permission request, half-typed text, and work in the background each block a press, and the session receives nothing — packages/desktop/test/real/real-send.test.ts › a send that isn't safe doesn't happen`
  - `[test] With Auto-continue on, one answered stop gives one continue, and a safety limit gives none — packages/desktop/test/real/real-send.test.ts › Auto-continue`
  - `[test] A session ended by an app restart resumes from the card, then gets its word — packages/desktop/test/real/real-send.test.ts › resume first, then the word`
  - `[test] A session that received another text turns Auto-continue off and shows the trouble — packages/desktop/test/real/real-send.test.ts › another text was received`
- **Depends on:** P1, U1
- **One-way door:** none
- **Model:** top

## Notes for the orchestrator

- **Queue entries this sprint settles:** `w2-fix` of 2026-12-26 (Continue for app sessions). With the `-p` sends gone, these are obsolete: 2026-10-22 (run `resume-spike.ts` on macOS and Linux), 2026-10-24 (a second `claude -p --resume`), 2026-11-27 (the bare words `hosted session`), and 2026-11-30 (`real-workflow-resume` leaves the `-p` run going).
- **Known issue to close:** `sent-answer-stop-stays-hidden`. `claude-runner-test-failed-once` may go with its test: check it.
- **Defaults taken here** (file them as one `PENDING` decision): Resume and the word are two presses. Auto-continue leaves an API error, an interrupt, a resumed session, and a cleared one to the user.
- **30 s typing wait:** it is a constant here. The 2026-11-11 decision also wants it as a setting, but this plan's scope doesn't list one. Ask the human.
- **Feature docs to update at the sprint's end:** `resume.md`, `queue-and-replies.md`, `hosted-sessions.md`, `terminal-host.md`, `toasts.md`, and `runs-and-pipeline.md`.

## Sprint summary

- **Synced with merge-target:** at its start (PR https://github.com/alvionlabs/openaflow/pull/274), and again after this sprint in branch `run-from-board-sync`
- **Slices shipped:** C1, H1, P1, U1, R1, E1
- **Queue entries:** resolved 4, deferred 10 (the pending entries with `sprint: card-actions` in [handoff-queue.md](../../handoff-queue.md))
- **Real sessions:** neither step ran; the human hasn't answered yet. No real `claude` has received a send
- **Known issues:** `sent-answer-stop-stays-hidden` is fixed. `vite-config.test.ts` timed out once in a first full run, as its known issue says; running it once after each install avoided it since
- **Slice log:**
  - `C1`: opus · not checked: real hook lines of a Resume or a `/clear` · test-first yes · runtime: a resumed session on a dev server, the log rows · 3 NOTEs · time lost none
  - `H1`: opus · not checked: a real `claude`, Linux, macOS · test-first yes · runtime: real node-pty with a small echo program · 4 NOTEs · time lost none
  - `P1`: opus · not checked: an automatic send, `go`, and `autopilot` in the real app (E1 covers them) · test-first partly (code first; 51 behaviors checked by taking them out) · runtime: one press in the real app with a fake `claude` · 5 NOTEs · time lost none
  - `U1`: opus · not checked: a real Windows toast · test-first partly (21 behaviors checked by taking them out) · runtime: 22 card states in dark and light · 5 NOTEs · time lost 3 min
  - `R1`: opus · not checked: the install and update proofs, Linux, macOS · test-first partly (removals; each red came from putting the old behavior back) · runtime: an old toggle file on the built server · 4 NOTEs · time lost none
  - `E1`: opus · not checked: Linux, the packaged app · test-first n/a (it tests code that was there; 12 behaviors broken on purpose) · runtime: the real app with a fake `claude` · 3 NOTEs · time lost 3 min
  - No wave fixes and no stalls. Before their merge, H1 closed three draft gaps, and U1 made **Open terminal** open the card's session
- **Agent context at hand-back:** 1,866,351 for the engineers and 429,020 for the planner. This is each agent's final context size, not tokens billed
