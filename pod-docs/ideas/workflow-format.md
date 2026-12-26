# Draft: the OpenAFlow run format

Status: parked, 2026-12-25 · Idea: [workflow-contract](workflow-contract.md) · Research: [workflow-format](../research/workflow-format.md)

> **Why it's parked:** pod is the only workflow today, so a neutral run format would be designed from one example. OpenAFlow keeps pod's own files for now. The states and asks below can still be a start for the status events discussed in [PR #260](https://github.com/alvionlabs/openaflow/pull/260). Look at this draft again before a second workflow is added.

A workflow writes one small file per run. OpenAFlow draws it, and writes your answers to a second file. The app knows nothing else about the workflow.

## The files

All in `.openaflow/workflows/<name>/`:

| File | Written by | Committed | Holds |
|---|---|---|---|
| `workflow.json` | The workflow's setup | yes | What the workflow is, and how to start and wake it |
| `runs/<run-id>.json` | The workflow | no | The run now |
| `runs/<run-id>.answers.jsonl` | OpenAFlow | no | Your answers, one per line, only added to |

Each file has one writer, so the two sides never overwrite each other.

## `workflow.json`

```json
{
  "format": 1,
  "title": "pod",
  "commands": [
    { "id": "ship", "title": "Ship an idea", "run": "/pod:ship", "input": "What to build" }
  ],
  "wake": "continue"
}
```

`commands` fills the **New session** list. `wake` is the word the app sends to the session after you answer.

## `runs/<run-id>.json`

```json
{
  "format": 1,
  "id": "meal-planner",
  "title": "Meal planner",
  "state": "working",
  "startedAt": "2026-12-25T09:00:00Z",
  "updatedAt": "2026-12-25T10:12:00Z",
  "session": "6f1c2a34-0000-4000-8000-000000000000",
  "groups": [
    { "id": "w1", "title": "Wave 1" },
    { "id": "w2", "title": "Wave 2" }
  ],
  "steps": [
    { "id": "S1", "title": "Week store", "group": "w1", "state": "completed", "pr": 41 },
    { "id": "W1", "title": "Week view", "group": "w2", "state": "working", "dependencies": ["S1"], "agents": ["agent-abc123"] }
  ],
  "asks": [
    { "id": "a1", "kind": "merge", "title": "Merge wave 1", "pr": 41, "blocking": true, "state": "closed" },
    { "id": "a2", "kind": "question", "title": "Start the week on Monday?", "options": ["Monday", "Sunday"], "default": "Monday", "blocking": false, "state": "open" }
  ],
  "links": [
    { "title": "Plan", "path": "state/plans/meal-planner.md" }
  ]
}
```

- **Required:** `format`, `id`, `title`, `state`, `updatedAt`. Everything else is optional.
- **States:** `pending`, `working`, `completed`, `failed`, `cancelled`. A step can also be `skipped`.
- **Kinds of ask:** `question`, `merge`, `confirm`.
- **Blocking:** an open ask with `"blocking": true` makes the run "needs you". With `false`, the run goes on with `default`.
- **Custom values** start with `_`. The app shows them as plain text.

## An answer

```json
{ "ask": "a2", "value": "Sunday", "at": "2026-12-25T10:15:00Z" }
```

1. You answer in the app. The app adds the line, then sends the `wake` word.
2. The workflow reads the line, acts on it, and sets the ask to `closed`.
3. For a `merge`, the app merges the PR first, then adds the line with the value `merged`.

If two lines name the same ask, the first one counts.

## What the app works out itself

The workflow never writes these, so they can't be wrong in the file: PR checks and merge state (from `gh`), each agent's time, tokens, and activity (from Claude Code's transcripts), and whether the session is alive (from hooks).

## Safety

- The files are data from a repo that may not be yours. The app shows their text as plain text, and never as code or a command.
- The app starts a command, answers, or merges only when you select it, or when you turned on Auto-continue for that run.
- Before a merge, the app checks that the PR is open and belongs to this repo. A link's `path` must stay inside the workflow's folder.
- The app shows a workflow's commands and wake word, and asks you to trust them, before it first uses them.

## Does it fit?

| | pod | One agent, one PR, no plan |
|---|---|---|
| Groups | Sprints and waves | None |
| Steps | Research, plan, slices, review | None, or one |
| Asks | Merge a wave, answer the queue, `go` | Merge the PR |
| Works | Yes, with the gaps below | Yes: a title, a state, and one ask |

**Gaps for pod:** a wave sits inside a sprint, but groups are flat here. A slice's confidence, model, and owned files have no field.

## Open questions

1. **Groups in groups?** I suggest no: name the group "Sprint 2 · Wave 1". The alternative is a `parent` field.
2. **Who writes the run file?** I suggest a small command in a plugin's `bin/` folder, such as `openaflow step W1 completed`. The alternative is the model writing JSON, which will break sometimes.
3. **Is the run file committed?** I suggest no: it changes all the time. The cost is that another computer doesn't see the run.
4. **Extra details, such as confidence?** I suggest one short `note` on a step, shown as text. The alternative is a field for each.

## Next

1. Settle the open questions.
2. Turn today's pod parsers into an adapter that makes this format, and compare the screens with today's.
3. Write a tiny second workflow against it. If the format needs a pod word, it is wrong.
