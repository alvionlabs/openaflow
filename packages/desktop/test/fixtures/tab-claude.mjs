#!/usr/bin/env node
// A fake `claude` for real-terminal-tab.test.ts (sprint terminal-tab §9). It prints its args, appends a `SessionStart`
// line for its `--session-id` (or its `--resume`, with source `resume`) to `$OPENAFLOW_HOOKS_DIR/$OPENAFLOW_RUN.jsonl`
// as the hooks plugin would, then answers each line it reads with `got:<line>`. The line `bye` ends it with code 0. The line
// `ask <prompt>` takes the prompt and then asks a question, and the next line answers that.

import { appendFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { createInterface } from 'node:readline'

const args = process.argv.slice(2)
const at = args.indexOf('--session-id')
const resumed = args.indexOf('--resume')
const session = at >= 0 ? args[at + 1] : resumed >= 0 ? args[resumed + 1] : undefined
const source = at >= 0 ? 'startup' : 'resume'
process.stdout.write(`tab-claude args: ${JSON.stringify(args)}\r\n`)

const dir = process.env.OPENAFLOW_HOOKS_DIR
const run = process.env.OPENAFLOW_RUN
const hook = (payload) => {
  if (!dir || !run || !session) return
  mkdirSync(dir, { recursive: true })
  appendFileSync(join(dir, `${run}.jsonl`), `${JSON.stringify({ v: 1, at: Date.now(), payload: { session_id: session, ...payload } })}\n`)
}
hook({ hook_event_name: 'SessionStart', source })
// It asks for focus reports, as Windows' ConPTY does for every program, and leaves them out of the lines that it reads.
process.stdout.write('\x1b[?1004h')
process.stdout.write('ready> ')

const QUESTION = { tool_name: 'AskUserQuestion' }
let isAsking = false
createInterface({ input: process.stdin }).on('line', (raw) => {
  const line = raw.replaceAll('\x1b[I', '').replaceAll('\x1b[O', '')
  if (isAsking) hook({ hook_event_name: 'PostToolUse', ...QUESTION })
  isAsking = line.startsWith('ask ')
  if (isAsking) {
    hook({ hook_event_name: 'UserPromptSubmit', prompt: line.slice(4) })
    hook({ hook_event_name: 'PreToolUse', ...QUESTION })
    process.stdout.write('Which one? ')
    return
  }
  if (line.trim() === 'bye') {
    process.stdout.write('bye\r\n')
    process.exit(0)
  }
  process.stdout.write(`got:${line}\r\nready> `)
})
