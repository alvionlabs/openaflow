# Idea: Fix the two phone-width layout gaps

Status: parked

## The idea
Fix the two layout gaps that show only at phone width (375 px):
- The Reply panel's failed result (`.resume-outcome`) leaves large gaps between the chip, the text, and Close (queue, 2026-11-27, PR #172).
- The setup check's path field for a missing tool is about 20 px wide, because its row keeps four columns (queue, 2026-12-20).

## Why it's on hold
Mobile work stopped on 2026-11-02, and the desktop window is never under 800 px. Plan `shadcn-layouts` left both out of scope on 2026-12-21.

## What would make it worth building
Mobile work starts again, or the browser build is used at phone width.
