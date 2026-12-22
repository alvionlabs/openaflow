# Idea: Move the screen layouts to Tailwind (shadcn plan 2)

Status: planned — pod-docs/plans/shadcn-layouts.md

## The idea
Move the layouts of the run screen, flow, wave board, engineer view, settings, and setup from CSS files to Tailwind classes, one screen at a time. Then delete the rest of the old CSS and the old token names. Plan `shadcn-migration` does the base and the shared controls first. Fix the Reply panel's failed result in the same work: at 375 px it has large gaps between the chip, the text, and Close (queue, 2026-11-27, PR #172).

## Why it's on hold
The human split the migration into two plans on 2026-12-19, because code is reviewed once per plan.

## What would make it worth building
Plan `shadcn-migration` merges.
