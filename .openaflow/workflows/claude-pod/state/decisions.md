# Decisions

_Shared: you and the agents both write here, and agents must follow what it says._

> Stub — authoritative architectural decisions for your project. One entry per decision; agents link here from `handoff-queue.md` Resolution lines.

> A decision with a lot of evidence, or several linked decisions on one topic, gets its own detailed file in [`decisions/`](decisions/). Its entry here stays short and links to that file. Files: [`decisions/ci.md`](decisions/ci.md) (CI: what runs, when, and why).

<!-- ## YYYY-MM-DD — <title>
Context: <why this came up>
Decision: <what was decided>
Consequences: <trade-offs, follow-ups> -->

## 2026-10-18 — merge target: staging

_Replaced on 2026-12-23: tasks and plans go into `main` by PR, and `pod-staging` is gone. See [merge target: main](#2026-12-23--merge-target-main-human)._

Context: `/pod:autopilot` merges unattended, and the human doesn't want commits on `main` without asking.
Decision: autopilot merges land on `pod-staging`. The human moves them to `main` after looking.
Consequences: the final plan PR targets `pod-staging`; at plan end autopilot opens a `pod-staging` → `main` PR and never merges it.

## 2026-10-18 — browser: agent-browser
Context: preflight browser check.
Decision: `agent-browser` 0.39.0 is installed; agents check pages with it.
Consequences: none.

## 2026-10-18 — run board-read before the pod-side `go` prerequisite
Context: the plan lists a claude-pod change (record `go` and the session id in the plan doc) as a prerequisite. It isn't in claude-pod yet.
Decision: proceed. The board shows "waiting for go" as unknown until pod records it.
Consequences: a follow-up in claude-pod; the parser must tolerate the field being absent.

## 2026-10-18 — repo stays private for now
Context: the plan says "Public repo; scrubbed fixtures". `/pod:init` created `iamphduc/pod-board` as private.
Decision: keep it private until the human checks the fixtures, then make it public.
Consequences: fixtures must still be scrubbed as if public.

## 2026-10-19 — light chip text: darker ink tokens
_Obsolete: the calm-dashboard Look (2026-10-28) draws a state as a dot plus a word in `--fg` or `--muted`, with no fill, so chip text no longer takes a state color and the `--*-ink` and `--*-soft` tokens are gone. See the 2026-10-28 entry below._

Context: the approved light theme's chip text fails 4.5:1 on its soft fills (queue entry from sprint server-runs, slice L1; draft `.openaflow/workflows/claude-pod/state/design-drafts/chip-contrast.html`).
Decision: keep option A as built: light chip text uses the `--*-ink` tokens (the same hue, darkened only enough to pass); dots, card edges, and fills keep the Look's colors. Dark is unchanged.
Consequences: light chip text is slightly darker than the preview; `tokens.test.ts` keeps the 4.5:1 check.

## 2026-10-19 — `you` only on unfinished waves
Context: a merged wave with a pending `→ human` queue entry showed `you`, so finished waves looked unfinished (queue entry from sprint server-runs, slice P1).
Decision: a wave step, or a slice card, that is done shows `done`, even with a pending entry for the human. `you` applies only to waves and slices not yet done. The run and the plan still show `needs-you` while any entry needs the human.
Consequences: nothing waiting on the human is hidden at the plan level; finished work reads as finished.

## 2026-10-19 — cut the speak-out fixture to a sample
Context: `packages/model/fixtures/speak-out/docs/handoff-queue.md` held about 300 KB of speak-out's internal notes, some about auth and security (queue entry from sprint bootstrap-model, slice F1).
Decision: cut it to a short sample; the board only needs it to prove the old layout reads as unsupported.
Consequences: the repo can go public without that text in the current tree (it stays in git history unless rewritten).

## 2026-10-19 — fix live-update starvation before the final review
Context: gate 3 on PR #12: steady edits (every 300 ms poll, every 150 ms native) gave no board events while they continued.
Decision: option A: one more fix engineer on `board-engineer-w2` caps the wait so a rebuild runs within about 1.5–2 s of a burst's first event, while still grouping quick edits.
Consequences: autopilot resumes after the fix merges into PR #12.

## 2026-10-19 — one more fix before the final merge
Context: gate 2 on PR #15: round 2 found that the loose `plan slug` match reads prose, so a reviewer prompt quoting "`plan slug:` field" reads `plan=field`.
Decision: option A: one more fix engineer on `board-read`, then a round 3 review, and merge only when everything checks out. The fix also drops the dispatch `description` from `/api/board` (the reviewer's "now" hardening item).
Consequences: autopilot resumes; the final merge waits for a passing round 3.

## 2026-10-19 — fix the dispatch-field regression, with a corpus check
Context: round 3 on PR #15 found that #17 reads dispatch fields only from dash-list items, so 104 of 444 real pod transcripts lost fields they read before (engineers show as not started).
Decision: option A: one more fix. A field counts when its name starts a line, a list item, or a `·`-separated part, with or without bold; never mid-sentence or inside backticks. Before it is accepted, every real `pod:*` transcript on this machine is read before (#17's parent, 5d785be) and after, and every change must be explained as intended. Then a round 4 review.
Consequences: autopilot resumes; the merge waits for a passing round 4.

## 2026-10-19 — one last fix: drive paths and fenced blocks
Context: round 4 on PR #15 found that `Plan: E:/…/plans/x.md` reads `plan: "E"` (a drive letter isn't treated as a path), and that fenced code blocks aren't skipped like inline backticks.
Decision: option A: one more small fix for both, with the same corpus check against the current reader, then round 5 and the merge.
Consequences: chess-web's own engineer prompt shape stays unread for now (a separate product choice, still in the queue).

## 2026-10-20 — engineer dispatch fields: pod's names only (agent default — override anytime)
Context: chess-web's `ui-refresh` orchestrator wrote its own engineer prompt shape (``Build slice R1 of sprint `refresh` (plan `ui-refresh`)``, `- Slice: R1, branch `refresh-R1``), so the board reads no fields for its 11 engineers and the run shows `idle` (round 4 and 5 reviews on PR #15).
Decision: the board reads only the field names pod's `agents/engineer.md` defines (`sprint slug`, `slice code`, `branch name`, plus the plan fields). Hand-written shapes aren't guessed.
Consequences: runs dispatched in another shape show their engineers as not started. To change it, add that shape to `packages/model/src/dispatch.ts` with a corpus check, or fix the dispatching side to use pod's names.

## 2026-10-20 — fix runs on the board
Context: the board built runs only from plan docs, so a `/pod:fix` run was invisible: its repo read `no active plan · idle` while the fix engineer worked. Agents tied to no plan (researchers, scouts, stray engineers) showed nowhere. The human approved this design.
Decision:
- **Fix runs are runs.** A claim `<repo> fix-<slug>` whose name matches no plan doc is a fix run, in the same runs list with a `fix` tag chip and the row text `fix · <slug> · <where>`, where `<where>` is `build`, `review`, `fix pass`, `review round 2`, or `PR`. A claim that matches a plan keeps the plan behaviour; a claim not named `fix-…` stays ignored.
- **State**, first match: an agent of the run running → `running`; its PR open and reviewed (the run's agent that wrote last is a reviewer that ended; last write, not start, because an engineer continued for the fix pass keeps its first start) → `needs-you`; else `idle`. An open PR whose review hasn't run since the last engineer or fix pass reads where `review`, state `idle`, and Ship `PR #N · after review`: the PR isn't the human's to merge until the review is done (round 1 review fix, like a plan's final PR waiting for its hand-back).
- **Pipeline**: Build (Engineer, Fix pass), Review (Round 1, Round 2), Ship (the PR found by head branch `fix-<slug>` through the cached `gh` reader: `after review`, `you merge`, `merged`, or `closed`). A closed PR found by branch is asked about again every 30 s while the claim lasts, so a reopen or a new PR shows; only `merged` is final. An agent log (role, round, start → end, state) replaces the slice log; each engineer opens the engineer view at `#/<repoId>/fix-<slug>/agent/<id>`. No wave board tab.
- **Matching**: engineers by their dispatch `branch` field; reviewers by `kind: fix` plus the `branch` field or the PR number from a `PR URL`/`PR` field. Fields only, as in `dispatch.ts`: prose such as `Review PR <url>, branch …` is not read (the 2026-10-20 "pod's names only" default). An engineer that started after the first review is the fix pass; a reviewer's round is its `round` field, else 2 after a fix pass, else 1.
- **Lifecycle**: listed while its claim exists; off the list when the claim is gone. [Changed 2026-11-05](#2026-11-05--a-merged-fix-run-stays-listed-until-cleanup-human-decision): a merged PR no longer takes it off. No "recent" row.
- **Title line**: the slug only, not the engineer's task text. The task text is orchestrator-written prompt text that often quotes findings, paths, and pasted output; the board serves no prompt text (`AgentRun` holds none, and the "Engineer view shows no secrets" row plants a secret in the prompt). The human can ask for a safe task line later.
- **Other activity**: agents tied to no run (not an agent of any plan in the repo, not one of a listed fix run's) show in a quiet strip on the repo's view: role, one dispatch field (branch, else plan, else sprint), the last write's time, and a state chip. Only those that wrote in the last 2 hours, the newest 8. It counts as no run and no `needs you`.
- The human's main-session chat isn't read.
- **Continued agents** (round 2 review fix): pod's `/pod:fix` sends the fix pass and round 2 to the same agents with SendMessage. An agent reads `ended` only when its last hand-back comes after its last prompt, and each coordinator resume starts a new turn, so the resumed engineer is the fix pass and the resumed reviewer is round 2, each with its own times.
Consequences: fix reviewers dispatched only in prose (ytb-feed's `kind: fix. Review PR <url>, branch …` shape, the live `fix-feed-infinite-scroll` one included) don't join their run: the Review step reads `not started` and they show under Other activity. Writing `PR:` and `Branch:` as fields (as chess-web's and pod-board's fix reviews do) fixes it. A fix run's agents show under Other activity for 2 hours after its claim goes.

## 2026-10-21 — find a plan's final PR by its branch, any base (agent default — override anytime)
Context: pod opens the final PR at plan-complete step 1, before it writes the hand-back, so Ship read `Final PR · not open yet` through the final review and the report. A plan doc doesn't record its merge-target, and real final PRs target different bases: chess-web's `ui-polish` → `ui-polish-staging` (#91), pod-board's `board-read` → `pod-staging` (#15).
Decision: before the hand-back, the final PR is any PR whose head is `<plan-slug>`, whatever its base: the open one, else the newest (the fix runs' `gh pr list --head` rule). The board asks only for plans in their final review or close-out with no pending hand-back: an archived or `done` plan while a claim names it, or any other plan with every sprint done. Open reads `PR #N · after review` (wait), merged `merged PR #N`, closed `PR #N · closed` (blocked). Once the hand-back exists, its PR wins.
Consequences: an older PR from a reused plan slug can show until the new final PR opens. To filter by base, pod would need to write the merge-target into the plan doc.

## 2026-10-21 — no npm publishing
Context: the master plan planned `npx pod-board` for phase 2. The repo is private (2026-10-18), and the board has one user on one machine.
Decision: don't publish to npm. Plan `board-actions` has no packaging sprint; the board keeps running from the repo.
Consequences: no public package. Revisit if the repo goes public or someone else wants to run it.

## 2026-10-21 — a Continue toggle per run
Context: copy-the-reply still sends the human to the chat to type `continue`.
Decision: each run gets a Continue toggle, off by default. On, the board resumes the run's orchestrator session with `continue` whenever pod waits only for `continue`. Off, a Continue button does it once. The board uses the human's own `claude` login, never an API key or `--bare`.
Consequences: needs a check of Anthropic's current rules for headless use, and of what happens when the session is also open in a terminal, before it's built (plan `board-actions`, sprint `resume-runs`). Copy-the-reply stays as the fallback.

## 2026-10-21 — `go` only from a button
Context: the human doesn't want building to start from a guess while planning is still going on.
Decision: the board never sends `go` on its own, not even with the Continue toggle on. A Go button sends it only when the human presses it. The same holds for `try` and for queue answers.
Consequences: the board never infers "waiting for go" from transcripts; the Go button is shown on a plan whose sprints haven't started, and the human decides.

## 2026-10-21 — build queue answers before pod reads them
Context: sprint `queue-and-replies` was planned to wait for claude-pod's `**Answer (human):**` queue format. claude-pod doesn't have it yet, and the human wants all hand-offs on the board website.
Decision: build the board side now against the master plan's format: a `**Answer (human):** <text>` line on the entry in `pod-docs/handoff-queue.md`. The claude-pod change (pod reads the line like a chat answer) goes to the claude-pod agents in parallel.
Consequences: until claude-pod reads the line, an answer written from the board sits in the queue unread, and pod still waits for the chat. The board says so where you answer. End-to-end verification of answers waits for the claude-pod change. If claude-pod settles on a different format, the board's writer follows it.
Update 2026-10-27: claude-pod #96 (pod 0.8.0+) reads the line at wave start and on resume, so the form now says to answer here, then Continue, with no chat step. On a fix run or repo row, which `/pod:fix` or no run handles, it says the next `/pod:code` wave reads it.

## 2026-10-22 — a closed hand-back PR still counts as waiting (agent default — override anytime)
Context: a plan's final PR whose hand-back is pending but whose PR was closed (not merged) still reads `you merge` and offers Merge, which then fails with `PR is closed` (sprint merge-actions, P1).
Decision: keep it waiting. A closed final PR is rare and needs the human anyway; the board shows gh's `PR is closed` when Merge is pressed.
Consequences: to change it, make `finalWaitingPr` in `packages/model/src/pipeline.ts` skip a hand-back PR gh reports closed.

## 2026-10-22 — only listed runs show their queue entries (agent default — override anytime)
Context: pending `→ human` entries of a plan that isn't on the runs list (archived or finished) show in no Waiting on you list (sprint queue-and-replies, U2). Examples: chess-web `board-feel` and `post-game-review`; pod-board's own `board-read` entries.
Decision: keep the rule: a listed run shows its own entries, and a fix run or repo row shows entries joined to no plan.
Consequences: those older entries can be answered only in the chat or by editing the queue. To change it, list them on the repo row in `packages/web/src/screens/runs/queue-view.ts`.

## 2026-10-22 — headless resume is allowed for your own use (agent default — override anytime)
Context: the board resumes the orchestrator with `claude -p --resume <session> continue`. Anthropic's support page says "You can still use the Claude Agent SDK, `claude -p`, and third-party apps with your subscription limits", and the legal page allows "an end user … signing in to the unmodified Claude Code binary with their own Claude subscription"; the Consumer Terms forbid scripted access unless Anthropic "explicitly permit[s] it", and steer products built on the Agent SDK to API keys (sources in `.openaflow/workflows/claude-pod/state/research/resume-spike.md`).
Decision: allowed for one person's own tool on their own subscription. The board never uses an API key or `--bare`, and auto-continue is off by default.
Consequences: reread the rules before offering pod-board to anyone else, and when `--bare` becomes the default for `-p` (the headless docs say it will).

## 2026-10-22 — no CI
Context: the GitHub Actions runs (three-OS `verify` plus `secrets` on every PR and every push to `pod-staging`) went over the account's Actions limit.
Decision: remove `.github/workflows/pod-ci.yml` and disable the `pod-ci` workflow on GitHub. `## CI` in `codebase-structure.md` is `none`.
Consequences: nothing checks PRs on a clean machine or scans for secrets. Run `pnpm verify` locally before merging. Under `/pod:autopilot`, merges rest on the wave check alone. To bring CI back, restore the file from git history and run `gh workflow enable pod-ci`.

## 2026-10-22 — public repo, Windows-only CI (replaces "no CI")
Context: "no CI" (above) removed the workflow because of the Actions limit. The human then made the repo public, where standard GitHub runners are free, and is developing for Windows first.
Decision: `pod-ci` runs only `verify` on `windows-latest`. No macOS or Linux run and no secret scan.
Consequences: macOS and Linux breakage (such as temp-path differences) and committed secrets are no longer caught by CI, and the repo is public. Add `ubuntu-latest`/`macos-latest` back to the matrix before shipping to those systems; restoring the `secrets` job from git history is cheap.

## 2026-10-23 — no size cap on transcripts
Context: the security review asked for a byte cap on transcript reads (`transcript-files.ts`), since a huge file can use a lot of memory. On this machine agent transcripts reach 25 MB and sessions 136 MB.
Decision: no size cap on transcripts. A hard cap would hide real agents or show the wrong state for them.
Consequences: a read takes about 2–3× the file's size in memory for a moment; the parsed run is cached after, keyed by size and mtime. Switch to a line-by-line reader only if the board gets slow or heavy.

## 2026-10-23 — continue on answered queue entries
Context: claude-pod #96 makes pod read ` **Answer (human):**` lines at each wave start and on resume. A run stopped at a halt or a decision gate doesn't resume by itself, so answering on the board left it waiting with no reply offered.
Decision: once at least one pending `PENDING` or `BLOCKED` entry of a plan routed `→ human` has an answer, no pending `BLOCKED` of it routed `→ human` is unanswered, and no agent runs, the board offers `continue` with signal `answered`, and it is sendable: the Continue button and auto-continue may send it. Your answer is the same consent as a merge. Only an unanswered `BLOCKED` holds it back: a `BLOCKED` halts pod, while a `PENDING` only defers and pod uses the value in use, and a repo's queue keeps many open `PENDING → human` entries (this one had 32), so waiting for all of them would almost never fire. Any other reply wins over it, and its key is a hash of the answered lines, so auto-continue sends once per set of answers.
Consequences: a toggled run resumes on its own once you answer; pod may stop again if a `BLOCKED` cause is still there, and that new entry is a new stop. Fix runs get none (no entry joins them). Auto-continue sends each `answered` key at most once per toggle, so a pod that never rewrites the Resolution isn't sent the same answers at every stop.

## 2026-10-26 — answer only entries routed to you
Context: the board showed Answer on every pending `BLOCKED`, including ones between agents (`engineer → orchestrator`). An answer there was saved but did nothing: `continue` counts only `→ human` entries, and the agents resolve their own entries or write a new one `→ human`.
Decision: Answer shows only on entries routed `→ human`, and the answer route refuses the rest. A `BLOCKED` between agents is still listed in Waiting on you, without the button.
Consequences: to step into an agent-to-agent block, use the chat, or edit the queue by hand.

## 2026-10-26 — autopilot runs show their wave PRs as autopilot's (agent default — override anytime)
Context: under `/pod:autopilot`, pod merges each wave PR itself once it clears the policy's bar, and halts when it doesn't. The board read every handed-back wave as `PR #N · you merge` with a Merge button, so on pod-trial's run, halted at gate 3 because PR #9 had no passing CI, it invited the human to merge past the CI gate. It also showed a `Go · not recorded yet` step that autopilot never records.
Decision: a plan whose active sprint doc (the plan doc while no sprint doc is active) has a line starting `<!-- autopilot-run` is an autopilot run; only its presence counts. Not halted, its waiting wave PR reads `PR #N · autopilot merges` (live, no Merge, not waiting on you, run `running`), and the run gets no `wave-waiting`, `wave-merged`, `sprint-done`, or `not-started` reply, so auto-continue never sends `continue` between its waves. Stopped (a pending `BLOCKED` from the orchestrator, or a pending `PENDING · orchestrator → human` whose entry starts with its gate, `gate 1`–`gate 7` or one of the policy's gate names, any case, maybe in bold or after `Autopilot`: gates 5–7 halt with PENDING, pod has filed gate 3 that way too, gate 6 withholds a mergeable PR for the human, and every halt names its gate first; the orchestrator's other PENDING notes to the human, such as `now: …`, `someday: …`, an agent default, or a note that names a gate mid-sentence, don't count), the step reads `PR #N · autopilot stopped` with Merge (the human's merge at gate 6, an override at gate 3; the confirm shows the checks), and only `answered` moves it on. The run state still reads `blocked` only for a BLOCKED; a PENDING stop reads `needs-you`. No Go step. `/pod:code` runs are unchanged; the final-PR replies stay for both.
Consequences: a `/pod:code` resume of a run autopilot started reads as autopilot until the marker leaves the sprint doc, so its wave PRs show no Merge until a halt; merge those on GitHub, or delete the marker line.

## 2026-10-26 — slice times skip idle gaps over 15 minutes (agent default — override anytime)
Context: slice, wave, and fix-run minutes ran from the first record to the last, so pod-trial's F1 read 1195 min: the PC slept for two gaps of 180 and 997 minutes between about 17 minutes of work.
Decision: a gap over 15 minutes between two records is idle and doesn't count. A foreground tool call runs at most 10 minutes (the Bash tool's limit), and one that runs to it writes its result about 10.02 minutes after the call, so 15 minutes leaves headroom over that and Claude Code's 600 s stall watchdog; a laptop asleep leaves gaps of hours. A gap that ends in the result of the tool call the agent was waiting on counts up to 30 minutes. Agents' spans join as one stream: overlapping engineers count once, and the gap from one agent's last record to the next one's first counts only within 15 minutes. A live agent's time runs to now only while its last record is within 15 minutes. Tokens are unchanged.
Consequences: a wait over 15 minutes that doesn't end in a tool result (a background task's notification), or a tool call over 30 minutes, counts as idle, so times can read low; a laptop that sleeps under 15 minutes counts as work. Times across many agents (two engineers a minute apart) can read a minute higher than the old per-turn sum.

## 2026-10-26 — an autopilot plan's final PR reads `you merge`
Context: pod writes the `autopilot-run` marker only in sprint docs, so once a plan's last sprint is archived the board can't tell it ran on autopilot, and its final PR reads `PR #N · you merge` with Merge. The options were to read the marker from the archived sprint docs, or to ask claude-pod to keep it in the plan doc.
Decision: keep `you merge` on the final PR. It is right at gate 2 (review still failing) and at gate 7 (the staging PR), where the human merges; it is wrong only while autopilot is about to merge a final PR that passed review.
Consequences: in that window, Merge on the board races autopilot to the same merge. Revisit if pod writes the marker in the plan doc.

## 2026-10-28 — states are dots plus words; the ink tokens go
_Replaced in part on 2026-12-19: the palette is stock shadcn `neutral`, and `tokens.test.ts` is gone. See the 2026-12-19 entry below._

Context: the calm-dashboard plan's Look (draft `.openaflow/workflows/claude-pod/state/design-drafts/calm-dashboard-look-3.html`) replaces the board-read look: black and white, Geist fonts, no colored card edges or fills, dark first (sprint calm-screen, slice L1).
Decision: every state is a dot in its status color plus a word in `--fg` or `--muted`; status colors and `--faint` are never a text color (`tokens.test.ts` checks every CSS file under `packages/web/src`). This makes the 2026-10-19 "light chip text: darker ink tokens" decision obsolete. Nothing stored for the theme reads as Dark.
Consequences: an error or a merge reason is plain text with a colored dot before it. The `--*-ink` and `--*-soft` tokens, and the other board-read names, are gone; screens use only the new tokens.

## 2026-10-28 — app manifest colors follow the Dark default

The installed app's `manifest.webmanifest` uses `#000000` for `background_color` and `theme_color`, matching the new Dark default (plan `calm-dashboard`), so no white splash or browser bar shows before a dark page. `pwa.test.ts` checks them against the dark `--bg`. Chosen by the human at gate 1 of the calm-screen sprint. Superseded 2026-11-05: the manifest is removed.

## 2026-10-28 — Next step card wording (agent default — override anytime)

Plan `calm-dashboard`. Answer items: the title is the entry body cut to 80 characters; the detail is "The run is stopped until you answer." (`BLOCKED`) or "pod goes on with the value in use until you answer." (`PENDING`). PR items: `Merge PR #N` with "Wave W of <sprint> is handed back to you.", "The plan's final PR is reviewed and waits for you." or "The fix PR is reviewed and waits for you." Reply items: `Send <word>` with the reply row's reason. Change it in `packages/web/src/screens/runs/next-step.ts`.

## 2026-10-28 — an autopilot halt and a waiting PR on the Next step card (agent default — override anytime)

Plan `calm-dashboard`. A `BLOCKED` autopilot halt takes the card. A `PENDING` gate stop (for example gate 6, a PR held back for you to merge) lets the PR take the card, and the halt is listed in the Waiting tab. Pinned by `next-step.test.ts › autopilot`.

## 2026-10-28 — the no-session note sits behind "Run it yourself" (agent default — override anytime)

Plan `calm-dashboard`. On a reply, the card shows only `Copy continue` (or Continue / Go) and `Run it yourself`; the "No pod session found for this run…" note sits behind `Run it yourself` with the session line and the `cd` / `claude --resume` commands. Change it in `packages/web/src/screens/runs/ReplyPanel.tsx`.

## 2026-10-28 — folder picker Add with a partly typed name (agent default — override anytime)

Plan `calm-dashboard`. Add posts a folder only when the typed text ends in a separator, or its last part is a listed folder's whole name (any case); otherwise Add is disabled, and the footer shows the exact path Add will post. Posting the open folder instead would silently add the parent of what you typed. Change it in `packages/web/src/screens/runs/folder-picker.ts`.

## 2026-10-28 — Add repo opens a modal dialog from the sidebar

The human asked for the old full-height sidebar back, with Add repo at its bottom opening the folder picker in a dialog. That dialog is the one exception to the calm-dashboard Look's "controls open in place, never a modal" rule. The ⋯ menu sits at the right end of the run header (fix PR https://github.com/iamphduc/pod-board/pull/56).

## 2026-11-01 — urgent items from other runs show as a banner (reverses calm-dashboard)

Plan `next-step-across-runs`. The human picked placement B, a banner above the run: "If it's urgent, I think the B should be the right way to show for user." This reverses calm-dashboard's "Turned down: a card across all runs": the item shows as one line at the top of screen 1's main column, not as a card, and it only navigates (`Open run`); the selected run's Next step card keeps the one primary button. Default rules, agent defaults (override anytime): only each run's card counts; rank `blocked` > `merge` > `reply` > `pending` (kinds `now`, `decision`, `before` only) > `nothing`; it shows only when strictly higher than the selected card's tier; ties go to the oldest entry date in `blocked` and `pending` (undated last), then to the earlier run in the sidebar; `+N more` counts the other outranking items, a shared entry once. Pinned by `packages/web/src/screens/runs/elsewhere.test.ts`.

## 2026-11-01 — urgent banner hides the repo on phones (agent default — override anytime)

Plan `next-step-across-runs`. At 480 px and below the banner shows `· <run name>` without `· <repo>`, as the look draft's 375 px shot does. To show the repo there too, drop the `.urgent-at { display: none }` rule in `packages/web/src/screens/runs/urgent-banner.css`.

## 2026-11-01 — urgent banner `+N more` counts distinct items (agent default — override anytime)

Plan `next-step-across-runs`. Two runs of one repo that share one unjoined queue entry count once in `+N more`, even when another run wins. Counting runs instead is a one-line change in `packages/web/src/screens/runs/elsewhere.ts`.

## 2026-11-01 — a selected someday card still ranks as pending (agent default — override anytime)

Plan `next-step-across-runs`. When the selected run's Next step card is a pending `someday` or `other` entry, it ranks as `pending`, so another run's pending `decision` raises no banner; only blocked, merge and reply do. The other reading treats such a card as "Nothing to do".

## 2026-11-01 — urgent banner cuts the title first on mid-width screens (agent default — override anytime)

Plan `next-step-across-runs`. From 800 to 1024 px the title ends in an ellipsis while `· <repo> · <name> +N more` stays whole (up to half the line), as the Look says ("the title gives way first").

## 2026-11-01 — urgent banner tinted by status (human reversed "no coloured fill or border" for the banner only)

Plan `next-step-across-runs`, reversing its Look's "Rules out: a colored fill or colored border". The human on the plain banner: "I feel that it's too subtle and also the open run button in nested inside, I think we should use the text button", then, of [draft 2](design-drafts/next-step-across-runs-look-2.html), "B looks good to me". The fill is `color-mix(in srgb, <tone> 10%, var(--bg))` and the border `color-mix(in srgb, <tone> 50%, transparent)`, with the tone `--blocked`, `--needs-you` or `--ready`; any other status keeps the plain box. The status word takes the tone, with `--fg` mixed in to reach 4.5:1 (tone 95 % blocked, 90 % needs you, 85 % ready), the title is weight 500, and "Open run" is a text button (`btn sm quiet trail`) in `--fg`. Turned down: A (no change), C (half the tint) and D (a left edge). Every other card keeps the calm-dashboard rule of no coloured fill.

## 2026-11-01 — urgent banner stacks other items and shows the count as a pill

Plan `next-step-across-runs`. The human on the muted `+1 more`: "the plus one is too subtle to notice". Of [draft 3](design-drafts/next-step-across-runs-look-3.html): "I think we should go with A". Of [draft 4](design-drafts/next-step-across-runs-look-4.html): "4 looks good to me, but we have to handle the narrow width carefully. Yes, keep counting everything". So: with `more` ≥ 1, one or two layers (never more) sit behind the banner, stepped 8 px down and right, in the top card's tone. `+N more` is a pill right before "Open run". It keeps its meaning: every other outranking item, not only the same tier (human's confirmation). Turned down: layers in each item's own status colour (draft 3 B, it needs more data from the picker), layers straight down (draft 3 C), stronger text (draft 4 option 2), and a pill inside the text (draft 4 option 3).

The narrow layout follows the banner's own width through a container query on `.urgent-slot`, not the 480 px viewport rule. Each width is measured with a long title and a long run name, so the title keeps about 20 characters on one line. With a count: the repo hides at a column of 760 px or less, and the banner stacks at 620 px or less. With no count, the banner keeps today's one line and repo, and stacks only at 520 px or less. At a 521 px column, the title shows 19 characters for `Blocked` and 18 for `Needs you`; a 528 px column (viewport 1024, sidebar 400) stays on one line.

## 2026-11-02 — ship as an Electron app for friends first, under MIT

Context: the board had one user on one machine and ran only with `pnpm dev`, and the repo is now public. [Research](research/windows-desktop-app.md) compared wrappers for a backend that must stay Node.
Decision: the human's words: "I will let my friends do this first and then go public later. Seems like electron is a better candidate." The order is Windows, then Linux, then Mac. The licence is MIT. Plan [`windows-app`](plans/windows-app.md) holds the rest.
Consequences: this reverses "the board has one user on one machine" (2026-10-21) and `app-shell.md`'s "not Tauri or Electron". There is still no npm package: friends get an installer from GitHub Releases. Friends' builds are unsigned; signing comes before a public launch.

## 2026-11-03 — Recheck and the Board's gh field (agent default — override anytime)
After a Recheck finds `gh`, the Board's `gh` field can stay `missing` for up to 30 s, until the next tick. Value in use: accept the delay.

## 2026-11-03 — toast after you answer a plan's BLOCKED (agent default — override anytime)
Answering a plan's `BLOCKED` raises its `Send continue` reply at once, so the tray dot stays on and a toast follows, as the page's card does. Value in use: keep the toast.

## 2026-11-03 — pod in the setup check (agent default — override anytime)
The setup check looks for `git`, `gh`, and `claude`. The install note and the no-runs states name pod and its install step. Value in use: no setup row for pod.

## 2026-11-04 — Start at login leaves the tray menu (human decision)
Context: the tray menu held Open, Start at login, and Quit, and the human's install test found its labels looked misaligned.
Decision: the human's decision: the tray menu is Open and Quit. Start at login has no point in the tray, and it belongs on a settings page. That page comes later, and isn't part of this change.
Consequences: until that page exists, nothing in the app turns the login item on or off. `createLoginItem` stays for the page. A login item from an earlier version still starts the app in the tray, and only Windows' startup settings or an uninstall removes it.

## 2026-11-05 — A merged fix run stays listed until cleanup (human decision)
Context: a merged fix run left the list once no agent had written in 30 minutes, and then 30 minutes after the merge. A human who merged late, or came back late, lost the card, Continue, and the cleanup. A claim that remains after a merge means cleanup hasn't run.
Decision: the human's decision: a merged fix run stays on the list, with its card, Continue, and toast item, for as long as its claim exists, however long ago the merge was. Cleanup freeing the claim is what ends it. Safety rule: auto-continue sends `continue` only within 30 minutes of the merge, and never with no merge time. The Continue button has no such limit. A sent key never sends again.
Consequences: a run whose session crashed, or whose claim was never freed, stays listed, and the tray dot stays on. The app has no way to remove it: the human deletes the claim file `<os temp>\pod-ports\<port base>` by hand. The cheapest way to add one is a `Forget this run` item in the run's ⋯ menu that deletes that file. It isn't built. Limit: a claimed run keeps Continue while its session is inside the 30-day transcript window. Past it, the run stays listed, its steps read as run with `no transcript`, and it offers Copy with no Continue. A `fix-merged` the toggle already sent raises no toast or dot, unless that send failed to start: see 2026-11-11, a failed send raises its stop.

## 2026-11-05 — The desktop app is the only way users run Open AFlow (human decision)
Context: the page could also be installed from a browser as a PWA, and the README led with `pnpm dev`. The Windows app now exists. The human wrote: "keep the web for you as agent to test and see is brilliant".
Decision: the human's decision: users run the desktop app. The web app (`packages/web`) stays as the desktop app's interface and as the agents' test bench: they run `pnpm dev` against the mock repo, or `pnpm start`, to see and check the UI. The PWA manifest and what only it used are removed.
Consequences: no manifest file, link tag, `apple-touch-icon`, maskable icon, or `.webmanifest` content type. `icon-512.png` stays as the source of the desktop and tray icons, and `icon-192.png` as the tab icon. `/sw.js` still answers 404. The README presents the installer and keeps `pnpm dev` and `pnpm start` under Development. The 2026-10-28 manifest-colors decision no longer applies.

## 2026-11-05 — The app is Open AFlow (human decision)
Context: the repo moved from `iamphduc/pod-board` to `alvionlabs/open-aflow`. No release exists yet, so no installed copy needs a migration.
Decision: the human's decision: users see the name Open AFlow. The window, the page `<title>`, the sidebar, the tray, toasts, the Start menu, the installer, and Installed apps say Open AFlow. The exe is `Open AFlow.exe`, the installer `open-aflow-setup-<version>.exe`, the app ID `com.alvionlabs.openaflow`, and the packaged name `open-aflow`, which sets the install folder `%LOCALAPPDATA%\Programs\open-aflow` and the updater cache `%LOCALAPPDATA%\open-aflow-updater`. The shell data folder follows `app.setName` to `%APPDATA%\Open AFlow`. The update feed is the releases of `alvionlabs/open-aflow`. Agent default under this decision (override anytime): the packaged name `open-aflow`, rather than `open-aflow-desktop`; the human asked only for a matching install folder name.
Consequences: the internal names first stayed `pod-board`. The 2026-11-05 decision "No pod-board name inside the app" below renames them. Pod's own `pod-ports` folder and `/pod:*` commands keep their names. The installer doesn't clean up the old names, because no release used them. Older `pod-docs` history, reports, and sprint docs keep the old name.

## 2026-11-05 — No pod-board name inside the app (human decision)
Context: PR #91 renamed what users see. The packages, env vars, config folder, log prefixes, browser keys, toast scheme, token header and meta, proof lock file, and temp folder prefixes still said `pod-board`. No release exists yet.
Decision: the human's decision: "no more pod-board". The packages are `@open-aflow/*` (the root package `open-aflow`), the env vars `OPEN_AFLOW_*` with no fallback to the old names, the log prefixes `open-aflow:` and `open-aflow desktop:`, the fork messages `open-aflow:ready` and `open-aflow:stop`, the browser keys `open-aflow-theme`, `open-aflow-tab`, and `open-aflow-sidebar-width` (moved once from the old keys), the toast scheme `open-aflow-toast:`, the header `X-Open-AFlow-Token`, and the meta `open-aflow-token`. On its first start, the server copies the old config folder to the new one, without `auto-continue-owner.json`, and keeps the old folder as a backup. It copies only when the new folder doesn't exist and `OPEN_AFLOW_CONFIG_DIR` is unset. `brand.test.ts` fails if the old name comes back in shipped code, build files, or current docs. Agent default under this decision (override anytime): the config folder is `open-aflow-server`, not `open-aflow` as the human asked, because NSIS's `--delete-app-data` removes `%APPDATA%\open-aflow` (the packaged name) and `%APPDATA%\Open AFlow` (the product name). The other way out is a new packaged name, which moves the install folder.
Consequences: the server's config folder is `%APPDATA%\open-aflow-server`, `~/Library/Application Support/open-aflow-server`, or `$XDG_CONFIG_HOME/open-aflow-server`. Pod's own names stay: `pod-docs/`, `pod-ports`, `/pod:*`, `pod docs: 2`, and `iamphduc/claude-pod`. History stays: pod-docs reports, sprints, plans, research, design drafts, the handoff queue, older decisions, History rows, old PR links, and fixtures copied from real repos.

## 2026-11-09 — The GitHub repo is alvionlabs/openaflow (human decision)
Context: the local folder moved to `openaflow`. The GitHub repo was `alvionlabs/open-aflow`. No release or tag exists yet, so no installed copy reads the update feed.
Decision: the human renamed the repo to `alvionlabs/openaflow`. The update feed and the release links use the new name.
Consequences: only the repo name changes. The product names stay `open-aflow`: the packages `@open-aflow/*`, the env vars `OPEN_AFLOW_*`, the config folder `open-aflow-server`, the browser keys, the token header, and the installer and updater file names. GitHub redirects the old URL; never create a new repo named `open-aflow`, or the redirect stops.

## 2026-11-09 — The app is OpenAFlow, inside and out (human decision)
Context: the GitHub repo is `alvionlabs/openaflow`. The app still said Open AFlow, and its internal names were `open-aflow`. No release or tag exists yet, so only the human's machine has data under the old names.
Decision: the human's decision: the name is OpenAFlow, with no space, and every internal name follows it. The window, the exe `OpenAFlow.exe`, the Start menu, and Installed apps say OpenAFlow. The packages are `@openaflow/*`, the env vars `OPENAFLOW_*`, the config folder `openaflow-server`, the token header `X-OpenAFlow-Token`, the installer `openaflow-setup-<version>.exe`, and the browser keys `openaflow-*`. This replaces the names in the 2026-11-05 decisions and in the 2026-11-09 repo rename.
Consequences: no code moves the `open-aflow` data: the human's config folder was copied by hand, and the theme, tab, and sidebar width start fresh. The one-time copy from `pod-board` stays. `brand.test.ts` flags both old names in current files. The human's installed copy keeps the old name until it is uninstalled.

## 2026-11-11 — OpenAFlow hosts terminals that run claude (human decision, not in force until planned)
Context: the app is unusable without the pod plugin. Research: [terminal-host.md](research/terminal-host.md).
Decision: OpenAFlow wraps a terminal. It controls the terminal, not Claude Code. A plugin still drives the workflow. OpenAFlow creates its own `.openaflow/` folder in a repo; claude-pod is its default template for now. The terminal host follows VS Code's design.
Consequences: a spike comes first. Everything else in the research doc is a proposal until a plan takes it.

## 2026-11-11 — Quit confirms and ends running sessions (human decision, not in force until planned)
Context: with a terminal host, a session can outlive the app or end with it.
Decision: quitting the app shows a confirm dialog that ends the running sessions. Sessions are not left running in the background, because they use RAM and make the app hard to predict.
Consequences: reverses "a quit never ends a resumed `claude`".

## 2026-11-11 — Resume is a button, never automatic (human decision, not in force until planned)
Context: after a quit, a crash, or a reboot, the hosted sessions are gone.
Decision: show a **Resume** button on each stopped run. Never resume on its own.
Consequences: none yet.

## 2026-11-11 — The terminal is a tab; the Workflow view stays (human decision, not in force until planned)
Context: with a terminal host, the run list could list terminals, sessions, or plans.
Decision: keep the UI as it is. A row is still a run. The run view with nodes and arrows is called **Workflow**, the screen to sit and watch. The terminal is a new tab in the run view, shown when the user wants to see it.
Consequences: terminals attach to a run; they are not rows. A terminal that starts before its plan exists needs a home (proposal in the research doc).

## 2026-11-11 — Outside runs are watch-only (human decision, not in force until planned)

_Partly replaced on 2026-11-23: runs in your own terminal use claude-pod and write `pod-docs/`; the bundled workflow is never installed outside the app. See the 2026-11-23 entry._

Context: a run can start in the app's terminal or in the user's own terminal. Both use OpenAFlow's plugin, so both write `.openaflow/`.
Decision: runs started in the app get everything: Workflow, the Terminal tab, Continue, and auto-continue. Runs started in the user's own terminal are watch-only: Workflow, merge, and answer, with no Terminal tab, no Continue, and no auto-continue. Reading state never depends on whether a run is hosted.
Consequences: the old `claude -p --resume` runner is not needed. For outside runs to write `.openaflow/`, the plugin must also be installable outside the app, not only loaded with `--plugin-dir`.

## 2026-11-11 — `.openaflow/` is committed (human decision, not in force until planned)
Context: the folder can be committed, ignored, or partly ignored.
Decision: `.openaflow/` is committed, as `pod-docs/` is today.
Consequences: engineers in worktrees read the docs from their checkout, and doc changes go through PRs. Options not chosen are in the research doc under "Options considered".

## 2026-11-11 — Auto-continue waits 30 s after your typing, as a setting (human decision, not in force until planned)
Context: an automatic `continue` typed into a hosted terminal can mix with the user's own typing.
Decision: after the user types in a run's terminal, auto-continue waits before it may type. The default is 30 s, and the user can change it in a setting.
Consequences: this adds to the other send checks (toggle on, 60 s idle session, empty prompt, live terminal).

## 2026-11-11 — Scrollback is 5,000 lines per terminal, as a setting (human decision, not in force until planned)
Context: the pty host keeps each terminal's output in memory for replay and for the last screen next to Resume.
Decision: 5,000 lines per terminal by default; the user can change it in a setting.
Consequences: the spike measures the memory of one terminal at 5,000 lines.

## 2026-11-11 — Follow VS Code for the terminal link and terminal tests (human decision, not in force until planned)
Context: the window must reach the pty host, and agents must be able to test the Terminal tab. VS Code tests its terminal against the real Electron app. Research: [vscode-terminal.md](research/vscode-terminal.md).
Decision: the window talks to the pty host through `MessagePort` only, with no WebSocket. Terminal checks run against the real Electron app with Playwright `_electron` and a test hook that reads and writes the terminal as text. The browser build stays for the rest of the UI, with no Terminal tab.
Consequences: terminal checks need a display (`xvfb` on Linux), so the smoke recipe gains a step for terminal slices.

## 2026-11-11 — The terminal-host spike runs on Linux only, for now (human decision)
Context: the spike's pass bar asked for Linux and Windows 11. The spike ran on Linux. Windows needed a CI workflow or a run on a Windows machine. Results: [terminal-host-spike.md](research/terminal-host-spike.md).
Decision: run the spike on Linux only for now. No CI workflow, and no Windows run.
Consequences: the spike counts as done on Linux. Windows (ConPTY, Job Objects, packaging) stays untested; a plan that ships the terminal host on Windows must test it first.

## 2026-11-11 — Terminal host: node-pty is upstream 1.2.0-beta.18, pinned (human decision, not in force until planned)
Context: node-pty 1.1.0 has no Linux prebuilt binary; upstream 1.2.0-beta.18 has one. Research: [terminal-host-spike.md](research/terminal-host-spike.md).
Decision: use upstream `node-pty@1.2.0-beta.18`, pinned. The first slice proves it in Electron 45. If it fails, use `@lydell/node-pty`. Move to 1.2.0 stable when it ships.
Consequences: `allowBuilds` needs an entry for it.

## 2026-11-11 — Automatic input: draft rule, two idle rules, one checked send path (human decision, not in force until planned)
Context: in the spike, a send after the typing wait submitted a half-typed draft. A wrong automatic send can drift the whole workflow.
Decision: a draft (input with no Enter after the newest submit) blocks every automatic send until the next submit. Idle needs both the 60 s transcript rule and the hook rule. All app-written input goes through one send path that logs each attempt and checks the next `UserPromptSubmit` prompt; on a mismatch, auto-continue turns off for that run and the app alerts you. Manual **Continue** skips only the typing wait, and when blocked shows why and offers **Open terminal**. Every automatic input is listed with its gate and tests in [automatic-input.md](research/automatic-input.md).
Consequences: a PR that adds or changes an automatic input updates `automatic-input.md` and its tests. Gaps to test before shipping: question dialogs, plan approvals, the trust prompt, subagents after `Stop`.

## 2026-11-11 — Run wrapper and stop command are text settings (human decision, not in force until planned)
Context: a child that clears its env survives quit unless the run is in a systemd scope.
Decision: two text settings, stored in the app's config folder only. Defaults on Linux: `systemd-run --user --scope --quiet --unit=openaflow-run-{runId}.scope` and `systemctl --user stop openaflow-run-{runId}.scope`. Placeholders `{runId}` and `{unit}`, a full-command preview, and **Reset to default**. No shell: the app splits the arguments. The default wrapper falls back silently (logged) when it can't start; a changed wrapper that fails stops the run with an error and **Open settings**. Shown on Linux and macOS (default on Linux only); hidden on Windows, which uses a Job Object. Changes apply to new runs.
Consequences: the app's own tree, marker, and signal steps always run after the stop command.

## 2026-11-11 — Quit ends runs with SIGHUP, SIGTERM, SIGKILL (human decision, not in force until planned)
Context: real `claude` ended on SIGHUP in about 1 s; on SIGTERM it once ran past 3 s.
Decision: all runs end in parallel: SIGHUP, up to 3 s, SIGTERM, up to 3 s, SIGKILL. The app shows "Ending N runs…".
Consequences: a quit with live runs takes at most about 6 s after you confirm.

## 2026-11-11 — Keep the browser build and the pod-docs/ fallback (human decision, not in force until planned)
Context: both were open in [terminal-host.md](research/terminal-host.md).
Decision: keep the browser build as the agents' test bench for the non-terminal UI, with no Terminal tab. Keep reading `pod-docs/`, watch-only, until OpenAFlow develops itself with its own plugin; then remove it in its own plan.
Consequences: `CLAUDE.md` and the smoke recipe stay as they are.

## 2026-11-11 — A failed send raises its stop, on any run (human decision)
Context: queue entry 172. The toggle saves a stop's key before the send starts, so a send that failed to start raised no toast or dot, and the board never retries that key. The run waited, and nothing told the human.
Decision: the human's decision: the toggle keeps `lastFailed` beside `lastKey`. A send of that stop that fails to start, by the check or by a press, sets it. A send that starts clears it. While it is set, the stop is an item, on plan runs and fix runs alike.
Consequences: the item has its own key, `failed:<key>`, so the first failure of a stop sends a toast. A failed `answered` send leaves the toggle's `answeredKeys`, so the board may send it later. A send that starts and then stalls still has only its card. If the save of the mark fails, the stop stays quiet, as before.

## 2026-11-11 — A repo's first Board sends no toast (human decision)
Context: queue entry 150. About 15 toasts arrived at once when repos were added, because only the app's first Board was the toast baseline. Each added repo came on its own Board with up to 3 items, so the summary rule never applied.
Decision: the human's decision: a repo's first readable Board is its own baseline, and adding a repo sends no toast. A repo that leaves the Board and comes back is a fresh add. A repo whose id changes reads as a new repo, so its open items stay quiet.
Consequences: the tray dot and the run cards still show a new repo's items. A real new item that arrives while a repo is off the Board sends no toast when it comes back. A read error isn't a leave, because the Board still lists the repo.

## 2026-11-12 — /pod:task runs are one-off runs, as fix runs are
Context: pod 0.10 renamed `/pod:fix` to `/pod:task`. Its claim and branch are `task-<slug>`, and its reviewer gets `kind: task`. OpenAFlow knew only `fix-<slug>` and `kind: fix`, so a `/pod:task` run showed nothing. This extends the 2026-10-20 "fix runs on the board" decision.
Decision: a claim `task-<slug>` that names no plan is a one-off run, with the same rules as a `fix-<slug>` run, and a `task` tag. A reviewer of `kind: task` or `kind: fix` joins either kind of run, and is never a plan's agent. An engineer's `branch name` field comes before a `branch` field.
Consequences: old `fix-<slug>` runs work as before. Reply keys stay `fix-merged:<pr>`, so saved auto-continue keys don't send again. A `Branch:` sentence in a reviewer's task text can still set its branch; the reviewer still joins its run by its PR number.

## 2026-11-13 — No release before the terminal host (human decision)
Context: the `ui-rework` plan was to ship before v0.1.0. The human: "Without terminal host, this app is just a monitor tool. People still have to run Claude Code and run this app at the same time, which I won't even want to use. The goal is to have people use this app only and still manage everything else."
Decision: v0.1.0 waits for plans [`terminal-host`](plans/terminal-host.md) and `openaflow-plugin`. `automatic-input` may follow the release.
Options not chosen: release v0.1.0 after `ui-rework` on today's runner (rejected: the app is only a monitor then); wait for all three plans (rejected: automatic input has the most untested gaps and is not needed to use the app only).
Consequences: this replaces "before v0.1.0" in the `ui-rework` plan. The first-release hand-offs in the queue wait too.

## 2026-11-13 — The terminal host is three plans in a row (human decision)
Context: the terminal host is more than 4 sprints, and pod reviews a plan's code once, at its end.
Decision: [`terminal-host`](plans/terminal-host.md) (pty host, Terminal tab, session life, settings), then `openaflow-plugin` (`.openaflow/` and the bundled plugin), then `automatic-input` (send path and auto-continue through the pty).
Options not chosen: one plan for all of it (rejected: over the sprint cap, and one review for too much code).
Consequences: until `automatic-input`, the app types nothing into a hosted session; Continue on a hosted run opens the Terminal tab.

## 2026-11-13 — Keep node-pty after the Windows test (human decision)
Context: on Windows, the human's test of node-pty went well; the agents there suggested another library. The name was not recorded.
Decision: keep upstream `node-pty@1.2.0-beta.18` (the 2026-11-11 decision). Fix problems if they show.
Options not chosen: a node-pty fork with prebuilds for older Electron (`@homebridge/node-pty-prebuilt-multiarch`, `@karinjs/node-pty`), or `zigpty` (Zig, node-pty-compatible API, very new). Rejected: node-pty runs VS Code's terminal on all three systems, and none of these has that track record. `@lydell/node-pty` stays the fallback.
Consequences: `host-core` proves node-pty on Windows, packaged, before anything builds on it.

## 2026-11-13 — New session picks a pod skill from a dropdown (human decision)
Context: the draft had you type `/pod:plan` in a new terminal. The human: "I'd like to have a dropdown to choose which pod skill to use rather than typing pod:plan."
Decision: New session has a "Start with" dropdown (`/pod:plan`, `/pod:ship`, `/pod:task`, `/pod:research`, `/pod:idea`, Plain session) and one text field. The app passes the skill and text to `claude` as its start argument.
Options not chosen: type the command in the terminal (rejected by the human); write the command into the pty after start (rejected: that is automatic input, with all its gates).
Consequences: unproved that the start argument runs the skill; `host-core` checks it, and the fallback is to type it yourself. The skill list lives in one module so `openaflow-plugin` can change the prefix.

## 2026-11-13 — The auto tag in two-column sidebar cards (agent default — override anytime)
Context: in a two-column sidebar card (sidebar 324 px or wider, or stacked at 375 px), `DESIGN.md` keeps the 88 px status column for the status only, so the `auto` tag can't sit after the status as the ui-rework pick drew. As built: `.openaflow/workflows/claude-pod/state/design-drafts/ui-rework-auto-tag-two-column.png`.
Decision: keep it under the status, inside the status column. In the default 260 px sidebar it sits right after the status.
Options not chosen: widen the status column (every card's rail moves); put the tag after the title (it leaves the status it describes).

## 2026-11-13 — Forget on a run whose PR waits on your merge (agent default — override anytime)
Context: review round 1 of PR #108 found that Forget this run shows on any claim-only run that isn't running, including a `/pod:task` run whose PR waits on your merge. Forget then takes the run and its waiting PR off the board, and frees a port base a live session may still hold.
Decision: keep Forget there. The modal names the run and asks first.
Options not chosen: hide Forget while a run has a waiting PR (safer, but a stuck run with a stale PR could then never be forgotten from the app).

## 2026-11-13 — Add repo: Browse… beside the field, path errors under it (human decision)
Context: on Linux, the H2/H3 modal felt wrong: `Choose folder…` on its own row read as a second field, and a path error showed twice (a red field and a red box). The human picked from `.openaflow/workflows/claude-pod/state/design-drafts/add-repo-error-choices.html`: "1 b, 2 b", and asked for less tight spacing than 2 b drew.
Decision: `Browse…` (the folder icon) sits at the right of the path field, on its row, in the desktop app only. A path error ("already added", "not a folder") shows as red text with the alert icon under the field, with no box. A system error (try again, reload, the folder dialog failed) stays in the shared alert box above the actions; Remove repo and Forget keep the box. The modal spaces its groups 16 px apart and the actions 24 px below (the draft: 8 px and 20 px).
Options not chosen: `Choose folder…` on its own row under the field (1 a, read as a second field); a folder icon inside the field (1 c, no label, easy to miss); every error in the red box (2 a, a path error shows twice).
Consequences: the inline error text is `--danger`, not `--blocked`, because `tokens.test.ts` keeps status colours off text; in dark the two are the same red.

## 2026-11-14 — Add repo: the modal opens first, and Browse… fills the field (human decision)
Context: on Linux, the desktop app's `Add repo` opened the system folder dialog at once. Cancel there closed everything, and the path field showed only after an error. The human expected an Add repo modal first, where they can type the path or browse for it. GitHub Desktop's "Add local repository" works this way: a path field with **Choose…** beside it, then **Add repository**. Users filed bugs against picker-only flows (T3 Code, the Claude desktop app). The human picked "a, fill the field and press Add".
Decision: in the desktop app, `Add repo` opens the same modal as the browser build: an empty path field with focus, `Browse…` beside it, then Cancel and Add. `Browse…` opens the folder dialog. A picked folder fills the field, clears any error, and posts nothing; focus moves to Add. Cancel in the folder dialog leaves the modal as it was, with focus on `Browse…`. A dialog that fails shows its message in the alert box and keeps the modal. After a failed dialog or a refused Add, focus goes to the field (agent default: Add is off while busy, so it loses focus). `DESIGN.md` "Forms and errors" now says: open a form with its field first, and a picker button never submits by itself.
Options not chosen: open the folder dialog at once, as before (no way to type a path, and Cancel closes everything); `Browse…` adds the picked folder at once (b: one press less, but the path is never shown before it posts, and it breaks the form rule).
Consequences: adding a repo by picking takes one more press (Add, or Enter). A dialog failure puts focus in the field, so you can type the path at once.

## 2026-11-14 — Confirm modals: facts as a labelled list under an open Details disclosure (human decision)
Context: on Linux, the Forget modal showed its facts (the worktree, `run <name>`, `port base <n>`) as unlabelled mono lines; the human said they read like plain text. Remove repo showed its folder path the same way. The human picked from `.openaflow/workflows/claude-pod/state/design-drafts/confirm-details-choices.html`: "c but using the text color like b, open by default".
Decision: `ConfirmModal` takes `details: { label, value }[]` and shows them as a `<dl>` under `<details open>` with a `<summary>Details</summary>`. No box and no border. Labels are `--muted` at 13 px; values are `--fg` in `--mono` at 13 px and wrap anywhere, in a two-column grid with 6 px by 16 px gaps. It opens each time the modal opens. Forget lists Run, Port base, and Worktree, in that order; Remove repo lists Folder. The details sit 16 px from the groups around them, and the actions sit 24 px below the last group. `DESIGN.md` "Forms and errors" now has the rule.
Options not chosen: unlabelled mono lines (a, as before: nothing says what each value is); the labelled list in a box (b: the box adds weight to a small modal); option c as drawn, with muted values and closed by default (the facts an undo needs would be hidden, and muted values read as less important).
Consequences: with no details, there is no disclosure. A fold lasts only while the modal stays open.

## 2026-11-14 — Auto-continue sign: an icon on the card, a toggle button in the header (human decision)
Context: on Linux testing, the human found the mono `auto` chip after the status weak, and wanted Auto-continue visible on the main board, not only in the ⋯ menu. Picked over three drawn rounds: `.openaflow/workflows/claude-pod/state/design-drafts/auto-continue-sign-choices.html`, `-2.html`, `-3.html`. This replaces the ui-rework pick 4 b (the `auto` tag after the state) and the 2026-11-13 entry on the tag in two-column cards.
Decision: the sidebar card shows a 16 px blue fast-forward icon in its top-right corner, on the title row, with no word (`Auto-continue on` as its name and tooltip; round 2 1 c, round 3 c). Agent default (reversible): in a two-column card (a sidebar wider than 323 px, or the stacked sidebar at 375 px) the drafts drew no place, so it sits between the name and the status column, and the dots keep one rail. The run header has an `Auto-continue` toggle button just left of the ⋯ (round 2 2 a): pressed with a blue tint and a fast-forward icon when on, plain with a muted pause icon when off. `Open the wave board` moved to the right end of the progress row (round 2 3 a), so the header holds only Auto-continue and ⋯. The human confirmed on 2026-11-14: the switch left the ⋯ menu, so there is one control. "Temporarily keep it like this"; the menu may get more options later.
Consequences on phones: at 375 × 667 the button narrows the title and `Wave board` takes its own line in the progress row, so the Next step card's button sits about 80 px lower and needs a short scroll.
Options not chosen: keep the mono chip (the human found it weak); "Auto" with an icon after the status (the status column holds the status only); after the title (long titles push it down); on the repo line (the recommended option, not picked); a switch inside the button (wider); the loop, struck loop, and bolt icons (loop says "repeat", bolt reads as "power"); the wave board link under the flow, or on the Wave node of the flow (parked as `flow-node-opens-wave-board` on another branch).
Other consequences: the plan's Look ("rules out icon-only signs") no longer holds for this sign. The card's link name still says `auto-continue on`.

## 2026-11-14 — Linux CI jobs beside Windows (agent default — override anytime)

**Context:** plan `terminal-host` makes Linux a real target. The 2026-10-22 entry "public repo, Windows-only CI" runs `verify` on `windows-latest` only, and its Consequences line allows more systems later.

**Decision:** sprint `host-core` adds jobs on `ubuntu-latest` (`pty proof`, a Linux `verify`, and Electron checks under `xvfb`) beside the Windows jobs. This replaces "Windows-only" in the 2026-10-22 entry. Value in use: the jobs run on every PR and on push to `pod-staging`.

**Rejected:** Windows-only CI. Why: nothing would prove the Linux build, and no maintainer machine runs Windows tests for every PR.

## 2026-11-17 — CI once per sprint, not per wave PR (human)

_Partly replaced on 2026-11-22: CI no longer runs on a push to `pod-staging`. See [CI runs on PRs only](#2026-11-22--ci-runs-on-prs-only-not-on-a-push-to-pod-staging-human). Partly replaced again on 2026-12-23: no PR runs CI, so the sprint-end check is gone, and CI runs on `main` after each merge. Wave PRs still run none. See [CI runs on main](#2026-12-23--ci-runs-on-main-after-each-merge-human). Since 2026-12-23, a PR into `main` runs `unit`: see [unit runs on PRs into main](#2026-12-23--unit-runs-on-prs-into-main-human)._

- **Decision:** wave PRs into the plan branch run no CI; they merge on the orchestrator's local wave check (`pnpm verify` and `pnpm test:electron` on Linux). CI (Linux and Windows) runs on PRs into `pod-staging` or `main` and on a push to `pod-staging`. At each sprint end, the orchestrator opens a draft PR from the plan branch into `pod-staging` (`ci: sprint <slug> check`) and closes it when green; a red run halts before the next sprint. In the last sprint, the final plan PR is that check. Engineers no longer open `wip: … CI check` draft PRs.
- **Why:** a wave is a piece of a feature, not a feature: two to five parts built in parallel in one to two hours, often not wired together yet (session-life wave 1 changed nothing a user could see). Only a sprint holds a real part of the feature, so that is the level where a full Linux and Windows CI run tests something the engineers' own tests did not. The per-wave CI and the engineers' draft CI rounds also cost about 10 minutes of waiting per wave; CI minutes are free (public repo), so time is the only cost.
- **Sizes (plan terminal-host):** plan = one feature, 4 sprints, days · sprint = 2–3 waves, about 4–8 h · wave = 2–5 parts, about 1–2 h · part = one engineer, 10–30 min.
- **Rejected:** CI on every PR (slow, and it tests pieces); non-blocking CI per wave (still tests pieces); CI opt-in by a `ci` label on risky waves (one more rule to get right); Windows-only CI per wave (saves runners, not time); a manual `workflow_dispatch` trigger (works only once it is on `main`); CI on every push (wave PRs would run twice); a scheduled nightly run (GitHub schedules only from the default branch).
- **Risk accepted:** a Windows bug shows only at sprint end, mixed with up to three waves of changes. Revisit if that bites.
- **For autopilot:** a wave PR with zero checks meets the "CI passed" criterion by this decision; the sprint-end check and the final plan PR still need passing checks.
- **Full record:** [decisions/ci.md](decisions/ci.md).

## 2026-11-19 — Electron sandbox off on Ubuntu 24.04 AppImages (agent default — override anytime)

- **Value in use:** accept it. electron-builder's AppImage `AppRun` adds `--no-sandbox` by itself when `unshare -Ur true` fails, so on Ubuntu 24.04 the app probably runs with Chromium's sandbox off. `docs/install.md` describes the limit and recommends no workaround.
- **Options:** accept it; or override `AppRun` to refuse the start and ask for an AppArmor profile.
- **From:** queue entries 2026-11-14 (sprint host-core) and 2026-11-15 (slice P1).

## 2026-11-19 — Licence notices for ConPTY and the xterm add-ons (agent default — override anytime)

- **Value in use:** the Windows package's notices carry node-pty's `LICENSE` only, with no line that names `conpty.dll` and `OpenConsole.exe`. `@xterm/headless` and `@xterm/addon-serialize` use the MIT `LICENSE` of github.com/xtermjs/xterm.js as their text.
- **Options:** add a line that names the two ConPTY files; keep as is.
- **From:** queue entries 2026-11-14, sprint host-core, slice N1.

## 2026-11-19 — New session command rules the spec left open (agent default — override anytime)

- **Value in use:** `session-command.ts` allows plain text that starts with `/` (it runs as a slash command), requires absolute `claude` and config paths, and adds the error words `bad skill`, `bad path`, `cmd.exe not found`, and `unsafe claude path`.
- **Options:** keep these rules; refuse a leading `/`; change the words.
- **From:** queue entry 2026-11-15, sprint host-core, slice A1.

## 2026-11-19 — Terminal host state for a late page and after a crash (agent default — override anytime)

- **Value in use:** `onTerminalHost` gives no current state to a page that subscribes late, so the page calls `connectTerminals()` without a wait for `ready`. A crash sends nothing to the page until the restarted host is ready (`restarted`). A host whose node-pty fails to load still uses all 5 restarts.
- **Options:** keep as built; replay the last state to a late page; stop the restarts after a node-pty load failure.
- **From:** queue entry 2026-11-15, sprint host-core, slice S1.

## 2026-11-19 — The real-start proof runs unpackaged only (agent default — override anytime)

- **Value in use:** `real-start` runs on Electron's own binary only. `real-pty-proof` and `real-terminal` cover the packaged app. The scope said all three Electron files run unpackaged, then packaged.
- **Options:** keep as built; make `real-start` also run on the packaged app.
- **From:** queue entry 2026-11-15, sprint host-core, slice E1.

## 2026-11-19 — A hosted session joins a run only through an agent's session ID (agent default — override anytime)

- **Value in use:** a hosted session joins a run only when an agent of that run holds one of the session's IDs. A fresh `/pod:plan` whose plan doc exists before any agent holds that ID keeps its terminal on the repo row, beside the new plan run.
- **Options:** keep as built; also join by other signs, such as the plan doc. Not yet checked against a real `/pod:plan` transcript.
- **From:** queue entry 2026-11-15, sprint terminal-tab.

## 2026-11-19 — Waiting card words for a new session (agent default — override anytime)

- **Value in use:** the waiting card reads "Claude waits for you in the terminal" and "It may ask you to trust this folder or to sign in." The rule (live, no `SessionStart` hook line after 10 s) can't tell the trust prompt from a login screen. `/pod:ship` gets no warning in the Start with list. Resume came later, in session-life.
- **Changed on 2026-12-30:** the title says "may wait", because a slow start gives the same signal. See [a session starts at once](#2026-12-30--a-session-starts-at-once-and-a-silent-one-is-orange-human-with-agent-defaults).
- **Options:** keep these words; use the draft's "Claude asks to trust this folder"; add a warning for `/pod:ship`.
- **From:** queue entry 2026-11-15 (Look), sprint terminal-tab.

## 2026-11-19 — The real-claude test gate refuses home and Claude config folders (agent default — override anytime)

- **Value in use:** the real-claude gate refuses the home folder, any folder inside `~/.claude`, and any folder inside the caller's own `CLAUDE_CONFIG_DIR`. The skip reason prints only when `OPENAFLOW_REAL_CLAUDE` or `OPENAFLOW_REAL_CLAUDE_CONFIG_DIR` is set.
- **Options:** keep as built; allow more folders. The three real proofs have not run yet; the sign-in task in the queue (2026-11-15, terminal-tab) unblocks them.
- **From:** queue entry 2026-11-15, sprint terminal-tab, slice X1.

## 2026-11-19 — Sidebar order and state for repos with hosted sessions (agent default — override anytime)

- **Value in use:** a repo row that holds only a live hosted session has no activity time, so it sorts after every run with activity. A repo that shows an error or `update pod` keeps its one row and state, so a waiting session there never reads `needs-you`.
- **Options:** use the newest session `startedAt` as the row's activity; let a waiting session show `needs-you` on an error repo.
- **From:** queue entry 2026-11-15, sprint terminal-tab, slice M1.

## 2026-11-19 — Start with list popup style and close rule (agent default — override anytime)

- **Value in use:** the Start with list matches the draft (`--bg`, a `--border-strong` frame, 8 px radius), not the app's `.menu` popup, so the app has two popup styles. Tab or a click outside closes the list and keeps the old pick, like Escape.
- **Options:** keep as built; use the `.menu` style; pick the active option on Tab (the ARIA default).
- **From:** queue entry 2026-11-15 (Look), sprint terminal-tab, slice L1.

## 2026-11-19 — Session store rules the contract left open (agent default — override anytime)

- **Value in use:** the five rules in the queue entry, as built: reconcile only the records held when `list` went out; `endedAt` only on `lost` and on an exit; log only a start; a record whose repo left the Board counts toward the cap of 10; a failed `sessions.json` write logs one line and keeps the change in memory.
- **Options:** change any one of the five.
- **From:** queue entry 2026-11-15, sprint terminal-tab, slice S1.

## 2026-11-19 — A start or Resume that times out keeps the record starting (agent default — override anytime)

- **Value in use:** after a New session or a Resume answers 504, its record stays `starting` (contract §3). That repo answers `409 session starting` to each New session until a late answer or the next start's reconcile. The Terminal tab shows the row on "Starting". After a late Resume, the old record stays until you dismiss it, so two rows can resume one conversation.
- **Options:** keep as built; mark a timed-out record failed so the repo can start again; let a late `started` on a record with `resumedFrom` remove the old record.
- **From:** queue entries 2026-11-15, sprint terminal-tab (slice S1) and sprint session-life (slices S3, W2).

## 2026-11-19 — New session error words (agent default — override anytime)

- **Value in use:** the words in `START_ERRORS` (`new-session-flow.ts`), as listed in the queue entry, for example "A session is already starting in this repo". The start card and ⋯ New session are left out on `error` and `update pod` repos.
- **Options:** keep these words; give new ones.
- **From:** queue entry 2026-11-15 (copy), sprint terminal-tab, slice N1.

## 2026-11-19 — Terminal tab words and stop bar look (agent default — override anytime)

- **Value in use:** "The terminal started at HH:MM.", "The terminal has ended.", the `DISMISS_ERRORS` words, a full repo path under the terminal (it wraps at 375 px; the draft shows `~/…`), and a 14 px weight 500 stop word (the draft's is 16 px). Resume came later, in session-life.
- **Options:** keep as built; shorten the path to `~/…`; use the draft's 16 px stop word.
- **From:** queue entry 2026-11-15 (copy and Look), sprint terminal-tab, slice T1.

## 2026-11-19 — Quit and host state rules in session-life (agent default — override anytime)

- **Value in use:** after a confirmed quit, main stops sending `exit` and `lost`, so those sessions read `stopped · app closed` after a restart. A test-hooks build answers `end` with no box. After the server fails for good, a quit ends sessions with no dialog. The quit dialog names sessions from the last server list. The heartbeat banner shows only for `unresponsive`.
- **Options:** change any one of these rules.
- **From:** queue entry 2026-11-15, sprint session-life.

## 2026-11-19 — Windows job helper close wait and start time (agent default — override anytime)

- **Value in use:** the helper's `close` waits at most 2 s (`CLOSE_MS`), then resolves, so a stuck helper can't block a quit. The helper starts at a session's first assign (0.4–1.4 s), so children started before that assign stay outside the job if main crashes first.
- **Options:** another close wait; start the helper before the first session (changes J1's rule).
- **From:** queue entries 2026-11-15, sprint session-life, slices J1 and W3-fix.

## 2026-11-19 — When a window port goes stale (agent default — override anytime)

- **Value in use:** a window port goes stale 30 s after the later of two moments: it went over the 100,000-character limit, and its last message.
- **Options:** keep this reading of §2; count from the moment it went over only.
- **From:** queue entry 2026-11-15, sprint session-life, slice H2.
- **Replaced (2026-12-06, task pty-page-beat):** the page beats on its port, and a port silent for 150 s is dead at any count. No stale rule is left.

## 2026-11-19 — Session ender edge cases on Linux (agent default — override anytime)

- **Value in use:** `systemctl --user stop` exit 5 logs `stop command failed: exit 5` at each quit; a reused pid without `OPENAFLOW_RUN=<id>` gets a marker-only end; a pid that comes after its session ended at pid 0 is ended again, and `endAll` waits for it.
- **Options:** count exit 5 (unit not loaded) as success; change the other two.
- **From:** queue entry 2026-11-15, sprint session-life, slice E1.

## 2026-11-19 — Host banner hidden when the terminal host failed (agent default — override anytime)

- **Value in use:** the host banner hides when the terminal host is `failed` or `starting`. On `failed`, the Terminal tab words the failure.
- **Options:** keep as built; show the banner on `failed` too.
- **From:** queue entry 2026-11-15, sprint session-life, slice W3.

## 2026-11-19 — Quit box on SIGTERM and on a failed box (agent default — override anytime)

- **Value in use:** on Linux, a SIGTERM with a live session opens the quit box and waits for an answer. If the native quit box throws, the quit reads as Cancel and logs `quit question failed, so nothing ends`.
- **Options:** treat SIGTERM like Windows `session-end` (end sessions with no box); let a failed box end the sessions.
- **From:** queue entries 2026-11-15, sprint session-life, slice D2.

## 2026-11-19 — Resume error words (agent default — override anytime)

- **Value in use:** `no session` reads "This session is already gone"; `session is live` reads "This session is already running"; other errors reuse New session's words. The stop bar has one alert box with the error of the button pressed last.
- **Options:** keep these words; give new ones.
- **From:** queue entry 2026-11-15 (copy), sprint session-life, slice W2.

## 2026-11-19 — Settings rules the plan left open (agent default — override anytime)

- **Value in use:** the eight rules in the queue entry, as written: the scope unit name, the Linux autostart file, the 5 s wrapper check, the default stop command's limits, the stop saved on each record, the browser and Windows sections, the token-gated settings post, and the CI-only `HKCU` test.
- **Options:** change any one of the eight.
- **From:** queue entry 2026-11-15, sprint settings.

## 2026-11-19 — Open at login: a failed write shows the real state (agent default — override anytime)

- **Value in use:** built to the criterion: a failed write is logged and the switch shows the real state; only a failed read rejects with `login item failed`.
- **Options:** keep as built; reject a failed write too, as §7 says.
- **From:** queue entry 2026-11-15, sprint settings, slice D3.

## 2026-11-19 — Settings store and preview rules (agent default — override anytime)

- **Value in use:** the six rules in the queue entry, as built. The preview prints the session id and the `--unit=` value in quotes, per §5.
- **Options:** change any one of the six; drop the quotes, as the draft's §6 shows.
- **From:** queue entry 2026-11-15, sprint settings, slice S4.

## 2026-11-19 — Settings page words and layout (agent default — override anytime)

- **Value in use:** a refused save shows the server's raw word under the field (`run wrapper: unclosed quote`); new words "Loading settings…", "Couldn't read Open at login", and "Couldn't save. Please try again"; the Open at login help line sits under the switch; Add repo and Settings share a wrapping row in the sidebar.
- **Options:** short, warm words for refused saves (DESIGN.md); the help line beside the switch; Add repo full width again.
- **From:** queue entry 2026-11-17 (Look and copy), sprint settings, slice W4.

## 2026-11-19 — Remove repo while a session is live (agent default — override anytime)

- **Value in use:** keep as is. The session keeps running with no row, still counts toward the cap of 10, and the quit box still counts it; Dismiss and Resume answer 404. Found by reading, not run.
- **Options:** refuse Remove while a session is live; end the session on Remove.
- **From:** queue entry 2026-11-19, final review of plan terminal-host.

## 2026-11-20 — CI keeps verify and electron on Linux and Windows (human)

- **Decision:** keep all four `pod-ci` jobs, `verify (<os>)` and `electron (<os>)` on Linux and Windows, and rename them `unit (<os>)` and `e2e (<os>)`, the words most similar projects use (done in PR #158).
- **Why, in short:** almost every real bug CI caught after the local checks was on Windows; the Linux jobs cover Linux on the human's Windows days at no wall-clock cost; similar Electron apps (Signal, GitHub Desktop, Hyper, VS Code) do the same.
- **Full record:** [decisions/ci.md](decisions/ci.md) — what each job does, our numbers, the comparison, naming, rejected options, and when to look again.

## 2026-11-19 — reload words: "OpenAFlow restarted in the background. Reload to continue" (human decision)

_Partly replaced on 2026-11-20: the full words now show only in the Reload banner. See [the 2026-11-20 entry](#2026-11-20--reload-banner-and-the-short-line-human-decision)._

- **Context:** after an API restart the page's token is stale, and only a reload fixes it. "The app restarted. Please reload" read as odd, because the window does not restart.
- **Decision:** "OpenAFlow restarted in the background. Reload to continue", with no final period, on every screen that shows the reload words (Settings load and save, Add repo, Remove repo, Forget, Auto-continue save). One constant: `RELOAD` in `packages/web/src/add-repo.ts`.
- **Rejected:**
  - "This page is out of date. Reload to continue": the human disliked "out of date".
  - "Lost connection to OpenAFlow. Reload to reconnect": a real outage shows "try again", so two connection problems would ask for two actions.
  - "Reload to continue": no reason, so a reload feels like a bug.
  - "OpenAFlow needs a reload to continue": no cause.
  - Any "session" wording: in OpenAFlow a session is a Claude terminal.
  - "expired": OpenAFlow has no sign-in or timeout.
- **From:** task PR #158 review.

## 2026-11-20 — Reload banner and the short line (human decision)

- **Decision:** after an API restart, one app-wide banner says "OpenAFlow restarted in the background." / "Reload to continue." and holds the **Reload** button. The banner stays at the top of the window as the page scrolls (2026-11-21). The failed action's own line says "Reload, then try again", with no final period, for Settings save and load, Add repo, Remove repo, Forget, and the Auto-continue save. The Settings load error has no button of its own.
- **Dialog Reload (2026-11-21, human):** a modal dialog (Add repo, Remove repo, Forget, New session) covers the banner, so its "Reload, then try again" line gets its own Reload button, only for a stale token. The New session form on the Next step card has no backdrop, so it gets no button. The page never shows two Reload buttons that the user can press.
- **Why, in short:** the desktop app has no menu, so Ctrl+R does nothing. One banner gives one way to reload on every screen, and the full sentence shows one time, next to its button.
- **Rejected:**
  - A Reload button on each screen: many buttons for one fix.
  - Turning Ctrl+R back on: nobody would know to press it.
  - The full words under the field as well as in the banner (option a): the same sentence twice on one screen.
  - Closing the dialog when the token goes stale: the user loses what they typed, and it feels like a bug.
  - Scrolling the page back up when the banner shows: the page jumps under the user.
  - "Not saved", "Couldn't save", "Changes lost: reload above", and no line at all: the human disliked "Not saved", and the others do not say what to do.
- **Draft:** [reload-banner-choices.html](design-drafts/reload-banner-choices.html) (option b, with the words changed).
- **From:** task PR #159.

## 2026-11-22 — CI runs on PRs only, not on a push to pod-staging (human)

_Partly replaced on 2026-12-23: CI runs on a push to `main` and on no PR, with one concurrency group per branch. The rule to test the same code only once stays. See [CI runs on main](#2026-12-23--ci-runs-on-main-after-each-merge-human). Since 2026-12-23, a PR into `main` runs `unit`: see [unit runs on PRs into main](#2026-12-23--unit-runs-on-prs-into-main-human)._

- **Decision:** `.github/workflows/pod-ci.yml` runs on `pull_request` into `pod-staging` or `main` only. The `push` trigger on `pod-staging` is gone. A workflow-level `concurrency` group per PR (`pod-ci-${{ github.event.pull_request.number }}`) with `cancel-in-progress: true` cancels a PR's older run when a new push arrives.
- **Why:** merging a PR into `pod-staging` fired a `push` run. The staging PR `pod-staging` into `main` then fired a `pull_request` run on the same commit. The same 4 jobs (`unit` and `e2e` on Ubuntu and Windows) ran twice on the same code (seen on PR #160).
- **Gives up:** no run right after a merge into `pod-staging`. The risk is low: PRs merge one at a time, and the staging PR into `main` tests the combined code.
- **Rejected:** `concurrency` alone (it does not dedupe across a `push` and a `pull_request` event); `fkirc/skip-duplicate-actions` (no source shows it works across `push` and `pull_request`, and it adds a dependency); a merge queue (it adds a third run; the repo is a public organization repo, so the plan is not the blocker); dropping `main` from `pull_request` and relying on the push run (the human chose PR gates).
- **Research:** [ci-duplicate-runs.md](research/ci-duplicate-runs.md).
- **Full record:** [decisions/ci.md](decisions/ci.md).

## 2026-11-22 — OpenAFlow ships claude-pod as its default workflow (human)

_To be replaced: the app stops shipping claude-pod once it copies workflows into the repo. See the [2026-12-25 entry](#2026-12-25--workflows-are-copied-into-openaflow-and-users-can-read-and-edit-them-human)._

_Open points settled on 2026-11-23: see the 2026-11-23 entry below._

- **Decision:** OpenAFlow ships claude-pod as the user's default workflow. claude-pod's own repo stays the one source: OpenAFlow pins a tagged claude-pod release and its build fetches it (for example a git submodule or a release download). An update in OpenAFlow is a version bump, done when the human asks.
- **Why one source:** a copy inside OpenAFlow would mean every workflow fix is made twice, in claude-pod and again here. claude-pod has its own users, so its repo stays the home of the workflow.
- **Replaceable later, not now:** users will later be able to edit the workflow or replace it with their own. Not in v0.1.0, because it is too big. But the structure keeps a clear seam between the workflow and the app, so replacing it later is a change, not a rewrite.
- **Rejected:**
  - Fork claude-pod under a new name: two copies to keep in step.
  - Copy claude-pod into OpenAFlow and sync by hand (chosen first on 2026-11-22, then dropped the same day): every fix made twice.
  - Move claude-pod's source into this repo and publish claude-pod from here: claude-pod has its own users, so its repo stays the source.
  - Replaceable workflows in v0.1.0: too big for now.
- **Open for the plan:**
  - The state folder. claude-pod writes `pod-docs/`. Either claude-pod gets a setting for its folder name (so OpenAFlow can use `.openaflow/`), or OpenAFlow keeps `pod-docs/`.
  - Where the workflow lives: in each repo's `.openaflow/`, or in the app, loaded with `--plugin-dir`.
  - How the pin works: submodule, release download, or another way.
- **Plan:** `default-workflow` (the parked idea is still named `openaflow-plugin`).
- **From:** session of 2026-11-22.

## 2026-11-23 — OpenAFlow and claude-pod are separate; workflows live in `.openaflow/workflows/` (human)

_"Pin, not copy" is replaced by the [2026-12-25 entry](#2026-12-25--workflows-are-copied-into-openaflow-and-users-can-read-and-edit-them-human)._

- **Decision:** OpenAFlow reuses claude-pod's workflow and nothing else. Each repo keeps everything OpenAFlow-related in one `.openaflow/`. `.openaflow/workflows/<name>/` holds one workflow: `workflow.json` (`source`, `version`) and `state/`. Both are committed, so a team shares one workflow and version. claude-pod is the first workflow. Plain claude-pod still writes `pod-docs/` on its own.
- **Pin, not copy:** the repo commits only `workflow.json`. The workflow's skills and agents ship in the app (`resources/workflows/claude-pod`) and load with `--plugin-dir`, beside the hooks plugin. When the repo pins another version than the app ships, New session shows a notice with **Use <version>**, which rewrites `workflow.json`; sessions are not blocked.
- **Build:** OpenAFlow pins claude-pod in a lock file (repo, tag, commit), fetches the tag with `git`, checks the commit, and renames `pod-docs` to `.openaflow/workflows/claude-pod/state` in the plugin text. claude-pod is not changed. A leftover `pod-docs` fails the build. The bump is done only when OpenAFlow wants it.
- **Skills:** the plugin keeps its prefix (human); the New session dropdown shows bare skill names. The manifest name stays `pod` (agent default, open for the human).
- **State reading:** the board reads every `.openaflow/workflows/*/state/`, and `pod-docs/` only in repos with no `.openaflow/`. A later plan removes `pod-docs/` support. This replaces research decision 25 and the outside-run part of decision 7 (runs in your own terminal use claude-pod and write `pod-docs/`).
- **Setup:** Add repo asks, then writes `workflow.json` and the template state (decision 2). No workflow picker until a second workflow exists.
- **Rejected:** a folder-name setting in claude-pod (claude-pod would change for OpenAFlow); a fork; a full workflow copy in each repo (about 1.7 MB, stale on every bump); a submodule; an npm `github:` dependency; unprefixed skills via `--add-dir` (takes built-in `/plan` and `/init` away; docs disagree on loading); blocking sessions on a version mismatch.
- **Settles:** the open points of the 2026-11-22 decision.
- **Plan:** [default-workflow](plans/default-workflow.md). **Research:** [default-workflow.md](research/default-workflow.md).

## 2026-11-24 — A repo without .openaflow/ starts hosted sessions as today (human)
Context: plan `default-workflow`, sprint doc §6. The sprint planner's default blocked New session and Resume in a repo with no `.openaflow/` until setup. Setup then hides that repo's `pod-docs/` runs from the board, so every `pod-docs/` repo, this one included, would lose hosted sessions after an update.
Decision: in a repo without `.openaflow/`, New session and Resume start as today, with the hooks plugin only and no bundled workflow. An installed claude-pod writes `pod-docs/`. New session still shows the setup offer. Only a set-up repo loads the bundled workflow and shows the version line.
Consequences: until you set up a repo, its sessions use whatever claude-pod is installed, not the app's version. Rejected: block both until setup (the planner's default), and block new sessions but allow resume.

## 2026-11-24 — Add repo sets up .openaflow/ with no question unless the repo has pod-docs/ (human)
Context: plan `default-workflow`, wave 4 hands-on test. Add repo asked "Create .openaflow/ in this repo?" every time. For a repo without `pod-docs/`, setup loses nothing, and adding the repo to OpenAFlow already says you want OpenAFlow there, so the question was one click with no new information.
Decision: Add repo on a repo without `.openaflow/` and without `pod-docs/` creates `.openaflow/workflows/claude-pod/` at once, and a short line confirms it. A repo with `pod-docs/` still gets the confirm, with a warning that its `pod-docs/` runs will no longer show on the board. New session's **Set up** offer stays, and it shows the same warning for a repo with `pod-docs/`. This narrows decision 2 / plan Q13 b ("the app writes only after you agree") to repos where setup hides something.
Consequences: adding a new repo writes `.openaflow/` into it right away, and it shows in `git status`. Rejected: always create with no question (it would silently hide a `pod-docs/` repo's history), and always ask (the old behavior).

## 2026-11-24 — Package the app in the wave check of any wave that touches the bundle (human)
Context: plan `default-workflow`. electron-builder drops every `.gitkeep`, so the packaged template lacked 5 empty folders. That bug existed from wave 1, but only the plan review ran `pnpm package`, so it was found three waves late (review finding 2, PR #166).
Decision: a wave whose slices touch what the app ships (`packages/desktop` build config or scripts, `packages/workflow`, `extraResources`, the install or release check) runs `pnpm package` and `pnpm release:check packages/desktop/release` on Linux as part of its wave check, beside `pnpm verify` and `pnpm test:electron`.
Consequences: about 3 more minutes on those waves only. Other waves are unchanged. Rejected: packaging on every wave (slow, rarely useful), and leaving it to the plan review (finds bundle bugs late).

## 2026-11-24 — A second fix pass for plan default-workflow (human)
Context: the round 2 review of PR #166 still returned `fix`, with 2 findings: the sidebar chip reads `update pod` next to a card that says to run `init`, and no test covers the server wiring of plugin folders into Continue. Pod allows one fix pass, then halts at gate 2.
Decision: the human allowed a second fix pass for these two findings, then a short round 3.
Consequences: this is a one-time exception for this plan, not a change to pod's one-pass rule.

## 2026-11-24 — Setup error words (agent default — override anytime)
Context: plan `default-workflow`, sorted at plan complete.
Decision: The setup error words: `This repo already has a .openaflow file or folder` · `The app has no workflow to set up. Please reinstall it` · `Setup is already running. Please wait` · `Setup failed. Please try again`.
Consequences: the value in use stays until you change it.

## 2026-11-24 — Add repo confirm buttons (agent default — override anytime)
Context: plan `default-workflow`, sorted at plan complete.
Decision: In the Add repo confirm, **Create** is primary and takes first focus, **Not now** is quiet, the facts sit under an open Details, and Escape acts as Not now unless Create is running. A redesign is parked as idea `rework-setup-dialogs`.
Consequences: the value in use stays until you change it.

## 2026-11-24 — New session workflow controls (agent default — override anytime)
Context: plan `default-workflow`, sorted at plan complete.
Decision: Every control is off while a Use or Set up is sent; focus moves to the text field after one; the mismatch line and the setup offer share one slot above the buttons; at 375 px Use and Set up keep their width; busy labels `Updating…` and `Setting up…`; Use errors `This repo already uses the app's version`, `The app has no workflow to use. Please reinstall it`, `This workflow isn't on the board anymore`, `Can't read this repo's workflow.json`, `Update failed. Please try again`.
Consequences: the value in use stays until you change it.

## 2026-11-24 — Repo added box after setup (agent default — override anytime)
Context: plan `default-workflow`, sorted at plan complete.
Decision: After a no-question setup on Add repo, a "Repo added · Created .openaflow/workflows/claude-pod/" box closes itself after 3 s (Close or Escape sooner). A status line in the main screen would replace it; see idea `rework-setup-dialogs`.
Consequences: the value in use stays until you change it.

## 2026-11-24 — Newer workflow docs block New session (agent default — override anytime)
Context: plan `default-workflow`, sorted at plan complete.
Decision: A set-up repo whose docs are newer than version 2 gets no New session and reads "… Update OpenAFlow to read them.", because the app's older `pod` could damage them.
Consequences: the value in use stays until you change it.

## 2026-11-25 — The terminal is the fallback; users answer Claude from the board (human)
Context: in the real-`claude` test after plan `default-workflow`, every question `claude` asked (the plan interview's choices, the trust prompt, permission prompts) showed only in the Terminal tab. That made the terminal the main place to work, which is not the product: if users must live in the terminal, they don't need the app.
Decision: users answer `claude`'s questions on the board, as cards with buttons, and the app types the answer into the hosted terminal. The Terminal tab stays as the fallback, for free-form chat and any prompt the hooks can't read. This updates the 2026-11-11 terminal-host direction, where the terminal was an extra tab beside the Workflow view.
Consequences: the `automatic-input` plan widens from auto-typing `continue` to answering every `claude` question from the board, using the hook events the app already gets and the same send path. It is the next big feature, after the staging PR #169 merges.

## 2026-12-07 — Glossary box in feature docs (human)
Context: the "Words on this page" box in `docs/features/terminal-heartbeat.html`; options drawn in `.openaflow/workflows/claude-pod/state/design-drafts/glossary-box-choices.html`.
Decision: two columns, with a thin rule line and 9 px of space between terms (option b), so each term reads as one unit.
Consequences: use the same look for glossary boxes in later feature docs.

## 2026-12-15 — Open report on the plan-complete card (agent default — override anytime)

- **Value in use:** on the plan-complete hand-back card, the title is "The plan is done", the detail "Read what it built.", **Open report** is the primary button, and **Answer** is a secondary button after it. On any other card of that run (a Merge, a reply), the card's own button stays primary and **Open report** comes after it. The card keeps its key, tier, and status, so toasts, the tray dot, and the urgent banner do not change.
- **From:** plan `file-viewer`, sprint contract §10, slice C1; the human picked look 1 b (the card) but not the button order.

## 2026-12-15 — Which run lists a state file (agent default — override anytime)

- **Value in use:** a draft belongs to the longest plan slug in its folder, also for the `<slug>.<ext>` form (`ui-rework.html` goes to `ui-rework`, not `ui`); `<slug>.<ext>` means exactly one extension (`ui.v2.html` is not a draft of `ui`); a sprint doc is found by its file name, so one whose `Slug:` header differs is left out.
- **From:** plan `file-viewer`, slice M1 (`packages/model/src/run-files.ts`).

## 2026-12-15 — Open report only while the plan is a run (agent default — override anytime)

- **Value in use:** the Files tab and **Open report** show only while the finished plan is listed as a run. A plan with every sprint done and no claim leaves the list once its hand-back is answered or its final PR merges, and its files are then not reachable in the app. An answered hand-back that is still pending keeps **Open report** on the reply card. With two pending plan-complete entries, the first is the card and keeps its own title.
- **Later:** idea `past-plan-files`.
- **From:** plan `file-viewer`, slice C1.

## 2026-12-15 — Viewer reloads the frame after a stream blip (agent default — override anytime)

- **Value in use:** the page forgets its view ids when the Board stream is lost and when it returns, so a short blip while the server stays up reloads the open frame, and the reader loses the scroll position. Dropping only on return would let a file picked in the gap (up to 30 s) frame a dead id after a restart.
- **From:** plan `file-viewer`, review fix PR #208.

## 2026-12-19 — the web UI moves to stock shadcn, Nova style (human)
Context: plan `shadcn-migration`. The human wants shadcn components, and stock Tailwind classes before our own tokens.
Decision: `packages/web` uses Tailwind 4 and shadcn's Nova components on Base UI, with the stock `neutral` colors and corners. This entry replaces:
- **The 2026-10-28 look.** The dark page is `#0a0a0a`, not pure black. The focus ring is no longer blue. "Status colors are never text" is no longer an absolute rule: destructive text uses shadcn's own color. States stay a dot plus a word in normal text.
- **The `DESIGN.md` rules for button ink balance, icon padding, our button classes, and the red focus ring.** shadcn's own styles replace them in new parts. Old screens keep those rules until sprint `shadcn-controls`, which also updates `DESIGN.md`.

Two old color names are not stock, for now:
- `--focus` is the primary color (`#171717` light, `#e5e5e5` dark), not the stock ring gray. That gray is too faint for the terminal's cursor and for link text.
- `--danger` in light stays `#b81d25`, not `--destructive`. The stock red is about 3.7:1 on the old menu's red tint.

Consequences: both exceptions go with their old rules. Muted text on a `--muted` or `--accent` fill is about 4.35:1 in light, so text on those fills uses `--foreground`. `contrast.test.ts` keeps the palette and 4.5:1. The tests that read screen CSS are gone, so compare screens by eye after a CSS change.

## 2026-12-20 — shadcn look picks after sprint 1 (human)
Context: the human looked at sprint `shadcn-base` in the desktop app and took both recommendations (plan `shadcn-migration`).
Decision:
- **Log tab blocks in light:** no fill and no border ([choices](design-drafts/shadcn-log-blocks-choices.html), pick a).
- **Keyboard focus in menus:** only the gray fill, as stock shadcn menus have. No ring on a menu item.
- **Build for easy rewriting:** "do the way that it's easier to rewrite in plan 2 because if something goes off we will eventually improve it". In sprint `shadcn-controls`, use the stock component as it ships. Do not add custom values or wrappers to make it fit an old layout exactly. A small misfit in an old layout is accepted until plan 2. Broken behavior, unreadable text, or sideways scroll is not.
Consequences: the viewer's dropdown loses its ring in `shadcn-controls`. Plan 2 fixes the misfits with the layouts.

## 2026-12-20 — shadcn controls: tabs, theme menu, and red contrast (agent default — override anytime)

- **Value in use:**
  - **Tabs:** the stock `Tabs` with the stock `line` variant. `value={null}` means no tab is open, so all tabs can close, and the stock arrow keys move focus. A press on the open tab closes it, also with Enter and Space. Tabs now carry `role="tab"` and `aria-selected`, not `aria-expanded`.
  - **Theme:** System, Dark, and Light are radio items in a group labeled "Theme" at the top of the header's ⋯ menu, not a segmented control (`.seg`). A pick applies and saves at once, and the menu stays open.
  - **Red contrast:** stock red text on a stock red tint is about 4:1 in light, under 4.5:1: a destructive button, and a focused destructive menu item. The stock values stay, because the plan takes shadcn's own destructive color. All other text keeps 4.5:1. `DESIGN.md` records this exception.
- **From:** plan `shadcn-migration`, sprint `shadcn-controls` (contract §4, §5, §7), slice Z1.

## 2026-12-20 — shadcn: banner text and the Start with keys (agent default — override anytime)

- **Value in use:**
  - **Text on a tint:** in the urgent banner, the run's place is in the normal text color, not gray, because gray on the banner's tint is about 4.05 to 4.18:1 in light. The same goes for the open Settings button, a pressed Auto-continue button, and a pressed ⋯ button.
  - **Start with field:** the closed field in New session keeps stock shadcn keys. A typed letter changes the pick at once, as a native select does, and the down arrow opens the list. End and Home no longer open it.
- **From:** plan `shadcn-migration`, slices L1 and K1.

## 2026-12-21 — shadcn look: Calm black, the blue ring, and the Auto-continue switch (human, with two agent defaults)
Context: plan `shadcn-look`. The human rejected stock gray, the menu, the dialog, the weak focus, and the lost gray fills, and picked from [the drafts](design-drafts/shadcn-look-choices.html) on 2026-12-21: 1 a, 2 a, 3 a, 4 a, 5 a, and 6 b. Sprint `shadcn-look` holds the values (contract §2 to §8).
Decision: the stock shadcn components stay, and so do the stock corners and sizes. Our theme sits on top of them:
- **Palette (1 a, Calm black):** the page is `#000000` in dark and `#ffffff` in light. Fills, not borders, mark a group: the fill (`--card`, `--surface`), the raised fill (`--raised`), and the hover (`--accent`, `--hover`) are three gray steps up from the page. The sidebar, cards, flow steps, the Next step card, the Log blocks, and the menu panel take the fill. `.card` keeps its fill and loses its border.
- **Focus (2 a):** a 2 px ring in blue (`--ring`, `--focus`: `#0068d6` light, `#52a8ff` dark) with a 2 px gap, on `:focus-visible` only. A menu item keeps only the gray fill, with no ring.
- **Theme switch (3 a):** System, Dark, and Light as three segments in one row at the top of the ⋯ menu, not three radio rows.
- **Controls:** a new `destructive-solid` button for a removal, a blue switch when on, and the hover at full strength in both themes.
- **Auto-continue (6 b):** a switch with its label in the progress row, before the wave board link. The card's fast-forward icon stays on the title row.
This entry replaces:
- **From the 2026-12-19 entry:** the `neutral` colors, the dark page `#0a0a0a`, the gray focus ring, and the `--focus` and `--danger` exceptions. The stock components, the corners, and "states are a dot plus a word" stay.
- **From the 2026-12-20 entries:** "Log tab blocks in light: no fill" (the Log blocks are filled in both themes), the theme as radio items, and the red-contrast exception. Menu items keep only the gray fill on focus, and "build for easy rewriting" stays, except for colors, fills, focus, the menu, and the dialog.
- **From the 2026-11-14 Auto-continue entry, the header half:** the toggle button left of the ⋯ becomes the switch in the progress row. The card's icon stays.
Agent defaults (override anytime):
- **Light `--destructive` is `#c10007`, not the stock `#e7000b`.** The stock red is about 4.38:1 on the light fill, and the menu panel is that fill now. With `#c10007`, red text reaches 4.5:1 on every ground and on the menu's red focus tint.
- **The solid removal button is `#d0262f` with white text in both themes (about 5.2:1).** White on the dark stock red `#ff6467` is about 2.9:1.
Accepted: the human took these agent defaults on 2026-12-21, after seeing them in the app.
Consequences: `contrast.test.ts` checks every text pair at 4.5:1 and the ring at 3:1 in both themes. `DESIGN.md` gets the rules in slice Z1. The screens follow in slices M1, D1, and R1.

## 2026-12-21 — shadcn look: menu keys, focus ring, card fills, and hover (agent default — override anytime)
Context: plan `shadcn-look` built its picks with these choices, which the human did not make. Each one is the value in use. The plan ended with them open.
Decision:
- **Theme switch keys:** Up and Down move between the three segments. Left and Right do nothing. Option: Left and Right also move across the segments.
- **Theme switch focus:** the segment that has keyboard focus shows the blue 2 px ring, drawn inside it. The focus gray and the raised fill of the pick are almost the same color. The other menu items keep only the gray fill. The ring shows only on `:focus-visible:not(:hover)`.
- **Sidebar cards:** the cards are the page color with a border, on the filled sidebar, as the picked drawing shows. The selected card is raised. Option: filled cards with no border.
- **Card width:** the status stays on the card's title row down to a 257 px sidebar. At the default 260 px, a long name wraps to 2 or 3 lines. Option: stack the status under the name at the default width.
- **Calm Next step card:** a card such as `Nothing to do` has no fill, only its dashed outline. A card that needs you is filled. Option: the calm card takes the fill too.
- **Select hover:** the Select trigger keeps the stock dark hover (about `#131313`), which is hard to see on the black page. Option: the full `bg-hover` fill, as the buttons, toggles, and tabs have.
Accepted: the human took these agent defaults on 2026-12-21, after seeing them in the app.
Consequences: `DESIGN.md` describes these as built. Changing one is a small CSS or key change in `components/ui` or `screens/runs`.

## 2026-12-21 — flow steps and cards get a thin border (human)
Context: plan `shadcn-look`. In the app, the human found that the fill alone (`#f5f5f5` on white, `#0f0f0f` on black) did not separate the flow steps and the Next step card from the page. Options drawn in [flow-step-separation-choices.html](design-drafts/flow-step-separation-choices.html): a fill only, b a stronger fill, c the fill and a thin border.
Decision: c. A flow step and a `.card` (the Next step card, a wave board card) keep the fill and get a 1 px `--border` border (`#e2e2e2` light, `#262626` dark). A live, you, or blocked step has its border in its status color. The calm card keeps its dashed outline.
Also (human, 2026-12-21: "make sure that you check every other card"): the selected sidebar card, the Log blocks, the Other activity rows, the engineer view's timeline, and the dialog's details box get the same thin border.
Consequences: this replaces "fills, not borders" for every box, in the 2026-12-21 Calm black entry.

## 2026-12-21 — Tailwind class lint: under Oxlint, with a small wrapper plugin
Context: plan `shadcn-layouts` lints Tailwind classes with `eslint-plugin-better-tailwindcss`. It said to try Oxlint's JS plugin support first, and to add ESLint only if the plugin did not load or missed a check.
Decision: Oxlint stays the only linter. It loads the plugin, and all four checks work: unknown, conflicting, duplicate, and order. `pnpm lint` takes about 4 seconds.
- **The wrapper:** `packages/web/class-lint-plugin.mjs` is the plugin with one change: the unknown-class rule also knows each class that a CSS file under `packages/web/src` styles. `.oxlintrc.json` is plain JSON and can't read files, so the wrapper reads them, on each run. A deleted CSS file ends its names with no config edit.
- **The list:** `packages/web/old-class-names.json` holds the old names that no CSS file styles. It empties as the screens move.
Consequences:
- **Risk:** JS plugins are alpha in Oxlint, so an Oxlint update can break them. `test/class-lint.test.ts` runs the real config on planted faults and fails if a check stops. If an update breaks them for good, the fallback is ESLint with only this plugin.
- "Oxlint, no ESLint" stays as it was.

## 2026-12-21 — run screen layouts: named containers and their sizes (human, with agent defaults)
Context: plan `shadcn-layouts` moves each screen's layout to Tailwind classes. The human picked named containers over viewport breakpoints, on stock Tailwind sizes, and small visual fixes, with each visible change on [one page](design-drafts/shadcn-layouts-changes.html). Sprint `layouts-run-screen` moved the run screen and the shared parts.
Decision: three named containers. `@container/app` is the page. `@container/main` is the run screen's `<main>`. `@container/card` is a sidebar card's link. No viewport width query is in the run screen.

| What changes on the narrow side | Size | Was |
|---------------------------------|------|-----|
| The sidebar goes on top, with no resize handle | `@3xl/app`, 768 px | an 820 px window |
| Less padding around the sidebar and `<main>` | `@md/app`, 448 px | a 480 px window |
| The Waiting actions go under the text | `@lg/main`, 512 px | an 820 px window |
| The Log rows and the stop bar stack | `@lg/main`, 512 px | a 560 px window |
| The flow folds, the buttons take the full width, and the terminal is shorter | `@sm/main`, 384 px | a 480 px window (the terminal: 560 px) |
| The urgent banner stacks, with no count | `@xl/main`, 576 px | 520 px of banner |
| The urgent banner stacks, with a count | `@2xl/main`, 672 px | 620 px of banner |
| The urgent banner hides the repo name, with a count | `@3xl/main`, 768 px | 760 px of banner |
| A sidebar card stacks | our own `@card-row/card`, 190 px | 190 px |

Consequences:
- An element can't query itself, so the padding of `<main>` reads `app`. A dialog renders outside both containers.
- At the app's 800 px minimum window the sidebar is always beside the main column. With the default sidebar the column has about 444 px of content, so the Log and the Waiting actions stack there, and the flow does not fold. With a sidebar wider than about 320 px the flow folds too.
- CSS that a class can't express stays in `theme/plain/`: the flow's lines and the terminal. `css-files.test.ts` keeps it so.
- The other screens keep their viewport rules until sprint `layouts-other-screens`.

## 2026-12-21 — run screen layouts: values the plan left open (agent default — override anytime)
Context: sprint `layouts-run-screen` needed these values, and the human did not pick them. Each one is the value in use. All but the first and the arrow gap show on [the change page](design-drafts/shadcn-layouts-changes.html).
Decision:
- **`line` is the new name of `--border-strong`** (agent default), with the same values: `#d4d4d4` light, `#404040` dark. The plan deletes the old name and names no successor.
- **An open Waiting row shows its whole text in the stock panel** (agent default), with **Show less** on the row's first line. A closed row keeps its two-line preview inside its button.
- **The flow folds under 384 px of main column** (agent default), not by the window's width.
- **The flow can stay folded up to about 399 px in one case** (agent default). When the fold itself removes the page's scroll bar, the flow gains 15 px. It would open, bring the bar back, and fold again without end. So after such a fold it opens only when the bar fits too.
- **The scroll room under the Reload banner is 124 px at every width** (agent default), because its title wraps at 800 px. It was 92 px above a 480 px window.
- **The run title is 20 px under 384 px of main column** (agent default). It was 22 px, and Tailwind has no 22 px size.
- **The arrow on Open run and Open the wave board keeps its 6.33 px gap** (agent default), measured from the label to the drawn arrow. The plan asked for 6 to 8 px, so nothing changed. To the edge of the icon's own box the gap is 4 px.
Consequences: each one is a small change in classes, in `tokens.css` and `index.css`, or in `Flow.tsx`.

## 2026-12-22 — the other screens on classes, and the end of the old layer (human, with agent defaults)
Context: plan `shadcn-layouts`, sprint `layouts-other-screens`. It moved the wave board, the engineer view, the viewer, settings, and the setup check to Tailwind classes, and then deleted the old CSS. The plan (human) set the goal: no per-screen CSS, one name per color, and named containers. The values marked below are agent defaults: nobody picked them, and each one is easy to change.
Decision:

| What changes on the narrow side | Size | Was |
|---------------------------------|------|-----|
| The engineer view's two columns stack (agent default) | `@2xl/main`, 672 px | an 820 px window |
| The viewer's file list becomes a dropdown, and the page scrolls down (agent default) | `@3xl/app`, 768 px | an 820 px window |

- **The viewer shows its list down to a 768 px page** (agent default). So the app's 800 px minimum window shows the list, where it had the dropdown. This follows the plan's **Look**: the minimum window always shows the desktop layout.
- **The engineer view stacks under 672 px of main column** (agent default). At 1280 and 800 px it keeps its form. With the default sidebar, a window from about 820 to 1,040 px now stacks.
- **The setup check's title is 20 px** (agent default). It was 22 px, and Tailwind has no stock 22 px size.
- **The `old` layer is gone.** The layers are `theme`, `base`, `plain`, `components`, and `utilities`. `theme/base.css` is gone, and its element rules (page, headings, links, focus ring, and reduced motion) are in `@layer base` in `theme/index.css`.
- **A stray CSS file lands in `plain`** (agent default). `packages/web/plain-css-layer.ts` puts every CSS file under `src/` there, except the three theme files, so a stray file never beats a class. `css-files.test.ts` fails on it too.
- **The old names are gone.** The plan named eight colors: `--bg`, `--fg`, `--surface`, `--raised`, `--hover`, `--focus`, `--faint`, and `--border-strong`. The `--size-*` names and `--radius-pill` went too (agent default), because nothing read them any more. Use Tailwind's text sizes and `rounded-full`.
- **The class lint has no wrapper and no list.** Oxlint loads `eslint-plugin-better-tailwindcss` by its package name. A class that only a CSS file styles is now unknown.

This entry replaces:
- **From the 2026-12-21 entry on the class lint:** the wrapper `class-lint-plugin.mjs` and the list `old-class-names.json`. Oxlint as the only linter stays, and so do the alpha risk and the ESLint fallback.
- **From the 2026-12-21 entry on named containers:** the last consequence, that the other screens keep their viewport rules. The three containers and their sizes stay.
- **From the 2026-12-21 Calm black entry:** the old names `--surface`, `--raised`, `--hover`, and `--focus`. The values stay, on shadcn's names.
Consequences:
- No viewport width query is left outside the stock parts in `components/ui`, and `css-files.test.ts` keeps it so.
- Each visible change is on [the change page](design-drafts/shadcn-layouts-changes.html). The rules for new UI are in `DESIGN.md`, **Tailwind**.

## 2026-12-23 — merge target: main (human)

- **Decision:** tasks and plans go into `main` by PR. No branch stands between them and `main`. Only the human merges a PR into `main`, a plan's final PR included.
- **Why:** pod dropped `pod-staging` in 0.25. The branch added one more PR and one more CI run for the same code. It is fully merged into `main` (PR #238), and the human deletes it later.
- **Accepted:** `main` can be red for a while after a bad merge. A release needs a green one (see the next entry).
- **On the board:** the newest `merge target:` decision wins, so this repo shows no Staging → main step. A repo that still decides on `staging` keeps it.
- **Replaces:** [2026-10-18 — merge target: staging](#2026-10-18--merge-target-staging).

## 2026-12-23 — CI runs on main after each merge (human)

_Partly replaced on 2026-12-23: a PR into `main` now runs `unit`, and the **For autopilot** line below no longer holds for a final PR, which has `unit` checks and waits for them. The run on `main`, the two halves, the release rule, and the rule for a red `main` stay. See [unit runs on PRs into main](#2026-12-23--unit-runs-on-prs-into-main-human)._

- **Decision:** `.github/workflows/pod-ci.yml` runs on a push to `main` only, never on a PR. A newer push cancels the older run. The desktop tests run in two halves side by side, `e2e 1/2` and `e2e 2/2`, on Windows and Linux.
- **Why:** each task waited about 7 minutes for CI. Agents test on the machine in use, and the reviewer runs the suite again, so CI's own value is the second system. It still gives that after the merge.
- **When `main` is red:** fix it before the next merge.
- **Release:** `release.yml` publishes a pushed tag only when `main` holds its commit and the `pod-ci` run of that commit succeeded.
- **For autopilot:** a wave PR or a final PR with zero checks is expected here. The local wave check stands in for CI.
- **Rejected:** a Linux-only check on PRs (the human doesn't want it: agents already test on the machine in use).
- **Replaces:** the CI triggers and the sprint-end check of [2026-11-17](#2026-11-17--ci-once-per-sprint-not-per-wave-pr-human), and the PR trigger of [2026-11-22](#2026-11-22--ci-runs-on-prs-only-not-on-a-push-to-pod-staging-human).
- **Full record:** [decisions/ci.md](decisions/ci.md), Decision 5.

## 2026-12-23 — unit runs on PRs into main (human)

_Partly replaced on 2026-12-26: on a PR that changes only `pod-docs/`, `unit` skips the tests. See [the 2026-12-26 entry](#2026-12-26--a-pr-that-changes-only-pod-docs-skips-the-tests-human). Partly replaced on 2027-01-01: a ready PR runs `e2e` too, and a draft runs nothing. See [CI runs once](#2027-01-01--ci-runs-once-when-a-pr-is-ready-human)._

- **Decision:** fast tests before the merge, slow tests after it. A PR into `main` runs `unit` on Windows and Linux, and a new push cancels that PR's older run. A push to `main` runs `unit` and `e2e` as before. A wave PR into a plan branch still runs nothing.
- **Why:** common practice. GitHub then confirms the tests before the merge, and a Linux break in `unit` shows before it, not after.
- **Release:** it still counts only the run of a push to `main`, never a PR's run.
- **For autopilot:** a final PR into `main` has `unit` checks and waits for them. A wave PR still has zero.
- **Rejected:** nothing on PRs; everything on PRs.
- **Replaces:** the "never on a PR" part of [CI runs on main](#2026-12-23--ci-runs-on-main-after-each-merge-human).
- **Full record:** [decisions/ci.md](decisions/ci.md), Decision 6.

## 2026-12-23 — The app uses the brand logo (human)
Context: the app still had its placeholder icon and a triangle in the sidebar, and the Linux app had Electron's default icon.
Decision: all logos come from the `alvionlabs/brand` repo. The sidebar shows `logo-small.svg` at 20 px, in the text color. `icon-512.png` stays the source of every app and tray icon. The sidebar's lost status is `retrying`, so it fits beside the logo at the default width; the banner still says `lost · retrying`.
Options not chosen: `lost · retrying` in the sidebar (it wraps under the logo and moves the list down); a smaller logo (the brand rules allow no less than 20 px).

## 2026-12-24 — No install note before the first release (human)
Context: `docs/install.md` told people to download a release, but no release exists yet. Parts of it were also out of date: it said running `claude` sessions survive an update.
Decision: remove `docs/install.md` and its test. The README's **Get started** gives the build-from-source steps.
Options not chosen: keep the note and correct it (nobody can follow it before a release).
Consequences: v0.1.0 needs a new install note. Start from the old one in git history: the unsigned-app warnings on Windows, FUSE 2 and the sandbox limit on Linux, the log and config paths, and the uninstall steps.

## 2026-12-24 — README look: branded banner and feature close-ups (human)
Context: the first new README had the same structure as T3 Code's. We compared more than 30 READMEs of popular tools.
Decision: the README opens with one dark banner (logo, headline, app screenshot), and shows three features as text beside a close-up. The headline is "Run a team of Claude Code agents. Step in when they need you." The images are the same on light and dark pages, and use made-up repos. Drawn options: [readme-choices.html](design-drafts/readme-choices.html).
Options not chosen: an icon above a plain screenshot (too close to T3 Code); a moving demo (harder to retake when the app changes); a text list of features (nothing to look at); three small cards in a row (the images are too small).

## 2026-12-24 — Dialog buttons sit 24 px below the last part (human)
Context: `DESIGN.md` asked for at least 24 px, but every dialog had 16 px, the stock gap. The options are drawn in `.openaflow/workflows/claude-pod/state/design-drafts/dialog-button-space-choices.html`.
Decision: 24 px (option b). The other parts are 16 px apart, so the extra space sets the buttons apart. The app changes to match in its own task.
Consequences: `features.md` holds no sizes, colors, or gaps. They go in `DESIGN.md`, so a value has one place and can't go stale in a second one.

## 2026-12-24 — The run flow is a canvas, with React Flow (human)
Context: a long run pushed the Next step card off the window, and the human plans an edit mode for the flow later. The options are drawn in [run-flow-canvas-choices.html](design-drafts/run-flow-canvas-choices.html).
Decision: the run flow becomes a view-only canvas that you pan and zoom.
- **Place (1 b):** a framed box in the shared column, 400 px high. Not chosen: a, no canvas (the Next step card goes off the window); c, a 480 px band from the sidebar to the window's edge (it breaks the shared column); d, a canvas that fills the main area (it suits the edit mode, which gets its own screen).
- **Height (2026-12-25, after the human tried it):** 400 px for every run, and the user can resize it from 300 to 600 px with a handle on the bottom edge. This replaces a box as high as its flow, up to 400 px. The Next step card now stays in the same place between runs. Cost: empty space around a short flow. The human found the first range, 200 to 800 px, too wide.
- **Zoom buttons (2 b):** a bar at the bottom left, with the zoom level. Not chosen: a, a column at the bottom left (no zoom level, and it covers more height); c, the bar at the top right (it covers the stage names).
- **First view of a long run (3 b):** the current step at 100%. Not chosen: a, the whole flow (the text is too small to read).
- **Library:** React Flow (`@xyflow/react`). It is MIT, its nodes are React components, so the step cards stay ours, and it can drag and connect nodes when the edit mode comes. Not chosen: tldraw (it needs a license key in production).
Consequences: only `FlowCanvas` knows React Flow, and Oxlint bans the import elsewhere, so a switch to another library changes one folder. We build no general adapter. React Flow's small credit label stays.

## 2026-12-25 — Workflows are copied into `.openaflow/`, and users can read and edit them (human)

_The copy of pod becomes OpenAFlow's own fork once the app starts the steps itself. See the 2026-12-31 entry._

Context: the human wants to click a step in the run flow, read its instructions (such as the engineer's), and change them in a separate edit mode. Discussed in [PR #260](https://github.com/alvionlabs/openaflow/pull/260). Research: [workflow-edit-mode.md](research/workflow-edit-mode.md).
Decision: `.openaflow/` is the home of every workflow, and pod is one of them. The app copies a workflow's instructions into the repo, shows the flow from that copy, and saves edits to it.
- **Order:** (1) the board reads the latest pod, and the app ships it; (2) click a step to read its instructions, from the shipped files; (3) copy pod into `.openaflow/`, with the on/off switch; (4) edit mode; (5) status events, except the session-stopped signal, which is in step 1 because current pod often writes nothing when autopilot stops. The details, and who does what in step 1, are in [workflows-in-openaflow](ideas/workflows-in-openaflow.md). Reading comes before the copy because it needs no copy, and it shows the user something useful sooner.
- **Edit mode:** the user edits the instruction text, in a mode apart from the view. Not chosen: only on/off switches for steps (they don't let the user change what a step does).
- **Full copy, committed in the repo.** `workflow.json` keeps the source version and commit. Not chosen: a small file of changes over pod's default (it suits switches, not free text).
- **Source:** from step 3, the app downloads pod when the user adds the workflow, and no longer ships it.
- **Pod version:** the latest while the app is in development, pinned, so a new pod release can't break the app by itself.
- **No update feature for now.** A copy stays on its version, and users update it themselves.
- **On/off switch:** a workflow from a cloned repo is off until the user turns it on, because a plugin's hooks can run commands. The switch is saved on the user's machine, never in the repo. A workflow that changes in a `git pull` turns off again and shows what changed.
- **Frozen copy per session:** a session, and its resume, keeps the instructions it started with. Not chosen: per plan (a user couldn't fix a bad instruction until the plan ends).
- **Name:** the copy keeps the name `pod`, so `/pod:code` in an OpenAFlow session runs the copy, and in a normal terminal it runs the installed pod and writes `pod-docs/`. The run shows an "OpenAFlow" label. Not chosen: `openaflow-pod` (tested on Claude Code 2.1.358: both pods load, and `/pod:code` runs the one without the user's edits).
Consequences: this replaces "OpenAFlow ships claude-pod" (2026-11-22) from step 3, and "Pin, not copy" (2026-11-23). A copy goes stale; the human accepts that, because users can edit it. Open: whether status events need a database (the proposal is an event log first). Parked: [same-name-plugins](ideas/same-name-plugins.md).

## 2026-12-25 — The step panel: read a step's instructions beside the run flow (human)
Context: step 2 of [workflows-in-openaflow](ideas/workflows-in-openaflow.md). The options are drawn in [step-panel-choices.html](design-drafts/step-panel-choices.html).
Decision: a click on a step in the run flow opens a read-only panel.
- **Place (1 a):** a panel over the right side, 480 px wide in the drawing. The flow and the Next step card stay behind it. Cost: at 1280 px it covers the last stages, so the user pans the flow to reach them. Not chosen: b, below the flow (it pushes the Next step card down); c, its own page (the flow is gone).
- **Text (2 b):** a short summary, then the sections of the instructions, all closed at first. Not chosen: a, the full text at once (about 2,000 words for the engineer); c, the summary only.
- **A wave (3 c):** two tabs. **Instructions** opens first, and **This run** holds the slices and the wave board link. A step with nothing to add has no tabs. Not chosen: a, instructions only; b, both in one column.
- **Edit (4 a):** at the top, beside Close, once the edit mode exists. It opens its own page. Until then, the panel has no Edit button. Not chosen: b, at the bottom; c, in a ⋯ menu.
- **Sections (5 b):** thin lines, the title at the left, and the arrow at the right. No card: a box inside the panel felt wrong to the human. Not chosen: a, the arrow at the left; c, no lines.
- **Parts:** use shadcn as much as possible, and draw nothing from scratch (the human). The panel is shadcn's Sheet, the sections are its Accordion, and the tabs and buttons are the `Tabs` and `Button` we have. Take the Base UI versions of the two new ones into `components/ui`.
Consequences: three changes to the stock parts, each for a reason:
- **The flow stays usable.** The stock Sheet dims and blocks the page. Use `modal={false}` and `disablePointerDismissal`, and leave out its overlay, so the user can click the next step while the panel is open.
- **Width.** The stock Sheet is at most 384 px wide. The drawing uses 480 px, because the instructions are long.
- **Focus.** Both parts get our focus ring in place of the stock halo, as `DESIGN.md` says.

Add the panel's name and rules to `DESIGN.md` when it is built. The panel names pod's version and the file it shows.

## 2026-12-26 — The edit mode: simple Markdown, with a bar for unsaved changes (human)
Context: step 4 of [workflows-in-openaflow](ideas/workflows-in-openaflow.md). **Edit** in the step panel opens this page. The design and the main options are drawn in [edit-mode-choices.html](design-drafts/edit-mode-choices.html).
Decision: the page has two tabs, **Edit** and **Changes**, and no buttons at the top.
- **Text:** one text field with the whole file, as Markdown. The user can also add, rename, move, and remove sections. Not chosen: one section at a time (the sections stay fixed); text beside a preview.
- **Save and Discard:** a bar at the bottom shows "Unsaved changes", **Discard**, and **Save**, only while there is unsaved text. Discard asks first, and so does leaving the page. Not chosen: three buttons at the top (too many, the human); Save always at the top with a quiet Discard beside it, or with a Discard link under the text; saving while the user types (half a sentence could reach a new session).
- **Changes:** the tab compares the text with pod's original: green lines are the user's, red lines are removed. Not chosen: the comparison inside a section; original and new side by side.
- **Use original:** a button in the Changes tab puts the whole file back, and asks first. Not chosen: one button per section (there are no fixed sections); a list of earlier saves (git has the history).
- **A risky change:** when the user changes a part that tells pod how to write its status, a note says that the board can show a wrong status. The user can still save. Not chosen: a question at each save; locked parts.
Consequences:
- The copy step (step 3) must keep pod's original text, or the Changes tab and Use original have nothing to compare with.
- The step panel takes its sections from the user's file. A link from a step to a section can break when the user renames it, so it falls back to the top of the file.
- New sessions use the text after a save. A running session keeps its own.
- Build it from shadcn parts, as for the step panel. The bar is new: put it in `DESIGN.md` when it is built.

## 2026-12-26 — A PR that changes only pod-docs/ skips the tests (human)

_The folder is `.openaflow/workflows/claude-pod/state/` now. See [the move](#2026-12-26--this-repos-pod-docs-move-to-openaflow-human)._

- **Decision:** on a PR into `main` that changes only `pod-docs/`, both `unit` jobs start, skip every step after the gate, and pass. Every push to `main` still runs every job.
- **Why:** docs-only PRs waited 157 to 241 s for `unit` on Windows. The ruleset `protected` requires both `unit` checks, so the workflow must still start.
- **Full record:** [decisions/ci.md, Decision 7](decisions/ci.md#decision-7--a-pr-that-changes-only-pod-docs-skips-the-tests-2026-12-26-human).

## 2026-12-26 — The workflow on/off switch: the app asks on the Next step card (human)
Context: step 3 of [workflows-in-openaflow](ideas/workflows-in-openaflow.md). A repo can bring its own workflow, and a workflow can run commands, so it starts off. The options are drawn in [workflow-switch-choices.html](design-drafts/workflow-switch-choices.html).
Decision:
- **Where the app asks (1 a):** the repo's Next step card, "This repo brings its own workflow", with **Turn on** and **Read it first**. Not chosen: b, a dialog when the user adds the repo (easy to accept without reading); c, a line at the top.
- **What the card shows (2 b):** the workflow's name, steps, and files, where it comes from, and each command that it runs by itself (its hooks). For a copy of pod, it says "The same as pod <version>", or how many files changed. Not chosen: a, one sentence; c, the full text of every file.
- **Where to turn it off (3 a):** a **Workflows** list in Settings, with a switch for each repo's workflow. Not chosen: b, the ⋯ menu; c, a switch in the header (always in view, but rarely needed).
- **After a change from outside:** when the files change outside OpenAFlow, such as in a `git pull`, the workflow turns off, and the card shows what changed, with **Turn on again** and **See all changes**. The user's own edits in OpenAFlow never turn it off.
- **While it is off:** the user can read its steps. A new session is a plain Claude session.
Consequences: a workflow that the user added in OpenAFlow is on from the start. The switch is saved on the user's machine, never in the repo. The facts can't prove that a workflow is safe: its instructions can also ask Claude to run commands, and those go through Claude Code's normal permission questions.

## 2026-12-26 — Build OpenAFlow with OpenAFlow, in a Nightly version (human)
Context: the human wants to develop OpenAFlow in OpenAFlow, before the first release. Research: [app-channels.md](research/app-channels.md).
Decision: three versions that can run side by side, each with its own name, app ID, icon, and data: **OpenAFlow Dev** from the project folder, **OpenAFlow Nightly** packaged from `main` for daily work, and **OpenAFlow** for releases. The human picked the name Nightly. The details are in [nightly-app](ideas/nightly-app.md).
Options not chosen: one app with folders set by hand (easy to forget, and then a test opens the real data); a separate Preview version now (nobody would use it yet).
Consequences: it is built before v0.1.0. Daily use needs plan `run-from-board`, not the database and not the edit mode. Friends who don't know pod test the app before a public release, because the human knows it too well to see what confuses a new user.

## 2026-12-26 — Each version has its own port, and Dev has its own port claims (human)
Context: the two open questions of [nightly-app](ideas/nightly-app.md).
Decision:
- **Port claims:** Dev reads its own folder, `<temp>/pod-ports-dev`. Nightly and the release read the shared one, `<temp>/pod-ports`. Why: a claim in the shared folder puts its repo on the board, and **Forget this run** can remove the claim. Not chosen: the shared folder for Dev, because a test could then remove the claim of a real run.
- **API port:** one default for each version: 47800 for the release, 47801 for Nightly, and 47802 for Dev. Why: the page keeps its theme, tab, and sidebar width by address, so a version on another's port loses them. A busy default still falls back to a free port. `OPENAFLOW_API_PORT` still wins and has no fallback. Not chosen: one port for all three.
Consequences: pod always writes its claims to the shared folder, so a run that starts inside Dev shows without its claim. The human accepts this. Such a run [stays until its cleanup](#2026-12-26--an-app-run-shows-until-its-pr-merged-and-pod-cleaned-up-also-with-no-port-claim-human).

## 2026-12-26 — Nightly and Dev have their own brand icons (human)
Context: the three versions can be open at once, so people must tell them apart in the taskbar and the tray.
Decision: Nightly is white on violet `#5B3FD6`, and Dev is ink on mint `#5FD3B0`. Both come from the `alvionlabs/brand` repo ([PR #7](https://github.com/alvionlabs/brand/pull/7)), with the same mark as the release icon. To change one, replace its 512 px `icon.png` in `packages/desktop/channel-icons/`, and run `pnpm --filter @openaflow/desktop icons`.
Options not chosen: a different logo for each version (it no longer reads as one product); text or a badge (it blurs at 16 px). The brand repo records the rejected colors.

## 2026-12-26 — Run pod from the board: only app runs, and buttons that type into the live session (human)
Context: the human wants to watch the run flow and act on the Next step card, and never needs the terminal to keep a run going. Plan: [run-from-board](plans/run-from-board.md).
Decision:
- **Only runs that start in OpenAFlow show.** A run from a normal terminal is ignored completely. This replaces the "watch-only" part of 2026-11-11.
- **Current pod only.** No numbered gates, and no guess from the words of a queue note: a `PENDING` never stops a run, and only `BLOCKED` or a finished plan does.
- **One way to move a run on:** the app types `continue`, `go`, or `/pod:autopilot <plan>` into the run's own live terminal. The `claude -p --resume` sends are gone.
- **Safety limit:** Auto-continue never restarts autopilot at its limit, because the user set it. The card shows **Resume autopilot**.
Consequences: Claude's own questions stay in the Terminal tab until the next plan. `Stop` lists the background work (proved with Claude Code 2.1.358 on 2026-12-26), so a normal stop shows at once.

## 2026-12-26 — Defaults for runs, stops, and sends (agent default — override anytime)
Context: plan [run-from-board](plans/run-from-board.md) left these open. Each one is in use now.
- **What hides with outside runs:** Other activity from another terminal, and a one-off run's queue notes once no app session holds one of its agents. The queue file keeps them.
- **How a turn ends:** a compact and Claude's idle notice end nothing, and a subagent's API error doesn't end the main turn.
- **Pod's queue sentences:** a one-way door note stays in the Waiting tab until its PR merged or closed. A `BLOCKED` card shows pod's own words.
- **PRs while pod works:** a manual wave, staging, or one-off PR stays yours. The final PR keeps **Merge**, and the card reads Running.
- **A question from Claude** takes the card after a `BLOCKED` and before a PR, and raises no toast.
- **Which session gets the word:** the one that touched the run last. When it has ended and can't resume, there is no button. An empty conversation never gets `continue`.
- **Resume and the word** are two separate presses.
- **Auto-continue** sends nothing after an error, an interrupt, a Resume, or a `/clear`. It waits 30 s after your last key, with no setting. When a send went wrong, it turns off for that run, and it sends nothing in that session until its next prompt.
- **Typing:** your keys wait up to 3 s while the app types. In doubt, text counts as half typed and nothing is sent. A sent prompt explains an Enter only up to 15 s before it, or in the turn it waited for.
- **After the update:** Auto-continue stays on, but an old send that had failed isn't sent again.

## 2026-12-26 — A press doesn't wait for 60 s of quiet when nothing can still run (human)
Context: the card shows its button as soon as Claude stops, but the send check also waited until the transcripts were quiet for 60 s. In the real run, a press right after Esc was refused with "Claude may still be working". This replaces the agent default "A press waits for 60 s of quiet after a stop".
Decision: a press skips that wait in two cases. (1) The session's last `Stop` lists no background work and no wake-up. (2) After Esc or an API error, which give no list, no agent of the session may still be at work. Every other check stays, and Auto-continue keeps the 60 s.
The end of a subagent after the turn counts as a `Stop` when its own lists are empty, because Claude Code runs short agents of its own then.
In doubt, the 60 s stay: a `Stop` line that was cut or has no lists, any other line after the turn's end, an agent whose transcript has no end and that wrote in the last hour, or an agent that started in the last minute (agent default for these limits).
Options not chosen: keep the wait (the old value); keep the button off until the 60 s are over.

## 2026-12-26 — An app run shows until its PR merged and pod cleaned up, also with no port claim (human)
Context: pod archives a plan before its final merge, and then only pod's port claim kept its run on the board. A task run always needed the claim. The OS can delete that file, and OpenAFlow Dev reads `pod-ports-dev`, where pod never writes. This replaces the agent default "A finished plan shows only while pod's port claim is there".
Decision: when an app session named the plan or holds one of the run's agents, a finished plan and a task run stay until the PR merged and pod cleaned up. A run from another terminal never shows. While a claim is there, its rule doesn't change.
How the board sees it (agent default — override anytime):
- **Cleaned up:** the run's local branch is gone. pod deletes it after the merge. The board reads git's files and never writes there.
- **When the branch stays,** because the cleanup failed: the run leaves once you told pod `continue` after the merge and that turn ended.
- **At the latest,** a run whose PR isn't known to be open leaves 7 days after its last activity. So a gh that gives no answer never keeps a run for ever.
- **A closed plan-complete entry** ends nothing: the final PR says when the plan is over.
- **An open PR** keeps its run, however old it is. A PR closed without a merge keeps it for those 7 days.
Consequences: **Forget this run** shows only when the run would really leave, so not while its PR is open or its cleanup is still to come. Dismiss the session to take such a run off. This narrows [the 2026-11-13 decision](#2026-11-13--forget-on-a-run-whose-pr-waits-on-your-merge-agent-default--override-anytime).
Options not chosen: only a time limit (a cleaned-up run would stay for days); only the session's turn after the merge (that turn can be about something else).

## 2026-12-26 — This repo's pod-docs/ move to .openaflow/ (human)
Context: OpenAFlow runs its bundled pod, and that pod reads and writes only `.openaflow/`. This repo still had `pod-docs/`. The human: "From now on we just use the .openaflow and we don't have to worry about pod-docs anymore."
Decision: move every file of `pod-docs/` to `.openaflow/workflows/claude-pod/state/` now, and set the repo up for the bundled pod. Start pod work in this repo from OpenAFlow only.
Options not chosen:
- **Move later:** the two pods keep working in two places until then.
- **Flows that don't switch folders:** two folders stay.
- **Read both folders:** there are two queues, and each pod misses the other's decisions.
- **A copy:** the two folders drift apart.
Consequences: `/pod:` in a normal terminal no longer works for this repo, because the installed pod knows only `pod-docs/` and would create it again. The human accepts this. The app still supports other repos that have `pod-docs/`. A later task drops that support ([drop-pod-docs-support](ideas/drop-pod-docs-support.md)).

## 2026-12-26 — The sidebar groups runs by repo, and new work starts on its own page (human)
Context: issue [#290](https://github.com/alvionlabs/openaflow/issues/290). The options are drawn in [sidebar-and-start-choices.html](design-drafts/sidebar-and-start-choices.html).
Decision:
- **Order:** runs are grouped by repo, newest first inside a repo. The repos keep a fixed order, so the **+** on each repo stays in place. A folded repo shows an orange dot when one of its runs needs the user. This replaces "newest run on top" across all repos (PR #108).
- **A run in the sidebar (1 d):** a sign and the full name, on as many lines as it needs. No status word. Each status has its own shape, so color is never the only sign: a turning blue ring is running, a solid orange dot needs the user, a red dot with an exclamation mark is blocked, and a hollow gray circle is idle. The name of a run that needs the user is bold. Hover shows the status in words, and screen readers read it. With reduced motion, the ring stands still.
- **Finished runs:** they move to an Archive page, where the user can open them again, so the sidebar shows only runs that aren't finished. The run that is open stays open until the user goes to another screen, and a small notice on its page says that it then moves to the Archive. The Archive link shows how many runs finished since the last visit. It comes with [#289](https://github.com/alvionlabs/openaflow/issues/289), because the app must save runs first.
- **Where new work starts (2 b):** its own page in the main column, from **New session** at the top of the sidebar or from a repo's **+**. It can become the chat page later ([#291](https://github.com/alvionlabs/openaflow/issues/291)).
- **The kind of work (3 a):** small buttons under the text field, with one line of help for the picked one. **Just talk** is the new name of Plain session.
Options not chosen: finished runs in the sidebar with a green check, all of them or only the 5 newest (the list gets long, or needs a second rule); 1 a, one line with the status word (it cuts long names); 1 b, two lines per run; 1 c, a box around each repo; 2 a, a better dialog (chat would replace it soon); 3 b, a list with help for each choice (twice as high).
Consequences: `DESIGN.md` says that a status is a dot and a word. That stays true for the run header and the cards, and changes for the sidebar.

## 2026-12-26 — Sidebar: a deeper indent, and the repo buttons on hover (human)
Context: the human used the new sidebar. A repo and its runs looked like one level, because their names started 2 px apart.
Decision: a run's sign starts under its repo's name. The fill of a run still covers the full width. The **+** and the ⋯ of a repo show on hover, on focus, and on a touch screen. The ⋯ menu also holds **New session**. **New session** at the top always shows. This replaces "the + always shows".
Options not chosen: an indented fill (compared live: the indent of the text is enough); the **+** only in the ⋯ menu (two clicks, and harder to find).

## 2026-12-27 — The app saves each run, with its name, steps, and end (human)
Context: issues [#289](https://github.com/alvionlabs/openaflow/issues/289) and [#306](https://github.com/alvionlabs/openaflow/issues/306). Plan: [real-runs](plans/real-runs.md). It isn't built yet, so the older rules apply until it is.
Decision:
- **A run:** each **Start** makes one, saved in SQLite. A later session on the same plan joins it. A second task in one session gets its own run. **Just talk** makes a talk.
- **Name:** the first line of the user's text, then Claude Code's session title, once. A name from the user is never replaced.
- **Finished:** the PR is merged, and pod's cleanup turn has ended. Work with no PR ends when the user archives it.
- **Session end:** when the run moves to the Archive, and never while Claude works, asks, or may hold half-typed text.
- **Archive** by hand replaces **Dismiss** and **Forget this run**, and deletes nothing.
- **Look:** a step's terminal opens beside the flow, with a smooth transition. The Next step card says **Finished**. The border of the flow box takes a subtle status color: green, red, or orange, and gray otherwise. The status word moves from the title row into the corner of the flow box. The Archive lists runs by day. In the run flow, an empty circle only means "not started yet". A skipped step has a circle with a line, a dimmed card, and its reason. An unknown result has a question mark. Drawings: [look](design-drafts/real-runs-look.html) and [border](design-drafts/real-runs-overview.html).
- **Swappable database:** one interface with providers. The first provider is Node's built-in SQLite, and only its own folder holds SQL.
Options not chosen: `better-sqlite3` or SQLite as WebAssembly as the first provider (native code to ship, or slower with weaker file locks); a JSON file (the runs must move later); end the session at once (it cuts off pod's last question); guess the end of work with no PR (the app can't see a question in plain text); no status word (color would be the only quick sign); the full border color (it competes with the step); a side panel or a terminal inside the flow; a notice on top or a last step in the flow; the Archive by repo or with a preview.
Consequences: when it is built, it replaces the 2026-11-05 rule that a merged run stays until its port claim is freed, the 2026-11-13 Forget decision, and the end rules of PR #304.

## 2026-12-27 — The run flow shows agents, with a stack and a side panel (human)
Context: plan [real-runs](plans/real-runs.md), after sprint `run-steps`. The flow still showed sprints and waves, which are pod's words. The options are drawn in [agent-cards-choices.html](design-drafts/agent-cards-choices.html), part "The design". Sprint `agent-cards` builds it.
Decision:
- **Steps:** each agent is a card: Researcher, Plan, Engineer, Reviewer, Merge. An icon and a name say who does it.
- **Several engineers:** a card for each one that isn't finished. Two or more finished ones go on a stack with a number, with the last one on top. One finished engineer is a normal card. One that waits, needs the user, or failed never goes on the stack.
- **Shared background:** a quiet box behind the engineers, with one arrow in and one out. With only one card or one stack, there is none.
- **Arrows:** the path that is done is bright, and the path ahead is faint. Work that goes back has one arrow back, with the reason and the round.
- **Done, but waits:** a half circle, and it says for what.
- **Side panel** (_the log is replaced on 2026-12-30, see [a card opens the terminal](#2026-12-30--a-card-opens-the-terminal-in-every-state-and-its-log-is-gone-human-with-agent-defaults)_): a click on an agent opens its live log, with a link to Claude's terminal. A click on the stack lists the finished engineers. A click on an orange agent opens the terminal, ready to type. Later, an agent can have its own terminal in that panel.
- **Who asks:** if the app can't tell which engineer asks, all working engineers turn orange.
- **Start:** the flow shows the Start step until the first agent starts.
- **General parts:** cards, arrows, stacks, and the background know no way of working. Only pod's translator knows pod's words.
Options not chosen: sprints and waves, frames, or one Build card (they show how pod groups the work, not who works); one card for the kind of agent; one card with a row for each engineer (smaller, but an engineer is no longer its own card); a small "5 engineers done" card; a line to each card, curves, or brackets; two arrows between the cards, or a new card for each round; only text or a label for who does a step; a reviewer that waits shown as running, or with a gray check; the empty circle for a skipped step; one shared terminal for all cards.
Consequences: the sprint and the wave leave the run flow. The wave board still shows them. This replaces the stages and the "Start is always first" rule of sprint `run-steps`.

## 2026-12-28 — The run flow box is 500 px high by default (human)
Context: with a stack and three engineers at work, the flow didn't fit the 400 px box, and the last engineer was cut off.
Decision: 500 px by default. The handle still sets 300 to 600 px, and a height that the user set stays.
Options not chosen: keep 400 px (an engineer at work is hidden); let the flow open at 65% zoom (the text is too small).
Consequences: the Next step card sits 100 px lower.

## 2026-12-28 — The stack of finished engineers steps diagonally (human)
Context: the stack showed the edges of two cards straight under it. The urgent banner has a stack too, which steps down and to the right.
Decision: the stack of the run flow looks like the banner's: one card behind it for two engineers, and two from three on, 6 px each. Everything that you can press shows the pointer, by one rule in the base layer.
Consequences: the top card of a stack is up to 12 px narrower than the cards below it. The approved draft shows the older stack.
Shared part: the banner and the run flow both use `StackLayers` (human, PR #324). shadcn has no such part. Not chosen: pseudo-elements (long class names in Tailwind) and layered shadows (two that must match for each card with a border).

## 2026-12-28 — More room for the flow beside the side panel, and Claude's logo (human, with agent defaults)
Context: the human tested the side panel. The flow had 320 px, about 30%, and "the terminal is too dominant here". The cards had a general star for Claude, and the human asked for the real icon.
Decision:
- **Width:** the flow takes 40%, and 320 px at least. The panel takes the rest. The human tried it with a real Claude session: "it looks good now". PR #325.
- **Logo:** Claude's own logo, from Simple Icons, because lucide has no logos of products. It is one drawing in `ClaudeIcon.tsx`, with no new package.
- **Its color (agent default):** the gray of the text beside it.
Options not chosen: 50% for the flow (a terminal then gets only about 70 columns); Claude's brand orange (orange means "needs you" on this page).
Consequences: another AI (#298) brings its own logo.

## 2026-12-28 — A run that you archived by hand can come back (human)
Context: **Archive** by hand takes a run out of the sidebar with one press. The sprint had no way back.
Decision:
- **Message:** after **Archive** by hand, a short message says that the run moved to the Archive, with a link to it.
- **Restore:** the Archive page of a run that the user archived by hand has a **Restore** button. The run comes back to the sidebar with the same name and sessions. When its session has ended, it comes back stopped, with **Resume**.
- **A finished run** has no **Restore**.
Consequences: the rule "an ended run is never reopened" has this one exception, and only the user starts it.

## 2026-12-28 — Defaults of plan real-runs (agent default — override anytime)
Context: the plan left these points open, and the engineers picked a value for each. The human can change any of them with a small task.
Decision, by sprint and slice:
- **saved-runs:** defaults for saved runs. A small pencil button beside the title also renames, because a double-click doesn't work by keyboard. A name has 120 characters at most. Only a run that you start with **Start** takes Claude's title. When a new session joins a saved plan, its own empty run is folded into that plan's run.
- **saved-runs:** running OpenAFlow from source needs Node 22.13 or later, or 23.4 or later, because older versions have the built-in database only behind a flag. The desktop app brings its own Node, so its users see no change. An older Node still starts the server, but saves no runs.
- **saved-runs S1:** defaults of the run store. A store that can't be read gives an error, never an empty list, so runs don't look deleted. A store that could not open stays off until the app restarts. A call waits up to 1 second for another server's write. When a file is damaged, one server at a time replaces it: another one waits up to 3 seconds, then runs without saving until its restart. A small file `runs.db.lock` stays after that.
- **saved-runs M1:** defaults for how a saved run shows. The small line of a plan run is `repo · Plan · the plan's own title · started …`. A run with no plan yet shows `repo · the kind of work · started …`. When two runs share a session, it counts only for the run it touched last, and the other one reads idle with a "Nothing to do" card. A plan that you start today shows "1 min ago", not a date.
- **saved-runs K1:** defaults for joining and naming runs. A session that moves on to a second saved plan joins that run too. When an empty run joins a plan's run, a name that you gave goes along, unless the plan's run already has one from you. A run that you start with no text still gets Claude's title. A long title is cut to 120 characters.
- **saved-runs U1:** defaults of the page and the sidebar. A run with no plan sorts by its newest activity, like other runs. When your run joins another run, the page keeps the terminal that you were looking at. After **Dismiss**, a run with no plan leaves the list, and its repo's page opens. When runs can't be saved, one line above the page says so, and sessions still work.
- **saved-runs R1:** defaults of the rename. When the app can't save a new name, the old name comes back, a message says so, and the text that you typed is gone. When the whole window loses focus, the field stays open and saves nothing. On a narrow page, the pencil takes 32 px from the title, so a long name can need one more line.
- **run-steps:** defaults of the live flow. When Claude's turn ends in a talk, the talk reads idle; other work reads "needs you". A step that waits on a PR opens no terminal: the Next step card has its **Merge**. **Open terminal** on that card opens the terminal beside the flow when a step is orange, else the Terminal tab. In a narrow column, the terminal goes under the flow. The progress strip also shows on task runs. **Replied go** reads done once a sprint is drafted.
- **run-steps F1:** defaults of the flow box. A repo that needs a pod update gets the orange border, and one that can't be read gets the red one, like their dots. A large flow opens a little smaller, at 97% in place of 100%, so no step lies under the status word.
- **run-steps M1:** defaults after you answer a blocked run. The answered note reads "answered", in gray. Under autopilot, a wave's PR goes back to pod as soon as you answer, so its **Merge** button leaves, unless Claude has stopped. When an engineer still works but Claude's session has said nothing yet, the run reads running, and the card can still offer **Send continue**.
- **run-steps G1:** defaults of the live steps. When a blocked run's Claude asks something, its step is orange inside the red box, because you can answer it at once. A step with an unknown result doesn't count as done in the progress strip. An agent that says nothing for a long time stays live while its run works. Research that left no report shows a question mark, not "skipped". The first box of a new run has the heading `Run`.
- **run-steps T1:** after **Start**, the terminal opens beside the flow, not in the Terminal tab. Otherwise the page scrolls down to the terminal, and the new flow is out of view at the moment when it first shows. In a narrow window, the terminal is under the flow.
- **run-steps T1:** defaults of the terminal beside the flow. **Open terminal** in the Waiting tab follows the same rule as on the Next step card. After the split opens or closes, the flow chooses its view again, so a place that you had moved it to is not kept. The wave board and back keeps the split open; another run, Settings, or a reload closes it. While the split moves, the terminal's box is empty for 200 ms.
- **run-end:** defaults of the end of a run. (1) When you archive a run that still works, and you confirm, its Claude session ends too. (2) A session that can't end safely stays open on its repo's page. The app tries again each 30 s, until you type a prompt there. (3) An open PR from a staging branch to `main` keeps a run from being finished. (4) An archived run shows its steps, PR, and last screen, but no agent logs. Only one that you archived by hand can come back, with **Restore** (your decision of 2026-12-28). (5) The quit box also names a run that waits for you while Claude rests, such as for a merge. (6) A finished run moves to the Archive only while the app's page is loaded, also in a hidden window. (7) After the update, runs that merged before can move to the Archive and raise its count once.
- **run-end M1:** defaults of when a run is finished. A plan with sprints left finishes only when its local branch is gone, because `continue` can also start the next sprint. When GitHub gives no merge time, or hasn't answered about a staging PR, the app waits, because **Finished** is never taken back. A session that has done nothing yet counts as at work. A run whose plan file is gone stays in the list and says so. Open notes show under the Finished card, and don't stop it. A run with no plan is named by its kind of work, such as Research.
- **run-end E1:** when the app can't tell if a session still holds work, it keeps the session open, and the quit box asks about it. This is so when a turn ended with no list of its background work (an older Claude Code, or right after you pressed Esc or ran `/compact`), in the first minute of a program with no prompt yet, and while an agent may still work after an Esc or an API error, for 1 hour at most.
- **run-end:** defaults of **Restore** and of the message after **Archive**. When a newer run of the same plan or task is in the sidebar, **Restore** is refused and says so. A run that you had dismissed before the update, with no session left, has no **Restore**. A run that you archived by hand after it finished has none either. A restored run has Auto-continue off. The message stays about 8 seconds, and its link opens that run in the Archive.
- **run-end A1:** defaults of the Archive page. The `new` tags stay while you are in the Archive, also when you open one run and come back. Only the list marks runs as seen, so a run that you open by its own link stays new. A run that finished, but that you archived by hand, says "Archived by you" and has no green sign. When a restored run can't show in the sidebar, for example because its repo was removed, the page says that it opens when it shows there.
- **run-end Q1:** defaults of the quit box. Its title is "1 session may not be finished. Quit ends it." Each line has the run's name and one reason: Claude works, waits for you, text may not be sent yet, or the app can't tell what it does. Sessions that are done are ended too, and the box doesn't name them. When a session starts or begins to work while the box is open, a second box asks again.
- **run-end K1:** defaults of moving a run to the Archive. The app answers at once, and the run's session ends a moment later. When a change can't be saved, nothing happens, and the app says to try again. When Auto-continue can't be turned off, the run isn't archived. A restored run with no plan stays its own run, also when its session worked on another plan meanwhile.
- **run-end w2-fix (in use: a):** in a window of 1280 × 900, a press on the **Terminal** tab opens the terminal under the window's edge, so you see it only after you scroll. It was so before this sprint. (a) Keep it. (b) Scroll to the terminal on the press, as **Open terminal** does already.
- **run-end U1:** defaults of **Archive** on the run page. **End the session and archive** is a red button, and its dialog warns that text you didn't send goes away. A failed **Archive** shows its error where you pressed. With no other run in the sidebar, the repo's page opens. A run whose PR was closed without a merge says that only you can say if it is finished. In the browser version, the Finished card has only **Open PR**.
- **run-end C1 (in use: a):** a repo that is in the sidebar only because of an old port claim file stays there with "No runs yet", and you can't remove it in the app. **Forget this run** was the only way to delete such a file. pod deletes it at its cleanup. (a) Keep it. (b) Let **Remove repo** delete the leftover claim files of that repo too.
- **run-end C1:** defaults of the first start after the update. Each run that a port claim names, and that you started in the app, gets a record, also an old finished plan. It moves to the Archive when GitHub says that its PR merged, or when you archive it. A task shows while its local branch is there, also with no agent at work.
- **final review (in use: a):** you can go on typing in a session whose finished run moved to the Archive already, because a session with unsent text stays open. When that session closes later, also by a quit, no page shows it any more: no **Resume** and no **Restore**. Claude keeps the conversation, and `claude --resume` in a terminal opens it. (a) Keep it. (b) When you type a prompt there, the session gets a run of its own, a talk, with its own page and **Resume**.
- **plan-fix:** defaults of the review fixes. When archived runs left more than one session open, the repo's page has a list to pick one, with its start time. The status of that page follows only the newest session, so an older one that asks something shows only in the list. When a plan gets another sprint after its PR merged, its Merge card waits again.
Consequences: nothing waits for an answer. The value in use is what the app does now.

## 2026-12-28 — Three choices after plan real-runs (human)
Context: the plan's hand-back left three points for the human, each with a recommendation. The human: "go with your recommendation".
Decision, to build as one small task after the plan's merge:
- **Terminal tab:** a press on the tab scrolls the page to the terminal, as **Open terminal** does.
- **A session that goes on after its run was archived:** when the user types a prompt there, the session gets a run of its own, a talk, with its own page and **Resume**.
- **A repo that only an old port claim lists:** **Remove repo** also deletes the leftover claim files of that repo.
Options not chosen: to keep each as it is (a terminal out of view, a session that no page shows once it closes, a repo that can't be removed).
Consequences: until the task is built, the values under "Defaults of plan real-runs" stay in use.

## 2026-12-28 — A card that works shows the sidebar's turning ring (human)
Context: a working card had a blue dot that got brighter and dimmer. The sidebar had a turning ring for the same state. The human approved the drawing [final-review-words.html](design-drafts/final-review-words.html). Built on 2026-12-29.
Decision: a card that works has the sidebar's ring, as large as the other signs of the cards (16 px). With reduced motion it stands still. Every flow gets it, not only pod's.
Options not chosen: a larger ring (then all signs must grow); a glow (too fancy); a light that runs around the border (too restless for long work).
Consequences: the status word in the corner of the flow box keeps its dot.

## 2026-12-28 — The final review, and an arrow back that counts from the second time (human, with agent defaults)
Context: beside 23 engineers, the arrow said "sends work back, 2 rounds at most". The human then expected a reviewer for each engineer. The drawing is [final-review-words.html](design-drafts/final-review-words.html), pictures 1 to 7. Built on 2026-12-29.
Decision:
- **Name:** in a plan, the card is **Final review**. It says "the whole plan", "waits for the fixes", "checks the fixes", "passed", or "1 problem left" in orange. In a one-off run it stays **Reviewer**.
- **Arrow:** "fixes, if needed", then "2 fixes needed" in blue, then "2 fixes made". It counts only from the second time on: "1 fix needed · 2nd time". When the review found nothing, the arrow is gone at the end.
- **A problem left in a one-off run (human, 2026-12-29):** the same as in a plan. Only **Reviewer** is orange, and Merge says "not started" until a review passes. The Next step card still offers **Merge**.
- **No "round"** in the flow.
- **Any flow** can use the arrow and its count. Only pod's translator knows pod's words.
- **Agent defaults:** with no number, the words are "problems left" and "fixes needed". A fix that never handed back stays "needed". A fix that no review checked says "fixes not checked", in orange, once pod hands over. "In orange" means the sign and the border: status colors never color text.
Options not chosen: a limit that shows from the start (it caused the wrong picture above); a new card or a new arrow for each time (the flow grows); Reviewer and Merge both orange in a one-off run (it doesn't show what comes first).
Consequences: this replaces "the reason and the round" in the decision of 2026-12-27. **Try again** and **Skip and merge** come with issue #292.

## 2026-12-28 — The stack says "all tests passed" only with proof (human)
Context: the drawing [final-review-words.html](design-drafts/final-review-words.html) shows "all tests passed" on the stack of finished engineers. The human wants these words only with proof. Built on 2026-12-29.
Decision:
- **Any flow** can give a stack words of its own (`stackSays`). Without them, the stack keeps the title of the last work.
- **Proof** is a record that the project's whole test command ran on the wave's merged code, after the last engineer of the wave ended, and that it passed. A failed run, or a new engineer after it, ends the proof.
- **Pod's flow shows the title for now.** No data that the app can read is such a proof.
What is not proof, checked on real runs:
- An engineer's report, a merged wave PR, or a finished sprint row: each only says so.
- The orchestrator's test command: in all 24 calls found, a pipe, a `;`, or a `&` hides the exit code, so a failed run also reads as a success.
- Green checks on a wave PR: this repo's wave PRs run no CI. "Pass" also counts skipped jobs, and it doesn't say which checks ran.
Options not chosen: to read the words from test output or a PR's text (a guess, and different in each project).
Consequences: pod must record the result of the wave's tests before the words can show.

## 2026-12-29 — Only cards have a colored border in the run flow (human)
Context: when a run needed the user, orange showed on the flow box, on the card, and in the corner. The human found that too many colored borders. The drawing is [flow-border-choices.html](design-drafts/flow-border-choices.html), option b.
Decision: the flow box always has the plain border, also for a finished or an archived run. A card that works has a softer blue border, one that needs you orange, and a blocked one red. The folded flow's line keeps its color, because no card shows there.
Options not chosen: a glow around the box (too much color, and unclear in the light theme); no blue at all (the human wants the working card to stand out); the full blue (as strong as the orange).
Consequences: this replaces the colored border of the flow box in the decision of 2026-12-27.

## 2026-12-29 — The run flow is the page: no Next step card, no chat screen of our own (human)
Context: the Next step card was wrong too often, such as "Nothing to do" while a merge waited. The drawing is [flow-only-page.html](design-drafts/flow-only-page.html). Not built yet: issue #292.
Decision: a click on a card opens its terminal, and the user answers there. A card with no terminal has its own button, such as **Merge**. After the merge, the Merge card shows the cleanup. The Next step card goes away once each of its actions has its new place, and the states come first.
Options not chosen: to repair the Next step card (it repeats what the flow says); our own chat screen for now (it must rebuild questions, images, and commands, and it is not clear if it may use the user's subscription); a separate card for the cleanup.

## 2026-12-29 — A new session is a talk, unless you pick a skill (human, with agent defaults)
Context: issue [#290](https://github.com/alvionlabs/openaflow/issues/290), section "Found after the first version". **Just talk** promised something false when the text began with a command. A long text lost its end without a word.
Decision:
- **No Just talk button (human):** nothing is picked at first, and the text starts a talk. The skills are optional, under "Use a skill". A second click clears one.
- **Name (agent default):** a talk with no other name is called **Talk**. The Archive shows older talks with this name too. A name that the user typed stays.
- **Commands in the text (agent default):** a text that starts with a skill's command, such as `/pod:task`, is saved and logged as that skill. Claude gets the text as typed.
- **Limit (agent default):** a text can have 10,000 characters, before 2,000. Page and server use one number and count the same way: an emoji is one character, and spaces at the ends don't count. A longer text stays whole, the page says by how much it is too long, and **Start** is off.
- **Why 10,000:** the text is one argument of `claude`. Windows takes 32,767 units for the whole command line, and a character takes two at most, so about 12,000 stay for paths and flags. Linux takes 128 KiB for one argument, and the text has 40 KB at most. `cmd.exe` takes only 8,191, but the text never goes through it: the user then types it in the terminal.
Options not chosen: 2,000 as before (too short for a pasted report); more than 10,000 (little room is left on Windows); a file or typed keys for a longer text (a second way to start, and it can fail in new ways); to refuse a skill when the text starts with a slash (it stops a text such as "/login returns 500").
Consequences: this replaces **Just talk** and the picked kind in the decision of 2026-12-26.

## 2026-12-30 — A run's state says only what is known: background commands (human, with agent defaults)
Context: issue [#292](https://github.com/alvionlabs/openaflow/issues/292), "The states must be true first". Claude's turn had ended, and only the server of a test page was open. The run stayed "running", and the card said "Nothing to do".
What Claude Code 2.1.358 sends, recorded: a `Stop` lists a command as `type: "shell"`, an agent as `type: "subagent"` with the id of its transcript, and a wake-up in `session_crons` with `schedule` and `next_fire_at`. Not recorded: a wake-up from another tool than `CronCreate`, any other type, and what a new conversation lists after a `/clear`.
Decision:
- **Only a `shell` is no work (human).** An agent, a wake-up, or a type that the app doesn't know is work.
- **The turn has ended (human).** The run offers what you can do now, and the card says "Still running: 1 background command". The line goes away with a new turn, a newer list, or the end of the session. After an Esc, an error, or a cut line nothing lists the commands, so the card names none.
- **Your press goes out.** Auto-continue sends nothing while a command may run, also after a quiet minute, an Esc, an error, or a `/clear` (human). Only a newer list of the same conversation, or Claude Code's note about that command, ends the wait.
- **The app never ends a command without asking (agent default).** **Archive** and quit say that a background command still runs, and a run that leaves by itself keeps its session.
- **Autopilot with a command left (agent default)** doesn't say that it stopped at its limit: it may wait for that command.
- **A `continue` whose turn left a command (agent default)** doesn't prove the cleanup: the command can be the cleanup, and a finished run stays finished.
Options not chosen: to read from the command if it is a server or a test (a guess); to hold a press too (a server would block the user for hours); to show the command's text (the Board holds no text of a session).
Consequences: a long test that Claude waits for also reads "needs you". The app can't tell the two apart. Auto-continue can wait for good on a command that ended without a word after a `/clear`.

## 2026-12-30 — A merged PR always reads merged (human, with agent defaults)
Context: the same issue. gh had the merge, but a run that still read "running" wrote "Claude finishes up" over its Merge card, and no view named the merge.
Decision:
- **One field, `RunSummary.merged`,** says it for the sidebar, the status word of the flow, and the Next step card.
- **At rest the run reads "merged",** with the green check. While Claude works on, it reads running, the card's title is "PR #7 merged", and the sidebar's word adds "PR merged".
- **The Merge card keeps what the user did (agent default):** it can have the turning ring, but its words stay.
- **A wave's merged PR (agent default)** stays in the flow, done, until pod writes it down. Each PR of a wave has its own card, so one that is still open shows beside it.
- **A reply card wears the state of its run (agent default).** Before, it said "Needs you" beside an idle run.
- **gh is asked each 30 s, also in the first minute.** Before, the second question came after 60 s. While gh has not answered about a run's PR, and its engineers are done, the Merge card says "PR not checked yet". The banner about gh stays as it is.
Options not chosen: to show a merged run as "needs you" until the cleanup (it hides the merge behind orange); as "finished" (pod didn't clean up yet).
Consequences: the cleanup on the Merge card comes with part 2 of the issue.

## 2026-12-30 — What a session says of its agents counts before their transcripts (human, with agent defaults)
Context: issue [#289](https://github.com/alvionlabs/openaflow/issues/289). One session had an engineer in each of two runs. "stop" ended both, and one row kept the turning ring.
The cause, from the real files: a stopped agent gets no `SubagentStop`, and its transcript ends with an interrupt and no end. Its note says `killed`, and the next `Stop` lists nothing. The session counts for one run only, so that run read "stopped". The other run had no session, read the transcript alone, and stayed "running" for up to 30 minutes, or an hour in a plan.
Decision:
- **`AgentRun.work`** is the one place that says it. `over`: the note, a newer list that leaves the agent out, a turn that ended with no agent left, or the end of its program. `on`: the newest list names it, however long it is quiet. After a `/clear`, a list of the new conversation that leaves the agent out ends `on`, and proves no `over`. With neither, the age of its last write decides, as before.
- **An agent that writes again counts as at work again.**
- **A run whose session counts for another run (agent default)** reads that session's turn, but only when its own newest agent wrote no end. A question counts for it only when one of its own agents asks.
- **Not sure (agent default):** an idle run that began and didn't merge, with nothing that says how it goes on, says "Not sure if Claude still works on this", with **Open terminal**, in place of "Nothing to do".
Options not chosen: a shorter wait for a quiet agent (an agent in a long test would read as stopped); to give the session to both runs always (a run that was done long ago would need you each time that the session stops).

## 2026-12-30 — a handle between the flow and the side panel, and no line over a live terminal (human)

Context: the user wanted to change how wide the terminal is, and found the line "Live · claude in <folder>" over it unnecessary.
Decision:
- **A handle in the gap** changes the widths. The flow keeps 320 px and the panel 432 px, so both stay readable. Together with the gap, that is the 768 px from which the two are side by side.
- **The browser remembers a share, not pixels** (agent default), one for all runs, so it fits every window.
- **A live terminal beside the flow has no line over it.** The flow and the sidebar already say how the session is. Close is over the terminal's top right corner, where it can cover a few characters. The Terminal tab keeps its line.
- **A terminal that ended** has the title "Terminal" beside Close (agent default), so Close doesn't cover the stop bar.
Option not chosen: a row for Close alone. It takes a line from the terminal.

## 2026-12-30 — The card of a running talk doesn't say how it started (human)
Context: the Next step card of a running talk said "It started with no prompt.", also when the user typed a text on the New session page.
Decision: only a session that a skill started says "It started with `/pod:…`.". A talk has the title alone.
Option not chosen: to say "It started with your text" (the Board holds no text of a session, and the sentence helps with nothing).

## 2026-12-30 — The Start card of an open talk is at rest, not done (human, with an agent default)
Context: the human tested PR #343. The Start card had the green check as soon as Claude answered, and also in a new session with nothing typed. It looked finished while the talk was open.
Decision:
- **A quiet gray dot (human)** while the session is open and Claude rests, as for "idle" in the corner of the flow. The words stay. The green check comes only when the session has ended.
- **A state of its own, `idle` (agent default).** A saved flow never has it, because the end of a run ends its sessions.
Options not chosen: the half circle of `held` (it is blue and says that the card waits for something, and nothing is due here); the empty circle (it means that nothing began).
Consequences: a screen reader says "idle" for the card, the same word as in the corner.

## 2026-12-30 — A step card names a background command, and shows no ring for it (human, with agent defaults)
Context: the human tested PR #343 and expected a sign on the step card: "because I might miss some background job running". Only the Next step card named the command.
Decision:
- **One more line on the card where the run is now (human):** "Still running: 1 background command". Its words and its source are those of the Next step card (`stillRunning`), so the line comes and goes in both at once. The sign of the card stays.
- **On a stack (agent default),** the stack has the line, whichever of its cards is on top.
- **The folded flow of a narrow page doesn't have it (agent default):** the Next step card right below says it.
Option not chosen: the turning ring and the word "running" for a command alone. The server of a test page would keep the run on "running" for as long as it is open, which is the bug that PR #343 fixed.
Consequences: a card with the line is two lines of text higher. An archived run never has it: the end of a session ends its commands.

## 2026-12-30 — A session starts at once, and a silent one is orange (human, with agent defaults)
Context: issue [#342](https://github.com/alvionlabs/openaflow/issues/342). Each session of a set-up repo asked to trust the app's own workflow folder, and the answer held for that session only. The cause was `--add-dir`.
Decision:
- **A permission to only read replaces `--add-dir` (human):** `--allowedTools "Read(//<workflow>/**)"`. The rule that denies edits stays. New session, Resume, and the preview in Settings use the same flags.
- **It adds one permission and takes none away.** The [docs](https://code.claude.com/docs/en/permissions) say that Claude Code "combines the permission rules from every settings level and from command line arguments", and that deny and ask rules come before allow rules. A test with claude 2.1.358 agreed.
- **Through cmd.exe the read rule goes in the settings file (agent default),** beside the edit rule. A command line of cmd.exe can't carry it.
- **The app resolves links in the folder's path (agent default).** An allow rule doesn't hold through a link, and `--add-dir` did.
- **The limit stays at 10 s (agent default).** Real starts of claude 2.1.358, from the start to its first signal: 0.1 s warm, 0.3 s from a cold disk, 1.6 s with 80 busy loops on 20 cores, and 2.4 s for a Resume of a 48 MB conversation on that busy machine. The app's own records on the user's machine: 0.3 to 4.7 s. The stuck ones: 518 and 611 s.
- **The page shows the orange at 10 s (human).** The rule was there, but the page looked at the clock only each 30 s.
- **The words claim no cause (agent default):** the step says "may ask before it starts", and the card says "Claude may wait for you in the terminal". The app can't tell a question from a slow start.
- **A start that carried a prompt reads running until the prompt's line comes, for 10 s at most (agent default).** The app's records have up to 0.4 s between the first signal and the prompt, and a busy machine 1 s. The run turned orange in between. The record says only that there was a prompt, never its text. A Resume, a `/clear`, and a start with no prompt wait at once.
- **After those 10 s the run is orange, also a talk, and says "Claude hasn't taken your message yet" (agent default).** The user's own `SessionStart` hooks can hold the prompt back, so the card says "It may still be starting. Open the terminal to see what it does.", and nothing says to type the message.
- **A talk that starts with a slash command waits for no prompt line (agent default),** unless it is a `/pod:` command or a path such as `/home/x is broken`. Real claude 2.1.358 sends no line for `/help`, `/cost`, `/model`, and an unknown command. It does send one for a command that the user made, and for `/tmp is full`, and the app can't tell them apart. So such a talk reads idle until a line comes, if one comes: a moment later, or after the user's own `SessionStart` hooks. Not chosen: a list of Claude's own commands, which would go stale.
- **Such a talk says "Claude has your text" (agent default),** and the card adds "Open the terminal to see what it does." Both are true for `/help` and for a command of the user's. The record says in one field, `startText`, that the start had a text and which kind (`prompt` or `slash`), and never the text.
- **A talk that starts with `/clear` asks for a first message (agent default).** Claude clears the conversation at once, so it is empty.
- **A start that the terminal doesn't answer in 30 s is orange (agent default):** "The terminal didn't answer", then "Claude may still start. If it doesn't, quit OpenAFlow and start it again." The next start of the app settles the session. The route and the views read one limit, `START_ANSWER_MS`.
Options not chosen: a longer wait before the server sends a Board (every change would show later); to drop the record of a start with no answer (a late answer would be a session that no view shows); to copy the workflow to a permanent folder (Claude asks there too, and the copy needs updates); to write the trust into Claude Code's own settings (the app must not answer a safety question for the user); a wider permission for `cp` and `node` (they asked before too, and only the human widens it); a clock that ticks each second (the whole page draws again each time).
Consequences: a user or an organization that turns on `blockReadsOutsideWorkingDirectories` or `allowManagedPermissionRulesOnly` gets refusals or prompts for the workflow's files, which `--add-dir` didn't give.

## 2026-12-30 — DESIGN.md holds only the shared rules, in Google's format (human)

Context: `DESIGN.md` grew from about 900 to 9,700 words in December. Each decision added lines about one feature, and each agent had to read all of them before a UI change.
Decision: `DESIGN.md` follows Google's DESIGN.md format: tokens first, then the rules that every screen shares. How one feature looks and behaves moved word for word to its file in `feature-details/`, section **On screen**. The names of the parts are in `docs/design/names.md`, and the Tailwind and CSS rules in `docs/design/styling.md`.
Consequences: a rule for one feature never goes in `DESIGN.md`. The tokens there repeat `tokens.css`, so `test/design-colors.test.ts` fails when the colors differ.
Option not chosen: only shorten the old file. It would grow again, because nothing said what belongs there.

## 2026-12-30 — A card opens the terminal in every state, and its log is gone (human, with agent defaults)
Context: issue [#292](https://github.com/alvionlabs/openaflow/issues/292). Only a card that asked something opened the terminal. Any other card opened a log such as "Bash: command · command → ok", which told the user nothing. A press that moved a little dragged the flow, so the click was lost.
Decision:
- **A click on any card opens Claude's terminal beside the flow (human),** in every state, while the run has a session. A session that ended shows its last screen with **Resume**. Several cards can open the same terminal for now.
- **The log is gone from the side panel (human).** This replaces that part of the [decision of 2026-12-27](#2026-12-27--the-run-flow-shows-agents-with-a-stack-and-a-side-panel-human). The list of a stack stays, and its rows open nothing. The engineer view on the wave board keeps its log.
- **A press that starts on a card never drags the flow (human).** A drag on the empty background does.
- **Which terminal (agent default):** the session that the card waits in, else the one that started its agent, else the run's own: the newest open one, else the newest.
- **The same card closes it (agent default),** as before. Another card of the same session keeps the terminal and takes the mark.
- **A stack counts as a card for the drag (agent default),** and so do a card that is no button and a press with the middle button. The shared background of a slot counts as empty background.
- **With no session, and in the browser version, a card is no button (agent default).**
Options not chosen: the log below the terminal, or behind a link (it says nothing that the user needs); rows of the list that open the terminal (all rows would open the same one); a longer distance before a drag starts (a card could still move away under a click); the terminal that showed last for a card with no agent (the same card would open another terminal each time).
Consequences: the browser version no longer shows what an agent of a card did. The engineer view on the wave board still does. The Merge card gets its own button in a later task.

## 2026-12-31 — A run has its own ID, a step ends with a form, and pod becomes a flow from our own fork (human)

Context: the app knew a run by its branch or plan name. When an agent used a new branch, one job showed as two rows. PR #356 tried to tie agents to runs by their commands, and its reviews kept finding wrong cases.
Decision:
- **A run is known by its own ID,** from Start. Its sessions, agents, branches, and PRs belong to it. A run can have several sessions, and a session can belong to a step, so that each step can have its own terminal and AI later (issue #357).
- **A step ends with a form,** such as `result: pass, problems: 0`, and the app reads no result from an agent's text. The app decides what comes next, the rounds, the merge, and the cleanup (issue #297).
- **OpenAFlow gets its own fork of claude-pod, as one of its flows.** Pod's rules for a job stay, as the text of each step. The rules for what comes next move to the app (issue #299). claude-pod goes on as a plugin for Claude in a normal terminal.
- **Order:** the run's ID, then the form, then the app starts the steps, then the fork. Until then the app bundles claude-pod, pinned, as today.
Consequences: this replaces "claude-pod's own repo stays the one source" (2026-11-22), and its rejection of a fork, from the moment of the fork. A fork was rejected because each fix is made twice. That cost is now accepted: claude-pod serves one AI and leads the flow itself, while in OpenAFlow the app leads and several AIs work together. The app still says "not sure" where no signal exists: a background command that could be a server or a test, a silent start, an agent that was stopped with no end, and a run started outside the app.
Options not chosen: go on with guesses that are more careful (each repair of #356 brought a new wrong case); fork now (two copies that do the same).

## 2027-01-01 — One session is one run (human)

Context: issue [#357](https://github.com/alvionlabs/openaflow/issues/357), step 2. Work that moved to another branch, or a side task, made a second row for one session.
Decision, in the user's words: "let's keep it simple like this, everything I type or work in a claude session A belongs to session A, don't make any other run which confuses me".
- All agents, branches, plans, and PRs of a session belong to its run. The run has one row.
- Each PR of the run has its own **Merge**. The run is finished only when none is open.
- Work after the end makes the same run live again.
- The general rule, in the user's words: "everything I type in a terminal in a specific run, will belongs to that run, no magically create a new run or new row in the sidebar".
- While any engineer of the run works, no PR of its task branches shows **Merge**. In the user's words: "I don't like guessing so any follow-up task should go into the PR that we are opening in the run". Pod still picks the branch, so the app can't force that, but it no longer guesses which PR an engineer works on.
- Auto-continue stays as the user set it when a run goes by another name. In the user's words: "No, keep everything as-is, no magically turning off". Only the Archive turns it off.
- A run stays open when a task ended with no review, or when its branch never got a PR, so you can come back and go on.
- This replaces "When a run is finished, its session takes no new job" from issue [#326](https://github.com/alvionlabs/openaflow/issues/326). It also replaces the new run for a session that goes on after the Archive (2026-12-28).
Agent defaults:
- A run with a plan goes by the plan, also when a task came first.
- When the name changes at a stop, the word for the new name's stop is yours to send: a press of **Continue**. The next stop is automatic again.
- A session that an older version gave two runs keeps both. The newest live one takes new work.
- An engineer that named no branch and is done: the open PRs wait until a review names the branch, or until the session stops. Then they are offered with a warning.
- In the middle of a plan, Auto-continue sends nothing for the merge of a side task: the same word would move the plan on.
Option not chosen: to guess from branch names and times if the work moved or is a second task (PR #364). Three reviews kept finding wrong cases.
Consequences: a second job in the same session never gets a row of its own. For that, start a new session.

## 2027-01-01 — CI runs once, when a PR is ready (human)

- **Decision:** a draft PR runs no tests. When a PR into `main` becomes ready, all tests run on Windows and Linux, the desktop tests (`e2e`) too, and again on each push after that. A PR that changes only pod's docs still skips them. `main` still runs everything after each merge.
- **Why:** the desktop tests ran only after the merge, so mistakes showed first on `main`. And a run for each push to unfinished work told nobody anything new.
- **A red `e2e` blocks the merge.** The human added the four `e2e` checks to the ruleset `protected` on 2027-01-02.
- **The app offers no Merge for a draft.** Its card says that the PR isn't ready yet.
- **Accepted:** a run takes about 2 minutes longer, and a Windows problem shows only at the end.
- **Rejected:** quick tests on drafts; a sign-off with no CI; `e2e` on Windows only; a list of folders that start `e2e`; a merge queue.
- **Replaces:** "a PR runs `unit` only" of [unit runs on PRs into main](#2026-12-23--unit-runs-on-prs-into-main-human).
- **Full record:** [decisions/ci.md](decisions/ci.md), Decision 8.

## 2027-01-02 — A ready PR waits until pod is done with its checks (agent default — override anytime)
Context: pod 0.33 and 0.34 keep a PR a draft until the end, mark it ready, and then wait for its checks in the same turn. A failed check makes it a draft again.
Decision: while Claude works, **Merge** isn't there for a task PR or a final PR that became ready in this turn, or whose checks still run. It comes when Claude stops. A later turn doesn't take it away, unless the PR was a draft again or its checks run.
Consequences: an older pod's PR also waits while its checks run and Claude works. After a restart of the app, a PR that was a draft before counts as one that was ready from the start, until its checks run.
Replaces: for these PRs, "PRs while pod works" of [2026-12-26](#2026-12-26--defaults-for-runs-stops-and-sends-agent-default--override-anytime).
Option not chosen: to hide Merge in every turn of Claude. Then a question of yours in the terminal would take the button away from a PR that is ready.
