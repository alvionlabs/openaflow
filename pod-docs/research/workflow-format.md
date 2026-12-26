# Research: a standard format for workflow runs

_Created: 2026-12-25 · Used by: [the draft format](../ideas/workflow-format.md) · For the idea: [workflow-contract](../ideas/workflow-contract.md)_

**Question:** does a format already exist that OpenAFlow can use to show any workflow's runs and send answers back?

**Answer:** we found none that fits whole. Use our own small file format, and take its words and its answer rules from existing specs.

## What exists

| Spec | Run state | Steps | Depends on | Asks a human | Why it isn't enough alone |
|---|---|---|---|---|---|
| [MCP Tasks](https://modelcontextprotocol.io/extensions/tasks/overview.md) | yes | no | no | yes | One task, polled from a live server |
| [A2A](https://raw.githubusercontent.com/a2aproject/A2A/main/specification/a2a.proto) | yes | no | no | yes | Agents that talk over a network |
| [Agent Client Protocol plans](https://agentclientprotocol.com/protocol/v2/agent-plan.md) | no | yes, a flat list | no | separate permission requests | Lives inside one open session |
| [AG-UI interrupts](https://docs.ag-ui.com/concepts/interrupts.md) | yes | not checked | not checked | yes, the most complete | An event stream to a chat UI |
| [Open Workflow (Serverless Workflow)](https://github.com/serverlessworkflow/specification/blob/main/dsl.md) | yes | yes | by order | waits for events | Defines how to run a workflow; we only show one |
| [CDEvents](https://github.com/cdevents/spec/blob/main/core.md) | yes | yes | no | no | CI events, with no human step |
| [Task Master](https://github.com/eyaltoledano/claude-task-master/blob/main/docs/task-structure.md) | no | yes | yes | no | A to-do list, not a run |

## What to take

- **State words from MCP Tasks:** `working`, `completed`, `failed`, `cancelled`. A2A has the same ideas. `pending` comes from ACP plans.
- **Answers from AG-UI:** each ask has an `id`, and each answer names that `id`. Sending the same answer twice is safe.
- **`dependencies` as a list of step ids,** as in Task Master.
- **Custom values start with `_`,** as in ACP plans. An older app then shows them in a plain way instead of failing.

## What Claude Code gives us

- **Hooks:** `SubagentStart` gives an `agent_id`, and `TaskCreated` and `TaskCompleted` give task ids and titles ([hooks](https://code.claude.com/docs/en/hooks.md)). So the app could show a simple run for a workflow that writes no file.
- **A plugin's `bin/` folder** is on the Bash tool's `PATH` ([plugin reference](https://code.claude.com/docs/en/plugins-reference.md)). So a plugin can ship a small command that writes the file, and the model never edits JSON by hand.

## What our app already has

- `Stage` and `Step` (`packages/model/src/pipeline.ts`) and `NextStepItem` (`next-steps.ts`) are already close to neutral. The pod words are in the code that fills them.
- The wave board, the log, and the engineer view still read sprints, waves, and slices directly.

## Limits of this research

We read the specs, and built nothing. Search results also named other agent specs, such as Open Agent Spec and Microsoft's Agent Control Specification. From their summaries, they define or govern agents and don't describe a run. We didn't read them in full.
