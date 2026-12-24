<p align="center">
  <a href="https://openaflow.com"><img src="docs/images/banner.webp" width="100%" alt="OpenAFlow: Run a team of Claude Code agents. Step in when they need you."></a>
</p>

<p align="center">
  <a href="https://openaflow.com"><strong>Website</strong></a> ·
  <a href="#get-started">Get started</a> ·
  <a href="docs/development.md">Development</a> ·
  <a href="https://github.com/alvionlabs/openaflow/issues">Issues</a>
</p>

<p align="center">
  <a href="https://github.com/alvionlabs/openaflow/actions/workflows/pod-ci.yml"><img alt="CI status" src="https://github.com/alvionlabs/openaflow/actions/workflows/pod-ci.yml/badge.svg?branch=main"></a>
  <a href="LICENSE"><img alt="License: MIT" src="https://img.shields.io/badge/license-MIT-blue.svg"></a>
  <img alt="Platforms: Windows and Linux" src="https://img.shields.io/badge/platform-Windows%20%7C%20Linux-lightgrey.svg">
</p>

OpenAFlow is a desktop app for [pod](https://github.com/iamphduc/claude-pod), a Claude Code plugin that turns an idea into a plan and builds it with parallel agents. You approve the plan, and the app tells you when a run needs you.

## What you get

<table>
  <tr>
    <td width="40%">
      <h3>See every run</h3>
      <p>The runs in all your repos, in one window.</p>
    </td>
    <td width="60%"><img src="docs/images/runs.webp" alt="Three runs from three repos. Two are running, and one needs you."></td>
  </tr>
  <tr>
    <td width="40%">
      <h3>Know your next step</h3>
      <p>Merge a PR, answer a question, or continue. You do it in the app.</p>
    </td>
    <td width="60%"><img src="docs/images/next-step.webp" alt="A Next step card that asks you to merge PR #18."></td>
  </tr>
  <tr>
    <td width="40%">
      <h3>Follow the agents</h3>
      <p>See what each agent builds, and what it waits for.</p>
    </td>
    <td width="60%"><img src="docs/images/wave-board.webp" alt="The wave board: cards for each piece of work, joined by dependency lines."></td>
  </tr>
</table>

You also get a built-in Claude Code terminal, and alerts when the window is closed. The app runs on your computer and uses your own logins.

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
