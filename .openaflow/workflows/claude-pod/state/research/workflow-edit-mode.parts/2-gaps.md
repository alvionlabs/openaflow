# Research: Edit mode for an agent workflow in a desktop app (angle: gaps)

_Generated: 2026-12-25 · Depth: standard · Researchers: 1 · Searches: 9 · Pages read: 9 (1 more fetch failed)_

**Assumptions:**

- The workflow is small, about 10 steps, with one repeated sprint block.
- One person builds and uses the editor.
- "Edit" means a change to the workflow definition, not to a live run.
- This part used more than the one-angle budget (about 6 searches and 5 reads), because the angle has four sub-questions.

## What exists
| Name | Link | What it does | Alive? (last release · stars · users) | License | How close to the idea |
|------|------|--------------|---------------------------------------|---------|-----------------------|
| GitHub Spec Kit customization | [docs](https://github.github.com/spec-kit/how-to/customization.html) | Presets and local overrides change templates and commands. Extensions and workflows add steps. No visual editor on the page. | no evidence found | no evidence found | Medium: a changeable agent workflow, edited as files |
| n8n | [forum thread](https://community.n8n.io/t/canvas-builders-for-conv-ai-look-amazing-in-the-demo-and-then-you-hit-40-nodes/312048) | Canvas workflow editor with sub-workflows | Forum posts from September 2026 | no evidence found | Low: general automation, not coding agents |
| flowdiff | [announcement](https://community.n8n.io/t/flowdiff-readable-diffs-and-git-versioning-for-n8n-workflows/328122) | Free, open-source readable diffs for n8n workflows | Announced 2026-11-11 | open source (name not found) | Low: solves only the diff problem |

## Gaps and angles

### Visual workflow editors
- Git diffs of canvas workflows are noisy. One n8n user got "hundreds of lines of raw JSON: timestamps, IDs and canvas positions". The same user says a save removes parameters that equal their defaults, so one rename showed as seven changes. The user then built a diff tool. This is one report, from a tool author. — [source](https://community.n8n.io/t/flowdiff-readable-diffs-and-git-versioning-for-n8n-workflows/328122)
- Merge conflicts are hard when prompts or code live inside JSON. A Node-RED user wrote that "it's impossible to merge changes inside function or template node". The thread got no reply and closed in January 2024. — [source](https://discourse.nodered.org/t/git-merge-conflicts-from-node-red-ui/83037)
- Large canvases become unreadable. One n8n user wrote "Six months later the arrows cross, nobody can find anything". Another put the start of the trouble at about 15 to 20 nodes. Users answer with sub-workflows and descriptive node names. — [source](https://community.n8n.io/t/canvas-builders-for-conv-ai-look-amazing-in-the-demo-and-then-you-hit-40-nodes/312048)
- One author argues that visual AI workflow builders are dying, because coding agents now write deterministic workflow code. He reports that Flowise, Relay.app, OpenAI Agent Builder, and others shut down or were deprecated, and quotes Flowise: "developers moved on to coding agents". The author works for a company that uses code scripts instead. The shutdowns were not checked against the vendors. — [source](https://adriankrebs.ch/blog/death-of-ai-workflow-builders/)

### Coding-agent workflows: what users want to change
- Plugin updates overwrite local prompt edits. A Claude Code request says "There is no diff, no merge step, and no warning". Users must skip updates or back up and reapply edits. The request was closed as not planned on 2026-06-01, with no user comments. This fact describes April 2026 behavior. — [source](https://github.com/anthropics/claude-code/issues/55083)
- Layered customization can also break on upgrade. In Spec Kit, a forced integration upgrade removed preset and extension content from generated skill files. The issue is closed. The page does not prove that the fix works. — [source](https://github.com/github/spec-kit/issues/3849)
- The fixed flow is too heavy for small work. A Thoughtworks reviewer called one spec-driven tool's flow on a small bug "like using a sledgehammer to crack a nut". She called Spec Kit "overkill" for a mid-sized feature, and its files "very verbose and tedious to review". — [source](https://martinfowler.com/articles/exploring-gen-ai/sdd-3-tools.html)
- Spec Kit documents how to override templates and add steps. The fetched customization page does not describe how to skip a built-in step or how to choose a model. This is not proof that Spec Kit cannot do it. — [source](https://github.github.com/spec-kit/how-to/customization.html)

### Fixed step order written in prompts
- Agents skip and reorder steps. One user reports that the agent skipped a whole planning phase with its review, did research in the main thread against the rules, and posted a comment that nobody asked for. The user had 14 wired hooks, but no hook could see the current phase. The issue was closed as not planned on 2026-12-19. — [source](https://github.com/anthropics/claude-code/issues/81727)
- A second source saw the same class of problem: "I frequently saw the agent ultimately not follow all the instructions." — [source](https://martinfowler.com/articles/exploring-gen-ai/sdd-3-tools.html)
- One answer is to keep the phase and gate state outside the model. The issue thread names a tool, Writ, that blocks source writes until the plan and test gates pass. Its stated limit is that it cannot yet force the first skill call. — [source](https://github.com/anthropics/claude-code/issues/81727)

## Best practices
These come from user reports, not from a standard.

- Split a large flow into small named sub-flows. It helps reading, but can make tracing harder. — [source](https://community.n8n.io/t/canvas-builders-for-conv-ai-look-amazing-in-the-demo-and-then-you-hit-40-nodes/312048)
- Keep user changes in an override layer apart from the shipped files. — [source](https://github.github.com/spec-kit/how-to/customization.html), [source](https://github.com/anthropics/claude-code/issues/55083)
- Enforce step order with state outside the model, not only with prompt text. — [source](https://github.com/anthropics/claude-code/issues/81727)

## Ideas to consider
All items in this section are the researcher's ideas.

**Least work for a real need:** save a small override file, outside the plugin folder, that holds only what the user changed: step on or off, model per step, and extra instructions per step. The plugin keeps the defaults.

- The evidence for "outside the plugin folder" is the strongest: updates overwrite edits ([55083](https://github.com/anthropics/claude-code/issues/55083), [3849](https://github.com/github/spec-kit/issues/3849)).
- The evidence for "step on or off" is indirect: users find fixed flows too heavy for small work ([review](https://martinfowler.com/articles/exploring-gen-ai/sdd-3-tools.html)). No direct request for a toggle was found.
- The evidence for "model per step" is weak. It was not verified in this part.

Other ideas:

- Use the canvas to show the flow, and a side panel to edit the selected step. No free wiring, no node placement. This removes crossed arrows and stored positions. Grows from the diff and large-canvas gaps.
- Do not store positions in the definition. Compute the layout. Grows from the [diff report](https://community.n8n.io/t/flowdiff-readable-diffs-and-git-versioning-for-n8n-workflows/328122).
- Write only changed values, in a stable key order, and keep long prompt text in separate Markdown files. Grows from the diff and merge gaps.
- Let code decide the next step: a script or hook reads the definition and returns the next step, so a disabled step is never offered to the model. Grows from [81727](https://github.com/anthropics/claude-code/issues/81727).
- Show in the run view when a configured step did not run. Detection can be cheaper than enforcement. Grows from [81727](https://github.com/anthropics/claude-code/issues/81727).
- Offer "reset to default" per step. It can replace much of the need for undo in a form editor. `(own idea)`
- Leave out of the first version: adding new step types, reordering, branches, and drag to connect. `(own idea)`

## Questions for the plan
- Is a canvas editor needed, or is a canvas view plus a form enough? — why it matters: the complaints found are about arrows, positions, and diffs, and a flow of about 10 steps needs no free wiring ([thread](https://community.n8n.io/t/canvas-builders-for-conv-ai-look-amazing-in-the-demo-and-then-you-hit-40-nodes/312048), [diffs](https://community.n8n.io/t/flowdiff-readable-diffs-and-git-versioning-for-n8n-workflows/328122)) — options: form on a view-only canvas (recommended) / full canvas editor / text file only
- What may a user change in version 1? — why it matters: each new kind of change adds cases that the plugin must obey — options: step on or off only / plus model and extra text / plus reorder and new steps
- Which steps may not be turned off? — why it matters: some steps produce input for later steps, and review steps protect quality `(own reasoning)` — options: lock core steps / warn only / no limit
- Who enforces the definition? — why it matters: prompt-only order gets skipped ([81727](https://github.com/anthropics/claude-code/issues/81727)) — options: prompt text reads the file / script returns the next step / hooks block actions
- Where does the file live, and in what scope? — why it matters: plugin updates can overwrite edits inside the plugin ([55083](https://github.com/anthropics/claude-code/issues/55083)) — options: per user / per repo, committed / both with repo first
- What happens when a plugin update renames or removes a step that the user changed? — why it matters: upgrades broke layered content in another tool ([3849](https://github.com/github/spec-kit/issues/3849)) — options: stable step IDs plus a warning / schema version with migration / ignore unknown entries

## Not found
- A ranking of the small editing features that users ask for most: no evidence found.
- Editing features that are rarely used or were dropped: no evidence found. Only whole-product shutdowns, from one blog.
- A direct request to turn a step off in a coding-agent workflow: no evidence found.
- First-hand reports on a missing undo in canvas editors: not verified.
- First-hand reports of saved workflows that broke after an editor upgrade: not verified.
- A direct developer comparison of canvas, text file, and form: no evidence found.

## Suspect pages
- none

## Sources
- flowdiff: readable diffs and Git versioning for n8n workflows — https://community.n8n.io/t/flowdiff-readable-diffs-and-git-versioning-for-n8n-workflows/328122 — 2026-11-11
- Git merge conflicts from Node-RED UI — https://discourse.nodered.org/t/git-merge-conflicts-from-node-red-ui/83037 — 2023-11-20
- Canvas builders for conv AI look amazing in the demo and then you hit 40 nodes — https://community.n8n.io/t/canvas-builders-for-conv-ai-look-amazing-in-the-demo-and-then-you-hit-40-nodes/312048 — 2026-09-09
- The death of AI workflow builders — https://adriankrebs.ch/blog/death-of-ai-workflow-builders/ — 2026-08-10
- Plugin user override layer (claude-code issue 55083) — https://github.com/anthropics/claude-code/issues/55083 — 2026-04-30
- Spec Kit issue 3849 — https://github.com/github/spec-kit/issues/3849 — 2026-07-29
- Skills have no enforceable phase gating (claude-code issue 81727) — https://github.com/anthropics/claude-code/issues/81727 — 2026-07-27
- Understanding Spec-Driven Development: Kiro, spec-kit, and Tessl — https://martinfowler.com/articles/exploring-gen-ai/sdd-3-tools.html — 2025-10-15
- How to adapt Spec Kit to your way of working — https://github.github.com/spec-kit/how-to/customization.html — date not shown
