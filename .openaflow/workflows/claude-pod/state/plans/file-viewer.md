# Plan: In-app file viewer

_Generated: 2026-12-15 · Status: archived_

Port base: 3300

<!-- autopilot-run: started=2026-12-15T08:59:12Z sprints=1 waves=2 -->


## Goal
Read a run's workflow files inside OpenAFlow: the plan report, design drafts, research, the plan doc, and sprint docs. Today the report is only a path in the hand-back, and the human opens it in another app. A Files tab lists the files of a run, a viewer screen shows one file in a sandboxed frame, and the plan-complete card has an **Open report** button.

## Why
- The human reads every plan report and design pick. Opening each one in another app breaks the flow of work in OpenAFlow.
- Success: on a finished plan, one click on **Open report** shows the report with its screenshots, inside the app. In both the desktop app and the browser version, every file the run lists opens in the viewer, and links between files work.
- Constraints:
  - The desktop app keeps the token out of the page (PR #179, [action-token-leak](../known-issues/action-token-leak.md)). An `<iframe>` cannot send the token header.
  - Every other answer keeps `frame-ancestors 'none'` ([server.md](../feature-details/server.md), Production answers).
  - The app must work offline.
  - Windows first.

## Scope
**In scope:**
- A read-only server route that serves HTML, Markdown (as HTML), and image files from one repo's state folder (`pod-docs/` or `.openaflow/workflows/<name>/state/`), through an unguessable view id.
- A list of each plan run's files in the model: its plan doc, sprint docs, `reports/<plan>.html`, `design-drafts/<plan>-*`, and the research files the flow already joins to the plan.
- A **Files** tab beside Waiting, Log, and Terminal.
- A full-width viewer screen with a file list on the left, the frame, a back link, and **Open in browser**.
- An **Open report** button on the plan-complete card.
- Docs: a new `feature-details/file-viewer.md`, and updates to `server.md`, `runs-and-pipeline.md`, and `codebase-structure.md`.

**Out of scope:**
- "What changed" pages. Nothing writes them yet, and adding them is a claude-pod change. The viewer shows them with no extra work once a workflow writes them in the state folder.
- A repo-wide view of all files, and the files of a plan whose run has left the runs list (see Open questions).
- Mermaid rendering in Markdown. Mermaid blocks show as code.
- Files for one-off task and fix runs. They write no files of their own, so they get no Files tab.
- Editing files, and making the Research and Ship flow steps clickable (parked idea `flow-node-opens-wave-board`).

## How it fits together
Drawn in [file-viewer-overview.html](../design-drafts/file-viewer-overview.html).

**Parts:**

| Part | New or changed | Where (existing folder or module) | Does |
|------|----------------|-----------------------------------|------|
| Run files | new | `packages/model` | Lists a plan run's files by kind (Report, Design, Research, Plan), from the Board's data. Pure. |
| Repo file list | changed | `packages/server/src/repos` | Adds the names (not the text) of `reports/`, `design-drafts/`, and `research/` files to the repo files the model reads. |
| View links | new | `packages/server/src/http/routes` | `POST /api/view` (token, action guard) takes `{ repoId, stateDir }` and returns a view id. The id maps to one real state folder, in memory, until the server stops. |
| View route | new | `packages/server/src/http` | `GET /view/<id>/<path>` serves one file under that folder after the real-path check. It renders `.md` to HTML (raw HTML off) and sends the sandbox and frame headers. It answers 404 for anything else. |
| Web app headers | changed | `packages/server/src/http`, `packages/web` (Vite config) | `frame-ancestors 'none'` stays on every answer except `/view/`. |
| Files tab | new | `packages/web/src/screens/runs` | Lists the run's files grouped by kind. Group headings, no hairlines between rows. A click opens the viewer. |
| Viewer screen | new | `packages/web/src/screens` | A new hash route. A 200 px file rail (it stacks above the frame at ≤ 820 px), the sandboxed frame, a back link, and Open in browser. |
| Plan-complete card | changed | `packages/model` (next steps), `packages/web/src/screens/runs/flow` | The plan-complete hand-back card gets **Open report** when the report exists. |
| Desktop link rule | changed (if needed) | `packages/desktop/src/window` | A link from the frame to `http(s)` opens in the OS browser. A frame navigation off the server's origin is denied. |

**How they connect:**

```mermaid
flowchart LR
  RepoFiles[Repo file list] -->|file names| Model[Run files]
  Model -->|files by kind| Tab[Files tab]
  Model -->|report exists| Card[Plan-complete card]
  Tab -->|open file| Viewer[Viewer screen]
  Card -->|open report| Viewer
  Viewer -->|repoId, stateDir + token| Links[View links]
  Viewer -->|iframe src /view/id/path| Route[View route]
  Route -->|real-path check| Disk[(State folder)]
  Viewer -->|Open in browser| OS[OS browser]
  OS -->|/view/id/path| Route
```

**Main flow:** the human opens the report of a finished plan.

```mermaid
sequenceDiagram
  actor H as Human
  participant W as Web page
  participant S as Server
  participant F as Frame (sandboxed)
  H->>W: Open report on the plan-complete card
  W->>S: POST /api/view {repoId, stateDir} with token
  S-->>W: {id}
  W->>W: go to the viewer route, file reports/plan.html
  W->>F: src = /view/id/reports/plan.html
  F->>S: GET /view/id/reports/plan.html (no token)
  S-->>F: the file, CSP sandbox allow-scripts allow-popups allow-popups-to-escape-sandbox, frame-ancestors = app origin
  F->>S: GET /view/id/reports/plan/add-1200.jpg
  S-->>F: the image
  H->>F: click a GitHub link
  F->>H: opens in the OS browser
```

**Data:** nothing is written to disk. The server keeps view ids in memory: an id → one repo's real state folder. The same folder gets the same id for the life of the server, and every id ends when the server stops. The Board carries the file names. Files are read from disk at each request, never cached.

## Sprint sequence

| Sprint | Goal | Status | Depends on |
|--------|------|--------|------------|
| file-viewer | The view route, the run files, the Files tab, the viewer screen, and Open report, with docs | done | — |

Status: `planned` / `active` / `done`. `Depends on` is the only dependency between sprints.

## Look
The app's current look stays (calm-dashboard tokens and Geist, dark by default; [DESIGN.md](../../../../../DESIGN.md)). The human picked where things sit on 2026-12-15:
- **Thesis:** your workflow's documents, one click from the run, read in place.
- **Palette:** unchanged: the tokens in `packages/web/src/theme/tokens.css` (`--bg`, `--surface`, `--fg`, `--muted`, `--border`, `--primary-bg`, `--focus`). The frame shows each file in that file's own colors.
- **Type:** unchanged: Geist and Geist Mono, self-hosted. File paths in Geist Mono at `--size-small`.
- **Layout:**
  - **Open report** (pick 1 b): the action of the plan-complete card, a primary small button with the document icon. Its words: "The plan is done" / "Read what it built."
  - **Viewer screen** (pick 2 a): a top bar with a back link (the run's name), and **Open in browser** at the right. Below it, a 200 px rail lists the files under group headings (Report, Design, Research, Plan), and the open file has the `--hover` fill. The frame fills the rest. At ≤ 820 px the rail stacks above the frame.
  - **Files tab** (pick 3 a, with the human's change): rows grouped by kind, report first. Each row has the name and the mono path under it. Groups are split by their heading and the gap. Rows have no hairlines between them, because the human found "a divider between each item" weird.
- **Signature detail:** the report opens with its screenshots in place, with no window switch.
- **Rules out:** a new window or tab, browser-default file lists, a hairline under every row in the Files tab, and text glyphs as icons.
- **Draft:** `pod-docs/design-drafts/file-viewer-look.html` (picks: 1 b, 2 a, 3 a without row dividers)

## Key decisions
- **Load files through a view id, not the token** (human, Q5 a). An iframe cannot send the token header, and a token in the URL would leak it to the framed page. The id gives read-only access to one state folder and to nothing else.
- **Sandbox every `/view/` answer** (human, Q5 a and Q6): `Content-Security-Policy: sandbox allow-scripts allow-popups allow-popups-to-escape-sandbox; frame-ancestors <app origin>`. Without `allow-same-origin`, the page has an opaque origin, so its scripts cannot reach the app, its storage, or the API. Scripts run, because design-choice pages and Mermaid overviews need them. This is a change to the [server.md](../feature-details/server.md) rule that every answer sends `frame-ancestors 'none'`. That rule stops a click in a frame from counting as an action. A `/view/` page holds no token and cannot call an action, so the reason does not apply to it.
- **The id covers the whole state folder, not one file**, so a report's relative links to `../feature-details/x.md` and its screenshots work in the frame.
- **The server renders Markdown** (human, Q7), with raw HTML off, so links between Markdown and HTML files work in the frame. Mermaid blocks stay as code (default).
- **Open in browser opens the same `/view/` link** (human, Q8). It needs no new desktop bridge, and the link works while the app runs.
- **One sprint, two waves** (human, Q10): wave 1 builds the route side, and wave 2 builds the screens.
- **"What changed" pages are out** (human, Q2). OpenAFlow makes no changes to claude-pod.
- **Only plan runs get a Files tab** (default). One-off task and fix runs write no files of their own.
- **Allowed file types** (default): `.html`, `.md`, `.png`, `.jpg`, `.jpeg`, `.gif`, `.svg`, `.webp`, `.css`, `.js`. Anything else answers 404. `.svg` is served under the same sandbox.
- **Size cap** (default): the existing `MAX_DOC_BYTES` (5 MB) for text, and 20 MB for images.
- **Both layouts** (default): the route serves `pod-docs/` and `.openaflow/workflows/<name>/state/`, until the parked idea `drop-pod-docs-support` removes `pod-docs/`.
- **No cache** (default): every `/view/` answer is `no-store`, so an updated report shows on reload.

## Known risks
- **Reading files outside the state folder** through `..`, a symlink, a junction, or a case trick on Windows. Mitigation: reuse the real-path check in `packages/server/src/repos` (`isInsideRepo`, `readDoc`), check after `realpath`, and test each trick.
- **A framed page escapes its sandbox,** for example through top-level navigation or a frame navigation to another site in Electron. Mitigation: no `allow-top-navigation` and no `allow-same-origin`. The desktop app denies frame navigation off the server's origin. Test both builds.
- **Another local program reads a file with a guessed id.** Mitigation: 128-bit random ids, kept only in memory. The files are already readable on disk by any program that runs as the same user.
- **A report is no longer a pending hand-back** when the human wants it, so the card and its button go away. Mitigation: the Files tab still lists the report while the run is listed. See Open questions for after that.
- **Vite dev proxy:** in `pnpm dev`, `/view/` must be proxied to the API server like `/api`, without the no-framing headers. Mitigation: a test in the Vite config tests.

## Open questions
- **Files of a plan whose run has left the list.** A finished plan stays a run only while its plan-complete hand-back is pending. After you answer it, the run and its Files tab go away, and the report is not reachable in the app. This plan does not cover that case. A later plan could add a "Past plans" or repo files view.

## Verification
- On a finished plan with a pending plan-complete hand-back, the card shows **Open report**. One click shows the report with its screenshots in the viewer, in the browser version and in the desktop app.
- The Files tab of a plan run lists its plan doc, sprint docs, report, design drafts, and research files, grouped by kind, with no row dividers. Each one opens in the viewer.
- A Markdown file opens as rendered HTML. Its relative links to other state files open in the viewer.
- Raw HTML in a Markdown file is not rendered.
- `GET /view/<id>/../../package.json`, an encoded `..`, a symlink or junction out of the folder, an unknown id, and a disallowed file type all answer 404.
- Every `/view/` answer has the sandbox CSP, `frame-ancestors` set to the app's origin only, and `no-store`. Every other answer still has `frame-ancestors 'none'` and `X-Frame-Options: DENY`.
- A script in a framed page cannot read the token, `localStorage`, or the parent page, and `fetch('/api/board')` from it fails the guards.
- A GitHub link in the report opens in the OS browser. The app window stays on the viewer.
- **Open in browser** opens the same file in the OS browser.
- At 375 px and 820 px, the viewer's rail stacks above the frame, and nothing scrolls sideways.
- `pnpm verify` passes, and `pod-docs/feature-details/file-viewer.md` exists and is linked from `features.md`.

## Queue log

- `[2026-12-15 · PENDING · orchestrator → human · plan: file-viewer · sprint: file-viewer · slice: C1]` decision: the plan does not say how **Open report** sits with the plan-complete card's own button. Value in use (sprint contract §10): on the hand-back card it reads "The plan is done" / "Read what it built.", with Open report as the primary button and Answer as a secondary button after it; on any other card, that card's own button stays primary and Open report comes after it as a secondary button. The card keeps its key, tier, and status, so the toasts, the tray dot, and the urgent banner do not change. To change it, answer here before wave 2 starts. **Resolution:** 2026-12-15 — default recorded: Open report primary, Answer secondary on the hand-back card; Open report secondary on other cards; override anytime ([decisions.md](decisions.md#2026-12-15--open-report-on-the-plan-complete-card-agent-default--override-anytime))
- `[2026-12-15 · PENDING · engineer → human · plan: file-viewer · sprint: file-viewer · slice: V1]` someday (no repro needed): a `.` or `..` segment in a `/view/` URL can't be tested at the route, because URL parsing removes dot segments before the route sees the path. `/view/<id>/../../package.json` arrives as `/package.json`, and the web app answers it with 404 JSON. A unit test in `readViewFile` covers the name rule, and `curl --path-as-is` against the real server got 404 JSON. **Resolution:** 2026-12-15 — obsolete: the final review (round 1) found no wrong behavior; a `..` that leaves the folder fails the real-path check, and one inside stays in the folder
- `[2026-12-15 · PENDING · engineer → human · plan: file-viewer · sprint: file-viewer · slice: M1]` someday (spec silent, value in use): which run lists a file. When plans `ui` and `ui-rework` share a state folder, `design-drafts/ui-rework.html` belongs to `ui-rework` only. `<slug>.<ext>` means exactly one extension, so `ui.v2.html` is not a draft of `ui`. A sprint doc whose `Slug:` header differs from its file name is left out of the Files tab. Each is pinned in `packages/model/src/run-files.test.ts`. **Resolution:** 2026-12-15 — default recorded: longer slug owns `<slug>.<ext>` drafts, one extension only, sprint docs by file name; override anytime ([decisions.md](decisions.md#2026-12-15--which-run-lists-a-state-file-agent-default--override-anytime))
- `[2026-12-15 · PENDING · orchestrator → human · plan: file-viewer · sprint: file-viewer · slice: V1]` one-way door in PR #205 — a read route, `GET /view/<id>/<path>`, that needs no token and that the app's own origin may frame, undo: `git revert 2b25c7c` then `git revert -m 1 9a1b825` **Resolution:** 2026-12-15 — accepted, PR #205 merged
- `[2026-12-15 · PENDING · orchestrator → human · plan: file-viewer · sprint: file-viewer · slice: P1]` one-way door in PR #205 — in `pnpm dev`, Vite proxies `/view/` to the API, so the app's own origins may frame those pages, undo: `git revert -m 1 8fa5560` **Resolution:** 2026-12-15 — accepted, PR #205 merged
- `[2026-12-15 · PENDING · engineer → human · plan: file-viewer · sprint: file-viewer · slice: S1]` someday: the desktop app window was not checked by hand for the viewer (no agent can see it). D1's real Electron test covers `window.open` of `/view/` and frame links in the app. **Resolution:** 2026-12-15 — obsolete: the human checked the viewer in the desktop app window by hand
- `[2026-12-15 · PENDING · engineer → human · plan: file-viewer · sprint: file-viewer · slice: C1]` decision (spec silent, value in use): the Open report card shows only while the finished plan is listed as a run. A plan with all sprints done and no claim stays a run only while its hand-back is pending with an unmerged final PR link, so after the final PR merges, or for a hand-back with no PR link, the run and its card leave the list (same limit as the plan's Open question; idea `past-plan-files`). An answered hand-back that is still pending keeps Open report on the reply card. With two pending plan-complete entries, the first one is the card and keeps its own title; only the last one is the hand-back. **Resolution:** 2026-12-15 — default recorded: the card and Files tab show only while the plan is a run; idea `past-plan-files` covers later reading; override anytime ([decisions.md](decisions.md#2026-12-15--open-report-only-while-the-plan-is-a-run-agent-default--override-anytime))
- `[2026-12-15 · PENDING · engineer → human · plan: file-viewer · slice: plan-fix]` decision: a short Board stream blip while the server stays up now reloads the viewer's open frame, and the reader loses the scroll position (PR #208 drops view ids when the stream is lost and when it returns). Dropping only on return would let a file picked in the gap (up to 30 s of backoff) still frame a dead id after a restart. **Resolution:** 2026-12-15 — default recorded: a blip reloads the open frame; override anytime ([decisions.md](decisions.md#2026-12-15--viewer-reloads-the-frame-after-a-stream-blip-agent-default--override-anytime))
- `[2026-12-15 · PENDING · orchestrator → human · plan: file-viewer]` gate 2 (plan-review-fail): final PR #207 round 2 still fails after the one fix pass (PR #208). Behind the Vite dev proxy (`pnpm dev`), an API restart shorter than the 5 s health check (a `tsx watch` restart takes about 3 s) is never reported as a stream loss, so the viewer keeps the dead view id and frames `{"error":"not found"}`; Open in browser stays on (`packages/web/src/view-client.ts:81-93`, `App.tsx:21`). `pnpm start` and the desktop app are fixed. Fix: detect a restart directly, for example a per-start server id in `/api/health` or the Board compared on each check, or ask for a new id when the view route answers 404; then fix `feature-details/file-viewer.md:45`. To unblock: approve one more fix pass and a round 3, or merge #207 as is with this as a known dev-only issue. **Resolution:** 2026-12-18 — the human approved one more fix pass ("fix again") and a round 3
- `[2026-12-15 · PENDING · orchestrator → human · plan: file-viewer]` plan file-viewer complete — final PR https://github.com/alvionlabs/openaflow/pull/207, review pass (round 3), 4 open entries sorted in the hand-back. **Resolution:** 2026-12-19 — final PR merged
- `[2026-12-15 · PENDING · engineer → human · plan: file-viewer · sprint: file-viewer · slice: D1]` someday (by design of Electron): in Electron 45 a frame's first load, set by the parent page through `src` or `srcdoc`, fires no `will-frame-navigate`, so desktop main never checks it. Only the navigations the frame starts itself (link clicks, `location`) go through `frameNavigateAction`. The viewer's own `src` is limited by the server's `frame-ancestors` header and by the page code that builds it (slice S1). Proved in the real app: with `about:srcdoc` denied, the real test still passed. **Resolution:** 2026-12-22 — dropped, by design of Electron, and the viewer's `src` is limited another way
- `[2026-12-15 · PENDING · engineer → human · plan: file-viewer · sprint: file-viewer]` someday (no repro alone): while several engineers ran `pnpm test` at once, two tests in files no slice touched timed out once: the `afterAll` hook of `packages/desktop/src/terminal/windows-jobs.test.ts` (30 s) and `board-service.test.ts` › transcript cache › "byte for byte" (30.6 s). Each passed when run alone and on a second full run. Update: the `board-service.test.ts` part is fixed (task-board-cache-test): the test made 4,132 disk calls in a row, and the new ones make at most 648. The `windows-jobs.test.ts` hook is still open. **Resolution:** 2026-12-22 — tracked in [known issue](known-issues/server-tests-fail-on-busy-machine.md)
- `[2026-12-15 · PENDING · reviewer → human · plan: file-viewer]` someday (hardening): in the desktop app, a script in a framed state file can open any http(s) URL in the system browser with no click (`packages/desktop/src/window/window-rules.ts`; Electron has no popup blocker, and `real-frame-links.test.ts` itself calls `window.open` with no user gesture). Needs: allow external opens only after a user gesture, or limit opens per frame load. The files are the repo's own workflow output. **Resolution:** 2026-12-22 — fixed in PR #237
- `[2026-12-15 · PENDING · reviewer → human · plan: file-viewer]` someday (product choice): the full-window viewer gets no board stream (`packages/web/src/App.tsx:75`), so it shows no `lost · retrying` or error banner while the API is down. Needs: a decision on whether the viewer shows the stream state. **Resolution:** 2026-12-22 — dropped, a small display limit
