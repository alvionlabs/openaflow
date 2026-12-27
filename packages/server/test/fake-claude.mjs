#!/usr/bin/env node
// A fake `claude` for the command tests. Tests install it as `claude` (POSIX) or `claude.cmd` (Windows) in a temp folder.
// It writes { argv, env, cwd } to the file FAKE_CLAUDE_RECORD names, and ends. It never talks to anything.
import { realpathSync, writeFileSync } from 'node:fs'

// `cwd` is resolved, as macOS reports it (/var -> /private/var).
writeFileSync(process.env.FAKE_CLAUDE_RECORD, JSON.stringify({ argv: process.argv.slice(2), env: { ...process.env }, cwd: realpathSync.native(process.cwd()) }))
