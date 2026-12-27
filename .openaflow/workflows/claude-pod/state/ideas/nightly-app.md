# Idea: OpenAFlow Nightly, to build OpenAFlow with OpenAFlow

Status: built — PR #278 (https://github.com/alvionlabs/openaflow/pull/278)

## The idea
The human uses OpenAFlow every day to develop OpenAFlow. For that, the app they work in must not be the app they change. So there are three versions, and all can be open at the same time:

| Version | Made from | For |
|---|---|---|
| **OpenAFlow Dev** | the project folder, with one command | trying a change |
| **OpenAFlow Nightly** | a package of `main` | daily work, from now on |
| **OpenAFlow** | a tagged release | users, from v0.1.0 |

Research: [app-channels](../research/app-channels.md).

## What makes them separate

| | Dev | Nightly | OpenAFlow |
|---|---|---|---|
| Name, in the window, tray, and menus | OpenAFlow Dev | OpenAFlow Nightly | OpenAFlow |
| App ID | `com.alvionlabs.openaflow.dev` | `com.alvionlabs.openaflow.nightly` | `com.alvionlabs.openaflow` |
| Electron's data folder, and so the one-copy lock | own | own | as today |
| Server's config folder: repos, sessions, hook files, settings | `openaflow-server-dev` | `openaflow-server-nightly` | `openaflow-server` |
| Icon | own color | own color | the brand logo |
| Updates | never | by hand at first | from GitHub releases |

- **The version decides the folders, not the user.** Today they need `OPENAFLOW_CONFIG_DIR` and `OPENAFLOW_DESKTOP_DATA_DIR` by hand. Without them, a run from source opens the real data, or doesn't open at all, because the app allows one copy per data folder. The two settings stay for tests.
- **Dev never opens the data of another version.** A test proves it.
- **Dev starts with one command,** such as `pnpm desktop:dev`.
- **Nightly is packaged with one command,** such as `pnpm package --channel=nightly`. It shows its commit and date, so a bug report can name them.
- **Nightly never updates itself to a normal release.** Its updater is off at first.

## How a change reaches the daily app
1. In Nightly, start a `/pod:task`. An engineer builds it in its own worktree.
2. Try it in Dev.
3. Merge the PR into `main`.
4. Package Nightly again. When no run is active, quit it, replace the file, and open it. Keep the last good file, to go back.

## First use, before all of this is built
A packaged build from `main` works today for one small `/pod:task`. This repo is set up since 2026-12-26: its docs are in `.openaflow/workflows/claude-pod/state/`.

**A habit:** each time you leave the app for the terminal, write down why. That list says what to build next.

## Later
- Build Nightly automatically each night. The rule "only the human's tag publishes" needs a new decision then.
- A **Preview** version for friends, before each release.
- Move an existing pod project from `pod-docs/` to `.openaflow/`. This repo moved by hand on 2026-12-26 ([decision](../decisions.md#2026-12-26--this-repos-pod-docs-move-to-openaflow-human)). Nobody has planned a Set up that does it for other repos. A repo must move before it can edit its own workflow ([workflows-in-openaflow](workflows-in-openaflow.md), steps 3 and 4).
- With a [run database](https://github.com/alvionlabs/openaflow/pull/270), each version has its own file. An older app must not change a file that a newer one has changed.

## Open questions
- Which pod port claims does Dev read? The folder is shared, so that two pod runs never take the same ports. Proposed: Dev gets its own folder, because its runs are tests.
- Can two versions both use the default API port, or does the second one need another?

## Why it's on hold
It isn't: it is ready to start as a `/pod:task`. The human, 2026-12-26: "start this as soon as possible before we release."

## What would make it worth building
It must be done before v0.1.0. After a release, the names and folders of real users are fixed.
