# Saved runs

## What it is

The app saves each run and each talk itself, in `<config>/runs.db`. So a run has its page and its name from the moment you press **Start**, and it is still there after a restart. The rules for when a run leaves the list are still those of [runs-and-pipeline.md](runs-and-pipeline.md); sprint `run-end` replaces them.

## How it works

- **The store** (`packages/server/src/runs/`): `run-store.ts` is an interface with no database word in it. `openRunStore` is the one place that picks the provider. `sqlite/` is the only provider, on Node's own `node:sqlite`, and the only folder with SQL. A new provider is done when it passes `run-store-suite.ts`. Lint keeps other code out of `sqlite/`.
- **Who writes:** only a server with a terminal channel, as with `sessions.json`. Any other server opens the file read-only for each Board, and makes none.
- **The lock** (`runs.db.lock`, an empty file that stays): each writer holds it, shared, while it has the store open. A damaged file is moved to `runs.db.damaged-<time>` only by a server that has the lock alone. Otherwise SQLite in another server would take the new file's journal for its own, and a save would be lost.
- **What the Board says** (`runStore`): `replaced` with the kept file's path, or `unavailable`. The page shows one line for each. Sessions start in both cases.
- **The keeper** (`run-keeper.ts`): the one writer of runs. Its changes run one after another. At each Board, a run with no plan takes the plan or task that its session touched first. Any other listed run gets a new record. A later session on a saved plan joins that run, and its own empty run is folded into it, so the old link still works (`was`).
- **The first start after the update** saves a record for each run that shows, and for each session that is open or that its repo's page shows.
- **The name:** the first line of your text, cut at a word to 120 characters, in a quieter color. Then the first `ai-title` line of the session's transcript, once. Your own name, from the double-click or the pencil, always wins. Nothing depends on the title: Claude Code doesn't document it.
- **Links:** `#/<repoId>/run/<uuid>` opens a run with no plan. Once it has a plan, the page puts `#/<repoId>/<plan>` in the URL and stays as it is.
- **"No plan" isn't the repo's page:** `isRepoRow(run)` says which row is the repo's own.

## Why it's this way

- **SQLite behind an interface:** the human wants to be able to change the database. Turned down: `better-sqlite3` first (native code for each system), and a JSON file (the runs would have to move later). See [the decision](../decisions.md#2026-12-27--the-app-saves-each-run-with-its-name-steps-and-end-human).
- **Private text:** a replaced name is cleaned out of the file (`VACUUM`), because it can be your own words. The file has mode `0600`. No name goes to a log.
- **When the store fails, the list is today's:** a broken file must never hide a run.

## History

- 2026-12-27 · real-runs, sprint saved-runs · added: the store (PR #311), the keeper, the page of a run with no plan, the names, and the rename (PR #314).
- 2026-12-27 · real-runs, sprint run-steps · changed: a run with no plan yet has a flow, and the keeper saves the same state that the list shows · [live-steps.md](live-steps.md)
