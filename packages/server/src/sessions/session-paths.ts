// Where Claude keeps a project's session files. board/ reads them too, so they live here: board/ imports sessions/,
// never the reverse.

import path from 'node:path'

/** Claude's folder name for a project: each character outside `[A-Za-z0-9]` becomes `-`. */
export function projectDirName(repoPath: string): string {
  return repoPath.replace(/[^A-Za-z0-9]/g, '-')
}

/** A session's main chat file, beside its folder. */
export const sessionFileOf = (claudeDir: string, repoPath: string, session: string): string =>
  path.join(claudeDir, 'projects', projectDirName(repoPath), `${session}.jsonl`)
