# Idea: Fix the setup check's narrow path field at phone width

Status: parked

## The idea
At phone width (375 px), the setup check's path field for a missing tool is about 20 px wide, because its row keeps four columns (queue, 2026-12-20). Give it its own line there.

The idea had a second gap, in the Reply panel's failed result. Plan `shadcn-layouts` fixed it (PR #234).

## Why it's on hold
Mobile work stopped on 2026-11-02, and the desktop window is never under 800 px. Plan `shadcn-layouts` left it out of scope on 2026-12-21.

## What would make it worth building
Mobile work starts again, or the browser build is used at phone width.
