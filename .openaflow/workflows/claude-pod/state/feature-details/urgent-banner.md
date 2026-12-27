# Urgent banner

## What it is

One line at the top of screen 1's main column. It shows when another listed run's Next step card is more urgent than the selected run's card. It names that item and its run, adds a `+N more` pill and a stack behind it when other runs also outrank, and has one control: "Open run". When nothing outranks the selected run, it takes no space and screen 1 looks as before. Screen 1 views only (`pipeline` and a fix run's `agent` view), never the wave board.

**Look:** the banner takes its item's status colour: a 10 % fill and a 50 % border (red for `Blocked`, amber for `Needs you`, green for `Ready`). The status word takes the same colour with a little `--foreground` mixed in, and the title is weight 500. Any other status keeps the plain box. "Open run" is a text button with no box until hover.

**Stack:** with `more` ≥ 1, empty `aria-hidden` layers sit behind the banner, stepped 8 px down and right: one layer for `more` = 1, two for `more` ≥ 2, never more. Each layer copies the card's fill, border and height. The card gives up 8 or 16 px on the right, so the stack's right edge stays on the column's edge. The 24 px gap to the run header is measured from the lowest layer. With `more` = 0 there is no layer and no margin change.

**Count:** `+N more` is a pill right before "Open run": 24 px tall, 500-weight Geist Mono 13 px, `--foreground` text on 24 % of the status colour over `--background`. It still reads as text in the status region. It counts every other outranking item, not only the same tier.

**Narrow layout:** the layout follows the main column's width (`@container/main`), because a 400 px sidebar stays beside the column down to the 800 px window. The switches are stock Tailwind sizes: 576 px (`@xl/main`), 672 px (`@2xl/main`), and 768 px (`@3xl/main`).

| Column width | With a count | With no count |
| --- | --- | --- |
| 768 px and up | One line. The title gives way first; the run and repo take up to 50 % of the text. | The same |
| 672–767 px | One line, repo hidden. The run takes up to 40 % of the text. | One line, with the repo |
| 576–671 px | Stacked. Row 1: the status and the pill. Row 2: the text, wrapping, repo hidden. Row 3: "Open run", full width and 44 px tall. | One line, with the repo |
| Under 576 px | Stacked | Stacked: the same rows, with no pill |

Before plan shadcn-layouts the switches were 760, 620, and 520 px. They were measured with a long title and a long run name, as below, and each new switch leaves the line more room. The status, the pill and the button never shrink.

| Column | Case | Layout | Title |
| --- | --- | --- | --- |
| 761 | `Needs you`, `+99 more` | One line, repo | 27 characters |
| 760 | `Needs you`, `+99 more` | One line, no repo | 32 characters |
| 621 | `Needs you`, `+99 more` | One line, no repo | 21 characters |
| 620 | `Needs you`, `+99 more` | Stacked | Wraps |
| 528 | `Blocked` / `Needs you`, no count | One line, repo | 19 / 18 characters |
| 521 | `Blocked` / `Needs you`, no count | One line, repo | 19 / 18 characters |
| 520 | `Blocked` / `Needs you`, no count | Stacked | Wraps |

## How it works

On each Board update (server-sent events), `RunsScreen` calls `elsewhere(runs, board, selected, now)` from `packages/web/src/screens/runs/header/elsewhere.ts`. The picker keeps no state.

1. For every listed run, it reads only `nextSteps(run, repo, now).card`, never `rest`. A run whose repo is missing is skipped.
2. Rank by tier: `blocked` 4, `merge` 3, `reply` 2, `pending` 1, `nothing` 0.
3. Another run's card can raise a banner if its tier is `blocked`, `merge` or `reply`, or `pending` and it stops its run (`stopsRun`), of any kind. An entry for the whole repo heads only the card of the repo's own page: from there a `BLOCKED` raises a banner, also when the repo has runs. Its link reads "Open repo".
4. It must rank strictly higher than the selected card. A selected entry pod goes on without ranks 0, like `nothing`.
5. Winner: the highest rank. In `blocked` and `pending`, the oldest entry date wins (an undated entry loses). Then the earlier run in the sidebar wins.
6. `more` counts the other outranking items. A run is matched by `repoId` plus item `key`, so an item counts once.

The banner renders inside a slot, a `div` with `role="status"`. The slot is always there on screen 1 and is empty when there is no winner, so a new item is announced once. "Open run" is a link to `hashFor(run)`; the app's hash routing selects the run. A plain click also stores the target hash, and focus moves to the run's `h1` only when that run arrives.

```mermaid
flowchart TD
  B[Board update] --> S{Selected run and its repo on the Board?}
  S -- no --> N[No banner]
  S -- yes --> F[floor = rank of selected card]
  F --> L[For each other run: nextSteps card]
  L --> R{Can raise, and rank > floor?}
  R -- no --> L
  R -- yes --> C[Candidate]
  C --> W[Highest rank, then oldest entry date, then sidebar order]
  W --> M[more = other distinct items]
  M --> U[Banner: status, title, repo, name, +N more, Open run]
  U -->|plain click| H[Hash changes, run selected, focus h1]
```

**Worked example** (the mock repo). Selected: `no-sprints`, card "Nothing to do", so the floor is 0. `old-plan` has a `BLOCKED` halt dated 2026-10-30 (rank 4). `three-sprints` has a `BLOCKED` halt dated 2026-10-31 (rank 4). `all-done` is "Nothing to do" (rank 0, can't raise). Both blocked cards outrank; the older date wins. Result: `Blocked · Autopilot stopped: the wave check failed · <repo> · An old finished plan +1 more [Open run]`. On `old-plan`, `three-sprints` is the same tier, so the slot is empty.

**Logic lives in:** `elsewhere.ts` (pick), `open-focus.ts` (`opensHere`, `focusOnArrival`), `UrgentBanner.tsx` (the line, the layers, the width switches, and one whole class set per status), `RunsScreen.tsx` (slot, focus effect).

## Why it's this way

- **A banner, not a card across all runs.** The human picked placement B, above the run header. Turned down: a box in the sidebar (A), and a line inside the Next step card (C). It reverses a calm-dashboard turn-down. See [decisions.md](../decisions.md#2026-11-01--urgent-items-from-other-runs-show-as-a-banner-reverses-calm-dashboard).
- **Only each run's card, ranked by `nextSteps` tiers.** The banner, the card and the sidebar dots can't disagree on what is next. Turned down: ranking every waiting item, which would surface items the run's own card doesn't lead with.
- **Navigation only, no dismiss.** Actions stay on the target run's card. A dismiss could hide a real block; it is parked as [an idea](../ideas/urgent-banner-dismiss.md).
- **Tinted by status, with a text button.** The human found the plain box too subtle and the boxed button nested, and picked look B of [draft 2](../design-drafts/next-step-across-runs-look-2.html). Turned down: half the tint (C) and a left edge (D). See [decisions.md](../decisions.md#2026-11-01--urgent-banner-tinted-by-status-human-reversed-no-coloured-fill-or-border-for-the-banner-only).
- **A stack and a pill for the others.** The human on the muted count: "the plus one is too subtle to notice". The human picked stack A of [draft 3](../design-drafts/next-step-across-runs-look-3.html) and option 4 of [draft 4](../design-drafts/next-step-across-runs-look-4.html). See [decisions.md](../decisions.md#2026-11-01--urgent-banner-stacks-other-items-and-shows-the-count-as-a-pill).
- **A container query, not a viewport rule.** The column can be narrower than a phone's at a viewport far above 480 px.
- **Separate switches for a banner with no count.** It keeps today's one line and repo until its title would drop below about 20 characters, because it needs no room for a pill or layers. The trade-off is two class sets in `UrgentBanner.tsx`, under `counted`: change both.
- **A link, not a button.** Ctrl+click and middle click open a new tab, and Back works. The trade-off is the focus rule below.
- Agent defaults, each with its turned-down option, in decisions.md: [repo hidden on phones](../decisions.md#2026-11-01--urgent-banner-hides-the-repo-on-phones-agent-default--override-anytime), [`+N more` counts distinct items](../decisions.md#2026-11-01--urgent-banner-n-more-counts-distinct-items-agent-default--override-anytime), [a selected someday card ranks as pending](../decisions.md#2026-11-01--a-selected-someday-card-still-ranks-as-pending-agent-default--override-anytime), [the title gives way first at 800–1024 px](../decisions.md#2026-11-01--urgent-banner-cuts-the-title-first-on-mid-width-screens-agent-default--override-anytime).

## Watch out

- The banner never holds Answer, Merge, Close, Keep, Continue, Go or Copy, and never calls an action route. `urgent-banner.test.ts` pins this.
- Screen 1 keeps one primary button, on the Next step card. "Open run" is a small ghost link, not primary.
- The slot (`RunsScreen.tsx`) needs `min-w-0`. It is a grid item of `main`; without it a long title widens the column and the page scrolls sideways.
- The slot must have no padding, margin, border, gap or min-height, so an empty slot takes no space.
- The layers use a negative `z-index`, so the box around the banner holds the stacking context (`isolate`, in `UrgentBanner.tsx`). The banner (`data-slot="urgent"`) must never become a stacking context (no `isolation`, `transform`, `opacity`, `filter` or `z-index`): its own layers would then paint over its fill.
- The layers sit inside the banner, not in a wrapper: they copy its fill, border, and radius with `inherit`. Don't give them their own colours.
- A status with no tint (`s-run`, `s-idle`) still needs its entry in each `tone` map of `UrgentBanner.tsx`. The pill then mixes from `--muted-foreground`.
- Change a width switch only after you measure again with the worst case: `Needs you`, `+99 more` and a long title and run name.
- Stacked is the base, so its classes have no container size. The one-line classes are in both `counted` sets.
- Don't reuse `Notice` (`Notice.tsx`): that is the error notice.
- The focus target is a hash, not a flag. Set it only when `opensHere(e)` is true. A boolean set on every click let a Ctrl+click steal focus on the next run change (review round 1).
- The selected run is matched by `hashFor`, not object identity.
- The label-to-arrow gap comes from the stock `Button`'s `data-icon="inline-end"` spacing, and every trailing-icon button shares it.
- The tone comes from the item's `ChipClass`, through the `tone` maps. Keep each class whole in the source: Tailwind can't see a name that is built from parts.
- Text on the tint is never muted: muted text is about 4.1:1 there in light. No test checks the tint's contrast, so compute it when you change a share of the status colour.
- Open run is a link drawn with `buttonVariants({ variant: 'ghost', size: 'sm' })`. Its `text-foreground` keeps the label out of muted gray; `cn()` merges it with the variant's classes, so keep `cn()` there.

## History

- 2026-11-01 · next-step-across-runs · added: the elsewhere picker, the one-line banner above the run header, and focus on the opened run's title; Ctrl+click no longer moves focus (review fix) · [report](../reports/next-step-across-runs.html), [PR #67](https://github.com/iamphduc/pod-board/pull/67)
- 2026-11-01 · fix-urgent-tint · changed: the banner is tinted by status, and "Open run" is a text button (look B of draft 2) · [PR #70](https://github.com/iamphduc/pod-board/pull/70)
- 2026-11-01 · fix-urgent-stack · changed: other items stack behind the banner, the count is a pill beside "Open run", and the narrow layout follows the banner's own width (stack A of draft 3, option 4 of draft 4) · [PR #71](https://github.com/iamphduc/pod-board/pull/71)
- 2026-11-03 · fix-run-state · changed: a pending card raises a banner only when it stops its run (`stopsRun`), of any kind, instead of by the kinds `now`, `decision` and `before`. A selected card pod goes on without ranks 0, so a stop elsewhere still shows. An entry with no plan raises none, unless it is a BLOCKED to you, a halt gate or a hand-back.
- 2026-11-03 · fix-run-state review round 1 · changed: an entry with no plan no longer heads a plan or fix run's card, so it raises no banner from one; a plan-less gate raises none from a repo row either.
- 2026-12-19 · shadcn-base L1 · changed: the banner uses the stock shadcn colors, and the run's place is in normal text, not muted, to stay at 4.5:1 on the tint. The tests that read its CSS are gone.
- 2026-12-21 · shadcn-layouts (sprint layouts-run-screen) · changed: the banner is Tailwind classes, and `urgent-banner.css` is gone. The width switches are 576 px with no count (was 520), 672 px with a count (was 620), and 768 px for the repo name with a count (was 760). · [report](../reports/shadcn-layouts.html)
- 2026-12-22 · shadcn-layouts (sprint layouts-other-screens) · the old color names and the layer `old` are gone. The banner looks and works the same. · [report](../reports/shadcn-layouts.html)
- 2026-12-26 · task sidebar-new-session · changed: a `BLOCKED` for the whole repo raises a banner also when the repo has runs, once, and opens the repo's own page. Before, it raised one only from a repo with no run.
