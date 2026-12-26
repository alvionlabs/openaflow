# Idea: See your team's runs

Status: parked

## The idea
Each developer's app keeps its own local database and also sends its events to a shared server. Everyone in the team can then see each other's runs, for example "Anna's run waits for a merge". The app still reads the local database first, so it stays fast and works offline.

**Not now, but kept open:** two developers work on the same run, so one starts it and another continues it. That also needs the Claude session, its branches, and its worktrees on the second computer.

**Not chosen:** one SQLite file on a shared drive. SQLite isn't made for that, and the file can get damaged.

## Why it's on hold
The human, 2026-12-26: "see each other's run, not working on the same run now, but can we keep that open?" The master plan leaves out hosting and multi-user access for now. A shared server needs accounts, permissions, hosting, and an answer on privacy, because run data leaves the user's computer.

[run-database](run-database.md) follows the rules in its section **Ready for a team later**, so this idea needs no rebuild of the data.

## What would make it worth building
Users who work in a team ask to see each other's runs.
