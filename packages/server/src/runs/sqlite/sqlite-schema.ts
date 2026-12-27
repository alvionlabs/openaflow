// The tables of `runs.db`, as steps. The file's `user_version` is how many of them it has. To change the tables, add a
// step at the end; never edit one that shipped, because files out there already ran it.

export const MIGRATIONS: readonly string[] = [
  // `folded_into`: the run this one was folded into. `position`: the order of a run's sessions.
  // `imported` holds one row once the runs of the version before are in the file.
  `
  CREATE TABLE runs (
    seq INTEGER PRIMARY KEY,
    id TEXT NOT NULL UNIQUE,
    repo_path TEXT NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('talk', 'work')),
    name TEXT,
    name_from TEXT CHECK (name_from IN ('text', 'claude', 'user')),
    started_at REAL NOT NULL,
    ref TEXT,
    state TEXT,
    from_start INTEGER NOT NULL DEFAULT 0,
    folded_into TEXT REFERENCES runs (id) ON DELETE CASCADE
  ) STRICT;
  CREATE INDEX runs_folded_into ON runs (folded_into);
  CREATE TABLE run_sessions (
    position INTEGER PRIMARY KEY,
    run_id TEXT NOT NULL REFERENCES runs (id) ON DELETE CASCADE,
    session TEXT NOT NULL,
    UNIQUE (run_id, session)
  ) STRICT;
  CREATE TABLE imported (done INTEGER PRIMARY KEY CHECK (done = 1)) STRICT;
  `,
]
