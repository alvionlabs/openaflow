# openaflow

Read `DESIGN.md` before any UI change. It holds all design rules.

## Pod's files

- Pod's docs for this repo (plans, queue, decisions, features) are in `.openaflow/workflows/claude-pod/state/`.
- Start pod work in this repo from OpenAFlow. Never run `/pod:` in a normal terminal here: the installed pod knows only `pod-docs/`, and it would create that folder again.
- In code, tests, and UI text, `pod-docs/` means a user's repo that is not set up. The app still supports it.

## Private test setup

- The mock repo, the real-run test repo, and the commands to run against them are in `CLAUDE.local.md`. That file is local to the maintainer's machine and is not committed.

## Desktop app and browser version

- Users run the desktop app (`packages/desktop`). You can't see its window.
- `pnpm desktop:dev` builds and starts OpenAFlow Dev, the desktop app from source. The user tests changes in it.
- To see and test the UI, run the browser version: `pnpm dev`, or `pnpm start` after `pnpm build`. Set `OPENAFLOW_CONFIG_DIR`, `OPENAFLOW_PORTS_DIR`, and `OPENAFLOW_CLAUDE_DIR` to a test folder first, and give `pnpm start` its own `OPENAFLOW_API_PORT`.
- A run from source is always OpenAFlow Dev. It never opens the data of OpenAFlow or OpenAFlow Nightly. Without the variables, it uses Dev's own folders, which the user also uses, and it reads the user's real `~/.claude`.

## Tests

- Extend or replace an existing test before you add one. Add a new test only for behavior that a user would notice, or that could lose data or break security.
- Don't test exact wording or styling unless a wrong value breaks something.
- These rules limit how many tests you write, also where a workflow asks for one test per edge case. They never allow a change with no test for its main behavior.
