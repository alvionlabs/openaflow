# How to write styles

The look is in `DESIGN.md`. This is how the code writes it.

Every screen is Tailwind classes in its markup. No screen has a CSS file of its own.

## Classes

- Write the layout as classes on the element. Take a stock size first. A value of your own, such as `max-w-[72ch]`, needs a reason. 13 px text is `text-[0.8125rem]`, because Tailwind has no stock 13 px size.
- When a pattern repeats, make it a component in `packages/web/src/components`, or a `cva` variant set. First look for a part that exists: `Card`, `Status`, `Tag`, `Eyebrow`, `DotLine`, `FieldError`, `Facts`, `InlinePanel`, `StackLayers`, and `AlertMessage`.
- Never use `@apply`. It hides the styles in a CSS file again.
- Write each class name whole, in a `.tsx` file. Tailwind reads the source as text, so it can't see a name built from parts, such as `bg-${state}`. Map each state to a whole class string.
- Name a constant that holds classes `*Class`. The lint finds it by that name.
- Join classes with `cn()`. When two classes clash, the last one wins. Without `cn()`, the wrong one can win.
- Give each heading its own size with a class. The base rules set none.
- Tests find a part by its role, its name, or its words, else by `data-slot`. Never find a part by its class.

## Named containers

A layout follows a named container, not the window, because the sidebar resizes while the window doesn't.

| Container | What it is | Sizes in use |
|-----------|------------|--------------|
| `@container/app` | The page | 768 px (`@3xl/app`): the sidebar goes on top, and the file viewer shows its dropdown. 448 px (`@md/app`): less padding |
| `@container/main` | The main column: the run, the wave board, and settings | 768 px (`@3xl/main`): the side panel. 768 px, 672 px (`@2xl/main`), and 576 px (`@xl/main`): the urgent banner. 672 px: the engineer view. 512 px (`@lg/main`): the Log and the Waiting actions. 384 px (`@sm/main`): the flow, and full-width buttons |

- Take a stock Tailwind size first. Add a `--container-*` size in `theme/index.css` only where no stock size works, and name it for its use. There is none now.
- Never use a viewport width query: no `sm:`, `md:`, or `max-lg:` class, no `@media` on a width, and no `matchMedia` on a width. Only the classes of the stock parts in `components/ui` keep theirs. `prefers-color-scheme`, `prefers-reduced-motion`, and `hover` queries are fine.
- An element can't query itself. So the padding of the main column reads `app`, not `main`.
- Put a container on a block that stretches, or give it a width. A container that takes its width from its content collapses to 0.
- A dialog renders outside `app` and `main`, so it can't use them.
- When code needs the same switch as the classes, measure the same container with a `ResizeObserver` (`RunFlow.tsx`, `ViewerScreen.tsx`). Keep the number beside the classes.

The reason for each size is in `decisions.md`, 2026-12-21 and 2026-12-22.

## Plain CSS

Plain CSS is only for what a class can't express. This is the whole list:

- `theme/index.css`: the theme's names, the layers, the element rules (page, headings, links, focus ring, reduced motion), and the keyframes.
- `theme/tokens.css` and `theme/fonts.css`: the values and the fonts.
- `theme/plain/connectors.css`: the edges of the run flow and of the wave board.
- `theme/plain/terminal.css`: xterm's own elements.
- The stylesheets that xterm and React Flow ship. `plain-css-layer.ts` puts them in the `plain` layer. React Flow's own layer would otherwise beat every class.

Rules for these files:

- A plain rule finds its part by `data-slot`, and its colors come from `var(--token)`.
- Import a `theme/plain/` file from the component that needs it, never from `index.css`. An `@import` there gets no layer, so the file would beat every class.
- The layers, lowest first, are `theme`, `base`, `plain`, `components`, and `utilities`. So a class always beats plain CSS and an element rule.
- A new CSS file anywhere fails `css-files.test.ts`. If you need one, change that test and this list together.

## What the checks catch

- `pnpm lint` fails on a class that Tailwind doesn't know, on two classes that conflict, on a duplicate, and on a wrong order. A class that only a CSS file styles counts as unknown. `pnpm exec oxlint --fix` puts classes in order.
- The lint does not see classes in an array that you join by hand, or a conflict between two strings of one `cn()` call. Check those by eye.
- `css-files.test.ts` fails on a new CSS file, `@apply`, a viewport width query, and an old color name.

## Details of the shared parts

The rules are in `DESIGN.md`, **Components**. These details explain values that you find in the code.

- `Button` is `type="button"` by default. A form's submit needs `type="submit"`.
- A link that looks like a button is `<a className={buttonVariants({ … })}>`. When it adds classes that clash with the variant's own, wrap them in `cn()`. Without it, the wrong one can win.
- The outline button's border is `--line`, one step stronger than `--border`, so its edge is easy to see beside a bright button. Not chosen: the raised fill, because it means selected or open.
- The fill of a `ghost` button reaches the edge of its box (`bg-clip-border`), so it is as tall as an outline button beside it.
- The stock `variant="destructive"` of `Button` stays in the kit, but nothing uses it.
- A `ToggleGroupButton` is 44 px high on a touch screen.
- **Boxes with an edge of their own:** the wave board's frame and its cards, with a border in the text color on the open one; an `InlinePanel`, because it can open inside a card; and the calm `Card`, which is transparent with a dashed outline.
- **A sidebar run** has the raised fill under the pointer, and the hover fill when it is open, because the raised fill is too faint there.
- **An error with more than one message in it** is `AlertBox`: a 1 px `--blocked` border, a light red tint, and the alert icon. `AlertMessage` is the same box for one message.
- **The focus ring** comes from the `:focus-visible` rule in `theme/index.css`. Add no ring class outside `components/ui`. There it is `focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-2 focus-visible:outline-ring`. A field with `aria-invalid` keeps the stock red ring.
- **The theme segment with keyboard focus** is the one menu item with a ring, drawn inside it (`-outline-offset-2`). Its hover fill and the fill of the pick look almost the same.
- Light red text is `#c10007`, not the stock `#e7000b`, which is only about 4.38:1 on the fill. White on `#d0262f` is about 5.2:1 in both themes.
- Scripts read `--card`, `--foreground`, `--ring`, and `--line` (the terminal), and the dark `--needs-you` (the tray icon). Keep each a plain `#rrggbb`, and keep the shape of the `[data-theme="dark"] {` block. Both dark blocks hold the same values.
- Lucide hides its icons from screen readers. Do not undo that.
- A dialog has `max-w-[calc(100%-2rem)]` on a narrow page, and scrolls inside itself when it is taller than the window.
- A field with an error points at it with `aria-describedby`.
- **Misfits that we accept:** the tab bar has no line across its full width, and the urgent banner's **Open run** shows a gray fill on hover.

The decisions behind the theme are in `decisions.md`, 2026-12-21.
