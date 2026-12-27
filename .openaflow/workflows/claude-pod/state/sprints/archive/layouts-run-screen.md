# Sprint: layouts run screen

_From plan: pod-docs/plans/shadcn-layouts.md · Slug: layouts-run-screen · Status: archived · Generated: 2026-12-21_

## Status board

| Wave | Slice | Title | Branch | PR | Status | Confidence | Depends on |
|------|-------|-------|--------|----|--------|------------|------------|
| 1 | K1 | Tailwind class lint in `pnpm lint`, and one order fix of today's classes | layouts-run-screen-K1 | merged | done | medium | — |
| 1 | L1 | Look: color names, container size, the `plain` layer, and the terminal's token names | layouts-run-screen-L1 | merged | done | medium | — |
| 2 | T1 | Test hooks and the `app` and `main` containers on the run screen | layouts-run-screen-T1 | merged | done | medium | K1, L1 |
| 2 | P1 | Shared parts as components on classes | layouts-run-screen-P1 | merged | done | medium | K1, L1 |
| 3 | S1 | Window layout, sidebar, and run cards | layouts-run-screen-S1 | merged | done | medium | T1, P1 |
| 3 | H1 | Run header, urgent banner, quit overlay, and Auto-continue | layouts-run-screen-H1 | merged | done | medium | T1, P1 |
| 3 | N1 | Flow with a Collapsible panel, Next step card, New session, and Add repo | layouts-run-screen-N1 | merged | done | medium | T1, P1 |
| 3 | Q1 | Waiting tab with Collapsible rows, Reply, Answer, and Merge | layouts-run-screen-Q1 | merged | done | medium | T1, P1 |
| 3 | G1 | Log, Files, and Terminal tabs | layouts-run-screen-G1 | merged | done | medium | T1, P1 |
| 4 | Z1 | Delete the shared run-screen CSS, build the before-and-after page, and update the docs | layouts-run-screen-Z1 | merged | done | medium | S1, H1, N1, Q1, G1 |

## Shared contract

This contract wins where `DESIGN.md` or a feature doc still describes the old layout. "Default" marks an agent default that the human can override.

### 1. Rules for every slice
- The look stays somewhat the same (plan, **Look**). Behavior, words, roles, and focus rules stay, except where a slice says otherwise.
- Classes go in the markup. A repeated pattern becomes a component or a `cva` variant set. No `@apply`, and no viewport width query in our code. The stock `sm:` classes in `components/ui` stay.
- Class strings live only in `.tsx` files, whole, never built from parts (`bg-${x}`). View-models in `.ts` keep returning a state. `ChipClass` (`s-run`, `s-ok`, `s-you`, `s-bad`, `s-idle`) stays as that state, and it becomes `data-tone`, not a class.
- Use stock sizes. Exception: 13 px text is `text-[0.8125rem]`, because the 88 px status column is measured for it.
- `base.css` still styles `a`, `h1` to `h3`, and `:focus-visible` until the next sprint. Set a heading's own size, weight, and line height with classes.
- **Which slice moves a rule:** the slice that owns the component of the element the rule styles. For example, `.next-step .stop-list` goes to N1.
- **Wave 3 does not delete** `tabs.css`, `shared.css`, or `base.css` rules. Each slice removes its own `import '../tabs.css'` line. Z1 deletes the files. An unused old rule is harmless: `old` sits below Tailwind's classes.
- The wave board, engineer view, settings, setup, and viewer move in the next sprint. They must look as before.

### 2. Color names
New code and new plain CSS use only shadcn's names, `line`, and the status names. They never read an old name (`--bg`, `--fg`, `--surface`, `--raised`, `--hover`, `--focus`, `--faint`, `--border-strong`).

| Old | Use | Tailwind name maps to |
|-----|-----|-----------------------|
| `--bg`, `--fg`, `--surface`, `--focus` | `background`, `foreground`, `card`, `ring` | as today |
| `--raised`, `--hover` | `raised`, `hover` | `--secondary`, `--accent` |
| `--faint` | `faint` | `#737373` in both themes |
| `--border-strong` | `line` (default: the plan names no successor) | new `--line`: `#d4d4d4` light, `#404040` dark |
| status colors | `blocked`, `needs-you`, `running`, `ready`, `idle` | the same variables |

The old variables stay in `tokens.css` for the old CSS. The status colors are for dots, marks, and borders, never for text.

### 3. Containers
`@container/app` is the `.screen` element. `@container/main` is each `<main>` of the run screen. `@container/card` is each sidebar card's link. Each has a stretching or explicit width. An element can't query itself, so `<main>`'s own padding reads `app`.

| Old query | New: the narrow side applies below |
|-----------|------------------------------------|
| 820 px viewport: sidebar on top, no resize handle | `@3xl/app` (768 px) |
| 480 px viewport: padding of the sidebar and `<main>` | `@md/app` (448 px) |
| 820 px viewport: Waiting actions under the text | `@lg/main` (512 px) |
| 560 px viewport: Log rows and the stop bar stack | `@lg/main` |
| 560 px viewport: a shorter terminal box; every 480 px rule inside `<main>` | `@sm/main` (384 px) |
| `urgent` 760, 620, and 520 px | `@3xl/main`, `@2xl/main` (672 px), `@xl/main` (576 px) |
| `run-card` at most 189 px | custom `@card-row/card` (190 px) |

- At 800 px with the default sidebar, `<main>` has about 444 px of content, so `@sm/main` rules do not apply there. With a sidebar wider than about 320 px they do. That is accepted, and it goes on the change page.
- A dialog renders in a portal, outside `app` and `main`. A `…/main` rule never applies in it, so its default classes must work at the dialog's width.

### 4. Layers and plain CSS
- Layer order: `theme, base, old, plain, components, utilities`.
- A `.css` file in `packages/web/src/theme/plain/` lands in `plain`, by its folder. xterm's own CSS lands there too. Only these belong there: xterm's styling, the flow's connector lines, and scrollbars. Its component imports the file; an `@import` in `index.css` would land in no layer and beat every class. The `breathe` keyframes sit in `@theme` as `animate-breathe`.
- A plain rule finds its element by `data-slot`, not by class.

### 5. Hooks for tests
- Tests and scripts find a part by role, name, or words. Where none fits, they use `data-slot`, never a class and never attribute order. A stock component keeps its own `data-slot`.
- Fixed names:

| `data-slot` | On | Extra attribute |
|-------------|----|-----------------|
| `status` | every dot-and-word span, `Chip` too | `data-tone` = the `ChipClass` |
| `tag` | the quiet kind tag | — |
| `next-step`, `next-title` | the card's section, its `h2` | `data-calm` on a calm card |
| `flow-grid`, `flow-lines`, `flow-step` | the grid, the SVG, a step | on a step: `data-state` (`done`, `live`, and so on), `data-highlight`, `data-dim`; on a path: `data-walked`, `data-dashed` |
| `urgent`, `urgent-layer` | the banner, each layer behind it | — |
| `term`, `stop-bar`, `term-foot`, `terminal-panel` | as today's classes | `term`: `data-faded`, `data-saved` |
| `alert-banner` | the app banner | `data-kind`: `host-banner` or `reload-banner` |

- Any other part that needs a hook takes its old class name as its `data-slot`.
- **As built (T1).** Two more state attributes: `data-clamp` on `wait-body`, and `data-framed` on `reply-panel`. A boolean hook is present or absent, never `"false"`. `packages/web/test/markup.ts` has `partsIn`, `partIn`, and `statusesIn`. The Next step card's tests are in `flow/flow.test.ts` (N1), and the quit overlay's `data-tone` test is in `runs-screen.test.ts` (S1). Keep every hook when you replace the classes.

### 6. Shared parts (P1 builds them, in `packages/web/src/components/`)
- `Status` (`tone`, `still?`, span props): the dot and word. It breathes for `s-run` (leave `animate-breathe` out for `still`: `cn()` can't override it), not with `still` and not under reduced motion. With no words it draws the dot alone.
- `Tag`, `Eyebrow`, `Card` (`calm?`, passes `ref`), `Inplace`, `InplaceActions`.
- `DotLine` (`tone`: `blocked` or `needs-you`): a reason or an error, with its dot. It passes `id` and `role`.
- `AlertBox`: the frame of `ModalAlert`, for other content. `FieldError` (`id`): the red line under a field. `Facts`: the open Details list.
- Each takes `className`, merged with `cn()`, so the caller's class wins.
- **As built (P1).** Read each file for its props. What the names don't say:
  - `Card` is a grid with `gap-2 px-6 py-5`; pass `data-slot="next-step"` to change its hook. `Inplace` is a grid with `gap-3 px-4 py-3`. `InplaceActions` stacks below `@sm/main`.
  - `DotLine` has no `role` and no max width by default: add `max-w-[72ch]` where today's line has it.
  - `AlertBox` has `mt-1 in-[form]:mt-0`. Inside a `<form>` a caller's plain `mt-*` loses: pass `in-[form]:mt-…`. `AlertBox` and `FieldError` default to `role="alert"`.
  - A caller's text size, such as `text-xs`, also replaces the part's line height.
  - `ModalAlert` does not import `modal.css` now; `SettingsScreen.tsx` and `NewSessionForm.tsx` still do.
- **Known small look changes, for the change page (Z1):** `Status` and `Tag` line height 1.25 (was 1.2), `Eyebrow` letter spacing 0.05em (was 0.06em), `StopList` line height 1.5 (was 1.55), and the Reload banner's scroll room 124 px (was 92 px above 480 px).

### 7. Lint while old names remain
- `pnpm lint` fails on an unknown class, two conflicting classes, a duplicate, and a wrong order, in every `.tsx` file, also in strings in `cn()`, `cva()`, and `buttonVariants()`.
- A class that a remaining CSS file under `packages/web/src` defines counts as known. The lint reads those names from the files, so a deleted file ends its names with no config edit. A leftover name that no CSS file defines goes in `packages/web/old-class-names.json`. Only K1 and Z1 edit that list.
- The lint reads `className`, `cn()`, `cva()`, a `*Variants()` call's `className`, and constants named `cls`, `className`, `*Class`, or `*Classes`. It misses an array joined by hand and a constant with another name. So write a state-to-class map as `cva` or as a constant named `*Class`, and join with `cn()`. `cn('p-2', 'p-4')` over two arguments is not reported: check that by eye.

### 8. Checks and the change record
- Check Light, Dark, and System at 1280 and 800 px. No 375 px check: the plan and the 2026-11-02 stop win over that rule. Nothing scrolls the page sideways.
- Use the Smoke recipe with a fixture copy. The terminal, New session, and the quit overlay need the desktop app: use `pnpm build` and the `pnpm test:electron` files a slice names.
- Each wave 3 slice takes screenshots before and after. For each visible change it saves a cropped pair in `pod-docs/design-drafts/shadcn-layouts-changes/<slice>/`, and one line on why in that folder's `notes.md`. No visible change: `notes.md` says so. The repo is public: use fixture data only, with no local path or user name in a picture.

## Per-slice detail

### K1: Tailwind class lint in `pnpm lint`, and one order fix of today's classes
- **Scope:**
  - Add `eslint-plugin-better-tailwindcss` with §7's four checks and `theme/index.css` as its entry. Try Oxlint's JS plugin support first. If it does not load or misses a check, add ESLint with only this plugin, for `.tsx` files only. If neither works, file a `BLOCKED`.
  - Run the order fix once, in its own commit. Drop no class: put the names that no CSS file defines in the list.
  - Record the path, with its reason, in `decisions.md`, and update the lint lines of `codebase-structure.md`.
  - Not in scope: any change of layout, line wrapping rules, and Prettier.
- **Files owned:** `package.json`, `pnpm-lock.yaml`, `.oxlintrc.json`, `eslint.config.mjs` (new, fallback only), `packages/web/old-class-names.json` (new), `packages/web/class-lint-plugin.mjs` (new), `test/class-lint.test.ts` (new), `test/oxlint-bans.ts`, `test/oxlint-bans.test.ts`, `packages/web/src/**/*.tsx` (class order only), `pod-docs/decisions.md`, `pod-docs/codebase-structure.md`
- **Success criteria:**
  - `[test]` A planted `.tsx` with a typo, two conflicting classes, a duplicate, or a wrong order fails, each with its own rule; a clean file passes — test/class-lint.test.ts › each bad class string fails
  - `[test]` The same faults inside `cn()`, `cva()`, and `buttonVariants()` fail — test/class-lint.test.ts › strings in cn, cva, and buttonVariants
  - `[test]` A name that an old CSS file defines passes, and fails once that file is gone; a listed name passes — test/class-lint.test.ts › old names last as long as their CSS
  - `[test]` The run that `pnpm lint` starts exits non-zero on a planted fault, and its existing import bans still hold — test/class-lint.test.ts › pnpm lint runs the class rules; test/oxlint-bans.test.ts › existing tests
  - `[manual]` `pnpm verify` passes on this machine. The order commit changes only class order, and the main screens look the same.
- **Depends on:** —
- **One-way door:** none
- **Model:** top

### L1: Look: color names, container size, the `plain` layer, and the terminal's token names
- **Scope:**
  - Apply §2 in `tokens.css` and `index.css`, `--container-card-row: 11.875rem`, `animate-breathe`, and §4's layer order.
  - Replace the three `@apply` lines in `index.css` with plain declarations.
  - The Vite plugin puts files in `old` or `plain` by §4.
  - The terminal reads `--card`, `--foreground`, `--ring`, and `--line`. Keep those four, and the dark `--needs-you`, plain hex. The tray icon already reads a name that stays, so it needs no change.
  - Not in scope: any `.tsx` file, and deleting an old name.
- **Files owned:** `packages/web/src/theme/{index.css,tokens.css,contrast.test.ts,terminal-theme.ts,terminal-theme.test.ts}`, `packages/web/src/theme/tailwind-names.test.ts` (new), `packages/web/old-css-layer.ts`, `packages/web/src/old-css-layer.test.ts`
- **Success criteria:**
  - `[test]` The palette holds `--line` in both themes, both dark blocks are equal, and the script-read names are plain hex — packages/web/src/theme/contrast.test.ts › palette
  - `[test]` Tailwind's output for `bg-raised`, `bg-hover`, `text-faint`, `border-line`, and the five status names reads §2's values, with no old name — packages/web/src/theme/tailwind-names.test.ts › our color names
  - `[test]` `@card-row/card:` gives a container query on `card` at 190 px, and `animate-breathe` gives its keyframes — packages/web/src/theme/tailwind-names.test.ts › container size and animation
  - `[test]` A file in `theme/plain/` and xterm's CSS go in `plain`; another old file goes in `old`; `?raw` and the theme files go in neither, also with Windows paths — packages/web/src/old-css-layer.test.ts › which files are layered
  - `[test]` The terminal's six colors equal today's values in both themes, and a missing token is left out — packages/web/src/theme/terminal-theme.test.ts › existing tests, on the new names
  - `[manual]` Light, Dark, and System switch at once and look as before. `pnpm build`, then `pnpm test:electron real-terminal-tab`, passes.
- **Depends on:** —
- **One-way door:** none
- **Model:** top

### T1: Test hooks and the `app` and `main` containers on the run screen
- **Scope:**
  - Add §5's hooks to the run screen's markup, beside today's classes. Remove classes that only marked a part and have no CSS, such as `run-item`.
  - Rewrite each test and script that finds a run-screen part by class. `FOCUS_TITLE` in `stop-log.ts` reads the `next-title` hook.
  - Move the tests of one part out of `runs-screen.test.ts` and `tab-panels.test.ts` into the new files below, with their names kept. `runs-screen.test.ts` keeps the whole-screen tests, and `tab-panels.test.ts` goes. After this, a wave 3 slice edits only its own test files.
  - In the desktop tests, find the New session form as the `form` inside `next-step`, and its fields, error, and code by role or tag. Find the settings page, sidebar, and titles by role and name.
  - Add `@container/app` and `@container/main` (§3), with the old layout still in place. `@container/card` waits for S1.
  - Not in scope: any other class change, `AddRepoDialog.tsx`, and `components/`.
- **Files owned:**
  - `packages/web/src/screens/runs/**/*.tsx`, except `repo-actions/AddRepoDialog.tsx`; `packages/web/src/screens/runs/flow/stop-log.ts`
  - `packages/web/src/screens/runs/{runs-screen,runs-view,tab-panels}.test.ts`, `packages/web/test/markup.ts`
  - New: `packages/web/src/screens/runs/{flow/flow,waiting/waiting-panel,log/log-tab,files/files-tab,terminal/terminal-screen}.test.ts`
  - `packages/web/src/screens/runs/{flow/stop-log,header/urgent-banner,header/bar-menu,list/run-more,sessions/dismiss-flow,sessions/new-session-flow,sessions/resume-session-flow,terminal/terminal-tab,waiting/reply-view,waiting/waiting-tab}.test.ts`
  - `packages/desktop/test/real/{real-terminal-tab,real-resume,real-settings,real-token}.test.ts`
- **Success criteria:**
  - `[test]` A step's state, highlight, and dim read from its data attributes, for a waiting, live, done, and skipped step — packages/web/src/screens/runs/flow/flow.test.ts › shows the plan as columns of step cards with arrows between them
  - `[test]` The header's and the card's status carry the same word and `data-tone` — packages/web/src/screens/runs/runs-screen.test.ts › header status matches the card
  - `[test]` The moved tests pass in their new files — packages/web/src/screens/runs/waiting/waiting-panel.test.ts › waiting rows; log/log-tab.test.ts › log sections; files/files-tab.test.ts › lists links under headings, or says there are no files; terminal/terminal-screen.test.ts › tab order
  - `[test]` After a merge, focus still lands on the primary button, else on the title — packages/web/src/screens/runs/flow/stop-log.test.ts › focusAfterMerge
  - `[manual]` No test of the run screen, and no `real-*` test, matches a class of the run screen, except `bg-primary` in `markup.ts`, xterm's own classes, and `.add-repo-field` and `modal-alert` (P1 and N1 change those). The test count does not drop.
  - `[manual]` The screen looks the same at 1280 and 800 px. The quit overlay still covers the window on a scrolled page, and the Reload banner still sticks.
  - `[manual]` `pnpm build`, then `pnpm test:electron real-terminal-tab`, `real-resume`, `real-settings`, and `real-token`, pass.
- **Depends on:** K1, L1
- **One-way door:** none
- **Model:** top

### P1: Shared parts as components on classes
- **Scope:**
  - Build §6. Move `AlertBanner`, `ModalAlert`, `ConfirmModal`, and `StopList` to classes, and delete `alert-banner.css` and `stop-list.css`.
  - `StopList`'s root keeps the class `stop-list` until N1, because `next-step.css` places it by that name.
  - `modal.css` stays until N1: two dialogs still use it. `Facts` and `FieldError` match its look.
  - The Reload banner's scroll room moves to `@layer base` in `index.css`: 124 px at every width, because its title wraps at 800 px. Default. This also settles the 2026-11-21 queue entry on that room.
  - Not in scope: using the new parts on the run screen, and the rules in `base.css`.
- **Files owned:** `packages/web/src/components/*.tsx`, `packages/web/src/components/{Status,Tag,Eyebrow,Card,Inplace,InplaceActions,DotLine,AlertBox,FieldError,Facts}.tsx` (new), `packages/web/src/components/shared-parts.test.ts` (new), `packages/web/src/components/{alert-banner,stop-list}.css` (deleted), `packages/web/src/components/{modal,reload-banner,dialog-reload}.test.ts`, `packages/web/src/reload-flag.test.ts`, `packages/web/src/screens/settings/settings-view.test.ts`, `packages/web/src/screens/runs/repo-actions/add-repo-flow.test.ts`, `packages/web/src/theme/index.css`
- **Success criteria:**
  - `[test]` `Status` gives its word, `data-slot`, and `data-tone` for all five tones, and with no words adds no text — packages/web/src/components/shared-parts.test.ts › status
  - `[test]` `DotLine` and `FieldError` pass `id` and `role`, `Card` passes its `ref`, and `Facts` opens with its terms and values in order — packages/web/src/components/shared-parts.test.ts › parts pass what they are given
  - `[test]` The alert has `role="alert"`, one icon, and its message; Reload shows only on a stale token — packages/web/src/components/modal.test.ts › modal alert: a box with role="alert", the alert icon, and the message; packages/web/src/components/dialog-reload.test.ts › one Reload
  - `[test]` The two app banners share their parts and differ in `data-kind`; the Reload banner comes first — packages/web/src/components/reload-banner.test.ts › above the host banner when both show: it holds the only action
  - `[test]` A path error shows under its field only, and a system error in the box only — packages/web/src/screens/runs/repo-actions/add-repo-flow.test.ts › add repo dialog
  - `[manual]` Remove repo, Add repo with each error, the Reload banner, and the settings page's alert look as before. With the Reload banner on, Tab to a field on a long page: the field is in full view.
- **Depends on:** K1, L1
- **One-way door:** none
- **Model:** top

### S1: Window layout, sidebar, and run cards
- **Scope:**
  - Move the window grid, the sidebar, `<main>` (1120 px, the wide wave board, 720 px settings), the notices, the empty state, the runs list, the card with `@container/card`, its ⋯, and the resize handle.
  - The sidebar width stays the `--side-width` inline variable, 200 to 400 px.
  - The handle captures the pointer, so give it the cursor and no text selection, and drop the page-wide `[data-resizing]` rule. If a drag then shows another cursor or selects text, keep that rule as classes on the window root.
  - `Chip` uses `Status`. `DocTitle` moves. `ErrorBoundary` uses the same `<main>` and notice classes, in an `app` container.
  - In `runs.css`, leave only the `.flow-fold` and `.wait-group-toggle` rules. In `settings.css` and `board.css`, change only the rules that read `.main` and `.chip` or `.status`.
  - At the app's 800 px minimum window, the frame and a scrollbar take some width. If `app` is then under 768 px, add a custom container size named for its use, and use it in place of `@3xl/app`.
- **Files owned:** `packages/web/src/screens/runs/{RunsScreen.tsx,runs.css,runs-screen.test.ts,Chip.tsx,DocTitle.tsx,doc-title.css}`, `packages/web/src/screens/runs/list/{RunsList,RunMoreMenu,SideHandle}.tsx`, `packages/web/src/screens/runs/list/{runs-list,run-more-menu,side-handle}.css`, `packages/web/src/screens/runs/list/run-more.test.ts`, `packages/web/src/{ErrorBoundary.tsx,error-boundary.test.ts}`, `packages/web/src/theme/index.css`, `packages/web/src/screens/settings/settings.css`, `packages/web/src/screens/board/board.css`, `packages/desktop/test/real/real-layout.test.ts` (new), `pod-docs/design-drafts/shadcn-layouts-changes/S1/` (new)
- **Success criteria:**
  - `[test]` In the real app at the minimum window, on a page that scrolls, the sidebar is beside `<main>`, the handle shows, and nothing scrolls sideways, also with a 400 px sidebar — packages/desktop/test/real/real-layout.test.ts › the minimum window keeps the desktop layout
  - `[test]` In the real app, a drag stops at 200 and 400 px, and the width is there after a reload — packages/desktop/test/real/real-layout.test.ts › dragging the sidebar
  - `[test]` In the real app, a card at 260 px has its status on the title row, and at 200 px under the name — packages/desktop/test/real/real-layout.test.ts › a narrow card stacks
  - `[test]` The stored width sizes the sidebar, clamped, and junk gives 260 — packages/web/src/screens/runs/runs-screen.test.ts › sizes the sidebar column from the stored width, clamped
  - `[test]` The card's ⋯ works by keys, and Escape returns focus to it — packages/web/src/screens/runs/list/run-more.test.ts › works by keys, and Escape closes it with focus on its own ⋯
  - `[test]` A render that throws shows its notice with `role="alert"` — packages/web/src/error-boundary.test.ts › the notice shows in place of the page
  - `[manual]` The card dots line up, with and without the Auto-continue icon. The ⋯ shows on hover, on focus, and while its menu is open. A long list scrolls inside the sidebar with its focus rings whole. Settings, the wave board with a card open, and the engineer view look as before.
- **Depends on:** T1, P1
- **One-way door:** none
- **Model:** top

### H1: Run header, urgent banner, quit overlay, and Auto-continue
- **Scope:**
  - Move the four CSS files below to classes. The status keeps its 88 px column. The wave board link shows its short label by §3.
  - `UrgentBanner` maps its status to a whole class set for the tint, the border, the word, and the pill, with today's `color-mix` shares. It wraps itself in an isolated box, so the layers paint above the page and below the banner. The banner itself must not be a stacking context.
  - The gap between label and arrow is 6 to 8 px of clear space on **Open run** and **Open the wave board**. The old `.urgent-open` rules go.
  - Not in scope: the `role="status"` slot around the banner (S1), and the menu's content.
- **Files owned:** `packages/web/src/screens/runs/header/{RunHeader,UrgentBanner,HostBanner,QuitOverlay,BarMenu,ThemeControl}.tsx`, `packages/web/src/screens/runs/header/{run-header,urgent-banner,host-banner}.css`, `packages/web/src/screens/runs/header/{urgent-banner,host-banner,bar-menu}.test.ts`, `packages/web/src/screens/runs/header/run-header.test.ts` (new), `packages/web/src/screens/runs/repo-actions/{AutoContinueButton.tsx,auto-continue-button.css}`, `pod-docs/design-drafts/shadcn-layouts-changes/H1/` (new)
- **Success criteria:**
  - `[test]` No other item gives no layer, one gives one, and two or more give two, all hidden from screen readers — packages/web/src/screens/runs/header/urgent-banner.test.ts › stacks one layer for one other item, two for two or more, none for none
  - `[test]` Each status gives its word and `data-tone`, for all five — packages/web/src/screens/runs/header/urgent-banner.test.ts › carries the item status
  - `[test]` The wave board link has one name, `Open the wave board`, with either label — packages/web/src/screens/runs/header/run-header.test.ts › the link keeps its name
  - `[test]` The strip has one mark per step and names its count; a run with no steps has no strip — packages/web/src/screens/runs/header/run-header.test.ts › the progress strip
  - `[test]` The overlay is a status with no buttons — packages/web/src/screens/runs/header/host-banner.test.ts › is a status with no buttons
  - `[manual]` The banner as blocked, needs you, and ready, with 0, 1, and 99 more, at 1280 and 800 px, and with a 400 px sidebar: the title gives way first, nothing overlaps, and the word reads at 4.5:1 or more on the tint. Measure both arrow gaps.
  - `[manual]` A failed Auto-continue save grows the row down, and the strip and link stay in place. `pnpm build`, then `pnpm test:electron real-quit` and `real-resume`, pass.
- **Depends on:** T1, P1
- **One-way door:** none
- **Model:** sonnet

### N1: Flow with a Collapsible panel, Next step card, New session, and Add repo
- **Scope:**
  - **Flow:** the columns sit in a stock `CollapsibleContent`. `Flow` measures its own width. At 384 px or more it is open, with no fold line. Below that the fold line shows, and the flow starts folded. One switch in the code decides both, with no second rule in CSS. Before the first measure, and with no `ResizeObserver`, it counts as wide.
  - Going wide shows the whole flow. Going narrow again returns to the reader's last choice. A new run starts folded.
  - The lines go to `theme/plain/connectors.css`. They are drawn again when the flow opens.
  - **Card and forms:** move the Next step card, the New session form (card and dialog), and Add repo onto P1's parts. The New session form's 24 px of space above it belongs to the card, not to the form.
  - Delete `modal.css`. In `SettingsScreen.tsx`, remove only its import.
- **Files owned:** `packages/web/src/screens/runs/flow/{Flow.tsx,flow.css,flow.test.ts,NextStepCard.tsx,next-step.css,stop-log.test.ts}`, `packages/web/src/theme/plain/connectors.css` (new), `packages/web/src/components/{StopList.tsx,modal.css}`, `packages/web/src/components/modal.test.ts` (the `stop list items` assertion only), `packages/web/src/screens/runs/sessions/{NewSessionForm.tsx,NewSessionDialog.tsx,new-session.css,new-session-flow.test.ts}`, `packages/web/src/screens/runs/repo-actions/{AddRepoDialog.tsx,add-repo-dialog.css,add-repo-flow.test.ts}`, `packages/web/src/screens/settings/SettingsScreen.tsx`, `pod-docs/design-drafts/shadcn-layouts-changes/N1/` (new)
- **Success criteria:**
  - `[test]` At 384 px and with no measure, every step shows and there is no fold button — packages/web/src/screens/runs/flow/flow.test.ts › wide: the whole flow, with no fold line
  - `[test]` At 383 px the flow starts folded to its current step; click, Enter, and Space each open and close the stock panel, with `aria-expanded` right — packages/web/src/screens/runs/flow/flow.test.ts › narrow: the fold line opens and closes the panel
  - `[test]` Narrow and folded, then wide, shows all; narrow again keeps the last choice; another run starts folded — packages/web/src/screens/runs/flow/flow.test.ts › a width change and a run change
  - `[test]` The lines are drawn again when the panel opens — packages/web/src/screens/runs/flow/flow.test.ts › lines after opening
  - `[test]` The card form has no dialog footer and submits once; the dialog has Cancel before New session — packages/web/src/screens/runs/sessions/new-session-flow.test.ts › the card form keeps its own buttons
  - `[test]` A wrapper error shows its reason and Open settings in one alert — packages/web/src/screens/runs/sessions/new-session-flow.test.ts › wrapper errors offer settings
  - `[test]` A path error is under its field only, and marks the field — packages/web/src/screens/runs/repo-actions/add-repo-flow.test.ts › add repo dialog
  - `[manual]` Flow cards in one row share a height. The lines meet the cards after a sidebar drag and after the flow scrolls. The running dot breathes, and stays solid under reduced motion. The calm, blocked, reply, merge, and start cards, and every Add repo step, look as before.
  - `[manual]` `pnpm build`, then `pnpm test:electron real-terminal-tab` and `real-settings`, pass.
- **Depends on:** T1, P1
- **One-way door:** none
- **Model:** top

### Q1: Waiting tab with Collapsible rows, Reply, Answer, and Merge
- **Scope:**
  - **Rows:** closed, the trigger holds the meta line, the two-line preview, and **Show more** when the text is cut. Open, the trigger holds the meta line and **Show less**, and the whole text is in the stock `CollapsibleContent`. The text shows once in each state. Default: it is a visible change, for the change page.
  - A row opened by its reader stays open across Board updates, and closes when its entry leaves. Its Answer, Close, Keep, form, and result stay outside the panel, in reach in both states.
  - Groups keep their panels: Someday starts closed, and a group that holds an open form stays open.
  - Move the tab, the Reply panel (framed and bare), the Answer form, Close and Keep, and the Merge confirm to classes and P1's parts. Kind tags use `Status` with `still`.
- **Files owned:** `packages/web/src/screens/runs/waiting/{WaitingTab,AnswerForm,ReplyPanel,Triage}.tsx`, `packages/web/src/screens/runs/waiting/{waiting-tab,answer-form,reply-panel}.css`, `packages/web/src/screens/runs/waiting/waiting-tab.ts`, `packages/web/src/screens/runs/waiting/{waiting-panel,waiting-tab,reply-view}.test.ts`, `packages/web/src/screens/runs/repo-actions/{MergeConfirm.tsx,merge-confirm.css}`, `pod-docs/design-drafts/shadcn-layouts-changes/Q1/` (new)
- **Success criteria:**
  - `[test]` A row opens and closes by click, Enter, and Space; its text is on the page once, open or closed, and focus stays on the trigger — packages/web/src/screens/runs/waiting/waiting-panel.test.ts › a row opens its text in the stock panel
  - `[test]` An open row stays open when the Board sends the same entry again, and is closed when the entry leaves and comes back — packages/web/src/screens/runs/waiting/waiting-panel.test.ts › open rows across Board updates
  - `[test]` **Show more** shows only on a cut text, and **Show less** while it is open — packages/web/src/screens/runs/waiting/waiting-tab.test.ts › Show more shows only on a clamped body, and Show less while it is open
  - `[test]` Someday starts closed, and a group with an open form stays open — packages/web/src/screens/runs/waiting/waiting-tab.test.ts › a closed group opens while it holds the open answer form or merge confirm
  - `[test]` Escape in the Answer form or the Merge confirm returns focus to the button that opened it — packages/web/src/screens/runs/waiting/waiting-panel.test.ts › answer form focus; › merge confirm focus
  - `[test]` **Run it yourself** starts closed and opens by a press — packages/web/src/screens/runs/waiting/reply-view.test.ts › Run it yourself starts closed and opens by a press
  - `[manual]` At 1280 px each action is at the right of its row, centered on it. At 800 px it is under the text. The rows, the headings, and the empty line share one 16 px text edge. A failed send, a failed Close, and a failed merge each show their dot and reason.
- **Depends on:** T1, P1
- **One-way door:** none
- **Model:** top

### G1: Log, Files, and Terminal tabs
- **Scope:**
  - Move the three tabs to classes. The log keeps its 176 px status rail, so the dots line up across blocks.
  - xterm's own overrides go to `theme/plain/terminal.css`: its full height and its clear viewport. The rest of the terminal is classes.
  - The terminal box keeps an explicit height, so the fit addon reads a real size. A hidden terminal takes no space.
  - Not in scope: the engineer view inside the Log tab, and any terminal behavior.
- **Files owned:** `packages/web/src/screens/runs/log/{ActionLog,LogTab,OtherActivity,SliceLog}.tsx`, `packages/web/src/screens/runs/log/{log-tab,other-activity}.css`, `packages/web/src/screens/runs/log/log-tab.test.ts`, `packages/web/src/screens/runs/files/{FilesTab.tsx,files-tab.css,files-tab.test.ts}`, `packages/web/src/screens/runs/terminal/{TerminalTab,TerminalView}.tsx`, `packages/web/src/screens/runs/terminal/terminal.css`, `packages/web/src/screens/runs/terminal/{terminal-screen,terminal-tab}.test.ts`, `packages/web/src/theme/plain/terminal.css` (new), `packages/desktop/test/real/real-terminal-tab.test.ts`, `pod-docs/design-drafts/shadcn-layouts-changes/G1/` (new)
- **Success criteria:**
  - `[test]` Each sprint is a block named by its heading, with a row group per wave; a status cell holds only a status — packages/web/src/screens/runs/log/log-tab.test.ts › log blocks: one per sprint, named by its heading, its waves as row groups; a fix run has one Agents block
  - `[test]` The open agent's row, and only that row, is marked as current — packages/web/src/screens/runs/log/log-tab.test.ts › the open agent's row
  - `[test]` The Files tab lists its links, or says there are no files — packages/web/src/screens/runs/files/files-tab.test.ts › lists links under headings, or says there are no files
  - `[test]` An ended session shows its stop bar over a faded screen that screen readers skip — packages/web/src/screens/runs/terminal/terminal-tab.test.ts › stop bar
  - `[test]` In the real app, the terminal fills its box, and fits again after a window resize — packages/desktop/test/real/real-terminal-tab.test.ts › the terminal fits its box
  - `[test]` In the real app, a theme pick changes the open terminal's colors — packages/desktop/test/real/real-terminal-tab.test.ts › terminal colors follow the theme
  - `[manual]` At 800 px the Log rows and the stop bar stack with no sideways scroll. A long title wraps and never pushes the rail. The faded and saved screens look as before. `pnpm build`, then `pnpm test:electron real-terminal-tab`, `real-terminal.test`, and `real-resume`, pass.
- **Depends on:** T1, P1
- **One-way door:** none
- **Model:** sonnet

### Z1: Delete the shared run-screen CSS, build the before-and-after page, and update the docs
- **Scope:**
  - `DESIGN.md` still names `.modal-details`, `.modal-field-error`, and `.modal-alert`: name the components instead.
  - Delete `tabs.css`, `shared.css`, and `runs.css`, with their imports. In `base.css`, delete the rules that no remaining screen uses. Empty `old-class-names.json` of run-screen names (T1 already took `action-log`, `log-tab`, `next-desktop`, `next-type`, `ns-text`, `run-item`, and `wrapper-error` out of the markup). `codebase-structure.md` still names the `tab-panels` test, which is gone.
  - From H1: `header/run-header.css` and `header/urgent-banner.css` hold only rules for names that S1 removed. Delete both, with their imports in `RunHeader.tsx` and `UrgentBanner.tsx`. In `feature-details/urgent-banner.md`, the switches are now 576 px (no count), 672 px (a count), and 768 px (the repo name with a count), and the CSS file is gone.
  - From N1: `runs-and-pipeline.md` still says the flow folds at 480 px.
  - From Q1: move `ResultLine` from `AnswerForm.tsx` to `components/` (add the new file to your files). `queue-and-replies.md` still says 820 px, that `Show less` is under the text, and that `shared.css` stops the kind dot.
  - Build `pod-docs/design-drafts/shadcn-layouts-changes.html` from the wave 3 folders: each pair side by side, one line on why, grouped by screen part. Its first item is the 768 px switch from the plan's **Look**. The next sprint adds to this page.
  - Record in `decisions.md`: §3's containers and sizes, and each default of this doc. Mark the defaults as agent defaults.
  - `DESIGN.md`: correct only what this sprint changed (820 px, `run-card`, the phone fold, the accepted misfits). The full Tailwind rules come in the next sprint.
  - Update the four feature docs and `codebase-structure.md` (**Web styling**, and the CSS import order of the run screen).
  - Fix small visual faults that the full check finds, in classes only. A larger one goes in the queue.
- **Files owned:** `packages/web/src/screens/runs/{tabs,shared,runs}.css` (deleted), `packages/web/src/screens/runs/header/{run-header,urgent-banner}.css` (deleted), `packages/web/src/screens/runs/**/*.tsx`, `packages/web/src/theme/base.css`, `packages/web/old-class-names.json`, `packages/web/src/css-files.test.ts` (new), `pod-docs/design-drafts/shadcn-layouts-changes.html` (new), `pod-docs/design-drafts/shadcn-layouts-changes/`, `DESIGN.md`, `pod-docs/decisions.md`, `pod-docs/codebase-structure.md`, `pod-docs/feature-details/{app-shell,runs-and-pipeline,urgent-banner,queue-and-replies}.md`
- **Success criteria:**
  - `[test]` No CSS file is under `screens/runs` or `components`, and `theme/plain` holds only `connectors.css` and `terminal.css` — packages/web/src/css-files.test.ts › where CSS files may be
  - `[test]` The whole-screen tests pass with the files gone — packages/web/src/screens/runs/runs-screen.test.ts › runs screen
  - `[manual]` Search the run screen, `components/`, and `theme/plain/`: no old color name, no `@apply`, no viewport width query, and no `bg-surface`.
  - `[manual]` The whole run screen, each tab, menu, and dialog, in Light, Dark, and System, at 1280 and 800 px, against screenshots from before the sprint: each difference is on the change page. The wave board, engineer view, settings, setup, and viewer look as before.
  - `[manual]` The change page opens from disk, each picture loads, and no picture shows a local path or a user name.
  - `[manual]` `pnpm verify` passes. `pnpm build`, then all of `pnpm test:electron`, pass on Windows, except the known `real-toast` failure.
- **Depends on:** S1, H1, N1, Q1, G1
- **One-way door:** none
- **Model:** top

## Sprint summary

- **Synced with merge-target:** up to date (first sprint)
- **Slices shipped:** K1, L1, T1, P1, S1, H1, N1, Q1, G1, Z1 (PRs #226 to #229)
- **Queue entries:** resolved 4 (L1's docs, H1's two CSS files, Q1's card margins, and the 2026-11-21 Reload banner entry), deferred 9 — see the entries with `sprint: layouts-run-screen` in [the queue](../../handoff-queue.md). Seven of them are look defaults, recorded in [decisions.md](../../decisions.md)
- **Slice log:**
  - K1: top · medium · test-first yes · runtime `pnpm lint` with planted faults, 48 pictures · 4 NOTEs · time lost none
  - L1: top · medium · test-first yes · runtime theme switch, `real-terminal-tab` · 4 NOTEs · time lost none
  - T1: top · medium · test-first partly — moved tests have no red of their own · runtime 42 views, five desktop files · 5 NOTEs · time lost none
  - P1: top · medium · test-first partly — path errors did not change · runtime 24 states, focus under the Reload banner · 6 NOTEs · time lost none
  - S1: top · medium · test-first partly — kept behavior, proved by the red check · runtime `real-layout`, browser at 1280 to 420 px · 6 NOTEs · time lost 10 min
  - H1: sonnet · medium · test-first partly — kept behavior · runtime banner states, `real-quit`, `real-resume` · 2 NOTEs · time lost none
  - N1: top · medium · test-first yes · runtime 26 views, sidebar drag, a saved answer · 3 NOTEs · time lost 8 min (two server tests failed on a busy machine)
  - Q1: top · medium · test-first partly — four failure tests came after the code · runtime rows, forms, faked failures · 3 NOTEs · time lost none
  - G1: sonnet · medium · test-first partly — kept behavior, proved by the red check · runtime Log at 800 px, three desktop files · 7 NOTEs · time lost 10 min (the desktop test lock)
  - Z1: top · medium · test-first yes · runtime 40 pictures, all 14 desktop files · 5 NOTEs · time lost none
  - No wave fix, and no stall
- **For the next sprint:**
  - `.card` in `base.css` is used by the wave board through a joined array (`cardClass` in `BoardScreen.tsx`), which the lint and a plain search miss. `.chip`, `.status`, `.frame`, `.muted`, `.mono`, and `.eyebrow` stay for the other screens too.
  - Old color names are left in comments of `flow/plan-view.ts` and `terminal/terminal-tab.ts`, in `--color-surface` in `theme/index.css`, in strings of `old-css-layer.test.ts`, and in `features.md` rows 15, 29, 30, and 54.
  - `font-heading` in `old-class-names.json` is used by `components/ui/Dialog.tsx` and has no effect.
  - `AlertBanner` has `in-[.setup]:mb-0`. The `.setup > .alert-banner` rule in `setup.css` matches nothing.
  - `Main` and `Notice` are exported from `RunsScreen.tsx`.
- **Agent context at hand-back:** 3,424,410 (the sprint-planner and ten engineers) — *each agent's final context size, not tokens billed*
