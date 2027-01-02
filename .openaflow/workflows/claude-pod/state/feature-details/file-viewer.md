# In-app file viewer

## What it is

A plan run's documents open inside the app. The Files tab lists the run's report, design drafts, research, plan doc, and sprint docs. A task run has the tab once pod wrote a report for it. A click opens the viewer screen: a top bar, a list of the run's files in groups that open and close, and a frame that shows the file. On a page under 768 px wide, a dropdown above the frame takes the place of the list; the app's window is never that narrow. The plan-complete card has an **Open report** button. **Open in browser** opens the same file in the system browser. Parts: the server's view link and view route ([server.md](server.md)), the model's `stateFiles` and `runFiles` ([run-model.md](run-model.md)), the desktop link rules ([desktop.md](desktop.md)), and the Files tab, viewer screen, and card ([runs-and-pipeline.md](runs-and-pipeline.md)).

## How it works

- **Types.** The view types are `.html`, `.md`, `.css`, `.js`, `.png`, `.jpg`, `.jpeg`, `.gif`, `.svg`, and `.webp`. The model keeps the list as `VIEW_EXTENSIONS`. The server keeps it as `VIEW_TYPES` in `repos/view-files.ts`. `packages/server/test/view-types-agree.test.ts` checks that both lists hold the same extensions. A `.md` file is served as a rendered HTML page.
- **Size caps.** `viewCap(ext)` in `repos/repo-files.ts` is the one cap for the repo file list and the route. `.md`, `.html`, `.css`, and `.js` files can be 5 MB at most. The other types can be 20 MB at most. A bigger file answers 404.
- **State folders.** A repo without `.openaflow/` uses `pod-docs`. A set-up repo uses each workflow's `.openaflow/workflows/<name>/state`. A plan's folder is `plan.stateDir ?? 'pod-docs'`.
- **View link** (`POST /api/view`, `{ repoId, stateDir }`). The server finds the repo on the Board and checks that `stateDir` is one of its state folders and that the folder's real path is inside the repo. It answers `{ id }`: 32 lowercase hex characters from 16 random bytes. The same real folder gets the same id until the server stops. The ids live in memory (`createViewLinks()` in `start-server.ts`, built outside `buildApp`), so a restart ends all of them. The route needs the session token, as the action routes do.
- **View route** (`GET /view/<id>/<path>`). It serves the file from the id's folder. Each path segment is decoded once. The server checks the real path (after every link, symlink, or junction), the file type on the open handle, and the size cap. It reads the file at each request and never caches it. Any refusal answers `404 {"error":"not found"}`. The route answers every `/view` path itself, so none falls through to the page. The exact refusal list is in [server.md](server.md).
- **Headers.** Every `/view/` answer sends `Content-Security-Policy: sandbox allow-scripts allow-popups allow-popups-to-escape-sandbox; frame-ancestors <origins>`, `Cache-Control: no-store`, `Referrer-Policy: no-referrer`, and `X-Content-Type-Options: nosniff`. It sends no `X-Frame-Options`. The origins are the request guard's origins. The `sandbox` keeps `allow-same-origin` out, so the framed page has an opaque origin: its scripts cannot read the app's storage or call the API. Every other answer keeps `frame-ancestors 'none'` and `X-Frame-Options: DENY`.
- **Markdown page** (`http/markdown-page.ts`). `markdown-it` renders with `html: false` and `linkify: false`, so raw HTML shows as text. Links with `javascript:`, `vbscript:`, `file:`, or `data:` (except image data) lose their `href`. An absolute `http:` or `https:` link opens in a new window with `rel="noopener noreferrer"`. A relative link stays as written, so `../feature-details/x.md` opens in the frame. Fenced blocks, `mermaid` ones too, stay `<pre><code>`. The page loads no outside resource.
- **Repo file list.** For each state folder, `readRepoFiles` lists the plain files directly in `reports/`, `design-drafts/`, and `research/` by name only. A file in a subfolder is not listed. The watcher keeps these files, so a new report rebuilds the Board.
- **Model.** `RepoModel.stateFiles` holds the keys of the files directly in `plans/`, `plans/archive/`, `sprints/`, `sprints/archive/`, `reports/`, `design-drafts/`, and `research/`. `runFiles(model, plan)` turns them into the run's files, in four groups: report, design, research, and plan. The viewer hash is `#/<repoId>/<plan>/file/<encodeURIComponent(path)>`.
- **The report of a task** (`filesOfRun`). pod 0.30 and later write `reports/task-<slug>.html` after the merge, when you ask for it. It is the one file of a task run. On a plan run, the reports of the tasks beside the plan come after its own. In a set-up repo with several workflows, a task's report is looked for in each state folder, and the first one counts.
- **Files tab.** A plan run, and a one-off run with a report, has a Files tab between Log and Terminal. A repo row has none. It lists the groups under the headings Report, Design, Research, and Plan. Each row links to the viewer hash and shows the name with the path in Geist Mono under it. An empty run shows "No files yet."
- **Viewer screen.** The screen takes the full window with no sidebar. It asks `POST /api/view` once for each repo and state folder, and asks again after the Board stream is lost or comes back (a possible restart). Then it frames `/view/<id>/<path>`, each segment encoded. The frame has `sandbox="allow-scripts allow-popups allow-popups-to-escape-sandbox"` and `referrerpolicy="no-referrer"`. The top bar has a back link (a chevron and the run's name) and **Open in browser**, which opens the frame's absolute URL: in a new window in the browser build, and through the shell's `openViewFile` in the desktop app. A navigation inside the frame changes neither the hash nor the list.
- **File list** (`ViewerFiles.tsx`, on the parts in `components/ui`). From a 768 px page, a 208 px list that scrolls by itself sits left of the frame. Each group's heading button shows a chevron and the file count, and hides or shows its rows. Under 768 px, a full-width button with the open file's name opens a menu of all groups and files, also the groups that are closed in the list. With no open file in the run, the button reads "Choose a file". A run with no files shows neither form. `ViewerScreen` measures its `app` container with a `ResizeObserver` and gives `ViewerFiles` a `narrow` prop. Before the first measure, at a width of 0, and with no `ResizeObserver`, it reads as wide. A switch closes an open menu, keeps the closed groups, and never mounts the frame again, so the file does not reload.
- **Height.** Wide: the screen is exactly as high as the window, and the page does not scroll. Narrow: the page scrolls down, and the frame is at least 80% of the window's height.
- **Closed groups** (`group-memory.ts`). `localStorage` `openaflow-viewer-closed` holds a JSON array of the closed groups' kinds, for all runs. Only a click on a heading writes it. Each write reads the stored array again and changes one kind, so two windows keep each other's choice. The open file's group opens by itself, at the start and when the open file changes, and the stored value does not change. A value that can't be read, or storage that throws, means all open.
- **Open report.** When a plan is complete and `runFiles` lists a report, the plan-complete card gets an **Open report** button that goes to the report's viewer hash. On the hand-back card it comes first, with **Answer** after it. On another card, the card's own button stays first.
- **Desktop.** `newWindowAction` sends a frame's `_blank` link to a same-origin `/view/` URL to the system browser. `frameNavigateAction` rules every navigation of a frame that is not the main frame ([desktop.md](desktop.md)). A framed file opens the system browser only after the user's own click or Enter in the frame, once per press (the click rule there). In a plain browser, the browser's own pop-up blocker decides.
- **Dev.** `pnpm dev` proxies `/view` to the API and keeps `frame-ancestors 'none'` on the page. `pnpm preview` has no proxy.

## On screen

How it looks and behaves. The rules that every screen shares are in `DESIGN.md`.

- When the file viewer's page is under 768 px wide (`@3xl/app`), a dropdown above the frame takes the place of the file list.

## Why it's this way

- **A view id, not the token** (plan Q5 a). A frame cannot send the token header, and a token in the URL would leak to the framed page. The id gives read access to one state folder and to nothing else.
- **Sandbox with scripts on** (Q5 a, Q6). Design pages and Mermaid overviews need scripts. With no `allow-same-origin`, the scripts cannot reach the app or the API. This is the one exception to the rule that every web answer sends `frame-ancestors 'none'`: a `/view/` page holds no token and cannot call an action.
- **The id covers the whole state folder**, so a report's relative links and screenshots work in the frame.
- **The server renders Markdown** (Q7), with raw HTML off, so links between Markdown and HTML files work.
- **Open in browser uses the same `/view/` link** (Q8). In the desktop app, it has its own checked call, because main can't tell the button's `window.open` from a framed script's.
- **One cap for the list and the route.** A file the list shows must open, and a file the route refuses must not show. `viewCap` is the only place with the numbers.
- **Plan runs only.** One-off runs write no files of their own.
- **No cache.** An updated report shows on reload.

## Watch out

- **Any program on this PC that learns a view id can read that repo's state folder** until the server stops. This is a one-way door that the human chose (Q5 a, Q6). The id is random and in memory.
- A view link is not a safe link to share. It works only on this PC, only while the server runs, and an id ends at a restart.
- A framed script cannot read the API answer: the opaque origin sends no `Access-Control-Allow-Origin`. With `guardReads` (the desktop app), a framed `GET /api/board` with no token answers 403. In dev and a plain `pnpm start`, the GET passes the guard, and only the missing CORS header keeps the answer from the script. A `POST` from the frame sends `Origin: null` and answers 403.
- A `/view/` path must never become a disk path by text. The route splits it into segments, refuses any that is empty, `.`, `..`, or holds `/`, `\`, `:`, NUL, or a control character, and checks the real path after links. Dot segments are also removed by URL parsing before the route.
- Ids are folded for case on a file system that ignores case, so two spellings of one folder get one id.
- A draft belongs to the longest plan slug of its folder: `ui-rework-look.html` goes to `ui-rework`, not to `ui`.
- A file in a subfolder of `reports/`, `design-drafts/`, or `research/` is not listed and gives no rebuild.
- In Electron 45, a frame's first `src` load does not pass through `will-frame-navigate`. The rules cover the navigations after it. The viewer frames only `/view/` paths, so the first load is safe.
- After an API restart, the page forgets its view ids when the stream is lost and when it returns, so a frame never uses a dead id. The new ask then gets `bad token`, and the viewer shows the Reload words. A short stream blip while the server stays up also reloads the open frame, and the reader loses the scroll position. Under `pnpm start` the stream notices a loss at once. Behind the dev proxy, the stream can look open after the API stops, so the page relies on the health check.
- The health check runs on the first Board of each stream, and then every 5 s. A failed check is a loss. A check that names another server start (`X-OpenAFlow-Start`, [server.md](server.md)) is also a loss, because a `tsx watch` restart can end before any check fails. Until that check, an open frame can show the server's `{"error":"not found"}` for up to 5 s. Then the viewer corrects itself with no click. A server that sends no start id gives only the failed-check rule.
- The page gets no click from a press inside the frame. While the dropdown is open, Base UI covers the page, so a press over the frame closes the menu and does not reach the framed page. The frame can also take the focus by itself, and then the page hears only the window's `blur`. So the menu closes on `blur` too, also when you go to another window.
- What the list shows can differ from what is stored: a group stored as closed shows open while it holds the open file. Save one group at a time, never the whole set that shows.
- The 768 px width is in two places, both in `ViewerScreen.tsx`: `WIDE_FROM`, for the form, and the `@3xl/app` classes, for the layout. Change both together.
- In the desktop app, a touch tap or a Windows UI Automation press (a screen reader's) on an off-origin link in the frame does nothing, and so does Space on a framed button that opens a page. Open in browser takes any press. The reasons are in [desktop.md](desktop.md#watch-out).
- `pnpm preview` has no `/view/` proxy: the viewer needs `pnpm dev` or a production start.
- Tests build temp paths from `realpath(mkdtemp(...))` (known issue `temp-paths-resolve-differently`).

## History

- 2026-12-15 · file-viewer V1: the view link, the view route, the headers, and the Markdown page.
- 2026-12-15 · file-viewer R1: the repo file list names the files of `reports/`, `design-drafts/`, and `research/`, and the watcher keeps them.
- 2026-12-15 · file-viewer M1: `stateFiles`, `runFiles`, `VIEW_EXTENSIONS`, and the viewer hash.
- 2026-12-15 · file-viewer D1: the desktop frame and new-window rules.
- 2026-12-15 · file-viewer P1: the dev proxy for `/view/`, and the `document` and `external` icons.
- 2026-12-15 · file-viewer wave 1 fix: one size cap for the list and the route (`viewCap`).
- 2026-12-15 · file-viewer K1: this file, and the test that the type lists agree.
- 2026-12-15 · file-viewer T1, S1, C1: the Files tab, the viewer screen, and Open report on the plan-complete card; wave 2 fix: the back chevron.
- 2026-12-15 · file-viewer review fix (PR #208): the viewer asks for a new view id after the stream is lost or returns, so a restart shows Reload, not the server's 404 JSON.
- 2026-12-15 · file-viewer plan report: what shipped, proof, and open items · [report](../reports/file-viewer.html), PR #207
- 2026-12-18 · file-viewer fix 2: a restart that no health check saw fail now counts as a stream loss, by the server's start id. So the viewer leaves the dead view id within 5 s behind the dev proxy.
- 2026-12-19 · shadcn-base V1: the rail is now a list of groups that open and close, with the closed ones remembered, and a dropdown at 820 px and below. It is the first screen part on the shadcn components.
- 2026-12-20 · shadcn-migration (sprint shadcn-controls) · the viewer's dropdown lost its focus ring, so every menu shows only the gray fill; the viewer takes the stock Lucide icons · [report](../reports/shadcn-migration.html), PR #218
- 2026-12-22 · shadcn-layouts (sprint layouts-other-screens) · changed: the viewer is Tailwind classes, and `viewer.css` is gone. The list shows from a 768 px page (was over 820 px), so the 800 px minimum window shows it. A long run name is cut, and **Open in browser** stays in the window · [each visible change](../design-drafts/shadcn-layouts-changes.html)
- 2026-12-22 · task-frame-open-click · changed: in the desktop app, a framed file's script can't open the system browser by itself. It needs the user's click or Enter in the frame.
- 2027-01-02 · task pod-0-34-0 · added: the report of a task opens from its run's Files tab.
