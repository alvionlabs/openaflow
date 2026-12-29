# Headless Chrome shows hover-only controls all the time

_Found: 2026-12-27 · sprint saved-runs, slice R1. Accepted: a limit of the tool._

**Symptom:** in `agent-browser`, a control that shows only on hover, such as the pencil beside a run's title, is always visible. Headless Chrome reports `hover: none`, like a touch screen.

**What to do:** to check the hover state, start the browser with `--args '--blink-settings=primaryHoverType=2,availableHoverTypes=2,primaryPointerType=4,availablePointerTypes=4'`.
