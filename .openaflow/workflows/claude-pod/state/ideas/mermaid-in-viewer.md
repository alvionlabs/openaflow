# Idea: Render Mermaid diagrams in the file viewer

Status: parked

## The idea
Bundle Mermaid in the app, so the Mermaid blocks in plan docs, sprint docs, and feature details render as diagrams in the file viewer (plan `file-viewer`), offline. Today the viewer shows them as code.

## Why it's on hold
Mermaid is a 2–3 MB script, the app must work offline, and plan `file-viewer` keeps to one sprint (human, 2026-12-15, Q7). The plan overview pages already draw the same diagrams in HTML.

## What would make it worth building
You read plan docs in the viewer often, and the diagrams as code are hard to follow.
