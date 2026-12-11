// The server's testing door, `@openaflow/server/testing`: the internals that other packages' tests need to build a
// real `claude` command, read its hook file, and find its transcripts. Only test files may import it (rule (f) in
// test/package-boundaries.test.ts), and pty-host reaches it only as a test-only edge. The app never imports it, so the
// server bundle leaves it out. Add a name only when a test needs it.

export { envKey, resolveBin } from './bin-path.ts'
export { createClaudeRunner, type StartResult } from './claude-runner.ts'
export { readHookState } from './hook-state.ts'
export { denySettingsFile, resumeCommand, sessionCommand, type SessionCommand } from './session-command.ts'
export { projectDirName } from './transcript-files.ts'
export { editDenyRule } from './workflow-flags.ts'
