# Automatic input: every way the app types for you

_Created: 2026-11-11 · Status: built (sprint card-actions, 2026-12-26) · Used by: [terminal-host.md](terminal-host.md)_

An automatic send writes into a live `claude` session that you may not be watching. A wrong send can drift the whole workflow: it can submit your draft, approve a permission dialog, or answer a question you never saw. So this doc lists every automatic input, with its gate and the tests it needs (decision 15 in [terminal-host.md](terminal-host.md#decisions-after-the-spike-human-2026-11-11)).

**Rule:** a PR that adds or changes an automatic input updates this doc and its tests in the same PR. An input that is not listed here must not exist.

## The texts

The app types only `continue`, `go`, and `/pod:autopilot <run>`. `sendText` (`packages/model/src/send.ts`) builds them. The terminal host has its own copy of the pattern and refuses any other text, because it doesn't trust the server. A window can't ask the host to send.

## Inputs

| # | Input | Trigger | Writes | Gate |
|---|---|---|---|---|
| 1 | Auto-continue | The toggle is on, and pod waits for `continue` after a turn that ended by itself (`autoDue`) | `continue`, then Enter | All checks |
| 2 | **Continue** and **Go** | You press the button | `continue` or `go`, then Enter | All checks except the typing wait |
| 3 | **Resume autopilot** | You press the button after autopilot's safety limit, or after a `/clear` | `/pod:autopilot <run>`, then Enter | All checks except the typing wait |

`runStep` in `send.ts` decides which word a run gets, for all three. Auto-continue sends less than a press. It never sends `go`, never restarts autopilot at its limit, and leaves an API error, an interrupt, a resumed session, and a cleared one to you.

These aren't automatic input, and stay that way:

- **The folder-trust prompt.** The app never answers it. Its default is **No, exit**.
- **Resume.** It starts a new `claude --resume <id>` process and writes nothing into a live session. Resume and the word are two presses.
- **New session's start prompt.** The skill and your text go to `claude` as its start argument. Nothing is written into a running session.
- **Screen reading.** No input decision reads the screen.

## The one send path

Every input goes through `packages/server/src/sessions/send-path.ts`. No other server code types into a session, and a test holds that.

1. Take the session. A second send into it gets `send in progress`.
2. Read the user's keys, then check the gate.
3. If the toggle is on and the word is `continue`, save the stop's key. If the save fails, Auto-continue stops here, and a press goes on. A send that types nothing puts the old key back. Until the send ends, the Board shows the toggle as before the save, so the tray doesn't raise a stop that is being answered.
4. Type the word. The host refuses it if you typed since step 2. From here it holds your keys, 3 s at most.
5. Wait 300 ms, and check the gate again. If a check fails, no Enter goes out.
6. Write one Enter. Never a second one. The host then lets your held keys through.
7. Wait up to 15 s for Claude's next `UserPromptSubmit` line, and compare its hash with the word's.
8. Log the run, the word, and the outcome. The log never holds the text that Claude received.

| Outcome | Means | Then |
|---|---|---|
| `sent` | Claude received exactly the word | The run reads running |
| `blocked` | Nothing was typed | A press shows the reason. Auto-continue tries again at its next check, and logs each reason once per stop |
| `left` | The word is in the box, with no Enter | Trouble |
| `differs` | Claude received another text, or a line that was cut | Trouble |
| `unconfirmed` | No prompt line came in 15 s | Trouble |

**Trouble** turns Auto-continue off for the run, after a press too. The Board shows it while the session is open, until its next prompt line. Auto-continue sends nothing into that session while the trouble stands, also when you turn the toggle on again. After `left` or `unconfirmed`, a press is blocked too, because the word may still be in the box.

**When the app or the server stops:** before Enter, the hold ends with no Enter. After Enter, the send ends with no log entry. The saved key stops a second automatic send after a restart.

## The gate

`packages/server/src/sessions/send-gate.ts`. All checks must pass, and the first that fails is the reason. The hook file and the transcripts are read from disk at that moment, never from the Board. The docs and PRs come from the Board.

| Reason | Fails when | Why |
|---|---|---|
| `unavailable` | There is no terminal host, or it gives no answer in 5 s | |
| `closed` | The session isn't live | A stopped run gets nothing until **Resume** |
| `asks` | A question, a permission request, or a plan approval is open, a subagent's too | Enter could answer it |
| `busy` | The turn isn't over, or a transcript of the session changed in the last 60 s. No hook state counts as busy. A press skips the 60 s when the last `Stop` lists nothing, or, after an Esc or an API error, when no agent may be at work ([resume.md](../feature-details/resume.md)) | Covers subagents and background work that a `Stop` line may miss |
| `changed` | The run no longer waits for this word at this stop | A late press never answers a newer stop |
| `draft` | Text may be in the input box | Enter would send your text |
| `typing` | Auto-continue only: you pressed a key in the last 30 s | |

A session that got no prompt yet has no transcript to wait for. After a `/clear`, the transcripts of the conversation before it count.

### Half-typed text

The host keeps the time and kind of each user key, in memory only, and never the text. There is a draft when a key is left after these are taken out:

- A first key that is a digit, before the first `SessionStart`: it answered the trust prompt. Text typed while Claude starts or resumes stays a draft, because Claude keeps it in its input box (seen with a real Claude on 2026-12-26).
- Every key up to the newest Enter that a later `SessionStart` or a sent prompt explains. A prompt explains an Enter up to 15 s before it, or in the turn it waited for. The prompts that Claude Code writes itself (`<task-notification>`, `<agent-message from=…>`) explain none. An Enter that answered a question doesn't count here, so text you typed before the question stays a draft.
- In a question's span, every key up to its newest Enter, and a first key that is a digit. Text in the first second of the span isn't taken out: it may have begun in the input box.
- An Esc at or before an `Interrupt`.

In doubt it reads as a draft. A missed send is safe.

## Known gaps

| Gap | Risk | Status |
|---|---|---|
| Question dialog, plan approval, permission request | Enter picks the highlighted answer | Tested with hook lines: each blocks the send (`send-gate.test.ts`). No real dialog was opened for this sprint |
| A dialog that opens in the 300 ms between the word and Enter | Enter could answer it | Tested: the second gate leaves out the Enter (`send-path.test.ts`). A dialog whose hook line isn't written yet at that check isn't seen. The turn must be over first, and for Auto-continue the transcripts quiet for 60 s, so a new dialog there is unlikely |
| Folder-trust prompt | Enter picks **No, exit** | Tested: no hook state means `busy` |
| Subagents or background work after `Stop` | The hooks say idle while work goes on | Proved with a real Claude (2.1.358) on 2026-12-26: `Stop` lists background shells, background agents, and wake-ups. A press relies on that list. For Auto-continue, the 60 s rule for transcripts stays as a second check |
| The hook state file is missing or late | The gate sees old state | Missing: tested, `busy`. Late: the second check covers it, and for Auto-continue the 60 s rule too |
| Text and Enter in one chunk | Claude Code may take it as a paste | Tested: they are two writes |
| Text cleared with Ctrl+U or Backspace | The send stays blocked until the next prompt | Accepted: a missed send is safe |
| An Enter that picks from a menu, such as the `@` file list, and leaves text in the box | A prompt that goes out within 15 s, a scheduled wake-up, or an automatic compact then takes that text out of the log, and a send adds the word to it | Not covered: the log holds no text, so this Enter looks like a send. The prompt line then differs, so Auto-continue goes off and the trouble shows |
| macOS writes hook times in whole seconds | A prompt's line can read older than its Enter, so a sent prompt reads as a draft | Accepted: a missed send is safe |
| `claude --resume` may show a dialog at its start, and `SessionStart` may come before it | A press could answer the dialog | In the real run, a small session resumed with no dialog, and `SessionStart` came when the input box was ready. A long session can still ask how to resume: not tried |
| Esc in a turn may put the old prompt back in the box | A send adds the word to it. The prompt line then differs, and the trouble shows | In the real run, Esc after the first tool call left the box empty, and **Continue** sent exactly `continue`. Esc before the first answer: not tried |
| A user with `defaultMode: auto` | Fewer dialogs, so fewer chances to see a dialog bug in testing | The real run of 2026-12-26 used the maintainer's own settings, in auto mode, so it met no permission dialog |

## Tests each input needs

Two kinds, and no more real sessions than that, because each one costs tokens:

- **Fake sessions.** Handwritten hook lines, real transcript files in a temp folder, and a fake terminal host cover each reason of the gate, each outcome, a change between the word and Enter, and a restart in the middle: `send-gate.test.ts`, `send-path.test.ts`, `send-routes.test.ts`, and `auto-continue.test.ts`. The real app with a fake `claude` proves that each word reaches the session once (`real-send`, slice E1).
- **One real run.** A small autopilot run in a private test repo, after you say yes. Each send must become one prompt with the exact word. It also checks the two unknowns above.
