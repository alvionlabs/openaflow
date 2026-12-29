# Sprint: Run end

_From plan: .openaflow/workflows/claude-pod/state/plans/real-runs.md · Slug: run-end · Status: archived · Generated: 2026-12-28_

## Status board

| Wave | Slice | Title | Branch | PR | Status | Depends on |
|------|-------|-------|--------|----|--------|------------|
| 1 | M1 | Model: when a run is finished, what the Archive keeps, and the Finished card | run-end-M1 | [#327](https://github.com/alvionlabs/openaflow/pull/327) merged | done | — |
| 1 | E1 | Check whether a session can end, end one, and tell the quit what each one does | run-end-E1 | [#327](https://github.com/alvionlabs/openaflow/pull/327) merged | done | — |
| 2 | K1 | The server decides which runs show, finishes them, and archives them | run-end-K1 | [#328](https://github.com/alvionlabs/openaflow/pull/328) merged | done | M1, E1 |
| 2 | A1 | The Archive page, its link with the count, and the finished look | run-end-A1 | [#328](https://github.com/alvionlabs/openaflow/pull/328) merged | done | M1 |
| 2 | Q1 | The quit box names working and waiting runs, and asks only when needed | run-end-Q1 | [#328](https://github.com/alvionlabs/openaflow/pull/328) merged | done | E1 |
| 3 | U1 | Finished on the run page, Archive by hand, and a clear stop bar | run-end-U1 | [#329](https://github.com/alvionlabs/openaflow/pull/329) merged | done | K1, A1 |
| 4 | C1 | Remove the old end rules, Forget, and Dismiss | run-end-C1 | [#330](https://github.com/alvionlabs/openaflow/pull/330) merged | done | U1 |

Waves 1 and 2 only add. The page starts to archive runs in U1, and the old rules go in C1.

## Shared contract

**1. Types** (M1). `archive.ts` is general: no pod word. The rest is in `board.ts`, `runs.ts`, `run-work.ts`, and `actions.ts`.

```ts
// archive.ts
export type RunPr = { number: number; url?: string }
/** What the app keeps of a run that ended. `about`: 'Plan', 'Task', 'Just talk'. `left`: what was left behind, in plain words. */
export type RunRecord = { name: string; about: string; flow?: CardFlow; pr?: RunPr; left: string[] }
/** One row of the Archive. `repo`: the repo's name. */
export type ArchivedRun = { id: string; was?: string[]; repo: string; name: string; about: string; endedAt: number; by: 'finish' | 'user'; pr?: RunPr; isNew?: true; canRestore?: true }
/** One archived run. `session`: the marker whose last screen shows. */
export type ArchivedPage = ArchivedRun & Pick<RunRecord, 'flow' | 'left'> & { startedAt: number; session?: string }

// SavedRun and RunSummary get: finishedAt?: number; left?: string[]; pr?: RunPr
// BoardRepo: refs?: string[]          the plans and one-off runs that show. Missing: the server has no run store
// Board: archive?: ArchivedRun[]      newest first, of all repos, also removed ones. Missing: no run store

// run-work.ts: the one place where the keeper meets a way of working
export type EndedRef = { ref: string; at: number; sessions: string[]; pr?: number }
export type FoundRun = { ref: string; startedAt?: number; touches: { marker: string; at: number }[] }
export type RunWork = {
  found(repo: BoardRepo, now: number): FoundRun[]
  isFinished(repo: BoardRepo, ref: string, now: number): boolean
  record(repo: BoardRepo, run: RunSummary, now: number): RunRecord
  /** The repo without the agents and the closed PRs of ended runs. */
  without(repo: BoardRepo, ended: readonly EndedRef[]): BoardRepo
}
export const podWork: RunWork

// actions.ts
export type ArchiveRunResult = { outcome: 'archived'; logged: boolean }
export type RestoreRunResult = { outcome: 'restored'; logged: boolean }
export type SessionWhy = 'works' | 'asks' | 'text' | 'unknown'
```

**2. Which runs show.** Port claims no longer count: they only give a run its port number.

- **A live run** is a saved run that isn't archived. It shows until it is archived, also when its branch, its claim, or its transcripts are gone.
- **Found:** a plan or one-off run that an app session named or worked on. A plan with unfinished work is found. A finished plan or a one-off run is found while its local branch is there, its branches can't be read, or an agent of it runs.
- **`repo.refs`** is each live run's `ref`, and each found one that no saved run holds. The model lists exactly these. With no `refs`, it uses the old rules until C1, then what is found. So a broken store never hides a run.
- **An ended run never takes new work** (finished or archived). It is never reopened, renamed, or joined by a session. The one exception is **Restore** (item 12), which only the user presses.
  - **An old name again:** a ref of an ended run is found again only when a session that the ended run doesn't have names it, or starts an agent for it, after the end. That makes a new run with its own id, name, and start.
  - The new run shows none of the old one's agents, and not its merged or closed PR.
  - An old run that is finished and still on the page then goes to the Archive at once, so no two live runs share a `ref`.
  - A second task in a finished run's session gets its own run, as today.

**3. Finished** (M1's rule, saved once by K1 as `finishedAt`). All of these are true:

- gh says that the run's PR merged. A PR closed without a merge, or one that gh can't read, finishes nothing.
- pod's cleanup turn ended: the local branch is gone, or a `continue` after the merge ended by itself (`continuedAt`).
- No session of the run works or asks, no `BLOCKED` waits for an answer, and no staging PR waits.

It is never taken back, also when the user types on in the session. A run with no PR never finishes by itself. `left` names a local branch, a port claim, and open notes that stayed.

**4. The end** (K1). Item 12 has the way back.

- **Archive** saves the `RunRecord`, sets `archivedAt`, and turns off the run's Auto-continue. It deletes nothing: the session's record, its hook file, and its last screen stay. A repeat answers `200` and changes nothing.
- **The flow** is saved settled as `idle`, so no card says that something still works. For a finished run, it is saved at the finish.
- **New:** a run that finished and isn't seen yet. One that the user archived by hand is never new.
- **Its sessions** end once every run that has them is archived, and only when item 5 says `free`. Otherwise the session stays open and shows on its repo's page. The server tries again each 30 s, until the user sends a prompt there: from then on it is the user's, and the app never ends it by itself.
- **A closed session** that only archived runs have is no longer on the Board, and its hook file isn't read.

**5. Can a session end?** (E1) `check(marker)` reads the hook file, the transcripts, and the keys fresh. First match:

| Answer | When |
|---|---|
| `free` | The session isn't open |
| `unknown` | It is starting, has no hook line yet, or something can't be read or doesn't answer |
| `asks` | A question, a permission, or a plan waits |
| `works` | The turn runs, it left background work, or the quiet minute of the send gate isn't over |
| `text` | `hasDraft`, or a word of the app may be in the box |
| `free` | None of these |

`free` for an open session comes with the `seq` of its keys. `end(id, seq)` compares it again in main, just before the end, and refuses with `typed` when a key came since. Without `seq` it ends in any case: only after the user said so.

**6. Routes** (K1), behind today's guards. None changes a thing on a server that only reads: `409 no run store`.

| Route | Answers |
|---|---|
| `POST /api/actions/archive-run` `{ repoId, id, by: 'leave' \| 'user', end?: true }` | `200 ArchiveRunResult`. `400 bad request`, `404 not a run`, `409 not finished` (`leave` only), `409 { error: 'session at work', why: SessionWhy }` (`user` only, without `end`; nothing changed) |
| `POST /api/actions/restore-run` `{ id }` | `200 RestoreRunResult`, also for a run that is live by now (nothing changes). `400 bad request`, `404 not a run`, `409 { error: 'finished' }`, `409 { error: 'newer run' }`, `409 { error: 'nothing to restore' }` |
| `POST /api/actions/archive-seen` `{ ids: string[] }` | `200 { outcome: 'seen' }`. Unknown ids are ignored |
| `GET /api/archive/<id>` | `200 ArchivedPage`, also by an id in `was`. `404 not found` |

- `by: 'leave'` never asks: the run moves, and item 4 says what happens to its session.
- `by: 'user'` asks about a session only when no other live run has it. With `end`, the run is archived first, then its session ends. If that end fails, the session stays open on its repo's page.

**7. The first start after the update** loses nothing that shows today. It runs once per database file, also for one that the version with saved runs made.

- Each run that is found gets a record. So does each session in no live run that is open, or that its repo's page shows.
- A saved run with no `ref` whose sessions are all gone was dismissed before: it goes to the Archive as archived by the user.
- Each run that today's list shows gets a record too, also when `found` leaves it out, such as a finished plan with its branch gone but its claim there. Take today's list (`listRuns`) before `refs` is set.
- Every other saved run shows. When gh then says that it merged and it is cleaned up, it finishes and moves on.

**8. Storage only adds.** New tables in `runs.db`, made with `CREATE TABLE IF NOT EXISTS`, hold the end of a run and the mark of item 7. `user_version` stays 1, so the version before still opens the file, and going back needs nothing. A reader that finds no such tables sees no ended runs. It never calls the file damaged.

**9. Hashes** (A1): `#archive` is the page, and `#archive/<id>` is one run. A `run/<id>` hash of an archived run goes to `#archive/<id>`.

**10. Privacy.** A run's name goes to the Board, the page, toasts, and the quit box. It never goes to a log or to `actions.jsonl`.

**11. Tests.** `AGENTS.md` limits them: extend or replace a test first, and pin no wording or styling. Use temp folders and a fake `claude`, never a real one. Electron tests run after `pnpm build`, on a hidden screen.

**12. Restore** (human, 2026-12-28). K1 does the rule and the route, A1 the button, U1 the message after Archive.

- **Which runs:** `canRestore` is set by the server for a run that the user archived by hand (`by: 'user'`) and that has no `finishedAt`. A run that was dismissed before the update, with no `ref` and no session record left, can't be restored. A finished run never can, also when the user archived it by hand.
- **What comes back:** the same saved run, with its id, name, `nameFrom`, start, and sessions. It clears `archivedAt`. The saved `RunRecord` stays until the next archive replaces it. Auto-continue stays off.
- **Its sessions** are on the Board again, and their hook files are read again. An open one shows live. One that ended shows stopped, with **Resume** by today's rules, or with the reason why it can't resume.
- **The tries to end a session** (item 4) stop at once. An end that main already runs goes on, and the run then shows stopped. A restore never starts a session and types nothing.
- **Two live runs never share a `ref`:** when a live run has the ref by now, the answer is `409 newer run`, and nothing changes. A session that a live run shares is fine.
- **Repeats and time:** a second press while the first runs does nothing. A restored run can finish, be archived, and be restored again. When its PR merged meanwhile and contract 3 holds, it finishes and moves on as any other run.

## Per-slice detail

### M1: Model: when a run is finished, what the Archive keeps, and the Finished card
- **Scope:** contracts 1 to 3 as pure code. Nothing sets `refs` or `finishedAt` yet, so the page doesn't change.
  - **Lists:** `isRun` and `listedFixRuns` read `repo.refs` when it is there. The join (`joinedRun`) still never reads a run's turn. A live run whose plan file or agents are gone still has a row, with no flow or with the cards that the PR proves.
  - **A finished run** keeps the state `idle` in `RunState`: `finishedAt` says the rest. It has no reply and no step to send, so Auto-continue sends nothing.
  - **Next step card:** `Finished`, "It moves to the Archive when you leave this page", what was left behind, and `action: { kind: 'finished', repoId, pr? }`. `NextStatus` gets `finished`. Tier `nothing`, so no toast. While its session asks, the card says so and gives the session's marker for **Open terminal**.
  - **`record`** takes the name that shows (`runName`) and `runCards` settled as `idle`.
  - `general-steps.test.ts` also covers `archive.ts`, and general files may import its types.
- **Files owned:** in `packages/model/src/`: `archive.ts` (new), `run-work.ts` (new), `run-work.test.ts` (new), `board.ts`, `actions.ts`, `runs.ts`, `runs.test.ts`, `hosted.ts`, `hosted.test.ts`, `pipeline.ts`, `fix-runs.ts`, `replies.ts`, `replies.test.ts`, `send.ts`, `send.test.ts`, `next-steps.ts`, `next-steps.test.ts`, `run-cards.ts`, `run-cards.test.ts`, `index.ts`; `test/general-steps.test.ts`; in `packages/web/src/screens/runs/`: `runs-view.ts`, `runs-view.test.ts`, `flow/next-step.ts`, `flow/next-step.test.ts`
- **Success criteria:**
  - `[test] A plan and a task finish only after the merge and the cleanup turn, by either sign of it; not while Claude works or asks, with a BLOCKED or a staging PR open, or for a closed or unread PR — packages/model/src/run-work.test.ts › finished`
  - `[test] A run is found with no port claim, and a cleaned-up old one is not — packages/model/src/run-work.test.ts › found runs`
  - `[test] An old name counts again only for another session after the end, and the new run has none of the old agents or its merged PR — packages/model/src/run-work.test.ts › an old name again`
  - `[test] The record has the name that shows, the PR, what was left, and cards of which none works; it is the same after JSON — packages/model/src/run-work.test.ts › the record of a run`
  - `[test] The list follows refs, also with the branch and the agents gone — packages/model/src/runs.test.ts › the runs that the server names`
  - `[test] A finished run has the Finished card, with Open terminal while Claude asks, and nothing to send — packages/model/src/next-steps.test.ts › a finished run`
- **Depends on:** —
- **One-way door:** none
- **Model:** top

### E1: Check whether a session can end, end one, and tell the quit what each one does
- **Scope:** contract 5, and two new messages between the server and the desktop's main process. Nothing calls `end` yet.
  - **Public interface:** `createSessionCheck(deps).check(marker): Promise<{ state: 'free'; seq?: number } | { state: SessionWhy }>` in `sessions/session-check.ts`. Take the parts from the send gate and change no send rule. Declare `SessionWhy` there too: M1's one comes in the same wave, and K1 joins them.
  - **`end`** (server to main): `terminals.end(id, seq?)` resolves once the session's program and its whole tree ended. It rejects with `typed`, `no session`, or a `NoAnswer`. Main uses `roster.end(id)` (new): save the screen first, then the ender that quit uses, with the stop command of its start. The normal `exit` then closes the record. A second `end` of the same id joins the first. A quit meanwhile waits for it.
  - **`quit-ask`** (main to server): `relay.quitStates(): Promise<QuitState[] | undefined>`, with `QuitState = { id: string; label: string; state: 'works' | 'asks' | 'text' | 'waits' | 'done' | 'unknown' }` for each open session. `undefined` after 2 s, or with no server. `waits`: the session is free, but its run needs the user and isn't finished. `label` is `<repo> · <the run's name>`, or the session's name in no run. For a shared session, it is the run it touched last. The labels are cleaned as today.
- **Files owned:** in `packages/server/src/`: `sessions/session-check.ts` (new), `sessions/session-check.test.ts` (new), `sessions/send-gate.ts`, `sessions/send-gate.test.ts`, `sessions/send-path.ts`, `sessions/send-path.test.ts`, `sessions/terminal-channel.ts`, `sessions/terminal-channel.test.ts`, `start-server.ts`, `start-server.test.ts`; in `packages/desktop/src/terminal/`: `terminal-relay.ts`, `terminal-relay.test.ts`, `session-roster.ts`, `session-roster.test.ts`
- **Success criteria:**
  - `[test] Each row of contract 5, with background work and a session at a trust prompt; in doubt it is never free — packages/server/src/sessions/session-check.test.ts › can the session end`
  - `[test] A key after the check stops the end, no seq ends it in any case, and the rest of the sessions stay — packages/desktop/src/terminal/terminal-relay.test.ts › ends one session`
  - `[test] The end saves the screen, ends the whole tree once, and a quit waits for it — packages/desktop/src/terminal/session-roster.test.ts › end one session`
  - `[test] The answer to the quit has each open session with its run's name and state — packages/server/src/start-server.test.ts › tells the quit what each session does`
  - `[test] No answer in 2 s, or a bad one, gives no states — packages/desktop/src/terminal/terminal-relay.test.ts › asks the server before a quit`
- **Depends on:** —
- **One-way door:** none
- **Model:** top

### K1: The server decides which runs show, finishes them, and archives them
- **Scope:** contracts 2, 4, 6, 7, 8, and the server part of 12. It closes the queue entry of saved-runs K1 (a reused task name).
  - **Keeper:** takes a `RunWork` (`podWork` in `start-server.ts`) in place of its own reads of plans and agents. `sync` sets `saved` (live runs only), `refs`, and `archive`, and saves `finishedAt`. Set `refs` before you ask `isFinished`, which reads the turn through them.
  - **gh** is asked about the PR of each live run, also when its branch is gone. Otherwise a cleaned-up run never finishes.
  - **`runs/run-archive.ts`** does contract 4: the archive, the end of sessions, and the tries each 30 s. It stops with the server, before the store closes.
  - **A server that only reads** fills the same fields from the file and changes nothing.
  - **The store fails:** no `refs`, no `archive`, one log line with no name, and the Board still goes out.
  - **Action log:** `archive-run` with `<ref or kind> · <first 8 of the id>`, `archived` or `failed`, and `restore-run` in the same form, `restored` or `failed`. `archive-seen` writes no line.
  - Dismiss and Forget still work until U1 and C1 remove them.
- **Files owned:** in `packages/server/src/`: `runs/run-keeper.ts`, `runs/run-keeper.test.ts`, `runs/run-archive.ts` (new), `runs/run-archive.test.ts` (new), `runs/run-store.ts`, `runs/run-store.test.ts`, `runs/run-store-suite.ts`, `runs/sqlite/*`, `board/board-service.ts`, `board/board-service.test.ts`, `board/action-log.ts`, `board/action-log.test.ts`, `http/routes/archive-routes.ts` (new), `http/routes/archive-routes.test.ts` (new), `http/app.ts`, `http/app.test.ts`, `sessions/session-check.ts`, `start-server.ts`, `start-server.test.ts`; `packages/model/src/actions.ts`; `packages/web/src/screens/runs/log/action-log-view.ts`, `packages/web/src/screens/runs/log/action-log-view.test.ts`; `packages/desktop/test/real/real-session.test.ts`
- **Success criteria:**
  - `[test] The first start with the files of both earlier versions: every run and session that showed is live, a dismissed one is in the Archive, and a second start changes nothing — packages/server/src/board/board-service.test.ts › the first start with saved runs`
  - `[test] A merged run stays until its cleanup turn ended, then it is finished, with no port claim — packages/server/src/board/board-service.test.ts › a run finishes`
  - `[test] A reused name makes a new run; the finished and the archived one keep their name, start, and sessions — packages/server/src/runs/run-keeper.test.ts › an ended run takes no new work`
  - `[test] A tiny way of working with one agent and one PR goes from Start to the Archive, with no plan and no pod file — packages/server/src/runs/run-keeper.test.ts › a run that is not pod's`
  - `[test] A session ends only when it is free and all its runs are archived; one that works, asks, or may hold text stays open, is tried again, and is left alone after a new prompt — packages/server/src/runs/run-archive.test.ts › the end of a session`
  - `[test] Each row of contract 6, a repeat, and that an archive keeps the record, the hook file, and the screen — packages/server/src/http/routes/archive-routes.test.ts › archives a run`
  - `[test] A run archived by hand comes back with its id, name, start, and sessions, also after a restart; the tries to end its session stop; a finished one, one with a newer run, and one with nothing left are refused and unchanged — packages/server/src/runs/run-archive.test.ts › restores a run`
  - `[test] New and seen last over a restart, and a run archived by the user is never new — packages/server/src/runs/run-store-suite.ts › the end of a run`
  - `[test] A file from the version before opens with its runs, and still has version 1 — packages/server/src/runs/sqlite/sqlite-run-store.test.ts › adds the tables of the Archive`
  - `[test] In the real app, an archived run's fake claude and its child are gone, and its screen is still there after a restart — packages/desktop/test/real/real-session.test.ts › an archived run ends its session`
- **Depends on:** M1, E1
- **One-way door:** none
- **Model:** top

### A1: The Archive page, its link with the count, and the finished look
- **Scope:** contract 9, and the plan's Look: **3 B, Archive**, **Archive link**, and **Flow border**. Build on `Board.archive` with made-up data: K1 fills it in the same wave.
  - **Link:** `Archive` under the runs list, as a link, with the number of rows that are `isNew`. With none, only the word. With no `Board.archive` there is no link. The number is in the link's name for a screen reader.
  - **List:** all repos by local day (`Today`, `Yesterday`, then the date), newest first. A row has a sign, the name, the repo, what it was, and the PR or `Archived by you`. An empty Archive says so in one line.
  - **Seen:** the page posts `archive-seen` once for the new ids that it shows, also for those that come while it is open. The `new` tag stays until the user leaves the page. A failed post is tried again at the next visit, with no message.
  - **One run,** read-only: name, repo, what it was, when it started and ended, the PR link, what was left behind, the saved cards in the flow box, and the last terminal screen. A stack still lists its cards. Nothing opens a log or a terminal, and there is no Resume, rename, or menu item for the run, only **Restore** below.
  - **Restore** (contract 12): a button on the page of a run with `canRestore`, and on no other. It posts `restore-run`. While the request runs, a second press does nothing. After it, the run's own page opens, once the Board lists the run as live: until then the link of an archived run would lead back here. If the user went to another page meanwhile, the page stays there. A refusal shows in plain words under the button: a newer run is in the sidebar, it finished, or nothing is left to restore. A failed request says to try again.
  - **What is missing:** the page says so plainly when no steps or no screen were saved, or when the run isn't there. **Back to the Archive** goes back. A late answer for another run is dropped.
  - **Finished look:** the word `finished` with the green dot, a check as the sidebar sign, and the green flow border. Each reads `finishedAt`, from one place (`runs-view.ts`, `card-view.ts`, `sidebar-view.ts`), and `RunsScreen` uses it.
  - **`general-steps.test.ts`** also covers `screens/archive/`.
  - **`DESIGN.md`:** the Archive page, its link, and the finished sign.
- **Files owned:** in `packages/web/src/`: `screens/archive/ArchiveScreen.tsx` (new), `screens/archive/ArchivedRunPage.tsx` (new), `screens/archive/ArchiveLink.tsx` (new), `screens/archive/archive-view.ts` (new), `screens/archive/archive-client.ts` (new), `screens/archive/archive.test.ts` (new), `App.tsx`, `app.test.ts`, `selection.ts`, `selection.test.ts`; in `packages/web/src/screens/runs/`: `RunsScreen.tsx`, `runs-screen.test.ts`, `runs-view.ts`, `runs-view.test.ts`, `flow/card-view.ts`, `flow/card-view.test.ts`, `flow/tiny-flow.test.ts`, `list/sidebar-view.ts`, `list/StatusSign.tsx`, `list/runs-list.test.ts`; `test/general-steps.test.ts`, `packages/desktop/test/real/real-layout.test.ts`, `DESIGN.md`
- **Success criteria:**
  - `[test] Runs of two repos show by day, newest first, with the PR or that the user archived it — packages/web/src/screens/archive/archive.test.ts › the list by day`
  - `[test] The link counts the new runs; opening the page marks them seen once, and their tags stay until the user leaves — packages/web/src/screens/archive/archive.test.ts › new runs`
  - `[test] An archived run shows its steps, PR, and last screen with nothing to type in or send, and says what is missing — packages/web/src/screens/archive/archive.test.ts › one archived run`
  - `[test] Restore shows only for a run that can come back, posts once, opens the run when the Board has it, and says why it was refused — packages/web/src/screens/archive/archive.test.ts › restore`
  - `[test] Both hashes open, and the old link of an archived run leads to its page — packages/web/src/selection.test.ts › the Archive's hashes`
  - `[test] The one-agent flow ends finished, with the green border, and shows the same on the archived page — packages/web/src/screens/runs/flow/tiny-flow.test.ts › a flow that is not pod's`
  - `[test] A finished run says so in the sidebar and on its flow, and not by color alone — packages/web/src/screens/runs/list/runs-list.test.ts › a finished run`
  - `[manual] The list, one run, and the link with a count follow DESIGN.md and draft 3 B — the browser version with a made-up Board, in dark and light, at desktop width and 375 px`
- **Depends on:** M1
- **One-way door:** none
- **Model:** sonnet

### Q1: The quit box names working and waiting runs, and asks only when needed
- **Scope:** each quit, and **Restart now** of an update, asks the server first (`relay.quitStates()`), so the answer is fresh.
  - **No question** when every open session is `done`. The app then ends them and quits, with the same overlay and the same clean end as after a confirm.
  - **A question** when one is anything else, is missing in the answer, or no answer came in 2 s. The box lists only those, one line each: the name, and in a few words that Claude works, that it waits for you, that text may not be sent yet, or that the app can't tell. The limit of 10 lines and the default **Cancel** stay. With no answer, the lines use the last labels.
  - **Repeats:** a second quit while the app asks the server or the user does nothing. A session that starts meanwhile counts as unknown. After **Cancel**, the next quit asks the server again.
  - A Windows shutdown and a failed server ask nothing, as today. No name goes to the log.
- **Files owned:** in `packages/desktop/`: `src/quit/quit-sequence.ts`, `src/quit/quit-sequence.test.ts`, `src/quit/quit-main.ts`, `src/app/shell-main.ts`, `src/app/test-hooks-main.ts`, `src/app/test-hooks-main.test.ts`, `test/real/real-quit.test.ts`
- **Success criteria:**
  - `[test] All done asks nothing and still ends every session; one that works, asks, waits, has text, or is unknown is named, and the done ones are not — packages/desktop/src/quit/quit-sequence.test.ts › asks only when needed`
  - `[test] A late or missing answer asks about every session, and Cancel ends none — packages/desktop/src/quit/quit-sequence.test.ts › when the server says nothing`
  - `[test] In the real app, a quit with a working fake session shows its run's name, and one with a finished turn quits with no question and leaves no process — packages/desktop/test/real/real-quit.test.ts › the quit names the runs`
- **Depends on:** E1
- **One-way door:** none
- **Model:** top

### U1: Finished on the run page, Archive by hand, and a clear stop bar
- **Scope:** the page starts to move runs to the Archive.
  - **Finished card** (the plan's Look, **2 A**): its words from M1, **Start another** (the New session page for this repo), **Open PR** when there is one, and **Open terminal** while Claude asks. The page, the box, the tabs, and an open terminal don't move when a run finishes.
  - **Leaving the page** posts `archive-run` with `leave` for a finished run. Its page is the run in every view: the wave board, an engineer, and the file viewer count, and Settings, New session, the Archive, and any other run don't. A finished run whose page isn't open goes at once, also right after the app starts. A hidden window still has its page open. A reload on the run keeps it. A failed post is tried again after 30 s, one at a time for each run. `no run store` doesn't stop the tries: a short lock on the database gives that answer too (changed 2026-12-28, built in C1).
  - **Archive this run** in the ⋯ menu takes the place of **Forget this run**, for each live saved run. It isn't red: nothing is removed. One press archives, and the page goes to the next run in the sidebar, by the rule that Forget had.
  - **It asks first** when the server answers `session at work`. The dialog says why: Claude works, Claude asks something, text may not be sent yet, or the app can't tell. It says that the session ends and that nothing is deleted. The choices are **End the session and archive** and **Cancel**, with the focus on Cancel. If the user opened another run meanwhile, the page stays there. A second press while the first runs does nothing.
  - **Stop bar** (issue #289), three plain facts:
    1. **Which work:** the run's name and its kind, and that its Claude session stopped, with why and when.
    2. **Is it finished:** `Finished`, `Not finished yet` with what it still waits for, or for work with no PR, that only the user can say so.
    3. **What the buttons do:** **Resume** goes on with the same conversation. **Archive** moves this run out of the sidebar, and deletes nothing.
  - **Archive** takes the place of **Dismiss** there. The reasons why Resume can't start stay. A session in no saved run has no Archive. The bar in the side panel says the same.
  - **Message after Archive by hand** (human): after each Archive that the user pressed, in the menu, the stop bar, or the dialog, one short message says that the run moved to the Archive, with a link to `#archive/<id>`. A run that moves because the user left its page gives no message.
    - It names the run, takes no focus, and a screen reader hears it (`role="status"`). It doesn't move the page's content.
    - It stays about 8 s, and longer while the pointer or the focus is on it. A press on its link or its close button ends it. A second Archive replaces it. A failed Archive shows the error, never this message.
    - It is plain text in the look of `DESIGN.md`, with no new package.
  - Remove the Dismiss and Forget flows of the page.
  - **`DESIGN.md`:** the menu, the stop bar, the dialog, the Finished card, and every line that still names Dismiss or Forget.
- **Files owned:** in `packages/web/src/`: `App.tsx`, `app.test.ts`, `selection.ts`, `selection.test.ts`, `screens/runs/RunsScreen.tsx`, `screens/runs/runs-screen.test.ts`, `screens/runs/use-asked-session.ts`, `screens/runs/repo-actions/archive-flow.ts` (new), `screens/runs/repo-actions/archive-flow.test.ts` (new), `screens/runs/repo-actions/use-leave-run.ts` (new), `screens/runs/repo-actions/use-removal-confirm.ts`, `screens/runs/repo-actions/remove-flow.ts`, `screens/runs/repo-actions/remove-flow.test.ts`, `screens/runs/repo-actions/forget-flow.ts` (deleted), `screens/runs/repo-actions/forget-flow.test.ts` (deleted), `screens/runs/repo-actions/AutoContinueSwitch.tsx`, `screens/runs/sessions/dismiss-flow.ts` (deleted), `screens/runs/sessions/dismiss-flow.test.ts` (deleted), `screens/runs/sessions/resume-session-flow.ts`, `screens/runs/sessions/resume-session-flow.test.ts`, `screens/runs/terminal/*`, `screens/runs/header/HeaderMenu.tsx`, `screens/runs/header/header-menu.test.ts`, `screens/runs/flow/NextStepCard.tsx`, `screens/runs/flow/next-step.ts`, `screens/runs/flow/next-step.test.ts`, `screens/runs/run-state-agreement.test.ts`; in `packages/desktop/test/real/`: `real-session.test.ts`, `real-resume.test.ts`, `real-terminal-tab.test.ts`; `DESIGN.md`
- **Success criteria:**
  - `[test] A finished run stays on its open page in every view, moves when the user leaves, and moves at once when its page isn't open; a failed post is tried again — packages/web/src/app.test.ts › a finished run leaves with its page`
  - `[test] Archive goes through at once when nothing is at work; else it asks with the reason, Cancel changes nothing, and a confirm ends the session — packages/web/src/screens/runs/repo-actions/archive-flow.test.ts › archive by hand`
  - `[test] After Archive by hand a message links to the run in the Archive; a leave and a failure give none, and a second one replaces it — packages/web/src/screens/runs/repo-actions/archive-flow.test.ts › the message after archive`
  - `[test] In the real app, a run archived by hand is restored from the Archive with its name, comes back stopped, and Resume goes on with the same conversation — packages/desktop/test/real/real-resume.test.ts › a restored run`
  - `[test] The stop bar names the run, and says finished, not finished, or that the user decides; a session in no run has no Archive — packages/web/src/screens/runs/terminal/terminal-tab.test.ts › the stop bar`
  - `[test] The Finished card starts another, opens the PR, and opens the terminal while Claude asks — packages/web/src/screens/runs/flow/next-step.test.ts › a finished run`
  - `[test] In the real app with a fake claude and gh, a task goes from Start to a merged PR, Finished, and the Archive when the user leaves; after a restart it opens there with its steps, PR, and screen — packages/desktop/test/real/real-session.test.ts › a task from Start to the Archive`
  - `[test] In the real app, half-typed text keeps the session open after the run moved, and Archive by hand asks — packages/desktop/test/real/real-terminal-tab.test.ts › text that is not sent`
  - `[manual] A person who didn't build it can say from the stop bar which work it was, whether it is finished, and what Archive does; the card and the dialog follow DESIGN.md — OpenAFlow Dev or the browser version, in dark and light, at desktop width and 375 px`
- **Depends on:** K1, A1
- **One-way door:** none
- **Model:** top

### C1: Remove the old end rules, Forget, and Dismiss
- **Scope:** only removals and what follows from them.
  - **Old end rules:** the claim rule, the 7 days, `staysUnclaimed`, `isClosingOut`, and the "branch gone" and "`continue` ended" rules that took a run off the list. Contract 3 keeps its own use of the last two. With no `refs`, the model lists what is found (contract 2).
  - **A live run with no plan** shows also when no record of its session is left: nothing removes one any more.
  - **`forget-run` and `dismiss-session`:** the routes, `forgetCheck`, and the store's `remove` where only Dismiss used it. Resume still removes the old record. Old lines of both kinds in the action log still show.
  - A port claim still adds its repo to the sidebar, and still gives the port number.
  - **The tries of a finished run** (U1's `use-leave-run.ts`): go on each 30 s after `no run store` too. Today, one short lock on the database keeps a finished run in the sidebar until the page reloads.
  - **A run's name in a sentence** has quotes: in the title of the Archive dialog, and in the message after Archive. Today a name such as `Why is the build slow` reads as part of the sentence.
  - **Words that still name Forget or Dismiss** in comments, test titles, and helpers go too.
  - Replace each test of an old rule with one of the new rule, or delete it when a new test covers it. Report each deleted test and why.
- **Files owned:** in `packages/model/`: `src/unclaimed-runs.ts`, `src/unclaimed-runs.test.ts`, `src/pipeline.ts`, `src/pipeline.test.ts`, `src/fix-runs.ts`, `src/fix-runs.test.ts`, `src/runs.ts`, `src/runs.test.ts`, `src/hosted.ts`, `src/hosted.test.ts`, `src/replies.ts`, `src/replies.test.ts`, `src/run-work.ts`, `src/run-work.test.ts`, `src/waiting-prs.ts`, `src/waiting-prs.test.ts`, `src/autopilot.test.ts`, `src/dispatch.test.ts`, `src/run-model.test.ts`, `src/next-steps.test.ts`, `src/run-cards.test.ts`, `src/send.test.ts`, `src/forget.ts` (deleted), `src/forget.test.ts` (deleted), `src/actions.ts`, `src/index.ts`, `test/fixtures.test.ts`, `test/continued.test.ts`; in `packages/server/`: `src/http/routes/forget-run-routes.ts` (deleted), `src/http/routes/forget-run-routes.test.ts` (deleted), `src/http/routes/session-routes.ts`, `src/http/routes/session-routes.test.ts`, `src/sessions/session-store.ts`, `src/sessions/session-store.test.ts`, `src/board/board-service.ts`, `src/board/board-service.test.ts`, `src/board/action-log.test.ts`, `src/start-server.ts`, `src/start-server.test.ts`, `test/repo-id-clash.test.ts`; `packages/desktop/src/tray/attention.test.ts`; in `packages/web/src/screens/runs/`: `run-state-agreement.test.ts`, `runs-screen.test.ts`, `header/elsewhere.test.ts`, `list/runs-list.test.ts`, `log/log-tab.test.ts`, `log/action-log-view.test.ts`, `flow/plan-view.test.ts`, `flow/next-step.test.ts`, `repo-actions/use-leave-run.ts`, `repo-actions/add-repo.ts`, `repo-actions/archive-flow.ts`, `repo-actions/archive-flow.test.ts` and the component that shows the message; `packages/web/src/app.test.ts`, `packages/web/src/components/dialog-reload.test.ts`, `packages/web/src/components/AlertMessage.tsx`; `packages/server/src/runs/run-keeper.ts`, `packages/server/src/http/routes/rename-run-routes.test.ts`; `packages/desktop/test/real/real-session.test.ts`
- **Success criteria:**
  - `[test] A port claim that comes or goes changes no run in the list, and a run 8 days after its merge with no cleanup still shows — packages/model/src/runs.test.ts › the runs that the server names`
  - `[test] With a store that fails, the Board still lists each app run that isn't cleaned up — packages/server/src/board/board-service.test.ts › a broken run store hides nothing`
  - `[test] A saved run with no plan stays when its session's record is gone — packages/model/src/runs.test.ts › saved runs in the list`
  - `[test] After `no run store`, a finished run is tried again, and moves once the store answers — packages/web/src/app.test.ts › a finished run leaves with its page`
  - `[test] Old forget and dismiss lines still read in the action log — packages/server/src/board/action-log.test.ts › old entries`
- **Depends on:** U1
- **One-way door:** none
- **Model:** top

## Notes for the orchestrator

- **Why no one-way door:** the database only gets new tables (contract 8). Ending a session deletes no conversation: Claude keeps its transcript, and `claude --resume` opens it. If an engineer finds that contract 8 can't hold, stop and ask the human.
- **Defaults taken here** (file them as one `PENDING` for the human):
  1. A confirmed Archive of a working run ends its session. Otherwise the run would come back a moment later.
  2. A session that can't end safely stays open on its repo's page. The app tries again each 30 s, until you type a prompt there.
  3. An open PR from staging to main keeps a run from being finished.
  4. An archived run opens no agent logs, only its steps, PR, and last screen. Only a run that the user archived by hand can come back (contract 12). A new session on the same plan makes a new run.
  5. The quit box also names a run that waits for you while Claude rests, such as for a merge.
  6. A finished run moves only while the app's page is loaded, also in a hidden window.
  7. After the update, a run that merged before can move to the Archive and raise the count once.
- **Queue:** K1 resolves the entry of saved-runs K1 (a reused name). After C1, the 2026-12-26 F1 entry (a hidden run's leftover claim and Forget) is obsolete. The entry on notes of a cleaned-up plan is only partly covered: a finished run says how many notes are open. No `BLOCKED` is pending.
- **Remind the human** to try the stop bar when U1 is merged (Resume and Archive). They asked for this check.
- **Wave check:** all of `pnpm test` and `pnpm test:electron` in each wave, and the packaged `real-session` after wave 2. Don't run `agent-browser` beside Electron tests. Windows is unproved until CI runs on `main`: say so in the final PR, above all for the end of one session.
- **No look slice (`L1`):** the plan adds no color, font, or control.
- **Docs at the sprint's end:** `saved-runs.md`, `runs-and-pipeline.md`, `hosted-sessions.md`, `live-steps.md`, `actions.md`, `server.md`, `desktop.md`, `automatic-input.md` (nothing types more, but the check is shared), `features.md`, `codebase-structure.md` (the smoke recipe's Forget and Dismiss steps), and the known issue `leftover-run-cannot-be-removed`.

## Sprint summary

- **Synced with merge-target:** up to date
- **Slices shipped:** M1, E1, K1, A1, Q1, U1, C1. The human added **Restore** and the message after **Archive** during wave 1.
- **Queue entries:** resolved 3 (a reused task name, the claim of a hidden run, the short database lock), deferred 14: the defaults of the sprint, of M1, E1, K1, A1, Q1, U1, and C1, and of **Restore**; the Terminal tab under the window's edge; the limit on file watchers; a leftover port claim; a session list that can't be read at the first start; a key typed just after Quit.
- **Slice log:**
  - M1: top · not checked a real merge · test-first yes · runtime the built server and its real Board · 3 NOTEs · time lost none (no PowerShell on this machine)
  - E1: top · not checked Windows, real `claude` · test-first yes · runtime the real app with a fake `claude` · 2 NOTEs · time lost none
  - K1: top · not checked a finish in the real app, Windows · test-first partly, by red check · runtime the real app, Archive and **Restore** over a restart · 4 NOTEs · time lost none (the scratch folder went away near the end)
  - A1: sonnet · not checked the real server, Windows · test-first yes · runtime the built page on a made-up server · 3 NOTEs · time lost 2 min (a missing workflow build, jsdom clicks)
  - Q1: top · not checked **Restart now** in the real app, Windows · test-first yes · runtime the real app with four sessions · 2 NOTEs · time lost none
  - U1: top · not checked Windows, a screen reader · test-first partly, by red check · runtime the real app, from Start to the Archive · 3 NOTEs · time lost none
  - C1: top · not checked an update with real files, Windows · test-first yes · runtime the built server and page · 3 NOTEs · time lost none
  - Wave 2 fix: top · a lost focus in the app, and two causes of a flaky real test · time lost 10 min (a first wrong cause)
  - No agent stalled. The user's logout stopped the run once, between the merge of wave 2's slices and their check. Nothing was lost.
- **Checks:** each wave ran lint, types, all unit tests, the build, and all real desktop tests in four groups. Wave 2 also ran the packaged `real-session`.
- **Agent context at hand-back:** about 3.1 million tokens over the planner and eight engineers — *each agent's final context size, not tokens billed*
