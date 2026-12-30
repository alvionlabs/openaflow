// Whether the end of a turn alone says that nothing of a Claude session runs, so a press needs no quiet minute
// (session-activity.ts). Reads the subagents' transcripts, never the main chat. The rules and why are in
// .openaflow/workflows/claude-pod/state/feature-details/resume.md.

import { readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { ENGINEER_QUIET_MS, hasTranscriptEnded, type BoardRepo } from '@openaflow/model'
import type { Rest } from './hook-state.ts'
import { projectDirName, sessionFileOf } from './session-paths.ts'

/** How long a new subagent can have no file yet. */
const LAUNCH_MS = 60_000
/** How deep under `<session>/subagents/` to look, as session-activity.ts. */
const MAX_DEPTH = 3

/**
 * `rested(repo, session, rest)`. A `Stop` that lists nothing says it, also with background commands left: they hold no
 * word back, but they do hold the end of a session (session-check.ts) and Auto-continue (send-gate.ts). After an Esc or an API error, each of the session's
 * subagents, of any type, must have ended or have been quiet for ENGINEER_QUIET_MS. In doubt (no `rest`, a folder or a
 * file that can't be read, an agent that just started) the answer is no.
 */
export function createRestCheck(o: { claudeDir: string; now: () => number }): (repo: Pick<BoardRepo, 'path'>, session: string, rest: Rest | undefined) => boolean {
  /** Every transcript under `dir` ended or is old. A missing folder has none. */
  function allEnded(dir: string, now: number, depth: number): boolean {
    let entries
    try {
      entries = readdirSync(dir, { withFileTypes: true })
    } catch (err) {
      return (err as NodeJS.ErrnoException).code === 'ENOENT'
    }
    return entries.every((entry) => {
      const p = path.join(dir, entry.name)
      if (entry.isDirectory()) return depth < MAX_DEPTH && allEnded(p, now, depth + 1)
      if (!entry.name.endsWith('.jsonl')) return true
      return now - statSync(p).mtimeMs >= ENGINEER_QUIET_MS || hasTranscriptEnded(readFileSync(p, 'utf8'))
    })
  }

  return (repo, session, rest) => {
    if (!rest) return false
    if (rest.why !== 'unlisted') return true
    const now = o.now()
    if (rest.launchedAt !== undefined && now - rest.launchedAt < LAUNCH_MS) return false
    if (rest.agentAt !== undefined && now - rest.agentAt < ENGINEER_QUIET_MS) return false
    try {
      // With no main chat there, this may be the wrong folder.
      statSync(sessionFileOf(o.claudeDir, repo.path, session))
      return allEnded(path.join(o.claudeDir, 'projects', projectDirName(repo.path), session, 'subagents'), now, 1)
    } catch {
      return false
    }
  }
}
