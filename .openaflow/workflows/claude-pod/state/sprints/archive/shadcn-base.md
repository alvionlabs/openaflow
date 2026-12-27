# Sprint: shadcn base

_From plan: pod-docs/plans/shadcn-migration.md · Slug: shadcn-base · Status: archived · Generated: 2026-12-19_

## Status board

| Wave | Slice | Title | Branch | PR | Status | Confidence | Depends on |
|------|-------|-------|--------|----|--------|------------|------------|
| 1 | L1 | Look: Tailwind, the neutral theme, the first shadcn components, and the DOM test setup | shadcn-base-L1 | [merged](https://github.com/alvionlabs/openaflow/pull/211) | done | medium | — |
| 2 | V1 | Viewer file list: collapsible groups, and a dropdown at 820 px and below | shadcn-base-V1 | [merged](https://github.com/alvionlabs/openaflow/pull/212) | done | medium | L1 |

## Shared contract

### 1. Which rule wins
- The plan's **Look** and **Key decisions** win over `DESIGN.md` for colors, the focus ring, button padding, and icon balance. `DESIGN.md` itself changes in sprint `shadcn-controls`. Its behavior, layout, and spacing rules still hold.
- Use a stock Tailwind class first. A custom value needs a comment with the reason.

### 2. Colors (`packages/web/src/theme/tokens.css`)
- The file keeps its path and its three blocks: `:root` (light), `:root:not([data-theme="light"])` inside the dark media query, and `:root[data-theme="dark"]`. Both dark blocks hold the same values.
- It holds the stock shadcn `neutral` names and values. Write each color as its `#rrggbb` equal. Only the see-through dark `--border` and `--input` differ: white at 10% and at 15%.
- Old names stay until their CSS goes:

| Old name | Light | Dark |
|----------|-------|------|
| `--bg`, `--fg` | `--background`, `--foreground` | same |
| `--surface` | `#ffffff` (card) | `#171717` (card) |
| `--hover` | `--accent` | same |
| `--border-strong` | `#d4d4d4` | `#404040` |
| `--focus` | `#171717` (primary) | `#e5e5e5` (primary) |
| `--primary-bg`, `--primary-fg` | `--primary`, `--primary-foreground` | same |
| `--faint` | `#737373` | `#737373` |
| `--danger`, `--danger-fg` | `#b81d25`, `#ffffff` | `#ff6467`, `#0a0a0a` |
| five status colors | the plan's Look | the plan's Look |

- `--focus` is not the stock ring gray: that gray fails contrast as the terminal's cursor and as link text. `--danger` in light keeps its old red: the stock red is about 3.7:1 on the old menu's red tint. Both exceptions go with their old rules.
- `--border` and `--muted` are now shadcn's. `--muted` is a **fill**. All old CSS that used `--muted` for text or a line uses `--muted-foreground`.
- **Muted text on a fill:** light `--muted-foreground` on `--accent` or `--muted` is about 4.35:1, under the 4.5:1 rule. The stock values stay. Text on those fills uses `--foreground` instead, in old CSS and in new parts.
- Corners: `--radius-sm`, `--radius-md`, and `--radius-lg` take Nova's own scale from its `--radius`, for the old CSS and the new components alike. `--radius-pill` stays.
- **Read outside the CSS:** the terminal reads `--surface`, `--fg`, `--focus`, `--border-strong`, and `--mono`. The tray script reads the dark `--needs-you`. These must compute to solid colors. `--needs-you` and the terminal's four colors are literal `#rrggbb` in the file.
- Fonts: Tailwind's sans is Geist and its mono is Geist Mono, from `/fonts/`. Only weights 400, 500, and 600 ship (mono: 400 and 500). Nothing loads from another host.

### 3. Layers and theme switch
- Layer order, lowest first: Tailwind's `theme`, Tailwind's `base`, **`old`**, `components`, `utilities`.
- All CSS under `packages/web/src` that exists today is in `old`, except `tokens.css` and `fonts.css`. `@xterm/xterm/css/xterm.css` is in `old` too, before `terminal.css`; unlayered, it would beat `terminal.css`.
- Inside `old`, the files keep today's load order. An `!important` rule in a lower layer beats one in a higher layer.
- Tailwind's `dark:` classes apply when `data-theme="dark"`, and when there is no `data-theme` and the OS is dark. They never apply under `data-theme="light"`.

### 4. Components (`packages/web/src/components/ui`)
- Stock Nova components on Base UI, copied into the repo. One PascalCase `.tsx` file per component, local imports with their extension, no `@/` alias.
- L1 ships `Button.tsx` (`Button`, `buttonVariants`), `Collapsible.tsx` (`Collapsible`, `CollapsibleTrigger`, `CollapsibleContent`), `DropdownMenu.tsx` (the stock `DropdownMenu*` parts), and `cn.ts` (`cn`).
- New parts use Lucide icons. Old screens keep `theme/icons.tsx` until sprint `shadcn-controls`.

### 5. Tests
- Vitest includes only `*.test.ts`, so tests use `createElement`, not JSX. A DOM test opts in to `jsdom` in its own file; all other tests stay in Node. The expected way is `// @vitest-environment jsdom` on line 1. L1 confirms that it works with the installed Vitest, and writes the way that works in `codebase-structure.md`.
- `packages/web/test/dom.ts` exports `renderDom(element)`, which gives Testing Library's queries and a `user`; `setNarrow(on: boolean)`, which sets what `matchMedia('(max-width: 820px)')` answers and fires its change event; and cleanup after each test. It also fills the browser parts that Base UI needs and jsdom lacks.
- Tests check behavior. No test reads CSS text except `theme/contrast.test.ts`, `theme/terminal-theme.test.ts`, and desktop's `tray-assets.test.ts`.
- Real Electron tests run on Windows after `pnpm build`, by name: `pnpm test:electron <file>`. They use temp folders only.

## Per-slice detail

### L1: Look: Tailwind, the neutral theme, the first shadcn components, and the DOM test setup
- **Scope:** build contract §2 to §5.
  - Add every dependency of this sprint, so V1 adds none. What ships in the page goes in web's `dependencies`, because the licence notices read only those. Vitest loads `jsdom` from the repo root, so `jsdom` is a root devDependency.
  - You choose how the old files get into `old`, for example a small Vite plugin. Do not move the CSS imports out of their components.
  - Tailwind's reset changes elements that relied on browser defaults: dialog margins, list bullets, inline SVGs, and button cursors. Fix a changed old screen in its old CSS.
  - Move old muted text on a `--hover` fill to `--foreground` (§2). Known fills: the listbox's active option, the hovered and selected run card, the open wave-board card, the selected log row, and pressed or hovered buttons.
  - The dark page is now `#0a0a0a`: change the window's background in `window-rules.ts` and the dark `theme-color` in `index.html`, so no other black shows at load.
  - **Delete** these tests, which only read CSS text: `tokens.test.ts`, `controls.test.ts`, `look.test.ts`, `setup-look.test.ts`, `runs-css.test.ts`, `remove-css.test.ts`, `viewer-css.test.ts`, and the helper `screen-css.ts`. **Trim** only the CSS-text parts from `listbox.test.ts`, `urgent-banner.test.ts`, `reload-banner.test.ts`, `runs-screen.test.ts`, and `web-page.test.ts`; keep every logic and markup test.
  - Docs: one `decisions.md` entry that replaces what the plan's "Entries this plan replaces" lists, with the two exceptions in §2. Update `codebase-structure.md` (Tailwind, layers, `components/ui`, DOM tests, the removed helper) and the feature details that name old colors or deleted tests.
  - Not in scope: new controls on any screen, the viewer list, `DESIGN.md`.
- **Files owned:**
  - Setup: `package.json`, `pnpm-lock.yaml`, `pnpm-workspace.yaml`, `vitest.config.ts`, `.ls-lint.yml`, `packages/web/package.json`, `packages/web/tsconfig.json`, `packages/web/vite.config.ts`, `packages/web/src/vite-config.test.ts`, `packages/web/index.html`, `packages/web/src/theme-boot.test.ts`, `packages/web/src/main.tsx`
  - Layer: `packages/web/old-css-layer.ts` (new, if you use a plugin), `packages/web/src/old-css-layer.test.ts` (new)
  - Theme: all of `packages/web/src/theme/` except `icons.tsx`, `icons.test.ts`, `theme.ts`, and `theme.test.ts`; `packages/web/src/theme/contrast.test.ts` (new)
  - Old CSS: every existing `.css` file under `packages/web/src/components/` and `packages/web/src/screens/`
  - Components: `packages/web/src/components/ui/Button.tsx`, `Collapsible.tsx`, `DropdownMenu.tsx`, `cn.ts`, `button.test.ts`, `dropdown-menu.test.ts` (all new); `packages/web/test/dom.ts` (new)
  - Tests to delete or trim: `packages/web/src/web-page.test.ts`, `packages/web/src/components/{look,listbox,reload-banner}.test.ts`, `packages/web/src/screens/setup/setup-look.test.ts`, `packages/web/src/screens/viewer/viewer-css.test.ts`, `packages/web/src/screens/runs/{runs-css,remove-css,runs-screen}.test.ts`, `packages/web/src/screens/runs/screen-css.ts`, `packages/web/src/screens/runs/header/urgent-banner.test.ts`
  - Desktop: `packages/desktop/src/window/window-rules.ts`, `packages/desktop/src/window/window-rules.test.ts`, `packages/desktop/scripts/licence-notices.ts`, `packages/desktop/scripts/licence-notices.test.ts`, `packages/desktop/scripts/make-tray-icons.ts`, `packages/desktop/test/repo-checks/tray-assets.test.ts`, `packages/desktop/test/real/real-terminal-tab.test.ts`
  - Docs: `pod-docs/decisions.md`, `pod-docs/codebase-structure.md`, `pod-docs/feature-details/{app-shell,runs-and-pipeline,urgent-banner,wave-board}.md`
- **Success criteria:**
  - `[test]` The theme holds the Look's palette and §2's old-name values, and both dark blocks are equal — packages/web/src/theme/contrast.test.ts › palette
  - `[test]` In both themes these pairs reach 4.5:1: foreground on background, card, popover, muted, and accent; muted-foreground on background, card, and popover; primary-foreground on primary; destructive on background and card; `--danger` on card and on its 14% and 18% tints over card — packages/web/src/theme/contrast.test.ts › text contrast
  - `[test]` The terminal gets four solid hex colors in each theme; text and the letter under the cursor reach 4.5:1, and the cursor 3:1 — packages/web/src/theme/terminal-theme.test.ts › contrast
  - `[test]` The tray dot's color still comes from the dark `--needs-you`, and the committed icons keep their bytes — packages/desktop/test/repo-checks/tray-assets.test.ts › tray icons come from the app icon
  - `[test]` An old CSS file and xterm's CSS go into `old`; `tokens.css`, `fonts.css`, the Tailwind entry, and another package's CSS do not — packages/web/src/old-css-layer.test.ts › which files are layered
  - `[test]` In the real app, a link with `text-primary-foreground` and an `h2` with `text-sm` show the class's color and size, not the old element rules'; an `h2` with no class keeps the old size — packages/desktop/test/real/real-terminal-tab.test.ts › classes beat the old rules
  - `[test]` In the real app, a `dark:` class from `Button.tsx` applies for Dark, and for System on a dark OS; it does not apply for Light on a dark OS, or for System on a light OS — packages/desktop/test/real/real-terminal-tab.test.ts › dark classes follow the theme
  - `[test]` In the real app, the terminal's background and text match `--surface` and `--fg` in Dark, and again after a switch to Light with the terminal open — packages/desktop/test/real/real-terminal-tab.test.ts › terminal colors follow the theme
  - `[test]` `Button` renders a `button` with `type="button"` unless told otherwise, passes `disabled`, and `cn` lets a later class win over an earlier one of the same kind — packages/web/src/components/ui/button.test.ts › button
  - `[test]` The menu opens with Enter and with a click, arrow keys move between items, Enter picks, and Escape closes with focus back on the trigger — packages/web/src/components/ui/dropdown-menu.test.ts › keys and focus
  - `[test]` The window opens on `#0a0a0a` — packages/desktop/src/window/window-rules.test.ts › window options with the preload
  - `[test]` The dark `theme-color` is `#0a0a0a`, and the boot script is unchanged — packages/web/src/theme-boot.test.ts › paints the stored theme before the app CSS loads
  - `[test]` The notices name Base UI, `lucide-react` (ISC), and `class-variance-authority` (Apache-2.0), each with its licence text — packages/desktop/scripts/licence-notices.test.ts › the notices name the shadcn packages
  - `[manual]` Old screens keep their layout: compare before and after for the run screen with each tab, the wave board, the engineer view, the viewer, settings, setup, each menu, and each dialog (centered, dimmed page behind), in light and dark, at 375 px and at desktop width. Only colors and corner sizes may differ. Use a copy of a fixture repo in temp folders; put the image pairs in the PR.
  - `[manual]` Load the page in Light, Dark, and System: no flash of the other theme.
  - `[manual]` With the network off, the built app shows Geist and loads nothing from another host (check the network log).
  - `[manual]` `pnpm build`, then all of `pnpm test:electron`, pass on Windows, and `pnpm package` builds with its notices file.
- **Depends on:** —
- **One-way door:** none
- **Model:** top

### V1: Viewer file list: collapsible groups, and a dropdown at 820 px and below
- **Scope:** replace the `Rail` in the viewer with a `ViewerFiles` component, built from `components/ui` and stock classes. The top bar, the frame, the view link, and the words in `viewer-view.ts` stay. `RailGroup` gains `kind: RunFileKind`.
  - **Wide (821 px and up):** a list at the left of the frame, 208 px wide, that scrolls by itself. Each group is a `Collapsible`. Its heading button shows a Lucide chevron, the heading, and the file count in 12 px. Rows are links, cut with an ellipsis, with the full path as their title. The open file's row has the accent fill and `aria-current="page"`.
  - **Narrow (820 px and below):** a dropdown above the frame in place of the list, never both. The trigger is a full-width outline `Button` with the open file's name and a chevron. Its accessible name starts with "Files". The menu has the same groups as labels, always all shown, and each file is a link item; the open file is marked `aria-current="page"`. With no open file in the run, the trigger reads "Choose a file". With no files, neither the list nor the dropdown shows.
  - **The switch** uses `matchMedia('(max-width: 820px)')` and follows changes live. A string render with no window reads as wide.
  - **Picking** goes to the file's viewer hash. Picking the open file closes the menu and changes nothing else.
  - **Closing:** the page gets no click from a press inside the frame, so the open menu also closes when the window loses focus (`blur`).
  - **Closed groups** (`group-memory.ts`, pure, storage passed in): key `openaflow-viewer-closed`, a JSON array of group kinds, for all runs.
    - Nothing stored, malformed JSON, or a value that is not an array → all open. Unknown kinds are ignored.
    - Storage that throws → all open, and groups still open and close for this page view.
    - A toggle stores what the group shows after the click: closed adds its kind, open removes it. It reads the stored set again and changes only its own kind, so two windows do not wipe each other's choice.
    - The open file's group starts open even if it is stored as closed; this does not change the stored value. You can still close it. When the open file changes to one in a closed group, that group opens. A group that is open on the page does not close because you picked a file elsewhere.
  - Rows and menu items are links. The old `a` rules (underline, hover color) still apply to any property that no class sets, so set those with classes.
  - Remove the rail's rules from `viewer.css`. Update `file-viewer.md` (what it is, how it works, watch out, history).
  - Not in scope: the top bar's buttons and icons, the run screen's Files tab, a `lost · retrying` state.
- **Files owned:** `packages/web/src/screens/viewer/ViewerScreen.tsx`, `packages/web/src/screens/viewer/ViewerFiles.tsx` (new), `packages/web/src/screens/viewer/viewer-files.test.ts` (new), `packages/web/src/screens/viewer/group-memory.ts` (new), `packages/web/src/screens/viewer/group-memory.test.ts` (new), `packages/web/src/screens/viewer/viewer-view.ts`, `packages/web/src/screens/viewer/viewer-view.test.ts`, `packages/web/src/screens/viewer/viewer.css`, `packages/web/src/components/ui/Collapsible.tsx`, `packages/web/src/components/ui/DropdownMenu.tsx`, `packages/web/test/dom.ts`, `packages/desktop/test/real/real-frame-links.test.ts`, `pod-docs/feature-details/file-viewer.md`
- **Success criteria:**
  - `[test]` Stored kinds read back; nothing, malformed JSON, a non-array, unknown kinds, and a storage that throws give the results above — packages/web/src/screens/viewer/group-memory.test.ts › reads closed groups
  - `[test]` A toggle adds or removes only its own kind, keeps a kind stored meanwhile by another window, and ignores a storage that refuses the write — packages/web/src/screens/viewer/group-memory.test.ts › saves one group
  - `[test]` The rail lists `runFiles` under the same headings in order, each group with its `kind` and each row with its viewer hash — packages/web/src/screens/viewer/viewer-view.test.ts › rail
  - `[test]` A group's heading button has `aria-expanded` and the file count; a click and Enter each hide and show its rows — packages/web/src/screens/viewer/viewer-files.test.ts › a group opens and closes
  - `[test]` A closed group is still closed after a new mount, also for another run — packages/web/src/screens/viewer/viewer-files.test.ts › closed groups are remembered
  - `[test]` The open file's group starts open though it is stored as closed, and the stored value does not change; a click then closes it, and it is still stored as closed — packages/web/src/screens/viewer/viewer-files.test.ts › the open file's group starts open
  - `[test]` A change to a file in a closed group opens that group, and no other group closes — packages/web/src/screens/viewer/viewer-files.test.ts › the open file changes
  - `[test]` Narrow shows only the dropdown, wide shows only the list, and a live change swaps them — packages/web/src/screens/viewer/viewer-files.test.ts › narrow and wide
  - `[test]` The trigger names the open file, or reads "Choose a file" when the file is not in the run; a run with no files shows neither — packages/web/src/screens/viewer/viewer-files.test.ts › the dropdown's name
  - `[test]` The menu shows every group and file, also the groups closed in the list; a pick by click and by Enter goes to the file's hash and closes the menu; a pick of the open file only closes it — packages/web/src/screens/viewer/viewer-files.test.ts › picking a file
  - `[test]` Escape closes the menu with focus on the trigger, and a window `blur` closes it — packages/web/src/screens/viewer/viewer-files.test.ts › closing the menu
  - `[test]` In the real app, with a temp repo whose run has files in two or more groups, and the window at its 800 px minimum: the test first proves that the page is 820 px or less and the dropdown shows. Then the dropdown opens, a press inside the frame closes it, a pick frames the new file, and the page does not scroll sideways — packages/desktop/test/real/real-frame-links.test.ts › viewer dropdown
  - `[manual]` At desktop width, in light and dark: the list looks like the plan's draft (direction A), a long name is cut, and a long list scrolls without moving the frame.
  - `[manual]` At 375 px and 820 px, in light and dark: the dropdown sits above the frame, the menu fits the window, and nothing scrolls sideways. At 821 px the list shows.
  - `[manual]` Keyboard only: the focus ring shows on each heading, row, trigger, and menu item, and it is shadcn's own ring.
  - `[manual]` `pnpm build`, then all of `pnpm test:electron`, pass on Windows.
- **Depends on:** L1
- **One-way door:** none
- **Model:** top

## Sprint summary

- **Synced with merge-target:** up to date (`pod-staging` has no commits past the plan branch)
- **Slices shipped:** L1, V1
- **Queue entries:** resolved 0, deferred 7 — the 2026-12-19 entries with `sprint: shadcn-base` in [handoff-queue.md](../../handoff-queue.md): two old colors that are not stock, the Log tab blocks in light, text on the banner tint and pressed buttons, no test for old gray-on-fill text, the menu focus look, no test for a long viewer list, and an open file out of view in a long list
- **Slice log:**
  - `L1: top · medium · test-first partly — the terminal and tray tests were green on the base, proven by red checks · runtime the built app, pnpm dev, and the real Electron app; 130 before-and-after screen pairs · 5 NOTEs · time lost none`
  - `V1: top · medium · test-first partly — the real-app dropdown test came after the code, proven by red checks · runtime pnpm dev, the built app, and the real Electron app · 3 NOTEs · time lost none`
  - Fix after the sprint's first CI run, [PR #214](https://github.com/alvionlabs/openaflow/pull/214): the `viewer dropdown` test reloaded the page with no `claude`, so CI showed the setup check. The test now has a stand-in file. No stall
- **Sprint CI:** [PR #213](https://github.com/alvionlabs/openaflow/pull/213), a draft now closed — all four jobs pass on Windows and Linux, on `b41cfe90`
- **For the next sprint:**
  - A desktop test that loads the page again needs `OPENAFLOW_CLAUDE_BIN` set to a stand-in file. CI has no `claude`, and the app then shows the setup check. To see it here, point that variable at a path that does not exist.
  - After a web-only change, run `pnpm build` before `pnpm test:electron`: the server serves a copy of the page.
  - Pick one focus look for all menus (queue, V1). `DropdownMenuLinkItem` in `components/ui/DropdownMenu.tsx` shows the ring and the fill.
  - New `.css` files land in the `old` layer, so style new parts with classes.
- **Agent context at hand-back:** 1,038,366 (planner 343,249, L1 457,931, V1 237,186) — *each agent's final context size, not tokens billed*
