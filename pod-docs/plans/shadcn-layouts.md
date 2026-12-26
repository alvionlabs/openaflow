# Plan: Move the screen layouts to Tailwind (shadcn plan 2)

_Generated: 2026-12-21 · Status: archived_

Port base: 3000

<!-- autopilot-run: started=2026-12-22T03:42:43Z sprints=2 waves=7 -->

## Goal
Move every screen's layout from the 37 hand-written CSS files (about 3,900 lines) to Tailwind classes, on named containers instead of viewport breakpoints. Then delete the old CSS, the `old` layer, and the old token names. Tailwind class strings are linted from now on.

## Why
- Plan `shadcn-migration` moved the controls to shadcn and parked the screen layouts as plan 2 (idea `shadcn-layouts`). Plan `shadcn-look` then settled the look. Two ways of styling now live side by side: Tailwind classes in `components/ui`, and per-screen CSS in an `old` cascade layer.
- The human wants to follow common practice for CSS with Tailwind. Research: [tailwind-with-css.md](../research/tailwind-with-css.md).
- Success: no per-screen CSS file is left. The only CSS left is the theme files and a few small files for what classes can't express. The app looks somewhat the same as before. Each visible change is on one before-and-after page that the human approves. A lint run catches unknown, conflicting, and badly ordered Tailwind classes.
- Constraints:
  - The terminal and the tray icon read theme colors by name.
  - Light, Dark, and System keep working.
  - Text keeps 4.5:1.
  - Mobile and accessibility work stays stopped (2026-11-02): narrow layouts stay in the code, but only desktop widths are checked.

## Scope
**In scope:**
- **Every screen:** the run screen (sidebar, run header, banners, flow, Next step card, tabs, Waiting and Reply, Log, Files, terminal), the wave board, the engineer view, the viewer, settings, and setup. Also the shared modal, alert banner, and stop-list CSS.
- **Named containers:** `@container/app` on the window, `@container/main` on the content column, and `@container/card` on each sidebar card. Each uses a stock Tailwind size. A custom `--container-*` size is added only where no stock size works, and it is named for its use.
- **Tokens:** Tailwind names for the colors shadcn lacks: `raised`, `hover`, `faint`, and the five status colors (`blocked`, `needs-you`, `running`, `ready`, `idle`). The terminal and the tray icon read shadcn's names. Then the old names (`--bg`, `--fg`, `--surface`, `--raised`, `--hover`, `--focus`, `--faint`, `--border-strong`) are deleted.
- **What stays as plain CSS:** xterm's styling, the flow's SVG connector lines, keyframes, and scrollbars stay in a few small CSS files in a named layer. They read `var(--token)`. No `@apply` anywhere.
- **Tailwind class lint:** `eslint-plugin-better-tailwindcss` checks unknown classes, conflicting classes, duplicates, and class order in `pnpm lint`.
- **Queue items that fall inside this work:**
  - The flow's fold line and the Waiting rows move to the stock Collapsible panel.
  - The trail button's gap between label and arrow becomes 6–8 px, and the dead `.urgent-open` rule goes.
  - The stale comments go with their files.
- **Before-and-after page:** every visible change goes on `pod-docs/design-drafts/shadcn-layouts-changes.html`, as a screenshot pair with one line on why. The final PR links it.
- **Docs:** `DESIGN.md` gets the Tailwind rules: classes first, components and `cva` for reuse, named containers, no `@apply`, and the plain-CSS list. Also `codebase-structure.md` and the feature docs.

**Out of scope:**
- New behavior, new screens, and look changes beyond the small fixes listed on the before-and-after page.
- Phone-width checks and phone-width fixes: the Reply panel's 375 px gaps and the setup check's 375 px path field (queue).
- Prettier (the human picked hand order, then the lint rule, 2026-12-21) and Stylelint.
- Lowering the window's minimum width (idea `min-window-600`).

## How it fits together

**Parts:**

| Part | New or changed | Where (existing folder or module) | Does |
|------|----------------|-----------------------------------|------|
| Theme | changed | `packages/web/src/theme` | Tailwind names for every color, the named container sizes, the layer order, and the small plain-CSS files. Ends with no old names and no `old` layer. |
| Class lint | new | repo root lint config, `pnpm lint` | Lints Tailwind class strings in `.tsx` files: unknown, conflicting, duplicate, and order. |
| Shared parts | changed | `packages/web/src/components` | The modal, alert banner, stop list, and any repeated pattern as a small component or `cva` variant set. |
| Run screen | changed | `packages/web/src/screens/runs` | Sidebar, header, banners, flow, Next step card, tabs, Waiting and Reply, Log, Files, and terminal, on classes and named containers. |
| Other screens | changed | `packages/web/src/screens/{board,engineer,viewer,settings,setup}` | The same move for each screen. |
| Token readers | changed | `packages/web/src/theme`, `packages/desktop/scripts` | The terminal and the tray icon read shadcn's color names. |
| Change record | new | `pod-docs/design-drafts` | The before-and-after page of every visible change, for the human's approval. |
| Design rules | changed | `DESIGN.md`, `pod-docs` | The Tailwind rules, and the decisions. |

**How they connect:**

```mermaid
flowchart LR
  Theme -->|color names, container sizes| Shared[Shared parts]
  Theme -->|color names, container sizes| Run[Run screen]
  Theme -->|color names, container sizes| Other[Other screens]
  Theme -->|shadcn color names| Readers[Token readers]
  Shared -->|components, variants| Run
  Shared -->|components, variants| Other
  Lint[Class lint] -.->|checks classes| Run
  Lint -.->|checks classes| Other
  Lint -.->|checks classes| Shared
  Run -->|screenshots before and after| Record[Change record]
  Other -->|screenshots before and after| Record
  Rules[Design rules] -.->|describe| Theme
```

**Main flow:** an engineer moves one screen.

```mermaid
sequenceDiagram
  actor Eng as Engineer
  participant Screen as Screen CSS file
  participant TSX as Screen components
  participant Lint as Class lint
  participant Record as Change record
  Eng->>Screen: screenshot the screen, Light and Dark, 1280 and 800 px
  Eng->>TSX: write the layout as classes on named containers
  Eng->>Screen: delete the CSS file
  Eng->>Lint: pnpm lint
  Lint-->>Eng: no unknown, conflicting, or unordered classes
  Eng->>Record: screenshot again, then add each visible change as a pair
```

**Data:** none. The theme pick, the sidebar width, and the open tab stay in `localStorage` as today.

## Sprint sequence

| Sprint | Goal | Status | Depends on |
|--------|------|--------|------------|
| layouts-run-screen | Set up the class lint, the Tailwind color names, and the named containers, then move the run screen and its shared parts to classes | done | — |
| layouts-other-screens | Move the wave board, engineer view, viewer, settings, and setup, then delete the old CSS, the `old` layer, and the old token names, and write the rules | done | layouts-run-screen |

Status: `planned` / `active` / `done`. `Depends on` is the only dependency between sprints.

## Look
Unchanged: the look of plan `shadcn-look` as built, with a fill and a thin border on every box (2026-12-21). No new directions were drawn (the human, Q9). The app may look "somewhat the same" (Q7). Each visible difference goes on `pod-docs/design-drafts/shadcn-layouts-changes.html` for the human to approve (Q1). One change is known in advance: the narrow layout (sidebar on top) starts below 768 px instead of 820 px, so the 800 px minimum window always shows the desktop layout.

## Key decisions
- **Small visual fixes are allowed** (Q1 b), with one before-and-after page for the human's approval before the final merge (Q14).
- **All the per-screen CSS goes** (Q2 a). Only the theme files and a few small plain-CSS files stay: xterm, the SVG connector lines, keyframes, and scrollbars, in a named layer and with `var(--token)` (Q12).
- **One name per color** (Q3 a, Q15). The old token names are deleted, and the terminal and the tray icon read shadcn's names. Colors shadcn lacks get Tailwind names. This is the shadcn token pattern: values in `:root` and the dark blocks, mapped by `@theme inline` ([research](../research/tailwind-with-css.md)).
- **Named containers, not viewport breakpoints** (Q4, Q11 a): `app`, `main`, and `card`, on stock Tailwind sizes. The research found that the stock sizes have no 820 px match, so the sidebar moves on top below `@3xl` (768 px). The narrow layouts stay in the code, and only desktop widths (1280 and 800 px) are checked (Q4, and the 2026-11-02 stop on mobile work). A container gets a stretching or explicit width, because a content-sized container collapses (research).
- **Classes in the markup; a repeated pattern becomes a component or a `cva` variant set; no `@apply`** (Q5 a). This is Tailwind's own advice (research).
- **Class order by hand, enforced by the lint** (Q13 b, Q16 c). The human picked `eslint-plugin-better-tailwindcss` over a repo-check test, for robustness.
  - **How it runs** `(default)`: first under Oxlint's JS plugin support, if it loads there. If it does not, add ESLint with only this plugin, for `.tsx` files only. That adds ESLint back for one plugin, which partly replaces the 2026-12 "Oxlint, no ESLint" decision. Sprint 1 proves which path works and records it in `decisions.md`.
- **The old CSS keeps its `old` layer during the move**, below Tailwind's classes. The research's main risk, old CSS that silently beats utilities, is already handled. The layer goes when the last old file goes.
- **No screenshot tests** (Q7 a). The engineers and the reviewer compare screenshots by eye. Real migrations skipped pixel tests for the same reason (research).
- **Queue items folded in** (Q6): the Collapsible panels, the trail gap, and the stale comments. The phone-width items stay out.
- **Two sprints** (Q8 a). The run screen sets the patterns; the deletion can only be planned once everything has moved.
- **Merge target** (Q10): `pod-staging`.

## Known risks
- **The lint plugin may not load under Oxlint:** sprint 1 proves it first. The fallback is ESLint for one plugin. Record the path in `decisions.md`.
- **The lint's order rule rewrites every class string at once:** run its fix once, in its own commit, before the screens move, so the screen diffs stay readable.
- **Visual drift from Tailwind v4 defaults** (border color `currentColor`, button cursor, dialog margins, placeholder color, the `hidden` attribute): compare before-and-after screenshots per screen, and restore a default in `@layer base` where the app relied on it (research).
- **A container whose width comes from its content collapses:** put each named container on a block that stretches, and check every screen at 1280 and 800 px.
- **The terminal or the tray icon loses its colors** when the old names go: keep the read values plain hex, and run `real-terminal-tab` and the tray test.
- **Dynamic class names the scanner can't see** (`bg-${state}`): map each state to a full class name.
- **`@theme inline` with the `data-theme` attribute:** one unverified claim says the colors may not switch. The app already uses this setup, so check Light, Dark, and System after each token change.

## Open questions
- None.

## Verification
- No CSS file is left in `packages/web/src/screens`. `packages/web/src` holds only the theme files and the listed plain-CSS files, and the `old` layer is gone.
- No old token name (`--bg`, `--fg`, `--surface`, `--raised`, `--hover`, `--focus`, `--faint`, `--border-strong`) is left in `packages/web` or `packages/desktop`.
- No `@apply` and no viewport width `@media` query is left. Layouts use the named containers `app`, `main`, and `card`.
- `pnpm lint` runs the Tailwind class lint and passes. A class with a typo, two conflicting classes, or a wrong order fails it.
- Every screen, in Light, Dark, and System, at 1280 and 800 px, looks somewhat the same as before. Each difference is on `shadcn-layouts-changes.html`, and the human approved it.
- The flow's fold line and the Waiting rows use the stock Collapsible panel. The trail button's gap is 6–8 px.
- `DESIGN.md` states the Tailwind rules. `decisions.md` records the lint path and the container sizes.
- `pnpm verify` passes. `pnpm build`, then `pnpm test:electron`, pass on Windows, except the known `real-toast` failure.

## Queue log

- `[2026-12-21 · PENDING · sprint-planner → human · plan: shadcn-layouts · sprint: layouts-run-screen]` decision: the plan deletes the color name `--border-strong` but names no successor. Value in use: a color named `line` with the same values (`#d4d4d4` light, `#404040` dark). **Resolution:** 2026-12-22 — default recorded: `line`; override anytime ([decision](decisions.md#2026-12-21--run-screen-layouts-values-the-plan-left-open-agent-default--override-anytime))
- `[2026-12-21 · PENDING · sprint-planner → human · plan: shadcn-layouts · sprint: layouts-run-screen]` decision: a closed Waiting row keeps its two-line preview inside its button, and an open row shows its whole text in the stock panel, under **Show less**. This is a visible change, and it goes on the change page. Value in use: as described. **Resolution:** 2026-12-22 — default recorded: the whole text in the stock panel; override anytime ([decision](decisions.md#2026-12-21--run-screen-layouts-values-the-plan-left-open-agent-default--override-anytime))
- `[2026-12-21 · PENDING · sprint-planner → human · plan: shadcn-layouts · sprint: layouts-run-screen]` decision: the flow folds to one line when the main column is under 384 px wide, not by the window's width. At the 800 px window, a sidebar wider than about 320 px folds the flow. This is a visible change, and it goes on the change page. Value in use: 384 px. **Resolution:** 2026-12-22 — default recorded: 384 px; override anytime ([decision](decisions.md#2026-12-21--run-screen-layouts-values-the-plan-left-open-agent-default--override-anytime))
- `[2026-12-21 · PENDING · sprint-planner → human · plan: shadcn-layouts · sprint: layouts-run-screen]` decision: the scroll room under the Reload banner is 124 px at every width, because its title wraps at 800 px. This also covers the 2026-11-21 entry on that room. Value in use: 124 px. **Resolution:** 2026-12-22 — default recorded: 124 px; override anytime ([decision](decisions.md#2026-12-21--run-screen-layouts-values-the-plan-left-open-agent-default--override-anytime))
- `[2026-12-21 · PENDING · engineer → orchestrator · plan: shadcn-layouts · sprint: layouts-run-screen · slice: L1]` two docs lack this wave's theme change: `pod-docs/codebase-structure.md` (**Web styling**: xterm's CSS is in the `plain` layer now, and there are new color names) and `pod-docs/feature-details/app-shell.md` (Tokens: `--line` and the new names). Z1 owns both files in wave 4 and updates them. **Resolution:** 2026-12-21 — both docs updated (PR #229)
- `[2026-12-21 · PENDING · engineer → orchestrator · plan: shadcn-layouts · sprint: layouts-run-screen · slice: K1]` the class lint misses class strings that are joined by hand from an array (`cardClass` in `BoardScreen.tsx`, and `Flow.tsx`) and constants not named `*Class`. Value in use: the sprint contract now requires `cva`, `cn()`, or a constant named `*Class`; the wave 3 slices and the next sprint move the joined arrays. **Resolution:** 2026-12-22 — no component joins classes by hand any more (PR #228, PR #231)
- `[2026-12-21 · PENDING · engineer → orchestrator · plan: shadcn-layouts · sprint: layouts-run-screen · slice: Q1]` no test guards the space around the Reply panel, the Default line, and the Answer and Merge forms on the Next step card (24, 8, and 16 px). They depend on N1's markup, so the orchestrator measures them on the wave 3 head. **Resolution:** 2026-12-21 — measured on the wave 3 head: 8 px and 16 px, as before; the Reply panel's 24 px was measured on Q1's branch only, because the sample data has no reply
- `[2026-12-21 · PENDING · engineer → human · plan: shadcn-layouts · sprint: layouts-run-screen · slice: H1]` decision: the arrow on **Open run** and **Open the wave board** already has 6.33 px of clear space after its label, inside the planned 6 to 8 px, so nothing changed there. From the label to the edge of the icon's own box it is 4 px. Value in use: 6.33 px, measured to the drawn arrow. **Resolution:** 2026-12-22 — default recorded: 6.33 px; override anytime ([decision](decisions.md#2026-12-21--run-screen-layouts-values-the-plan-left-open-agent-default--override-anytime))
- `[2026-12-21 · PENDING · engineer → human · plan: shadcn-layouts · sprint: layouts-run-screen · slice: H1]` decision: the run title is 20 px, not 22 px, when the main column is under 384 px wide, because Tailwind has no stock 22 px size. Value in use: 20 px. **Resolution:** 2026-12-22 — default recorded: 20 px; override anytime ([decision](decisions.md#2026-12-21--run-screen-layouts-values-the-plan-left-open-agent-default--override-anytime))
- `[2026-12-21 · PENDING · engineer → human · plan: shadcn-layouts · sprint: layouts-run-screen · slice: H1]` someday (test gap): no automated test checks the urgent banner's colors, its layers, or its width switches. They are checked by hand, and `real-layout.test.ts` (new in this sprint) could hold such a check. Value in use: the hand check. **Resolution:** 2026-12-22 — dropped, a small test or check gap
- `[2026-12-21 · PENDING · engineer → orchestrator · plan: shadcn-layouts · sprint: layouts-run-screen · slice: H1]` `header/run-header.css` and `header/urgent-banner.css` stay for now, with rules that nothing uses once S1 is merged. Z1 deletes both in wave 4. **Resolution:** 2026-12-21 — both files deleted (PR #229)
- `[2026-12-21 · PENDING · engineer → human · plan: shadcn-layouts · sprint: layouts-run-screen · slice: N1]` decision: the flow opens at 384 px of main-column width, but in one case it stays folded up to about 399 px. When the fold itself removes the page's scroll bar, the flow gains 15 px, opens, and brings the bar back, so it would open and fold in a loop. Value in use: after such a fold, it opens only when the bar fits too. **Resolution:** 2026-12-22 — default recorded: up to about 399 px after a fold that removes the scroll bar; override anytime ([decision](decisions.md#2026-12-21--run-screen-layouts-values-the-plan-left-open-agent-default--override-anytime))
- `[2026-12-21 · PENDING · sprint-planner → human · plan: shadcn-layouts · sprint: layouts-other-screens]` decision: the file viewer shows its file list down to a 768 px page, not 820 px, so the 800 px minimum window shows the list where it had the dropdown. This is a visible change, and it goes on the change page. Value in use: 768 px. **Resolution:** 2026-12-22 — default recorded: 768 px; override anytime ([decision](decisions.md#2026-12-22--the-other-screens-on-classes-and-the-end-of-the-old-layer-human-with-agent-defaults))
- `[2026-12-21 · PENDING · sprint-planner → human · plan: shadcn-layouts · sprint: layouts-other-screens]` decision: the engineer view's two columns stack when the main column is under 672 px wide. At 1280 and 800 px it looks as before. With the default sidebar, windows from about 820 to 1,040 px now stack. Value in use: 672 px. **Resolution:** 2026-12-22 — default recorded: 672 px; override anytime ([decision](decisions.md#2026-12-22--the-other-screens-on-classes-and-the-end-of-the-old-layer-human-with-agent-defaults))
- `[2026-12-21 · PENDING · engineer → human · plan: shadcn-layouts · sprint: layouts-other-screens · slice: C1]` decision: the setup check's title is 20 px, not 22 px, because Tailwind has no stock 22 px size. Value in use: 20 px. **Resolution:** 2026-12-22 — default recorded: 20 px; override anytime ([decision](decisions.md#2026-12-22--the-other-screens-on-classes-and-the-end-of-the-old-layer-human-with-agent-defaults))
- `[2026-12-21 · PENDING · engineer → human · plan: shadcn-layouts · sprint: layouts-other-screens · slice: C1]` someday (test gap): no automated test checks the layout of the setup check and the settings page: the lined-up columns, the 8 px between a field and its error, and how a long path wraps. They were measured in the browser. `real-layout.test.ts` could hold such a check. Value in use: the hand check. **Resolution:** 2026-12-22 — dropped, a small test or check gap
- `[2026-12-22 · PENDING · reviewer → human · plan: shadcn-layouts]` someday (no repro): `packages/web/src/vite-config.test.ts` (`keeps NO_FRAMING on the page`) timed out once at 30 s, in the first full test run after a fresh install. The file alone and three more full runs passed. It is in [known issues](known-issues/server-tests-fail-on-busy-machine.md). **Resolution:** 2026-12-22 — tracked in [known issue](known-issues/server-tests-fail-on-busy-machine.md)
- `[2026-12-22 · PENDING · orchestrator → human · plan: shadcn-layouts]` plan shadcn-layouts complete — final PR https://github.com/alvionlabs/openaflow/pull/234, review pass, 4 open entries sorted in the hand-back **Resolution:** 2026-12-22 — fixed (final PR merged 2026-12-22)
