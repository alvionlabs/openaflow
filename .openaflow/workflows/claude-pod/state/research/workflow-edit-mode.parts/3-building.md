# Research: Edit mode for an agent workflow (angle: building)

_Generated: 2026-12-25 · Depth: standard, extended on request · Researchers: 1 · Searches: 6 · Pages read: 12_

**Assumptions:**
- The user edits the workflow that later runs use. The user does not edit a live run.
- One person edits. There is no shared or concurrent editing.
- The workflow is a Claude Code plugin that runs in the user's Claude Code.
- The human gates (plan interview, look pick, go) must stay.
- The app starts `claude` in a terminal, and the user answers questions there.
- Coverage limits: I read only the first 100,000 of 308,565 characters of the hooks reference, and 100,000 of 109,715 of the skills page. I did not read the subagents page or the Agent SDK overview.

## What exists

| Name | Link | What it does | Alive? (last release · stars · users) | License | How close to the idea |
|------|------|--------------|---------------------------------------|---------|-----------------------|
| Claude Code dynamic workflows | [docs](https://code.claude.com/docs/en/workflows) | A JavaScript script runs the loop and calls subagents. Plugins can ship these scripts. | Current docs. Numbers: no evidence found | no evidence found | Close for orchestration. No user input during a run. |
| Claude Agent SDK and `claude -p` | [docs](https://code.claude.com/docs/en/headless) | Your program calls the Claude Code agent loop | Current docs | no evidence found | A way to run the loop in code |
| Claude Code hooks | [docs](https://code.claude.com/docs/en/hooks) | Run at lifecycle events. Some can block an action. | Current docs | no evidence found | A guard, not a definition format |
| Claude Code skills | [docs](https://code.claude.com/docs/en/skills) | Prompt instructions. Can insert shell output before Claude reads them. | Current docs | no evidence found | A way to feed a definition into a prompt |
| Claude Code plugin manifest (`userConfig`, data folder) | [docs](https://code.claude.com/docs/en/plugins-reference) | Saved user values and a folder that survives updates | Current docs | no evidence found | A place for user settings |
| VS Code settings | [docs](https://code.visualstudio.com/docs/configure/settings) | User and workspace values over defaults | Docs live | no evidence found | A model for an overlay |
| Kustomize base and overlay | [discussion](https://github.com/argoproj/argo-rollouts/discussions/890) | Patches on top of base files | no evidence found | no evidence found | A model for an overlay with loud failure |
| Camunda process definitions | [docs](https://docs.camunda.io/docs/components/best-practices/operations/versioning-process-definitions/) | Versioned definitions with running instances | Docs live | no evidence found | A model for run and version handling |
| React Flow examples | [examples](https://reactflow.dev/examples) | Canvas examples. Some are marked Pro. | Page live | no evidence found | Building blocks for the editor |

## Gaps and angles

### What each way of following a definition guarantees

The "guarantees" and "fails" cells are my reading of the sourced facts in the lists below.

| Way | What it guarantees | Where it fails |
|-----|--------------------|----------------|
| A. The prompt tells the agent to read the file | Nothing. The model decides what runs next. | The model can skip or reorder steps. Compaction can cut instruction text. |
| A2. The skill inserts the resolved definition with a script | Code computes the text that Claude gets. A failed command stops the skill. | Claude still decides what to do with it. A setting can turn off the shell step. |
| B. A script computes the next step | The answer is deterministic when the agent calls the script. | Nothing makes the agent call it, unless a hook checks. |
| C. Hooks enforce the order | A `PreToolUse` deny blocks the tool call in every permission mode. | Not a hard guarantee (see the mod caveat). A hook cannot start a step. Failures let the action through by default. |
| D. A dynamic workflow script runs the loop | The script decides the order and branches. | No user input mid-run. No direct file access from the script. |
| E. Your code runs the loop, one SDK or `claude -p` call for each step | Code decides which step starts next, and can check the output first. | The model still decides what happens inside a step. Your app must handle questions and permissions. |

### Facts about prompts, hooks, and workflows

- With skills, subagents, and agent teams, Claude decides what runs next. With workflows, the script decides. — [source](https://code.claude.com/docs/en/workflows)
- Claude Code does not re-read a skill file on later turns. After auto-compaction, it keeps the first 5,000 tokens of each skill, within a shared 25,000-token budget. Older skills can be dropped. — [source](https://code.claude.com/docs/en/skills)
- The `` !`command` `` syntax runs before Claude sees the skill. The output replaces the placeholder. A failed command stops the invocation. `disableSkillShellExecution` turns this off. — [source](https://code.claude.com/docs/en/skills)
- `PreToolUse`, `Stop`, and `SubagentStop` can block. `SubagentStart` cannot. — [source](https://code.claude.com/docs/en/hooks)
- By default, a hook that fails or times out does not stop the action. `"onFailure": "block"` changes this from v2.1.295, but has no effect on `Stop` or `SubagentStop`. — [source](https://code.claude.com/docs/en/hooks)
- A `PreToolUse` deny holds in every permission mode. — [source](https://code.claude.com/docs/en/hooks-guide)
- **Mod caveat: hooks are not a hard guarantee.** A machine can lack managed settings and a `managed-mcp.json` file, and the session can lack a Team or Enterprise `/login`. In that setup, a "mod" (a plugin component) can approve a call that a `PreToolUse` hook blocked. In plan mode, it can do so only for read-only calls. — [source](https://code.claude.com/docs/en/hooks-guide)
- Claude Code overrides a `Stop` hook after eight blocks in a row with no tool call between them. — [source](https://code.claude.com/docs/en/hooks-guide)
- Command hooks cannot trigger commands or tool calls. — [source](https://code.claude.com/docs/en/hooks-guide)
- A project settings file can override the user's `disableAllHooks` value. So project settings can turn hooks off. — [source](https://code.claude.com/docs/en/hooks)
- A workflow run takes no user input mid-run. For sign-off between stages, the docs say to run each stage as its own workflow. — [source](https://code.claude.com/docs/en/workflows)
- A workflow script has no filesystem or shell access and cannot import modules. It accepts input through `args`. — [source](https://code.claude.com/docs/en/workflows)
- A workflow run does not continue on its own after you exit Claude Code. Claude must relaunch it. Users can turn workflows off, and Pro users must turn them on. — [source](https://code.claude.com/docs/en/workflows)

### Code runs the loop: what it costs

**Questions in the middle of a step**
- In the SDK, Claude's questions (`AskUserQuestion`) and permission requests reach your `canUseTool` callback. The call waits until the callback returns. — [source](https://code.claude.com/docs/en/agent-sdk/user-input)
- For a long wait, a `PreToolUse` hook can return `defer`. The process can then exit and resume later. — [source](https://code.claude.com/docs/en/agent-sdk/user-input)
- One question call holds 1 to 4 questions with 2 to 4 options each. `AskUserQuestion` is not available in subagents started with the Agent tool. — [source](https://code.claude.com/docs/en/agent-sdk/user-input)
- In a Manual mode `claude -p` run, a call that needs approval is denied unless something approves it, such as a hook or `--permission-prompt-tool`. With `--permission-prompts none` or `dontAsk`, Claude cannot get an answer to `AskUserQuestion`. — [source](https://code.claude.com/docs/en/headless)

**The live terminal**
- `claude -p` runs non-interactively. Commands that only run in the terminal interface are not available. User-invoked skills work. — [source](https://code.claude.com/docs/en/headless)
- So an app that moves to `-p` or the SDK must build its own views for output, questions, free replies, and approvals. This is my inference from the facts above.

**Resume and context**
- A session stores the conversation, not the filesystem. A new call gets the earlier context only if you continue or resume a session. — [source](https://code.claude.com/docs/en/agent-sdk/sessions)
- Session files are local to the machine. The docs say that passing results into a fresh session's prompt is often more robust than moving transcripts. — [source](https://code.claude.com/docs/en/agent-sdk/sessions)
- `claude -p --resume <id>` finds the session in any project on the machine. — [source](https://code.claude.com/docs/en/headless)
- Can the interactive terminal resume a session that the SDK made? No evidence found on these pages.

**Other costs and risks**
- `--bare` skips discovery of hooks, skills, subagents, and `CLAUDE.md`, does not run plugin hooks, and does not use the subscription login. The docs say it will become the default for `-p` in a future release. A code loop that needs the plugin must handle this change. — [source](https://code.claude.com/docs/en/headless)
- Without `--bare`, `claude -p` runs a project's hooks and MCP servers even in a folder you never trusted. — [source](https://code.claude.com/docs/en/headless)
- A run can end with no valid structured output, and an API error can leave `subtype` as `success`. Your code must check `is_error` and `structured_output`. — [source](https://code.claude.com/docs/en/headless)
- Dynamic workflow runs do not pause at a usage limit under `-p` or the SDK. The agents fail. — [source](https://code.claude.com/docs/en/workflows)
- Whether an SDK app may use a claude.ai subscription: no evidence found (overview page not read).

### Overlay against a full copy

| Question | VS Code settings | Kustomize overlay |
|----------|------------------|-------------------|
| How changes combine | Primitives and arrays are replaced. Objects merge key by key. ([source](https://code.visualstudio.com/docs/configure/settings)) | A patch names a target by group, version, kind, and name ([source](https://github.com/argoproj/argo-rollouts/discussions/890)) |
| The default changes a value the user changed | The user's value wins, because the later scope overrides. The page describes no notice. | No evidence found |
| The default removes the thing the user changed | The page does not say. It says incorrect setting names are highlighted in the file. | The build fails with "no matches for Id ... failed to find unique target for patch". A maintainer says to add the resource or remove the patch. ([source](https://github.com/argoproj/argo-rollouts/discussions/890)) |

The Kustomize source is a GitHub discussion, not official documentation.

### A place for user settings in a plugin

- `userConfig` values are prompted for when the plugin is enabled. Non-sensitive values are saved in the user's `settings.json` under `pluginConfigs`. — [source](https://code.claude.com/docs/en/plugins-reference)
- A `userConfig` value is a string, number, boolean, directory, or file. A string can have fixed options or be a list. — [source](https://code.claude.com/docs/en/plugins-reference)
- `${CLAUDE_PLUGIN_DATA}` is kept across plugin updates. By default, it is deleted when the last installation is uninstalled. `${CLAUDE_PLUGIN_ROOT}` changes on update. — [source](https://code.claude.com/docs/en/plugins-reference)
- These variables are not in the environment of Bash commands that Claude runs. In a skill body, Claude Code substitutes the path inline. — [source](https://code.claude.com/docs/en/plugins-reference)
- A `version` in `plugin.json` keeps users on that version until the author changes it. Some local and command sources are not pinned. — [source](https://code.claude.com/docs/en/plugins-reference)

### Other gaps

- `skillOverrides` does not affect plugin skills. A user cannot switch off one plugin step with it. — [source](https://code.claude.com/docs/en/skills)
- Hook `additionalContext` is capped at 10,000 characters. Over the cap, Claude gets only a path and a preview. — [source](https://code.claude.com/docs/en/hooks)
- React Flow marks these examples as Pro: Undo and Redo, Copy and Paste, Auto Layout, Helper Lines, Editable Edge, Expand and Collapse. I did not check the Pro terms. — [source](https://reactflow.dev/examples)
- I found no official Claude Code feature that reads a declarative workflow definition. This is `no evidence found`, not proof that none exists.
- Sourced guidance on stable step ids, separate layout data, readable diffs, migrations, and locked steps in editors: `no evidence found`.

## Best practices

- Use code for what must be certain, and a model for judgment. Command hooks give deterministic control. — [source](https://code.claude.com/docs/en/hooks-guide)
- Write skill guidance as standing instructions, because the file is not read again. — [source](https://code.claude.com/docs/en/skills)
- In a `Stop` hook, read `stop_hook_active` and exit early when it is true. — [source](https://code.claude.com/docs/en/hooks-guide)
- Set `"onFailure": "block"` on a `PreToolUse` gate. — [source](https://code.claude.com/docs/en/hooks)
- Write injected context as facts, not commands. — [source](https://code.claude.com/docs/en/hooks)
- Keep files that must survive an update out of the plugin's install folder. — [source](https://code.claude.com/docs/en/plugins-reference)
- Consider passing results between steps as your own data instead of moving transcripts. — [source](https://code.claude.com/docs/en/agent-sdk/sessions)
- Let a running instance stay on the version it started with. New instances use the latest. — [source](https://docs.camunda.io/docs/components/best-practices/operations/versioning-process-definitions/)
- For the canvas, the Validation, Preventing Cycles, Save and Restore, Dagre Tree, and Elkjs Tree examples are free. — [source](https://reactflow.dev/examples)

## Ideas to consider

All of these are (own idea).

### Following the definition

- **A2 plus a narrow C.** A script validates the file, merges it with the default, and prints the step list into the skill. A `PreToolUse` hook guards only the few orders that matter. Grows from the guarantee table.
- **Do not move to `-p` or the SDK for the first version.** It replaces the terminal where the user answers today. Grows from [the headless docs](https://code.claude.com/docs/en/headless).
- **If order must be strict later, try one interactive `claude` session for each step.** The app starts the next session when a step writes its result file. The terminal stays. I found no source for this pattern, so test it first.
- Let the run record each step as it starts. The app can then show a skipped or extra step. This joins parked idea 1.
- A dynamic workflow can later run one stage with no human gate, such as a wave of parallel slices, with the definition passed through `args`.

### The definition file

- Store only the user's changes. Updates to the default then still arrive.

  ```json
  {
    "schemaVersion": 1,
    "base": "default",
    "steps": {
      "research": { "enabled": false },
      "final-review": { "model": "opus" }
    }
  }
  ```

- Key steps by a stable id in an object, not in an array. VS Code replaces arrays as a whole and merges objects by key. Never reuse or rename an id.
- Treat a missing field as "use the default". Do not write defaults back.
- When an override names a step that the default no longer has: warn and ignore it for an optional setting, and stop the run with a clear message for a gate. Do not drop it silently.
- To report a changed default, store the default value that the user overrode. Then the app can say "the default changed since your edit".
- Put the file in the repo or in the app's own config folder, not in `userConfig`. `userConfig` holds flat values in the user's settings, which does not fit a list of steps. `${CLAUDE_PLUGIN_DATA}` can hold a user-level file, but an uninstall deletes it by default.
- Keep canvas positions out of the file. Compute the layout.
- Publish one JSON Schema, and check it in one script that both the app and the plugin call. Each error names the step id, the field, and the fix.
- Migrate in code, one version at a time. Refuse a newer `schemaVersion` with a clear message.
- Parked idea 2 (a whole plugin folder for each workflow) is a full copy. Per the brief, a same-name plugin replaces the whole plugin, so default updates do not reach the copy. Keep it as a later "eject" option.

### Run and definition

- At run start, write the resolved definition (default plus changes, with the plugin version) into the run's folder. The run and the canvas read only that copy. Edits apply to the next run.
- Do not build run migration. A user can start a new run.

### Restricting edits

- The default declares what is allowed: `required`, `canDisable`, and `requires: [ids]`. The editor and the validator read the same rules.
- Lock the human gates and the final PR at first.
- Show a locked step with its reason.

### First versions, ranked by effort and value

| Rank | Version | Effort | Value | Note |
|------|---------|--------|-------|------|
| 1 | List of steps with on/off switches, for optional steps only | Small | Medium | Proves the whole path: file, validation, plugin reads it, run pins it |
| 2 | Rank 1 plus a few settings for each step (model, extra instructions) | Small to medium | High | Probably the best stop for a first release |
| 3 | Read-only canvas of the definition, with edits in a side panel | Medium | Medium to high | Reuses the run canvas. Needs no undo, connect, or drag |
| 4 | Add custom steps in fixed slots ("after X") | Medium to large | High for some users | Needs rules for what a custom step gets and returns |
| 5 | Free canvas with custom edges, branches, and loops | Very large | Unknown | Needs a real execution engine, undo and redo, and full graph validation |

For the smallest version: build rank 1 and the file format for rank 2.

## Questions for the plan

- Must the app guarantee the order, or only show what happened? — why it matters: prompts cannot guarantee order, and hooks can fail open or be overridden by a mod ([hooks guide](https://code.claude.com/docs/en/hooks-guide)) — options: trust the prompt and show drift / guard a few gates with hooks / move the loop into code
- Is the terminal a must? — why it matters: `-p` and the SDK are not the interactive terminal ([headless](https://code.claude.com/docs/en/headless)) — options: keep one session / one terminal session for each step / build own chat and approval views
- What does a user want to change first? — why it matters: it picks the rank above — options: skip steps / change models and instructions / add own steps / reorder
- Where does the definition live? — why it matters: `userConfig` is user level, and the plugin data folder is deleted on uninstall by default ([plugin reference](https://code.claude.com/docs/en/plugins-reference)) — options: per repo / per user in the app's folder / default per user with repo overrides
- What happens when an update removes a step that the user changed? — why it matters: a Kustomize patch with no target stops the build ([discussion](https://github.com/argoproj/argo-rollouts/discussions/890)) — options: stop / warn and ignore / stop only for gates
- Do edits affect a run that is already going, including a resumed one? — why it matters: Camunda keeps instances on their start version ([Camunda](https://docs.camunda.io/docs/components/best-practices/operations/versioning-process-definitions/)) — options: pin a snapshot / read live / ask on resume
- Must the plugin work without the app? — why it matters: the plugin then needs its own default and validator — options: the plugin owns the default and schema / the app owns them

## Suspect pages

- `none`. The code.claude.com pages carry a header block that tells agents to use a docs search endpoint. It looks like normal site metadata. I did not use it.

## Sources

- Orchestrate subagents at scale with dynamic workflows — https://code.claude.com/docs/en/workflows — 2026-12-25
- Hooks reference — https://code.claude.com/docs/en/hooks — 2026-12-25
- Automate actions with hooks — https://code.claude.com/docs/en/hooks-guide — 2026-12-25
- Skills — https://code.claude.com/docs/en/skills — 2026-12-25
- Handle approvals and user input — https://code.claude.com/docs/en/agent-sdk/user-input — 2026-12-25
- Run Claude Code programmatically — https://code.claude.com/docs/en/headless — 2026-12-25
- Work with sessions — https://code.claude.com/docs/en/agent-sdk/sessions — 2026-12-25
- Plugin manifest reference — https://code.claude.com/docs/en/plugins-reference — 2026-12-25
- VS Code: user and workspace settings — https://code.visualstudio.com/docs/configure/settings — 2026-12-25
- Argo Rollouts discussion 890 (Kustomize patch target) — https://github.com/argoproj/argo-rollouts/discussions/890 — 2026-12-25
- React Flow examples — https://reactflow.dev/examples — 2026-12-25
- Camunda: versioning process definitions — https://docs.camunda.io/docs/components/best-practices/operations/versioning-process-definitions/ — 2026-12-25
