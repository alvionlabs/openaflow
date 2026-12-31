// The server's testing door, `@openaflow/server/testing`: the internals that other packages' tests need to build a
// real `claude` command, read its hook file, find its transcripts, date a process's start, and start `gpg-agent` before a session, plus the cleanup that ends only the processes
// a test still owns (`test/owned-pids.ts`). Only test files may import it (rule (f) in
// test/package-boundaries.test.ts), and pty-host reaches it only as a test-only edge. The app never imports it, so the
// server bundle leaves it out. Add a name only when a test needs it.

export { processStartTime } from './auto-continue/owner-file.ts'
export { envKey, resolveBin } from './tools/bin-path.ts'
export { launchGpgAgent } from './sessions/gpg-agent.ts'
export { readHookState } from './sessions/hook-state.ts'
export { denySettingsFile, resumeCommand, sessionCommand, type SessionCommand } from './sessions/session-command.ts'
export { projectDirName } from './sessions/session-paths.ts'
export { editDenyRule, readAllowRule } from './repos/workflow-flags.ts'
export { commandLines, killOwned, ownedPids, runningWith, signalOwned, stopOwned, tempToken, type Processes } from '../test/owned-pids.ts'
