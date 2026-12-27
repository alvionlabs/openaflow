# Idea: Add Prettier with the Tailwind class-order plugin

Status: parked

## The idea
Add Prettier with `prettier-plugin-tailwindcss` (`tailwindStylesheet` set to the theme entry, `tailwindFunctions` for `cn` and `cva`), and check it in `pnpm verify`. Prettier formats whole files, so the first run reformats about 540 TS and TSX files in one diff.

## Why it's on hold
The human picked hand order, enforced by `eslint-plugin-better-tailwindcss` in plan `shadcn-layouts`, on 2026-12-21. A formatter for one rule costs a large diff and a lost `git blame` on those lines.

## What would make it worth building
Hand formatting costs real review time, or the class lint's order rule proves too noisy.
