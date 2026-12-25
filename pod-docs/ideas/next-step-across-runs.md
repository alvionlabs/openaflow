# Idea: Next step across runs

Status: built — PR #67 (plan next-step-across-runs), as the urgent banner

## The idea
One Next step card that points to the most urgent thing in any repo, not just the selected run. It uses the same order as the `calm-dashboard` card: `BLOCKED`, a PR to merge, a reply to send, then other `PENDING` entries. A click on the card selects the run it came from.

## Why it's on hold
The `calm-dashboard` plan keeps the card to the selected run, because the runs list's status dots already mark every run that needs you.

## What would make it worth building
You often run several repos at once and miss a run that needs you because another run is selected.
