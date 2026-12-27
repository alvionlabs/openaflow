# Sprint: Saved runs

_From plan: .openaflow/workflows/claude-pod/state/plans/real-runs.md · Slug: saved-runs · Status: archived · Generated: 2026-12-27_

## Status board

| Wave | Slice | Title | Branch | PR | Status | Depends on |
|------|-------|-------|--------|----|--------|------------|
| 1 | S1 | Run store on SQLite, proved on each system and Node version | saved-runs-S1 | https://github.com/alvionlabs/openaflow/pull/311 | done | — |
| 2 | M1 | Model: a saved run in the runs list, with its name, hash, sessions, and card | saved-runs-M1 | https://github.com/alvionlabs/openaflow/pull/314 | done | S1 |
| 2 | K1 | Run keeper: make, name, and join runs, and take over the runs of today | saved-runs-K1 | https://github.com/alvionlabs/openaflow/pull/314 | done | S1 |
| 3 | U1 | The page opens on the new run, and the sidebar lists saved runs | saved-runs-U1 | https://github.com/alvionlabs/openaflow/pull/314 | done | M1, K1 |
| 3 | R1 | Rename a run | saved-runs-R1 | https://github.com/alvionlabs/openaflow/pull/314 | done | M1, K1 |

## Gate after wave 1 (orchestrator)

Wave 2 starts only when SQLite is proved. If any line fails, stop and ask the human.

| What | Where it can be proved |
|---|---|
| Linux, each Node version, Electron, and the packaged app | This machine, in S1 |
| Windows with Node 22 | Only the `unit` job of a PR into `main`, or a Windows machine |
| Windows in Electron and in the packaged app | Only the `e2e` jobs of a push to `main`, or a Windows machine |

S1 puts its checks in files that CI already runs, so `pod-ci.yml` doesn't change. No engineer opens a PR to get CI. **The human chose (2026-12-27):** wave 1 goes to `main` as its own reviewed PR, which the human merges. Wave 2 starts when the push run on `main` is green, and the plan branch is synced with it.

## Shared contract

**1. Types** (S1, in `packages/model/src/board.ts`)

```ts
export type SavedRun = {
  id: string                    // UUID v4
  kind: 'talk' | 'work'         // 'talk': Just talk, until it gets a ref
  name?: string                 // missing: the page shows today's name
  nameFrom?: 'text' | 'claude' | 'user'
  startedAt: number
  ref?: string                  // the plan slug, or the one-off run's `task-<slug>` / `fix-<slug>`
  sessions: string[]            // session markers, in the order they joined the run
  was?: string[]                // ids of runs that were folded into this one
}
// BoardRepo: saved?: SavedRun[]        missing: none, or the server has no store
// Board: runStore?: { state: 'replaced'; file: string } | { state: 'unavailable' }
// RunSummary (runs.ts, M1): id?: string; name?: string; nameFrom?: SavedRun['nameFrom']; was?: string[]
// NewSessionResult (actions.ts): run?: string
// RenameRunResult (actions.ts): { outcome: 'renamed'; name: string }
```

**2. The store** (S1)

- **A provider pattern** (human, 2026-12-27), so another database can take SQLite's place. `runs/run-store.ts` holds the `RunStore` interface and `openRunStore`, the one place that picks the provider. `runs/sqlite/` holds the SQLite provider: the only folder with SQL, the schema, the migrations, `runs.db`, or `node:sqlite`. Nothing outside it but `openRunStore` imports it, and lint checks that.
- **The interface has no SQL and no SQLite word.** Every call that reads or writes returns a promise, because another database can be slow or remote. Changes are plain data, so any database can apply them:

```ts
type RunStore = {
  list(): Promise<StoredRun[]>                  // oldest first
  apply(changes: RunChange[]): Promise<void>    // all of them or none, in order
  imported(): Promise<boolean>
  status(): RunStoreStatus                      // 'ok' | replaced | unavailable
  close(): Promise<void>
}
// RunChange: a union of add, set fields, link, relink, fold, remove, and mark imported
```

- **One writer:** the keeper (K1) runs its changes one after another, so a read and the `apply` after it never mix with another change.
- **One shared test suite** (`runs/run-store-suite.ts`) checks what every provider must do. The SQLite provider runs it. A new provider is done when it passes the suite.
- **Only one provider now.** No setting picks it, and nothing moves data between databases.

The rest of this item is the SQLite provider:

- One file, `<config dir>/runs.db`, mode `0600` from its creation. Tables for runs and their sessions only. A stored run also has its repo path, its last `state`, and `fromStart`. The schema version is in `user_version`, with a list of migrations, because the next sprints add to it.
- **Who writes:** only a server with a terminal channel, as with `sessions.json`. Any other server opens the file read-only, never creates it, and reads it again at each Board.
- **Text leaves no trace:** `secure_delete` is on and the journal mode is `DELETE`, so a replaced name isn't left in the file or beside it.
- **Each change** is one transaction: all of it or nothing.
- **Damaged** (not a database, or its check fails): one server at a time handles it, and it checks the file again first, because another server may have replaced it. Close it, rename it to `runs.db.damaged-<time>`, and start a new one. `runStore` is `replaced`, with the kept file's name, until the app restarts.
- **Can't be used, but not damaged** (locked, no permission, disk full, a newer schema version, or a Node with no `node:sqlite`): leave the file as it is. `runStore` is `unavailable`. The server starts, sessions start, and the runs list works as today. A write that fails later does the same.
- The store closes when the server stops, and when a start fails. Windows can't delete or rename an open file.

**3. Which run a session belongs to** (K1)

- **Start** makes a run with the session's record, before the terminal is asked. A refused start makes none. A start that fails deletes its run, also when the failure comes late. A start with no answer (`504`) keeps it.
- **Resume** gives the new marker the place of the old one, in every run that had it. A failed Resume changes nothing.
- **At each Board,** for each run that today's rules list (`isRun`, `listedFixRuns`) and that no saved run has as its `ref`:
  1. A run with no `ref` that holds one of its sessions takes the `ref`. With several such listed runs, the one named or touched first takes it.
  2. Else a new run is made with that `ref` and those sessions. So a second task in one session is a second run, and both have the session.
- **A later session on the same plan joins it:** when a run with no `ref` has a session that named or touched a listed run which another saved run holds, the session joins that run. The empty run is folded into it: it is kept in the store, never listed, and its id goes in `was`.
- `startedAt` of a run made by step 2 is the earliest start of the run's own agents or the time a session named it, else now.
- **First start after the update** (once per database file, so also after a damaged one): each run listed now gets a record by step 2. So does each session that joins no run and is open, or is the one its repo's page shows. Nothing else is imported.

**4. Which saved runs show** (M1). The end rules of today stay until sprint `run-end`.

- With a `ref`: while today's rules list that run, and never twice.
- With no `ref`: while the repo has a session record of it, also in a repo whose docs can't be read.
- A session that joins no listed run and is in no run without a `ref` stays on its repo's page, as today.
- No `saved` at all: the list is exactly today's.

**5. Name**

- **Start** saves the first line of the user's text, cut at a word to 120 characters with `…`. The rest is never stored. No text: no name.
- **Claude's title:** the first `{"type":"ai-title","aiTitle":"…"}` line of the transcript of the run's first session replaces it, once, for a run made by Start. A later title changes nothing. An empty or odd one is ignored. None ever comes: the name stays.
- **The user's name** always wins, also over a title that arrives later.
- **A name from the user's text looks temporary** (human, #289): while `nameFrom` is `text`, the name shows in a quieter color, in the sidebar and in the run header's title. Claude's title or a rename brings the normal color. If no title ever comes, it stays quieter. A name from today's rules has the normal color.
- **No name:** today's name (`runName`), or the kind of work for a run with no `ref` (`Just talk`, `Plan session`).
- The name goes to the Board, the page, and the toasts. It never goes to a log or to `actions.jsonl`.

**6. Hash.** A run with a `ref` keeps `#/<repoId>/<ref>`. One with none is `#/<repoId>/run/<id>`. That form always opens the run, also after it got a `ref` or was folded into another (`was`), and the page then puts the `ref` form in the URL. Only a UUID after `run/` counts, so a plan named `run` still works.

**7. Rename route** (R1). `POST /api/actions/rename-run` with `{ repoId, id, name }` → `200 { outcome: 'renamed', name }`. The name is trimmed. `400 bad request`: a wrong shape, empty, over 120 characters, or with a control character. `404 not a run`. `409 no run store`: this server can't write one. It writes no action log line.

**8. Tests.** AGENTS.md limits them: extend a test before you add one, and pin no wording or styling. Use temp folders and a fake `claude` only. Electron tests run with `pnpm build`, then `pnpm test:electron <name>`, on a hidden screen. After wave 2 the page doesn't know saved runs yet, so tests that open a session's page can fail until wave 3.

## Per-slice detail

### S1: Run store on SQLite, proved on each system and Node version
- **Scope:** contract 1 (all types but `RunSummary`) and 2. `start-server.ts` opens the store and closes it. Nothing reads or fills it yet.
  - **Public interface:** `openRunStore({ configDir, writable, log })`, which gives a `RunStore` (contract 2).
  - **Load `node:sqlite` when the store opens,** not at import, so a Node without it still starts the server.
  - **Prove it:** run `run-store.test.ts` with Node 22.13.0, the newest 22, 24, and 26, from scratch folders. Run `real-session` unpackaged and on a `pnpm package --test-hooks` build. Report each version and result, and say that Windows is unproved.
  - **`engines`:** `node:sqlite` needs a flag before Node 22.13 and in 23.0 to 23.3. Check this, then change `>=22` to `^22.13.0 || >=23.4.0` in `package.json` and `docs/development.md`.
  - **Lint:** `runs/` is a new domain folder. It gets the same import bans as the others, and the ban of contract 2 on `runs/sqlite/` and `node:sqlite`.
  - If SQLite fails anywhere, stop and report. Don't build a way around it.
- **Files owned:** in `packages/server/src/`: `runs/run-store.ts` (new), `runs/run-store.test.ts` (new), `runs/run-store-suite.ts` (new), `runs/sqlite/*` (new), `start-server.ts`, `start-server.test.ts`; `packages/model/src/board.ts`, `packages/model/src/actions.ts`; `packages/desktop/test/real/real-session.test.ts`, `packages/server/test/bundle-app.test.ts`, `.oxlintrc.json`, `test/oxlint-bans.test.ts`, `package.json`, `docs/development.md`
- **Success criteria:**
  - `[test] Runs and their sessions are there after the file is closed and opened again, and a change that fails halfway leaves nothing — packages/server/src/runs/run-store.test.ts › keeps runs`
  - `[test] A replaced name is nowhere in the bytes of the config folder — packages/server/src/runs/run-store.test.ts › a replaced name is gone`
  - `[test] A damaged file is kept aside and a new store works; a file with a newer version is not touched, and the store says unavailable — packages/server/src/runs/run-store.test.ts › a file it can't use`
  - `[test] A read-only store creates no file, writes nothing, and sees another server's change — packages/server/src/runs/run-store.test.ts › read-only`
  - `[test] The server starts and serves the Board when the store can't open — packages/server/src/start-server.test.ts › starts without a run store`
  - `[test] The real app, unpackaged and packaged, makes a runs.db that opens after the quit — packages/desktop/test/real/real-session.test.ts › a new session through the product path`
- **Depends on:** —
- **One-way door:** none
- **Model:** top

### M1: Model: a saved run in the runs list, with its name, hash, sessions, and card
- **Scope:** contract 4, 5 (which name shows), and 6 (build and parse). Pure code.
  - **`listRuns` and `listRows`:** each row of a saved run has `id` and, when saved, `name`, `nameFrom`, and `was`. A run with no `ref` is a row with an `id` and no `plan`. A row with neither is the repo's own page. Check each place in the model that reads "no plan" as "the repo's page".
  - **State of a run with no `ref`:** its shown session's, by today's `sessionView`. Move `sessionState`'s rule and `sessionName` from web to the model, and keep web's exports. A run with no `ref` sorts by its start.
  - **`runSessions(repo, run, now)`** (new): the sessions of any row. `rowSessions(repo, undefined, now)` leaves out those of a run with no `ref`. A session still counts for one run's state only: the one it touched last.
  - **`terminalSession(repo, run, now, asked?)`** (new): the session the run's Terminal tab shows. When a run has no session of its own, it is the newest one it shares with another run. It never changes the run's state.
  - **Next step card of a run with no `ref`:** the waiting card and the running card, as a repo's page has today. An ended session says that it has ended, and points to Resume in the Terminal tab, or says that Resume can't start it. No notes for the whole repo, no **New session** card, no toast.
  - **Run header (`plan-view.ts`):** the title is the run's name. The small line adds the plan's own title when it differs from the name. "Started" is the earlier of the saved start and today's. `RunHeader` gets `rename?: { repoId: string; id: string; name: string }` for each saved run, and `quiet?: true` while the title is the user's text (contract 5).
  - The join must still never read a run's turn (`run-turn.ts`).
- **Files owned:** in `packages/model/src/`: `runs.ts`, `runs.test.ts`, `hosted.ts`, `hosted.test.ts`, `run-name.ts`, `run-name.test.ts`, `run-hash.ts`, `run-hash.test.ts`, `next-steps.ts`, `next-steps.test.ts`; `packages/web/src/screens/runs/flow/plan-view.ts`, `packages/web/src/screens/runs/flow/plan-view.test.ts`
- **Success criteria:**
  - `[test] A saved run with no plan is its own row beside the repo's page; one with a plan is listed once; with nothing saved, the list is today's — packages/model/src/runs.test.ts › saved runs in the list`
  - `[test] A saved run whose plan today's rules no longer list doesn't show, and its open session goes back to the repo's page — packages/model/src/runs.test.ts › saved runs in the list`
  - `[test] Two runs share one session: only the one it touched last reads its state, and both show its terminal — packages/model/src/hosted.test.ts › a session in two runs`
  - `[test] The saved name wins over the plan's and the PR's title, and a run with no name keeps today's — packages/model/src/run-name.test.ts › a saved name`
  - `[test] Both hash forms go there and back, and a plan named run still opens — packages/model/src/run-hash.test.ts › every hash form parses`
  - `[test] The card of a run with no plan, for a session that runs, waits, or ended, holds none of the repo's notes — packages/model/src/next-steps.test.ts › a run with no plan yet`
  - `[test] The plan's title is on the small line once the run has another name — packages/web/src/screens/runs/flow/plan-view.test.ts › the header of a saved run`
- **Depends on:** S1
- **One-way door:** none
- **Model:** top

### K1: Run keeper: make, name, and join runs, and take over the runs of today
- **Scope:** contract 3 and 5 (which name is saved).
  - **Keeper** (`runs/run-keeper.ts`): `started`, `startFailed`, `resumed`, `sync(repos, now)`, and `rename(id, name)`. R1 calls `rename`: `false` for a run it doesn't know. A repo is matched as sessions are (`sameRepoPath`).
  - **Board:** `build()` calls `sync` once the repos are read. `sync` fills `repo.saved` in that same Board, so no second rebuild is needed. If it throws, log one line with no name in it, and send today's Board. A server that only reads fills `saved` and changes nothing.
  - **State:** the last state of each listed run is saved, only when it changed.
  - **Routes:** `new-session` answers `run`, or leaves it out with no store. Dismiss stays as it is: the session's record goes, and the saved run stays in the store.
  - **Title reader** (`sessions/session-title.ts`): reads on from where it stopped, never the whole file again, and stops at the first title or after 8 MB. A missing file or a half-written line: try again at the next Board. The format isn't documented, so nothing may depend on it.
  - `sessions/` never imports `board/` or `runs/`.
- **Files owned:** in `packages/server/src/`: `runs/run-keeper.ts` (new), `runs/run-keeper.test.ts` (new), `runs/run-store.ts`, `runs/run-store.test.ts`, `runs/run-store-suite.ts`, `runs/sqlite/*`, `sessions/session-title.ts` (new), `sessions/session-title.test.ts` (new), `sessions/session-store.ts`, `sessions/session-store.test.ts`, `board/board-service.ts`, `board/board-service.test.ts`, `http/routes/session-routes.ts`, `http/routes/session-routes.test.ts`, `start-server.ts`, `start-server.test.ts`
- **Success criteria:**
  - `[test] A start makes one run with its name before the terminal answers; a failed start leaves none, also when the failure comes late — packages/server/src/http/routes/session-routes.test.ts › a start makes a run`
  - `[test] Resume keeps the session in all its runs — packages/server/src/http/routes/session-routes.test.ts › resume keeps the run`
  - `[test] The run takes the plan or task its session makes; a second task gets a second run with the same session — packages/server/src/runs/run-keeper.test.ts › a session with two runs`
  - `[test] A new session on a saved plan joins it, and the id of the run it started as still leads there — packages/server/src/runs/run-keeper.test.ts › a later session joins`
  - `[test] First start with the files of the version before: each run and session that showed still shows, with a record, and a second start adds none — packages/server/src/board/board-service.test.ts › the first start with saved runs`
  - `[test] Claude's first title replaces the text once; a second title, and one after the user's rename, change nothing — packages/server/src/runs/run-keeper.test.ts › the name of a run`
  - `[test] The title is found when its line is written in two parts, and odd lines are ignored — packages/server/src/sessions/session-title.test.ts › reads the title`
  - `[test] The user's text is in no log, and only its first line, cut to 120 characters, is on the Board — packages/server/src/http/routes/session-routes.test.ts › a start makes a run`
  - `[test] When the keeper throws, the Board is today's — packages/server/src/board/board-service.test.ts › a broken run store hides nothing`
- **Depends on:** S1
- **One-way door:** none
- **Model:** top

### U1: The page opens on the new run, and the sidebar lists saved runs
- **Scope:** contract 4, 5, and 6 on the page.
  - **After Start:** when the answer names a `run` and the Board lists it, the page goes to that run and opens its Terminal tab with the focus in it. It no longer goes to the repo's page. An answer with no `run` does what it does today. A failed start stays on the New session page with its text.
  - **The page never jumps:** when a run gets its plan, or is folded into another one, the page stays on it. The terminal is not drawn again and keeps its focus, and the open tab stays. So parts are keyed by the run's `id` when it has one, not by its hash.
  - **Page of a run with no plan yet:** name, small line, status, Next step card, and the Waiting, Log, and Terminal tabs. No flow box and no Auto-continue: the flow of such a run is sprint `run-steps`.
  - **Terminal tab:** shows `terminalSession` (M1).
  - **Sidebar:** each listed run by its saved name, with the runs that have no plan yet in the same list and order. The repo's page keeps the whole repo's notes, and only a session that is in no saved run.
  - **A name from the user's text** shows in `text-muted-foreground` in the sidebar (contract 5). It also does in the selected row and when the run needs you, where the name stays bold. R1 does the same for the title. Add this rule to `DESIGN.md`.
  - **Notices:** `runStore` gives one line above the page. `replaced` says that the saved runs couldn't be read, that a new list was started, and where the old file is. `unavailable` says that runs aren't saved now.
  - **`DESIGN.md`:** the names **Run page** and **Repo page**, what the title and the small line hold, and the rename rule of R1: a double-click on the title, or the pencil button beside it, opens the name in place.
- **Files owned:** in `packages/web/src/`: `App.tsx`, `selection.ts`, `selection.test.ts`; in `packages/web/src/screens/runs/`: `RunsScreen.tsx`, `runs-screen.test.ts`, `runs-view.ts`, `runs-view.test.ts`, `run-state-agreement.test.ts`, `use-open-tab.ts`, `use-asked-session.ts`, `tab-memory.ts`, `tab-memory.test.ts`, `list/*`, `sessions/*`, `terminal/*`, `flow/NextStepCard.tsx`, `flow/next-step.ts`, `flow/next-step.test.ts`, `repo-actions/*`; in `packages/desktop/test/real/`: `real-session.test.ts`, `real-terminal-tab.test.ts`, `real-resume.test.ts`, `real-layout.test.ts`; `DESIGN.md`
- **Success criteria:**
  - `[test] A start goes to its run once the Board lists it, and to the repo's page when no run was saved — packages/web/src/screens/runs/sessions/new-session-flow.test.ts › where a start goes`
  - `[test] The run/<id> hash opens the run before it has a plan, after it got one, and after it was folded into another — packages/web/src/selection.test.ts › a saved run's hash`
  - `[test] When the run gets its plan, the same terminal element stays on the page — packages/web/src/screens/runs/runs-screen.test.ts › the page stays when the run gets its plan`
  - `[test] The sidebar lists a run with no plan by its name, beside the plan runs, and the repo's page doesn't repeat its session — packages/web/src/screens/runs/list/runs-list.test.ts › saved runs in the sidebar`
  - `[test] A run named by the user's text is marked as temporary, until Claude's title or a rename replaces it — packages/web/src/screens/runs/list/runs-list.test.ts › saved runs in the sidebar`
  - `[test] A replaced store and an unavailable one each show their notice — packages/web/src/screens/runs/runs-view.test.ts › the run store's notices`
  - `[test] In the real app, a run started on the page opens at once by its name, and is still listed by it after an app restart — packages/desktop/test/real/real-session.test.ts › a started run survives a restart`
  - `[manual] The page of a new run, the sidebar with long names, and both notices read well and follow DESIGN.md — run the browser version with a runs.db in a temp config folder, in dark and light, at desktop width and 375 px`
- **Depends on:** M1, K1
- **One-way door:** none
- **Model:** top

### R1: Rename a run
- **Scope:** contract 7, and the edit in the run header.
  - A double-click on the title turns it into a field with the name selected. A small pencil button beside the title does the same, for the keyboard and for touch. It shows on hover, on focus, and on a touch screen. Only a header with `rename` has them.
  - Enter or leaving the field saves. Escape cancels. An empty or unchanged name closes the field and sends nothing. The field takes 120 characters at most, and Enter while a text is still being composed doesn't save.
  - A title with `quiet` shows in `text-muted-foreground` (contract 5). A saved rename brings the normal color at once.
  - The new name shows at once. A refused save puts the old name back, with a short message under the title (DESIGN.md, **Forms and errors**). While a save runs, a second edit can't open. An answer that comes after the user opened another run shows nothing there.
  - After the field closes by key, the focus is on the pencil button. The title still takes focus from script (`titleRef`).
  - Don't edit `DESIGN.md` or `RunsScreen.tsx`: U1 owns them. The header's own data brings all that this needs.
- **Files owned:** in `packages/server/src/`: `http/routes/rename-run-routes.ts` (new), `http/routes/rename-run-routes.test.ts` (new), `start-server.ts`; in `packages/web/src/screens/runs/header/`: `RunHeader.tsx`, `RunTitle.tsx` (new), `rename-flow.ts` (new), `run-header.test.ts`
- **Success criteria:**
  - `[test] A rename is saved and is on the next Board; a bad name, an unknown run, and a server with no store are each refused and change nothing — packages/server/src/http/routes/rename-run-routes.test.ts › renames a run`
  - `[test] A double-click and the pencil button each open the field; Enter sends the name once, and Escape or an empty name sends nothing — packages/web/src/screens/runs/header/run-header.test.ts › renaming the run`
  - `[test] A refused rename shows the old name and says so — packages/web/src/screens/runs/header/run-header.test.ts › renaming the run`
  - `[manual] The field sits where the title was, and nothing around it moves — run the browser version, in dark and light, at desktop width and 375 px, with a long name`
- **Depends on:** M1, K1
- **One-way door:** none
- **Model:** sonnet

## Notes from M1 for wave 3

- **"No plan" no longer means the repo's page.** Use `isRepoRow(run)`, or compare `id` too. These places still read it the old way: `selection.ts` 90, 95, 96 (`key.id` must match `run.id` or `run.was`); `list/sidebar-view.ts` 81, 83; `RunsScreen.tsx` 139; `terminal/terminal-tab.ts` 102 (it rebuilds the hash without `id`); `sessions/new-session-flow.ts` 311 (`cannotStart` takes the first row, which can now be a saved run: pick the repo's row).
- **Sessions:** replace `rowSessions(repo, run.plan, now)` with `runSessions` or `terminalSession` in `RunsScreen.tsx` and `flow/NextStepCard.tsx`. `terminalSession` is for the Terminal tab only, never for state. `sidebar-view.ts` still has its own copy of `sessionState`: re-export the model's.
- **From K1:** with a store that fails, New session answers `200` with no `run`. `rename(id, name)` answers `false` for an unknown run, and rejects when the store can't write, also on a read-only server: map that to `409 no run store`. It doesn't trim or check the name. The keeper is `runs` in `start-server.ts`.
- **Other exports of `@openaflow/model`:** `savedRun(repo, run)`, `sessionState`, `sessionName`, `RouteKey.id`, and `hashFor` with an `id`. From `plan-view.ts`: `RunHeader.quiet` and `RunHeader.rename`.

## Waves 2 and 3 merge together

Wave 2 is combined on `saved-runs-w2`, and it is **not** merged into `real-runs`. Lint, typecheck, build, and unit tests pass there, but 8 real Electron tests fail: 7 wait for the page of a run with no plan (`real-terminal-tab`, `real-resume`), and `real-session` still expects an empty run store. The human's rule is that a wave merges only when all checks pass on this machine. So U1 and R1 branch off `saved-runs-w2`, and both waves go into `real-runs` in one PR when everything passes.

## Notes for the orchestrator

- **No look slice (`L1`):** the plan adds no color, font, or control, and `DESIGN.md` and `contrast.test.ts` already hold them.
- **Defaults taken here** (file them as one `PENDING`): the pencil button beside the title; a name of 120 characters at most; only a run made by Start takes Claude's title; the empty run of a session that joins a saved plan is folded into that plan's run; `engines` starts at Node 22.13.
- **Not in this sprint:** steps and the flow of a run with no plan, a truer state for a talk (`run-steps`); the end, the Archive, and the quit box's names (`run-end`). Dismiss and Forget stay until then.
- **After wave 3,** run all of `pnpm test:electron` on Linux, and `real-session` on the packaged app.
- **Docs at the sprint's end:** `server.md`, `hosted-sessions.md` ("no typed text in the store" is no longer true for the name), `runs-and-pipeline.md`, `run-model.md`, `toasts.md`, `features.md`, and `codebase-structure.md` ("No database", the `runs/` folder, and the Node version).

## Sprint summary

- **Synced with merge-target:** up to date. Wave 1 went to `main` as its own PR, and the plan branch was synced with it.
- **Slices shipped:** S1, M1, K1, U1, R1
- **Queue entries:** resolved 2 (how Windows is proved, and a name left after a crash), deferred 10: seven sets of defaults or product choices for the human, one for sprint `run-end` (a reused task name), and two known gaps (two servers that save at once; a store damaged while a server runs)
- **Slice log:**
  - S1: top · not checked macOS · test-first partly, some by red check · runtime Node 22.12 to 26.15, Electron, the packaged app · 5 NOTEs · time lost: no PowerShell on this machine
  - M1: top · not checked saved runs from a real store, then checked in the wave · test-first yes · runtime the built server with a proxy · 2 NOTEs · time lost: 2 min on the config file's shape (now in the smoke recipe)
  - K1: top · not checked Windows · test-first no, each behavior by red check · runtime the server over HTTP · 3 NOTEs · time lost none
  - U1: top · not checked Windows · test-first yes, but for the restart test · runtime the real app on a hidden screen · 4 NOTEs · time lost none
  - R1: sonnet · not checked the real app, then checked in the wave · test-first yes · runtime the built app in a browser · 2 NOTEs · time lost: 10 min on demo data, headless hover, and a flaky test
  - Review of PR #311: two rounds, two `FIX`, both fixed
  - Wave fix `w2-fix`: top · a server could lose a save when another one moved a damaged file · proved by a repro
- **Merged together:** waves 2 and 3, because the real app's tests failed on wave 2 alone. In a later sprint, put a change of what the page gets and the page itself in one wave.
- **Agent context at hand-back:** about 2.1 million tokens over the planner, five engineers, the fix passes, and the reviewer — *each agent's final context size, not tokens billed*
