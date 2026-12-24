# Research: Plain CSS with Tailwind v4 in a React 19 + shadcn/ui app

_Generated: 2026-12-21 · Depth: standard · Researchers: 2 · Searches: 6 · Pages read: 20 (some pages read by both researchers)_

**Assumptions:** Tailwind v4 (CSS-first config) with the Vite or PostCSS plugin, and current shadcn/ui. Electron desktop app plus a browser build, Windows first. The leftover CSS is plain global CSS, not CSS modules, unless noted. "Experienced teams" evidence is mostly official docs, plus two migration posts and one forum thread. Search summaries were treated as leads only. This is a merge of two parts (building, gaps): no new searches.

## What exists
This research covers how people build it, not products. The reference setups are these.

| Name | Link | What it does | Alive? (last release · stars · users) | License | How close to the idea |
|------|------|--------------|---------------------------------------|---------|-----------------------|
| Tailwind v4 docs | https://tailwindcss.com/docs/adding-custom-styles | Official rules for `@theme`, `@layer`, `@utility`, `@custom-variant` | no evidence found | no evidence found | Direct |
| shadcn/ui theming | https://ui.shadcn.com/docs/theming | Token pattern: variables in `:root`/`.dark`, mapped by `@theme inline` | no evidence found | no evidence found | Direct (app already uses shadcn) |
| cva | https://cva.style/docs/getting-started/variants | Variant API (`variants`, `defaultVariants`, `compoundVariants`) | no evidence found | no evidence found | Direct |
| prettier-plugin-tailwindcss | https://github.com/tailwindlabs/prettier-plugin-tailwindcss | Sorts classes; sorts inside `clsx`/`cva` via `tailwindFunctions`; v4 uses `tailwindStylesheet` | no evidence found | no evidence found | Direct |
| Railway migration post (twin.macro to Tailwind) | https://blog.railway.com/p/twin-macro-tailwind-migration | Real migration: 400+ components, about 30 PRs | no evidence found | n/a | Process reference |
| Tachyons to Tailwind post | https://dev.to/nejremeslnici/migrating-tachyons-to-tailwind-css-iii-learnings-57d | Real gradual migration with coexisting CSS | no evidence found | n/a | Process reference |

## Gaps and angles
- Tailwind's custom-styles page does not mention `@apply`. The directives page gives one use for it: custom CSS, such as overriding a third-party library, that still uses design tokens. It states no rule on when to avoid it. — [adding-custom-styles](https://tailwindcss.com/docs/adding-custom-styles), [functions-and-directives](https://tailwindcss.com/docs/functions-and-directives)
- No official comparison of container queries and media queries. Docs present container queries for components that adapt to their own space. For a resizable sidebar this favors container queries (inference, not a stated rule). — [responsive-design](https://tailwindcss.com/docs/responsive-design)
- Default container sizes jump from `@md` = 28rem/448px to `@3xl` = 48rem/768px, then `@4xl` = 56rem/896px. The old 800 px has no match. — [responsive-design](https://tailwindcss.com/docs/responsive-design)
- Cascade layers: Tailwind v4 uses native cascade layers. Custom classes in `@layer utilities` or `@layer components` are no longer picked up as utilities; use `@utility`. — [upgrade guide](https://tailwindcss.com/docs/upgrade-guide)
- Unlayered CSS beats layered CSS whatever the specificity or order. In one forum case, WordPress global styles (unlayered) overrode `.no-underline`. Offered workarounds: `!` on each class; global important; re-wrap old CSS in a custom layer declared before Tailwind's layers. The thread author calls the first two breaking or risky. — [Roots forum](https://discourse.roots.io/t/global-styles-inline-css-takes-precedence-over-tailwind-styles/29235), [Makeswift](https://docs.makeswift.com/developer/docs/guides/troubleshooting/tailwind-styles-being-overridden)
- Implication (inference from those sources): any old global stylesheet that stays unlayered will silently win over `className` utilities.
- The important modifier moved to the end in v4: `bg-red-500!`. Custom `@utility` classes are sorted by property count, so a component class like `.btn` can be overridden by other utilities. — [upgrade guide](https://tailwindcss.com/docs/upgrade-guide)
- Separately bundled stylesheets (CSS modules, Vue/Svelte `<style>`) no longer see theme variables, custom utilities or variants. Use `@reference` or `var(--color-...)`. Tailwind does not recommend CSS modules (each module is a separate Tailwind run) and is not designed for Sass or Less. — [compatibility](https://tailwindcss.com/docs/compatibility), [upgrade guide](https://tailwindcss.com/docs/upgrade-guide)
- Plain global CSS imported into the Tailwind entry file probably needs no `@reference` (inference; sources cover only separately bundled files).
- The scanner reads sources as plain text, so it cannot see classes built by string interpolation (`bg-${color}-600`). Default exclusions include `.gitignore`d files, `node_modules`, binary files and CSS files, so class names that live only in `.css` files are not scanned. — [detecting classes](https://tailwindcss.com/docs/detecting-classes-in-source-files)
- v4 default changes cause visual drift: border and divide color now `currentColor` (was `gray-200`); buttons get `cursor: default`; dialog margins reset; placeholder color changes; the `hidden` attribute no longer loses to `block`/`flex`. The guide gives a snippet for each. Target browsers: Safari 16.4+, Chrome 111+, Firefox 128+. — [upgrade guide](https://tailwindcss.com/docs/upgrade-guide)
- Re-running the shadcn CLI with `--overwrite` replaces edited components, so commit first. — [shadcn Tailwind v4](https://ui.shadcn.com/docs/tailwind-v4)
- `container-type: inline-size` applies style and inline-size containment. A size-contained element with no contextual or explicit size collapses, so a container whose width comes from its content shrinks to nothing. MDN lists `container-type` as Baseline "Widely available" since February 2023. — [MDN container-type](https://developer.mozilla.org/en-US/docs/Web/CSS/container-type)
- The shadcn v4 page shows a `.dark` block and `@theme inline` and does not mention `@custom-variant`. The official dark-mode recipe for an attribute is `@custom-variant dark (&:where([data-theme=dark], [data-theme=dark] *));`, which replaces the `prefers-color-scheme` default. — [shadcn Tailwind v4](https://ui.shadcn.com/docs/tailwind-v4), [dark mode](https://tailwindcss.com/docs/dark-mode)
- The tailwindFunctions docs show `clsx` as the example and do not confirm `cn`. Adding `"cn"` and `"cva"` is an inference. — [plugin README](https://github.com/tailwindlabs/prettier-plugin-tailwindcss)
- no evidence found: how real teams style xterm.js, SVG connector lines or scrollbars under Tailwind; stacking-context or `position: fixed` side effects of containment; the Chromium version of the Electron build; long class strings and lost readability in the two migration posts.

## Best practices
- **Utilities first, CSS for the rest.** Tailwind: you need component classes less often than you think, and "nothing stops you from writing plain CSS". Use `@theme` for tokens, `@utility` for a missing reusable utility, `@layer components` for multi-property classes utilities can override, `@layer base` for element defaults. — [adding-custom-styles](https://tailwindcss.com/docs/adding-custom-styles)
- **`@theme` vs `:root`.** `@theme` tokens also generate utilities; use `:root` for variables that need no utility. `@theme` must be top-level. By default only used variables are emitted; `@theme static` emits all. — [theme](https://tailwindcss.com/docs/theme)
- **Use `@theme inline` when a token points at another variable.** Without `inline`, `var()` resolves where defined, which can give wrong values. — [theme](https://tailwindcss.com/docs/theme)
- **shadcn token pattern.** Raw values in `:root` and `.dark`; `@theme inline` maps them (`--color-primary: var(--primary)`); components use semantic utilities (`bg-primary`). Tokens come in pairs (`primary`, `primary-foreground`); to add one, define it in both `:root` and `.dark`, then expose it in `@theme inline`. Radius derives from one `--radius`. — [theming](https://ui.shadcn.com/docs/theming)
- **shadcn CSS order:** `@import "tailwindcss"`, `tw-animate-css`, `@custom-variant dark`, `@theme inline`, `:root`/`.dark`, then `@layer base`. In v4, `:root`/`.dark` moved out of `@layer base`. — [manual install](https://ui.shadcn.com/docs/installation/manual), [tailwind-v4](https://ui.shadcn.com/docs/tailwind-v4)
- **Share styles with a React component, not a CSS class.** Across files, make a component; in one file, multi-cursor edit. Small custom CSS is fine when a component is heavy-handed. — [styling-with-utility-classes](https://tailwindcss.com/docs/styling-with-utility-classes)
- **Variants with `cva`, overrides with `cn`.** `variants`, `defaultVariants`, `compoundVariants`. The cva page says nothing on tailwind-merge; shadcn says only that tailwind-merge supports `size-*`. — [cva](https://cva.style/docs/getting-started/variants), [tailwind-v4](https://ui.shadcn.com/docs/tailwind-v4)
- **Do not mix conflicting classes.** Choose in code (`gridLayout ? "grid" : "flex"`). For dynamic values use inline CSS variables read with `bg-(--bg-color)`. Use `!` last. — [styling-with-utility-classes](https://tailwindcss.com/docs/styling-with-utility-classes)
- **Write complete class names.** Use lookup maps, `@source inline("...")` to force classes, `@source not` to exclude legacy paths. — [detecting classes](https://tailwindcss.com/docs/detecting-classes-in-source-files)
- **Named containers.** Mark a parent `@container/main`; children use `@sm/main:flex-col` and respond to a distant ancestor. Defaults run from `@3xs` (16rem/256px) to `@7xl` (80rem/1280px). Add sizes with `--container-8xl: 96rem`. `@max-*` for below-size; stack `@sm:@max-md:` for a range; `@min-[475px]` for one-offs. `@container-size` is needed for block units. Give each container an explicit or stretching size. — [responsive-design](https://tailwindcss.com/docs/responsive-design), [MDN](https://developer.mozilla.org/en-US/docs/Web/CSS/container-type)
- **Leftover and third-party CSS goes in a layer.** `@layer components` is the documented place for third-party component styles; `@apply` is for overriding third-party CSS with tokens. Wrap old global CSS in a named layer ordered below `utilities`, and declare the layer order first. Avoid blanket `!important`. — [adding-custom-styles](https://tailwindcss.com/docs/adding-custom-styles), [functions-and-directives](https://tailwindcss.com/docs/functions-and-directives), [Roots forum](https://discourse.roots.io/t/global-styles-inline-css-takes-precedence-over-tailwind-styles/29235)
- **Prefer `var(--token)` in leftover CSS over `@apply`.** Use `@reference` only where `@apply` is needed in a separate file. — [compatibility](https://tailwindcss.com/docs/compatibility), [functions-and-directives](https://tailwindcss.com/docs/functions-and-directives)
- **Keyframes.** Define `@keyframes` inside `@theme` next to an `--animate-*` variable to get an `animate-*` utility; others go outside `@theme`. — [theme](https://tailwindcss.com/docs/theme)
- **Complex selectors and scrollbars.** `@utility` accepts nested selectors (`&::-webkit-scrollbar`). `@variant` uses a Tailwind variant inside your CSS. `@custom-variant` with `@slot` defines selector variants. — [adding-custom-styles](https://tailwindcss.com/docs/adding-custom-styles), [functions-and-directives](https://tailwindcss.com/docs/functions-and-directives)
- **Use `@custom-variant dark` with `:where()` for `data-theme`.** — [dark mode](https://tailwindcss.com/docs/dark-mode)
- **Restore v3 defaults you rely on** (border color, button cursor) in `@layer base`. — [upgrade guide](https://tailwindcss.com/docs/upgrade-guide)
- **Readability.** Use prettier-plugin-tailwindcss with `tailwindStylesheet` and `tailwindFunctions`. Tailwind says long class lists are "not the problem you might be worried it is." — [plugin README](https://github.com/tailwindlabs/prettier-plugin-tailwindcss), [styling-with-utility-classes](https://tailwindcss.com/docs/styling-with-utility-classes)
- **`data-slot` hooks.** shadcn primitives carry `data-slot`, a stable hook for plain CSS. — [tailwind-v4](https://ui.shadcn.com/docs/tailwind-v4)
- **Migrate in small PRs, outside-in, with a codemod for mechanical work.** Railway: pages and layouts, then high-level components, then core components; old styles beat Tailwind while both coexisted, so they used `!` and `tailwind-merge`; corner cases took longer than planned. Tachyons team: coexisted gradually, converted one CSS property per pass, kept Tailwind base styles off until near the end, left colliding class names last, rejected visual regression tests because small differences were expected. — [Railway](https://blog.railway.com/p/twin-macro-tailwind-migration), [dev.to](https://dev.to/nejremeslnici/migrating-tachyons-to-tailwind-css-iii-learnings-57d)

## Ideas to consider
- One named layer for all legacy CSS (for example `legacy`), ordered below `utilities`, then delete it file by file — grows from the cascade-layer gap ([Roots forum](https://discourse.roots.io/t/global-styles-inline-css-takes-precedence-over-tailwind-styles/29235)).
- Map existing color custom properties through `@theme inline` so migrated JSX uses `bg-surface` while old CSS keeps `var(--...)` — grows from the shadcn token pattern ([theming](https://ui.shadcn.com/docs/theming)).
- Replace the hard 800 px with a named container size via `--container-*` (for example a sidebar-open width), set once and reused — grows from the named-container practice ([responsive-design](https://tailwindcss.com/docs/responsive-design)).
- Keep xterm, SVG connectors and scrollbars in plain CSS in a layer, hooked by `data-slot` or a named class — (own idea; no source shows teams doing this).
- A before and after screenshot set per screen as the check, matching the human's "roughly the same, not strict" wish and the Tachyons team's view on visual tests — grows from [dev.to](https://dev.to/nejremeslnici/migrating-tachyons-to-tailwind-css-iii-learnings-57d); the screenshot set itself is (own idea).
- List container names (for example `app`, `sidebar`, `card`) in DESIGN.md — (own idea).
- Smoke-test dark mode on the real Electron build, not only the browser build — (own idea).
- Migration order: tokens, then layer wrapping, then file-by-file conversion — (own idea; Railway's outside-in order is the nearest source).

## Questions for the plan
- Is leftover CSS unlayered today, and may it be wrapped in a layer? — why it matters: unlayered CSS silently beats utilities — options: wrap in a `legacy` layer / convert file by file before adding utilities / use `!` on conflicts
- Where do the hand-written per-screen files end? — why it matters: sets the finish line — options: A convert all except widgets, keyframes, connectors / B keep complex per-screen CSS in a layer / C convert only files touched
- Allow `@apply`? — why it matters: docs give one narrow use and no avoid-rule — options: in a layer only / forbid, use components and `cva` / allow freely
- What named sizes replace 800 px? — why it matters: defaults jump from 448px to 768px — options: use defaults / custom `--container-*` names / `@min-[800px]` arbitrary
- Which element is the named container? — why it matters: a content-sized container collapses — options: `@container/main` on the content pane with a stretching width / on the app shell
- Which theme mechanism? — why it matters: affects every color utility — options: `@theme inline` plus `@custom-variant dark` / plain `@theme` for fixed tokens / test both in a spike
- Open, to test in the app: one search summary claimed `@theme inline` with a data-attribute variant fails to switch colors. No fetched page confirms it. Test it before choosing. (unverified)
- Which Chromium does the Electron build ship? — why it matters: Tailwind v4 needs Chrome 111+; no evidence found for the version in use — options: confirm and note in the plan / pin Electron
- Do any files use CSS modules or `@apply` in separate files? — why it matters: they lose theme access — options: switch to `var()` / add `@reference` / merge into the main CSS
- Add a Tailwind-aware Prettier setup? — options: `tailwindStylesheet` and `tailwindFunctions: ["cn","cva"]`, tested / skip sorting

Angles disagree: none on facts. The two parts name the layer differently (`@layer components` vs a custom layer ordered below `utilities`); both are listed above.

## Suspect pages
- none

## Sources
- Adding custom styles — https://tailwindcss.com/docs/adding-custom-styles — 2026-12-21
- Responsive design — https://tailwindcss.com/docs/responsive-design — 2026-12-21
- Theme variables — https://tailwindcss.com/docs/theme — 2026-12-21
- Functions and directives — https://tailwindcss.com/docs/functions-and-directives — 2026-12-21
- Styling with utility classes — https://tailwindcss.com/docs/styling-with-utility-classes — 2026-12-21
- Upgrade guide — https://tailwindcss.com/docs/upgrade-guide — 2026-12-21
- Compatibility — https://tailwindcss.com/docs/compatibility — 2026-12-21
- Detecting classes in source files — https://tailwindcss.com/docs/detecting-classes-in-source-files — 2026-12-21
- Dark mode — https://tailwindcss.com/docs/dark-mode — 2026-12-21
- shadcn/ui theming — https://ui.shadcn.com/docs/theming — 2026-12-21
- shadcn/ui Tailwind v4 — https://ui.shadcn.com/docs/tailwind-v4 — 2026-12-21
- shadcn/ui manual installation — https://ui.shadcn.com/docs/installation/manual — 2026-12-21
- cva variants — https://cva.style/docs/getting-started/variants — 2026-12-21
- prettier-plugin-tailwindcss — https://github.com/tailwindlabs/prettier-plugin-tailwindcss — 2026-12-21
- MDN container-type — https://developer.mozilla.org/en-US/docs/Web/CSS/container-type — 2026-12-21
- Makeswift: Tailwind styles being overridden — https://docs.makeswift.com/developer/docs/guides/troubleshooting/tailwind-styles-being-overridden — 2026-12-21
- Roots forum, global styles beat Tailwind — https://discourse.roots.io/t/global-styles-inline-css-takes-precedence-over-tailwind-styles/29235 — 2026-12-21
- Migrating Tachyons to Tailwind III — https://dev.to/nejremeslnici/migrating-tachyons-to-tailwind-css-iii-learnings-57d — 2026-12-21
- Railway, ripping Twin out — https://blog.railway.com/p/twin-macro-tailwind-migration — 2026-12-21
