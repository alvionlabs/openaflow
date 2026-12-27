# Sprint: layouts other screens

_From plan: pod-docs/plans/shadcn-layouts.md · Slug: layouts-other-screens · Status: archived · Generated: 2026-12-21_

## Status board

| Wave | Slice | Title | Branch | PR | Status | Confidence | Depends on |
|------|-------|-------|--------|----|--------|------------|------------|
| 1 | D1 | Wave board and engineer view on classes | layouts-other-screens-D1 | merged | done | medium | — |
| 1 | V1 | Viewer on classes, with one narrow switch at 768 px | layouts-other-screens-V1 | merged | done | medium | — |
| 1 | C1 | Settings and the setup check on classes | layouts-other-screens-C1 | merged | done | medium | — |
| 2 | X1 | Delete the old CSS, the `old` layer, and the old names | layouts-other-screens-X1 | merged | done | medium | D1, V1, C1 |
| 3 | Z1 | Tailwind rules, docs, the change page, and the full check | layouts-other-screens-Z1 | merged | done | medium | X1 |

## Shared contract

This contract wins where `DESIGN.md` or a feature doc still describes the old CSS. "Default" marks an agent default that the human can override.

### 1. Rules for every slice
- The look stays somewhat the same (plan, **Look**). Behavior, words, roles, keys, and focus rules stay, except where a slice says otherwise.
- Classes go in the markup. A repeated pattern becomes a component or a `cva` variant set. No `@apply`, and no viewport width query, in CSS or in `matchMedia`. The stock `sm:` and `md:` classes in `components/ui` stay.
- Write each class string whole, only in `.tsx` files, never built from parts. Map a state to classes with `cva` or a constant named `*Class`, and join with `cn()`: the lint misses an array joined by hand. It also misses a conflict between two arguments of one `cn()`, so check that by eye.
- Use stock sizes. Exception: 13 px text is `text-[0.8125rem]`.
- Each heading sets its own size, weight, line height, and letter spacing with classes.
- **Wave 1 edits no file in `theme/`**, except `connectors.css` (D1). Each wave 1 slice deletes its own screen's CSS file and stops using every class of `base.css`: `chip`, `status`, `s-*`, `card`, `k-*`, `frame`, `muted`, `mono`, `eyebrow`. The lint still accepts those names until X1, so search for them by hand.

### 2. Color names
Use only shadcn's names, `line`, and the status names. Never read an old name.

| Old | Use |
|-----|-----|
| `--bg`, `--fg`, `--surface`, `--focus` | `background`, `foreground`, `card`, `ring` |
| `--raised`, `--hover`, `--faint` | `raised`, `hover`, `faint` |
| `--border-strong` | `line` |

The status colors (`blocked`, `needs-you`, `running`, `ready`, `idle`) are for dots, marks, and borders, never for text. Red text is `destructive`.

### 3. Containers
`@container/app` is the page. `@container/main` is the main column: the run, wave board, and settings screens already sit in it. An element can't query itself, and a container needs a stretching or explicit width.

| Old query | New: the narrow side applies below |
|-----------|------------------------------------|
| 820 px viewport: the engineer view's two columns stack | `@2xl/main` (672 px). Default |
| 820 px viewport: the viewer's files become a dropdown, and the page scrolls down | `@3xl/app` (768 px). Default, from the plan's **Look** |

So the engineer view keeps two columns at 1280 px, also with a 400 px sidebar, and stays stacked at 800 px. The viewer shows its list at the 800 px minimum window, where it had the dropdown: a visible change. The setup check and settings have no narrow rule.

### 4. Shared parts (built, in `packages/web/src/components/`)
Read each file for its props.
- `Status` (`tone`, `still?`): the dot and word. It breathes for `s-run`, not under reduced motion. `Chip` wraps it.
- `DotLine` (`tone`): a reason or an error with its dot. It has no `role` by default.
- `FieldError` (`id`): the red line under a field, with `role="alert"`.
- `Eyebrow`, `Card`, `Tag`, `Facts`, `ModalAlert`.
- Each takes `className`, merged with `cn()`, so the caller's class wins.

### 5. Hooks for tests
- Tests find a part by role, name, or words, and else by `data-slot`: never by class, exact markup, or attribute order. `packages/web/test/markup.ts` has `partsIn`, `partIn`, and `statusesIn`. A part that needs a hook takes its old class name as its `data-slot`.
- A boolean hook is present or absent, never `"false"`.

### 6. Layers and element rules
- **End state (X1):** the layers are `theme, base, plain, components, utilities`. `base.css` is gone.
- Its element rules (page, `h1` to `h3`, `p`, links, `:focus-visible`, reduced motion) move to `@layer base` in `index.css`, with the same effect. They style every screen, so a plain delete would change the run screen.
- Plain CSS stays only in `theme/plain/`: `connectors.css` and `terminal.css`, found by `data-slot`. The component imports the file.

### 7. Checks and the change record
- Check Light, Dark, and System at 1280 and 800 px. No 375 px check (plan, **Out of scope**). Nothing scrolls the page sideways.
- Use the Smoke recipe with a fixture copy.
- D1, V1, and C1 take screenshots before and after. For each visible change, save a cropped pair in `pod-docs/design-drafts/shadcn-layouts-changes/<slice>/`, and one line on why in that folder's `notes.md`. No visible change: `notes.md` says so. The repo is public: use fixture data only, with no local path or user name in a picture.
- `pnpm test:electron` needs `pnpm build` first. These runs take turns through a lock.
- No slice edits `pod-docs/features.md`.

## Per-slice detail

### D1: Wave board and engineer view on classes
- **Scope:**
  - **Wave board:** move the board, its filters, columns, and cards to classes, and delete `board.css`. Keep the column widths (220 px at least, 40 px apart) and the sideways scroll inside the board's own frame.
  - Replace the joined `cardClass` array with `cva` or `cn()`. This settles the K1 entry of 2026-12-21 in the queue. Delete `CARD_EDGE` and its `k-*` names: they draw nothing.
  - A card's hooks: `data-critical` and `data-dim`, beside today's `aria-current`. Where states meet, the open card's border and fill win, then the critical border, then the hover border. A dimmed card stays dim, also when it is open. All text on the open card has the foreground color.
  - A filter stays the stock `Toggle`, with `Status` and the count in it.
  - The lines go to `theme/plain/connectors.css`, under `data-slot="board-lines"`, with `data-critical` on a critical path. Today's widths stay.
  - **Engineer view:** move it to classes, and delete `engineer.css`. It stacks by §3. It also shows in a fix run's Log tab, so check both places. The timeline box still scrolls from its bottom.
  - Not in scope: `board-view.ts` rules, the timeline loader, and `LogTab.tsx`.
- **Files owned:** `packages/web/src/screens/board/{BoardScreen.tsx,board.css,board-view.ts,board-screen.test.ts,board-view.test.ts}`, `packages/web/src/screens/engineer/{EngineerView.tsx,engineer.css}`, `packages/web/src/screens/engineer/engineer-screen.test.ts` (new), `packages/web/src/theme/plain/connectors.css`, `packages/desktop/test/real/real-layout.test.ts`, `pod-docs/design-drafts/shadcn-layouts-changes/D1/` (new)
- **Success criteria:**
  - `[test]` Each filter holds its `data-tone`, word, and count; pressed filters dim each card whose state is not picked, and no card is dim with no filter on — packages/web/src/screens/board/board-screen.test.ts › a filter dims the cards it leaves out
  - `[test]` Only the open slice's card is `aria-current`; the longest chain's cards, and only those, are `data-critical` — packages/web/src/screens/board/board-screen.test.ts › the open card and the critical path
  - `[test]` A click, Enter, and Space open a card, and Escape closes it — packages/web/src/screens/board/board-screen.test.ts › cards open and close by keys
  - `[test]` No engineer, no transcript, loading, and a failed load each show their line — packages/web/src/screens/engineer/engineer-screen.test.ts › one line for each empty state
  - `[test]` A failed reload keeps the last rows under a `stale` status in the `s-you` tone — packages/web/src/screens/engineer/engineer-screen.test.ts › a failed reload keeps the timeline
  - `[test]` A result has its word and tone, for ok and for failed; a row with no result has none — packages/web/src/screens/engineer/engineer-screen.test.ts › timeline results
  - `[test]` In the real app, the open card's status has the text color — packages/desktop/test/real/real-layout.test.ts › the open card on the wave board shows its status in the text color
  - `[test]` In the real app, the engineer view has two columns from 672 px of main column, and stacks below that; the page never scrolls sideways — packages/desktop/test/real/real-layout.test.ts › the engineer view stacks in a narrow main column
  - `[manual]` The board with an open card, a filter on, a hovered card, and keyboard focus on a card, against the screenshots from before. The lines meet the cards after a sidebar drag. A long path or summary wraps in the engineer view.
  - `[manual]` `pnpm build`, then `pnpm test:electron real-layout`, passes.
- **Depends on:** —
- **One-way door:** none
- **Model:** top

### V1: Viewer on classes, with one narrow switch at 768 px
- **Scope:**
  - Move `ViewerScreen.tsx` to classes, and delete `viewer.css`. The root is `@container/app`, and an element inside it holds the layout.
  - **Wide (768 px or more):** the list beside the frame, and the screen is exactly as high as the window. **Narrow:** the dropdown above the frame, the page scrolls down, and the frame is at least 80% of the window's height.
  - `ViewerFiles` takes a `narrow` prop in place of its `matchMedia` query. `ViewerScreen` measures its `app` container with a `ResizeObserver`, as `useWide` in `Flow.tsx` does. So the form and the layout classes switch at the same width of the same element.
  - Before the first measure, at a width of 0, and with no `ResizeObserver`, it counts as wide.
  - A switch keeps the closed groups and closes an open menu. It never mounts the frame again, because that would reload the file.
  - Remove `setNarrow` from `test/dom.ts`, with its test in `dropdown-menu.test.ts`. Keep the `matchMedia` stand-in, which always answers false. A fake `ResizeObserver` stays inside the viewer's tests, as in `flow.test.ts`.
  - In `real-frame-links.test.ts`, the dropdown test makes its window narrower than the app's minimum, as `real-layout.test.ts` does.
  - Not in scope: the view link, the sandbox, the banners, and any look change of the list or the menu.
- **Files owned:** `packages/web/src/screens/viewer/{ViewerScreen.tsx,ViewerFiles.tsx,viewer.css,viewer-files.test.ts,viewer-view.test.ts}`, `packages/web/test/dom.ts`, `packages/web/src/components/ui/dropdown-menu.test.ts`, `packages/desktop/test/real/real-frame-links.test.ts`, `pod-docs/design-drafts/shadcn-layouts-changes/V1/` (new)
- **Success criteria:**
  - `[test]` At 768 px the list shows, and at 767 px the dropdown; with no measure, a width of 0, or no `ResizeObserver`, the list — packages/web/src/screens/viewer/viewer-view.test.ts › the width picks the form
  - `[test]` A width change keeps the same frame element — packages/web/src/screens/viewer/viewer-view.test.ts › a width change keeps the frame
  - `[test]` Closed groups stay closed across a switch, and an open menu does not come back — packages/web/src/screens/viewer/viewer-files.test.ts › narrow and wide
  - `[test]` The back link, Open in browser, Try again, and the Reload words work as before — packages/web/src/screens/viewer/viewer-view.test.ts › top bar
  - `[test]` In the real app at the minimum window, the list is beside the frame, and the page scrolls neither way — packages/desktop/test/real/real-frame-links.test.ts › the minimum window shows the file list
  - `[test]` In the real app in a narrower window, the dropdown opens, picks a file, and closes on a press in the frame, with no sideways scroll — packages/desktop/test/real/real-frame-links.test.ts › viewer dropdown
  - `[manual]` A report, a Markdown file, a file that is gone, a file not in the run, and the loading line, against the screenshots from before. A long run name is cut, and Open in browser keeps its size. The Reload banner sits as before.
  - `[manual]` `pnpm build`, then `pnpm test:electron real-frame-links`, passes.
- **Depends on:** —
- **One-way door:** none
- **Model:** top

### C1: Settings and the setup check on classes
- **Scope:**
  - Move `SettingsScreen.tsx` and `SetupScreen.tsx` to classes and §4's parts. Delete `settings.css` and `setup.css`.
  - **Settings:** `InlineError` becomes `FieldError`, with the same ids. An error sits 8 px under its field or button. The command preview keeps its box, and a long path wraps in it.
  - **Setup check:** each row keeps the same four columns, so the dots, names, and fields line up. A found tool's path takes the field's room too. A row's state is `Status`. A refused path and a failed Recheck are `DotLine`, with no `role`, as today.
  - The setup check's grid spaces the Reload banner, so the banner has no margin there. `AlertBanner` and `ReloadBanner` take a `className` for it, and `in-[.setup]:mb-0` goes.
  - Not in scope: the 375 px path field, the words, and any save rule.
- **Files owned:** `packages/web/src/screens/settings/{SettingsScreen.tsx,settings.css,settings-view.test.ts}`, `packages/web/src/screens/setup/{SetupScreen.tsx,setup.css,setup-screen.test.ts}`, `packages/web/src/components/{AlertBanner.tsx,ReloadBanner.tsx,reload-banner.test.ts}`, `pod-docs/design-drafts/shadcn-layouts-changes/C1/` (new)
- **Success criteria:**
  - `[test]` A refused field shows one error under it, is marked invalid, and points at the error — packages/web/src/screens/settings/settings-view.test.ts › a 400 word shows under its field with the text kept
  - `[test]` A failed Reset shows one alert after its button — packages/web/src/screens/settings/settings-view.test.ts › a failed Reset shows its words beside the button and keeps the fields
  - `[test]` The preview shows the command as given, and the two notes show only when set — packages/web/src/screens/settings/settings-view.test.ts › the preview shows as given; the `fallback` and `stopSkipped` lines show only when set
  - `[test]` Found reads `s-ok`; missing and bad path read `s-bad`; only a tool with a field has a path field — packages/web/src/screens/setup/setup-screen.test.ts › each row shows its state
  - `[test]` A row error shows in its own row, and a Recheck error beside Recheck, each once — packages/web/src/screens/setup/setup-screen.test.ts › a row error and a recheck error show as text
  - `[test]` The Reload banner has no bottom margin class on the setup check, and keeps it elsewhere — packages/web/src/components/reload-banner.test.ts › the setup check spaces its own parts, so the banner adds no margin there
  - `[manual]` Settings: ready, loading, failed, and with each error. Windows has no Run wrapper section, so stub the reply to see it.
  - `[manual]` The setup check needs a production start with a bad path in the temp `tool-paths.json` (`setup-check.md`). Check found, missing, and bad path rows, a refused path, and the Reload banner.
  - `[manual]` `pnpm build`, then `pnpm test:electron real-settings`, passes.
- **Depends on:** —
- **One-way door:** none
- **Model:** sonnet

### X1: Delete the old CSS, the `old` layer, and the old names
- **Scope:**
  - Do §6. Delete `base.css` and its import. The moved element rules read `--foreground`, `--line`, and `--ring`. The base `h1` to `h3` rules set no size: every heading has its own.
  - In `tokens.css`, delete the eight old color names in all three blocks, `--size-*`, `--radius-pill`, and any other name that nothing reads. Keep the shape of the dark blocks, because the tray icon script reads them. Delete `--color-surface` in `index.css`.
  - Rename `old-css-layer.ts` to `plain-css-layer.ts`, with its test. Any CSS file under `src/`, except the three theme files, and xterm's own go in `plain`. So a stray file never beats a class, and `css-files.test.ts` fails on it. Default.
  - **Lint:** delete `old-class-names.json` and the unused `font-heading` in `Dialog.tsx`. A class that only a CSS file styles is now unknown. Load the plugin by its package name, and delete `class-lint-plugin.mjs`. If Oxlint can't load it that way, keep the wrapper as a plain re-export.
  - Remove the old names from comments and tests, such as `plan-view.ts`, `terminal-tab.ts`, and `terminal-theme.test.ts`.
  - Fix what the deletion breaks on any screen, in classes only.
  - From D1: a board card's focus ring comes only from the `:focus-visible` element rule, and no test covers it. Check it after the move.
- **Files owned:**
  - `packages/web/src/theme/{base.css,index.css,tokens.css,contrast.test.ts,tailwind-names.test.ts,terminal-theme.ts,terminal-theme.test.ts}`, `packages/web/src/main.tsx`
  - `packages/web/{old-css-layer.ts,plain-css-layer.ts (new),vite.config.ts,tsconfig.json,old-class-names.json,class-lint-plugin.mjs}`
  - `packages/web/src/{old-css-layer.test.ts,plain-css-layer.test.ts (new),css-files.test.ts}`
  - `.oxlintrc.json`, `test/class-lint.test.ts`, `test/oxlint-bans.ts`, `test/oxlint-bans.test.ts`
  - `packages/web/src/**/*.tsx`, `packages/web/src/screens/runs/flow/plan-view.ts`, `packages/web/src/screens/runs/terminal/terminal-tab.ts`, and the `classes beat the old rules` test in `packages/desktop/test/real/real-terminal-tab.test.ts`
- **Success criteria:**
  - `[test]` The palette holds only the names in use, and both dark blocks are equal; a link's hover color reads at 4.5:1 on the page and the fill — packages/web/src/theme/contrast.test.ts › palette; › text contrast
  - `[test]` Tailwind's output has the link, link hover, heading, focus ring, and reduced-motion rules in `base` — packages/web/src/theme/tailwind-names.test.ts › element rules
  - `[test]` The layer order has no `old`; a stray CSS file, a `theme/plain/` file, and xterm's go in `plain`; the theme files and `?raw` go in none, also with Windows paths — packages/web/src/plain-css-layer.test.ts › which files are layered; › the theme orders the layers
  - `[test]` The only CSS files under `packages/web/src` are the three theme files and the two in `theme/plain` — packages/web/src/css-files.test.ts › where CSS files may be
  - `[test]` No source file of `packages/web` or `packages/desktop` holds an old color name. The test builds the names from parts, and skips `dist`, `release`, and `node_modules` — packages/web/src/css-files.test.ts › no old color name
  - `[test]` No `@apply`, no `@media` or `matchMedia` on width, and no `sm:`-type class outside `components/ui`; `prefers-*` and `hover` queries pass — packages/web/src/css-files.test.ts › no viewport width query
  - `[test]` A typo, a conflict, a duplicate, and a wrong order each fail; so does a class that only a CSS file styles — test/class-lint.test.ts › each bad class string fails; › a class from a CSS file is unknown
  - `[test]` The terminal's colors and the tray icon stay the same — packages/web/src/theme/terminal-theme.test.ts › theme from tokens; packages/desktop/test/repo-checks/tray-assets.test.ts › existing tests
  - `[manual]` Every screen, tab, menu, and dialog, in Light, Dark, and System, looks the same as on the wave 1 head. Look at plain links and their hover, headings, and focus rings above all.
  - `[manual]` `pnpm verify` passes. `pnpm build`, then `pnpm test:electron real-layout` and `real-terminal-tab`, pass.
- **Depends on:** D1, V1, C1
- **One-way door:** none
- **Model:** top

### Z1: Tailwind rules, docs, the change page, and the full check
- **Scope:**
  - **`DESIGN.md`:** add one Tailwind section: classes first, a component or `cva` for reuse, named containers with their sizes, no `@apply`, no viewport width query, the plain-CSS list, and what the lint checks. Remove the old names and everything on "screens that have not moved".
  - **`decisions.md`:** add an entry with §3's two sizes, the lint path as built, and the end of the `old` layer. Mark each default as an agent default. It says which parts of the 2026-12-21 entries it replaces.
  - **`codebase-structure.md`:** **Web styling**, **DOM tests** (`setNarrow` is gone), and the class lint's lines.
  - **Feature docs:** the look, widths, and file names in the files below, and one History line in each.
  - **Change page:** add D1's, V1's, and C1's pairs to `shadcn-layouts-changes.html`, grouped by screen, each with one line on why. Its lead now says that every screen has moved. If a slice has no visible change, the page says so.
  - From X1, for `codebase-structure.md`: the layers are `theme, base, plain, components, utilities`, set by `plain-css-layer.ts`; `theme/base.css` and `old-css-layer.ts` are gone. The class lint loads `eslint-plugin-better-tailwindcss` by its package name, with no wrapper and no name list, so a class that only a CSS file styles is unknown. `test/oxlint-bans.ts`: its temp copy has no `node_modules`. `css-files.test.ts` checks CSS file places, old color names, and viewport queries. Only the root `pnpm build` updates the page that the app serves.
  - From X1, for `DESIGN.md`: the eight old colors are still in the color table, the new-code rule, the focus ring rule, and the contrast list.
  - From X1: add a real-app test for the focus ring on a board card, in `packages/desktop/test/real/real-layout.test.ts` (add it to your files): the ring is 2 px solid `--ring` with a 2 px offset, by keyboard focus. It must fail when the `:focus-visible` rule is taken out.
  - From V1: `file-viewer.md` still says 820 px, 821 px, `matchMedia`, and "the 820 px width is in two places". The number is now in `WIDE_FROM` (768) and in the `@3xl/app` classes, both in `ViewerScreen.tsx`.
  - From D1: `wave-board.md` still names `chip s-…`, `.chip::before`, `.card`, and old colors; `DESIGN.md` still names `.card` and `.frame`.
  - Run the plan's **Verification** line by line. Fix small visual faults in classes only. A larger one goes in the queue.
- **Files owned:** `DESIGN.md`, `pod-docs/decisions.md`, `pod-docs/codebase-structure.md`, `pod-docs/feature-details/{app-shell,wave-board,engineer-view,file-viewer,settings,setup-check,runs-and-pipeline,urgent-banner}.md`, `pod-docs/design-drafts/shadcn-layouts-changes.html`, `pod-docs/design-drafts/shadcn-layouts-changes/`, `packages/web/src/**/*.tsx`, `packages/desktop/test/real/real-layout.test.ts`
- **Success criteria:**
  - `[test]` In the real app, a board card focused by the keyboard shows the focus ring — packages/desktop/test/real/real-layout.test.ts › a focused card on the wave board shows the focus ring
  - `[manual]` The change page opens from disk, each picture loads, and each pair in the D1, V1, and C1 folders is on it.
  - `[manual]` Search `DESIGN.md`, `codebase-structure.md`, and the feature docs outside their History: no old color name as a current one, no `base.css`, and no 820 px rule.
  - `[manual]` Every screen in Light, Dark, and System, at 1280 and 800 px, against screenshots of the plan's start: each difference is on the change page. No picture shows a local path or a user name.
  - `[manual]` The flow's fold line and the Waiting rows still open their stock panels, and both arrow gaps are 6 to 8 px.
  - `[manual]` `pnpm verify` passes. `pnpm build`, then all of `pnpm test:electron`, pass on Windows, except the known `real-toast` failure.
- **Depends on:** X1
- **One-way door:** none
- **Model:** top

## Sprint summary

- **Synced with merge-target:** up to date
- **Slices shipped:** D1, V1, C1, X1, Z1 (PRs #231 to #233)
- **Queue entries:** resolved 3 older ones (joined class arrays, stale comments, the old CSS with no test), deferred 4 — see the entries with `sprint: layouts-other-screens` in [the queue](../../handoff-queue.md): three look defaults, and one test gap
- **Slice log:**
  - D1: top · medium · test-first partly — kept behavior, proved by the red check · runtime board and engineer view in three themes, `real-layout` · 5 NOTEs · time lost none
  - V1: top · medium · test-first yes · runtime viewer states, `real-frame-links` · 5 NOTEs · time lost 6 min (a server test timed out on a busy machine)
  - C1: sonnet · medium · test-first yes · runtime settings and setup check, `real-settings` · 4 NOTEs · time lost none
  - X1: top · medium · test-first partly — the viewport check started green · runtime 44 pictures, computed styles in 24 states, four desktop files · 6 NOTEs · time lost none
  - Z1: top · medium · test-first yes · runtime old build against new, all 14 desktop files · 4 NOTEs · time lost none
  - No wave fix, and no stall
- **Agent context at hand-back:** 1,699,150 (the sprint-planner and five engineers) — *each agent's final context size, not tokens billed*
