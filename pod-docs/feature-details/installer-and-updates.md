# Installer and updates

## What it is

`pnpm package` builds a per-user Windows installer. A pushed version tag on a green commit of `main` runs a workflow that checks the installer and publishes a GitHub Release. An installed app finds a new release, downloads it, and asks before it restarts. No agent publishes anything. There is no install note until the first release ([decision](../decisions.md#2026-12-24--no-install-note-before-the-first-release-human)).

## How it works

- **Package.** One-click NSIS, no admin rights, a Start-menu entry and an Installed apps entry named `OpenAFlow`, no desktop shortcut. The installer is `openaflow-setup-<version>.exe`, the exe `OpenAFlow.exe`, the app ID `com.alvionlabs.openaflow`, and the install folder `%LOCALAPPDATA%\Programs\openaflow`. The update feed is the GitHub releases of `alvionlabs/openaflow`. `resources/app.asar` holds `dist/main.cjs`, `dist/preload.cjs`, `assets/`, and `package.json`. `resources/server` holds the bundle. `resources/pty-host` holds the pty host's bundle and `node_modules/node-pty` (its `package.json`, `LICENSE`, `lib/`, and only the build platform's prebuilt binaries, no `.pdb`), outside the asar, because a native `.node` file can't load from inside one. `resources/hooks-plugin` holds the hooks plugin (`.claude-plugin/`, `hooks/`, `scripts/record.sh`), also outside the asar, because `claude` reads it by path. `resources/workflows/claude-pod` holds the workflow plugin (`.claude-plugin/`, `skills/`, `agents/`, `docs/`, `LICENSE`), copied with its dot folders from `packages/workflow/dist/claude-pod`, which `pnpm build` makes. `pnpm package` stops with `run pnpm build first: packages/workflow/dist/claude-pod is missing` when it is absent. The release check lists its `plugin.json`, `LICENSE`, and the template README as parts, and fails when any file under `resources/workflows` has `pod-docs` in its path or text (`checkNoPodDocs`). It also fails when `resources/workflows/claude-pod` is not the same tree as `packages/workflow/dist/claude-pod` (`checkWorkflowCopy`: every file's bytes and every folder), on Linux and Windows. A `.gitkeep`, and a folder that holds nothing else, don't count: electron-builder skips every `.gitkeep` in each copy it makes (builder-util `fs.js`), the AppImage stage too (`appImageUtil.js`), and no setting keeps them. So the packaged template has no `plans/`, `sprints/archive/`, `ideas/`, or `feature-details/`; Setup makes them (`TEMPLATE_FOLDERS` in `setup-routes.ts`, [actions.md](actions.md)). On Linux, `pnpm package` makes one x64 `openaflow-<version>-x86_64.AppImage` and `latest-linux.yml` (no separate blockmap: the AppImage holds its own), from `release/linux-unpacked` with the executable `openaflow`; on Windows it also leaves `release/win-unpacked`. On any other system it stops with an error before it builds. The AppImage's icons come from `packages/desktop/build/icons`. `THIRD-PARTY-NOTICES.txt` comes from each bundle's esbuild metafile, plus the packages a bundle requires from outside it (node-pty). xterm's packages ship no licence file, so their text is an override with the xterm.js repo's `LICENSE`. A package with no licence file and no override stops the step. claude-pod is one more entry, `claude-pod <version>` with its MIT `LICENSE` (`workflowNotice`).
- **After the install.** A normal install opens the app (`runAfterFinish`). A silent install stays closed, so a proof never starts the app with no temp env. The update path is silent with `--force-run`, which starts its one new copy, as it always did. The template rule is `${ifNot} ${Silent} ${orIf} ${isForceRun}` in `installSection.nsh`, and `build-config.test.ts` fails if a new electron-builder changes it.
- **Release.** `release.yml` runs on a tag `v<major>.<minor>.<patch>` that equals `version` in `packages/desktop/package.json`, or by hand as a dry run that publishes nothing. Job `check-main` runs first. Jobs `build` (Windows) and `build-linux` (Ubuntu) have a read token: each runs `pnpm verify`, `pnpm package`, and `pnpm release:check`. Job `check-files` needs both, and checks the names of the five files. Job `publish` needs `check-files`, runs only for a pushed tag, has the write token, runs no repo code, and publishes five files: the installer, its blockmap, `latest.yml`, the AppImage, and `latest-linux.yml`.
- **Check.** On Windows, `pnpm release:check` checks the size, `latest.yml`, and the blockmap, then installs, starts, and uninstalls the app. `pnpm test:install` runs the longer proofs. Each ends with `state diff: []`. On Linux it checks the AppImage's size and the sha512 in `latest-linux.yml`, unpacks the AppImage to check `main.cjs` (no test feed, no test hooks) and the parts outside the asar, starts it with temp folders (`APPIMAGE_EXTRACT_AND_RUN=1`, so no FUSE), waits for `/api/health`, ends it with SIGTERM to its main process, and ends with `processes left: []`. Processes count by their executable's path, never by name, so a real OpenAFlow on the same machine is safe.
- **Update.** Only in a packaged app. On Linux, only when the app runs from its AppImage (`APPIMAGE` is set): from `linux-unpacked`, or with no `APPIMAGE`, it makes no updater, checks nothing, and logs one line, `openaflow desktop: update off: not started from an AppImage`. First check 30 s after the app starts, then every 6 h. It doesn't wait for the server. Restart now first asks the quit question (`ctx.endSessions()`), before it stops anything. No live hosted session: no question, and the restart goes on. Cancel, or a question that fails: like Later, with the log line `openaflow desktop: update <version>: kept, sessions are active`; no check runs and no box opens while the question is open. Quit and end sessions: the sessions end under the Ending overlay, then the restart goes on. After the server failed for good, `endSessions()` asks nothing and ends the sessions. After Restart now, the app quits if it still runs 2 minutes after the call to the installer (`INSTALL_LIMIT_MS`). `autoDownload` on. `autoInstallOnAppQuit` and `allowDowngrade` off.
- **Last chance.** When the server fails for good, the app checks at once after the error box. The box says so only when a check runs: not in an unpackaged app or a build with no feed. The check asks again for a version that got Later earlier in this run. A failed check still asks for the newest version that downloaded in this run, but not when any check in this run started the download of another version: electron-updater deletes the older installer before it downloads the newer one. Only a finished download clears this. No update, a failed check with no download, Later, or a Cancel of the quit question: it quits. Restart now: it installs. A version kept by a Cancel earlier in this run asks again, as a Later does. The check and the download have 10 minutes (`LAST_CHANCE_MS`). An open box has no limit, so the app never quits while the user chooses. The tray stays, so Quit works the whole time.
- **Second launch during the last chance.** A second launch or the tray's Open ends the wait. The app quits and starts a fresh copy (`app.relaunch`), which tries the server again and shows the window, also after a login start. Only the first click relaunches: each `app.relaunch` call starts one more copy. While a box is open or a Restart now runs, it does nothing: the box is on the screen, and the installer starts the new copy.

```mermaid
flowchart TD
  T[Check is due] --> A{Newer release?}
  A -->|no, or an error| Q[One log line with no URL; wait for the next check]
  A -->|yes| D[Download in the background, check sha512]
  D -->|fails| Q
  D -->|done| B[One box: Restart now or Later]
  B -->|Later| L[Install nothing; the next launch asks again from the cache]
  B -->|Restart now| E{A hosted session is live?}
  E -->|no| S[Stop the server, drain, then quitAndInstall]
  E -->|yes| K[The quit question: Quit and end sessions, or Cancel]
  K -->|Cancel| C[Install nothing; log kept, sessions are active; the next launch asks again]
  K -->|Quit and end sessions| X[End every hosted session under the Ending overlay]
  X --> S
  S --> I[Installer ends what runs from the install folder, by process ID, with no tree]
  I --> N[Installer starts the new app]
```

**Example.** A proof installs 0.1.0 and serves 0.1.1 from `http://127.0.0.1:3111/`. The app finds it and logs the ask. On `restart`, it stops the server and quits. About 25 s after the feed's answer, the same install folder runs 0.1.1 (Windows reports `0.1.1.0`) and health answers. A detached `fake-claude` run (a resumed `-p` run, not a hosted session), `config.json`, and the Start at login value all stay.

**Logic lives in:** `packages/desktop/src/updates/update-sequence.ts`; `packages/desktop/scripts/build-config.ts`, `release-rules.ts`, and `install-check.ts`; and `.github/workflows/release.yml`.

## Why it's this way

- **Unsigned, with `verifyUpdateCodeSignature: false`.** Friends won't rebuild, and an unsigned build needs the check off. Turned down for now: signing, which waits for the next plan. Trade-off: nothing proves who published an update, so the GitHub account is the trust boundary. Signing comes before a public launch.
- **Only the human's tag publishes.** The sprint contract replaced the plan's two throwaway test releases with a local feed. Trade-off: the GitHub path stays unproved until the first two tags.
- **`openaflow` as the packaged name.** It names the install folder and the updater's cache folder. NSIS's `--delete-app-data` removes `%APPDATA%\<name>`, and `%APPDATA%\<product name>` (`OpenAFlow`), so neither may be the server's config folder, `openaflow-server`. `build-config.test.ts` checks it against `CONFIG_DIR_NAME`.
- **The server stops first on Restart now.** The installer's `Stop-Process` would end it with no drain.
- **Restart now asks the quit question first.** The install quits the app, and a quit ends every hosted session, dev servers too. So Restart now asks the same question as a quit, before the server stops, and a Cancel keeps the sessions and this version, as Later does. The windows stay while the sessions end, so the Ending overlay shows. Turned down: install anyway and let the quit ask, because the server would already be gone on a Cancel; and skip the question, because the user would lose unsaved work with no warning.
- **The updater doesn't wait for the server.** A release whose server can't start on a machine must still get its fix. Recovery code that needs the failing part can't run. See [the research](../research/updater-independent-of-server.md).
- **A fresh start for a second launch during the last chance.** The old copy holds the single-instance lock and a dead page. Showing that page helps nobody. A relaunch retries the server, and the user asked for the app. Turned down: ignore the launch, because the user then sees nothing.
- **One place for the release repo.** `RELEASE_REPO` in `update-sequence.ts` names the owner and the repo. `build-config.ts` takes `publish` from it, and the error box's Releases link comes from it.
- **The test feed is compiled out.** A build-time flag removes it from every shipped build, and `release:check` refuses a build that holds its text.
- **The test hooks are compiled out.** `__OPENAFLOW_TEST_HOOKS__` keeps `globalThis.__openaflowTest` only in the Electron harness's bundles and in `pnpm package --test-hooks`. `release:check` refuses a `main.cjs` that holds `__openaflowTest`.

## Watch out

- **electron-builder drops `.gitkeep` and `.DS_Store` in every copy, and nothing brings them back.** A folder that holds only a `.gitkeep` vanishes from the package, also when an `afterPack` hook writes it back: the AppImage stage copies `linux-unpacked` again with the same walk. Setup makes the template's empty folders instead. `init`'s own copy of its scaffold in the installed app still lacks them.
- **A proof reaches the installed app's API only through its page.** The page holds no token, and every read and action from outside gets `403 bad token`. So a proof starts the exe with `--remote-debugging-port` (`devtoolsArg`) and sends each request through the preload's `window.openaflow.request` over CDP (`packages/desktop/test/installed-page.ts`). A `--hidden` start has no page: a second launch shows the window first, as the tray's Open does.
- **Start the app's exe with `windowsHide: false` in a proof.** `windowsHide` starts it with SW_HIDE, and Windows applies that to the first `ShowWindow`, so the window never shows on a sound app. The exe has no console, so nothing extra opens. `hidden-processes.test.ts` allows this only in the files it names. After a failed `installed app runs`, the next tests fail too: that test throws before it stops the app, so the app keeps the lock and later launches exit at once.
- **Quit and update must never tree-kill.** electron-builder 26.18.1 uses `Stop-Process -Id` or `taskkill /IM`. `build-config.test.ts` fails if a bump adds `taskkill /T`. Hosted sessions end before that, through the quit question.
- **Restart now's question is unproved on the real path.** No proof drives a packaged app with a feed and a live session: the update proof runs on Windows with no hosted session, and the Electron harness runs unpackaged, with no updater. `update-sequence.test.ts` holds the order with fakes.
- **No tag has run the release workflow yet.** A dry run (`gh workflow run release.yml --ref <branch>`) on `main` passed on 2026-12-03, before `check-main` was added. Still unproved: `check-main` on GitHub, `gh release create`, and the GitHub provider.
- **The green-`main` check is in the tagged commit's own `release.yml`.** GitHub runs the file of that commit. So a tag on a commit from before 2026-12-23 runs with no check: tag only new commits on `main`.
- **Never put a workflow input or ref on a `pnpm` command line.** pnpm passes a root script's extra arguments through a `cmd.exe` or `sh` line, so a quote in the value ends the argument and the rest runs as a command. `release.yml`'s tag step runs `pnpm release:check --tag-from-env`, and the script reads `TAG`, `EVENT`, and `DISPATCH_TAG` from env. `release-workflow.test.ts` pins that command and its env, and runs the step with one such input.
- **Open queue item (before hosting):** no Electron fuses are set, so `ELECTRON_RUN_AS_NODE` still works on the shipped exe.
- A real install makes `refuseRealInstall` stop every proof. Uninstall first.
- `pnpm package --test-feed` and `pnpm package --test-hooks` are for proofs only. Never upload their files.
- An uninstall leaves `%LOCALAPPDATA%\openaflow-updater`, about 122 MB. It keeps `%APPDATA%\openaflow-server`, and the old config folder that the first start copied from.
- `quitAndInstall` often emits `error` and doesn't throw, so the flow treats that as a failed install: it logs and quits.
- On a check, electron-updater emits `update-downloaded` again for a version that is in its cache. The last chance relies on this to ask again, and asks from its own record when the check fails. It skips that record when any check in this run started another version's download, until the next download finishes, because `getValidCachedUpdateFile` empties the pending cache on a sha512 mismatch before the new download starts.
- A Restart now can come during the server's first launch, because the updater no longer waits for the ready. The host sends the stop before the ready and ignores a late ready. `update-sequence.test.ts` holds this with the real host.
- The templates match a process by `StartsWith($INSTDIR)`, so an exe in a sibling folder with that prefix also ends.
- The local proof shows the full-download fallback, not a differential download.
- This machine has Developer Mode on, so "no Windows setting needed" for electron-builder isn't proved.

### Release checklist: the workflow version

The app ships the claude-pod version that `packages/workflow/workflow.lock.json` pins. Bump it only when you want a new version: run `pnpm bump-workflow <tag>`, then `pnpm build`. Then smoke `init`, `plan`, and `task` in a test repo with that build, before you tag the release.

### First release: the human's hand-off

1. Set `version` in `packages/desktop/package.json` in a PR into `main`, and merge it. Before the first tag, run the dry run once and watch it pass: `gh workflow run release.yml --ref main`. It builds and checks both systems and creates no release. See `pod-docs/codebase-structure.md` (## CI).
2. Wait until the `pod-ci` run of that merge on `main` is green: `gh run list --workflow pod-ci.yml --branch main --event push`. A newer merge cancels it: then rerun it with `gh run rerun <id>`, or tag the newer commit. On an up-to-date `main`, run `git tag v<version>`, then `git push origin v<version>`. Watch the `release` workflow until it passes. Its first job, **check-main**, stops a tag on any other commit and says what to do. Once that is done, run `gh run rerun <release run id>`.
3. On a machine with no OpenAFlow, download `openaflow-setup-<version>.exe` from Releases, click through SmartScreen (`More info`, `Run anyway`), and open the app from the Start menu.
4. Set a higher `version`, merge it, and repeat step 2.
5. Leave the app open. Within 30 s of its next start, or 6 h while it runs, it opens the box. Choose `Later`, and open the app again: it asks again. Choose `Restart now`: it installs and opens on the new version.
6. To uninstall: Settings, Apps, Installed apps, OpenAFlow, Uninstall.

To pull a bad release, delete it on the Releases page, then tag a higher version. Friends who already updated stay on the bad one until then, because the updater never moves down.

## History

- 2026-11-03 · installer-and-updates P1 · the per-user installer, the app icon, the licence notices, and the install proof · [PR #80](https://github.com/iamphduc/pod-board/pull/80)
- 2026-11-03 · installer-and-updates U1 · auto-update, the test feed, and the local two-version proof · [PR #82](https://github.com/iamphduc/pod-board/pull/82)
- 2026-11-03 · installer-and-updates R1 · the release workflow, its local check, and the install note · [PR #82](https://github.com/iamphduc/pod-board/pull/82)
- 2026-11-03 · windows-app · final PR #83, verdict fix at round 2 · [report](../reports/windows-app.html)
- 2026-11-04 · fix-late-merge-continue · a normal install opens the app. A silent install still stays closed.
- 2026-11-04 · fix-late-merge-continue · fixed: `proof-install` failed its window check since 2026-11-03 (`b32d1a2`), when `windowsHide: true` reached the proof's app start. A login start's no-window check also meant nothing while that flag was on.
- 2026-11-05 · fix-rename-open-aflow · renamed: the app is Open AFlow. New installer and exe names, app ID, install folder, updater cache folder, and the update feed at `alvionlabs/open-aflow`.
- 2026-11-05 · fix-rename-internals · renamed: every internal name is `open-aflow`; the server's config folder is `%APPDATA%\open-aflow-server`, copied once from the old folder.
- 2026-11-09 · repo rename · the update feed and the release link use `alvionlabs/openaflow`, the GitHub repo's new name.
- 2026-11-09 · rename to OpenAFlow · renamed: the app is OpenAFlow, with no space: `OpenAFlow.exe`, the `OpenAFlow` Start-menu and Installed apps entries, `openaflow-setup-<version>.exe`, and the install folder `%LOCALAPPDATA%\Programs\openaflow`.
- 2026-11-11 · queue entry 118 · the updater starts with the app, not at the server's first ready. When the server fails for good, the app checks once before it quits.
- 2026-11-11 · task-fix-updater-last-chance · the last chance asks again for a version put off with Later, gives an open box no limit, and quits 2 minutes after an install that doesn't quit the app. A second launch or the tray's Open during the last chance starts a fresh copy. The error box names the check only when one runs. The Releases link and `publish` share one repo name.
- 2026-11-15 · session-life U2 · Restart now asks the quit question first. Cancel keeps the sessions and the version, as Later does; a confirm ends the sessions, then the restart goes on.
- 2026-11-24 · default-workflow D1 · the package ships `resources/workflows/claude-pod`, with its notice, its install-check parts, and a `pod-docs` leftover check; the bump step is in the release checklist.
- 2026-11-24 · default-workflow plan fix · fixed: Setup in the installed app makes the template's empty folders, which the package drops with their `.gitkeep` files; the release check compares the packaged workflow with `dist/claude-pod`.
- 2026-11-30 · task-release-dry-run · `release.yml` runs by hand as a dry run: both builds, the tag check against an input or `v<version>`, and a new token-free `check-files` job that checks the five file names. Only a pushed tag starts `publish`.
- 2026-12-07 · task-action-token fix · the install and update proofs send their reads and actions through the installed app's page over CDP, and the install proof checks that the page holds no token
- 2026-12-23 · task-ci-on-main · a pushed tag publishes only from a commit on `main` whose `pod-ci` run succeeded (`check-main`, before the builds). A dry run still works from any branch.
- 2026-12-23 · task-faster-unit-tests · tests only: the tag step runs with 3 inputs per build job, not 18. The 15 malicious ones are now one: with the old bug put back on Linux, all of them still passed, and the check of the command's text failed.
- 2026-12-26 · run-from-board · no detached `claude -p` run outlives a quit or an update any more · [report](../reports/run-from-board.html)
