# Sprint: shadcn look

_From plan: pod-docs/plans/shadcn-look.md · Slug: shadcn-look · Status: done · Generated: 2026-12-21_

## Status board

| Wave | Slice | Title | Branch | PR | Status | Confidence | Depends on |
|------|-------|-------|--------|----|--------|------------|------------|
| 1 | L1 | Look: the Calm black palette, the fills, the blue focus ring, and the shared controls | shadcn-look-L1 | merged | done | medium | — |
| 2 | M1 | The ⋯ menu: the filled panel, the theme switch, Ports, and actions with icons | shadcn-look-M1 | merged | done | medium | L1 |
| 2 | D1 | The dialog: the wider calm panel, the solid dim, and the filled details box | shadcn-look-D1 | merged | done | medium | L1 |
| 2 | R1 | Run screen: the status on the title row, the Auto-continue switch, and the fills | shadcn-look-R1 | merged | done | medium | L1 |
| 3 | Z1 | `DESIGN.md`, the feature docs, and the check of the fills by eye | shadcn-look-Z1 | merged | done | medium | M1, D1, R1 |

L1 goes first: every other slice reads its tokens and its focus ring. Wave 2 is cut by file: the sidebar card's ⋯ menu goes to R1, because `run-more.test.ts` pins both the card's layout and its menu.

## Shared contract

### 1. Source of truth
- The plan's **Look** gives the picks: 1 a, 2 a, 3 a, 4 a, 5 a, and 6 b. The draft is `pod-docs/design-drafts/shadcn-look-choices.html`. Its sizes are drawn by hand: the components keep their stock sizes, except where this contract gives a size.
- This sprint replaces the stock-first rule for colors, fills, focus, the menu, and the dialog. Stock props and classes stay for everything else. A custom value needs a comment with the reason.
- The screen layouts stay until plan 2. Do not move a layout to Tailwind.
- The queue entries of plan `shadcn-migration` stay out of scope.

### 2. Tokens (`packages/web/src/theme/tokens.css`)
Light, then dark. Each value is a plain `#rrggbb`. The two dark blocks hold the same values.

| Name | Light | Dark | Plan row / use |
|------|-------|------|----------------|
| `--background`, `--bg` | `#ffffff` | `#000000` | page |
| `--card`, `--popover`, `--surface` | `#f5f5f5` | `#0f0f0f` | fill: sidebar, cards, flow steps, Next step card, Log blocks, menu panel, Select list, dialog details box |
| `--secondary`, `--muted`, `--raised` (new) | `#ebebeb` | `#1a1a1a` | raised: selected card, pressed or open toggle, theme segment that is on |
| `--accent`, `--hover` | `#e8e8e8` | `#202020` | hover, and the menu item that has keyboard focus |
| `--border`, `--input` | `#e2e2e2` | `#262626` | border |
| `--foreground`, `--fg`, and each `*-foreground` of card, popover, secondary, accent | `#171717` | `#ededed` | text |
| `--muted-foreground` | `#636363` | `#a1a1a1` | muted text |
| `--primary` / `--primary-foreground` | `#171717` / `#ffffff` | `#ededed` / `#0a0a0a` | primary button |
| `--ring`, `--focus` | `#0068d6` | `#52a8ff` | focus ring, the terminal cursor, link hover |
| `--destructive` | `#c10007` | `#ff6467` | red text and red tints (see §8) |
| `--destructive-solid` (new) | `#d0262f` | `#d0262f` | the solid red button, with white text (see §8) |

- These stay as they are: the five status colors, `--border-strong`, `--faint`, the fonts, the sizes, and the corners.
- Scripts read `--surface`, `--fg`, `--focus`, and `--border-strong` (`terminal-theme.ts`), and the dark `--needs-you` (`packages/desktop/scripts/make-tray-icons.ts`, which parses the `[data-theme="dark"] {` block). Keep each one a plain hex value, and keep the shape of that block.
- `index.css` maps the new names for Tailwind: `--color-surface`, `--color-raised`, `--color-hover`, and `--color-destructive-solid`. Classes: `bg-surface`, `bg-raised`, `bg-hover`, `bg-destructive-solid`.
- The old CSS gets the new fills through `--surface`, `--bg`, and `--hover` with no edit, for example `.card`, `.flow-step`, and `.log-group`. A part that reads `--bg` but must be a fill, such as the sidebar, changes its rule.
- The page color in dark is `#000000`. This also applies to the dark `theme-color` meta in `packages/web/index.html` and to the desktop window's `BACKGROUND` (`packages/desktop/src/window/window-rules.ts`).

### 3. Focus ring
- Every button, field, tab, toggle, switch, select trigger, link, and card shows a 2 px ring in `--ring`, with a 2 px gap, on `:focus-visible` only.
- In `components/ui`, replace the stock `focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50`, and the destructive variant's own focus ring, with `focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-2 focus-visible:outline-ring`. The stock `outline-none` sets the outline style to none, so check in the browser that the ring draws.
- The red `aria-invalid` ring on a field stays.
- The old CSS (`base.css` `:focus-visible`, `.wb-card`, `.files-row`, `.side-handle`) reads `--focus`, which turns blue with no edit.
- A menu item shows only the `--accent` fill when it has keyboard focus, never a ring. The ⋯ button shows the ring.

### 4. Shared controls (L1 builds them; the other slices only use them)
- `Button` gets a new variant, `destructive-solid`: `bg-destructive-solid text-white`, with a hover one step darker. The stock `destructive` variant stays, but after D1 nothing uses it.
- When a `Switch` is on, it fills with `--ring` (blue). This applies to every switch: Auto-continue and Open at login (default).
- A pressed `Toggle`, an open `Select` trigger, and a button with `aria-expanded` use `bg-raised`.
- Hover on `Button` (ghost, outline), `Toggle`, and a `Tabs` trigger is `bg-hover` at full strength in both themes. The stock `dark:hover:bg-muted/50` and `dark:hover:bg-input/50` would be almost black on the black page.

### 5. The ⋯ menu (pick 3 a)
- **Panel:** `DropdownMenuContent` has a `bg-popover` fill (the fill color), a 1 px `border-border` border, and `shadow-lg`. The header menu is `w-64`. The sidebar card's menu keeps the stock width. The viewer's menu takes the same panel.
- **The header menu, top to bottom:**
  1. The theme switch: System (`Monitor`), Dark (`Moon`), Light (`Sun`), as three segments in one row. The row sits on a page-colored track with a border. The segment that is on is `bg-raised`, and the others use muted text.
  2. `Ports` at the left with its number in mono at the right. It is a label, and it takes no focus.
  3. New session (`Terminal`).
  4. A separator.
  5. Forget this run (`EyeOff`) and Remove repo (`Trash2`), as `variant="destructive"`.
- The rules for when each part shows do not change.
- **The sidebar card's menu:** one item, Remove repo (`Trash2`), as `variant="destructive"`.
- **The theme segments** stay `DropdownMenuRadioItem`s in a `DropdownMenuRadioGroup`. They keep the role `menuitemradio`, the names `System`, `Dark`, and `Light`, and the checked state. The group's accessible name stays `Theme`, and its visible label goes (`sr-only`). There is no check mark: the fill shows the pick.
- **Keys:** Up and Down move through every item in order, the three segments too, and skip `Ports`. They wrap. Left and Right never close the menu and never pick. Enter, Space, or a click on a segment applies and saves the theme at once, and the menu stays open. A pick of the segment that is already on changes nothing. Escape closes the menu and returns focus to ⋯. Every other item closes the menu when you pick it.

### 6. The dialog (pick 4 a, every `Modal`)
- **Panel:** `bg-background` (the page color) with a 1 px border and `shadow-lg`. The width is `sm:max-w-lg`, with the stock `max-w-[calc(100%-2rem)]` below that. Nothing scrolls sideways at 375 px.
- **Behind the panel:** a solid `bg-black/50` dim with no blur.
- **Details:** the `Details` facts (`.modal-details`) sit in a box with a `bg-surface` fill and no border.
- **Footer:** no band and no top border. The buttons sit at the bottom right, Cancel first and the action last. Cancel is `variant="outline"`. The action is `Button` (default). A removal, which means Remove repo and Forget this run, uses `destructive-solid`. On a phone the buttons may stack, with the action on top.
- **Focus and closing rules** do not change (`DESIGN.md` **Dialogs**, and `modal.test.ts`).

### 7. The run screen (picks 5 a and 6 b)
- **Status:** the dot and the word sit at the right end of the title row: in each sidebar card, and in the run header. The header shows the same word and class as the selected run's card, from `runChip(state, unsupported)` in `runs-view.ts`. The header's title row reads: title and meta line, then the status, then ⋯. In a card, the title row holds the name, then the fast-forward icon while auto-continue is on, then the status. This keeps the icon on the title row, as the human decided on 2026-11-14. The second line holds the repo and the tag. The card's ⋯ stays at the bottom right, on the second line. In the header and in the cards, the status sits on one right-hand rail, so the dots line up.
- **Auto-continue:** a small `Switch` with a `Label`, `Auto-continue`, in the progress row, just before the wave board link (at the row's right end when there is no link). Its role is `switch`, its name is `Auto-continue`, and it is checked while auto-continue is on. Click, Space, Enter, and a press on the label each toggle it once.
- **While Auto-continue saves,** the switch stays focusable (`aria-disabled`, not `disabled`) and ignores presses.
- **A failed save** shows one message (role `alert`), and the switch goes back to its value before. The next press clears the message.
- **Where the switch shows:**
  - A plan run: the progress row holds the strip, the wave, the switch, and the wave board link.
  - A fix run, or a task run: the progress row shows for the switch alone.
  - The wave board view: the switch shows, with no wave board link.
  - A repo row with no plan: no switch, and no progress row when the row has nothing else.
- **The top row** holds no Auto-continue any more.
- **Fills:**
  - The sidebar is `--surface`, with its right border.
  - A sidebar card is the page color with a border, on the sidebar's fill, as the draft draws it. The selected card is `--raised` with no border. This is a default. The plan's Verification lists the run cards among the fills, but the picked drawing wins, as the plan's Key decisions also say for the tint. Z1 checks it by eye.
  - The flow steps, the Next step card, and the Log blocks are `--surface`, in both themes. This reverses the "no fill" pick of 2026-12-20.
  - `.card` keeps the fill and loses its border, because the fill marks the group. `.card.calm` keeps its dashed outline. `.inplace` keeps its border, because it can open inside a card with the same fill.
  - A blocked flow step keeps its red border.

### 8. Contrast
- **Text:** every text pair reaches 4.5:1 in both themes. The check runs in `contrast.test.ts` with the WCAG math in `token-values.ts`. The pairs:
  - `--foreground` on `--background`, `--card`, `--popover`, `--muted`, and `--accent`.
  - `--muted-foreground` on the same five.
  - `--primary-foreground` on `--primary`.
  - `--destructive` on `--background`, `--card`, `--popover`, and `--accent`.
  - `#ffffff` on `--destructive-solid`.
  - `--focus` on `--background` and `--card` (link hover).
  - `--destructive` on the focused red menu item: `over(--destructive, 0.1, --popover)` in light and `over(--destructive, 0.2, --popover)` in dark.
- **The focus ring:** `--ring` reaches 3:1 on `--background` and `--card`.
- **Default (agent, override anytime):** the light `--destructive` is `#c10007`, not the stock `#e7000b`. On the light fill, the stock red measures about 4.38:1, and the menu panel is now that fill. This overrides the plan's default "the stock red stays". With `#c10007`, red text passes on every ground and on the menu's red focus tint, so the 2026-12-20 exception is closed. The 20% hover tint of the stock `destructive` button would still be about 4.4:1 in light, but after D1 no button uses that variant.
- **Default (agent, override anytime):** the solid removal button is `#d0262f` with white text in both themes, about 5.2:1, as the draft draws it. The plan's "solid red with white text passes 4.5:1" holds only in light: white on the dark stock red `#ff6467` is about 2.9:1.

### 9. Tests
- Tests find parts by role, name, and words. No new test reads CSS text or class names. Menus and dialogs render in a portal: use `renderDom` (`packages/web/test/dom.ts`).
- Desktop tests need `pnpm build` first.

## Per-slice detail

### L1: Look: the Calm black palette, the fills, the blue focus ring, and the shared controls
- **Scope:**
  - Write §2's tokens and their Tailwind map. Rewrite the header comment of `tokens.css` for the new names.
  - Apply §3's ring to every control in `components/ui` except `DropdownMenu.tsx` and `Dialog.tsx`.
  - Build §4: the `destructive-solid` variant, the blue `Switch` when on, and the raised fill.
  - In `base.css`, `.card` keeps its fill and loses its border (§7).
  - Set the dark page color in `index.html` and in the desktop window's `BACKGROUND`.
  - Update the values that tests pin: `contrast.test.ts`, `theme-boot.test.ts`, `window-rules.test.ts`, and `real-terminal-tab.test.ts` (the link color, the muted fill and text, and the terminal colors).
  - Add one entry to `pod-docs/decisions.md`. It replaces the parts of the 2026-12-19 and 2026-12-20 entries that this sprint changes: the stock neutral colors and corners stay, but the palette, the blue focus ring, the segmented theme switch, the Log fill, and §8's two red defaults change. It also replaces the header half of the 2026-11-14 Auto-continue entry: the toggle button becomes the switch in the progress row, and the card's icon stays. Wave 2 reads that file, so it can't wait.
  - Not in scope: the menu, the dialog, the screens, and `DESIGN.md`.
- **Files owned:**
  - `packages/web/src/theme/{tokens.css,index.css,base.css,contrast.test.ts,token-values.ts,terminal-theme.ts}`
  - `packages/web/src/components/ui/{Button,Input,Textarea,Select,Tabs,Toggle,Switch,Collapsible,Label}.tsx`, `packages/web/src/components/ui/button.test.ts`
  - `packages/web/index.html`, `packages/web/src/theme-boot.test.ts`
  - `packages/desktop/src/window/{window-rules.ts,window-rules.test.ts}`
  - `packages/desktop/test/real/real-terminal-tab.test.ts`, `packages/desktop/test/repo-checks/tray-assets.test.ts` (run only; edit only if the dark block's shape must change)
  - `pod-docs/decisions.md`
- **Success criteria:**
  - `[test]` Both themes hold §2's values; both dark blocks are equal; the script-read names are plain hex; only the listed color names exist — packages/web/src/theme/contrast.test.ts › palette
  - `[test]` Every §8 text pair reaches 4.5:1 in light and dark, white on `--destructive-solid` included — packages/web/src/theme/contrast.test.ts › text contrast
  - `[test]` The focus color reaches 3:1 on the page and on the fill in both themes — packages/web/src/theme/contrast.test.ts › focus ring stands out
  - `[test]` The dark `theme-color` is `#000000` and the light one is `#ffffff`, before the app CSS loads — packages/web/src/theme-boot.test.ts › paints the stored theme before the app CSS loads
  - `[test]` The window opens with the `#000000` background — packages/desktop/src/window/window-rules.test.ts › window options with the preload
  - `[test]` The tray still reads the dark `--needs-you` from the dark block — packages/desktop/test/repo-checks/tray-assets.test.ts › the dark value is read from the dark block, not the light one
  - `[test]` The new variant is a button with `type="button"`, and `disabled` still blocks a click — packages/web/src/components/ui/button.test.ts › the solid red variant is a plain button
  - `[test]` In the real app, the terminal's background and text are the new fill and text in Dark and in Light — packages/desktop/test/real/real-terminal-tab.test.ts › terminal colors follow the theme
  - `[manual]` With Tab, in Light, Dark, and System, at desktop width and 375 px: each button, field, tab, toggle, select, switch, link, and sidebar card shows the 2 px blue ring with a gap. A press with the mouse shows no ring.
  - `[manual]` Settings › Open at login, when on, is a blue switch in both themes.
  - `[manual]` In Dark, a hover on the header's ⋯, on an outline button, and on a tab shows a fill you can see on the black page.
  - `[manual]` `pnpm verify` passes. `pnpm build`, then `pnpm test:electron real-terminal-tab` and `real-settings`, pass on Windows.
- **Depends on:** —
- **One-way door:** none
- **Model:** top

### M1: The ⋯ menu: the filled panel, the theme switch, Ports, and actions with icons
- **Scope:**
  - Restyle `DropdownMenuContent` (§5 panel). Items keep the gray fill on focus and no ring.
  - Rebuild `ThemeControl` as the segmented row (§5), with the same roles, names, and save rules.
  - In `BarMenu`: the `Ports` row with its number at the right, the icons, and `w-64`. Keep `BarMenu`'s props and `MENU_TRIGGER_ID`.
  - Not in scope: the sidebar card's menu (R1) and the dialogs (D1).
- **Files owned:**
  - `packages/web/src/components/ui/DropdownMenu.tsx`, `packages/web/src/components/ui/dropdown-menu.test.ts`
  - `packages/web/src/screens/runs/header/{BarMenu,ThemeControl}.tsx`, `packages/web/src/screens/runs/header/bar-menu.test.ts`
  - `packages/desktop/test/real/real-terminal-tab.test.ts`
- **Success criteria:**
  - `[test]` The menu shows the Theme group (System, Dark, Light), `Ports <N>`, New session, Forget this run, and Remove repo, in that order, each only when its rule allows — packages/web/src/screens/runs/header/bar-menu.test.ts › shows every part in order
  - `[test]` Each theme segment and each action item has its icon before its word, and the `Ports` row has no icon — packages/web/src/screens/runs/header/bar-menu.test.ts › icons on the segments and the actions
  - `[test]` The stored theme is checked, and Dark is checked when nothing usable is stored. A click, Enter, or Space on a segment saves the pick, sets `data-theme`, and leaves the menu open. A pick of the checked segment changes nothing — packages/web/src/screens/runs/header/bar-menu.test.ts › a pick saves, sets data-theme at once, and leaves the menu open
  - `[test]` A storage that throws still applies the pick — packages/web/src/screens/runs/header/bar-menu.test.ts › a storage that throws still applies the pick
  - `[test]` Down from the top moves System, Dark, Light, New session, Forget this run, Remove repo, and wraps; it skips `Ports`. Left and Right neither close the menu nor change the theme — packages/web/src/screens/runs/header/bar-menu.test.ts › arrow keys move through the items, wrap, and skip Ports
  - `[test]` Escape closes the menu with focus on ⋯ and nothing picked — packages/web/src/screens/runs/header/bar-menu.test.ts › Escape closes the menu, with focus on ⋯ and nothing picked
  - `[test]` A pick on a plain item or a link item closes the menu; a pick on a radio item leaves it open — packages/web/src/components/ui/dropdown-menu.test.ts › which picks close the menu
  - `[test]` In the real app, a pick in the theme switch changes the open terminal's colors, and the menu stays open — packages/desktop/test/real/real-terminal-tab.test.ts › terminal colors follow the theme
  - `[manual]` The header menu, the card menu, and the viewer's menu in Light and Dark, at desktop width and 375 px: a filled panel with a border and one shadow, inside the window, readable, with the red items readable on the fill.
  - `[manual]` `pnpm build`, then `pnpm test:electron real-terminal-tab` and `real-frame-links`, pass on Windows.
- **Depends on:** L1
- **One-way door:** none
- **Model:** top

### D1: The dialog: the wider calm panel, the solid dim, and the filled details box
- **Scope:**
  - Apply §6 in `Dialog.tsx` (overlay, panel, footer), in `Modal` and `ConfirmModal`, and in the `.modal-details` box.
  - Move each dialog's Cancel to `outline` and each action to the default or `destructive-solid` variant: confirms, Add repo (each step), Repo added, and New session.
  - The New session form on the Next step card keeps its own buttons. Change only its dialog footer.
  - Not in scope: the focus and close rules, the alert box (`ModalAlert`), and the menus.
- **Files owned:**
  - `packages/web/src/components/ui/Dialog.tsx`
  - `packages/web/src/components/{Modal,ConfirmModal}.tsx`, `packages/web/src/components/modal.css`, `packages/web/src/components/modal.test.ts`
  - `packages/web/src/screens/runs/repo-actions/{AddRepoDialog.tsx,add-repo-dialog.css,add-repo-flow.test.ts}`
  - `packages/web/src/screens/runs/sessions/{NewSessionDialog.tsx,NewSessionForm.tsx,new-session.css,new-session-flow.test.ts}`
- **Success criteria:**
  - `[test]` Escape and a press outside each call `onClose` once; while busy neither does; a drag from inside to outside does not — packages/web/src/components/modal.test.ts › closing the dialog
  - `[test]` A removal opens with focus on Cancel and its facts in an open list; a failed busy delete gives focus back to Cancel and shows the error once — packages/web/src/components/modal.test.ts › focus on Cancel
  - `[test]` In a confirm, the footer holds Cancel first and the action last, and Enter on the first focus picks Cancel — packages/web/src/components/modal.test.ts › Cancel first, the action last
  - `[test]` Add repo and New session each show Cancel before their action, and their first focus is unchanged: the path field in Add repo, the text field in New session — packages/web/src/screens/runs/repo-actions/add-repo-flow.test.ts › buttons and first focus
  - `[test]` The New session form on the Next step card shows no dialog footer, and its Start still submits once — packages/web/src/screens/runs/sessions/new-session-flow.test.ts › the card form keeps its own buttons
  - `[manual]` Remove repo, Forget this run, Add repo (each step), Repo added, and New session, in Light and Dark, at desktop width and 375 px: a wider panel on the page color, a solid dim with no blur, a filled details box, the buttons at the bottom right, a solid red action on a removal, and no sideways scroll. In a short window, the buttons can be reached.
  - `[manual]` `pnpm build`, then `pnpm test:electron real-terminal-tab` (the form by keys) passes on Windows.
- **Depends on:** L1
- **One-way door:** none
- **Model:** sonnet

### R1: Run screen: the status on the title row, the Auto-continue switch, and the fills
- **Scope:**
  - Apply §7.
  - `RunHeader` takes the status, and Auto-continue as a node for the progress row. The progress row shows when it has the switch alone.
  - `AutoContinueButton` becomes the switch. Keep its flow, its error words, and `ERROR_ID`. Its file name may stay.
  - `RunsList` moves the status to the right end of the title row, after the auto icon. The card's ⋯ stays at the bottom right.
  - `RunMoreMenu` adds the `Trash2` icon (§5).
  - The sidebar fill, the card fills, and any fill fix in `flow.css`, `next-step.css`, or `log-tab.css` that the new tokens alone don't give.
  - Not in scope: the header's ⋯ menu content (M1), dialogs (D1), and the tokens (L1).
- **Files owned:**
  - `packages/web/src/screens/runs/{RunsScreen.tsx,runs.css,runs-screen.test.ts}`
  - `packages/web/src/screens/runs/header/{RunHeader.tsx,run-header.css}`
  - `packages/web/src/screens/runs/list/{RunsList.tsx,RunMoreMenu.tsx,runs-list.css,run-more-menu.css,run-more.test.ts}`
  - `packages/web/src/screens/runs/repo-actions/{AutoContinueButton.tsx,auto-continue-button.css}`
  - `packages/web/src/screens/runs/flow/{flow.css,next-step.css}`, `packages/web/src/screens/runs/log/log-tab.css`
- **Success criteria:**
  - `[test]` For a run in each state, and an unsupported one, the header's status word equals the selected card's word; when the run's state changes, both change — packages/web/src/screens/runs/runs-screen.test.ts › header status matches the card
  - `[test]` The header's title row holds the title and meta, then the status, then ⋯, and no Auto-continue — packages/web/src/screens/runs/runs-screen.test.ts › puts the status and the menu at the right end of the title row
  - `[test]` A card's link name reads name, status, then repo and tag, and the status comes right after the name in the markup — packages/web/src/screens/runs/list/run-more.test.ts › holds name, status, then repo as plain text, with no space after an underscore
  - `[test]` An auto-continue card shows the fast-forward icon, named `Auto-continue on`, on the title row between the name and the status; an off card and a repo row show none — packages/web/src/screens/runs/list/run-more.test.ts › an auto-continue run shows the fast-forward icon on the title row, named Auto-continue on, and no chip
  - `[test]` The card's ⋯ menu has Remove repo with its icon, asks once, and Escape returns focus to that ⋯ — packages/web/src/screens/runs/list/run-more.test.ts › works by keys, and Escape closes it with focus on its own ⋯
  - `[test]` On a plan run, the switch named `Auto-continue` is in the progress row before the wave board link, and checked matches the Board — packages/web/src/screens/runs/runs-screen.test.ts › the switch sits in the progress row before the wave board link
  - `[test]` A fix run and the wave board view show the switch in a progress row; a repo row shows no switch and no empty progress row — packages/web/src/screens/runs/runs-screen.test.ts › shows on a fix run and on the wave board, and not on a repo row
  - `[test]` Click, Space, Enter, and a press on the label each send one toggle. While saving, the switch keeps focus and a press sends nothing — packages/web/src/screens/runs/runs-screen.test.ts › the switch by click, keys, and label
  - `[test]` A failed save shows one message, goes back to the value before, and a new press clears it — packages/web/src/screens/runs/runs-screen.test.ts › a failed save shows one message, goes back to the value before, and a new press clears it
  - `[test]` After a switch to another run, neither the switch nor ⋯ keeps the last run's state or message — packages/web/src/screens/runs/runs-screen.test.ts › Auto-continue and the ⋯ menu never share a key
  - `[manual]` In Light and Dark, at desktop width and 375 px: the sidebar, the flow steps, the Next step card, and the Log blocks each stand apart from the page by their fill. Each run card stands apart from the sidebar, and the selected card is raised. The status dots line up on one rail in the cards and the header. On, the switch is blue.
  - `[manual]` `pnpm build`, then `pnpm test:electron real-terminal-tab` and `real-resume`, pass on Windows.
- **Depends on:** L1
- **One-way door:** none
- **Model:** top

### Z1: `DESIGN.md`, the feature docs, and the check of the fills by eye
- **Scope:**
  - `DESIGN.md`:
    - Write the rules for our theme on top of shadcn: §2's names and fills ("fills, not borders, mark a group"), §3's ring, and §4's variants.
    - Rewrite **Menus** (§5), **Dialogs** (§6), and **Contrast** (§8). Remove the red-tint exception.
    - Replace the Toggle rule for Auto-continue with §7's switch rule, and add the status rule.
    - Keep **Layout**, **Spacing**, and **Forms and errors**.
  - Correct the feature docs that name the old look: `app-shell.md` (the theme as radio items), `resume.md` and `runs-and-pipeline.md` (Auto-continue as a toggle button in the header, the status under the title, the Log blocks with no fill), and `codebase-structure.md`. Read the merged diffs of L1, M1, D1, and R1 to find them.
  - Check the fills by eye on the real screens in both themes (Known risks). If a group disappears into the page, raise that fill one step. Update `tokens.css` and `contrast.test.ts`, and add the change to `decisions.md`.
  - Not in scope: any change of behavior.
- **Files owned:**
  - `DESIGN.md`, `pod-docs/decisions.md`, `pod-docs/codebase-structure.md`
  - `pod-docs/feature-details/{app-shell,resume,runs-and-pipeline}.md`
  - `packages/web/src/theme/{tokens.css,contrast.test.ts}`, `packages/desktop/test/real/real-terminal-tab.test.ts` (its pinned fill and terminal colors follow a raised fill)
- **Success criteria:**
  - `[test]` After any fill raise, the palette and every text pair still pass — packages/web/src/theme/contrast.test.ts › text contrast
  - `[manual]` Search `DESIGN.md`, `pod-docs/feature-details/`, and `codebase-structure.md` for these, and find none: "radio items" for the theme, "toggle button" for Auto-continue, "no fill" for the Log blocks, the red-tint exception, and a gray focus ring.
  - `[manual]` Every screen, menu, and dialog in Light, Dark, and System, at desktop width and 375 px: each group from the plan's **Verification** has a fill that differs from the page, and nothing scrolls sideways.
  - `[manual]` `pnpm verify` passes. `pnpm build`, then all of `pnpm test:electron`, pass on Windows.
- **Depends on:** M1, D1, R1
- **One-way door:** none
- **Model:** top

## Sprint summary

- **Synced with merge-target:** up to date (no new `pod-staging` commits since the plan branch was cut)
- **Slices shipped:** L1, M1, D1, R1, Z1 (wave PRs #219, #220, #221)
- **Queue entries:** resolved 0, deferred 12, all `plan: shadcn-look` entries in `pod-docs/handoff-queue.md`: the light red `#c10007` and the solid red `#d0262f` (sprint planner); the `button.test.ts` class-string check and the stock Select hover (L1); Left and Right in the theme switch (M1); the card stack width (R1); the ring on the focused theme segment and the hover gap (wave 2 fix); the sidebar card fill and the calm Next step card fill (Z1)
- **Slice log:**
  - `L1: top · medium · test-first yes (real-terminal pins not run red) · runtime runs screen, settings, wave board in 3 themes at 1280 and 375 · 4 NOTEs · time lost none`
  - `M1: top · medium · test-first partly — order, arrows, and Escape were pins green before the code · runtime header, card, and viewer menus in both themes at 1280 and 375 · 3 NOTEs · time lost none`
  - `D1: sonnet · medium · test-first partly — new tests pin behavior that held before the change · runtime Add repo and Remove repo dialogs in both themes · 2 NOTEs · time lost none`
  - `R1: top · medium · test-first yes (two card tests green before the code) · runtime switch by click, label, and keys, a real failed save, the fills in both themes · 3 NOTEs · time lost none`
  - `Z1: top · medium · test-first n/a (docs only, no fill raised) · runtime every screen, menu, and dialog by eye · 3 NOTEs · time lost about 7 min on test:electron and a real-toast rerun`
  - Wave 1 fix (top · high): the viewer rail's focus ring. Wave 2 fix (top · medium): the ring on the focused theme segment, and a stale comment. No stalls.
  - `real-toast` fails one test on this machine. It fails the same way on `pod-staging` (see `pod-docs/known-issues/toast-click-activation.md`).
- **Agent context at hand-back:** about 1,280,000 tokens (the sum of each agent's reported `subagent_tokens`, sprint planner included). *This is each agent's final context size, not the tokens billed.*

