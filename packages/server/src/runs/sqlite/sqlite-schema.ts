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

/**
 * How runs end. No step above: `user_version` stays, so the version before still opens the file. Each writer makes them
 * when they are missing, and a reader without them sees no ended run.
 * `record`: a `StoredRecord` as JSON; `flow`: its cards. `first_start` holds one row once the first start of the version
 * with the Archive is over.
 */
export const ENDS = `
  CREATE TABLE IF NOT EXISTS run_ends (
    run_id TEXT PRIMARY KEY REFERENCES runs (id) ON DELETE CASCADE,
    finished_at REAL,
    archived_at REAL,
    archived_by TEXT CHECK (archived_by IN ('finish', 'user')),
    seen INTEGER NOT NULL DEFAULT 0,
    record TEXT,
    flow TEXT
  ) STRICT;
  CREATE TABLE IF NOT EXISTS first_start (done INTEGER PRIMARY KEY CHECK (done = 1)) STRICT;
`

/**
 * The plans and branches of a run, in the order of `position`, once it has more than its `ref`. `is_branch`: it is a branch,
 * and its name doesn't say so. Such a `ref` is here also when it is the only one. No step, for the same reason as `ENDS`.
 */
export const NAMES = `
  CREATE TABLE IF NOT EXISTS run_names (
    position INTEGER PRIMARY KEY,
    run_id TEXT NOT NULL REFERENCES runs (id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    is_branch INTEGER NOT NULL DEFAULT 0,
    UNIQUE (run_id, name)
  ) STRICT;
`
