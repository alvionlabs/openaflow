# Plan: Real runs

_Generated: 2026-12-27 · Status: active_

Port base: 3000

## Goal
The app saves each run itself. So a run has a real start, a name, a true state, and an end ([#289](https://github.com/alvionlabs/openaflow/issues/289)). The quit box then names the runs that still work ([#306](https://github.com/alvionlabs/openaflow/issues/306)).

## Why
Today the app works out each run from pod's files, port claims, and open terminals. So a run shows up late, looks stopped while it works, and disappears when it is done. This is the first step of the big picture ([#296](https://github.com/alvionlabs/openaflow/issues/296)): more workflows will come, so a run can't depend on pod's files.

**Constraint:** PR [#304](https://github.com/alvionlabs/openaflow/pull/304) had to merge first. It did, on 2026-12-27.

## Scope
**In scope:**
- A saved record for each run and talk, with its name, sessions, steps, state, start, and end
- The run's page, name, and flow from the moment you press **Start**
- General steps, with one translator for pod's files
- A step that needs you, with its terminal beside the flow
- Signs of their own for a skipped step and for a step with an unknown result
- The finished state, the Archive page, and **Archive** by hand
- The Archive link in the sidebar, with the number of runs that finished since the last visit
- The end of a finished run's session, and the new quit box

**Out of scope:**
- Automatic cleanup after a merge, and the words on the Next step card (#292)
- A terminal for each step (#297), and other AIs (#298)
- Chat first (#291), and the flow builder (#299)
- Search, time, tokens, and the event list in the Archive (ideas `run-database` and `run-history`)
- New versions of the wave board and the engineer view. They stay pod's own screens.

## How it fits together

**Parts:**

| Part | New or changed | Where (existing folder or module) | Does |
|------|----------------|-----------------------------------|------|
| Run store | new | `packages/server`, new folder `runs/` | Saves runs, sessions, and steps. One interface, with SQLite as its first provider |
| Run keeper | new | `packages/server`, `runs/` | Makes a run at **Start**, joins sessions, takes the name, and decides when a run is finished |
| Session records and hooks | changed | `packages/server`, `sessions/` | Say when Claude works, asks, or stops. Read Claude's session title |
| General run and steps | new | `packages/model` | The types of a run and a step, and the rules for state. No pod word |
| Pod translator | new, from today's flow code | `packages/model` | Turns pod's files, agents, and PRs into general steps |
| Board | changed | `packages/server`, `board/` | Sends the saved runs. No longer decides from port claims which runs show |
| Run page and sidebar | changed | `packages/web`, `screens/runs/` | Read only the general steps. Split view, rename, finished state |
| Archive page | new | `packages/web`, `screens/` | Lists finished runs by day and opens one read-only |
| Quit box | changed | `packages/desktop`, `quit/` | Names working and waiting runs, and asks only when needed |

**How they connect:**

```mermaid
flowchart LR
  Sessions[Session records and hooks] -->|works, asks, stopped, title| Keeper[Run keeper]
  Files[Pod files, agents, PRs] -->|text and PR state| Translator[Pod translator]
  Translator -->|general steps| Keeper
  Keeper -->|run, sessions, steps| Store[(Run store)]
  Store -->|saved runs| Board
  Board -->|live runs| Page[Run page and sidebar]
  Board -->|finished runs| Archive[Archive page]
  Board -->|names and states| Quit[Quit box]
  Page -->|start, rename, archive| Keeper
  Keeper -->|end the session| Sessions
```

**Main flow:** a task from start to Archive

```mermaid
sequenceDiagram
  actor You
  participant Page as Run page
  participant Keeper as Run keeper
  participant Claude as Claude session
  You->>Page: Start a task
  Page->>Keeper: new run with your text
  Keeper-->>Page: run with a live Start step
  Keeper->>Claude: start the session
  Claude-->>Keeper: title, then "asks for permission"
  Keeper-->>Page: name, and an orange step
  You->>Claude: answer in the split terminal
  Claude-->>Keeper: works, then hands over the PR
  You->>Page: merge, then Continue
  Claude-->>Keeper: the cleanup turn ended
  Keeper-->>Page: Finished
  You->>Page: go to another screen
  Page->>Keeper: the page was left
  Keeper->>Claude: end the session, if nothing is at work
```

**Data:** one SQLite file in the config folder. Only the server that owns the terminals writes it, as with `sessions.json` today. IDs are unique on every computer, as `run-database` asks.

```mermaid
erDiagram
  RUN ||--o{ RUN_SESSION : uses
  RUN ||--o{ STEP : has
  RUN {
    string id
    string repo
    string kind
    string name
    string nameFrom
    string state
    time startedAt
    time finishedAt
    time archivedAt
    time seenAt
  }
  RUN_SESSION {
    string runId
    string sessionMarker
  }
  STEP {
    string key
    string name
    string who
    string state
    string result
    string next
  }
```

The last terminal screen stays in its own file, as today. A session can belong to more than one run.

## Sprint sequence

| Sprint | Goal | Status | Depends on |
|--------|------|--------|------------|
| saved-runs | Prove SQLite, then save each run. Its page and name show at once, and the sidebar lists saved runs | done | — |
| run-steps | General steps and the pod translator. One step is always live, and a step that needs you opens its terminal beside the flow. A skipped step and an unknown result each have their own sign | done | saved-runs |
| run-end | Finished, Archive, the Archive link with its count, the end of the session, and the quit box. Remove the old end rules | planned | run-steps |

Status: `planned` / `active` / `done`. `Depends on` is the only dependency between sprints.

## Look
The human picked "1 A split but dont forget to add a smooth transition", "2 A" with a colored border on the run flow, and "3 B".

- **Thesis:** the run flow is the status. The page never jumps, and only its color and its split change.
- **Palette and type:** the values in `DESIGN.md` (Calm black, Geist, and Geist Mono). No new color.
- **1 A, split:** a click on a step that needs you splits the flow box. The flow is at the left, and the terminal at the right. In a narrow main column, the terminal goes under the flow.
- **Transition:** the split opens and closes in about 200 ms. The flow slides to its new place, and the current step stays in view. The terminal gets its new size once, at the end, so Claude's screen isn't redrawn at each frame. With reduced motion, it changes at once.
- **Signs for steps that didn't run or can't be read** (human, 2026-12-27). Today, waiting, skipped, and unknown all show the same empty circle.
  - **Not started yet:** an empty circle, and it means only that.
  - **Skipped:** a circle with a line. The card says "Skipped" with the reason, such as "Skipped · the review passed". The whole card is dimmed, clearly quieter than a waiting step.
  - **Unknown result:** a question mark. The app never shows it as done or as waiting.
  - The dimmed text stays readable, at 4.5:1 or more in both themes. Dim with colors, not with opacity, as `DESIGN.md` says. Waiting steps are muted today, so they may need a stronger text color to keep the difference clear.
- **2 A, finished:** the Next step card says **Finished**, with "It moves to the Archive when you leave this page", **Start another**, and **Open PR**.
- **Flow border:** green when finished, red when a step is blocked, orange when a step needs you. It stays gray while the run works or is idle, so a colored border always means something. Blocked wins over needs you. The border is subtle: 45% of the status color, mixed into the normal border. The step itself keeps the full color.
- **Status word:** it leaves the title row and sits in the top right corner of the flow box, with its dot. In the flow summary of a narrow column, it stays in that line. A page with no flow keeps its status in the title row.
- **3 B, Archive:** one list of all repos by day, newest first. Runs that finished since the last visit have a `new` tag.
- **Archive link:** it sits in the sidebar, under the runs list. It shows how many runs finished since the user last opened the Archive page. Opening the page sets the count back to none. With none, only the word shows. The count survives an app restart.
- **A temporary name:** while a run has the first line of the user's text as its name, the name shows in a quieter color, in the sidebar and in the title. Claude's title or a rename brings the normal color.
- **Signature detail:** the border of the flow box takes the color of the run's state.
- **Rules out:** color as the only sign, a border that pulses, and a terminal inside the pan and zoom area.
- **Draft:** `.openaflow/workflows/claude-pod/state/design-drafts/real-runs-look.html`. The border and the status word are drawn in the overview page.

`DESIGN.md` changes with the build: the status rule of the run header, the split, and the Archive page.

## Key decisions
**From the human** ([decision](../decisions.md#2026-12-27--the-app-saves-each-run-with-its-name-steps-and-end-human)):
- **A run:** each **Start** makes one. A later session on the same plan joins it. A second task in one session gets its own run, and both share the terminal. **Just talk** makes a talk.
- **Storage:** SQLite now, with runs, sessions, and steps only. Not chosen: a JSON file, because the runs must then move later. The store is a provider behind one interface, so another database can replace SQLite. Built-in `node:sqlite` comes first. If it fails on Windows, `better-sqlite3` is next. It isn't first, because it is native code that needs a binary for each system.
- **Name:** the first line of the user's text, then Claude Code's own session title, once. The saved text is then deleted. Until then, the name shows in a quieter color. A double-click renames, and the user's name is never replaced. A plan's own title moves to the small line. This narrows "no prompt text" in the idea `run-database`.
- **Finished:** the PR is merged, and pod's cleanup turn has ended. What was left behind shows on the page. A PR closed without a merge finishes nothing.
- **Work with no PR** (Map, Research, Idea, or a plan that builds nothing) ends when the user archives it. The app never guesses that it is done.
- **Session end:** when the run moves to the Archive, so the user can still answer pod's last question. Not chosen: at once.
- **Archive by hand** replaces **Dismiss** and **Forget this run**. It asks first when Claude works, and it deletes nothing. This replaces [the 2026-11-13 Forget decision](../decisions.md#2026-11-13--forget-on-a-run-whose-pr-waits-on-your-merge-agent-default--override-anytime).
- **After PR #304:** this plan replaces its end rules (branch gone, `continue` ended, 7 days) and its Forget refusal. It keeps the press that is sent at once, and the way it reads a task's name.
- **The rule of 2026-11-05** goes too: a merged run no longer disappears when its port claim is freed.
- **General steps** reach the run flow, the progress strip, the sidebar, the Archive, and the quit box. The second, tiny flow exists only in the tests.
- **No web research** for this plan.

**Defaults:**
- At the first start after the update, runs that show now get a record. Older finished runs are not imported. (default)
- A damaged database file is kept aside. The app starts with a new one and says so. (default)
- An answered `BLOCKED` no longer keeps a run red. This closes the queue note from PR #305. (default)
- When two runs share a session, it ends only after both are archived. (default)
- When the reason for a skipped step isn't known, the card says only "Skipped". The app never makes up a reason. (default)
- Between agents, the next step is live and says that Claude prepares it. (default)
- When a run finishes while its page isn't open, it goes to the Archive at once. (default)
- A run that the user archives by hand doesn't raise the count. (default)

## Known risks
- **SQLite is not proved** on Windows, in the packaged app, or with each Node version that `engines` allows: the first slice of `saved-runs` proves it. If it fails, stop and ask the human.
- **Claude's session title is not documented:** without it, the user's text stays as the name.
- **Ending a session can lose work:** the app ends one only when nothing works, asks, or runs in the background, and no text may be half typed. In doubt, it stays open.
- **The switch to saved runs can lose a run that shows today:** test the first start with runs from the old version.
- **The cleanup still needs a press** of **Continue** until #292. A run that nobody continues stays in the sidebar.

## Open questions
- none

## Verification
- After **Start**, the run's page, name, and flow show before the first agent starts.
- A first question turns a step orange. A click opens its terminal beside the flow, and after the answer the step runs again.
- While Claude works, exactly one step or one group of parallel steps is live.
- A skipped step, a waiting step, and a step with an unknown result each have their own sign. A skipped step says why. Its text has a contrast of 4.5:1 or more in both themes.
- A merged and cleaned-up run says **Finished**, and its page doesn't change place. After the user leaves the page, the run is in the Archive and its session has ended.
- An archived run opens after an app restart, with its steps, PR, and last terminal screen, read-only.
- All of this works with no port claim.
- A session that works, asks, or may hold half-typed text is never ended without a question.
- A name from the user is never replaced.
- A name from the user's text shows in a quieter color until Claude's title or a rename replaces it.
- A run that finishes while the user is away raises the count on the Archive link. Opening the Archive clears it, also after a restart.
- Quit lists each working or waiting run by name, and asks nothing when all are done. When a state is unknown, it asks.
- The tiny test flow (one agent, one PR, no plan) runs from start to Archive, and the general step code has no pod word.

_Paused on 2026-12-27 by the human, after sprint `run-steps`: plan and start `run-end` only when they say so._

<!-- autopilot-run: started=2026-12-27T11:49:16-08:00 sprints=2 waves=6 -->
