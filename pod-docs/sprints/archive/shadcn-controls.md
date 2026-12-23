# Sprint: shadcn controls

_From plan: pod-docs/plans/shadcn-migration.md · Slug: shadcn-controls · Status: archived · Generated: 2026-12-20_


## Status board

| Wave | Slice | Title | Branch | PR | Status | Confidence | Depends on |
|------|-------|-------|--------|----|--------|------------|------------|
| 1 | K1 | The stock components, the shared dialog, and the New session and Add repo forms | shadcn-controls-K1 | [merged](https://github.com/alvionlabs/openaflow/pull/215) | done | medium | — |
| 2 | S1 | Run screen shell: sidebar, run header, both ⋯ menus, theme, and tabs | shadcn-controls-S1 | [merged](https://github.com/alvionlabs/openaflow/pull/216) | done | medium | K1 |
| 2 | R1 | Run screen content: flow, Next step card, Waiting, Reply, Merge, and the stop bar | shadcn-controls-R1 | [merged](https://github.com/alvionlabs/openaflow/pull/216) | done | medium | K1 |
| 2 | P1 | Other screens: settings, setup, viewer, wave board, and engineer view | shadcn-controls-P1 | [merged](https://github.com/alvionlabs/openaflow/pull/216) | done | medium | K1 |
| 3 | Z1 | Delete the old control CSS and icons, and rewrite `DESIGN.md` and the docs | shadcn-controls-Z1 | [merged](https://github.com/alvionlabs/openaflow/pull/217) | done | medium | S1, R1, P1 |

Wave 2 is cut by screen area, not by control: one screen file uses several controls, so a cut by control would put the same file in many slices. K1 goes first, because all of wave 2 needs its parts.

## Shared contract

### 1. Stock first
- The human's rule ([decisions.md](../decisions.md#2026-12-20--shadcn-look-picks-after-sprint-1-human)): use each component as it ships. Add no custom value and no wrapper to fit an old layout. A small misfit waits for plan 2. Broken behavior, unreadable text, and sideways scroll do not.
- Stock props, variants, and Tailwind classes are fine. A custom value needs a comment with the reason.
- The layout CSS of each screen stays until plan 2. Each slice deletes the control rules it makes dead in the CSS files it owns. Only Z1 edits `theme/`.
- The Log tab's blocks keep no fill and no border in light.

### 2. Old to new

| Old | New |
|-----|-----|
| `.btn` | `Button variant="outline"` |
| `.btn.primary` | `Button` (default variant) |
| `.btn.quiet`, `.btn.ghost` | `Button variant="ghost"` |
| `.btn.danger` | `Button variant="destructive"` |
| `.btn.sm` | the same variant, `size="sm"` |
| `.btn.icon`, `.btn.sm.icon` | `size="icon"`, `size="icon-sm"`, with an `aria-label` |
| `<a class="btn …">` | `<a className={buttonVariants({ … })}>`, so it stays a link |
| `.input`, `textarea.input` | `Input`, `Textarea` |
| `.switch` | `Switch` with a `Label` |
| `Listbox` | `Select` |
| `.tabs`, `.tab` | `Tabs` (§4) |
| `.menu`, `.mi` | `DropdownMenu` (§5) |
| `.seg` (theme) | radio items in the ⋯ menu (§5) |
| an `aria-pressed` button | `Toggle` |
| a fold button with `aria-expanded` | `Collapsible` parts, with its present layout classes |

- `Button` is `type="button"` by default. A form's submit needs `type="submit"`.
- Old names that tests and layouts use stay: `.next-step`, `form.new-session`, `input.ns-text`, `.modal-alert`, `.modal-alert-text`, `.wrapper-error*`, `.settings-main`, `#settings-*`, `#run-menu-trigger`, `merge-pr-<N>`, and the `run-more-…` ids.

### 3. Icons
- Every icon is from `lucide-react`. In a `Button`, mark it `data-icon="inline-start"` or `"inline-end"`. Elsewhere use `size-4`. Lucide hides its icons from screen readers; do not undo that.

| Old | Lucide | Old | Lucide |
|-----|--------|-----|--------|
| `plus` | `Plus` | `alert` | `CircleAlert` |
| `more` | `Ellipsis` | `blocked` | `Ban` |
| `check` | `Check` | `fast-forward` | `FastForward` |
| `chevron-right`, `chevron-down` | `ChevronRight`, `ChevronDown` | `pause` | `Pause` |
| `arrow-right` | `ArrowRight` | `document` | `FileText` |
| `folder` | `Folder` | `external` | `ExternalLink` |
| `circle` | `Circle` | `back` | `ChevronLeft` |
| `dot` | `Circle` with `fill-current` | `arrow-up`, `close` | unused, drop |

### 4. Tabs
- **Choice:** the stock `Tabs`, with the stock `line` variant. Base UI allows `value={null}`, which means that no tab is open, so all tabs can be closed. The plan also asks for shadcn's arrow keys on tabs.
- `RunsScreen` controls the value. One `onClick` on each tab calls today's `press(tab)`. Do not also use `onValueChange`, which does not fire for the open tab.
- A press on a closed tab opens it. A press on the open tab closes it, also with Enter and Space. Arrow keys only move focus.
- With all tabs closed, the Tab key still reaches the tab bar.
- Tabs now have `role="tab"` and `aria-selected`, not `aria-expanded`. Tests find them by role and name.

### 5. Menus
- Arrow keys move, Enter picks, Escape closes and returns focus to the trigger. Focus shows only the gray fill, with no ring, also on `DropdownMenuLinkItem`.
- The header's ⋯ menu, top to bottom: the theme (a radio group labeled "Theme": System, Dark, Light), `Ports <N>` as a plain label that takes no focus, New session, a separator, Forget this run, Remove repo. The last two use `variant="destructive"`. The rules for when each part shows do not change.
- A theme pick applies and saves at once, and the menu stays open. Every other item closes the menu.

### 6. Dialogs (`packages/web/src/components/Modal.tsx`)
- `Modal` holds only our rules on the stock `Dialog`. Props: `title`, `busy`, `onClose`, `children`, optional `initialFocus` (a ref), and optional `returnFocusTo` (an element id). It is open while it is mounted. It has no X button, because each dialog has its own Cancel or Close.
- Escape or a press outside calls `onClose` once. While `busy`, both do nothing. A press that starts inside and ends outside does nothing.
- **First focus:** Cancel in a removal, the path field in Add repo, the text field in New session.
- **After a failed delete,** focus returns to Cancel. When a focused button turns off, focus stays in the dialog.
- **On close,** focus goes to `returnFocusTo`, looked up after the dialog leaves. If something else already took focus, it stays there. If that element is gone, the header's ⋯ button takes it, as today.
- A dialog taller than the window scrolls inside itself.
- An open `Select` inside a dialog takes Escape first: the list closes and the dialog stays.
- The quit overlay (`z-index: 100`) stays above dialogs and menus, which use the stock `z-50`.

### 7. Contrast
- Stock red text on stock red tints is under 4.5:1 in light: about 4:1 on the 10% tint (a destructive button, and a focused destructive menu item). The stock values stay, because the plan takes shadcn's own destructive color. Z1 records this exception.
- All other text keeps 4.5:1. Gray text on a gray fill uses `text-foreground`.

### 8. Tests
- Dialogs and menus render in a portal, so a string render shows nothing of them. Keep logic tests as they are. Move a string test of a dialog or menu to `renderDom` only where this doc names the behavior; delete the rest.
- Tests find parts by role, name, and words, not by classes.
- `packages/web/test/markup.ts` (K1) reads string renders: `tabsIn(html)` gives each tab's label and whether it is open; `primaryIn(html)` gives the names of the primary buttons. In wave 2 both accept the old and the new markup, so a slice does not break another slice's tests. Z1 removes the old half.
- **Desktop tests:** run `pnpm build` first, because the server serves a built page. A test that reloads the page needs `OPENAFLOW_CLAUDE_BIN` set to a stand-in file. CI does not run `real-exit` or `real-token`.

## Per-slice detail

### K1: The stock components, the shared dialog, and the New session and Add repo forms
- **Scope:**
  - Add these stock Nova components in `components/ui`, in the way `codebase-structure.md` (**Web styling**) describes: `Input`, `Textarea`, `Label`, `Switch`, `Select`, `Tabs`, `Toggle`, `Dialog`. Add a dependency only if a stock file needs it.
  - Take the ring off `DropdownMenuLinkItem` (§5).
  - Rebuild `Modal` and `ConfirmModal` (§6). Keep `returnFocus` exported from `modal.ts`, because `RunsScreen` imports it. Delete the native-dialog rules.
  - Move New session and Add repo to the new controls and icons, in the dialog and on the Next step card. The listbox moves here, because a Base UI list would open behind a native dialog. `Select` keeps the label, the command, and the muted line of each option, and the divider before Plain session. The `ListboxItem` type moves to `new-session-flow.ts`. Delete `Listbox.tsx`, `listbox.ts`, and their CSS and test.
  - Change the buttons and icons in `ModalAlert` and `ReloadBanner`. The alert box keeps its markup and look.
  - Write `test/markup.ts`, and use it in `runs-screen.test.ts` and `tab-panels.test.ts`. Also make the checks there that two wave-2 slices share free of classes and attribute order: the Settings page's Back, the flow's fold line, the open tab's panel, and the Waiting toggles.
  - Not in scope: the ⋯ menus, the tabs, and every other screen.
- **Files owned:**
  - `packages/web/package.json`, `pnpm-lock.yaml`
  - `packages/web/src/components/ui/{Input,Textarea,Label,Switch,Select,Tabs,Toggle,Dialog}.tsx` (new), `packages/web/src/components/ui/DropdownMenu.tsx`
  - `packages/web/src/components/ui/dropdown-menu.test.ts`, `packages/web/src/components/ui/select.test.ts` (new)
  - `packages/web/src/components/{Modal,ConfirmModal,DialogAlert,ModalAlert,ReloadBanner,Listbox}.tsx`, `packages/web/src/components/{modal,listbox}.ts`, `packages/web/src/components/{modal,listbox,alert-banner}.css`
  - `packages/web/src/components/{modal,listbox,dialog-reload,reload-banner}.test.ts`
  - `packages/web/src/screens/runs/sessions/{NewSessionDialog,NewSessionForm}.tsx`, `new-session-flow.ts`, `new-session.css`, `new-session-flow.test.ts`, `new-session-reload.test.ts` (same folder)
  - `packages/web/src/screens/runs/repo-actions/AddRepoDialog.tsx`, `add-repo-dialog.css`, `add-repo-flow.test.ts`, `remove-flow.test.ts`, `forget-flow.test.ts` (same folder)
  - `packages/web/src/screens/runs/{runs-screen,tab-panels}.test.ts`, `packages/web/test/dom.ts`, `packages/web/test/markup.ts` (new)
  - `packages/desktop/test/real/real-terminal-tab.test.ts`
- **Success criteria:**
  - `[test]` Escape and a press outside each call `onClose` once; while busy neither does; a press from inside to outside does not — packages/web/src/components/modal.test.ts › closing the dialog
  - `[test]` A removal opens with focus on Cancel; after a busy delete that fails, Cancel has focus again and the error shows once — packages/web/src/components/modal.test.ts › focus on Cancel
  - `[test]` While busy, focus stays in the dialog though its focused button turned off — packages/web/src/components/modal.test.ts › focus while busy
  - `[test]` On close, focus goes to the opener; it stays where something else took it; a missing opener throws nothing — packages/web/src/components/modal.test.ts › focus returns
  - `[test]` Add repo opens with focus in the path field; a path error marks the field, shows under it only, and turns Add off; a system error shows in the box only — packages/web/src/screens/runs/repo-actions/add-repo-flow.test.ts › add repo dialog
  - `[test]` A dialog's stale-token error has one Reload; other errors, and the form on the card, have none — packages/web/src/components/dialog-reload.test.ts › one Reload
  - `[test]` The list opens by click and by ArrowDown, End and Enter pick the last option, typing a letter finds an option, and a disabled list does not open — packages/web/src/components/ui/select.test.ts › keys and pick
  - `[test]` In a dialog, Escape closes the open list and not the dialog; a second Escape closes the dialog — packages/web/src/components/ui/select.test.ts › escape inside a dialog
  - `[test]` The form shows the picked skill's label and bare command name, and a pick changes the text field's label — packages/web/src/screens/runs/sessions/new-session-flow.test.ts › bare skill names
  - `[test]` `tabsIn` and `primaryIn` read both the old and the new markup — packages/web/src/screens/runs/runs-screen.test.ts › reads old and new markup
  - `[test]` In the real app, the card's list picks Plain session by keys; ⋯ New session opens the dialog with focus in the text field, its list opens above the dialog and takes a click, and Escape returns focus to ⋯ — packages/desktop/test/real/real-terminal-tab.test.ts › the form by keys
  - `[manual]` Each dialog and the open list in light and dark, at 375 px and desktop width: centered, page dimmed, readable, no sideways scroll. In a short window, the buttons can be reached.
  - `[manual]` `pnpm build`, then `pnpm test:electron real-terminal-tab`, `real-settings`, and `real-frame-links` pass on Windows.
- **Depends on:** —
- **One-way door:** none
- **Model:** top

### S1: Run screen shell: sidebar, run header, both ⋯ menus, theme, and tabs
- **Scope:**
  - Move the sidebar's Add repo and Settings buttons, the header's wave board link, the urgent banner's Open run link, Auto-continue, both ⋯ menus, and the theme control to the new parts and icons.
  - Build the tabs (§4) and the menus (§5). `BarMenu` keeps its props and `MENU_TRIGGER_ID`.
  - The sidebar card's ⋯ menu has one item, Remove repo. Base UI places the menu, so delete `menu-parts.tsx`, `menu-view.ts`, `menu-position.ts`, their tests, and the `menu-parts.tsx` entry in `.ls-lint.yml`.
  - Auto-continue is a `Toggle` in the stock pressed look, with no blue tint. While it saves it uses `aria-disabled`, not `disabled`, so it keeps focus and ignores presses.
  - A menu item that opens a dialog must not lose focus to the closing menu: the dialog's first focus wins (§6).
  - Not in scope: the content of the tabs and the Next step card, and `components/`.
- **Files owned:**
  - `packages/web/src/screens/runs/RunsScreen.tsx`, `runs.css`, `runs-screen.test.ts` (same folder)
  - `packages/web/src/screens/runs/header/{BarMenu,ThemeControl,RunHeader,UrgentBanner,menu-parts}.tsx`, `menu-view.ts`, `menu.css`, `run-header.css`, `urgent-banner.css`, `bar-menu.test.ts`, `menu-view.test.ts`, `urgent-banner.test.ts` (same folder)
  - `packages/web/src/screens/runs/list/{RunMoreMenu,RunsList}.tsx`, `menu-position.ts`, `run-more-menu.css`, `runs-list.css`, `menu-position.test.ts`, `run-more.test.ts` (same folder)
  - `packages/web/src/screens/runs/repo-actions/AutoContinueButton.tsx`, `auto-continue-button.css` (same folder)
  - `.ls-lint.yml`
  - `packages/desktop/test/real/{real-terminal-tab,real-resume,real-token}.test.ts`
- **Success criteria:**
  - `[test]` The menu shows its parts in §5's order; Ports shows only with a port base, New session only with the desktop bridge, Forget and Remove only when allowed — packages/web/src/screens/runs/header/bar-menu.test.ts › menu contents
  - `[test]` The stored theme is checked, and Dark when nothing usable is stored; a pick saves, sets `data-theme`, and leaves the menu open; a storage that throws still applies the pick — packages/web/src/screens/runs/header/bar-menu.test.ts › theme
  - `[test]` Arrow keys skip Ports; Escape closes the menu with focus on ⋯; Remove repo and Forget this run each close it and ask once — packages/web/src/screens/runs/header/bar-menu.test.ts › keys and picks
  - `[test]` A card whose repo can be removed has a ⋯ button named for its run, outside the card's link; its menu asks to remove that run's repo; other cards have none — packages/web/src/screens/runs/list/run-more.test.ts › the card menu
  - `[test]` A press opens a closed tab and closes the open one, by click and by Enter; arrow keys move focus and open nothing; with all closed, Tab reaches the bar — packages/web/src/screens/runs/runs-screen.test.ts › tabs open and close
  - `[test]` The stored tab opens after a new mount, and the agent view always shows Log — packages/web/src/screens/runs/runs-screen.test.ts › remembered tab
  - `[test]` Auto-continue shows on and off as pressed or not; while saving it keeps focus and a press sends nothing; a failed save shows one message — packages/web/src/screens/runs/runs-screen.test.ts › auto-continue button
  - `[test]` After a removal is cancelled, focus goes to the ⋯ that opened it; when that card is gone, to the header's ⋯ — packages/web/src/screens/runs/runs-screen.test.ts › focus after a confirm
  - `[test]` In the real app, ⋯ New session by arrow keys and Enter opens the dialog with focus in the text field — packages/desktop/test/real/real-terminal-tab.test.ts › the form by keys
  - `[test]` In the real app, the Terminal tab opens, closes, and opens again, and Open terminal puts focus in the terminal — packages/desktop/test/real/real-terminal-tab.test.ts › Open terminal focuses the terminal
  - `[test]` In the real app, a theme picked in the menu changes the open terminal's colors — packages/desktop/test/real/real-terminal-tab.test.ts › terminal colors follow the theme
  - `[manual]` Sidebar, header, tabs, and both menus in light and dark, at 375 px and desktop width: readable, menus inside the window, no sideways scroll. Open the ⋯ of the last card in a long list.
  - `[manual]` `pnpm build`, then `pnpm test:electron real-terminal-tab`, `real-resume`, and `real-token` pass on Windows.
- **Depends on:** K1
- **One-way door:** none
- **Model:** top

### R1: Run screen content: flow, Next step card, Waiting, Reply, Merge, and the stop bar
- **Scope:**
  - Move every button, input, text area, and icon in the owned files to the new parts (§2, §3). Flows, words, and focus rules do not change.
  - The flow's fold line, the Waiting groups, the Waiting rows' toggles, and Run it yourself become `Collapsible` parts with their present layout classes. Their open state stays where it is now.
  - `FlowMark` names in `plan-view.ts` stay; `Flow.tsx` maps them to Lucide icons. The marks keep their status colors and the running mark keeps its animation.
  - The answer form and the merge confirm stay in place under their entry. They do not become dialogs.
  - Not in scope: the tab bar, the New session form, `ModalAlert`, the Log tab's look.
- **Files owned:**
  - `packages/web/src/screens/runs/flow/{Flow,NextStepCard}.tsx`, `plan-view.ts`, `flow.css`, `next-step.css`, `next-step.test.ts`, `stop-log.test.ts` (same folder)
  - `packages/web/src/screens/runs/waiting/{AnswerForm,ReplyPanel,Triage,WaitingTab}.tsx`, `answer-form.css`, `reply-panel.css`, `waiting-tab.css`, `reply-view.test.ts` (same folder)
  - `packages/web/src/screens/runs/repo-actions/MergeConfirm.tsx`, `merge-confirm.css` (same folder)
  - `packages/web/src/screens/runs/terminal/TerminalTab.tsx`, `terminal.css`, `terminal-tab.test.ts` (same folder)
  - `packages/web/src/screens/runs/sessions/{dismiss-flow,resume-session-flow}.test.ts`
  - `packages/web/src/screens/runs/tabs.css`, `packages/web/src/screens/runs/tab-panels.test.ts`
- **Success criteria:**
  - `[test]` The card has one primary button at most, and Open report is a link to the report beside Answer, Merge, or a reply — packages/web/src/screens/runs/flow/next-step.test.ts › open report
  - `[test]` A Waiting row's toggle and a group's heading open and close by click and by Enter; Someday starts closed — packages/web/src/screens/runs/tab-panels.test.ts › waiting rows open and close
  - `[test]` Answer opens the form with focus in the text; Escape closes it with focus back on Answer; while saving, the text is read-only and Save and Cancel are off — packages/web/src/screens/runs/tab-panels.test.ts › answer form focus
  - `[test]` Merge opens its confirm with focus inside; Cancel and Escape return focus to that Merge button — packages/web/src/screens/runs/tab-panels.test.ts › merge confirm focus
  - `[test]` Continue and Go show only on a reply the board may send and are off while sending; Run it yourself starts closed and opens by a press — packages/web/src/screens/runs/waiting/reply-view.test.ts › reply controls
  - `[test]` The stop bar shows Resume only when offered; while either action runs, both buttons are off and the running one says so — packages/web/src/screens/runs/terminal/terminal-tab.test.ts › stop bar buttons
  - `[manual]` The flow, the card in each state, Waiting with a form open, Log, Files, and the stop bar, in light and dark, at 375 px and desktop width: readable, marks in their status colors, no sideways scroll of the page.
  - `[manual]` `pnpm build`, then `pnpm test:electron real-resume` and `real-session` pass on Windows.
- **Depends on:** K1
- **One-way door:** none
- **Model:** sonnet

### P1: Other screens: settings, setup, viewer, wave board, and engineer view
- **Scope:**
  - Move every button, input, switch, and icon in the owned files to the new parts (§2, §3).
  - Open at login is a `Switch` with a `Label` named "Open at login". A press on the label also switches it.
  - The wave board's state filters become `Toggle`s that keep the dot and word. Its slice cards are layout, not controls: they stay until plan 2.
  - The viewer's back control stays a link. The file list does not change.
  - Settings errors use `--destructive`, not `--danger`.
- **Files owned:**
  - `packages/web/src/screens/settings/SettingsScreen.tsx`, `settings.css`, `settings-view.test.ts` (same folder)
  - `packages/web/src/screens/setup/SetupScreen.tsx`, `setup.css`, `setup-screen.test.ts` (new, same folder)
  - `packages/web/src/screens/viewer/ViewerScreen.tsx`, `viewer.css`, `viewer-view.test.ts` (same folder)
  - `packages/web/src/screens/board/BoardScreen.tsx`, `board.css`, `board-screen.test.ts` (new, same folder)
  - `packages/web/src/screens/engineer/EngineerView.tsx`, `engineer.css` (same folder)
  - `packages/desktop/test/real/real-settings.test.ts`
- **Success criteria:**
  - `[test]` The switch shows the login state, a press on it or its label toggles once, and it is off while busy; its error shows under it — packages/web/src/screens/settings/settings-view.test.ts › open at login
  - `[test]` A field saves on Enter and on a changed blur, Escape restores the saved text, and an invalid field is marked and points at its one error — packages/web/src/screens/settings/settings-view.test.ts › fields save
  - `[test]` Enter in a tool's path field and a press on Save each save that tool's path once; Save and Recheck are off while busy — packages/web/src/screens/setup/setup-screen.test.ts › path and recheck
  - `[test]` The back link goes to the run; Open in browser is off until the frame has an address; Try again shows only for an error that can be retried — packages/web/src/screens/viewer/viewer-view.test.ts › top bar
  - `[test]` A filter shows on or off as pressed or not, and a press changes it by click and by Enter — packages/web/src/screens/board/board-screen.test.ts › filters
  - `[test]` In the real app, the settings page opens with the sections for this system, and its switch is found by role and name — packages/desktop/test/real/real-settings.test.ts › windows settings
  - `[manual]` Each of the five screens in light and dark, at 375 px and desktop width: readable, focus ring is shadcn's own, no sideways scroll of the page.
  - `[manual]` `pnpm build`, then `pnpm test:electron real-settings` and `real-frame-links` pass on Windows.
- **Depends on:** K1
- **One-way door:** none
- **Model:** sonnet

### Z1: Delete the old control CSS and icons, and rewrite `DESIGN.md` and the docs
- **Scope:**
  - In `base.css`, delete the rules for `.btn`, `.input`, `textarea.input`, `.switch`, `.tabs`, `.tab`, `.menu`, and `.seg`, with their 480 px parts. Keep the page, text, link, status, card, and in-place panel rules for plan 2.
  - Delete `theme/icons.tsx`, its test, and its `.ls-lint.yml` entry.
  - In `modal.css`, change `--danger` to `--destructive`. Then delete each old color name that nothing reads, among them `--danger` and `--danger-fg`. `--focus` stays: the terminal's cursor reads it, and so do the old link and focus rules that wait for plan 2. Say so in `tokens.css`.
  - Remove the old half of `test/markup.ts`.
  - `flow/stop-log.ts` still names `button.btn.primary` in `FOCUS_PRIMARY`, and `NextStepCard.tsx` maps it to buttons with `data-primary` in `cardFocusRoot` (R1). Point `FOCUS_PRIMARY` at the new mark and drop that mapping; `stop-log.test.ts` keeps focus after a merge working.
  - A link styled with `buttonVariants()` needs `cn()` around it when it adds classes that clash with the variant's own; otherwise both stay and the wrong one can win (R1). Say so in `DESIGN.md`.
  - `Tabs.tsx` spells its orientation classes as `data-[orientation=horizontal]:`, because the theme lacks shadcn's `data-horizontal` and `data-vertical` variants (K1). Add the two variants to `index.css`, as shadcn's own CSS writes them, and put the stock class strings back.
  - `DESIGN.md`: replace **Buttons with icons** and the button, ring, and danger rules with the new setup: stock class first with a reason for a custom value, Lucide only, the contract's §2 to §6 as short rules, and §7's exception. Keep **Layout**, **Spacing**, and the behavior rules in **Forms and errors**.
  - `decisions.md`: one entry for the tabs choice (§4), the theme as menu radio items (§5), and the contrast exception (§7).
  - Correct `codebase-structure.md` and the feature details that name a removed file, class, or native dialog. Read the merged diffs of K1, S1, R1, and P1 to find them.
- **Files owned:**
  - `packages/web/src/theme/{base,tokens,index}.css`, `packages/web/src/theme/icons.tsx`, `packages/web/src/theme/{icons,contrast}.test.ts`
  - `packages/web/src/components/modal.css`, `packages/web/src/components/ui/Tabs.tsx`, `packages/web/test/markup.ts`, `packages/web/src/screens/runs/flow/{stop-log.ts,stop-log.test.ts,NextStepCard.tsx}`, `.ls-lint.yml`
  - `packages/web/src/screens/runs/{runs-screen,tab-panels}.test.ts`
  - `DESIGN.md`, `pod-docs/decisions.md`, `pod-docs/codebase-structure.md`, `pod-docs/feature-details/{app-shell,runs-and-pipeline,urgent-banner,wave-board,settings,file-viewer,desktop}.md`
- **Success criteria:**
  - `[test]` The theme holds the stock palette, the status colors, and only the old names still in use; both dark blocks are equal; the terminal's and tray's colors are plain hex — packages/web/src/theme/contrast.test.ts › palette
  - `[test]` Every text pair in the test, with `--destructive` on card and background, reaches 4.5:1 in both themes; nothing tests `--danger` any more — packages/web/src/theme/contrast.test.ts › text contrast
  - `[test]` The tabs and the one primary button are read from the new markup alone — packages/web/src/screens/runs/runs-screen.test.ts › card then closed tabs
  - `[manual]` Search `packages/web/src`: no `theme/icons` import, no `btn`, `seg`, `switch`, `mi`, or `menu` class from the old set, no `<dialog`, and no raw `<button>`, `<input>`, or `<textarea>` in `screens/`. List each exception in the PR with its reason.
  - `[manual]` Every screen, menu, and dialog in Light, Dark, and System, at 375 px and desktop width: compare with wave 2's result; nothing changes when the old rules go.
  - `[manual]` The terminal keeps its background, text, cursor, and selection colors in both themes.
  - `[manual]` `pnpm verify` passes. `pnpm build`, then all of `pnpm test:electron` with `real-exit` and `real-token`, pass on Windows.
- **Depends on:** S1, R1, P1
- **One-way door:** none
- **Model:** top

## Sprint summary

- **Synced with merge-target:** up to date (`pod-staging` has no commits past the plan branch)
- **Slices shipped:** K1, S1, R1, P1, Z1
- **Queue entries:** resolved 0, deferred 6 — the entries with `sprint: shadcn-controls` in [handoff-queue.md](../../handoff-queue.md): stock red on its tint in light, the closed Start with field's keys, the quit cover over a dialog, the setup path field at 375 px, the raw `bad scrollback` words, and the Collapsible triggers with no panel
- **Slice log:**
  - `K1: top · medium · test-first partly — only modal.test.ts went red before its code; the rest proven by red checks · runtime pnpm dev with real requests, and the real Electron app · 6 NOTEs · time lost about 10 min (a cached half-written file, a misread red check)`
  - `S1: top · medium · test-first partly — some behavior already held, so those tests went red only on the new markup · runtime pnpm dev with real keys and clicks, and the real Electron app · 5 NOTEs · time lost about 3 min`
  - `R1: sonnet · medium · test-first partly — red on the new markup, behavior proven by red checks · runtime pnpm dev with a stub gh · 3 NOTEs, 3 PENDINGs · time lost about 4 min (a hidden Collapsible panel)`
  - `P1: sonnet · medium · test-first yes · runtime pnpm dev; the orchestrator shot setup, viewer, and engineer view, which the slice could not reach · 6 NOTEs · time lost about 3 min`
  - `Z1: top · medium · test-first partly — the contrast case removal was not red first · runtime 169 before-and-after screen pairs · 5 NOTEs · time lost about 1.5 h on screenshots and two fixture servers that stopped`
  - No wave fix and no stall. Wave 2 ran three engineers under a shared lock for heavy commands (`scratchpad/suite.sh`), and no terminal flood was seen.
- **Agent context at hand-back:** 1,758,523 (planner 298,746, K1 465,607, S1 352,114, R1 288,653, P1 161,308, Z1 300,650, rounded as reported) — *each agent's final context size, not tokens billed*
