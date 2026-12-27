# Research: edit mode for OpenAFlow's workflow

_Generated: 2026-12-25 · Depth: standard, extended · Researchers: 3 · Searches: 21 · Pages read: 36 (1 more fetch failed)_

**Assumptions:**

- "Edit mode" changes the workflow definition that later runs use. It does not change a live run.
- One person builds and uses the editor. No shared editing.
- The workflow is small, about 10 steps, with one repeated sprint block.
- The workflow is a Claude Code plugin. The app starts `claude` in a terminal, and the user answers there.
- The human gates (plan interview, look pick, go) stay.
- A same-named plugin replaces the whole plugin. This comes from the brief. This research did not check it.

**Words used here**

- **Definition:** a file that lists the workflow's steps and their settings.
- **Overlay:** a second file that holds only your changes. A program lays it over the default.
- **Snapshot:** a frozen copy of the definition that one run uses.
- **Hook:** your own command that Claude Code runs at a set moment, such as before a tool call. Some hooks can block the action.
- **Schema:** the rules for which fields a file can hold. A **schema version** is the number of those rules.
- **`claude -p` and the Agent SDK:** two ways for a program to drive Claude Code without its interactive terminal.

## Short answer

**The evidence supports:**

- Keep your changes outside the plugin's install folder. In other tools, updates overwrote local edits or broke layered content ([claude-code 55083](https://github.com/anthropics/claude-code/issues/55083), [Spec Kit 3849](https://github.com/github/spec-kit/issues/3849)).
- Give each run its own copy of the definition. n8n and Archon do this ([n8n](https://raw.githubusercontent.com/n8n-io/n8n/master/packages/%40n8n/db/src/entities/execution-data.ts), [Archon](https://raw.githubusercontent.com/coleam00/Archon/dev/CHANGELOG.md)).
- Do not expect prompt text to keep the step order. Claude decides what runs next in a skill ([docs](https://code.claude.com/docs/en/workflows)). One user reports skipped phases ([81727](https://github.com/anthropics/claude-code/issues/81727)).
- A second writer of the format costs upkeep. Archon removed its experimental visual builder for this reason and because it had no supported user ([issue 7507](https://github.com/coleam00/Archon/issues/7507)).

**The evidence does not support:**

- That hooks give a hard guarantee. They can fail open or be overridden ([hooks](https://code.claude.com/docs/en/hooks), [hooks guide](https://code.claude.com/docs/en/hooks-guide)).
- That users ask for step switches. No direct request was found. The support is indirect: a reviewer found fixed flows too heavy for small work ([review](https://martinfowler.com/articles/exploring-gen-ai/sdd-3-tools.html)).
- Any model for locked steps. No tool that the researchers read has one (`no evidence found`).
- That a full canvas editor is needed. A direct comparison of canvas, text file, and form: `no evidence found`.
- That no one has built this. One researcher found no tool with locked default steps, canvas edit, and a run view from one definition. Another found no official Claude Code feature that reads such a definition. Both are `no evidence found`, not proof.

**Suggested smallest first version (suggestion, the researchers' own idea):**

1. On/off switches for the optional steps only. No new steps, no reorder, no free wiring.
2. An overlay file that holds only the changes, with a schema version. Leave room for model and extra instructions per step.
3. A script checks the file and merges it with the default at run start. The result is the run's snapshot.
4. claude-pod reads the snapshot. The app draws it.

This version controls what Claude is told. It does not guarantee what Claude does. No part says which claude-pod steps are optional. The parts differ on the edit surface and on per-step settings (see **Where the parts differ**).

## What exists

"Not checked" and "no evidence found" are kept from the research.

| Name | Link | What it does | Alive? (last release · stars · users) | License | How close to the idea |
|------|------|--------------|---------------------------------------|---------|-----------------------|
| CC Workflow Studio | [repo](https://github.com/breaking-brake/cc-wf-studio), [releases](https://github.com/breaking-brake/cc-wf-studio/releases) | VS Code canvas for agent workflows. Saves JSON. A CLI and an MCP server (a tool link for agents) edit the same files. A Run button runs the workflow. | 3.36.0, dated 11 Jul (no year shown) · 5.5k stars · 1,066 commits, 44 open issues | Extension AGPL-3.0-or-later; `core`, `mcp`, `cli` MIT | Closest for the editor. The page mentions no run status view. |
| Archon | [repo](https://github.com/coleam00/Archon), [docs](https://archon.diy/reference/workflow-language/) | YAML workflows for coding agents, as a graph of steps with no loops back (DAG). A repo file with the same name overrides a bundled default. | 0.20.2 on 2026-12-19 ([changelog](https://raw.githubusercontent.com/coleam00/Archon/dev/CHANGELOG.md)) · 24.2k stars | MIT | Closest for definition, override, and run snapshot. No visual editor now. |
| n8n | [publish docs](https://docs.n8n.io/build/understand-workflows/save-and-publish-workflows.md), [forum thread](https://community.n8n.io/t/canvas-builders-for-conv-ai-look-amazing-in-the-demo-and-then-you-hit-40-nodes/312048) | General automation canvas with draft and published versions, and sub-workflows. | Forum posts from September 2026 | Not checked | A model for draft, publish, step off switch, run snapshot. Not for coding agents. |
| flowdiff | [announcement](https://community.n8n.io/t/flowdiff-readable-diffs-and-git-versioning-for-n8n-workflows/328122) | Readable diffs for n8n workflows. | Announced 2026-11-11 | Open source (name not found) | Low. Solves only the diff problem. |
| Dify | [source](https://raw.githubusercontent.com/langgenius/dify/main/api/services/app_dsl_service.py) | AI app builder. Exports and imports YAML. | Not checked | Not checked | A model for a versioned file format. |
| GitHub Spec Kit | [docs](https://github.github.com/spec-kit/how-to/customization.html) | Presets and local overrides change templates and commands. Extensions and workflows add steps. No visual editor on the page. | No evidence found | No evidence found | Medium. A changeable agent workflow, edited as files. |
| GitHub Actions | [re-run docs](https://docs.github.com/en/actions/how-tos/manage-workflow-runs/re-run-workflows-and-jobs) | Runs jobs with dependencies. | Not checked | Not checked | A model for "a run is tied to a commit". |
| OpenAI Agent Builder | [deprecations](https://developers.openai.com/api/docs/deprecations) | OpenAI's workflow builder. | No. Notice 2026-06-03, shutdown 2026-11-30. The page gives no reason. | Not checked | Retired. Replacements: Agents SDK or ChatGPT Workspace Agents. |
| Claude Code dynamic workflows | [docs](https://code.claude.com/docs/en/workflows) | A JavaScript script runs the loop and calls subagents. Plugins can ship these scripts. | Current docs | No evidence found | Close for step order. No user input during a run. |
| Claude Agent SDK and `claude -p` | [docs](https://code.claude.com/docs/en/headless) | Your program calls the Claude Code agent loop. | Current docs | No evidence found | A way to run the loop in code. |
| Claude Code hooks | [docs](https://code.claude.com/docs/en/hooks) | Run at set moments. Some can block an action. | Current docs | No evidence found | A guard, not a definition format. |
| Claude Code skills | [docs](https://code.claude.com/docs/en/skills) | Prompt instructions. Can insert command output before Claude reads them. | Current docs | No evidence found | A way to feed a definition into a prompt. |
| Claude Code plugin manifest | [docs](https://code.claude.com/docs/en/plugins-reference) | Saved user values (`userConfig`) and a data folder that survives updates. | Current docs | No evidence found | A place for user settings. |
| VS Code settings | [docs](https://code.visualstudio.com/docs/configure/settings) | User and workspace values over defaults. | Docs live | No evidence found | A model for an overlay. |
| Kustomize overlay | [discussion](https://github.com/argoproj/argo-rollouts/discussions/890) | Patches on top of base files. | No evidence found | No evidence found | A model for an overlay that fails loudly. |
| Camunda process definitions | [docs](https://docs.camunda.io/docs/components/best-practices/operations/versioning-process-definitions/) | Versioned definitions with running instances. | Docs live | No evidence found | A model for runs and versions. |
| React Flow examples | [examples](https://reactflow.dev/examples) | Canvas examples. Some are marked Pro. | Page live | No evidence found | Building blocks for the editor. |

Not checked: Flowise, Langflow. No tool here was tested by hand.

### How other tools store a definition

| Tool | Format and place | Version field | Canvas positions | Edit by hand and in UI |
|------|------------------|---------------|------------------|------------------------|
| CC Workflow Studio | JSON in `.vscode/workflows/*.json` ([repo](https://github.com/breaking-brake/cc-wf-studio)) | `version` (required), `schemaVersion` (optional) ([types](https://raw.githubusercontent.com/breaking-brake/cc-wf-studio/main/packages/core/src/types/workflow-definition.ts)) | In the definition (same types file) | UI and agents. Hand edit: no evidence found. |
| Archon | YAML in `.archon/workflows/` or `~/.archon/workflows/`; steps with `id` and `depends_on` ([docs](https://archon.diy/reference/workflow-language/)) | No evidence found | No evidence found | Hand edit only now, with `archon validate workflows` to check ([changelog](https://raw.githubusercontent.com/coleam00/Archon/dev/CHANGELOG.md)) |
| n8n | Database; each run keeps a JSON copy ([run data](https://raw.githubusercontent.com/n8n-io/n8n/master/packages/%40n8n/db/src/entities/execution-data.ts)) | `typeVersion` per step ([node interface](https://raw.githubusercontent.com/n8n-io/n8n/master/packages/workflow/src/interfaces.ts)); a workflow version id per run (run data) | In the definition, required (node interface) | UI with autosave, one editor at a time ([docs](https://docs.n8n.io/build/understand-workflows/save-and-publish-workflows.md)). Hand edit: no evidence found. |
| Dify | YAML ([source](https://raw.githubusercontent.com/langgenius/dify/main/api/services/app_dsl_service.py)) | `version`, checked on import; some mismatches wait for the user to confirm (same source) | Import removes the view position. Step positions seem to stay (inference, same source). | UI, plus export and import. Hand edit: no evidence found. |

CC Workflow Studio keeps sub-agents on the canvas and writes files such as `.claude/agents/*.md` only on export or run. Some step types work only in Claude Code ([releases](https://github.com/breaking-brake/cc-wf-studio/releases)).

## Gaps and angles

### What users report about visual editors

- Git diffs of canvas workflows are noisy. One n8n user got "hundreds of lines of raw JSON: timestamps, IDs and canvas positions". A save also removes default values, so one rename showed as seven changes. This is one report, from a tool author ([source](https://community.n8n.io/t/flowdiff-readable-diffs-and-git-versioning-for-n8n-workflows/328122)).
- Merge conflicts are hard when prompts or code are inside JSON. A Node-RED user wrote that "it's impossible to merge changes inside function or template node" ([source](https://discourse.nodered.org/t/git-merge-conflicts-from-node-red-ui/83037)). The thread got no reply and closed in January 2024.
- Large canvases become unreadable. One n8n user put the start of the trouble at about 15 to 20 steps. Users answer with sub-workflows and clear names ([source](https://community.n8n.io/t/canvas-builders-for-conv-ai-look-amazing-in-the-demo-and-then-you-hit-40-nodes/312048)).
- One author argues that visual AI workflow builders are dying, because coding agents now write workflow code. He lists Flowise, Relay.app, OpenAI Agent Builder, and others as shut down or deprecated. He works for a company that uses code scripts instead ([source](https://adriankrebs.ch/blog/death-of-ai-workflow-builders/)). This research confirmed only the Agent Builder notice ([deprecations](https://developers.openai.com/api/docs/deprecations)).
- Archon also removed the routes that read, save, and delete workflows. Users edit files ([changelog](https://raw.githubusercontent.com/coleam00/Archon/dev/CHANGELOG.md)).

### What users want to change in coding-agent workflows

- Plugin updates overwrite local prompt edits: "There is no diff, no merge step, and no warning". The request was closed as not planned on 2026-06-01, with no user comments. It describes April 2026 behavior ([source](https://github.com/anthropics/claude-code/issues/55083)).
- Layered changes can also break on upgrade. In Spec Kit, a forced upgrade removed preset and extension content from generated skill files. The issue is closed. The page does not prove that the fix works ([source](https://github.com/github/spec-kit/issues/3849)).
- A fixed flow can be too heavy. A Thoughtworks reviewer called one tool's flow on a small bug "like using a sledgehammer to crack a nut", and Spec Kit "overkill" for a mid-sized feature ([source](https://martinfowler.com/articles/exploring-gen-ai/sdd-3-tools.html)).
- The Spec Kit customization page does not describe how to skip a built-in step or choose a model. This is not proof that it cannot ([source](https://github.github.com/spec-kit/how-to/customization.html)).
- Archon overrides a whole workflow. The part of the docs that was read shows no way to change one step ([docs](https://archon.diy/reference/workflow-language/)).

### Step order written in prompts

- One user reports that the agent skipped a planning phase and its review, broke a rule on where to do research, and posted an unasked comment. The user had 14 hooks, but none could see the current phase. The issue was closed as not planned on 2026-12-19 ([source](https://github.com/anthropics/claude-code/issues/81727)).
- A second source: "I frequently saw the agent ultimately not follow all the instructions." ([source](https://martinfowler.com/articles/exploring-gen-ai/sdd-3-tools.html))
- One answer keeps the phase state outside the model. The same issue names a tool, Writ, that blocks source writes until plan and test gates pass. It cannot yet force the first skill call ([source](https://github.com/anthropics/claude-code/issues/81727)).

### What each way of following a definition guarantees

The "Guarantees" and "Fails" columns are the researcher's reading of the facts below.

| Way | Guarantees | Fails when |
|-----|------------|------------|
| A. The prompt tells Claude to read the file | Nothing. The model decides what runs next. | The model skips or reorders steps. Compaction (Claude Code shortens a long conversation) cuts instruction text. |
| A2. A script puts the merged definition into the skill text | Code computes the text that Claude gets. A failed command stops the skill. | Claude still decides what to do with it. A setting can turn the command off. |
| B. A script computes the next step | The answer is the same each time, when Claude calls the script. | Nothing makes Claude call it, unless a hook checks. |
| C. Hooks block the wrong order | A `PreToolUse` deny (a hook before a tool call) blocks in every permission mode. | Not a hard guarantee. A hook cannot start a step. By default, a failed hook lets the action through. |
| D. A dynamic workflow script runs the loop | The script decides the order and branches. | No user input during a run. No direct file access. |
| E. Your code runs the loop, one `claude -p` or SDK call per step | Code decides the next step and can check output first. | The model still decides inside a step. The app must handle questions and permissions. |

### Facts about skills, hooks, and workflow scripts

- With skills, subagents, and agent teams, Claude decides what runs next. With workflow scripts, the script decides ([source](https://code.claude.com/docs/en/workflows)).
- Claude Code does not re-read a skill file on later turns. After compaction it keeps the first 5,000 tokens of each skill, within a shared 25,000-token budget. Older skills can be dropped ([source](https://code.claude.com/docs/en/skills)).
- The `` !`command` `` syntax in a skill runs before Claude sees it, and the output replaces it. A failed command stops the skill. The `disableSkillShellExecution` setting turns this off ([source](https://code.claude.com/docs/en/skills)).
- `PreToolUse`, `Stop`, and `SubagentStop` hooks can block. `SubagentStart` cannot ([source](https://code.claude.com/docs/en/hooks)).
- A hook that fails or times out does not stop the action by default. `"onFailure": "block"` changes this from v2.1.295, but not for `Stop` or `SubagentStop` ([source](https://code.claude.com/docs/en/hooks)).
- A `PreToolUse` deny holds in every permission mode ([source](https://code.claude.com/docs/en/hooks-guide)).
- A "mod" (a plugin component) can approve a call that a `PreToolUse` hook blocked, when the machine has no managed settings and no `managed-mcp.json`, and the session has no Team or Enterprise `/login`. In plan mode, it can do so only for read-only calls ([source](https://code.claude.com/docs/en/hooks-guide)).
- Claude Code overrides a `Stop` hook after eight blocks in a row with no tool call between them. Command hooks cannot trigger commands or tool calls ([source](https://code.claude.com/docs/en/hooks-guide)).
- A project settings file can override the user's `disableAllHooks` value, so project settings can turn hooks off ([source](https://code.claude.com/docs/en/hooks)).
- A workflow script takes no user input during a run. For sign-off between stages, run each stage as its own workflow. It has no file or shell access, cannot import modules, and gets input through `args`. It does not continue on its own after you exit Claude Code. Users can turn workflows off, and Pro users must turn them on ([source](https://code.claude.com/docs/en/workflows)).
- `skillOverrides` does not affect plugin skills, so it cannot switch off one plugin step ([source](https://code.claude.com/docs/en/skills)).
- Extra text that a hook adds is capped at 10,000 characters. Over that, Claude gets a path and a preview ([source](https://code.claude.com/docs/en/hooks)).

### What it costs when the app's code runs the loop

- In the SDK, Claude's questions and permission requests reach a callback in your code, which the call waits for. For a long wait, a hook can return `defer`, and the process can exit and resume later. One question call holds 1 to 4 questions with 2 to 4 options each. `AskUserQuestion` is not available in subagents ([source](https://code.claude.com/docs/en/agent-sdk/user-input)).
- `claude -p` is not interactive. Terminal-only commands do not work. Skills that the user invokes do work. In Manual mode, a call that needs approval is denied unless something approves it. With `--permission-prompts none` or `dontAsk`, Claude gets no answer to its questions ([source](https://code.claude.com/docs/en/headless)).
- So the app would need its own views for output, questions, replies, and approvals (inference).
- A session stores the conversation, not the files. Session files are local to the machine. The docs say that passing results into a new session's prompt is often more robust than moving transcripts ([source](https://code.claude.com/docs/en/agent-sdk/sessions)). `claude -p --resume <id>` finds a session in any project ([source](https://code.claude.com/docs/en/headless)). Whether the interactive terminal can resume an SDK session: no evidence found.
- `--bare` skips hooks, skills, subagents, and `CLAUDE.md`, and does not use the subscription login. The docs say it will become the default for `-p`. Without it, `-p` runs a project's hooks and MCP servers even in a folder that you never trusted. A run can end with no valid structured output, and an API error can still report success, so code must check ([source](https://code.claude.com/docs/en/headless)).
- Dynamic workflow runs do not pause at a usage limit under `-p` or the SDK. The agents fail ([source](https://code.claude.com/docs/en/workflows)).
- Whether an SDK app can use a claude.ai subscription: no evidence found.

### Runs and versions

- n8n copies the definition into each run ([source](https://raw.githubusercontent.com/n8n-io/n8n/master/packages/%40n8n/db/src/entities/execution-data.ts)). Edits save as a draft, and production runs use the published version ([source](https://docs.n8n.io/build/understand-workflows/save-and-publish-workflows.md)). What happens to a run in progress on publish (n8n, Dify): no evidence found. The copy suggests that the run keeps its own (inference).
- Archon stores each run's workflow source, read-only, and links it from the run. It refuses a resume if the run's files were retired ([source](https://raw.githubusercontent.com/coleam00/Archon/dev/CHANGELOG.md)).
- GitHub re-runs use the same commit and ref as the first event ([source](https://docs.github.com/en/actions/how-tos/manage-workflow-runs/re-run-workflows-and-jobs)). Which workflow file version a run uses: no direct statement found. The [trigger page](https://docs.github.com/en/actions/how-tos/write-workflows/choose-when-workflows-run/trigger-a-workflow) does not say.

### Overlay rules in other tools

| Question | VS Code settings | Kustomize overlay |
|----------|------------------|-------------------|
| How changes combine | Single values and lists are replaced. Objects merge key by key ([source](https://code.visualstudio.com/docs/configure/settings)). | A patch names its target by group, version, kind, and name ([source](https://github.com/argoproj/argo-rollouts/discussions/890)). |
| The default changes a value that you changed | Your value wins. The page describes no notice. | No evidence found. |
| The default removes what you changed | The page does not say. Wrong setting names are highlighted. | The build fails with "failed to find unique target for patch" ([source](https://github.com/argoproj/argo-rollouts/discussions/890)). |

The Kustomize source is a GitHub discussion, not official documentation.

### A place for user settings in a plugin

All from the [plugin reference](https://code.claude.com/docs/en/plugins-reference):

- `userConfig` values are asked for when the plugin is enabled. Non-secret values are saved in the user's `settings.json`. A value is a string, number, boolean, directory, or file. A string can have fixed options or be a list.
- `${CLAUDE_PLUGIN_DATA}` survives plugin updates. By default it is deleted when the last installation is uninstalled. `${CLAUDE_PLUGIN_ROOT}` changes on update.
- These variables are not set in Bash commands that Claude runs. In a skill body, Claude Code writes the path in.
- A `version` in `plugin.json` keeps users on that version until the author changes it. Some local and command sources are not pinned.

### Editor building blocks

React Flow marks Undo and Redo, Copy and Paste, Auto Layout, Helper Lines, Editable Edge, and Expand and Collapse as Pro examples. The Pro terms were not checked ([source](https://reactflow.dev/examples)).

## Best practices

The first group comes from product docs and source code. The last two come from user reports, not from a standard.

- Copy the definition, or its hash (a short fingerprint), into each run, so a later edit cannot change an old run — [n8n](https://raw.githubusercontent.com/n8n-io/n8n/master/packages/%40n8n/db/src/entities/execution-data.ts), [Archon](https://raw.githubusercontent.com/coleam00/Archon/dev/CHANGELOG.md).
- Let a running instance stay on its start version — [Camunda](https://docs.camunda.io/docs/components/best-practices/operations/versioning-process-definitions/).
- Keep a draft apart from the version that runs use — [n8n](https://docs.n8n.io/build/understand-workflows/save-and-publish-workflows.md).
- Put a format version in the file and check it on load — [Dify](https://raw.githubusercontent.com/langgenius/dify/main/api/services/app_dsl_service.py).
- Store "off" as a flag, so the step and its settings stay in the file — [n8n](https://raw.githubusercontent.com/n8n-io/n8n/master/packages/workflow/src/interfaces.ts).
- Give a command that checks the file — [Archon](https://raw.githubusercontent.com/coleam00/Archon/dev/CHANGELOG.md).
- Keep files that must survive an update out of the plugin's install folder — [plugin reference](https://code.claude.com/docs/en/plugins-reference).
- Use code for what must be certain, and a model for judgment — [hooks guide](https://code.claude.com/docs/en/hooks-guide).
- Write skill text as standing rules, because Claude does not read the file again — [skills](https://code.claude.com/docs/en/skills).
- For a gate hook, set `"onFailure": "block"`, and write added text as facts, not commands — [hooks](https://code.claude.com/docs/en/hooks).
- In a `Stop` hook, exit early when `stop_hook_active` is true — [hooks guide](https://code.claude.com/docs/en/hooks-guide).
- Consider passing results between steps as your own data, not transcripts — [sessions](https://code.claude.com/docs/en/agent-sdk/sessions).
- For the canvas, the Validation, Preventing Cycles, Save and Restore, and Dagre and Elkjs layout examples are free — [React Flow](https://reactflow.dev/examples).
- Keep your changes in an override layer apart from the shipped files — [Spec Kit](https://github.github.com/spec-kit/how-to/customization.html), [55083](https://github.com/anthropics/claude-code/issues/55083).
- Keep step-order state outside the model, not only in prompt text — [81727](https://github.com/anthropics/claude-code/issues/81727). Split a large flow into small named parts — [n8n thread](https://community.n8n.io/t/canvas-builders-for-conv-ai-look-amazing-in-the-demo-and-then-you-hit-40-nodes/312048).

## Where the parts differ

- **Smallest version — angles disagree.** "Existing": on/off switches on optional steps. "Gaps": on/off, model per step, and extra instructions. "Building": on/off first, with a file format ready for settings; it calls on/off plus settings probably the best first release.
- **Value of model per step — angles disagree.** "Building" rates settings as high value (own idea). "Gaps" says the evidence for model per step is weak and unverified.
- **Edit surface — angles disagree.** "Gaps" recommends a view-only canvas with a side form. "Building" ranks a plain list of switches first, and the view-only canvas with a side panel third (medium effort). "Existing" says the app draws only the permitted switches. All three leave out free wiring.
- **How to keep the order — angles differ in weight.** "Gaps" lists "state outside the model" as a practice and suggests a script or hook that returns the next step. "Building" shows that neither is a hard guarantee, and suggests the script-inserted text plus a few gate hooks.
- **A newer schema version — angles disagree (both own ideas).** "Existing": the app opens the file read-only. "Building": refuse it with a clear message.
- **Canvas positions.** All three suggest a computed layout. CC Workflow Studio and n8n store positions in the definition, so this goes against their practice. It fits a flow that the user cannot rearrange.

## Ideas to consider

All of these are the researchers' suggestions (own idea). A link shows what an idea grows from.

### The file

- Store only your changes, so updates to the default still arrive. For example:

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

- Key steps by a stable id in an object, not in a list. Never reuse or rename an id. VS Code merges objects by key and replaces lists whole ([VS Code](https://code.visualstudio.com/docs/configure/settings)).
- A missing field means "use the default". Do not write defaults back. Write changed values in a stable key order. Keep long prompt text in separate Markdown files ([diff report](https://community.n8n.io/t/flowdiff-readable-diffs-and-git-versioning-for-n8n-workflows/328122), [Node-RED](https://discourse.nodered.org/t/git-merge-conflicts-from-node-red-ui/83037)).
- Store the default value that you overrode. The app can then say "the default changed since your edit".
- For a step that the default no longer has: warn and ignore an optional setting; stop the run for a gate. Never drop it silently.
- Put the file in the repo or in the app's config folder, not in `userConfig`, which holds flat values ([plugin reference](https://code.claude.com/docs/en/plugins-reference)).
- Publish one JSON Schema and check it with one script that the app and plugin both call. Each error names the step, the field, and the fix. Migrate in code, one version at a time.
- Keep canvas positions out of the file.

### Who follows it

- A script checks the file, merges it, and puts the step list into the skill text. A `PreToolUse` hook guards only the few orders that matter ([skills](https://code.claude.com/docs/en/skills), [hooks](https://code.claude.com/docs/en/hooks)).
- Or let a script or hook return the next step, so a disabled step is never offered ([81727](https://github.com/anthropics/claude-code/issues/81727)).
- Do not move to `-p` or the SDK for the first version. It replaces the terminal where the user answers ([headless](https://code.claude.com/docs/en/headless)).
- If order must be strict later, try one interactive `claude` session per step, started when the last step writes a result file. No source for this pattern, so test it first.
- A dynamic workflow can later run one stage with no human gate, such as a wave of parallel slices.

### Runs

- At run start, write the merged definition and the plugin version into the run's folder. The run and the canvas read only that copy. Edits apply to the next run. Do not build run migration.
- Record each step as it starts, so the app can show a skipped or extra step. This joins the parked idea `pod-docs/ideas/workflow-contract.md`: there, the workflow writes run state and the app draws it.

### The editor

- The default declares what is allowed: `required`, `canDisable`, and `requires` (other step ids). The plugin owns the step list and lock flags. Editor and checker read the same rules.
- Lock the human gates and the final PR at first. Show each locked step with its reason.
- Offer "reset to default" per step. It can replace much of the need for undo.
- Leave out: new step types, reorder, branches, drag to connect.
- Keep a full copy of the plugin folder (`pod-docs/ideas/replace-the-workflow.md`) as a later "eject" option. A same-named plugin replaces the whole plugin (from the brief, not checked), so default updates would not reach the copy.

### First versions, ranked by effort and value

Effort and value are estimates (own idea).

| Rank | Version | Effort | Value | Note |
|------|---------|--------|-------|------|
| 1 | List of on/off switches, optional steps only | Small | Medium | Proves the whole path: file, check, plugin reads it, run freezes it |
| 2 | Rank 1 plus model and extra instructions per step | Small to medium | High | |
| 3 | View-only canvas of the definition, edits in a side panel | Medium | Medium to high | Reuses the run canvas. No undo, connect, or drag |
| 4 | Custom steps in fixed slots ("after X") | Medium to large | High for some users | Needs rules for what a custom step gets and returns |
| 5 | Free canvas with custom edges, branches, loops | Very large | Unknown | Needs a real execution engine, undo and redo, full graph checks |

## Questions for the plan

Most important first. Costs without a link are the researchers' views or inference.

### 1. Must the app guarantee the step order, or only show what happened?

Why it matters: prompts cannot guarantee order, and hooks can fail open or be overridden ([hooks guide](https://code.claude.com/docs/en/hooks-guide)).

| A. Trust the prompt, show drift | B. Guard a few gates with hooks | C. Move the loop into code |
|---|---|---|
| Least work. A step can be skipped; you see it afterwards. Needs each step recorded. | More code. Blocks some wrong orders. Still not a hard guarantee. | Code picks each step. You lose the single terminal session, or build question and approval views ([headless](https://code.claude.com/docs/en/headless)). |

### 2. How much can the first version change?

Why it matters: each new kind of change adds cases that the plugin must obey. Archon's second writer fell behind and was removed ([issue 7507](https://github.com/coleam00/Archon/issues/7507)).

| A. On/off only | B. Plus model and extra text | C. Plus reorder and new steps | D. Free graph |
|---|---|---|---|
| Small. Medium value. | Small to medium. Higher value, but the evidence for model per step is weak. | Medium to large. Needs rules for custom steps. | Very large. Needs an execution engine, undo, graph checks. |

### 3. Where do your changes live, so that an update keeps them?

Why it matters: updates can overwrite edits inside the plugin ([55083](https://github.com/anthropics/claude-code/issues/55083)). `userConfig` is user level and flat, and the plugin data folder is deleted on uninstall by default ([plugin reference](https://code.claude.com/docs/en/plugins-reference)). Also decide: must the plugin work without the app? If yes, the plugin must own the default and the schema.

| A. Per repo, committed | B. Per user, in the app's folder | C. User default, repo overrides | D. Full plugin copy |
|---|---|---|---|
| Travels with the repo. You set it again in each repo. | Set once. Does not travel with the repo. | Most flexible. Two layers to merge and explain. | Total freedom. Default updates do not reach it (from the brief, not checked). |

The parked idea `replace-the-workflow.md` already names a per-repo folder, `.openaflow/workflows/<name>/`.

### 4. What is the edit screen?

Why it matters: you want the run flow's kind of canvas. The complaints found are about arrows, positions, and diffs ([thread](https://community.n8n.io/t/canvas-builders-for-conv-ai-look-amazing-in-the-demo-and-then-you-hit-40-nodes/312048), [diffs](https://community.n8n.io/t/flowdiff-readable-diffs-and-git-versioning-for-n8n-workflows/328122)).

| A. View-only canvas and side panel | B. List of switches | C. Full canvas editor | D. Text file only |
|---|---|---|---|
| Medium. Reuses the run canvas. No undo or drag. | Smallest. No canvas on the edit screen. | Very large. Some helpers are Pro examples ([React Flow](https://reactflow.dev/examples)). | No editor to build. You learn the format by hand. |

### 5. Which steps can you not turn off?

Why it matters: no tool that was read has locked steps to copy. Some steps produce input for later steps, and review steps protect quality (own reasoning).

| A. Lock gates and final PR | B. Also lock final review | C. Warn only | D. No limit |
|---|---|---|---|
| Safe for gates. Review can be turned off. | Safer quality. Less freedom for small work. | Full freedom. You can break a run. | No rules to build. A missing input can break a later step. |

### 6. Does an edit change a run that is going, or a resumed one?

Why it matters: Camunda keeps instances on their start version ([Camunda](https://docs.camunda.io/docs/components/best-practices/operations/versioning-process-definitions/)). Archon freezes the source per run ([changelog](https://raw.githubusercontent.com/coleam00/Archon/dev/CHANGELOG.md)).

| A. Keep the snapshot | B. Apply at the next step | C. Ask on resume | D. Block edits during a run |
|---|---|---|---|
| Predictable. A fix waits for the next run. | Fast effect. The canvas and history can disagree. | Flexible. One more prompt and two paths to test. | Simple rule. You cannot prepare the next run. |

### 7. What happens when an update removes or renames a step that you changed?

Why it matters: upgrades broke layered content in Spec Kit ([3849](https://github.com/github/spec-kit/issues/3849)). A Kustomize patch with no target stops the build ([discussion](https://github.com/argoproj/argo-rollouts/discussions/890)).

| A. Stop the run | B. Warn and ignore | C. Stop only for gates | D. Migrate by schema version |
|---|---|---|---|
| Safe. A small change in the default blocks you. | Never blocks. A gate change can be lost with only a warning. | Two rules to build and test. | Keeps your change. You write migration code for each version. |

## Not found

- A ranking of the small editing features that users ask for most.
- Editing features that are rarely used or were dropped. Only whole-product shutdowns, from one blog.
- A direct request to turn a step off in a coding-agent workflow.
- First-hand reports on missing undo in canvas editors, or saved workflows that broke after an editor upgrade (not verified).
- A direct comparison of canvas, text file, and form by developers.
- Locked steps in any tool, or guidance on stable step ids, separate layout data, readable diffs, or migrations in editors.
- An official Claude Code feature that reads a declarative workflow definition.

**Limits.** Part of some long pages was not read: the Archon docs and changelog, the n8n node interface, the hooks reference, and the skills page. The subagents page and the Agent SDK overview were not read.

## Suspect pages

- None. The code.claude.com pages carry a header block that tells agents to use a docs search endpoint. It looks like normal site metadata. It was not used.

## Sources

Dates are as each research part gives them. Some are the date read, some the date of the page.

- CC Workflow Studio repository — https://github.com/breaking-brake/cc-wf-studio — 2026-12-25
- CC Workflow Studio releases — https://github.com/breaking-brake/cc-wf-studio/releases — 2026-12-25
- CC Workflow Studio types — https://raw.githubusercontent.com/breaking-brake/cc-wf-studio/main/packages/core/src/types/workflow-definition.ts — 2026-12-25
- Archon repository — https://github.com/coleam00/Archon — 2026-12-25
- Archon issue 7507 — https://github.com/coleam00/Archon/issues/7507 — 2026-12-25
- Archon workflow language — https://archon.diy/reference/workflow-language/ — 2026-12-25
- Archon changelog — https://raw.githubusercontent.com/coleam00/Archon/dev/CHANGELOG.md — 2026-12-25
- n8n run data entity — https://raw.githubusercontent.com/n8n-io/n8n/master/packages/%40n8n/db/src/entities/execution-data.ts — 2026-12-25
- n8n node interface — https://raw.githubusercontent.com/n8n-io/n8n/master/packages/workflow/src/interfaces.ts — 2026-12-25
- n8n save and publish — https://docs.n8n.io/build/understand-workflows/save-and-publish-workflows.md — 2026-12-25
- Dify app DSL service — https://raw.githubusercontent.com/langgenius/dify/main/api/services/app_dsl_service.py — 2026-12-25
- OpenAI API deprecations — https://developers.openai.com/api/docs/deprecations — 2026-12-25
- GitHub Docs, re-run workflows and jobs — https://docs.github.com/en/actions/how-tos/manage-workflow-runs/re-run-workflows-and-jobs — 2026-12-25
- GitHub Docs, trigger a workflow — https://docs.github.com/en/actions/how-tos/write-workflows/choose-when-workflows-run/trigger-a-workflow — 2026-12-25
- flowdiff announcement — https://community.n8n.io/t/flowdiff-readable-diffs-and-git-versioning-for-n8n-workflows/328122 — 2026-11-11
- Git merge conflicts from Node-RED UI — https://discourse.nodered.org/t/git-merge-conflicts-from-node-red-ui/83037 — 2023-11-20
- n8n forum, canvas builders at 40 nodes — https://community.n8n.io/t/canvas-builders-for-conv-ai-look-amazing-in-the-demo-and-then-you-hit-40-nodes/312048 — 2026-09-09
- The death of AI workflow builders — https://adriankrebs.ch/blog/death-of-ai-workflow-builders/ — 2026-08-10
- claude-code issue 55083, plugin user override layer — https://github.com/anthropics/claude-code/issues/55083 — 2026-04-30
- Spec Kit issue 3849 — https://github.com/github/spec-kit/issues/3849 — 2026-07-29
- claude-code issue 81727, no enforceable phase gating — https://github.com/anthropics/claude-code/issues/81727 — 2026-07-27
- Understanding Spec-Driven Development — https://martinfowler.com/articles/exploring-gen-ai/sdd-3-tools.html — 2025-10-15
- How to adapt Spec Kit — https://github.github.com/spec-kit/how-to/customization.html — date not shown
- Dynamic workflows — https://code.claude.com/docs/en/workflows — 2026-12-25
- Hooks reference — https://code.claude.com/docs/en/hooks — 2026-12-25
- Automate actions with hooks — https://code.claude.com/docs/en/hooks-guide — 2026-12-25
- Skills — https://code.claude.com/docs/en/skills — 2026-12-25
- Handle approvals and user input — https://code.claude.com/docs/en/agent-sdk/user-input — 2026-12-25
- Run Claude Code programmatically — https://code.claude.com/docs/en/headless — 2026-12-25
- Work with sessions — https://code.claude.com/docs/en/agent-sdk/sessions — 2026-12-25
- Plugin manifest reference — https://code.claude.com/docs/en/plugins-reference — 2026-12-25
- VS Code user and workspace settings — https://code.visualstudio.com/docs/configure/settings — 2026-12-25
- Argo Rollouts discussion 890 — https://github.com/argoproj/argo-rollouts/discussions/890 — 2026-12-25
- React Flow examples — https://reactflow.dev/examples — 2026-12-25
- Camunda, versioning process definitions — https://docs.camunda.io/docs/components/best-practices/operations/versioning-process-definitions/ — 2026-12-25
