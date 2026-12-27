# Research: Plain CSS with Tailwind v4 in a React 19 + shadcn/ui app (angle: building)

_Generated: 2026-12-21 · Depth: standard · Researchers: 1 · Searches: 1 · Pages read: 10 (over the 5-page single-angle budget; the brief had five questions)_

**Assumptions:** Tailwind v4 (CSS-first config) and current shadcn/ui. "Experienced teams" evidence is limited to official docs: I found no team blog posts or real-app repos. Non-official claims are marked.

## What exists
This angle covers how it is built, not products. The reference setups are these.

| Name | Link | What it does | Alive? | License | How close to the idea |
|------|------|--------------|--------|---------|-----------------------|
| Tailwind v4 docs | https://tailwindcss.com/docs/adding-custom-styles | Official rules for `@theme`, `@layer`, `@utility`, `@custom-variant` | no evidence found (no date on page) | no evidence found | Direct |
| shadcn/ui theming | https://ui.shadcn.com/docs/theming | Token pattern: variables in `:root`/`.dark`, mapped by `@theme inline` | no evidence found | no evidence found | Direct (app already uses shadcn) |
| cva | https://cva.style/docs/getting-started/variants | Variant API (`variants`, `defaultVariants`, `compoundVariants`) | no evidence found | no evidence found | Direct |
| prettier-plugin-tailwindcss | https://github.com/tailwindlabs/prettier-plugin-tailwindcss | Sorts classes; sorts inside `clsx`/`cva` via `tailwindFunctions`; v4 uses `tailwindStylesheet` | no evidence found | no evidence found | Direct |

## Gaps and angles
- Tailwind's page on custom styles does not mention `@apply`, and the directives page gives only one use for it: custom CSS, such as overriding a third-party library, that still uses design tokens. It states no rule on when to avoid it. — [adding-custom-styles](https://tailwindcss.com/docs/adding-custom-styles), [functions-and-directives](https://tailwindcss.com/docs/functions-and-directives)
- No official comparison of container queries and media queries. The docs only present container queries as the tool for components that adapt to their own space. Viewport breakpoints stay for page-level layout. For a resizable sidebar this favors container queries, but this is an inference, not a stated rule. — [responsive-design](https://tailwindcss.com/docs/responsive-design)
- no evidence found: how real teams style xterm.js, SVG connector lines, or scrollbars under Tailwind. No evidence found for team-level practice on any of the three.
- The tailwindFunctions docs show `clsx` as the example. They do not confirm `cn`. Adding `"cn"` and `"cva"` is an inference. — [plugin README](https://github.com/tailwindlabs/prettier-plugin-tailwindcss)

## Best practices
1. **Utilities first, CSS for the rest.** Tailwind says you probably need component classes less often than you think, and "nothing stops you from writing plain CSS". Use `@theme` for reusable tokens, `@utility` for a missing reusable utility, `@layer components` for multi-property classes that utilities can still override, `@layer base` for element defaults. — [adding-custom-styles](https://tailwindcss.com/docs/adding-custom-styles)
2. **`@theme` vs `:root`.** `@theme` makes tokens that also generate utilities (`--color-*` gives `bg-*`, `text-*`). Use `:root` for variables that need no utility. `@theme` must be top-level. — [theme](https://tailwindcss.com/docs/theme)
3. **Use `@theme inline` when a token points at another variable.** Without `inline`, the variable resolves where it is defined and can give wrong fallbacks. `@theme static` forces output of unused variables. — [theme](https://tailwindcss.com/docs/theme)
4. **shadcn token pattern.** Raw values live in `:root` and `.dark`. `@theme inline` maps them (`--color-primary: var(--primary)`). Components use only semantic utilities (`bg-primary`). Tokens come in pairs: `primary` and `primary-foreground`. Groups use prefixes (`sidebar-*`, `chart-1..5`). To add a token: define it in both `:root` and `.dark`, then expose it in `@theme inline`. Radius derives from one `--radius` via `calc`. — [theming](https://ui.shadcn.com/docs/theming)
5. **shadcn global CSS order:** `@import "tailwindcss"`, `tw-animate-css`, a `@custom-variant dark`, `@theme inline`, `:root`/`.dark`, then `@layer base`. In v4, `:root`/`.dark` moved out of `@layer base`. — [manual install](https://ui.shadcn.com/docs/installation/manual), [tailwind-v4](https://ui.shadcn.com/docs/tailwind-v4)
6. **Extract a React component, not a CSS class, to share styles across files.** Tailwind's advice: loops write a class list once. For duplication in one file, multi-cursor editing is often best. Across files, make a component. Small custom CSS is fine when a component is heavy-handed. — [styling-with-utility-classes](https://tailwindcss.com/docs/styling-with-utility-classes)
7. **Variants with `cva`.** Put variant options in `variants`, defaults in `defaultVariants`, combined cases in `compoundVariants`. Pair with `cn` (clsx + tailwind-merge) so overrides win. The cva page says nothing on tailwind-merge. The shadcn `tailwind-v4` page says only that tailwind-merge now fully supports `size-*`. I found no fetched page that describes `cn` internals. — [cva](https://cva.style/docs/getting-started/variants), [tailwind-v4](https://ui.shadcn.com/docs/tailwind-v4)
8. **Do not mix conflicting classes.** Pick one in code (`gridLayout ? "grid" : "flex"`). For dynamic values, use inline CSS variables read with `bg-(--bg-color)`. Use `!` only as a last resort. — [styling-with-utility-classes](https://tailwindcss.com/docs/styling-with-utility-classes)
9. **Named containers.** Mark a parent `@container/main`, then children use `@sm/main:flex-col`. This lets a child respond to a distant ancestor. Defaults are in rem, from `@3xs` (16rem/256px) to `@7xl` (80rem/1280px); `@md` = 28rem/448px, `@3xl` = 48rem/768px, `@4xl` = 56rem/896px. Add sizes with `--container-8xl: 96rem`. Use `@max-*` for below-size and stack `@sm:@max-md:` for a range. `@min-[475px]` handles one-offs. — [responsive-design](https://tailwindcss.com/docs/responsive-design)
10. **Third-party widget CSS.** `@layer components` is documented as the place for third-party component styles, and `@apply` for overriding third-party library CSS with tokens. Unlayered CSS beats all layered Tailwind styles (MDN quote via Makeswift), so an unlayered xterm stylesheet would override utilities. — [adding-custom-styles](https://tailwindcss.com/docs/adding-custom-styles), [functions-and-directives](https://tailwindcss.com/docs/functions-and-directives), [Makeswift](https://docs.makeswift.com/developer/docs/guides/troubleshooting/tailwind-styles-being-overridden)
11. **Keyframes.** Define `@keyframes` inside `@theme` next to an `--animate-*` variable so it is emitted and gets an `animate-*` utility. Keyframes with no `--animate-*` go outside `@theme`. — [theme](https://tailwindcss.com/docs/theme)
12. **Complex selectors and scrollbars.** `@utility` accepts nested selectors, such as `scrollbar-hidden { &::-webkit-scrollbar {...} }`. `@variant` applies a Tailwind variant inside your own CSS. `@custom-variant` with `@slot` defines selector variants. `@reference` imports the theme into a separate CSS file or CSS module so `@apply` works there. — [adding-custom-styles](https://tailwindcss.com/docs/adding-custom-styles), [functions-and-directives](https://tailwindcss.com/docs/functions-and-directives)
13. **Readability.** Use prettier-plugin-tailwindcss. Set `tailwindStylesheet` to the v4 CSS entry file. Add `tailwindFunctions` for class helpers. Tailwind says long class lists are "not the problem you might be worried it is." — [plugin README](https://github.com/tailwindlabs/prettier-plugin-tailwindcss), [styling-with-utility-classes](https://tailwindcss.com/docs/styling-with-utility-classes)
14. **Components expose `data-slot`.** shadcn primitives carry a `data-slot` attribute meant for styling. This gives plain CSS a stable hook. — [tailwind-v4](https://ui.shadcn.com/docs/tailwind-v4)

## Ideas to consider
- Keep a short `tokens` layer: map the existing color custom properties through `@theme inline`, so migrated JSX uses `bg-surface` while old CSS keeps `var(--...)` during the move — grows from practice 3 and 4.
- Define layout breakpoints as named container sizes with `--container-*` (for example one for the sidebar-open width). This replaces the hard 800 px with a named variant — grows from practice 9.
- Wrap the migrated plain-CSS files and xterm's CSS in `@layer components`, so Tailwind utilities can override them during the move — grows from practice 10.
- Style xterm, SVG connectors, and scrollbars in plain CSS in `@layer components`, using `data-slot` or a named class as the hook — (own idea; no source shows teams doing this).
- Migrate in a fixed order: tokens, then per-file layer wrapping, then file-by-file conversion to classes — (own idea).

## Questions for the plan
- Where do the hand-written per-screen files end? — why it matters: Tailwind allows plain CSS and shows no rule on the split, so the human must set a line — options: A all converted except widgets/keyframes/connectors / B keep complex per-screen CSS in `@layer components` / C convert only where files are touched.
- Allow `@apply`? — why it matters: official docs show it only for third-party overrides and say nothing against it — options: A allow in `@layer components` only / B forbid, use components and `cva` / C allow freely.
- What container sizes name the layout? — why it matters: defaults jump from 448px (`@md`) to 768px (`@3xl`); the old 800 px has no match — options: A use defaults (`@3xl` or `@4xl`) / B add custom `--container-*` names / C `@min-[800px]` arbitrary (not named).
- Which element is the named container? — why it matters: `@container` goes on a parent, and the sidebar width changes the content width; the plain `@container` tracks the nearest one — options: A `@container/main` on the content pane / B on the app shell.
- Do tokens use `@theme inline` for all existing custom properties? — why it matters: wrong choice adds dead variables or changes how `var()` resolves — options: A `@theme inline` for variables defined in `:root`/`.dark` / B plain `@theme` for fixed tokens.
- Is there a Tailwind-aware Prettier setup? — why it matters: `tailwindFunctions` for `cn` is unconfirmed in docs — options: A add `tailwindStylesheet` and `tailwindFunctions: ["cn","cva"]` and test / B skip sorting.

## Suspect pages
- none

## Sources
- Adding custom styles — https://tailwindcss.com/docs/adding-custom-styles — fetched 2026-12-21
- Responsive design — https://tailwindcss.com/docs/responsive-design — fetched 2026-12-21
- Theme variables — https://tailwindcss.com/docs/theme — fetched 2026-12-21
- Functions and directives — https://tailwindcss.com/docs/functions-and-directives — fetched 2026-12-21
- Styling with utility classes — https://tailwindcss.com/docs/styling-with-utility-classes — fetched 2026-12-21
- shadcn/ui theming — https://ui.shadcn.com/docs/theming — fetched 2026-12-21
- shadcn/ui Tailwind v4 — https://ui.shadcn.com/docs/tailwind-v4 — fetched 2026-12-21
- shadcn/ui manual installation — https://ui.shadcn.com/docs/installation/manual — fetched 2026-12-21
- cva variants — https://cva.style/docs/getting-started/variants — fetched 2026-12-21
- prettier-plugin-tailwindcss — https://github.com/tailwindlabs/prettier-plugin-tailwindcss — fetched 2026-12-21
- Makeswift: Tailwind styles being overridden — https://docs.makeswift.com/developer/docs/guides/troubleshooting/tailwind-styles-being-overridden — fetched 2026-12-21
