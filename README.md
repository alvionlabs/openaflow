<h1 align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/brand/logo-white.svg">
    <img src="docs/brand/logo.svg" alt="OpenAFlow" width="320">
  </picture>
</h1>

<p align="center">The desktop app for running teams of Claude Code agents.</p>

<p align="center">
  <a href="https://github.com/alvionlabs/openaflow/actions/workflows/pod-ci.yml"><img alt="CI status" src="https://github.com/alvionlabs/openaflow/actions/workflows/pod-ci.yml/badge.svg?branch=main"></a>
  <a href="LICENSE"><img alt="License: MIT" src="https://img.shields.io/badge/license-MIT-blue.svg"></a>
  <img alt="Platforms: Windows and Linux" src="https://img.shields.io/badge/platform-Windows%20%7C%20Linux-lightgrey.svg">
</p>

<p align="center">
  <a href="#get-started">Get started</a> ·
  <a href="docs/development.md">Development</a> ·
  <a href="https://github.com/alvionlabs/openaflow/issues">Issues</a>
</p>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/run-dark.webp">
    <img src="docs/images/run-light.webp" width="100%" alt="OpenAFlow with three runs in the sidebar. The selected run shows its steps from research to the final PR, and a Next step card that asks you to merge PR #18.">
  </picture>
</p>

OpenAFlow runs [pod](https://github.com/iamphduc/claude-pod), a Claude Code plugin that turns an idea into a plan and builds it with parallel agents. Start a run, watch the agents work, and step in when a run needs you. All your repos are in one window.

## What you get

- **Every run in one place.** See each run's stage, from research to the final PR, across all your repos.
- **One clear next step.** Each run shows what it needs from you: merge a PR, answer a question, or reply `continue`. You do it in the app.
- **Alerts when it matters.** A notification and a dot on the tray icon tell you when a run needs you, also when the window is closed.
- **Claude Code built in.** Start a session and type in its terminal without leaving the app.
- **Less waiting.** Turn on **Auto-continue** for a run, and the app replies `continue` when pod waits for it.
- **Plans and reports in the app.** Open a run's plan, research, design drafts, and report next to the run.
- **Local.** The app runs on your computer and uses your own `claude` and `gh` logins. There is no OpenAFlow account.

### See how the work fits together

The wave board shows each piece of work, the agent's progress, and what it depends on. Select a card to see that agent's live activity.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/wave-board-dark.webp">
  <img src="docs/images/wave-board-light.webp" width="100%" alt="The wave board: three columns of work cards with their status, joined by dependency lines.">
</picture>

## Get started

> [!NOTE]
> OpenAFlow has no release yet. Until the first one, build it from source. It runs on Windows and x64 Linux. macOS comes later.

You need:

- [Node.js](https://nodejs.org/) 22 or later, and [pnpm](https://pnpm.io/installation)
- [`git`](https://git-scm.com/downloads)
- [GitHub CLI](https://cli.github.com/). Run `gh auth login` once.
- [Claude Code](https://code.claude.com/docs/en/setup). Sign in once.

Build and start the app:

```sh
git clone https://github.com/alvionlabs/openaflow.git
cd openaflow
pnpm install
pnpm build
pnpm desktop
```

Then start your first run:

1. Select **Add repo** and pick a Git repo.
2. Under **Start with**, select **ship**.
3. Type what you want to build, then select **New session**.

pod asks you questions in the terminal, writes a plan, and waits for your `go`.

## How it works

```text
idea → plan → sprints → waves of parallel agents → review → final PR → main
```

- A **sprint** is one step of the plan.
- A **slice** is a piece of work for one agent.
- A **wave** is a group of slices that agents build at the same time. Each wave becomes one PR.

You merge each wave, or let pod's autopilot do it. The final merge to `main` is yours. For more, see [how pod works](https://github.com/iamphduc/claude-pod#how-it-works).

## What it writes in your repo

pod's agents change your code, as they do in any Claude Code session. OpenAFlow itself writes only these files:

| When you | OpenAFlow writes |
|---|---|
| Add or set up a repo | The `.openaflow/` folder, which holds the workflow's version and its plans. If the repo already has `pod-docs/`, the app asks first, because runs in `pod-docs/` leave the board after setup. |
| Select **Use** on a new workflow version | The `version` in that folder's `workflow.json`. |
| Answer or close a question | That question's line in the run's handoff queue. |

## Contributing

Report a bug or suggest a feature in [Issues](https://github.com/alvionlabs/openaflow/issues). To change the code, start with the [development guide](docs/development.md). Before you open a pull request, run `pnpm verify`.

## License

[MIT](LICENSE)
