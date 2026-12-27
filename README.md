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
      <p>The pod runs from all the repos you add, in one window.</p>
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

You also get a built-in Claude Code terminal, and alerts when a run needs you, also when the window is closed. The app runs on your computer and uses your own logins.

## How it works

1. **Plan.** pod asks you questions and writes a plan. It builds nothing until you approve the plan.
2. **Build.** Agents build the plan in waves. The agents in a wave work at the same time, and each wave becomes one PR.
3. **Review.** pod opens a final PR for the whole plan. One agent reviews it, and another fixes the blocking problems.

You choose who merges the waves:

- **You do.** pod stops after each wave, so you can look at the PR and merge it. You merge the final PR too.
- **Autopilot does.** pod merges each wave for you, and stops when something looks risky.

For more, see the [pod documentation](https://github.com/iamphduc/claude-pod#readme).

## Get started

> [!NOTE]
> There is no download yet, so build the app from source. It runs on Windows and Linux (x64).

**1. Get the tools.** Install [Node.js](https://nodejs.org/) 22.13 or later, [pnpm](https://pnpm.io/installation), [Git](https://git-scm.com/downloads), [GitHub CLI](https://cli.github.com/), and [Claude Code](https://code.claude.com/docs/en/setup). Sign in to GitHub CLI and Claude Code.

**2. Build and open the app.**

```sh
git clone https://github.com/alvionlabs/openaflow.git
cd openaflow
pnpm install
pnpm desktop:dev
```

The app you build is **OpenAFlow Dev**. It keeps its data apart from an installed OpenAFlow.

**3. Ship your first idea.** Select **Add repo** and add a Git repo, then select it in the sidebar. Under **Start with**, select **ship**. Type what you want to build, then select **New session**. pod asks its questions in the terminal. After you reply `go`, autopilot builds the plan. For a small change, pod offers to skip the plan and make one PR.

<details>
<summary><strong>What does OpenAFlow write in my repo?</strong></summary>

The agents change your code, as in any Claude Code session. The app itself writes only this:

- **The `.openaflow/` folder**, when you add or set up a repo, or change its workflow version. It holds the workflow's version and its plans. If the repo has a `pod-docs/` folder, the app asks first, because runs in `pod-docs/` leave the board after setup.
- **Your answers**, when you answer or close a question. They go in the run's question list, `handoff-queue.md`.

</details>

## Contributing

Found a bug or have an idea? [Open an issue](https://github.com/alvionlabs/openaflow/issues). To change the code, read the [development guide](docs/development.md).

OpenAFlow is open source under the [MIT License](LICENSE).
