# Research: Tailwind v4 with leftover hand-written CSS in React + shadcn/ui (angle: gaps)

_Generated: 2026-12-21 · Depth: standard · Researchers: 1 · Searches: 5 · Pages read: 10_

**Assumptions:** Tailwind v4 with the Vite or PostCSS plugin. Electron app plus a browser build, Windows first. The leftover CSS is plain global CSS, not CSS modules, unless noted. Search-result summaries were treated as leads. Only fetched pages are cited as sources.

## What exists
Not in scope for this angle. See the `existing` part.

## Gaps and angles

### 1. Cascade layers: leftover CSS beats utilities
- Tailwind v4 uses native cascade layers. It no longer hijacks `@layer`. Custom classes in `@layer utilities` or `@layer components` are no longer picked up as utilities. Use `@utility`. — [upgrade guide](https://tailwindcss.com/docs/upgrade-guide)
- Unlayered CSS beats layered CSS whatever the specificity or source order. Example: WordPress global styles (unlayered) overrode `.no-underline`. Workarounds offered in that thread:
  - the `!` modifier on each class;
  - global important;
  - re-wrap the old CSS in a custom layer declared before Tailwind's layers.
  The thread author calls the first two breaking or risky. — [Roots forum](https://discourse.roots.io/t/global-styles-inline-css-takes-precedence-over-tailwind-styles/29235)
- Implication (my inference from the two sources above): any old global stylesheet that stays unlayered will silently win over `className` utilities. The old CSS then looks like it "wins". Wrapping it in a layer ordered below `utilities` is the clean fix.
- The important modifier moved to the end in v4: `bg-red-500!`. The old form is deprecated. — [upgrade guide](https://tailwindcss.com/docs/upgrade-guide)
- Custom `@utility` classes are sorted by how many properties they define, so a component class like `.btn` can be overridden by other utilities. — [upgrade guide](https://tailwindcss.com/docs/upgrade-guide)

### 2. `@apply`, `@reference`, CSS modules
- Separately bundled stylesheets (CSS modules, Vue/Svelte `<style>`) no longer see theme variables, custom utilities or custom variants. Use `@reference "../app.css";`, or use `var(--color-...)` directly, which skips Tailwind processing. — [compatibility](https://tailwindcss.com/docs/compatibility), [upgrade guide](https://tailwindcss.com/docs/upgrade-guide)
- Tailwind says it does not recommend CSS modules with Tailwind. Each module is processed separately: "50 CSS modules" means 50 Tailwind runs and slower builds. — [compatibility](https://tailwindcss.com/docs/compatibility)
- Tailwind is "not designed to be used with CSS preprocessors" (Sass, Less). Use native imports, nesting, variables and `color-mix()`. — [compatibility](https://tailwindcss.com/docs/compatibility)
- Plain global CSS files imported into the Tailwind entry file do not need `@reference`. This is my inference. The sources cover only separately bundled files.

### 3. Dynamic class names and the scanner
- The scanner reads source files as plain text. It cannot see classes built by string interpolation (`bg-${color}-600`). Map props to full class names, or force classes with `@source inline("...")`. Use `@source not` to exclude legacy paths. — [detecting classes](https://tailwindcss.com/docs/detecting-classes-in-source-files)
- Default exclusions: `.gitignore`d files, `node_modules`, binary files, CSS files. Class names that live only in `.css` files will not be scanned. — [detecting classes](https://tailwindcss.com/docs/detecting-classes-in-source-files)

### 4. v4 default changes that cause visual drift in a migration
- Default `border-*` and `divide-*` color is now `currentColor`, not `gray-200`.
- Buttons get `cursor: default`.
- Dialog margins are reset.
- Placeholder color changes.
- The `hidden` attribute no longer loses to `block` or `flex`.
- The upgrade guide gives a snippet for each one. — [upgrade guide](https://tailwindcss.com/docs/upgrade-guide)
- Target browsers are Safari 16.4+, Chrome 111+, Firefox 128+. — [upgrade guide](https://tailwindcss.com/docs/upgrade-guide)
- shadcn upgrade steps: run the codemod, move `:root` and `.dark` out of `@layer base`, use `@theme inline`, replace `w-* h-*` with `size-*`, swap `tailwindcss-animate` for `tw-animate-css`. Re-running the CLI with `--overwrite` replaces your edited components, so commit first. — [shadcn Tailwind v4](https://ui.shadcn.com/docs/tailwind-v4)

### 5. Container queries in practice
- Syntax: `@container` makes an inline-size container. A named one is `@container/main`, targeted by `@sm/main:`. Named containers let a child respond to a distant ancestor instead of the nearest one. `@max-*` and range variants exist. `@container-size` is needed for block units (`cqb`). Arbitrary sizes use `@min-[475px]:`. Custom sizes use `--container-*` in `@theme`. Defaults run from `@3xs` (16rem) to `@7xl` (80rem). — [responsive design](https://tailwindcss.com/docs/responsive-design)
- `container-type: inline-size` applies style and inline-size containment. `size` applies size containment in both directions. Without a contextual or explicit size, a size-contained element collapses. So a container whose width comes from its content shrinks to nothing. Give it a stretching block parent or an explicit width. — [MDN container-type](https://developer.mozilla.org/en-US/docs/Web/CSS/container-type)
- MDN lists `container-type` as Baseline "Widely available" since February 2023. — [MDN container-type](https://developer.mozilla.org/en-US/docs/Web/CSS/container-type). Tailwind v4 itself needs Chrome 111+, so check the Electron version's Chromium. No evidence found for the Electron version in use.
- Not confirmed from fetched pages: stacking-context or `position: fixed` side effects of containment (MDN's page did not cover them). Nested-container ambiguity and "container on `body` recreates media queries" came only from unfetched blog results, so they are dropped. `no evidence found` from a primary source.

### 6. Theming
- `@theme inline` makes a utility use the variable's value, not a `var()` reference. This avoids the resolution trap: `var()` resolves where the variable is defined, not where it is used, so a theme variable that references another variable can pick the wrong value in a nested scope. — [Tailwind theme](https://tailwindcss.com/docs/theme)
- Plain `@theme` emits the variable and utilities reference it. By default only used variables are emitted. `@theme static` emits all. — [Tailwind theme](https://tailwindcss.com/docs/theme)
- Theme variables must be defined at the top level. They cannot be nested under selectors. — [Tailwind theme](https://tailwindcss.com/docs/theme)
- The official dark mode recipe for an attribute: `@custom-variant dark (&:where([data-theme=dark], [data-theme=dark] *));`. Defining it replaces the `prefers-color-scheme` default. You manage the attribute yourself. — [dark mode](https://tailwindcss.com/docs/dark-mode)
- shadcn's v4 page shows a `.dark` block redefining variables and `@theme inline`. It does not mention `@custom-variant`. — [shadcn Tailwind v4](https://ui.shadcn.com/docs/tailwind-v4)
- Claim from a search summary only, not verified: `@theme inline` plus a data-attribute variant fails to switch colors. The docs above suggest `inline` is fine if the dark values are variables redefined under the attribute selector, since the utility then references `var(--x)`. Test this in this app before trusting either claim. (own inference)

### 7. Real migrations: order, checking, regrets
- Tachyons to Tailwind: coexisted gradually, small checked deploys. Converted all utilities for one CSS property per pass, to avoid specificity conflicts. Kept Tailwind base styles off until near the end. Left colliding class names last. Put Tailwind right after the old CSS. Relied on system tests. Rejected visual regression tests because small differences were expected. — [dev.to Tachyons III](https://dev.to/nejremeslnici/migrating-tachyons-to-tailwind-css-iii-learnings-57d)
- Railway (twin.macro to Tailwind, 400+ components, about 30 PRs): codemod for mechanical work. Order was pages and layouts, then high-level components, then core components. Old styles beat Tailwind during coexistence, so they used `!` and `tailwind-merge`. Checked by hand. Lesson: corner cases took longer than planned. — [Railway](https://blog.railway.com/p/twin-macro-tailwind-migration)
- Long class strings and lost readability: the two fetched migration posts do not discuss them. `no evidence found` in fetched pages. Mitigations seen in sources: `@utility` for repeated sets, `tailwind-merge`. Both are inference or incidental.

## Best practices
- Wrap leftover CSS in a named layer ordered below `utilities`, and declare the order first. Avoid blanket `!important`. — [Roots forum](https://discourse.roots.io/t/global-styles-inline-css-takes-precedence-over-tailwind-styles/29235), [upgrade guide](https://tailwindcss.com/docs/upgrade-guide)
- Write complete class names in source. Use lookup maps, and `@source inline()` for the rest. — [detecting classes](https://tailwindcss.com/docs/detecting-classes-in-source-files)
- Prefer `var(--token)` in leftover CSS over `@apply`. Use `@reference` only where you need `@apply` in a separate file. — [compatibility](https://tailwindcss.com/docs/compatibility)
- Name containers (`@container/name`) and give each an explicit or stretching size. — [responsive design](https://tailwindcss.com/docs/responsive-design), [MDN](https://developer.mozilla.org/en-US/docs/Web/CSS/container-type)
- Use `@custom-variant dark` with `:where()` for `data-theme`. — [dark mode](https://tailwindcss.com/docs/dark-mode)
- Migrate in small PRs, outside-in, with a codemod for mechanical work. — [Railway](https://blog.railway.com/p/twin-macro-tailwind-migration)
- Restore v3 defaults you rely on (border color, button cursor) in `@layer base`. — [upgrade guide](https://tailwindcss.com/docs/upgrade-guide)

## Ideas to consider
- Put all legacy CSS into one named layer (for example `legacy`), ordered below `utilities`. Then delete it file by file. — grows from the cascade layer gap above
- Add a "before and after" screenshot set per screen as the check. This fits the human's wish for a roughly-equal look, not a strict test. — grows from Tachyons post, which skipped pixel tests, and the human's Q7 answer
- Define named container names once (for example `app`, `sidebar`, `card`) as a short list in DESIGN.md. — (own idea)
- Smoke-test dark mode on the real Electron build, not only the browser build. — (own idea)

## Questions for the plan
- Is leftover CSS unlayered today, and may it be wrapped in a layer? — why it matters: unlayered CSS silently beats utilities. — options: wrap in `legacy` layer / convert file by file before adding utilities / use `!` on conflicts
- Which Chromium version does the Electron build ship? — why it matters: v4 needs Chrome 111+, and container queries need roughly Chrome 105+ (MDN says Baseline since Feb 2023). — options: confirm and note it in the plan / pin Electron
- Do container wrappers get their width from context or from content? — why it matters: containment collapses an unsized container. — options: set explicit width or stretch / use `@container` on blocks only
- Which theme mechanism: `@theme inline` with attribute-scoped variable overrides, or plain `@theme`? — why it matters: sources disagree or are unverified for `data-theme` setups. — options: `@theme inline` plus `@custom-variant dark` / plain `@theme` / test both in a spike
- Do any files use CSS modules or `@apply` in separate files? — why it matters: they need `@reference` and slow builds. — options: switch to `var()` / add `@reference` / merge into the main CSS

## Suspect pages
- none

## Sources
- Upgrade guide — https://tailwindcss.com/docs/upgrade-guide — fetched 2026-12-21
- Compatibility — https://tailwindcss.com/docs/compatibility — fetched 2026-12-21
- Responsive design (container queries) — https://tailwindcss.com/docs/responsive-design — fetched 2026-12-21
- Detecting classes in source files — https://tailwindcss.com/docs/detecting-classes-in-source-files — fetched 2026-12-21
- Theme variables — https://tailwindcss.com/docs/theme — fetched 2026-12-21
- Dark mode — https://tailwindcss.com/docs/dark-mode — fetched 2026-12-21
- shadcn Tailwind v4 — https://ui.shadcn.com/docs/tailwind-v4 — fetched 2026-12-21
- MDN container-type — https://developer.mozilla.org/en-US/docs/Web/CSS/container-type — fetched 2026-12-21
- Roots forum, global styles beat Tailwind — https://discourse.roots.io/t/global-styles-inline-css-takes-precedence-over-tailwind-styles/29235 — fetched 2026-12-21
- Migrating Tachyons to Tailwind III — https://dev.to/nejremeslnici/migrating-tachyons-to-tailwind-css-iii-learnings-57d — fetched 2026-12-21
- Railway, ripping Twin out — https://blog.railway.com/p/twin-macro-tailwind-migration — fetched 2026-12-21
