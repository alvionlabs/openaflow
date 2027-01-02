# Queue and replies

## What it is

Which reply pod waits for on a run (`continue`, `go`, or `try`), why, and the handoff queue entries that wait on you. The rules are pure, in `packages/model/src` (`replies.ts`, `queue-triage.ts`, `queue-answer.ts`, `send.ts`). The app can type a reply into the run's live session ([resume.md](resume.md)). The panels are in [runs-and-pipeline.md](runs-and-pipeline.md).

## How it works

- **No reply** while the run isn't listed, or while pod works (an agent at work and the session not stopped, a wave that runs, or a pushed slice that autopilot holds). A halted run gets only `answered`.
- **Plan run, first match:** `final-waiting` (merge first; also `try`), `final-merged`, `wave-waiting` (merge first), `wave-merged`, `sprint-done`, `not-started` (`go`), then `answered` (you answered at least one entry, and no `BLOCKED` to you is unanswered).
- **Autopilot run:** only `final-waiting`, `final-merged`, and `answered`, because pod merges its waves and drafts its sprints by itself.
- **One-off run:** `fix-waiting` (merge first), then `fix-merged` while the run is listed.
- **Sendable:** `continue` on `wave-merged`, `sprint-done`, `final-merged`, `fix-merged`, and `answered`; `go` on `not-started`. The app never sends an answer's text.
- **Stop key:** each reply names one pod stop (`<signal>:<pr>`, `sprint-done:<sprint>`, `not-started:<plan>`, `answered:<plan>:<count>:<hash>`). Auto-continue sends a key once.
- **Queue entries:** only a `BLOCKED` to you, and the plan's own `plan <slug> complete` entry, stop a run. A `PENDING`, orchestrator to human, `one-way door in PR #<n> — <what>, undo: <how>` is a warning on that PR's card. Every other entry stays in the Waiting tab, counted and answerable.
- **Entry kinds** (`entry-kind.ts`): the word before the first colon (`ask`, `now`, `decision`, `before <x>`, `someday`) sorts and colors the Waiting rows. It is a label only and changes no run state.
- **Answerable:** `PENDING` or `BLOCKED`, to `human`, pending, with no `**Answer (human):**` after its `**Resolution:**`.
- **Close and Keep** (`triage`): **Close** when the board sees the entry is settled (the final PR or the door's PR merged). **Keep** on a `PENDING` that states `Value in use: X`. You always click; nothing closes by itself. The server reads the reason or value again from its own Board and writes with the answer's guards ([actions.md](actions.md)).

**Worked example.** Pod files `PENDING · orchestrator → human … one-way door in PR #79 — drops the old table, undo: restore the backup`. The run doesn't stop. When PR #79 waits on you, its Merge card carries that text. After the merge, the entry offers Close.

## Why it's this way

- **A `PENDING` never stops a run** (human, 2026-12-26). Turned down: guessing from the note's words that the run waits for you ([plan](../plans/run-from-board.md#key-decisions)).
- **`go` only from a button** ([decision](../decisions.md#2026-10-21--go-only-from-a-button)): a wrong `go` starts work you didn't ask for.
- **A halt waits for your answers, then `continue`** ([decision](../decisions.md#2026-10-23--continue-on-answered-queue-entries)): pod reads answers only at a wave start or on resume.
- **The key names the stop, not the text,** so one stop is sent once, also after a restart.
- **Copying isn't an action:** no request, nothing logged.

## Watch out

- pod archives a plan before its final merge, so `final-merged` comes on an archived plan. The plan must stay a run while its hand-back entry is pending, even after the merge and long after its last agent wrote, or the reply and the auto-send vanish while pod still waits (review round 1 of #33).
- A queue body can quote `**Answer (human):**` (pod's own entries can). A marker before the `**Resolution:**` is body text, not an answer (review round 1 of #33).
- A fresh plan reads `go` even if pod never asked for it.
- `answered` reads only the plan's own entries. The repo's entries that join no plan are on the repo's own page; an unanswered one there doesn't hold the reply back.
- A pod without claude-pod #96 never rewrites an answered entry's Resolution, so the same `answered` comes back at each later stop with no other reply. Auto-send remembers the `answered` keys it sent and never sends one twice; Continue still can. Turning the toggle off clears the list.
- The card's form must never read the card's entry once open: the Board moves the card to the next item when its entry leaves the queue, and the form would quote another entry's text above an answer aimed at the old line (fix-next-step-card).
- pod-staging is shared by every plan, so two listed plans past their final PR both list the same open staging PR, each in its own run.
- The kind dots reuse the status colors, so a decision's dot is the running blue. It never breathes (`KindTag` passes `still` to `Status`); a pulsing dot there would read as work in progress.
- A kind is read only from the first words of the body. A reviewer entry that starts with anything else (for example `Someday maybe:`) is `other`, and it sorts above Someday.
- One-off runs (task and fix) get no `answered`: no queue field joins an entry to `task-<slug>` or `fix-<slug>`.
- The `cd` line is `cd '<path>'` for a POSIX path (each `'` written `'\''`) and `cd "<path>"` for a Windows path. A Windows path holding `$`, `(`, `)`, a backtick, or a curly double quote (`“`, `”`, `„`, which PowerShell reads as closing the string) gets no `cd` line: no one quoting is safe in cmd.exe, PowerShell and bash at once. `Run it yourself` then shows the folder as plain text, with no Copy. `%NAME%` keeps its line: cmd.exe puts the variable's value in, so the `cd` can fail or land elsewhere, but a Windows folder name can't hold the `"` or `:` that would let it run a command.
- Closing the plan-complete entry after the merge doesn't end a run with no claim: its card keeps **Continue** until pod cleaned up.
- An archived plan is a run only while its final PR is open, or merged with no claim, or it has a halt, a hand-back, or a recent agent, and with no claim only until pod cleaned up, so most archived plans' entries show nowhere and get no Close. Closing its last halt can drop the run from the list at once.

## History

- 2026-10-21 · queue-and-replies R1 · added: `runReplies`, `replySession`, `fixRunAgents`, and the Reply panel.
- 2026-10-22 · resume-runs M1 · added: the stop `key` on each reply, `sendableReply`, and `autoSends`.
- 2026-10-22 · board-actions plan fix · fixed: `final-merged` on an archived, claimed plan after the final merge (it gave no reply); an entry quoting the answer marker in its body now stays answerable.
- 2026-10-22 · board-actions · plan complete; final PR #33 passed review at round 2 after fix PR #34 · [report](../reports/board-actions.html)
- 2026-10-23 · fix-hardening-2 · fixed: the copied `cd` single-quotes a POSIX path, so `$(...)` and backticks in it don't run.
- 2026-10-23 · fix-answered-continue · added: the `answered` signal, a sendable `continue` once you answered a stopped run's entries and no `BLOCKED` of it is unanswered, halted runs included. Then: only `→ human` entries count, and auto-send sends each `answered` key once.
- 2026-10-26 · fix-autopilot-view · fixed: an autopilot run offered `continue` between waves (`Merge PR #N, then reply continue.`), which autopilot never waits for; it now gets only the final-PR replies and `answered`.
- 2026-10-26 · fix-answer-only-yours · fixed: only entries routed `→ human` are answerable, as the Queue answers rule says; the answer route refuses the rest with 404.
- 2026-10-28 · calm-dashboard · a reply shows on the Next step card or as a Waiting row; the session line, the no-session note and the commands sit behind `Run it yourself`; the rules didn't change; final PR #54 passed review at round 1 · [report](../reports/calm-dashboard.html)
- 2026-10-30 · fix-waiting-kinds · added: entry kinds on the Waiting tab: the pending tier sorts and groups by kind (Someday closed), each row shows its kind as a dot and word, and Answer sits at the right end of the row on desktop.
- 2026-10-31 · fix-waiting-kinds · added: `Show more` / `Show less` under a clamped entry body; Answer and Merge centred on their row on desktop.
- 2026-10-31 · fix-waiting-kinds · changed: the Next step card shows a queue entry's kind as a dot and word, and its title drops the kind prefix, as the Waiting rows do.
- 2026-10-31 · fix-waiting-spacing · changed: the Waiting tab's gaps sit on the 4 px scale (kind dot to word 8, group chevron to label 4, count 4); no rule changed.
- 2026-10-31 · fix-next-step-card · added: an open staging → main PR is a Merge item on the Next step card and in the Waiting tab, and makes the run read needs you. Fixed: the card's answer form quoted the next entry after its own entry left the queue; it now keeps its own entry's text. Changed: Waiting rows and group headers sit 16 px in, like the tab labels.
- 2026-10-31 · fix-queue-triage · added: Close on entries the board reads as done (a wave-time gate of an archived plan or sprint, a gate 7 whose staging PR merged) and Keep on entries stating `Value in use: X`, in the Waiting tab and on the Next step card; each rewrites the entry's Resolution.
- 2026-10-31 · fix-queue-triage · changed: Keep shows only on a `PENDING`. Added: the server asks gh about the staging PR a pending gate 7 entry names, so its Close shows once that PR merged.
- 2026-10-31 · fix-queue-triage review round 1 · fixed: Done showed on halts pod writes after the plan archive (a gate 6 holding back the final PR, a final-PR gate 3, a reporter gate 1); now the archive settles only gate 4 and 5, and gate 1, 3 and 6 need their named wave PRs merged. The archived-sprint rule is gone. Fixed: a pending gate 7 hid the staging PR's Merge.
- 2026-10-31 · fix-queue-triage review round 2 · fixed: a gate 1 naming a merged wave PR read Done; a gate 1 is never Done now, only a gate 3 or 6 whose wave PR merged.
- 2026-11-03 · fix-ship-blockers · fixed: a Windows folder name a shell could run part of no longer gets a `cd` line to copy; the folder shows as plain text instead.
- 2026-11-03 · fix-run-state review round 1 · fixed: with an answered decision and an engineer quiet 45 min, every view read running while the card read `Ready · Send continue` and `autoSends` could fire. `planReplies` now reads the run's running rule. A dead engineer holds `continue` back for 1 h on a run with no stop; a stopped run keeps the 30 minutes; a `continue` typed in the session itself is unaffected.
- 2026-11-03 · fix-run-state review round 2 · fixed: under autopilot, a pushed slice with an answered decision offered `continue` while every view read running, and `autoSends` could fire into the working session. It now waits while pod holds the slice, and for at most 1 h after the plan's last agent write if pod has died.
- 2026-11-03 · fix-run-state human decision · fixed: under autopilot, answering a kept concern offered `continue` while pod held a pushed slice and waited on CI, and `autoSends` could fire once the session was quiet. No `continue` now while pod holds it; it returns 1 h after the plan's last agent write.
- 2026-11-04 · fix-late-merge-continue · fixed: `fix-merged` no longer goes missing when you merge more than 30 minutes after the review's last write.
- 2026-11-05 · fix-late-merge-continue · `fix-merged` stays while the claim exists, however old the merge. A toggled run's old `fix-merged` is now a toast item, since the board won't send it.
- 2026-12-21 · shadcn-layouts (sprint layouts-run-screen) · changed: a Waiting row opens in the stock Collapsible panel, with `Show less` on its first line; the actions go under the text when the main column is under 512 px, not at an 820 px window. The tab, the Reply panel, the Answer form, and the Merge confirm are Tailwind classes.
- 2026-12-26 · run-from-board · a `PENDING` never stops a run; a one-way door note is a merge warning; Close needs only its merged PR · [report](../reports/run-from-board.html)
- 2026-12-26 · task sidebar-new-session · changed: an entry that joins no plan shows only on the repo's own page, no longer in the Waiting tab of every run. One that names a listed one-off run shows on that run.
- 2026-12-27 · real-runs, sprint run-steps · changed: an answered `BLOCKED` reads "answered", in gray, in the Waiting tab · [live-steps.md](live-steps.md)
- 2027-01-01 · task ci-once-when-ready · changed: no reply and no automatic send while the run's PR is a draft. · [runs-and-pipeline.md](runs-and-pipeline.md)
