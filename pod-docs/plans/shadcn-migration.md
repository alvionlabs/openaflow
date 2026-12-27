# Plan: Move the web UI to shadcn

_Generated: 2026-12-19 · Status: archived_

Port base: 3500

<!-- autopilot-run: started=2026-12-20T18:43:53Z sprints=1 waves=3 -->

## Goal
Move `packages/web` from hand-built controls and CSS to stock shadcn components on Base UI, styled with Tailwind classes. This is plan 1 of 2. It sets up the base, rebuilds the file viewer's file list, and replaces every shared control on every screen. Plan 2 moves the screen layouts and deletes the rest of the old CSS.

## Why
- The human wants shadcn components from now on, and prefers existing Tailwind classes to our own tokens.
- The viewer's stacked file list is hard to scroll in the narrow view.
- Success: every shared control comes from one shadcn component, the whole app uses one stock palette, and the viewer list is quick to use at any width.
- Constraints: the app works offline, so fonts and icons ship in the build. Light, Dark, and System keep working. Windows first.

## Scope
**In scope:**
- Tailwind 4 and shadcn (Nova style, Base UI, stock `neutral` theme) in `packages/web`.
- The old CSS keeps working beside it, on the same stock colors.
- The viewer's file list: collapsible groups on desktop, and a dropdown at 820 px and below.
- Shared controls on every screen: buttons, inputs, text area, switch, tabs, menus, dialogs, the listbox, and the theme control.
- Lucide icons in place of our own set.
- A smaller test suite for the UI: logic tests, a few DOM tests, and one contrast test.
- `DESIGN.md`, `pod-docs/decisions.md`, `pod-docs/codebase-structure.md`, and the feature details that the change makes wrong.

**Out of scope:**
- Plan 2: the layouts of the run screen, flow, wave board, engineer view, settings, and setup, and the rest of the old CSS.
- The Reply panel's gaps at 375 px (queue, 2026-11-27). Plan 2 fixes them with that panel's layout.
- A `lost · retrying` state in the viewer (queue, 2026-12-15). It is new behavior.
- Collapsible groups in the run screen's Files tab. The tab gets only the new control style.
- A permanent screenshot test suite.

## How it fits together

**Parts:**

| Part | New or changed | Where (existing folder or module) | Does |
|------|----------------|-----------------------------------|------|
| Theme file | changed | `packages/web/src/theme` | Holds the stock neutral colors, Geist, and the five status colors. Gives the old token names the new values. |
| Tailwind setup | new | `packages/web` (Vite config, theme) | Builds the classes, and puts the old CSS in a layer below them. |
| shadcn components | new | `packages/web/src/components/ui` | The stock Nova controls on Base UI, kept in our repo. |
| Old CSS | changed | `packages/web/src` | Keeps the screen layouts until plan 2. Loses its control rules. |
| Viewer file list | changed | `packages/web/src/screens/viewer` | Collapsible groups, or a dropdown in the narrow view. |
| Screens | changed | `packages/web/src/screens` | Use the new controls in their present layouts. |
| Shared dialogs | changed | `packages/web/src/components` | Keep our busy and focus rules on the shadcn dialog. |
| DOM test setup | new | `packages/web` (Vitest) | Runs a few tests of real clicks, keys, and focus. |
| Token readers | changed | `packages/web/src/theme`, `packages/desktop/scripts` | The terminal's colors and the tray icon, which read our token names. |

**How they connect:**

```mermaid
flowchart LR
  Theme[Theme file] -->|colors and fonts| TW[Tailwind setup]
  Theme -->|old names, new values| Old[Old CSS]
  Theme -->|color values| Readers[Token readers]
  TW -->|classes| UI[shadcn components]
  UI -->|list and dropdown| Viewer[Viewer file list]
  UI -->|dialog| Dialogs[Shared dialogs]
  UI -->|controls| Screens
  Dialogs -->|confirm and forms| Screens
  Old -->|layouts until plan 2| Screens
  Tests[DOM test setup] -->|clicks, keys, focus| Viewer
  Tests -->|clicks, keys, focus| Dialogs
```

**Main flow:** you switch files in the viewer.

```mermaid
sequenceDiagram
  actor You
  participant List as Viewer file list
  participant Store as Browser storage
  participant Screen as Viewer screen
  List->>Store: read the closed groups
  Store-->>List: closed groups
  You->>List: close a group
  List->>Store: save it as closed
  You->>List: pick a file (list or dropdown)
  List->>Screen: go to the file's address
  Screen-->>You: the file in the frame
```

**Data:** one new value in the browser's local storage: the viewer groups you closed. Only the viewer list reads and writes it. No server data changes.

## Sprint sequence

| Sprint | Goal | Status | Depends on |
|--------|------|--------|------------|
| shadcn-base | Set up Tailwind, the theme, and the DOM tests beside the old CSS, and rebuild the viewer's file list as the first user | done | — |
| shadcn-controls | Replace every shared control and icon on every screen, then delete their old CSS and update `DESIGN.md` | done | shadcn-base |

Status: `planned` / `active` / `done`. `Depends on` is the only dependency between sprints.

## Look
The human, 2026-12-19: "let's do Nova".
- **Thesis:** compact and calm. Small controls, soft corners, and more of the run on screen.
- **Palette:** stock shadcn `neutral`, as the registry ships it. Dark: background `#0a0a0a`, card `#171717`, accent `#262626`, text `#fafafa`, muted text `#a1a1a1`, primary `#e5e5e5`, destructive `#ff6467`. Five status colors stay ours, light / dark: blocked `#d0262f` / `#ff5f5f`, needs you `#b25d00` / `#f5a623`, running `#0068d6` / `#52a8ff`, ready `#1a8a45` / `#3ecf72`, idle `#7d7d7d` / `#8f8f8f`.
- **Type:** Geist and Geist Mono, self-hosted as today. Tailwind's own sizes: 14 px for body and labels, 12 px for counts. This is below pod's usual 16 px, as the app already is, and the human saw it in the draft.
- **Layout:** the screens keep their present layouts in this plan. In the viewer, the list sits left of the frame. At 820 px and below, a dropdown sits above the frame.
- **Signature detail:** rows and menus share one tight rhythm.
- **Rules out:** a restyled copy of the old 40 px controls, custom pixel values where a stock class exists, and a second icon set.
- **Draft:** `pod-docs/design-drafts/shadcn-migration-look.html` (direction A picked). Its control sizes are drawn by hand. Where it differs from the real Nova components by a few pixels, the real components win.

## Key decisions
- **Stock first.** The brief said to keep the current look. The human changed this in the interview: "I prefer to use existing tailwind classes rather than making our own tokens, only use our own token value when it's necessary", and "if you feel that shadcn sizes and spacing are better then let's go with them".
- **Base UI, not Radix.** It is shadcn's default [since July 2026](https://ui.shadcn.com/docs/changelog/2026-07-base-ui-default), and the app has no Radix code to keep.
- **Two plans.** Code is reviewed once per plan, so the layouts wait. Until plan 2, new controls sit in the old layouts.
- **Entries this plan replaces.** Sprint `shadcn-base` adds one `decisions.md` entry that says so:
  - 2026-10-28 (look): pure black, the blue focus ring, and "status colors are never text". States stay a dot plus a word in normal text. Destructive text uses shadcn's own color.
  - The `DESIGN.md` rules for button ink balance, icon padding, our button classes, and the red focus ring. shadcn's own styles replace them.
- **`DESIGN.md` keeps its behavior and layout rules:** one place per error, no early submit, focus on Cancel for a removal, and the centered main column. It gains one rule: use a stock Tailwind class first, and give a reason for a custom value.
- **Easy to rewrite in plan 2** (human, 2026-12-20): use stock components as they ship, with no custom values to fit an old layout. A small misfit waits for plan 2; broken behavior does not ([decisions.md](../decisions.md#2026-12-20--shadcn-look-picks-after-sprint-1-human)).
- **Menu focus** (human, 2026-12-20): only the gray fill, with no ring.
- **Keyboard:** menus and tabs take shadcn's arrow keys. In a menu, Tab no longer moves between items.
- **Dialogs keep our rules:** Escape and a press outside do nothing while busy, a removal opens with focus on Cancel, and focus returns to the button that opened the dialog.
- **Viewer groups:** all open at first. The app remembers closed groups per browser, for all runs. The open file's group always starts open.
- **Tests:** the human asked for minimal tests. Tests that read CSS text go. Logic tests stay. DOM tests cover the dialog rules, one menu, and the viewer's list and dropdown.
- **One palette from sprint 1** `(default)`: old token names point at the stock colors. Our `--muted` is a text color and shadcn's is a fill, so the old CSS moves to shadcn's `--muted-foreground` for text.
- **Layer order** `(default)`: all old CSS goes in one cascade layer, above Tailwind's reset and below its classes. Without this, our element rules for links, headings, and focus would beat every Tailwind class.
- **Theme switch** `(default)`: `data-theme` stays. Tailwind's `dark:` variant follows it, and follows the OS when System is picked.
- **Component files** `(default)`: they follow the repo's naming and import rules, not the generator's.
- **Contrast** `(default)`: one small test keeps text at 4.5:1 or more in both themes.
- **Merge target** `(default)`: `pod-staging`, as for plan `file-viewer`. The repo has no `pod-docs/config.md`, so pass `--merge-target pod-staging`.
- **CI:** no change `(default)`.

## Known risks
- **Old screens change when the palette or reset lands:** compare every screen before and after, in light and dark, at 375 px and desktop width.
- **The terminal loses its colors with no error:** it reads token names at run time, and a missing name falls back to xterm's default. xterm may also refuse see-through colors, and shadcn's dark border is one. Keep solid values for the names it reads, and check the terminal in the desktop app.
- **The tray icon build breaks:** it reads the needs-you color from our token file as a hex value. Keep that value readable, or change the script in the same slice.
- **A menu opens behind a dialog:** today's dialogs are native and sit above everything else. The New session listbox must move in the same slice as its dialog.
- **A press inside the viewer's frame does not close the dropdown:** the page gets no click from a frame. Test this case by hand and in the DOM tests where possible.
- **Desktop tests break:** they find parts by class name. `pnpm verify` skips them, and CI runs all but `real-exit` and `real-token`. Update their selectors with the controls, and run all of them at the end of each sprint.
- **Licence notices:** Lucide (ISC) and class-variance-authority (Apache-2.0) are new licence kinds in the web build. Check that the notices include them.

## Open questions
- None.

## Verification
- In the viewer on desktop, each group opens and closes, a closed group stays closed after a reload, and the open file's group starts open.
- At 375 px and 820 px, the viewer shows a dropdown, not the stacked list. It names the open file, keeps the groups, and opens the picked file. Nothing scrolls sideways.
- Every button, input, text area, switch, tab bar, menu, dialog, and listbox in `packages/web/src/screens` uses a component from `components/ui`. The old rules for these controls are gone from the CSS.
- `theme/icons.tsx` is gone, and every icon comes from Lucide.
- On every old screen, a shadcn control shows its own colors, text style, and focus ring, not those of the old element rules.
- Light, Dark, and System each show the right theme on every screen, with no flash of the wrong one at load.
- The dialog rules hold: busy blocks closing, a removal focuses Cancel, and focus returns on close.
- The Terminal tab keeps its background, text, cursor, and selection colors in both themes.
- No test reads CSS text except the contrast test and the checks of the token readers.
- `DESIGN.md`, `decisions.md`, and `codebase-structure.md` describe the new setup.
- `pnpm verify` passes. `pnpm build` and then `pnpm test:electron` pass on Windows.

## Queue log

- `[2026-12-19 · PENDING · sprint-planner → human · plan: shadcn-migration · sprint: shadcn-base]` decision: two old color names do not take the stock shadcn value, because the stock one is too faint where they are used. `--focus` (the old focus ring, link hover, and the terminal cursor) takes the stock primary color, not the stock ring gray. `--danger` in light keeps `#b81d25`. Both go away with their old rules. Also, the stock gray text on the stock light gray fill is about 4.35:1, under the 4.5:1 rule, so text on those fills uses the normal text color. **Resolution:** 2026-12-20 — obsolete in part: `--danger` is gone (sprint `shadcn-controls`). `--focus` stays the primary color, because the terminal's cursor reads it ([decisions.md](decisions.md#2026-12-19--the-web-ui-moves-to-stock-shadcn-nova-style-human))
- `[2026-12-19 · PENDING · engineer → human · plan: shadcn-migration · sprint: shadcn-base · slice: L1]` decision: in the light theme, the Log tab's sprint blocks and the Action log rows have no visible fill now, because a stock shadcn card is white, the same as the page. Value in use: no fill. Options drawn in `pod-docs/design-drafts/shadcn-log-blocks-choices.html`: a no fill, b a thin border, c the stock gray fill. **Resolution:** 2026-12-20 — no fill, as built (human, pick a) ([decisions.md](decisions.md#2026-12-20--shadcn-look-picks-after-sprint-1-human))
- `[2026-12-19 · PENDING · engineer → human · plan: shadcn-migration · sprint: shadcn-base · slice: L1]` decision: in the urgent banner, the run's place is now in the normal text color, not gray, because gray on the banner's tint is about 4.05 to 4.18:1 in light. The open Settings button, a pressed Auto-continue button, and a pressed ⋯ button changed the same way. The sprint doc did not list these. **Resolution:** 2026-12-20 — default recorded: normal text color on a tint; override anytime ([decisions.md](decisions.md#2026-12-20--shadcn-banner-text-and-the-start-with-keys-agent-default--override-anytime))
- `[2026-12-19 · PENDING · engineer → human · plan: shadcn-migration · sprint: shadcn-base · slice: V1]` decision: which keyboard focus look do menus get? The viewer's dropdown shows shadcn's focus ring plus the gray fill on the item you are on. A stock shadcn menu item shows only the fill. Value in use: ring plus fill, in this one menu. Sprint `shadcn-controls` must use one look for all menus. **Resolution:** 2026-12-20 — only the gray fill, as in stock shadcn (human, pick a); sprint `shadcn-controls` takes the ring off the viewer's dropdown ([decisions.md](decisions.md#2026-12-20--shadcn-look-picks-after-sprint-1-human))
- `[2026-12-20 · PENDING · sprint-planner → human · plan: shadcn-migration · sprint: shadcn-controls]` decision: in the light theme, the stock red text on its stock light red fill is about 4:1, under the plan's 4.5:1 rule. It shows on the Remove and Forget buttons, and on those two menu items when you are on them. Value in use: the stock red, recorded as an exception. The other option is a darker red in light, which is a custom value. **Resolution:** 2026-12-20 — default recorded: the stock red stays, as an exception in `DESIGN.md`; override anytime ([decisions.md](decisions.md#2026-12-20--shadcn-controls-tabs-theme-menu-and-red-contrast-agent-default--override-anytime))
- `[2026-12-20 · PENDING · engineer → human · plan: shadcn-migration · sprint: shadcn-controls · slice: K1]` decision: the **Start with** field in New session has different keys while its list is closed. A letter now changes the pick at once, as a native select does; before, it opened the list first. End and Home no longer open the list; the down arrow does. Value in use: stock shadcn behavior. **Resolution:** 2026-12-20 — default recorded: stock keys; override anytime ([decisions.md](decisions.md#2026-12-20--shadcn-banner-text-and-the-start-with-keys-agent-default--override-anytime))
- `[2026-12-20 · PENDING · orchestrator → human · plan: shadcn-migration]` plan shadcn-migration complete — final PR https://github.com/alvionlabs/openaflow/pull/218, review pass (round 1), 7 open entries sorted in the hand-back **Resolution:** 2026-12-21 — final PR merged
- `[2026-12-19 · PENDING · engineer → human · plan: shadcn-migration · sprint: shadcn-base · slice: L1]` someday (accepted limit): no automatic test guards the gray-on-fill text fixes in the old CSS, because the plan drops tests that read CSS text. A browser check of 27 screen states in both themes found nothing under 4.5:1; pressed states were not checked. The old CSS goes in plan 2. **Resolution:** 2026-12-22 — the old CSS is deleted (PR #232)
- `[2026-12-19 · PENDING · engineer → human · plan: shadcn-migration · sprint: shadcn-base · slice: V1]` someday (accepted limit): no automatic test covers a viewer list or menu longer than the window, because the DOM tests have no layout. Checked by hand with 60 files at 1280 and 375 px. **Resolution:** 2026-12-22 — dropped, a small test or check gap
- `[2026-12-20 · PENDING · engineer → human · plan: shadcn-migration · sprint: shadcn-controls · slice: K1]` someday (accepted limit): no automatic test checks that the `Ending N sessions…` cover shows above an open dialog during a real quit. A copy of the cover put on the page was on top of a dialog in the browser. **Resolution:** 2026-12-22 — dropped, a small test or check gap
- `[2026-12-20 · PENDING · orchestrator → human · plan: shadcn-migration · sprint: shadcn-controls]` someday (plan 2 layout): at 375 px, the setup check's path field for a missing tool is about 20 px wide, because the row keeps its four columns. This was so before the sprint. The desktop window is never under 800 px, so it shows only in a narrow browser. Fix: put the field on its own line in a narrow window, with the setup screen's new layout. **Resolution:** 2026-12-22 — tracked in [idea](ideas/phone-width-fixes.md)
- `[2026-12-20 · PENDING · engineer → human · plan: shadcn-migration · sprint: shadcn-controls · slice: R1]` someday (contract friction): the flow's fold line and the Waiting rows' toggles use the stock Collapsible trigger with no Collapsible panel. The stock panel is hidden while closed, and the flow must still show on desktop when its fold is closed; a row's text sits inside its own trigger. Plan 2 can give these a layout where a stock panel fits. **Resolution:** 2026-12-21 — both use the stock panel (PR #228)
