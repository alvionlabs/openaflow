# CI: what runs, when, and why

_Owner: the human · Last changed: 2027-01-01 · Index entries: [decisions.md, 2026-11-17](../decisions.md#2026-11-17--ci-once-per-sprint-not-per-wave-pr-human), [decisions.md, 2026-11-20](../decisions.md#2026-11-20--ci-keeps-verify-and-electron-on-linux-and-windows-human), [decisions.md, 2026-11-22](../decisions.md#2026-11-22--ci-runs-on-prs-only-not-on-a-push-to-pod-staging-human), [decisions.md, 2026-12-23](../decisions.md#2026-12-23--ci-runs-on-main-after-each-merge-human), [decisions.md, 2026-12-23](../decisions.md#2026-12-23--unit-runs-on-prs-into-main-human), [decisions.md, 2026-12-26](../decisions.md#2026-12-26--a-pr-that-changes-only-pod-docs-skips-the-tests-human), and [decisions.md, 2027-01-01](../decisions.md#2027-01-01--ci-runs-once-when-a-pr-is-ready-human)_

This file holds every CI decision in full, with the evidence. `decisions.md` keeps a short entry for each, linked here. Read this file before you propose a change to `.github/workflows/pod-ci.yml`.

## The rules today

| What | Rule |
|---|---|
| Workflow | `.github/workflows/pod-ci.yml` |
| Runs on | A PR into `main` that is ready for review, and a push to `main` (Decision 8) |
| Doesn't run on | A draft PR: its jobs are skipped, on every push. A PR into any other branch, such as a wave PR, and a push to any other branch |
| Starts | When a PR opens ready, when a draft is marked ready (with no new push), and on each push to a ready PR |
| Concurrency | One group per PR and one for `main`; a newer push cancels the older run of its own group only. A PR that goes back to draft cancels its run too |
| Jobs, on a ready PR and on `main` | `unit (<os>)`, `e2e 1/2 (<os>)`, and `e2e 2/2 (<os>)`, each on `windows-latest` and `ubuntu-latest`, all side by side. When a PR changes only pod's state folder (`.openaflow/workflows/claude-pod/state/`), all six skip the tests and pass (Decision 7) |
| Required checks | The ruleset `protected` is active on `main` and requires `unit (ubuntu-latest)` and `unit (windows-latest)`, with no bypass. **To do by the human, after the merge of Decision 8:** add the four `e2e` checks (see [the step](#a-step-for-the-human-the-ruleset)). Until then, a red `e2e` doesn't block a merge |
| Time | About as long as the slowest `e2e` job: 340 to 404 s in the green runs of late December 2026, when enough runners are free |
| Not in CI | Every real-`claude` proof: run it by hand |
| Cost | Free: the repo is public |
| Before the merge | The engineer, the wave check, and the reviewer run `pnpm verify` and the `real-*` Electron tests on the machine in use. When a PR into `main` is ready, GitHub runs everything again, unless the PR changes only the state folder |
| When `main` is red | Fix it before the next merge |
| Release | `release.yml` publishes a tag only from a commit on `main` whose `pod-ci` run of a push to `main` succeeded. A PR's run never counts |

## What each job does

| Job | Runs | Catches |
|---|---|---|
| `unit (<os>)` | `pnpm verify`, which runs `pnpm typecheck`, `pnpm test`, and `pnpm build`: a type check of every package, about 2,800 unit tests, and the build. On Windows it also runs the Windows-only tests that skip on Linux (`packages/pty-host/test/real-pty.test.ts`, and the real-jobs part of `packages/desktop/src/windows-jobs.test.ts`). | Logic and type errors, build breaks, and Windows terminal and job-object bugs |
| `e2e 1/2 (<os>)` and `e2e 2/2 (<os>)` | `pnpm build`, then `real-*` test files one at a time: the real Electron app with a fake `claude` starts sessions, types, quits, crashes on purpose, resumes, and changes settings. Each file runs in one half. `real-exit` and `real-toast` run on Windows only. Half 2 also runs `pnpm package --test-hooks`, which builds the installer, and then tests from four of the files on the packaged app (of `real-resume`, only `resume args`). | Wiring, process, window, and timing bugs that no unit test sees |

`e2e` doesn't run the unit tests, and `unit` never starts the app, so neither one replaces the other.

## Decision 1 — CI once per sprint, not per wave PR (2026-11-17, human)

_Partly replaced on 2026-11-22 by Decision 4: CI no longer runs on a push to `pod-staging`. Partly replaced on 2026-12-23 by Decision 5: no PR runs CI, and the sprint-end check is gone. Wave PRs still run none. Since Decision 6 (2026-12-23), a PR into `main` runs `unit`. The text below is the 2026-11-17 record._

**Decision:** wave PRs into the plan branch run no CI. They merge on the orchestrator's local wave check (`pnpm verify` and `pnpm test:electron` on Linux). CI on Linux and Windows runs on PRs into `pod-staging` or `main`, and on a push to `pod-staging`. At each sprint end, the orchestrator opens a draft PR from the plan branch into `pod-staging` (`ci: sprint <slug> check`) and closes it when green. A red run halts before the next sprint. In the last sprint, the final plan PR is that check. Engineers don't open `wip: … CI check` draft PRs.

**Why:**
- A wave is a piece of a feature, not a feature: two to five parts built side by side in one to two hours, often not wired together yet. For example, session-life wave 1 changed nothing a user could see. Only a sprint holds a real part of the feature, so a full CI run at the end of a sprint tests something the engineers' own tests didn't.
- The CI run on each wave, plus the engineers' draft CI rounds, cost about 10 minutes of waiting per wave. The minutes are free, so the waiting was the real cost.

**Sizes (plan terminal-host):**

| Unit | Holds | Time |
|---|---|---|
| Plan | One feature, 4 sprints | Days |
| Sprint | 2–3 waves | About 4–8 h |
| Wave | 2–5 parts | About 1–2 h |
| Part | One engineer | 10–30 min |

**Rejected:**

| Option | Why not |
|---|---|
| CI on every PR | Slow, and it tests pieces |
| Non-blocking CI per wave | Still tests pieces |
| CI only on risky waves, chosen with a `ci` label | One more rule to get right |
| Windows-only CI per wave | Saves runners, not time |
| A manual `workflow_dispatch` trigger | It works only once the workflow is on `main` |
| CI on every push | Wave PRs would run twice |
| A nightly scheduled run | GitHub schedules only from the default branch |

**Risk accepted:** a Windows bug shows only at the end of a sprint, mixed with up to three waves of changes. Revisit if that bites.

**For autopilot:** a wave PR with zero checks meets the "CI passed" rule because of this decision. The sprint-end check and the final plan PR still need passing checks. _(Replaced on 2026-12-23: see **For autopilot** in Decision 6.)_

## Decision 2 — keep `verify` and `electron` on Linux and Windows (2026-11-20, human)

**Decision:** keep all four jobs. (Their names change in Decision 3.) Asked after a flaky Windows failure on staging PR #157, and after the question "are the verify jobs needed?"

**Why:**
- Almost every real bug that CI caught after the local checks had passed was on Windows, and both Windows jobs caught some (see [Evidence: our runs](#evidence-our-runs)).
- The Linux jobs catch little while the agents work on Linux, because every engineer runs `pnpm verify` and the `real-*` tests on Linux before CI. When the human works on Windows, Linux is the platform no one checks locally, and the Linux jobs cover it. They add no wall-clock time, because the jobs run side by side.
- The similar Electron apps do the same: unit tests and real-app tests on each platform they ship to (see [Evidence: similar projects](#evidence-similar-projects)).

**Rejected:**

| Option | Saves | Loses |
|---|---|---|
| Drop `verify (ubuntu)` | About 1 min of runner time, no wall-clock time | Linux unit tests on the days the human works on Windows |
| Drop both Linux jobs | About 3 min of runner time, no wall-clock time | Linux coverage on Windows days, and the packaged Linux app check |
| Drop `verify (windows)` | About 2.3 min of runner time, no wall-clock time | The Windows-only terminal and job-object tests (4 real catches) |
| Rename to `unit (<os>)` and `e2e (<os>)` | — | First rejected for its cost; then chosen in Decision 3, once it was clear that no required check names the jobs |

## Decision 3 — rename the jobs to `unit` and `e2e` (2026-11-20, human)

**Decision:** rename `verify (<os>)` to `unit (<os>)` and `electron (<os>)` to `e2e (<os>)`. The steps inside each job don't change.

**Why:**
- `verify` names our script (`pnpm verify`), and `electron` names a tool. Neither says what kind of test the job runs.
- `unit` and `e2e` are the words most similar projects use: Hyper ("Run Unit Tests", "Run E2E Tests"), GitHub Desktop (`E2E Smoke`), and VS Code (`Electron-Unit`, `Agent-Host-E2E`). Anyone who reads the checks knows them.
- `e2e` fits: the job drives the whole real app, from the window to the processes it ends.
- The cost is small: no branch protection or ruleset requires these check names (the one ruleset, `protected`, is disabled and lists no checks). Only `pod-ci.yml`, `ci-workflow.test.ts` (which pins both names), and the docs that name the jobs change.

_Note of 2026-12-26: the "disabled" line above is out of date. The ruleset `protected` is now active and requires the two `unit` checks (Decision 7)._

**Accepted:** `unit` also runs the type check and the build. They are short steps around the unit tests, and the job's step names in the log show them.

**Rejected:**

| Option | Why not |
|---|---|
| Keep `verify` and `electron` | Names a script and a tool, not the kind of test |
| `build & unit (<os>)` and `e2e (<os>)` | Exact, but long; node-pty's `Build & Test` style |
| `unit (<os>)` and `app (<os>)` | Plain, but not a term people know |

**Status:** done in task `settings-retry-ci-rename` (the `pod-ci.yml` job IDs and names, and `ci-workflow.test.ts`, use the new names).

## Decision 4 — CI runs on PRs only, not on a push to `pod-staging` (2026-11-22, human)

_Replaced on 2026-12-23 by Decision 5: CI runs on a push to `main`, and on no PR. Since Decision 6 (2026-12-23), a PR into `main` runs `unit`. The text below is the 2026-11-22 record._

**Decision:** remove the `push` trigger on `pod-staging`. Keep `pull_request` into `pod-staging` and `main`. Add a workflow-level `concurrency` group per PR (`pod-ci-${{ github.event.pull_request.number }}`) with `cancel-in-progress: true`.

**Why:** a merge into `pod-staging` fired a `push` run, and the staging PR into `main` then fired a `pull_request` run on the same commit. The same 4 jobs ran twice on the same code (seen on PR #160). Research: [ci-duplicate-runs.md](../research/ci-duplicate-runs.md).

**Gives up:** no run right after a merge into `pod-staging`. The risk is low: PRs merge one at a time, and the staging PR into `main` tests the combined code.

**Rejected:**

| Option | Why not |
|---|---|
| `concurrency` alone | Does not dedupe across a `push` and a `pull_request` event |
| `fkirc/skip-duplicate-actions` | No source shows it works across `push` and `pull_request`; it adds a dependency |
| Merge queue | Not used: it adds a third run. The repo is a public organization repo, so the plan allows it |
| Drop `main` from `pull_request` and rely on the push run | The human chose PR gates |

## Decision 5 — CI runs on `main` after each merge, in two halves (2026-12-23, human)

_Partly replaced on 2026-12-23 by Decision 6: a PR into `main` now runs `unit`, and its **For autopilot** rule for a final PR is replaced: a final PR has `unit` checks and waits for them. The rest stands. The text below is the Decision 5 record._

**Decision:**
- `pod-ci` runs on a push to `main` only. No PR runs CI. `pod-staging` is gone, so tasks and plans go into `main` by PR.
- The concurrency group is the branch (`pod-ci-${{ github.ref }}`), so a newer merge cancels the older run.
- `e2e` is two jobs, `e2e 1/2` and `e2e 2/2`. They run side by side on both systems.
- `release.yml` publishes a pushed tag only from a commit on `main` whose `pod-ci` run succeeded.

**Why:**
- CI made each task wait about 7 minutes, and a merge waited for it again.
- Agents test on the machine in use before the PR, and the reviewer runs the suite again. What CI adds is the other system. A run after the merge still gives that.

**Accepted:** `main` can be red for a while after a bad merge.

**When `main` goes red:** fix it before the next merge. Read the failed job, and make the fix a task PR into `main`, or revert the merge. Don't merge other work on top: its run would mix two causes. Don't tag a release until a run on `main` is green.

**A cancelled run:** the older commit then has no result. That is fine for daily work, because the newer run tests its code too. A release needs a run of its own commit, so rerun the cancelled one with `gh run rerun <id>` once no other run on `main` is going. A rerun joins the same group, so it cancels a run that is still going.

**For autopilot:** zero checks on a wave PR or a final PR is expected in this repo, and is not a reason to wait or to halt. The local wave check (`pnpm verify` and `pnpm test:electron`) stands in for CI. No one opens a draft PR to get a CI run.

**The halves:** half 2 holds the package step, because the four packaged runs need its output, and `real-quit`, `real-terminal-tab`, `real-token`, and `real-exit`. Half 1 holds the other unpackaged files. A new `real-*.test.ts` file goes in the shorter half. `ci-workflow.test.ts` fails on a file that is in no half or in both.

**Order in a half:** free, except that the packaged runs come after the package step. Until 2026-12-23, `real-terminal-tab` could not come first: as the first start of the app on a fresh Ubuntu runner, `the form by keys` timed out (run 51265510282). The cause was in the test. The first frame of that start comes seconds after the page's DOM, and Chromium drops a key sent before the first frame. A harness launch now ends when the window is on the screen (`windowShown`).

### Times of the two halves

Seconds for each job, from the two trial runs of 2026-12-23. Each trial had one failed `e2e` job. The second one's time is from its rerun.

| Job | Before (run 51249796243) | Trial 1 (run 51265510282) | Trial 2, today's order (run 51266865138) |
|---|---|---|---|
| `e2e 1/2 (windows-latest)` | 386, in one job | 221 | 257 |
| `e2e 2/2 (windows-latest)` | | 236 | 263 (rerun) |
| `e2e 1/2 (ubuntu-latest)` | 274, in one job | 171 | 162 |
| `e2e 2/2 (ubuntu-latest)` | | failed: `real-terminal-tab` came first (fixed later) | 145 |

- `unit` took 180 to 220 s on Windows and 104 to 115 s on Linux, with no build step, because the trial branch's own trigger failed the four tests that pin the trigger.
- The Windows halves were 15 s and 6 s apart.
- Trial 2's first try of `e2e 2/2 (windows-latest)` failed `real-quit › app crash leftovers`. The test checks the leftover child by its process ID only. Windows had given that ID, 5108, to the restarted app's terminal host, so the test saw the child as alive (the child's own port was closed). The order of the files is not the cause. Fixed 2026-12-23 (task `flaky-desktop-tests`): the tests check that it is the same process, by its start time (`packages/desktop/test/known-process.ts`).

**Rejected:**

| Option | Why not |
|---|---|
| A Linux-only check on PRs | The human doesn't want it: agents already test on the machine in use |
| Trim the `real-*` tests | Each one covers a real bug or path; the split saves the time without it. Later the same day, the packaged `real-resume` run was cut to one test, because its other tests repeat the unpackaged run (task `fewer-desktop-tests`) |
| Three or more parts | Each part repeats about 50 s of setup on Windows, and the package step with its runs can't be split |

## Decision 6 — `unit` runs on PRs into `main` (2026-12-23, human)

_Partly replaced on 2026-12-26 by Decision 7: on a PR that changes only the state folder, `unit` skips the tests. Partly replaced on 2027-01-01 by Decision 8: a ready PR runs `e2e` too, and a draft runs nothing._

**Decision:**
- A PR into `main` runs `unit` on Windows and Linux. A new push cancels that PR's older run.
- A push to `main` runs everything, as in Decision 5.
- A wave PR into a plan branch runs nothing.
- The release check counts only the run of a push to `main`, never a PR's run.
- The repo is public, so PRs from forks run the workflow too. It uses `pull_request`, never `pull_request_target`, with a read-only token and no secrets.

**Why:** the common practice is fast tests before the merge and slow tests after it. The human decided this after a look at that practice.
- GitHub confirms the tests on the PR, not only an agent's report.
- A Linux break that `unit` catches shows before the merge.
- The wait is about as long as `unit` on Windows, 208 to 278 s in recent runs.

**Accepted:** an `e2e` break still shows only after the merge, so `main` can still be red.

**For autopilot:** a final PR into `main` has `unit` checks, and waits for them to pass. A wave PR still has zero checks, which is expected: the local wave check stands in for CI. GitHub starts no run for a PR that has merge conflicts, so resolve them first. A PR whose base changes to `main` gets no run until its next push.

**Rejected:**

| Option | Why not |
|---|---|
| Nothing on PRs (Decision 5) | No one on GitHub confirms that the tests ran, and Linux breaks show only after the merge |
| Everything on PRs | The desktop tests add most of the wait |

## Decision 7 — a PR that changes only `pod-docs/` skips the tests (2026-12-26, human)

_Since 2027-01-01 (Decision 8), the gate is in the `e2e` jobs too, and no job starts its steps on a draft. Since 2026-12-26 the folder is `.openaflow/workflows/claude-pod/state/`, called the state folder here. Any other file in `.openaflow/`, such as `workflow.json`, is still tested._

**Decision:**
- `unit (<os>)` starts on every PR into `main`, under the same name. Its first step, the gate, reads the PR's file list from the API. When every file is in the state folder, the job skips every later step, prints that it did, and passes.
- A PR that changes any other file is tested, also when it changes the state folder too. The gate reads the whole PR, not the last push.
- The gate skips only when it is sure. The tests run on a push, on an API error, or when the number of files read differs from the PR's `changed_files` (the API stops at 3,000 files). A rename counts both its names.
- A push to `main` runs every job, because `release.yml` needs the run of its commit.
- Docs outside the state folder are still tested. Tests read `README.md`, `AGENTS.md`, `CLAUDE.md`, `DESIGN.md`, `docs/design/preview.html`, and `LICENSE`.
- The workflow has `pull-requests: read`, to read the file list.

**Why:** PRs that only picked a look in pod's docs (#262 and #265) waited 157 to 241 s for `unit (windows-latest)`, and changed nothing that the app runs.

**Accepted:**
- One test reads part of the state folder: `brand.test.ts` looks for the app's old name in `codebase-structure.md`, `features.md`, `known-issues/`, `ideas/`, and `feature-details/`. A docs-only PR that writes the old name there passes, and only the push to `main` then fails.
- A docs-only PR still waits for a runner to start on both systems.
- The gate is logic in the workflow. A script in the repo would need a checkout first. `ci-workflow.test.ts` runs the gate's script with a fake `gh`.

**For autopilot:** a PR into `main` that changes only the state folder has both `unit` checks, green in seconds. Wait for them, as for any PR.

**Rejected:**

| Option | Why not |
|---|---|
| `paths-ignore` on the `pull_request` trigger | The ruleset `protected` is active and requires both `unit` checks. A workflow that doesn't start never reports them, so the PR could never merge |
| An `if` on the whole job | A skipped matrix job reports one check named `unit (${{ matrix.os }})`, not the two required names |
| Remove the two required checks from the ruleset | A PR with code could then merge without a green `unit` |
| Split the Windows tests over two machines | It hides the slow tests and doesn't solve the root cause |
| Run Windows only after the merge | A Windows break then shows only on `main`, also for code changes |
| Skip only the state-folder paths that no test reads | `ideas/` is one of the read paths, so #262 and #265 would still be tested |
| Skip every `**/*.md` | `packages/model/fixtures/` holds `.md` test data, and a shipped workflow file can be Markdown |

## Decision 8 — CI runs once, when a PR is ready, with all tests (2027-01-01, human)

_From issue [#350](https://github.com/alvionlabs/openaflow/issues/350). It replaces two parts of Decision 6: that a PR runs `unit` only, and the accepted cost that an `e2e` break shows only after the merge. From Decision 6 these stay: a wave PR runs nothing, the release counts only a run of `main`, and the rules for forks. Decision 7 stays, and now holds for `e2e` too._

**Decision:**
- A draft PR runs no tests, however often someone pushes to it.
- The tests start when the PR becomes ready, with no new push, and again on each push after that.
- A ready PR into `main` runs everything: `unit` and both halves of `e2e`, on Windows and Linux.
- A PR that changes only pod's state folder skips the tests in all six jobs, with the gate of Decision 7. When the gate isn't sure, the tests run.
- A red `e2e` blocks the merge. This needs a change of the ruleset (see below).
- A PR that goes back to draft cancels the run that is still going.
- A push to `main` still runs everything, as the last check.

**Why:** the desktop tests ran only after the merge, so a mistake in the app showed first on `main`, when the work was already closed.
- Of 14 runs on `main` from 2026-12-27 to 2026-12-30, 4 failed, each time only `e2e 2/2 (windows-latest)`. After #365, `main` was red on Windows and Linux.
- On a Linux machine, nobody runs the desktop tests on Windows before the merge.
- Agents push often while they build. #364 and #365 had 15 runs together. A run for each push to unfinished work tells nobody anything new.

**How it works:**
- `pull_request` has the types `opened`, `synchronize`, `reopened`, `ready_for_review`, and `converted_to_draft`. GitHub's default has only the first three.
- `converted_to_draft` starts a run whose jobs are all skipped. That run joins the PR's concurrency group, so it cancels the one that is going.
- Each job has `if: github.event.pull_request.draft != true`. On a push there is no PR, so it is true.
- The gate is the first step of each job. The YAML alias `*gate` repeats it, so there is one script.

**A skipped draft can't count as a pass:**
- GitHub counts a skipped job as passed. But a skipped matrix job reports one check with the raw name `unit (${{ matrix.os }})`, and not the names that the ruleset requires. So on a commit that was only ever a draft, the required checks are missing, and GitHub waits for them, also in the seconds before the new run starts.
- A PR that was ready and green, went back to draft, and became ready again with no push still has its green checks until the new run starts. They are of the same commit, so they are true.
- So the skip for a draft is on the job, and the skip for docs is on the steps. Don't swap them.

**Accepted:**
- A run takes about 2 minutes longer than `unit` alone.
- A Windows problem shows only at the end, because agents here work on Linux.
- `main` can still go red, such as when two PRs pass alone and break together.

**For autopilot:** a final PR into `main` has no result while it is a draft. Mark it ready, then wait until all six checks pass, also while the ruleset requires only two of them. A wave PR still has zero checks.

**Rejected:**

| Option | Why not |
|---|---|
| Quick tests on drafts | The agents run them locally, and nobody waits for the result |
| No CI, with a sign-off from the local machine ([gh-signoff](https://github.com/basecamp/gh-signoff)) | Nothing would test Windows |
| `e2e` on Windows only | The failure after #365 was on Linux too |
| A list of folders that start `e2e` | It is easy to forget one. The first list had no core file of #365 |
| A merge queue, with the slow tests only there | It helps with many PRs and slow tests. Here one person merges, and the app's own **Merge** would have to learn it |
| Leave it as it is | `main` turns red, and the next work waits or mixes with the repair |
| One gate job that the three jobs wait for (agent default) | It adds the start of one more runner to each run, and a gate job that fails would skip the tests unless each job has a rule against that |

### A step for the human: the ruleset

Not done yet. Do it after the merge of Decision 8: before that, the open PRs have no `e2e` check and could not merge. In the ruleset `protected` of `main`, also require:

- `e2e 1/2 (windows-latest)`
- `e2e 1/2 (ubuntu-latest)`
- `e2e 2/2 (windows-latest)`
- `e2e 2/2 (ubuntu-latest)`

A PR that was open at that time needs the new `pod-ci.yml`: update its branch from `main`.

## Evidence: our runs

These are the job results of the 120 most recent finished `pod-ci` runs, from 2026-11-14 to 2026-11-20 (`gh run list --workflow pod-ci.yml`, then each run's jobs). The failure causes come from each failed job's log.

| Job | Median | Slowest | Runs | Failures | What they were |
|---|---|---|---|---|---|
| `verify (ubuntu)` | 60 s | 72 s | 53 | 3 | One Linux-only test (`install-check` › `processesUnder`, host-core P1). Two came from an engineer's unfinished `pod-ci.yml` change (terminal-tab E2), which also failed on Windows. |
| `electron (ubuntu)` | 117 s | 220 s | 49 | 1 | One session-life test bug (X2). |
| `verify (windows)` | 137 s | 171 s | 120 | 6 | Two real Windows terminal bugs in `real-pty`: a terminal that didn't pause under load (host-core H1) and no output reported (host-core wave 1). Two job-object races during the session-life and settings wave fixes. Two from the unfinished `pod-ci.yml` change. |
| `electron (windows)` | 232 s | 337 s | 49 | 10 | Each one a Windows process-ending bug at quit or after a crash: children left running (session-life wave 3 and its fix rounds), the job helper's start race, `error 87` when a program ended before its job (settings wave 1), and the crash-before-the-job race (PR #157). |

These runs happened when the jobs were called `verify` and `electron`; the table keeps those names.

**Flaky test:** `real-quit › app crash leftovers` on Windows fails now and then. It is a real bug, not CI noise: if main crashes before the job helper's first assign, the leftovers aren't found. See [known-issues/real-quit-app-crash-flaky-on-windows.md](../known-issues/real-quit-app-crash-flaky-on-windows.md). Fixing it ends the false reds. Fixed 2026-12-08 (task quit-leftover): on Windows the pty host is in an outer job, so the leftovers end with main.

## Evidence: similar projects

From each project's `.github/workflows`, read 2026-11-20.

| Project | Unit tests on | Real-app tests on | When |
|---|---|---|---|
| VS Code | Linux, Windows (macOS turned off) | Electron integration and smoke tests, Linux and Windows | PRs to main run Linux only; the merge queue adds Windows |
| Signal Desktop | macOS, Linux, Windows | Electron tests and release tests, all three | Every PR and push |
| GitHub Desktop | macOS, Windows | Packaged E2E smoke tests, macOS and Windows | Every PR and push |
| Hyper (terminal) | macOS, Linux, Windows | E2E tests, all three | Every PR and push |
| node-pty (our pty library) | 6 runners: 3 OSes, x64 and ARM | — | Every PR |
| Tabby (terminal) | Linux only | None (builds on all three) | Every PR and push |
| Wave Terminal | None | None (builds and signs on all three) | Release builds only |
| **OpenAFlow** | **Linux, Windows** | **Electron, unpackaged and packaged, Linux and Windows** | **Once per sprint** |

**What this shows:**
- The common shape for an Electron app with native parts is unit tests plus real-app tests on each platform it ships to. Tabby and Wave, which skip real-app tests, are the exceptions.
- We ship no macOS build, so Linux and Windows is the full set.
- VS Code also keeps its Windows run out of each PR, much as we keep all CI for the end of a sprint.
- Most projects run CI on every PR. We run it less often, which is cheaper but finds bugs later (Decision 1).

## How other projects name jobs

| Project | Unit layer | Real-app layer | OS in the name |
|---|---|---|---|
| VS Code | `Electron-Unit`, `Electron (node.js)` | `Electron-Smoke (shard 1/3)`, `Agent-Host-E2E`, integration tests | Groups `Linux` and `Windows` |
| Signal Desktop | Step "Run node tests" | Steps "Run electron tests", "Run release tests" | One job per OS: `MacOS`, `Linux`, `Windows` |
| GitHub Desktop | Unit tests in the build job `<OS> <arch>` | `E2E Smoke <OS> <arch>` | OS and arch |
| Hyper | Step "Lint and Run Unit Tests" | Step "Run E2E Tests" | `build (<os>)` |
| node-pty | `Build & Test (<os>)` | — | OS in brackets |
| **OpenAFlow** | **`unit (<os>)`** | **`e2e (<os>)`** | **OS in brackets** |

The common words are **unit** for the fast layer and **e2e**, **smoke**, or **integration** for the real-app layer, with the OS in the name. Our old `verify` and `electron` named a script and a tool; Decision 3 moved them to `unit` and `e2e`.

## When to look at this again

Re-open these decisions only if one of these happens:
- A macOS build ships. Then add macOS to both jobs.
- A test or a build step starts to read more of the state folder.
- CI minutes stop being free.
- `main` is red so often, or for so long, that it blocks other work or a release.
- The wait for `e2e` on a ready PR holds up work more than a red `main` did.
- A second person merges, or many PRs are ready at once. Then look at a merge queue again.
- Merges come so close together that most runs on `main` are cancelled.
- The two halves are more than about 40 s apart on Windows. Then move a file.

## History

- 2026-11-14 — CI gains the `electron` jobs on Linux and Windows (plan terminal-host, host-core).
- 2026-11-17 — Decision 1: CI once per sprint (PR #152).
- 2026-11-20 — Decision 2: keep all four jobs. This file is created, and the `decisions.md` entries link here.
- 2026-11-20 — Decision 3: rename the jobs to `unit` and `e2e`.
- Task `settings-retry-ci-rename` — Decision 3 done: `pod-ci.yml` jobs are `unit` and `e2e`.
- 2026-11-22 — Decision 4: CI runs on PRs only, no push trigger; a concurrency group per PR (task `ci-no-duplicate-run`).
- 2026-12-23 — Decision 5: CI runs on `main` after each merge, `e2e` runs in two halves, and a release needs a green `main` (task `ci-on-main`).
- 2026-12-23 — The two flaky desktop tests of the trial runs are fixed, and the order rule for `real-terminal-tab` is gone (task `flaky-desktop-tests`).
- 2026-12-23 — Decision 6: a PR into `main` runs `unit`; `e2e` stays on `main` (task `ci-pr-checks`).
- 2026-12-23 — The packaged `real-resume` run is one test, `resume args` (task `fewer-desktop-tests`). `real-frame-links` takes about 11 s less on Linux. No file moved. The package step took 46 s and 73 s on Windows in two runs on `main` (51415271707 and 51281313570). With the shorter tests, half 2 is about 42 s shorter than half 1 for the first and 10 s for the second (an estimate). A move would save about 5 s. Look again after a few runs on `main`.
- 2026-12-26 — Decision 7: a PR that changes only `pod-docs/` skips the tests in `unit` (task `ci-skip-docs`).
- 2026-12-26 — Decision 7 follows the docs to `.openaflow/workflows/claude-pod/state/` (task `move-pod-docs`).
- 2026-12-26 — `real-exit` (Windows only) and `real-token` (both systems) run in half 2, unpackaged (human; task `ci-real-exit-token`). Both ran by hand only, so a change could break them unseen; the human works mostly on Linux, where `real-exit` always skips. `real-token` stays in the other half from `real-toast`, because both use the dev Start-menu shortcut. `real-exit` takes about 45 s on Windows. In the four runs on `main` before this change (52024326866 to 52035368231), half 2 on Windows was 18 to 66 s shorter than half 1, about 43 s on average.
- 2027-01-01 — Decision 8: a draft runs no tests, and a ready PR runs everything, `e2e` too (task `ci-once-when-ready`, issue #350). The new required checks are still to add to the ruleset.
- 2027-01-01 — `real-layout` runs in half 1, unpackaged, on both systems (issue #350). It ran by hand only, so nobody saw that it failed on `main` (fixed in #369). Half 1 is the shorter one on Windows now: 303 s on average against 378 s, in the six runs on `main` from 52886627406 to 53220135152 where both Windows halves passed. On Linux, half 1 is the longer one, by about 50 s, but Windows decides the wait. The file takes about 12 s on a Linux machine.
