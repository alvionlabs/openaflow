# Research: edit mode for an agent workflow in a desktop app (angle: what exists)

_Generated: 2026-12-25 · Depth: standard, extended once by the coordinator · Researchers: 1 · Searches: 6 · Pages read: 15_

**Assumptions:** "Edit mode" means an edit of the workflow definition, not of a live run. One person uses the app. The smallest useful version matters most. The statement that a Claude Code plugin with the same name replaces the whole plugin comes from the brief. This run did not check it.

**Short answer.** The closest thing to the editor is CC Workflow Studio, a canvas that saves Claude Code workflows as JSON. The closest thing to the definition and run model is Archon: default YAML workflows, a per-repo override, and a frozen copy for each run. Archon removed its experimental visual builder in December 2026. I found no tool that has a default workflow with locked steps, canvas edit, and a run view from the same definition.

## What exists
| Name | Link | What it does | Alive? (last release · stars · users) | License | How close to the idea |
|------|------|--------------|---------------------------------------|---------|-----------------------|
| CC Workflow Studio | [repo](https://github.com/breaking-brake/cc-wf-studio), [releases](https://github.com/breaking-brake/cc-wf-studio/releases) | VS Code canvas for agent workflows. Saves JSON. A CLI and an MCP server edit the same files. A Run button runs the workflow in AI agents. | 3.36.0, dated 11 Jul (no year shown) · 5.5k stars · 1,066 commits, 44 open issues | Extension AGPL-3.0-or-later; `core`, `mcp`, `cli` MIT | Closest for the editor. The page mentions no run status view. |
| Archon | [repo](https://github.com/coleam00/Archon), [docs](https://archon.diy/reference/workflow-language/) | YAML DAG workflows for coding agents. Bundled defaults. A repo file with the same name overrides the default. | 0.20.2 on 2026-12-19 ([changelog](https://raw.githubusercontent.com/coleam00/Archon/dev/CHANGELOG.md)) · 24.2k stars | MIT | Closest for definition, override, and run snapshot. No visual editor now. |
| n8n | [publish docs](https://docs.n8n.io/build/understand-workflows/save-and-publish-workflows.md) | General automation canvas with draft and published versions. | Not checked | Not checked | Model for draft, publish, node off switch, run snapshot. |
| Dify | [DSL source](https://raw.githubusercontent.com/langgenius/dify/main/api/services/app_dsl_service.py) | AI app builder. Exports and imports YAML. | Not checked | Not checked | Model for a versioned file format. |
| GitHub Actions | [re-run docs](https://docs.github.com/en/actions/how-tos/manage-workflow-runs/re-run-workflows-and-jobs) | Runs jobs with dependencies. | Not checked | Not checked | Model for "a run is tied to a commit". |
| OpenAI Agent Builder | [deprecations](https://developers.openai.com/api/docs/deprecations) | OpenAI's workflow builder. | No. Notice on 2026-06-03, shutdown on 2026-11-30. | Not checked | Retired. Replacements: Agents SDK or ChatGPT Workspace Agents. The page gives no reason specific to Agent Builder. |

### 1. How they store the definition
| Tool | Format and place | Version field | Node positions | Edit by hand and in UI |
|------|------------------|---------------|----------------|------------------------|
| CC Workflow Studio | JSON in `.vscode/workflows/*.json` ([repo](https://github.com/breaking-brake/cc-wf-studio)) | `version` (semver, required), `schemaVersion` (optional, default `1.0.0`) ([types](https://raw.githubusercontent.com/breaking-brake/cc-wf-studio/main/packages/core/src/types/workflow-definition.ts)) | In the definition: `position {x, y}` per node (same types file) | UI and agents (MCP). Hand edit: no evidence found. |
| Archon | YAML in `.archon/workflows/` or `~/.archon/workflows/`; `name`, `description`, `nodes` with `id`, `depends_on` ([docs](https://archon.diy/reference/workflow-language/)) | no evidence found | no evidence found | Hand edit only now, checked with `archon validate workflows` ([changelog](https://raw.githubusercontent.com/coleam00/Archon/dev/CHANGELOG.md)) |
| n8n | Nodes and connections in a database; each run keeps a JSON copy ([run data](https://raw.githubusercontent.com/n8n-io/n8n/master/packages/%40n8n/db/src/entities/execution-data.ts)) | `typeVersion` per node ([node interface](https://raw.githubusercontent.com/n8n-io/n8n/master/packages/workflow/src/interfaces.ts)); `workflowVersionId` per run (run data) | In the definition: `position: [number, number]`, required (node interface) | UI with autosave, one editor at a time ([docs](https://docs.n8n.io/build/understand-workflows/save-and-publish-workflows.md)). Hand edit: no evidence found. |
| Dify | YAML; `app`, `kind`, `version`, `workflow.graph`, `dependencies` ([source](https://raw.githubusercontent.com/langgenius/dify/main/api/services/app_dsl_service.py)) | `version`, checked on import; some mismatches wait for the user to confirm (same source) | Import removes `viewport`. Node positions seem to pass through with the graph (inference, same source). | UI, plus export and import. Hand edit: no evidence found. |

**What CC Workflow Studio gives to Claude Code.** Sub-agents stay inline on the canvas and are written to files such as `.claude/agents/*.md` only on export or run. Each sub-agent property has export-target data, and some node types work only in Claude Code — [releases](https://github.com/breaking-brake/cc-wf-studio/releases). Full export list: no evidence found.

Not checked: Flowise, Langflow, Claude Code's own workflow feature.

### 2. Definition against run
- n8n copies the definition into each run (`workflowData`, `workflowVersionId`) — [source](https://raw.githubusercontent.com/n8n-io/n8n/master/packages/%40n8n/db/src/entities/execution-data.ts).
- n8n edits autosave as a draft. Production runs use the published version — [source](https://docs.n8n.io/build/understand-workflows/save-and-publish-workflows.md).
- A run in progress when a new version is published (n8n, Dify): no evidence found. The run copy suggests that an n8n run keeps its own definition (inference).
- Archon stores each run's workflow source once by content key and links it from the run (0.18.0). The copy is read-only (0.20.0). Resume is refused if the run's files were retired (0.18.0). A continued run is checked against the replay plan that it executes (0.19.0) — [changelog](https://raw.githubusercontent.com/coleam00/Archon/dev/CHANGELOG.md).
- GitHub re-runs use the same `GITHUB_SHA` and `GITHUB_REF` as the first event — [source](https://docs.github.com/en/actions/how-tos/manage-workflow-runs/re-run-workflows-and-jobs). A direct statement of which workflow file version a run uses: no evidence found. The [trigger page](https://docs.github.com/en/actions/how-tos/write-workflows/choose-when-workflows-run/trigger-a-workflow) does not say.
- GitHub's graph is view-only: no evidence found. No page that I read covers the graph.

### 3. Turn off, reorder, add, and locked steps
- n8n: each node has an optional `disabled` flag — [node interface](https://raw.githubusercontent.com/n8n-io/n8n/master/packages/workflow/src/interfaces.ts). How data passes a disabled node: not checked.
- Archon: the user edits YAML. A same-named repo file overrides the whole bundled workflow. `when:` skips a node at run time — [docs](https://archon.diy/reference/workflow-language/).
- CC Workflow Studio: a node graph of up to 100 nodes with `start` and `end` types. The types file states no rule that locks them — [types](https://raw.githubusercontent.com/breaking-brake/cc-wf-studio/main/packages/core/src/types/workflow-definition.ts).
- Locked steps: no evidence found in any tool.

## Gaps and angles
- A second writer of the format costs maintenance. Archon removed its builder because it wrote shapes that the engine was removing (the old `approval:` node and the loop `interactive:` toggle). The builder was also experimental with no supported user. The console stayed — [issue #7507](https://github.com/coleam00/Archon/issues/7507), closed 2026-12-10.
- The HTTP routes to read, save, and delete workflows went too. Users edit files — [changelog](https://raw.githubusercontent.com/coleam00/Archon/dev/CHANGELOG.md).
- CC Workflow Studio's page mentions no display of run status — [repo](https://github.com/breaking-brake/cc-wf-studio).
- Archon's override is by whole workflow. The fetched part of the docs shows no way to change one step of a default — [docs](https://archon.diy/reference/workflow-language/).

## Best practices
- Copy the definition, or its hash, into each run, so a later edit cannot change what an old run shows — [n8n](https://raw.githubusercontent.com/n8n-io/n8n/master/packages/%40n8n/db/src/entities/execution-data.ts), [Archon](https://raw.githubusercontent.com/coleam00/Archon/dev/CHANGELOG.md).
- Keep a draft apart from the version that runs use — [n8n](https://docs.n8n.io/build/understand-workflows/save-and-publish-workflows.md).
- Put a format version in the file and check it on load — [Dify](https://raw.githubusercontent.com/langgenius/dify/main/api/services/app_dsl_service.py).
- Store "off" as a flag, so the step and its settings stay in the file — [n8n](https://raw.githubusercontent.com/n8n-io/n8n/master/packages/workflow/src/interfaces.ts).
- Give a command that validates the file — [Archon](https://raw.githubusercontent.com/coleam00/Archon/dev/CHANGELOG.md).

## Ideas to consider
All of these are my suggestions.
- Smallest version: on/off switches on the optional steps of the fixed flow, with no free graph edit. Grows from n8n's `disabled` flag and Archon's builder removal (own idea).
- The plugin owns the step list and lock flags (`id`, `required`, `enabled`). The app draws only the permitted switches (own idea).
- No node positions in the definition; the app computes the layout. n8n and CC Workflow Studio do store them, so this goes against their practice. It fits a flow that the user cannot rearrange (own idea).
- At run start, the workflow writes the resolved definition into the run's state, and the app draws old runs from it. Grows from n8n and Archon.
- One format version field from the first release. An unknown major version makes the file read-only in the app. Grows from Dify (own idea).
- The repo file holds only the differences from the default plugin, which avoids a fork of the whole plugin (own idea).

## Questions for the plan
- How much edit does the first version need? — why: Archon's extra writer fell behind a format change and was removed — options: A: on/off / B: also reorder and add / C: free graph.
- Who reads the definition and obeys it? — why: the steps are prompts, so a file changes a run only if a skill or hook reads it (own reasoning) — options: A: one orchestrating skill / B: hooks enforce it / C: the app generates the plugin files.
- What happens to a run in progress when the definition changes? — why: Archon freezes the source per run; no statement found for n8n or Dify — options: A: keep the snapshot / B: take the change at the next step / C: block edits during a run.
- Are node positions part of the definition? — why: n8n and CC Workflow Studio store them — options: A: computed layout / B: in the definition / C: a second file.
- Which steps are locked? — why: no lock model found to copy — options: A: lock review and final PR / B: lock only research-to-go order / C: no locks, a warning.

## Suspect pages
- none

## Sources
- CC Workflow Studio repository — https://github.com/breaking-brake/cc-wf-studio — 2026-12-25
- CC Workflow Studio releases — https://github.com/breaking-brake/cc-wf-studio/releases — 2026-12-25
- CC Workflow Studio types — https://raw.githubusercontent.com/breaking-brake/cc-wf-studio/main/packages/core/src/types/workflow-definition.ts — 2026-12-25
- Archon repository — https://github.com/coleam00/Archon — 2026-12-25
- Archon issue #7507 — https://github.com/coleam00/Archon/issues/7507 — 2026-12-25
- Archon workflow language (first 100,000 of 382,011 characters) — https://archon.diy/reference/workflow-language/ — 2026-12-25
- Archon changelog (first 100,000 of 448,200 characters) — https://raw.githubusercontent.com/coleam00/Archon/dev/CHANGELOG.md — 2026-12-25
- n8n run data entity — https://raw.githubusercontent.com/n8n-io/n8n/master/packages/%40n8n/db/src/entities/execution-data.ts — 2026-12-25
- n8n node interface (first 100,000 of 164,411 characters) — https://raw.githubusercontent.com/n8n-io/n8n/master/packages/workflow/src/interfaces.ts — 2026-12-25
- n8n save and publish — https://docs.n8n.io/build/understand-workflows/save-and-publish-workflows.md — 2026-12-25
- Dify app DSL service — https://raw.githubusercontent.com/langgenius/dify/main/api/services/app_dsl_service.py — 2026-12-25
- OpenAI API deprecations — https://developers.openai.com/api/docs/deprecations — 2026-12-25
- GitHub Docs, re-run workflows and jobs — https://docs.github.com/en/actions/how-tos/manage-workflow-runs/re-run-workflows-and-jobs — 2026-12-25
- GitHub Docs, trigger a workflow — https://docs.github.com/en/actions/how-tos/write-workflows/choose-when-workflows-run/trigger-a-workflow — 2026-12-25
