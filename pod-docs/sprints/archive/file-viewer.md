# Sprint: In-app file viewer

_From plan: pod-docs/plans/file-viewer.md · Slug: file-viewer · Status: active · Generated: 2026-12-15_

## Status board

| Wave | Slice | Title | Branch | PR | Status | Confidence | Depends on |
|------|-------|-------|--------|----|--------|------------|------------|
| 1 | V1 | View links and the view route | file-viewer-V1 | merged | done | medium | — |
| 1 | R1 | Repo file list: report, draft, and research names | file-viewer-R1 | merged | done | medium | — |
| 1 | M1 | Model: run files and the viewer hash | file-viewer-M1 | merged | done | medium | — |
| 1 | D1 | Desktop: frame links and Open in browser | file-viewer-D1 | merged | done | medium | — |
| 1 | P1 | Dev proxy for `/view/`, and the viewer icons | file-viewer-P1 | merged | done | medium | — |
| 2 | T1 | Files tab | file-viewer-T1 | merged | done | medium | M1, R1 |
| 2 | S1 | Viewer screen | file-viewer-S1 | merged | done | medium | V1, R1, M1, D1, P1 |
| 2 | C1 | Open report on the plan-complete card | file-viewer-C1 | merged | done | medium | R1, M1, P1 |
| 2 | K1 | Docs, and the type lists agree | file-viewer-K1 | merged | done | medium | V1, R1, M1, D1, P1 |

No `L1`: the plan's Look keeps the current look. UI slices use only the tokens in `packages/web/src/theme/tokens.css` and follow `DESIGN.md`. The run-files model (M1) is in wave 1, not wave 2 as the plan's Q10 note says, so the three screens can build in parallel and the sprint keeps two waves. V1 adds a server dependency, so wave 1's check also runs `pnpm package` and `pnpm release:check` (decisions.md, 2026-11-24).

## Shared contract

### 1. Types and limits
- **View types** (lowercase extension → type): `.html` `text/html; charset=utf-8`, `.md` (served as rendered HTML), `.css` `text/css; charset=utf-8`, `.js` `text/javascript; charset=utf-8`, `.png` `image/png`, `.jpg` and `.jpeg` `image/jpeg`, `.gif` `image/gif`, `.svg` `image/svg+xml`, `.webp` `image/webp`. Model: `VIEW_EXTENSIONS` (M1). Server: V1's own map. K1 tests that the two lists agree.
- **Size caps:** `.html` `.md` `.css` `.js` at most `MAX_DOC_BYTES` (5 MB); images at most 20 MB. A bigger file answers 404.
- **State folders:** `pod-docs` for a repo without `.openaflow/`, else each `model.workflows[].stateDir` (`.openaflow/workflows/<name>/state`). A plan's folder is `plan.stateDir ?? 'pod-docs'`.
- Tests build temp paths from `realpath(mkdtemp(...))` (known issue `temp-paths-resolve-differently`).

### 2. View links: `POST /api/view` (V1)
- Behind the action guard and the 64 KB body limit, as `/api/actions/*`. Body `{ repoId: string, stateDir: string }`; anything else → `400 {"error":"bad request"}`.
- Repo from the current Board by id: none → `404 not on the board`; two → `409 ambiguous repo`.
- `stateDir` must equal one of that repo's state folders (§1), else `404 no state folder`. Its real path must be a folder inside the repo's real path, else `404 no state folder`.
- Success → `200 {"id":"<32 lowercase hex>"}`, from 16 random bytes. The server keeps id → the folder's real path, in memory only. The same real folder (case-blind where the file system is) gets the same id until the server stops. A restart ends every id. No action-log entry, no rebuild.

### 3. View route: `GET /view/<id>/<path>` (V1)
- Mounted before the web app. It answers every `/view` and `/view/…` path itself, so none falls through to the page.
- `404 {"error":"not found"}` for: an id that isn't 32 lowercase hex or isn't known; a method other than GET or HEAD; an empty path; any segment that is empty, `.` or `..`, or decodes to text with `/`, `\`, `:`, NUL, or another control character; a malformed escape; a name with no view type; a real path that isn't strictly inside the id's real folder (after every link, symlink or junction); a real file whose extension has no view type; not a plain file; over its cap; a read error.
- Each segment is percent-decoded once. The file is checked on the open handle (type and size), as `readDoc` does. It is read at each request, never cached.
- HEAD gives GET's status and headers, with no body.

### 4. Headers
- **Every `/view/` answer** (200 and 404, GET and HEAD): `Content-Security-Policy: sandbox allow-scripts allow-popups allow-popups-to-escape-sandbox; frame-ancestors <origins>`, `Cache-Control: no-store`, `Referrer-Policy: no-referrer` (keeps the id out of links to other sites), `X-Content-Type-Options: nosniff`, and no `X-Frame-Options`. `<origins>` is the request guard's origins, space-separated: `http://127.0.0.1:<p> http://localhost:<p>` for each allowed port. Dev: the API and web ports. Production: the bound port.
- **Every other answer** keeps `frame-ancestors 'none'` and `X-Frame-Options: DENY` where it has them today (`web-app.ts`, `vite.config.ts`).
- **Framed script reach** (opaque origin): with `guardReads` (desktop), `GET /api/board` with no token → 403. In dev and a plain `pnpm start` the GET passes the guard; only the missing `Access-Control-Allow-Origin` keeps the answer from the script. A POST sends `Origin: null` → 403.

### 5. Markdown page (V1)
- `markdown-it` with `html: false` (raw HTML shows as text), `linkify: false`; its default link check drops `javascript:`, `vbscript:`, `file:` and `data:` (but image data) links. Fenced blocks, `mermaid` ones too, are `<pre><code>`.
- An absolute `http:` or `https:` link gets `target="_blank" rel="noopener noreferrer"`. Relative links stay as written, so `../feature-details/x.md` opens in the frame.
- The wrapper: `<!doctype html>`, `<meta charset="utf-8">`, a viewport meta, `<title>` = the file name (escaped), and one inline `<style>` with `color-scheme: light dark` and system fonts. No outside resource: no `<link>`, no `<script>`, no `@import` or `url()`.

### 6. Repo file list and watch (R1)
- For each state folder it reads, `readRepoFiles` also adds the names of the plain files directly in `reports/`, `design-drafts/`, and `research/`, any extension, keyed with `''` and never read. Each passes today's guards: real path inside the repo, plain file, 5 MB at most for `.md`, 20 MB for the rest. `research/*.md` stay as they are.
- The watcher also keeps any file directly in a state folder's `reports/`, `design-drafts/`, or `research/`, so a new report rebuilds the Board.

### 7. Model (M1)
- `RepoModel.stateFiles?: string[]`: the repo-relative keys of the files directly in `plans/`, `plans/archive/`, `sprints/`, `sprints/archive/`, `reports/`, `design-drafts/`, and `research/` of each supported state folder, sorted, each once. Absent when none, so every model with no such key stays exactly as today.
- `type RunFileKind = 'report' | 'design' | 'research' | 'plan'`; `type RunFile = { kind: RunFileKind; path: string; name: string }`. `path` is inside the plan's state folder, with `/` (`reports/x.html`); `name` is its last segment.
- `runFiles(model: RepoModel, plan: PlanModel): RunFile[]` reads only `stateFiles` under the plan's folder with a view type, in this order:
  - **report:** `reports/<slug>.html`.
  - **design:** `design-drafts/<slug>-*` and `design-drafts/<slug>.<ext>`, sorted by name. A draft whose name also starts with a longer plan slug of the same folder plus `-` belongs to that plan only (`ui-` vs `ui-rework-`).
  - **research:** `research/<slug>.md`, `.html`, then the same for each `plan.researchLinks` slug, each file once.
  - **plan:** the plan doc (`plans/archive/<slug>.md` when listed, else `plans/<slug>.md`), then each sprint of `plan.sprints` with a doc (`sprints/archive/<s>.md` when `isArchived`, else `sprints/<s>.md`), in plan order.
  - A file not in `stateFiles` is left out.
- **Viewer hash:** `View` gains `'file'`, `RouteKey` gains `file?: string`. `hashFor(run, 'file', path)` → `#/<repoId>/<plan>/file/<encodeURIComponent(path)>` for a plan run (`fix` undefined); a one-off run, a repo row, or no path → the run's own hash. `parseHash` reads it back; a malformed escape → `undefined`. Every other hash parses as today.

### 8. Desktop link rules (D1)
- `newWindowAction(url, origin)`: off-origin `http(s)` → `external` (as today); the server's origin with a path under `/view/` → `external` (Open in browser, and a frame's `_blank` link to another view file); else `deny`.
- `frameNavigateAction(url, origin)` for a navigation of a frame that isn't the main frame (`will-frame-navigate`): same origin and a path under `/view/` → `allow`; `about:blank` and `about:srcdoc` → `allow`; off-origin `http(s)` → `external` (the frame stays, the OS browser opens it); anything else → `deny`. The main frame keeps `navigateAction`.
- In a test-hooks build, `external` is recorded and not opened, so real tests never start a browser.

### 9. Dev proxy (P1)
- `pnpm dev` proxies `/view` to the API as it proxies `/api`. A proxied `/view/` answer keeps the API's headers and gets no `X-Frame-Options` and no `frame-ancestors 'none'`. The page and every other answer keep `NO_FRAMING`.

### 10. Plan-complete card (C1)
- **Plan complete:** a plan run whose plan has a pending entry from the orchestrator routed `→ human` whose body starts `plan <slug> complete` or `Plan complete` (the slug may be in backticks), or whose halt gate is 7 (`haltGate`). The last such entry is the hand-back.
- **Report:** `runFiles` lists a `report`.
- When both hold, `nextStepItems(...).card` gets `report: string`, the viewer hash of `reports/<slug>.html`. Never on `rest`.
- When the card is the hand-back entry itself, its title is "The plan is done" and its detail "Read what it built.". Its `key`, `tier`, `status`, `entry`, and `action` stay as they are, so toasts, the tray dot, and the urgent banner are unchanged. On any other card (a Merge, a reply) only `report` is added.
- **Buttons:** on the hand-back card, **Open report** (primary, small, document icon) comes first, and **Answer** is a secondary button after it. On another card, the card's own button stays primary, and **Open report** is a secondary small button after it. Open report goes to `report` (a hash change, no request).

### 11. UI words
Files tab: `Files`; headings `Report`, `Design`, `Research`, `Plan`; empty: "No files yet." Viewer: back link = the run's name (`runName`); `Open in browser`; "Loading…"; "This run isn't on the board anymore."; "This file isn't in this run."; "Couldn't open this file. Please try again" with **Try again**; a dead token → `RELOAD` ("Reload, then try again").

## Per-slice detail

### V1: View links and the view route
- **Scope:** §2–§5. The id map lives once per server (built outside `buildApp`). Add `/api/view` to the guard lines in `app.ts`, and mount the view route before `deps.web`. Add `markdown-it` to the server. Don't touch `web-app.ts`.
- **Files owned:** `packages/server/src/http/routes/view-routes.ts` (new), `packages/server/src/http/routes/view-routes.test.ts` (new), `packages/server/src/http/view-links.ts` (new), `packages/server/src/http/markdown-page.ts` (new), `packages/server/src/http/markdown-page.test.ts` (new), `packages/server/src/repos/view-files.ts` (new), `packages/server/src/repos/view-files.test.ts` (new), `packages/server/src/http/app.ts`, `packages/server/src/http/app.test.ts`, `packages/server/src/start-server.ts`, `packages/server/package.json`, `pnpm-lock.yaml`
- **Success criteria:**
  - `[test]` A link for a Board repo's state folder answers 200 with a 32-hex id; again → the same id; another folder → another id — view-routes.test.ts › view link ids
  - `[test]` No token → 403; `Origin` missing → 403; bad body → 400; unknown repo → 404 `not on the board`; a `stateDir` not of that repo (`../x`, `pod-docs` on a set-up repo) → 404 `no state folder`; a state folder linked out of the repo → 404 — view-routes.test.ts › view link refusals
  - `[test]` A new app with the same id map keeps the id; a new map (a restart) answers 404 for it — view-routes.test.ts › ids end at restart
  - `[test]` `.html`, `.png`, `.svg` answer 200 with their types and the file's bytes; a file changed on disk answers its new bytes — view-routes.test.ts › serves state files
  - `[test]` `../../package.json`, `%2e%2e%2f`, `..%5c`, `a//b`, `x.md::$DATA`, `%00`, an unknown id, an id of 31 hex, `.txt`, a folder, `/view`, `/view/` → 404 JSON, never the page — view-routes.test.ts › refusals
  - `[test]` A junction (Windows) or symlink (POSIX) from the state folder to a file outside answers 404; the Windows symlink case skips with a reason when it can't be made, the junction case always runs — view-files.test.ts › links out of the folder
  - `[test]` A link inside the folder to a `.txt` file named `x.md` answers 404 — view-files.test.ts › real file type
  - `[test]` 5 MB + 1 byte `.md` → 404; 20 MB image → 200; 20 MB + 1 byte → 404 — view-files.test.ts › size caps
  - `[test]` Every `/view/` answer (200, 404, HEAD) has the §4 headers and no `X-Frame-Options`; with ports 3000 and 3001, `frame-ancestors` lists exactly the four origins — view-routes.test.ts › view headers
  - `[test]` `/` and a 404 under `/api/` still carry `frame-ancestors 'none'` and `DENY` in production — app.test.ts › framing stays off elsewhere
  - `[test]` With `guardReads`, `GET /api/board` with `Origin: null` and no token → 403; a `POST /api/view` with `Origin: null` → 403; no answer has `Access-Control-Allow-Origin` — view-routes.test.ts › a framed page can't reach the API
  - `[test]` `.md` renders headings and links; `<script>`, `<img onerror>` and `<iframe>` show as text; a `javascript:` link has no href; a `mermaid` fence is `<pre><code>`; an `https` link has `target="_blank"` and `rel="noopener noreferrer"`; a relative `.md` link is kept — markdown-page.test.ts › rendering
  - `[test]` The wrapper has the escaped file name as title, and no `<link`, `<script`, `@import`, or `url(` — markdown-page.test.ts › wrapper
- **Depends on:** —
- **One-way door:** It adds a read route that needs no token and lets the app frame one page type: any program on this PC that learns a view id can read that repo's state folder until the server stops (human's choice, Q5 a and Q6). Undo: revert the slice's merge commit.
- **Model:** top

### R1: Repo file list: report, draft, and research names
- **Scope:** §6. Names only: nothing in these folders is read. No subfolders.
- **Files owned:** `packages/server/src/repos/repo-files.ts`, `packages/server/src/repos/repo-files.test.ts`, `packages/server/src/board/watcher.ts`, `packages/server/src/board/watcher.test.ts`
- **Success criteria:**
  - `[test]` A `pod-docs` repo gives `reports/x.html`, `design-drafts/x-look.html`, `design-drafts/a.png`, `research/x.html` keys with `''`; a file in `reports/x/` is left out — repo-files.test.ts › view file names
  - `[test]` A set-up repo gives the same keys under each workflow's `state/`, and none from its `pod-docs/` — repo-files.test.ts › view file names in workflows
  - `[test]` A link out of the repo, a folder named `x.html`, and a 20 MB + 1 byte image are left out — repo-files.test.ts › view file guards
  - `[test]` A new `reports/x.html` rebuilds the Board; a new `reports/x/a.jpg` does not — watcher.test.ts › view files rebuild
- **Depends on:** —
- **One-way door:** none
- **Model:** top

### M1: Model: run files and the viewer hash
- **Scope:** §1 `VIEW_EXTENSIONS`, §7. Pure. Export from `index.ts`.
- **Files owned:** `packages/model/src/run-files.ts` (new), `packages/model/src/run-files.test.ts` (new), `packages/model/src/run-model.ts`, `packages/model/src/run-model.test.ts`, `packages/model/src/run-hash.ts`, `packages/model/src/run-hash.test.ts`, `packages/model/src/index.ts`
- **Success criteria:**
  - `[test]` `stateFiles` lists plan, sprint, report, draft, and research keys, sorted, once each, for `pod-docs` and for two workflows; README, queue, and decisions are left out — run-model.test.ts › stateFiles
  - `[test]` A model with none of those keys has no `stateFiles` field, and the existing strict-equal cases pass — run-model.test.ts › stateFiles absent
  - `[test]` `runFiles` gives report, design, research, then plan, in §7 order, from the plan's own state folder only — run-files.test.ts › order and kinds
  - `[test]` Plans `ui` and `ui-rework`: `ui-rework-look.html` goes to `ui-rework` only; `ui-look.html` to `ui` — run-files.test.ts › draft prefix
  - `[test]` An archived plan doc and archived sprint docs give `archive/` paths; a sprint with no doc is left out; a `.txt` draft is left out; a linked research slug with only `.html` is found — run-files.test.ts › edges
  - `[test]` `hashFor(run, 'file', 'reports/a b.html')` round-trips through `parseHash`; a one-off run gives its run hash; `#/r/p/file/%E0` → `undefined`; old hashes parse as before — run-hash.test.ts › file view
- **Depends on:** —
- **One-way door:** none
- **Model:** top

### D1: Desktop: frame links and Open in browser
- **Scope:** §8. Rules in `window-rules.ts`; glue in `window-main.ts` (`will-frame-navigate` for frames that aren't the main frame). A test hook records external opens. Add the real test to CI's e2e job (unpackaged).
- **Files owned:** `packages/desktop/src/window/window-rules.ts`, `packages/desktop/src/window/window-rules.test.ts`, `packages/desktop/src/window/window-main.ts`, `packages/desktop/src/app/test-hooks-main.ts`, `packages/desktop/test/electron-harness.ts`, `packages/desktop/test/real/real-frame-links.test.ts` (new), `.github/workflows/pod-ci.yml`, `packages/desktop/test/repo-checks/ci-workflow.test.ts`
- **Success criteria:**
  - `[test]` `newWindowAction`: same-origin `/view/x` → external; same-origin `/` and `/viewer` → deny; off-origin https → external; `file:` → deny — window-rules.test.ts › new windows
  - `[test]` `frameNavigateAction`: `/view/…` → allow; `about:blank`, `about:srcdoc` → allow; `https://github.com/x` → external; same-origin `/`, `/api/board`, `data:`, `javascript:` → deny — window-rules.test.ts › frame navigations
  - `[test]` In the app window, a sandboxed frame's click on an off-origin link leaves the frame on its page and records that URL as opened; `window.open` of a same-origin `/view/` URL records it and opens no app window — real-frame-links.test.ts › frame links
  - `[test]` CI's e2e job runs `real-frame-links` on both systems — ci-workflow.test.ts › e2e steps
- **Depends on:** —
- **One-way door:** none
- **Model:** top

### P1: Dev proxy for `/view/`, and the viewer icons
- **Scope:** §9. Also add two icons to `icons.tsx` for wave 2: `document` (the draft's page with two lines) and `external` (a box with an arrow out), 16 px stroked like the rest.
- **Files owned:** `packages/web/vite.config.ts`, `packages/web/src/vite-config.test.ts`, `packages/web/src/theme/icons.tsx`, `packages/web/src/theme/icons.test.ts`
- **Success criteria:**
  - `[test]` A Vite dev server from the config, in front of a stub API, passes a `/view/x` answer's CSP through unchanged, with no `X-Frame-Options`; `/` still has `NO_FRAMING`; `/api/health` is still proxied — vite-config.test.ts › view proxy
  - `[test]` The preview and dev header tests still pass — vite-config.test.ts › the Vite config refuses framing
  - `[test]` `document` and `external` are in `ICON_NAMES` and draw — icons.test.ts › icon names
- **Depends on:** —
- **One-way door:** In `pnpm dev`, a `/view/` page can now be framed by the app's own origins; nothing else changes. Undo: revert the slice's merge commit.
- **Model:** top

### T1: Files tab
- **Scope:** A `Files` tab on plan runs only (not one-off runs or repo rows), between Log and Terminal. It lists `runFiles` under §11 headings, empty groups left out. Each row is a link to the viewer hash, with the name and, under it, the repo-relative path (`<stateDir>/<path>`) in Geist Mono at `--size-small`. Group heading and gap split groups; no line between rows. A stored `files` reads closed on a row without the tab and stays stored.
- **Files owned:** `packages/web/src/screens/runs/files/FilesTab.tsx` (new), `packages/web/src/screens/runs/files/files-tab-view.ts` (new), `packages/web/src/screens/runs/files/files-tab-view.test.ts` (new), `packages/web/src/screens/runs/files/files-tab.css` (new), `packages/web/src/screens/runs/tab-memory.ts`, `packages/web/src/screens/runs/tab-memory.test.ts`, `packages/web/src/screens/runs/RunsScreen.tsx`, `packages/web/src/screens/runs/runs-screen.test.ts`, `packages/web/src/screens/runs/tab-panels.test.ts`, `packages/web/src/screens/runs/runs-css.test.ts`, `packages/web/src/screens/runs/screen-css.ts`
- **Success criteria:**
  - `[test]` Groups in order with only their files; each row's href is `hashFor(run, 'file', path)`; no files → "No files yet." — files-tab-view.test.ts › groups
  - `[test]` `tabsFor` lists `files` for a plan run and not for a one-off run or a repo row; a stored `files` reads closed there and stays stored — tab-memory.test.ts › files tab
  - `[test]` No rule in `files-tab.css` sets a border between rows, and it uses only theme tokens — runs-css.test.ts › files tab css
  - `[manual]` Desktop and 375 px: rows match the look draft 3 a with no row dividers, and nothing scrolls sideways — open a plan run's Files tab on the mock repo
- **Depends on:** M1, R1
- **One-way door:** none
- **Model:** sonnet

### S1: Viewer screen
- **Scope:** `App.tsx` renders the viewer for a `file` hash, full window with no sidebar; `selection.ts` never rewrites a `file` hash. The viewer asks `POST /api/view` once per repo and state folder through `view-client.ts`, then frames `/view/<id>/<path, each segment encoded>`. The frame has `sandbox="allow-scripts allow-popups allow-popups-to-escape-sandbox"` and `referrerpolicy="no-referrer"`, and its title is the file name. Top bar: the back link to the run, and **Open in browser** (`external` icon, off until the id is known), which opens the frame's absolute URL in a new window. The 200 px rail lists `runFiles` as rows of links under §11 headings; the open file has the `--hover` fill and `aria-current="page"`. At ≤ 820 px the rail stacks above the frame. A navigation inside the frame changes neither the hash nor the rail. Words: §11.
- **Files owned:** `packages/web/src/screens/viewer/ViewerScreen.tsx` (new), `packages/web/src/screens/viewer/viewer-view.ts` (new), `packages/web/src/screens/viewer/viewer-view.test.ts` (new), `packages/web/src/screens/viewer/viewer.css` (new), `packages/web/src/screens/viewer/viewer-css.test.ts` (new), `packages/web/src/view-client.ts` (new), `packages/web/src/view-client.test.ts` (new), `packages/web/src/App.tsx`, `packages/web/src/selection.ts`, `packages/web/src/selection.test.ts`
- **Success criteria:**
  - `[test]` A `file` hash selects the viewer and is never rewritten; other hashes resolve as before — selection.test.ts › file view
  - `[test]` The view-model gives loading (no Board), gone (run not listed), not in run (path not in `runFiles`), and ready with the frame path `/view/<id>/reports/a%20b.html` — viewer-view.test.ts › states
  - `[test]` The client posts `{repoId, stateDir}` once and returns the id; 403 `bad token` → the reload error; 404 and a network error → the try-again error — view-client.test.ts › view link
  - `[test]` The rail's open row has `--hover`; at ≤ 820 px the rail and frame stack; only theme tokens — viewer-css.test.ts › layout
  - `[manual]` Desktop and 375 px, in the browser build and the desktop app: the report opens with its screenshots, a `.md` file reads as HTML and its relative link opens in the frame, nothing scrolls sideways, and Open in browser opens the same file
- **Depends on:** V1, R1, M1, D1, P1
- **One-way door:** none
- **Model:** top

### C1: Open report on the plan-complete card
- **Scope:** §10 in the model (`nextStepItems`) and on the web card. Uses P1's `document` icon.
- **Files owned:** `packages/model/src/next-steps.ts`, `packages/model/src/next-steps.test.ts`, `packages/web/src/screens/runs/flow/next-step.ts`, `packages/web/src/screens/runs/flow/next-step.test.ts`, `packages/web/src/screens/runs/flow/NextStepCard.tsx`, `packages/web/src/screens/runs/flow/next-step.css`
- **Success criteria:**
  - `[test]` A pending `plan x complete` hand-back that is the card, with the report listed: title "The plan is done", detail "Read what it built.", `report` = the viewer hash; `key`, `tier`, `status`, `action` unchanged — next-steps.test.ts › plan complete card
  - `[test]` With a Merge (final or staging PR) or a reply as the card, it keeps its title and gets `report`; a gate 7 halt counts as plan complete — next-steps.test.ts › report on other cards
  - `[test]` No report file, no pending hand-back, an answered-and-resolved hand-back, a one-off run → no `report`; `rest` never has one — next-steps.test.ts › no report
  - `[test]` The web item keeps `report`, and the button order is Open report then Answer on the hand-back card, the card's own button then Open report elsewhere — next-step.test.ts › open report buttons
  - `[manual]` Desktop and 375 px: the card matches look draft pick 1 b — select a finished plan with a report on the mock repo
- **Depends on:** R1, M1, P1
- **One-way door:** none
- **Model:** top

### K1: Docs, and the type lists agree
- **Scope:** Write `pod-docs/feature-details/file-viewer.md` (what it is, how it works, why, watch out, history), from this contract. Update `server.md` (the two routes, the header exception in Production answers, repo files, watching), `runs-and-pipeline.md` (Files tab, card), `run-model.md` (`stateFiles`, `runFiles`), `desktop.md` (frame rule, Open in browser), and `codebase-structure.md` (parts, the Markdown dependency, the Smoke recipe's Key URLs for `/view/` and the viewer hash). A test that the model's and the server's type lists agree.
- **Files owned:** `pod-docs/feature-details/file-viewer.md` (new), `pod-docs/feature-details/server.md`, `pod-docs/feature-details/runs-and-pipeline.md`, `pod-docs/feature-details/run-model.md`, `pod-docs/feature-details/desktop.md`, `pod-docs/codebase-structure.md`, `packages/server/test/view-types-agree.test.ts` (new)
- **Success criteria:**
  - `[test]` The server's view types and `VIEW_EXTENSIONS` hold the same extensions — view-types-agree.test.ts › one list
  - `[manual]` Each changed doc names only behavior in this contract, in ASD-STE100 style — read the diff
- **Depends on:** V1, R1, M1, D1, P1
- **One-way door:** none
- **Model:** sonnet

## Sprint summary

- **Synced with merge-target:** up to date (`pod-staging` has no commits past the plan branch)
- **Slices shipped:** V1, R1, M1, D1, P1 (wave 1, PR #205); T1, S1, C1, K1 (wave 2, PR #206)
- **Queue entries:** resolved 2 (the V1 and P1 one-way doors, accepted with PR #205), deferred 8: the C1 card decision, D1 frame first load, V1 dot segments, M1 spec-silent file picks, the two load timeouts, S1 desktop window not checked by hand, C1 card only while the plan is a run (all `plan: file-viewer` in `pod-docs/handoff-queue.md`)
- **Slice log:**
  - V1: top · medium · test-first yes · runtime production bundle + agent-browser (report, png, md, path tricks, framed page can't reach the API) · 5 NOTEs · time lost ~8 min (verify twice after a partial install)
  - R1: top · medium · test-first yes · runtime API on a fixture copy + `readRepoFiles` · 4 NOTEs · time lost ~8 min (a watcher flake fixed before push)
  - M1: top · medium · test-first yes · runtime `/api/board` `stateFiles` + agent-browser · 4 NOTEs · time lost none
  - D1: top · medium · test-first yes · runtime real Electron app (frame links, `window.open`) · 3 NOTEs · time lost ~6 min (real Electron red checks)
  - P1: top · medium · test-first yes · runtime `pnpm dev` proxy + agent-browser · 4 NOTEs · time lost none
  - T1: sonnet · medium · test-first partly — the view test was written after the code; red checks stand in · runtime `pnpm dev` + agent-browser at 1264 and 375 px · 2 NOTEs · time lost none
  - S1: top · medium · test-first yes · runtime `pnpm dev` + agent-browser at 1280 and 375 px; desktop window not by an agent · 4 NOTEs · time lost none
  - C1: top · medium · test-first yes · runtime `pnpm dev` + agent-browser at 1280 and 375 px · 5 NOTEs · time lost none
  - K1: sonnet · medium · test-first partly — green first on wave 1 code, red check by deleting `.webp` · runtime n/a (docs and one test) · 1 NOTE · time lost none
  - Wave 1 fix (W1-fix): top · medium · one size cap per type for the list and the route (a 6 MB `.html` was listed but refused)
  - Wave 2 fix (W2-fix): top · medium · back chevron and `--fg` on the viewer's back link
  - Stalls: none. The human checked the viewer in the desktop app window by hand (2026-12-15).
- **Agent context at hand-back:** about 1,965k tokens (sum of each agent's final context size, not tokens billed): planner 296k; V1 174k, R1 140k, M1 151k, D1 136k, P1 105k, W1-fix 90k; T1 124k, S1 212k, C1 204k, K1 118k, W2-fix 87k

