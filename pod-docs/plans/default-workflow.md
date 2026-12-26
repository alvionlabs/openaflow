# Plan: Default workflow

_Generated: 2026-11-23 · Status: archived · Grilled-with: pod (fast)_

Port base: 3200

<!-- autopilot-run: started=2026-11-24T04:08:43Z sprints=1 waves=4 -->

## Goal
OpenAFlow ships its own default workflow, reused from a pinned claude-pod release. Each repo keeps everything OpenAFlow-related in one `.openaflow/` folder. A `workflows/` subfolder holds one folder per workflow, and claude-pod is the first one: the repo commits which version it uses and the workflow's state. The workflow's skills and agents ship in the app. This is plan B of three: `terminal-host`, then `default-workflow`, then `automatic-input`.

## Why
OpenAFlow and claude-pod are two separate projects. OpenAFlow works on its own, and claude-pod works on its own. The only link is that OpenAFlow reuses claude-pod's workflow (human, 2026-11-23). A repo can be shared by many developers, so the workflow choice and its version are committed in the repo, and everyone runs the same one. Users may later have several workflows and pick one per feature, so each workflow gets its own folder from the start. Dropping claude-pod later means removing one folder, not changing code.

Success for this plan:
- In the installed app, on Windows and on Linux, you add a repo and agree. `.openaflow/workflows/claude-pod/` appears, with `workflow.json` and the template state.
- You start a session that you pick as `plan` in New session. The run writes only to `.openaflow/workflows/claude-pod/state/`, and the board shows it.
- No step of this needs claude-pod installed.

Constraints:
- v0.1.0 waits for this plan (decision 2026-11-13).
- claude-pod's repo stays the one source of the workflow (decision 2026-11-22). OpenAFlow makes no change in claude-pod.
- OpenAFlow bumps its claude-pod version only when it wants to. It doesn't follow claude-pod's releases.
- Research: [default-workflow.md](../research/default-workflow.md).

## Scope
**In scope:**
- **Folder layout per repo:** `.openaflow/workflows/<name>/workflow.json` (`{ "source": "claude-pod", "version": "<x.y.z>" }`) and `.openaflow/workflows/<name>/state/`. Both are committed (decision 8).
- **Workflow lock in OpenAFlow:** a committed lock file with claude-pod's repo, tag, and commit. A `bump-workflow <tag>` command rewrites it.
- **Fetch and transform at build time:** fetch the pinned tag with `git`, and fail if it isn't the locked commit. Copy only the plugin parts: `.claude-plugin/`, `skills/`, `agents/`, `docs/`, and `LICENSE`. (`skills/code` reads `${CLAUDE_PLUGIN_ROOT}/docs/design.md`.) Rename `pod-docs` to `.openaflow/workflows/claude-pod/state` in every file and in the scaffold folder. A check fails the build if any `pod-docs` is left.
- **Bundling:** the transformed plugin goes into the app at `resources/workflows/claude-pod` through `extraResources`, beside the hooks plugin. The install check and the third-party notices list it, with claude-pod's MIT license.
- **Loading:** the workflow resolver reads the repo's `workflow.json` and returns the bundled folder of its `source`. Every hosted session starts with that folder as a second `--plugin-dir`, beside the hooks plugin. Later, a `plugin/` folder beside `workflow.json` can take the bundled one's place: that is the seam.
- **Version mismatch:** when the repo pins another version than the app ships, New session says "This repo uses claude-pod 0.11.9; the app has 0.12.0". The **Use 0.12.0** button rewrites `workflow.json`. Sessions still start with the app's version.
- **Version line:** New session shows "Workflow: claude-pod 0.11.9". In a hosted session, the bundled `pod` replaces an installed claude-pod with no message from Claude Code, so this line makes it visible.
- **Bare skill names:** the New session dropdown shows `init`, `plan`, `ship`, `task`, `research`, `idea`, and Plain session, with no `pod:` prefix. The app still sends the full ID (`/pod:plan …`). `init` maps the project (the scout's codebase brief and smoke recipe), which the template copy alone doesn't do.
- **State reading:** the model, the file reader, the watcher, and the queue writer read every `.openaflow/workflows/*/state/`. In a repo with no `.openaflow/`, they read `pod-docs/` as today. A queue answer goes to the queue file of the folder that the run came from.
- **Repo setup:** Add repo asks to create `.openaflow/workflows/claude-pod/`, with `workflow.json` at the app's version and the template state. A repo that is already in the list and has no `.openaflow/` gets the same offer in New session before the first start.
- **README:** change the line "it never writes inside a repo". The app now writes `.openaflow/`, after you agree.
- **`disableSideloadFlags`:** when an organization blocks `--plugin-dir`, `claude` exits at start. The Terminal tab says why and names the setting.

**Out of scope:**
- A workflow picker in New session. It comes when a second workflow exists (Q27). The folder layout and state reading support several workflows already.
- Editing or replacing a workflow, including a `plugin/` folder in the repo and using an installed claude-pod. Parked: [replace-the-workflow](../ideas/replace-the-workflow.md).
- Downloading the version a repo pins when the app ships another (Q26 c). It goes in a later plan.
- Removing `pod-docs/` support. Parked: [drop-pod-docs-support](../ideas/drop-pod-docs-support.md).
- Any change in claude-pod, including queue lines 18 and 22 (pod side). They stay PENDING.
- Renaming `pod-ports` or `pod-staging`. Parked: [rename-pod-ports-staging](../ideas/rename-pod-ports-staging.md).
- A CI job that flags a newer claude-pod tag. Parked: [newer-claude-pod-check](../ideas/newer-claude-pod-check.md).
- Unprefixed skills in the terminal. Plugin skills always carry the prefix, and `/plan` and `/init` are Claude Code built-ins (Q17).
- Automatic input. That is plan `automatic-input`.

## How it fits together

**Parts:**

| Part | New or changed | Where (existing folder or module) | Does |
|------|----------------|-----------------------------------|------|
| Workflow lock | new | `packages/workflow` | Holds claude-pod's repo, tag, and commit. `bump-workflow <tag>` rewrites it. |
| Fetch and transform | new | `packages/workflow` (build script) | Fetches the tag, checks the commit, copies the plugin parts, renames `pod-docs`, and fails on any leftover. Writes `packages/workflow/dist/claude-pod`. |
| App bundle | changed | `packages/desktop` (build config, install check, notices) | Ships the transformed plugin in `resources/workflows/claude-pod`, beside `hooks-plugin`. |
| Repo workflows | new | `packages/model` | Reads `.openaflow/workflows/*/workflow.json` and gives each workflow's name, source, version, and state folder. Falls back to `pod-docs/` when the repo has no `.openaflow/`. |
| Workflow resolver | new | `packages/desktop` (next to the hooks plugin path) | Maps a workflow's `source` to its bundled folder, packaged or from the repo. This is the seam for a later `plugin/` folder. |
| Session start | changed | `packages/desktop`, `packages/server` (session routes) | Adds `--plugin-dir <workflow>` to every hosted `claude` start. Reports a sideload block as a stop reason. |
| State reading | changed | `packages/model` (run model), `packages/server` (repo files, watcher, queue writer) | Reads runs from each workflow's state folder, and writes answers back to the same folder. |
| Repo setup | new | `packages/server` (folder list, add repo), `packages/web` | Writes `workflow.json` and copies the template state after you agree. Rewrites `workflow.json` on **Use \<version\>**. |
| New session form | changed | `packages/web` screens/runs, `packages/server` (skill list) | Bare skill names, the version line, the mismatch notice, and the setup offer. |
| Terminal tab | changed | `packages/web` screens/runs | Shows the sideload block message in the stop bar. |

**How they connect:**

```mermaid
flowchart LR
  Lock[Workflow lock] -->|repo, tag, commit| Fetch[Fetch and transform]
  Fetch -->|dist/claude-pod| Bundle[App bundle]
  Bundle -->|resources/workflows/claude-pod| Resolver[Workflow resolver]
  Pin[(repo .openaflow/workflows/claude-pod/workflow.json)] -->|source, version| Repo[Repo workflows]
  Repo -->|source| Resolver
  Resolver -->|plugin folder| Start[Session start]
  Start -->|claude --plugin-dir hooks --plugin-dir workflow| Claude[claude]
  Claude -->|writes| State[(repo .openaflow/workflows/claude-pod/state)]
  Resolver -->|template state| Setup[Repo setup]
  Setup -->|writes| Pin
  Setup -->|copies template| State
  State -->|files| Read[State reading]
  Old[(repo pod-docs/)] -->|only when no .openaflow/| Read
  Repo -->|state folders| Read
  Read -->|board| Web[New session form and board]
  Web -->|plan + text| Start
```

**Main flow:** you add a new repo and start a plan.

```mermaid
sequenceDiagram
  actor You
  participant Web
  participant Server
  participant Main as Electron main
  participant Claude as claude
  You->>Web: Add repo
  Web->>You: Create .openaflow/ in this repo?
  You->>Web: Yes
  Web->>Server: set up repo
  Server->>Server: write workflows/claude-pod/workflow.json (app version), copy template state
  You->>Web: New session: pick "plan", type "add tags"
  Web->>Server: POST new session (skill pod:plan)
  Server->>Server: read workflow.json, resolve the bundled claude-pod folder
  Server->>Main: start claude --plugin-dir hooks --plugin-dir workflow "/pod:plan add tags"
  Main->>Claude: spawn in the repo
  Claude->>Claude: writes .openaflow/workflows/claude-pod/state/plans/add-tags.md
  Server-->>Web: board reads the state folder, shows the run
```

**Data:**
- **Workflow lock** (`packages/workflow`, committed in OpenAFlow; `bump-workflow` writes it, and the build reads it): repo URL, tag, and commit.
- **Transformed plugin** (`packages/workflow/dist/claude-pod`, not committed; the build writes it, and the app bundle reads it): claude-pod's plugin parts with the new state path, and its `LICENSE`.
- **`workflow.json`** (`<repo>/.openaflow/workflows/<name>/`, committed in the repo; repo setup and **Use \<version\>** write it, and the server reads it): `source` and `version`.
- **Workflow state** (`<repo>/.openaflow/workflows/<name>/state/`, committed in the repo; repo setup creates it, the workflow writes it, and the server reads it): the same files that `pod-docs/` holds for claude-pod.
- **`pod-docs/`** (in a repo with no `.openaflow/`; claude-pod writes it, and the server reads it): read as today.

## Sprint sequence

| Sprint | Goal | Status | Depends on |
|--------|------|--------|------------|
| default-workflow | Pin, transform, bundle, and load claude-pod as a workflow in `.openaflow/workflows/`; read every workflow's state with the `pod-docs/` fallback; repo setup; version notice; bare skill names | done | — |

Status: `planned` / `active` / `done`. `Depends on` is the only dependency between sprints.

## Look
No new look (human, Q15). The UI changes are small and use the current look.
- **Thesis, palette, type, and layout:** as in `DESIGN.md` and `packages/web/src/theme/tokens.css`. No new tokens.
- **New session:** the "Start with" dropdown lists bare names (`init`, `plan`, `ship`, `task`, `research`, `idea`, Plain session). A muted line under the button reads "Workflow: claude-pod \<version\>".
- **Version mismatch:** one muted line above the button, "This repo uses claude-pod \<x\>; the app has \<y\>", with a secondary **Use \<y\>** button.
- **Setup offer:** a plain confirm after Add repo ("Create `.openaflow/` in this repo?"). The same line, with a **Set up** button, shows in New session for a repo without the folder.
- **Sideload block:** the stop bar line names `disableSideloadFlags`.
- **Rules out:** a new screen, a new palette, or a new kind of sidebar row.
- **Draft:** none. The terminal-host draft `pod-docs/design-drafts/terminal-host-look.html` shows the current New session form.

## Key decisions
- **Two separate projects** (human, 2026-11-23). OpenAFlow reuses claude-pod's workflow and nothing else. This settles the open points of the [2026-11-22 decision](../decisions.md#2026-11-22--openaflow-ships-claude-pod-as-its-default-workflow-human).
- **One `.openaflow/` per repo, with a folder per workflow** (human, 2026-11-23). claude-pod is the first workflow in `workflows/`. Plain claude-pod still writes `pod-docs/` on its own. A claude-pod folder-name setting was rejected: it would make claude-pod change for OpenAFlow's sake.
- **The repo commits a pin, not a copy** (human, Q25). `workflow.json` holds the source and the version, so a team shares one workflow, and a bump is a one-line diff. A full workflow copy in each repo was rejected: it is about 1.7 MB per repo and goes stale on every bump.
- **Version mismatch: a notice and a button, no block** (Q26 a). Downloading the pinned version goes in a later plan.
- **No picker until a second workflow exists** (Q27 a). The layout and state reading already handle several workflows.
- **Rename at build time** (human, Q9). claude-pod stays unchanged, and a version bump re-runs the transform. A check makes a leftover `pod-docs` fail the build. A fork was rejected (two copies to keep in step, decision 2026-11-22).
- **The workflow's skills and agents live in the app** and load with `--plugin-dir` (Q3).
- **Pin OpenAFlow's copy with a lock file and a `git` fetch checked against the commit** (Q4). A submodule was rejected: every clone and CI job needs `--recurse-submodules`. An npm `github:` dependency was rejected: it runs install scripts. A tarball SHA-256 was rejected: claude-pod releases have no assets, and source tarballs are not assets ([research](../research/default-workflow.md)).
- **The bump happens only when OpenAFlow wants it** (human, Q8 and Q9). A one-line note goes in the release checklist.
- **The plugin keeps its prefix, and the dropdown hides it** (human, Q17). Plugin skills can't drop the prefix, and `/plan` and `/init` are Claude Code built-ins. Unprefixed skills through `--add-dir` were rejected: they would take `/plan` and `/init` away in hosted sessions, and the docs disagree on whether `--add-dir` loads them.
- **The manifest name stays `pod`** (default). The transform doesn't touch it. In a hosted session, the bundled `pod` replaces an installed claude-pod, so the session has one workflow and writes one folder. The app's parsers keep reading `pod:*` agent names. Renaming to `openaflow` would load both workflows in the same session.
- **The bundled copy wins in hosted sessions, and the version line shows it** (Q5).
- **The hooks plugin stays a second `--plugin-dir`.** An unchanged claude-pod can't hold OpenAFlow's hooks. This replaces terminal-host's "fold it into the full plugin". (default)
- **`pod-docs/` is read only in repos with no `.openaflow/`** (human, Q16 b and Q28). This replaces decision 25: the fallback stays until a later plan removes it. A `pod-docs/` run keeps today's actions (Workflow, merge, answer). (default)
- **The app sets up `.openaflow/`** after you agree (human, Q13 b and Q29; decision 2). The template comes from the bundled plugin, so it has one source. It holds placeholders until `init` maps the project, so the dropdown keeps `init`. (default)
- **Decision 7 changes** (Q12). Runs in your own terminal use claude-pod and write `pod-docs/`. The bundled workflow loads only in hosted sessions.
- **`disableSideloadFlags` gets a clear error, with no fallback** (Q6).
- **No claude-pod work** (Q7). Queue lines 18 and 22 stay PENDING.
- **Keep `pod-ports` and `pod-staging`** (human, Q14).
- **No `claude plugin validate` in CI.** CI has no `claude` binary. The leftover-`pod-docs` check and the install check cover the bundle. (default)
- **License:** claude-pod's MIT `LICENSE` ships in the bundle and is listed in `THIRD-PARTY-NOTICES.txt`. (default)

## Known risks
- **A text rename can break claude-pod logic,** for example a path built from parts (`'pod' + '-docs'`), a relative path that assumed one folder level, or text about `pod-docs/` that the rename makes wrong. Mitigation: the leftover check, and a smoke run of `init`, `plan`, and `task` in a test repo at each bump.
- **This repo's history disappears from the board** once it gets `.openaflow/`, because the board then stops reading `pod-docs/`. Mitigation: setup only happens when you agree, so you choose when. Plain Claude Code with claude-pod keeps working on `pod-docs/` either way.
- **The same-name replacement is silent** in Claude Code. Issue #35423 asked how a marketplace copy and a `--plugin-dir` copy combine and was closed with no maintainer answer. Mitigation: the version line, and a check on the pinned Claude Code version that the bundled `pod` replaces an installed `pod` and that its hooks run.
- **Team members on different app versions** see the mismatch notice, and one **Use** click changes the pin for everyone. Mitigation: the notice names both versions, and the change shows in git before it is committed.
- **The build needs `git` and the network.** Mitigation: skip the fetch when `dist/claude-pod` already matches the lock. CI already has both.
- **The bundled folder can be read-only** (install folder, AppImage mount). The workflow writes only to the repo, so this is not a problem. The hooks plugin already works from there.

## Open questions
- What is the oldest Claude Code version that supports two `--plugin-dir` flags? The research found no evidence. Check it on the oldest build you support.

## Verification
- A clean clone, then `pnpm build` and `pnpm package`, gives an app whose `resources/workflows/claude-pod` has `.claude-plugin/plugin.json` at the locked version and no `pod-docs` anywhere (`grep -r pod-docs` finds nothing).
- `bump-workflow <tag>` changes only the lock file. A tag that doesn't match its commit fails the build.
- In the installed app on Windows and on Linux, Add repo on a repo with no `.openaflow/` asks first. Then it creates `.openaflow/workflows/claude-pod/workflow.json` at the app's version, and the template state.
- New session shows bare skill names and "Workflow: claude-pod \<version\>". Starting `plan` runs `claude` with both `--plugin-dir` flags and `/pod:plan <text>`.
- That run writes `.openaflow/workflows/claude-pod/state/plans/<slug>.md` and nothing in `pod-docs/`. Its agents' Glob and Grep find files under the dot-folder. The board shows the run, and answering its queue writes that state folder's `handoff-queue.md`.
- With `workflow.json` set to another version, New session shows the mismatch notice. **Use \<version\>** rewrites the file, and the notice goes away.
- A repo with only `pod-docs/` shows its runs as today, and answering writes `pod-docs/handoff-queue.md`. A repo with both folders shows only the `.openaflow/` runs. When `.openaflow/` appears while the app runs, the board switches to it without a restart.
- With an installed `pod` of another version, a hosted session uses the bundled version, and its hooks still write the session ID.
- With `disableSideloadFlags` set in managed settings, New session ends with a stop bar that names the setting.

## Queue log

- `[2026-11-24 · PENDING · engineer → human · plan: default-workflow · sprint: default-workflow · slice: S3]` before hosting: the real-`claude` proof `packages/pty-host/test/real-workflow-start.test.ts` (bundled workflow writes only the state folder, and its hook runs) has never run; it needs your signed-in test config: `pnpm build && OPENAFLOW_REAL_CLAUDE=1 OPENAFLOW_REAL_CLAUDE_CONFIG_DIR=<your test claude config folder> pnpm vitest run packages/pty-host/test/real-workflow-start.test.ts`. (Sorted at plan complete, 2026-11-24: Before hosting.) **Resolution:** 2026-11-30 — ran with real `claude` on Windows (PR #173 fixed its outdated argument check): 1 passed; the bundled workflow wrote only the state folder, and the hooks plugin logged `SessionStart`.
- `[2026-11-24 · PENDING · engineer → human · plan: default-workflow · sprint: default-workflow · slice: A1]` decision: setup error words in the Add repo confirm (the contract set only the first, and its period was dropped per DESIGN.md): `This repo already has a .openaflow file or folder` · `The app has no workflow to set up. Please reinstall it` · `Setup is already running. Please wait` · `Setup failed. Please try again`. Value in use: these. **Resolution:** 2026-11-24 — default recorded: value in use; override anytime ([decisions.md](decisions.md#2026-11-24--setup-error-words-agent-default--override-anytime))
- `[2026-11-24 · PENDING · engineer → human · plan: default-workflow · sprint: default-workflow · slice: A1]` decision: in the Add repo confirm, **Create** is the primary button and takes the first focus (again after a failure), **Not now** is quiet, the facts sit under an open Details as in other confirms, and Escape acts as Not now unless Create is running. Value in use: as described. **Resolution:** 2026-11-24 — default recorded: value in use; override anytime ([decisions.md](decisions.md#2026-11-24--add-repo-confirm-buttons-agent-default--override-anytime))
- `[2026-11-24 · PENDING · engineer → human · plan: default-workflow · sprint: default-workflow · slice: N1]` now (product choice): **Set up** in a repo with `pod-docs/` runs hides those runs at once, because the board then reads only `.openaflow/` (the plan's known risk). Seen in the real app: the ⋯ modal closed and the page moved to another repo. Undo: delete `<repo>/.openaflow/`. A warning in the offer would make this clear. Value in use: no warning. **Resolution:** 2026-11-24 — the Add repo confirm and the Set up offer now warn for a repo with `pod-docs/`; a repo without it is set up on Add repo with no question ([decisions.md](decisions.md#2026-11-24--add-repo-sets-up-openaflow-with-no-question-unless-the-repo-has-pod-docs-human))
- `[2026-11-24 · PENDING · engineer → human · plan: default-workflow · sprint: default-workflow · slice: N1]` someday: the sidebar still reads `update pod` for a repo with no docs (`packages/model/src/runs.ts:43`), while the card now says "This repo has no workflow yet…". **Resolution:** 2026-11-24 — fixed in PR #168: the chip names the fix (`needs init`, `update app`, `set up`, `update pod`)
- `[2026-11-24 · PENDING · engineer → human · plan: default-workflow · sprint: default-workflow · slice: N1]` decision: New session look and words the Look left open: every control is off while a Use or Set up is sent; focus moves to the text field after one; the mismatch line and the setup offer share one slot above the buttons; at 375 px Use and Set up keep their width and New session fills the row; busy labels "Updating…" and "Setting up…"; Use errors "This repo already uses the app's version", "The app has no workflow to use. Please reinstall it", "This workflow isn't on the board anymore", "Can't read this repo's workflow.json", "Update failed. Please try again". Value in use: as described. **Resolution:** 2026-11-24 — default recorded: value in use; override anytime ([decisions.md](decisions.md#2026-11-24--new-session-workflow-controls-agent-default--override-anytime))
- `[2026-11-24 · PENDING · engineer → human · plan: default-workflow · sprint: default-workflow · slice: W4-fix]` decision: after a no-question setup on Add repo, the confirmation "Created .openaflow/workflows/claude-pod/" shows in a "Repo added" modal that closes itself after 3 s (Close or Escape sooner), because no file in the fix could show a line after the modal closes. A status line in `RunsScreen` would remove the modal. Value in use: the 3 s modal. **Resolution:** 2026-11-24 — default recorded: value in use; override anytime ([decisions.md](decisions.md#2026-11-24--repo-added-box-after-setup-agent-default--override-anytime))
- `[2026-11-24 · PENDING · reviewer → human · plan: default-workflow]` now (hardening): `pod-docs/features.md` had no rows for Setup, Use version, the version line, or the sideload stop line, and the Add repo row predated automatic setup (PR #166). **Resolution:** 2026-11-24 — rows added (Repo setup and workflow version, Workflow in New session, Sideload stop line) and the Screen 1 Add repo row updated
- `[2026-11-24 · PENDING · engineer → human · plan: default-workflow · slice: plan-fix]` someday: the sidebar chip still reads `update pod` for a set-up repo with no readable docs (and for a repo with no docs), from `runChip` in `RunsList.tsx` and `where` in `packages/model/src/runs.ts`. **Resolution:** 2026-11-24 — fixed in PR #168: the chip names the fix (`needs init`, `update app`, `set up`, `update pod`)
- `[2026-11-24 · PENDING · engineer → human · plan: default-workflow · slice: plan-fix]` now: in a set-up repo with no bundle, Continue in the Reply panel shows the bare word `workflow missing`, because `resume-flow.ts` maps no route words (finding 4's bug on the other button). (Sorted at plan complete, 2026-11-24: Fix next.) **Resolution:** 2026-11-27 — fixed in task pre-v010-fixes: Continue and Go show "The app doesn't have this repo's workflow. Please reinstall it" for `workflow missing`, from words New session and Resume share (`workflow-missing.ts`); other messages show as before.
- `[2026-11-24 · PENDING · engineer → human · plan: default-workflow · slice: plan-fix]` someday: nothing in CI catches a new empty template folder after a bump: `TEMPLATE_FOLDERS` lives in `setup-routes.ts`, its drift test skips when `dist` is missing (tests run before the build), and the release check can't read the list. Export it from `@openaflow/server` to close this. (Sorted at plan complete, 2026-11-24: Someday.) **Resolution:** 2026-11-27 — fixed in task pre-v010-fixes: `pnpm verify` builds the workflow before the tests, so the drift test runs in CI (PR #172's ubuntu unit job ran all 27 `setup-routes.test.ts` tests, 0 skipped), and with `CI` set a missing build fails it. A bump PR that adds an empty template folder now fails CI, so the export for the release check isn't needed.
- `[2026-11-24 · PENDING · engineer → human · plan: default-workflow · slice: plan-fix]` decision: a set-up repo whose docs are newer than version 2 gets no New session, with "… Update OpenAFlow to read them.", because the app's older `pod` could damage them. Value in use: as described. **Resolution:** 2026-11-24 — default recorded: value in use; override anytime ([decisions.md](decisions.md#2026-11-24--newer-workflow-docs-block-new-session-agent-default--override-anytime))
- `[2026-11-24 · PENDING · reviewer → human · plan: default-workflow]` now (hardening): the `TEMPLATE_FOLDERS` guard test in `setup-routes.test.ts:228` always skips in CI, because CI runs the tests before the workflow build (the ubuntu unit job shows 1 skipped). Build the workflow before the test step, or fail instead of skip when `CI` is set (PR #166, round 2). (Sorted at plan complete, 2026-11-24: Fix next.) **Resolution:** 2026-11-27 — fixed in task pre-v010-fixes: `pnpm verify` builds the workflow before `pnpm test`, so the guard runs in the CI unit job; with `CI` set, a missing build now fails the test instead of skipping it. `ci-workflow.test.ts` pins the order.
- `[2026-11-24 · PENDING · orchestrator → human · plan: default-workflow]` plan default-workflow complete — final PR https://github.com/alvionlabs/openaflow/pull/166, review pass (round 3, after two fix passes), 23 open entries sorted in the hand-back **Resolution:** 2026-11-27 — done: the final PR https://github.com/alvionlabs/openaflow/pull/166 merged.
- `[2026-11-24 · PENDING · orchestrator → human · plan: default-workflow]` gate 7 (plan-complete): plan default-workflow merged to `pod-staging` (final PR https://github.com/alvionlabs/openaflow/pull/166, review pass in round 3); staging PR https://github.com/alvionlabs/openaflow/pull/169 waits for your merge to `main`. Run the real-`claude` test first (queue, before hosting). **Resolution:** 2026-11-27 — done: the staging PR https://github.com/alvionlabs/openaflow/pull/169 merged to `main`.
- `[2026-11-24 · PENDING · engineer → human · plan: default-workflow · sprint: default-workflow · slice: F1]` someday: the workflow build renames `pod-docs` only in files that are valid UTF-8 and copies other files byte for byte; the leftover check scans raw bytes, so a binary file holding `pod-docs` fails the build. All 40 files in v0.11.10 are text. Value in use: UTF-8 only. (Sorted at plan complete, 2026-11-24: Someday.) **Resolution:** 2026-12-22 — accepted, value in use kept
- `[2026-11-24 · PENDING · engineer → human · plan: default-workflow · sprint: default-workflow · slice: F1]` someday: the workflow build refuses a symlink in claude-pod's source and names it, so no file from outside the checkout is copied. The contract was silent. Value in use: refuse. (Sorted at plan complete, 2026-11-24: Someday.) **Resolution:** 2026-12-22 — accepted, value in use kept
- `[2026-11-24 · PENDING · engineer → human · plan: default-workflow · sprint: default-workflow · slice: F1]` someday: the workflow build needs all five parts (`.claude-plugin/`, `skills/`, `agents/`, `docs/`, `LICENSE`); a later claude-pod that drops one fails the bump on purpose. Value in use: all five required. (Sorted at plan complete, 2026-11-24: Someday.) **Resolution:** 2026-12-22 — accepted, value in use kept
- `[2026-11-24 · PENDING · engineer → human · plan: default-workflow · sprint: default-workflow · slice: S1]` someday: a relative `OPENAFLOW_WORKFLOWS_DIR` gives no bundle, because the folder goes to `--plugin-dir` and a relative path depends on the working folder. The contract was silent. Value in use: absolute only. (Sorted at plan complete, 2026-11-24: Someday.) **Resolution:** 2026-12-22 — accepted, value in use kept
- `[2026-11-24 · PENDING · engineer → human · plan: default-workflow · sprint: default-workflow · slice: S1]` someday: a `.openaflow/workflows/<name>` folder (or its `state` folder) linked out of the repo is no workflow and is not read, like other links that leave the repo. The contract was silent. Value in use: skip it. (Sorted at plan complete, 2026-11-24: Someday.) **Resolution:** 2026-12-22 — accepted, value in use kept
- `[2026-11-24 · PENDING · engineer → human · plan: default-workflow · sprint: default-workflow · slice: S2]` someday: a Close or Keep on a queue line that reads the same in two state folders answers `changed` ("Two entries read the same. Answer it in the chat.") before the Done check runs, so it never gives `409 NOT_DONE`. The page shows Close and Keep only when the Done check allows them. Value in use: duplicate check first. (Sorted at plan complete, 2026-11-24: Someday.) **Resolution:** 2026-12-22 — accepted, value in use kept
- `[2026-11-24 · PENDING · engineer → human · plan: default-workflow · sprint: default-workflow · slice: S2]` someday: the queue writer refuses a bad state folder with the words `bad state folder` (outcome `failed`, no file touched). The contract gave no text. Value in use: those words. (Sorted at plan complete, 2026-11-24: Someday.) **Resolution:** 2026-12-22 — accepted, value in use kept
- `[2026-11-24 · PENDING · engineer → human · plan: default-workflow · sprint: default-workflow · slice: S3]` someday: the Settings run-wrapper preview shows both `--plugin-dir` flags whenever a bundle exists, though a repo without `.openaflow/` loads only the hooks one; the preview is not tied to a repo. Value in use: both flags. (Sorted at plan complete, 2026-11-24: Someday.) **Resolution:** 2026-12-22 — accepted, value in use kept
- `[2026-11-24 · PENDING · engineer → human · plan: default-workflow · sprint: default-workflow · slice: S3]` someday: Resume uses the repo's state now, so a session started before setup resumes with the bundled workflow, and a set-up repo with no bundle answers `409 workflow missing`. Value in use: state now. (Sorted at plan complete, 2026-11-24: Someday.) **Resolution:** 2026-12-22 — accepted, value in use kept
- `[2026-11-24 · PENDING · engineer → human · plan: default-workflow · sprint: default-workflow · slice: T1]` someday: the sideload stop line was checked on a static page built from the real stop-bar markup and CSS, not in the desktop shell. The shell can't point at a test managed-settings file (only `startServer` takes `managedSettings`; no env sets it), and a real run would need a write to `/etc`. An env such as `OPENAFLOW_MANAGED_SETTINGS` would allow a real-app check. (Sorted at plan complete, 2026-11-24: Someday.) **Resolution:** 2026-12-22 — accepted, the check on a static page is enough
- `[2026-11-24 · PENDING · engineer → human · plan: default-workflow · sprint: default-workflow · slice: R1]` someday: a failed **Use <version>** write answers `500 {"error":"update failed: <code>"}` and logs `failed`; the contract set no text. Value in use: those words. (Sorted at plan complete, 2026-11-24: Someday.) **Resolution:** 2026-12-22 — accepted, value in use kept
- `[2026-11-24 · PENDING · engineer → human · plan: default-workflow · sprint: default-workflow · slice: R1]` someday: setup checks for `.openaflow` again just before its final rename, but on Linux and macOS a rename replaces an empty folder, so an empty `.openaflow` made in that tiny gap would be lost. No test can reach it; written in `actions.md` Watch out. (Sorted at plan complete, 2026-11-24: Someday.) **Resolution:** 2026-12-22 — accepted, value in use kept
- `[2026-11-24 · PENDING · engineer → human · plan: default-workflow · sprint: default-workflow · slice: N1]` someday: a repo where `.openaflow` is a file keeps the setup offer, and **Set up** always refuses with "This repo already has a .openaflow file or folder". (Sorted at plan complete, 2026-11-24: Someday.) **Resolution:** 2026-12-22 — accepted, value in use kept
- `[2026-11-24 · PENDING · engineer → human · plan: default-workflow · sprint: default-workflow · slice: W4-fix]` someday: a failed no-question setup shows only **Close**, no retry; the user retries from New session's Set up offer. (Sorted at plan complete, 2026-11-24: Someday.) **Resolution:** 2026-12-22 — accepted, value in use kept
- `[2026-11-24 · PENDING · engineer → human · plan: default-workflow · sprint: default-workflow · slice: W4-fix]` someday: a `201` with no `podDocs` field asks, with the warning (safe side). The server always sends the field. (Sorted at plan complete, 2026-11-24: Someday.) **Resolution:** 2026-12-22 — accepted, value in use kept
- `[2026-11-24 · PENDING · reviewer → human · plan: default-workflow]` someday (hardening): the Windows `installAndStart` in `packages/desktop/scripts/release-check.ts:62` runs neither `missingParts` nor `checkNoPodDocs` on the installed resources (PR #166). (Sorted at plan complete, 2026-11-24: Someday.) **Resolution:** 2026-12-22 — dropped, a small test or check gap
- `[2026-11-24 · PENDING · reviewer → human · plan: default-workflow]` someday (product choice): the browser build shows "This repo has no workflow yet. Set it up…" with no **Set up** button, because setup is in New session, which needs the desktop app (PR #166). (Sorted at plan complete, 2026-11-24: Someday.) **Resolution:** 2026-12-22 — dropped, a small display limit
