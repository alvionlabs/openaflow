# OpenAFlow design rules

Read this before any UI change. It holds all design rules.

## Layout

- Center the main content column in the space beside the sidebar: give it a max-width and `margin-inline: auto`, so the empty space splits evenly on both sides. Never let a capped column hug the left edge with a large empty area on the right.
- Pick the cap by content type: screen 1 uses one shared column as wide as the run flow (about 1120 px max), with text inside cards capped near 72ch; the wave board may use the full width.
- On narrow screens (≤ 820 px), the sidebar stacks above the main column instead of squeezing beside it.
- Sidebar run items are separate cards with a small gap, not one bordered box with divider rows.
- The sidebar is resizable on wider screens (200–400 px, 260 by default, kept per browser); the main column stays centred in the space left, and the page never scrolls sideways. The handle is off where the sidebar stacks.
- Sidebar cards change layout through a named container query (`run-card`), not a media query, because the sidebar resizes while the viewport doesn't.

## Components

Plan `shadcn-migration`. The human's rule ([decision](pod-docs/decisions.md#2026-12-20--shadcn-look-picks-after-sprint-1-human)): use each component as it ships, so plan 2 can rewrite it easily.

- Every control is a stock shadcn component (Nova style, on Base UI) from `packages/web/src/components/ui`. Never draw a control in CSS.
- Use the stock props, variants, and Tailwind classes first. A custom value needs a comment with the reason. Add no wrapper to make a component fit an old layout. A small misfit waits for plan 2. Broken behavior, unreadable text, and sideways scroll do not.
- Pick the button variant by its job:
  - The one main action: `Button` (the default variant). A screen part has one at most.
  - Other actions: `variant="outline"`.
  - The lesser choice, such as Cancel, and icon-only buttons such as ⋯: `variant="ghost"`.
  - An action that takes something away: `variant="destructive"`.
  - Smaller: the same variant with `size="sm"`. Icon only: `size="icon"` or `size="icon-sm"`, with an `aria-label`.
- `Button` is `type="button"` by default. A form's submit needs `type="submit"`.
- A link that looks like a button stays a link: `<a className={buttonVariants({ … })}>`. When it adds classes that clash with the variant's own, wrap them in `cn()`, so the added class wins. Without `cn()`, both classes stay and the wrong one can win.
- Fields are `Input` and `Textarea`. A list to pick from is `Select`. An on/off setting is `Switch` with a `Label`. A button that stays pressed, such as Auto-continue or a filter, is `Toggle`. A part that opens and closes in place is `Collapsible`, with its layout classes.
- A toggle that changes how a run behaves is a pressed button where you watch the run, not a switch hidden in a menu.

### Icons

- Every icon is from `lucide-react`. Never use a second icon set or a text glyph (`+`, `⋯`, `↑`) as an icon.
- In a `Button`, mark the icon `data-icon="inline-start"` or `"inline-end"`, so the stock padding balances it. Elsewhere use `size-4`.
- Lucide hides its icons from screen readers. Do not undo that.

### Tabs

- The run screen's tabs are the stock `Tabs` with the `line` variant. All tabs can be closed (`value={null}`).
- A press on a closed tab opens it. A press on the open tab closes it, also with Enter and Space. Arrow keys only move focus. With all tabs closed, the Tab key still reaches the tab bar.
- A tab has `role="tab"` and `aria-selected`. Tests find tabs by role and name.

### Menus

- Menus are the stock `DropdownMenu`. Arrow keys move, Enter picks, and Escape closes the menu and returns focus to its button.
- Keyboard focus on a menu item shows only the gray fill, with no ring.
- A choice among a few values, such as the theme, is a radio group in the menu. A pick applies at once, and the menu stays open. Every other item closes the menu.
- An item that removes something uses `variant="destructive"` and comes last, after a separator.

### Dialogs

- Every dialog is `Modal` (`components/Modal.tsx`) on the stock `Dialog`. It has no X button: each dialog has its own Cancel or Close.
- Escape or a press outside closes the dialog. While it is busy, neither does.
- On close, focus goes back to the control that opened the dialog. If something else already took focus, it stays there.
- A dialog taller than the window scrolls inside itself.
- An open `Select` in a dialog takes Escape first: the list closes and the dialog stays.

### Contrast

- All text keeps 4.5:1 or more on its background, in both themes. Gray text on a gray fill uses `text-foreground`, not the muted gray.
- **Exception:** stock red text on a stock red tint is about 4:1 in light: a destructive button, and a focused destructive menu item. The stock values stay, because the plan takes shadcn's own destructive color ([decision](pod-docs/decisions.md#2026-12-20--shadcn-controls-tabs-theme-menu-and-red-contrast-agent-default--override-anytime)).

### Accepted misfits until plan 2

- The phone header's buttons are 32 px, not 44 px.
- The tab bar has no line across its full width.
- The urgent banner's Open run shows a gray fill on hover.

## Spacing

- Use multiples of 4 px for gaps, padding, and margins; 2 px is allowed only for cell padding inside tight rows.
- Keep inside space at or below outside space: rows in a group sit closer than the groups do.
- In a padded box, make horizontal padding larger than vertical (about 12 px by 16 px). Line height already adds vertical air.
- Put status values in a fixed-width, left-aligned column, so their dots line up on one rail. The column holds the status only (dot and word), so it never wraps.
- The status dot comes first, in a fixed-width column, everywhere.
- Show attributes and figures (confidence, model, minutes, tokens) as tags or inline text after the title, never in the status column.

## Forms and errors

Decided on 2026-11-13 in the Add repo modal ([choices](pod-docs/design-drafts/add-repo-error-choices.html)).

- Show each error in one place only. Never show the same error on the field and in a box.
- An error about one field goes directly under that field: red text (`--destructive`, 14 px) with the 16 px alert icon, and no box (`.modal-field-error`). The field gets `aria-invalid="true"`, which gives the stock `Input` or `Textarea` its red border and red ring, and `aria-describedby` points at the error.
- Use the alert box (`.modal-alert`: a 1 px `--blocked` border, a light red tint, the alert icon) only for an error that is not about one field: the app failed, the server is out of reach, or the page must reload.
- Keep the submit button off only while the same input would fail again, such as a path that is already added. After an error where a retry can work, keep it on.
- Open a form with its field first. A picker button fills the field; it never submits by itself.
- Put a picker button, such as **Browse…**, on the same row as its field, at the right. On a narrow screen it may wrap under the field.
- In a form, a field and its label or error sit 8 px apart. Groups sit 16 px apart. The actions row sits at least 24 px below the last group.
- Show facts in a dialog as a labelled list (muted label, mono value in `--fg`) under an open Details disclosure, never as unlabelled lines.
- A dialog that removes something opens with focus on Cancel.
- After a failed delete, focus returns to Cancel.
- Keep error text short and warm: a few plain words, no period at the end, and what you can do next ('Something went wrong. Please try again'). Put the exact cause in the console.
