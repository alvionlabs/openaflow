# Idea: Warn when a workflow hides an installed plugin

Status: parked

## The idea
A user can have an installed Claude Code plugin with the same name as a workflow in `.openaflow/`. In an OpenAFlow session, the workflow loads with `--plugin-dir`, and Claude Code replaces the installed plugin without a message ([loading rules](https://code.claude.com/docs/en/plugins/loading)). A normal terminal isn't affected.

- **Same source** (installed pod, and pod in OpenAFlow): this is what we want. The user's edited copy runs.
- **Different source** (someone's `review` plugin, and a `review` workflow): the installed plugin's commands disappear, and the user doesn't know why.

Compare where the two come from. With the same source, say nothing. With a different source, tell the user before the session starts, and let them continue or cancel. Later, offer a new name when the user adds the workflow, such as `openaflow-review`.

**Not chosen:** `openaflow-` before every name. Then both pods load, and `/pod:code` runs the one without the user's edits. The app must also rewrite the name everywhere in the workflow's text.

**Also check:** an organization can lock a plugin in managed settings. Then the installed plugin wins, and the workflow doesn't load.

## Why it's on hold
The human, 2026-12-25: "let's keep it simple first and document this we will solve later." Pod is the only workflow, so today the conflict needs a different plugin that is also named `pod`.

## What would make it worth building
OpenAFlow can load a second workflow, or a user reports a missing plugin.
