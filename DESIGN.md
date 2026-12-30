---
version: alpha
name: OpenAFlow
description: Calm black. A quiet desktop app for watching and steering a team of AI agents.
colors:
  light:
    background: "#ffffff"
    foreground: "#171717"
    card: "#f5f5f5"
    primary: "#171717"
    primary-foreground: "#ffffff"
    secondary: "#ebebeb"
    muted-foreground: "#636363"
    accent: "#e8e8e8"
    destructive: "#c10007"
    destructive-solid: "#d0262f"
    border: "#e2e2e2"
    line: "#d4d4d4"
    ring: "#0068d6"
    blocked: "#d0262f"
    needs-you: "#b25d00"
    running: "#0068d6"
    ready: "#1a8a45"
    idle: "#7d7d7d"
  dark:
    background: "#000000"
    foreground: "#ededed"
    card: "#0f0f0f"
    primary: "#ededed"
    primary-foreground: "#0a0a0a"
    secondary: "#1a1a1a"
    muted-foreground: "#a1a1a1"
    accent: "#202020"
    destructive: "#ff6467"
    destructive-solid: "#d0262f"
    border: "#262626"
    line: "#404040"
    ring: "#52a8ff"
    blocked: "#ff5f5f"
    needs-you: "#f5a623"
    running: "#52a8ff"
    ready: "#3ecf72"
    idle: "#8f8f8f"
typography:
  title:
    fontFamily: Geist
    fontSize: 24px
    fontWeight: 600
    lineHeight: 1.25
    letterSpacing: -0.025em
  heading:
    fontFamily: Geist
    fontSize: 20px
    fontWeight: 600
    lineHeight: 1.25
    letterSpacing: -0.02em
  page-heading:
    fontFamily: Geist
    fontSize: 18px
    fontWeight: 500
    lineHeight: 1.25
  dialog-title:
    fontFamily: Geist
    fontSize: 16px
    fontWeight: 500
  button:
    fontFamily: Geist
    fontSize: 14px
    fontWeight: 500
    lineHeight: 20px
  body:
    fontFamily: Geist
    fontSize: 14px
    fontWeight: 400
    lineHeight: 20px
  detail:
    fontFamily: Geist
    fontSize: 13px
    fontWeight: 400
    lineHeight: 1.55
  label:
    fontFamily: Geist Mono
    fontSize: 12px
    fontWeight: 500
    lineHeight: 1
    letterSpacing: 0.05em
spacing:
  xs: 4px
  sm: 8px
  md: 16px
  lg: 24px
  xl: 32px
rounded:
  sm: 6px
  md: 8px
  lg: 10px
  xl: 14px
  full: 9999px
motion:
  surface-enter:
    duration: 100ms
  panel-move:
    duration: 200ms
    timingFunction: ease-in-out
components:
  button-primary:
    backgroundColor: "{colors.dark.primary}"
    textColor: "{colors.dark.primary-foreground}"
    typography: "{typography.button}"
    rounded: "{rounded.lg}"
    height: 32px
  button-outline:
    backgroundColor: "{colors.dark.background}"
    textColor: "{colors.dark.foreground}"
    typography: "{typography.button}"
    rounded: "{rounded.lg}"
    height: 32px
  button-destructive-solid:
    backgroundColor: "{colors.dark.destructive-solid}"
    textColor: "#ffffff"
    rounded: "{rounded.lg}"
    height: 32px
  card:
    backgroundColor: "{colors.dark.card}"
    textColor: "{colors.dark.foreground}"
    rounded: "{rounded.lg}"
---

# OpenAFlow

This file has the rules that every screen shares, in the [DESIGN.md format](https://github.com/google-labs-code/design.md). A rule about one feature goes in that feature's notes, never here:

- **How one feature looks and behaves:** its file in `feature-details/`, section **On screen**
- **The name of each part, and its code:** `@docs/design/names.md`
- **How to write the styles:** `@docs/design/styling.md`

## Overview

OpenAFlow is for developers who let several AI agents work, and who want to know at a glance what happens and what needs them. The look is calm: a black page, gray fills, thin borders, and almost no color. Color means a status, so a colored thing is worth a look.

- Function comes before decoration. A part that says what another part already says is removed.
- What needs the user stands out first, then what works. Everything else is quiet.
- Dark is the default. Light is a full second theme, and System follows the computer.

## Colors

The names are shadcn's, plus a few of our own. The values are in `packages/web/src/theme/tokens.css`, and a test keeps this file the same.

- **Page (`background`), fill (`card`), raised fill (`secondary`, class `bg-raised`), hover (`accent`, class `bg-hover`):** four steps up from the page. The raised fill means pressed or open. The hover is also for the open row in a list and for the menu item that has keyboard focus.
- **`foreground` and `muted-foreground`:** the only two text colors, with `destructive` for red text.
- **`primary`:** the one main action of a screen part.
- **`border`:** the thin edge of a box. **`line`:** a stronger edge, for an outline button, and for arrows.
- **`ring`:** the focus ring, a hovered link, and a switch that is on.
- **Status: `running` blue, `needs-you` orange, `blocked` red, `ready` green, `idle` gray.** They color dots, signs, and card edges, never text.
- **`destructive-solid`:** the button that removes something.

One color has one name. Text reaches 4.5:1 on its ground in both themes, and the focus ring 3:1. When you add a color or raise a fill, add its pairs to `contrast.test.ts`. That test can't see a color that a class mixes, so check a tint on the page.

## Typography

Geist for text, Geist Mono for paths, numbers in facts, and the small labels.

- **`title`:** the name of a run, and the New session page. It is `heading` where the column is narrow.
- **`heading`:** the title of a card, such as the Next step card.
- **`page-heading`:** Settings and the Archive. **`dialog-title`:** a dialog.
- **`body`:** the usual text. **`detail`:** a second line under it, muted.
- **`label`:** the small mono word in capitals over a part (`Eyebrow`).

In the sidebar and in a page's title, a run's name is never cut. It takes as many lines as it needs.

## Layout

- The sidebar is at the left. The main content is one centered column in the space beside it, so the empty space is equal on both sides. A capped column never hugs the left edge.
- **Widths:** a run is 1120 px at most, and its text about 72 characters. Settings and the New session page are 720 px. The wave board may use the full width.
- **Every width rule follows a named container, never the window,** because the sidebar resizes. Under 768 px of page (`@max-3xl/app`), the sidebar goes above the column.
- The page never scrolls sideways, also at 375 px.
- **Spacing:** multiples of 4 px. 2 px only inside a tight row.
- Rows of one group are closer than two groups are. In a box, the space at the sides is larger than at the top, about 16 px and 12 px.
- When a line comes and goes, nothing else on the page moves. Keep its room.
- Where two parts sit side by side and the user can resize them, each keeps a smallest width that stays readable.

## Elevation & Depth

Fills mark a group, not shadows. Each box on the page or on a fill has the fill and a thin `border`, because the fill alone is too faint.

Only what floats over the page has a shadow (`shadow-lg`) and a border: a menu, a list, a dialog. Behind a dialog, the page has a solid 50% black dim, with no blur.

**A colored edge means a state,** and few parts have one. On an agent card, softer blue works (45%, mixed into `border`), full orange needs the user, and full red is blocked. The box around the cards stays gray. The alert box, the urgent banner, and the folded flow line have one too. An edge never pulses or glows.

## Shapes

Buttons, fields, cards, and sidebar runs have `lg` corners. A box inside a card or a dialog, and a small button, has `md`. A dialog has `xl`. Dots, counts, and the round skill buttons are `full`.

## Motion & Micro-interaction

- Menus and dialogs come in 100 ms. A panel that moves takes 200 ms, and a second press turns it around.
- What moves never moves the things around it, and what the user looks at stays in view.
- Only the sign of something that works moves without end: its ring turns, or its dot breathes.
- With reduced motion, everything changes at once, and those signs stand still.

## Voice & Content Strategy

- **Tone:** plain, short, and calm. Say what happened and what to do next. No code words, option names, or workflow terms such as "round" on a card.
- **Case:** sentence case everywhere. A button names its action: **Merge**, **Archive this run**.
- **One word has one meaning.** Use the names in `@docs/design/names.md` in the UI, the docs, the code, and your replies.
- **Never claim more than the app knows.** When it isn't sure, it says so.
- **Errors:** a few warm words with no period at the end, and what to do next: `Something went wrong. Please try again`. The exact cause goes to the console.
- **Empty lists** say so in one line.
- **A run's name in a sentence** has straight quotes: `Archive "Fix the clock"?`

## Components

Each control is the stock shadcn part from `packages/web/src/components/ui`. Look for a part that exists before you make one. Stock props and classes come first, and a value of your own needs a comment with the reason. A small misfit may stay. Broken behavior, unreadable text, and sideways scroll may not.

### Buttons

| Job | Variant |
|---|---|
| The one main action, one at most in a screen part | default |
| Other actions, and Cancel in a dialog | `outline` |
| Icon only, quiet actions such as Back, Copy, and Close, and Cancel in a panel in the page | `ghost` |
| The action of a dialog that removes something, or ends work | `destructive-solid` |

- 32 px high, or 28 px with `size="sm"` or `size="icon-sm"`. Buttons side by side have the same size. A bright button looks larger beside an outline one: never resize one to fix that.
- An icon-only button has an `aria-label`.
- What goes to another page is a link, also when it looks like a button (`buttonVariants`).
- Everything that you can press has the pointer. What is off has the arrow.

### Choices

- On or off: `Switch` with a `Label`. A setting that changes a run is where you watch the run, never in a menu.
- One from a list: `Select`. One or none of a few, all in view: `ToggleGroup`, where the picked one looks like the primary button and a second press clears it. A filter that stays pressed: `Toggle`.
- A part that opens in place: `Collapsible`.

### Status

- A status is never color alone. In the main column it is a dot and a word. On an agent card and in the sidebar it is a sign with its own shape: a turning ring works, an alert or a solid orange dot needs you, a red sign is blocked, a check is done, an empty circle waits.
- A status shows once in each view. The sidebar, the flow, and the page always say the same.
- The dot comes first. Where rows have a status column, it has a fixed width and holds the status only. Figures and tags come after the title.

### Focus

- A 2 px ring in `ring` with a 2 px gap, on `:focus-visible` only. A mouse click shows none. Never the stock halo.
- A menu item with focus has the hover fill in place of the ring.
- When something closes, the focus goes back to what opened it. Nothing takes the focus from where the user types.

### Icons

Every icon is from `lucide-react`, 16 px, or 14 px in a small button and in the sidebar. No second set, and no text glyph as an icon. In a `Button`, mark it with `data-icon`.

### Menus

- The stock `DropdownMenu`, on the fill with a border and a shadow.
- An item that removes something is `variant="destructive"`, and comes last, after a separator. A menu item that removes nothing isn't red.

### Dialogs

- Each dialog is `AppDialog`, at most `sm:max-w-lg` wide. It has no X: it has its own Cancel or Close.
- The buttons are at the bottom right: Cancel, then the action. On a phone, the action is on top.
- Escape or a press outside closes it, except while it is busy. An open list in it takes Escape first.
- A dialog with a form opens with the focus in its first field. One that removes something opens with it on Cancel.
- Facts are a labelled list (`Facts`) in a box with the fill, under an open **Details**.

### Short messages

A message about something that just happened lies in the bottom right corner, over the page, so nothing moves. It is one line, `role="status"`, and never takes the focus. It leaves by itself after 8 s, but not while the pointer or the focus is on it. The next message replaces it. An action in it is `outline` with `size="sm"`, beside Close.

### Forms and errors

- The field comes first. A picker such as **Browse…** sits at its right and fills the field. It never submits.
- An error shows in one place. About one field: red text with an icon under that field (`FieldError`), and `aria-invalid` on it. About anything else: the alert box (`AlertMessage`).
- The submit button is off only while the same input would fail again.
- The user's text stays when a request fails or the page updates. Text that is too long is never cut: say by how much.
- One line that can get long is a `Textarea`. Enter submits it, Shift+Enter does nothing, and pasted lines become one line.
- 8 px from a field to its label or its error, 16 px between groups, and 24 px at least above the buttons.

## Do's and Don'ts

- **Do** remove a line or a card when another part already says the same.
- **Do** draw the options when a look is open, and let the user pick.
- **Do** check both themes, the longest text, an empty list, a full list, and 375 px.
- **Don't** add a color, a font size, or a shadow for one screen.
- **Don't** use color as the only sign, or a status color for text.
- **Don't** show a guess as a fact, such as "running" when nothing works.
- **Don't** let a button cover text, or a list cover the field that it belongs to.
- **Don't** put a rule for one feature in this file.
