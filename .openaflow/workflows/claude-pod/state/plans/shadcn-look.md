# Plan: Fine-tune the shadcn look

_Generated: 2026-12-21 · Status: archived_

Port base: 3000

<!-- autopilot-run: started=2026-12-21T18:10:23Z sprints=1 waves=3 -->


## Goal
Restyle the shadcn components that plan `shadcn-migration` put in place, so the app has clear groups again, a stronger palette, and a focus mark you can see. The components stay; only how they look changes, plus where two controls sit: the run status and Auto-continue.

## Why
- After plan `shadcn-migration` merged (PR #218), the human found the stock look weak: "shadcn stock gray isn't good to me", the menu and dialog "look really bad", focus is "too subtle", and "anything remove the light gray background at some components is a wrong decision. I feel that we lack up the separate feeling and grouping items".
- The human also said stock-first was the right way to move the CSS to shadcn, and that this plan only fine-tunes it.
- Success: in both themes, every group (sidebar, cards, the flow, the Next step card, the Log blocks, the menu, the dialog) stands apart from the page by its fill; the keyboard's place is plain to see on every control; and the menu, dialog, status, and Auto-continue match the picked drawings.
- Constraints: text keeps 4.5:1. The terminal and the tray icon read colors from the theme by name. Light, Dark, and System keep working.

## Scope
**In scope:**
- The palette and fills (pick 1 a), in `tokens.css` and the theme's map to Tailwind.
- The focus ring (pick 2 a) on every control.
- The ⋯ menu (pick 3 a): the run header's menu and a sidebar card's menu.
- The dialog (pick 4 a): every dialog that uses the shared `Modal`.
- The run status at the right of the title row (pick 5 a): the sidebar cards and the run header.
- Auto-continue as a small switch in the progress row (pick 6 b).
- `DESIGN.md`: the rules for our theme on top of shadcn, and the new menu, dialog, status, and Auto-continue rules. `pod-docs/decisions.md`: the picks.

**Out of scope:**
- Moving the screen layouts to Tailwind (plan 2, idea `shadcn-layouts`, still parked). This plan changes only the parts the picks name.
- New screens, new behavior, and the open queue notes from plan `shadcn-migration`.

## How it fits together

**Parts:**

| Part | New or changed | Where (existing folder or module) | Does |
|------|----------------|-----------------------------------|------|
| Theme | changed | `packages/web/src/theme` | The palette, fills, and focus color for both themes, mapped to the names the components use. |
| Shared controls | changed | `packages/web/src/components/ui` | Buttons, fields, tabs, toggles, and cards take the fills and the blue focus ring. |
| Menu | changed | `packages/web/src/components/ui`, `packages/web/src/screens/runs/header`, `packages/web/src/screens/runs/list` | The filled menu panel with the segmented theme switch, the Ports row, and actions with icons. |
| Dialog | changed | `packages/web/src/components` | The wider calm panel with a solid dim behind it and a filled details box. |
| Run screen | changed | `packages/web/src/screens/runs` | Status at the right of the title row in sidebar cards and the run header; Auto-continue as a switch in the progress row; fills back on the Log blocks and the Next step card. |
| Token readers | changed | `packages/web/src/theme`, `packages/desktop/scripts` | The terminal and the tray icon get solid colors from the new palette. |
| Design rules | changed | `DESIGN.md`, `pod-docs` | The rules and decisions for the new look. |

**How they connect:**

```mermaid
flowchart LR
  Theme[Theme] -->|palette, fills, focus| UI[Shared controls]
  Theme -->|colors| Readers[Token readers]
  UI -->|items, panel| Menu
  UI -->|panel, buttons| Dialog
  UI -->|cards, switch, tabs| Screen[Run screen]
  Menu -->|header and card menus| Screen
  Dialog -->|confirms and forms| Screen
  Rules[Design rules] -.->|describe| Theme
```

**Main flow:** you open the ⋯ menu and change the theme.

```mermaid
sequenceDiagram
  actor You
  participant Menu
  participant Theme
  participant Screen as Run screen
  You->>Menu: open ⋯ (the button shows the blue focus ring)
  Menu-->>You: the filled panel with the theme switch on top
  You->>Menu: pick Light in the theme switch
  Menu->>Theme: save and apply Light
  Theme-->>Screen: the light palette and fills
  Menu-->>You: the menu stays open, Light marked
```

**Data:** none new. The theme pick is stored as today.

## Sprint sequence

| Sprint | Goal | Status | Depends on |
|--------|------|--------|------------|
| shadcn-look | Set the palette, fills, and focus, then restyle the menu and the dialog and move the status and Auto-continue | done | — |

Status: `planned` / `active` / `done`. `Depends on` is the only dependency between sprints.

## Look
The human, 2026-12-21: "4 a, the rest looks good to me", so the picks are 1 a, 2 a, 3 a, 4 a, 5 a, and 6 b. Draft: `pod-docs/design-drafts/shadcn-look-choices.html`.
- **Thesis:** calm black and clear layers: the old calm-dashboard page with shadcn's controls, where fills, not borders, make the groups.
- **Palette (1 a, Calm black):**

| Name | Dark | Light |
|------|------|-------|
| page | `#000000` | `#ffffff` |
| fill (sidebar, cards, flow steps, Next step card, Log blocks, menu panel) | `#0f0f0f` | `#f5f5f5` |
| raised (selected card, open toggle, pressed item) | `#1a1a1a` | `#ebebeb` |
| hover | `#202020` | `#e8e8e8` |
| border | `#262626` | `#e2e2e2` |
| text | `#ededed` | `#171717` |
| muted text | `#a1a1a1` | `#636363` |
| primary button | `#ededed` on `#0a0a0a` text | `#171717` with `#ffffff` text |
| focus | `#52a8ff` | `#0068d6` |

  The five status colors stay as they are.
- **Focus (2 a):** a 2 px ring in the focus color with a 2 px gap, on buttons, fields, tabs, cards, toggles, and links. On menu items, the gray fill marks the keyboard's place, as the human picked on 2026-12-20; the ring shows on the ⋯ button.
- **Menu (3 a):** a filled panel with a border and the one shadow. On top, the three-way theme switch (System, Dark, Light, each with an icon); then `Ports` with its number; a line; New session with an icon; a line; Forget this run and Remove repo in red with icons.
- **Dialog (4 a):** a wider panel on the page color, with a solid dim behind it and no blur. The details sit in a filled box. The buttons sit at the bottom right: Cancel as an outline button and the action as a solid button (solid red for a removal).
- **Status (5 a):** the dot and word at the right end of the title row, in the sidebar cards and the run header, on one rail.
- **Auto-continue (6 b):** a small switch with its label, `Auto-continue`, in the progress row before the wave board link. On, the switch fills with the focus blue.
- **Type:** Geist and Geist Mono, as today, with the sizes from plan `shadcn-migration`.
- **Signature detail:** fills, not borders, mark every group.
- **Rules out:** stock shadcn neutral, a blurred backdrop, a gray focus halo, and the theme as three menu rows.
- **Draft:** `pod-docs/design-drafts/shadcn-look-choices.html` (picks 1 a, 2 a, 3 a, 4 a, 5 a, 6 b). Its sizes are drawn by hand; the shadcn components keep their own sizes unless a pick shows otherwise.

## Key decisions
- **Restyle, not replace.** The components from plan `shadcn-migration` stay. This plan changes our copies of them in `components/ui` and the theme. The human: stock-first was right for the move, "now we just fine tune it".
- **Stock-first changes** for colors, fills, focus, the menu, and the dialog: our theme sets them. This replaces part of the 2026-12-19 and 2026-12-20 entries in `decisions.md`; the sprint adds one entry that says so.
- **The Log tab blocks get their fill back.** This reverses the human's 2026-12-20 pick of "no fill" (they asked for it on 2026-12-20, after seeing the result).
- **The palette has no tint.** The human listed "a slight tint" among the problems (Q3 c), then picked the neutral Calm black from the drawings; the drawing wins.
- **The terminal cursor is blue again** `(default)`: it reads the focus color, which is now blue.
- **The stock red stays** `(default)` for destructive text, as decided on 2026-12-20, and the dialog's removal button is solid red with white text, which passes 4.5:1.
- **One sprint** `(default)`: the theme comes first in it; the menu, the dialog, and the run screen build on it.
- **Tests stay minimal** (Q7): the contrast test checks the new palette and the focus color; the DOM tests keep the menu and dialog behavior; nothing reads CSS text.
- **Merge target** `(default)`: `pod-staging`, as for plan `shadcn-migration`. Pass `--merge-target=pod-staging`.
- **Plan 2 stays parked** (Q2): idea `shadcn-layouts`.

## Known risks
- **Dark fills too close to the black page** (`#0f0f0f` on `#000000`): check the groups by eye on the real screens in both themes, and raise a fill one step if a group disappears.
- **The theme switch inside a menu** fights the menu's arrow keys: keep the switch reachable by keys, and keep a pick from closing the menu.
- **The terminal or the tray icon loses its color**: they read colors by name; keep those names solid hex values and run the desktop tests.
- **The wider dialog on a phone**: check it at 375 px; it must not scroll sideways.

## Open questions
- None.

## Verification
- In both themes, the sidebar, the run cards, the flow steps, the Next step card, the Log blocks, the open menu, and the dialog's details box each show a fill that differs from the page.
- The palette in `tokens.css` matches the table in **Look**, and all text pairs reach 4.5:1 in both themes.
- With the keyboard, every button, field, tab, card, toggle, and link shows the 2 px blue ring with a gap; menu items show the gray fill.
- The ⋯ menu opens with the theme switch on top, then Ports, New session, Forget this run, and Remove repo with icons; a theme pick applies and the menu stays open; arrow keys and Escape work as before.
- Every dialog is the wider panel with a solid dim and no blur; focus rules are unchanged; nothing scrolls sideways at 375 px.
- The status sits at the right of the title row in the sidebar cards and the run header.
- Auto-continue is a switch with its label in the progress row; it turns on and off by click and by keys, and it is off while saving.
- `DESIGN.md` and `decisions.md` describe the new look.
- `pnpm verify` passes. `pnpm build`, then all of `pnpm test:electron`, pass on Windows.

## Queue log

- `[2026-12-21 · PENDING · sprint-planner → human · plan: shadcn-look · sprint: shadcn-look]` decision: in light, red text is a darker `#c10007`, not the stock `#e7000b`. The stock red on the new light fill (`#f5f5f5`, now the menu panel) is about 4.38:1, under the 4.5:1 rule. This overrides the plan default "the stock red stays" and closes the 2026-12-20 red-tint exception. Value in use: `#c10007`. Option: keep the stock red as a recorded exception. **Resolution:** 2026-12-21 — default recorded: `#c10007` for red text in light; override anytime ([decisions.md](decisions.md#2026-12-21--shadcn-look-calm-black-the-blue-ring-and-the-auto-continue-switch-human-with-two-agent-defaults))
- `[2026-12-21 · PENDING · sprint-planner → human · plan: shadcn-look · sprint: shadcn-look]` decision: the solid red removal button in dialogs is `#d0262f` with white text in both themes (about 5.2:1), as the picked drawing shows. White on the dark stock red `#ff6467` is about 2.9:1, so the stock red cannot be the solid button. Value in use: `#d0262f`. **Resolution:** 2026-12-21 — default recorded: `#d0262f` with white text; override anytime ([decisions.md](decisions.md#2026-12-21--shadcn-look-calm-black-the-blue-ring-and-the-auto-continue-switch-human-with-two-agent-defaults))
- `[2026-12-21 · PENDING · engineer → human · plan: shadcn-look · sprint: shadcn-look · slice: L1]` decision: the Select trigger (Start with, in New session) keeps the stock dark hover, about `#131313` on the black page, so the hover is hard to see in dark. The sprint gave the full hover fill only to buttons, toggles, and tabs. Value in use: stock hover. Option: the same `bg-hover` fill as the other controls. **Resolution:** 2026-12-21 — default recorded: the stock Select hover; override anytime ([decisions.md](decisions.md#2026-12-21--shadcn-look-menu-keys-focus-ring-card-fills-and-hover-agent-default--override-anytime))
- `[2026-12-21 · PENDING · engineer → human · plan: shadcn-look · sprint: shadcn-look · slice: M1]` decision: in the ⋯ menu's theme switch, only Up and Down move between the three segments, as the sprint says. Left and Right do nothing, though the row is horizontal and a user may try them. Value in use: Up and Down only. Option: Left and Right also move across the segments. **Resolution:** 2026-12-21 — default recorded: Up and Down only; override anytime ([decisions.md](decisions.md#2026-12-21--shadcn-look-menu-keys-focus-ring-card-fills-and-hover-agent-default--override-anytime))
- `[2026-12-21 · PENDING · engineer → human · plan: shadcn-look · sprint: shadcn-look · slice: R1]` decision: to keep the status on the title row of a sidebar card at the default 260 px sidebar, the card now stacks only below a 257 px sidebar (before: the status went under the name at 260 px). At 260 px the name gets about 94 px, or 66 px when the fast-forward icon shows, so a name such as "Three sprints in flight" wraps to 2 or 3 lines. Value in use: the status stays on the title row. Option: stack the status under the name at the default width. **Resolution:** 2026-12-21 — default recorded: the status on the title row down to a 257 px sidebar; override anytime ([decisions.md](decisions.md#2026-12-21--shadcn-look-menu-keys-focus-ring-card-fills-and-hover-agent-default--override-anytime))
- `[2026-12-21 · PENDING · engineer → human · plan: shadcn-look · sprint: shadcn-look · slice: w2-fix]` decision: in the ⋯ menu's theme switch, the segment that has keyboard focus shows the blue 2 px ring, drawn inside the segment. The fill alone could not show it: the focus gray and the raised fill of the pick are almost the same (`#e8e8e8` and `#ebebeb` in light). The other menu items keep only the gray fill. Value in use: the ring on the segments. **Resolution:** 2026-12-21 — default recorded: the ring on the focused segment; override anytime ([decisions.md](decisions.md#2026-12-21--shadcn-look-menu-keys-focus-ring-card-fills-and-hover-agent-default--override-anytime))
- `[2026-12-21 · PENDING · engineer → human · plan: shadcn-look · sprint: shadcn-look · slice: Z1]` decision: sidebar run cards are the page color with a border, on the filled sidebar, as the picked drawing shows. The selected card is raised. The plan's Verification lists the run cards among the filled groups. Z1 judged by eye that they stand apart clearly in both themes. Value in use: page-color cards with a border. Option: filled cards with no border. **Resolution:** 2026-12-21 — default recorded: page-color cards with a border; override anytime ([decisions.md](decisions.md#2026-12-21--shadcn-look-menu-keys-focus-ring-card-fills-and-hover-agent-default--override-anytime))
- `[2026-12-21 · PENDING · engineer → human · plan: shadcn-look · sprint: shadcn-look · slice: Z1]` decision: the calm Next step card (for example `Nothing to do`) has no fill, only its dashed outline, as the sprint kept it. The plan's Verification lists the Next step card among the filled groups. A card that needs you is filled. Value in use: no fill on the calm card. Option: the calm card takes the fill too. **Resolution:** 2026-12-21 — default recorded: no fill on the calm card; override anytime ([decisions.md](decisions.md#2026-12-21--shadcn-look-menu-keys-focus-ring-card-fills-and-hover-agent-default--override-anytime))
- `[2026-12-21 · PENDING · orchestrator → human · plan: shadcn-look]` plan shadcn-look complete — final PR https://github.com/alvionlabs/openaflow/pull/222, review still failing, 2 open entries sorted in the hand-back **Resolution:** 2026-12-21 — final PR merged
- `[2026-12-21 · PENDING · engineer → human · plan: shadcn-look · sprint: shadcn-look · slice: L1]` someday (test design): `button.test.ts` proves the solid red variant exists by comparing its class string with the string for an unknown variant name, because cva ignores an unknown name and the test could not go red otherwise. It pins no class name, but it does compare class strings, which §9 of the sprint avoids. Value in use: keep the check. **Resolution:** 2026-12-22 — dropped, a small test or check gap
- `[2026-12-21 · PENDING · engineer → human · plan: shadcn-look · sprint: shadcn-look · slice: w2-fix]` someday (known gap): the segment ring draws only on `:focus-visible:not(:hover)`, because a pointer hover moves the menu's focus. If the pointer rests on a segment and the keys then move focus to that segment, it shows no ring. On the checked segment there is then no focus mark. A full fix needs a pointer-or-keys flag in the code, with a test. **Resolution:** 2026-12-22 — dropped, a small display limit
