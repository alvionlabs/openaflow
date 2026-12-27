# Idea: A workflow contract, so OpenAFlow reads any workflow

Status: parked

## The idea
OpenAFlow is an app on its own: it connects Claude Code with the user's own workflow. A change in that workflow must not need an app release. Today, pod 0.25 dropped `pod-staging` and gate 7, and the board can't show runs from that version until the app changes.

Starting a workflow is already flexible. Plan `default-workflow` added `.openaflow/workflows/<name>/workflow.json` and a resolver that picks the plugin folder. Reading is not. `packages/model` and `packages/server` parse pod's own formats: plan tables, sprint docs, queue lines, gate numbers, the staging PR, and branch names such as `<sprint>-w<N>-fix`.

Options:
- **A. An adapter per workflow version** inside the app. Simple, but each workflow change still needs an app release.
- **B. A contract the workflow writes (recommended).** The app defines a small, versioned format: runs, steps, states, "needs you", and links to PRs. The workflow writes it, for example `.openaflow/state/*.json`, through its hooks or skills. The app draws only that format. A pod adapter turns today's pod files into the contract until pod writes it itself.
- **C. Generic signals only:** Claude Code hook events, git branches, and PRs. Fully generic, but it loses the plan and sprint view.

Related ideas: [replace-the-workflow.md](replace-the-workflow.md) (the launch side) and [shared-parser-package.md](shared-parser-package.md) (option B would make it unnecessary).

## Why it's on hold
The human (2026-12-01): "our openaflow must be flexible enough to easily adapt any agent workflow changing … think about us like independent app connect claude with user custom workflow", then "park it as an idea for now". It is a plan-sized change, and v0.1.0 comes first. v0.1.0 ships the bundled pod v0.11.10, which the board reads correctly.

## What would make it worth building
- v0.1.0 has shipped.
- Before the bundled pod moves past v0.11.10 (v0.25.1 is out).
- First steps: `/pod:research` on how similar apps define workflow contracts, then `/pod:plan`.
