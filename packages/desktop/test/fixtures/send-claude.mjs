#!/usr/bin/env node
// A fake `claude` for the checks of a send (test/real/real-send.test.ts; sprint card-actions). Each test copies it into its
// own temp folder, beside which it works:
// - It appends `{pid, ranAt, execPath, args}` to `starts.jsonl` there, one line per start.
// - It reads its terminal in raw mode, as Claude Code does, and appends each chunk to `input.jsonl` as `{run, data}`. So
//   a test counts what reached Claude, not what the app says it sent.
// - It writes hook lines to `$OPENAFLOW_HOOKS_DIR/$OPENAFLOW_RUN.jsonl`, as the hooks plugin would: `SessionStart` at its
//   start, and `UserPromptSubmit` for each Enter, with the text before it.
// - Its hook lines are old: its clock starts 5 minutes ago and moves 1 second a line, so no test waits for the time that a
//   stop needs to count as quiet.
// - On request: when a `lines-<run>` file shows up, it takes the file and writes the lines in it. The file holds a JSON list
//   of `{skip?, payload}`: `skip` moves the clock on first, in ms. A `box-<run>` file there at an Enter holds text that was
//   in the input box before the typed text, as a draft that Claude Code brings back.
// It ends on its own after 10 minutes, or when its input ends, so a leftover never runs on.

import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync } from 'node:fs'
import { dirname, join } from 'node:path'

const here = dirname(process.argv[1])
const args = process.argv.slice(2)
const { OPENAFLOW_HOOKS_DIR: hooks, OPENAFLOW_RUN: run } = process.env
appendFileSync(join(here, 'starts.jsonl'), JSON.stringify({ pid: process.pid, ranAt: Date.now(), execPath: process.execPath, args }) + '\n')
if (args.includes('-p') || !hooks || !run) process.exit(0)
setTimeout(() => process.exit(0), 600_000)

const valueOf = (flag) => (args.includes(flag) ? args[args.indexOf(flag) + 1] : undefined)
const resumed = valueOf('--resume')
const session = resumed ?? valueOf('--session-id')

let clock = Date.now() - 300_000
function hook(payload, skip = 0) {
  clock += skip + 1_000
  appendFileSync(join(hooks, `${run}.jsonl`), JSON.stringify({ v: 1, at: clock, payload: { session_id: session, ...payload } }) + '\n')
}

let typed = ''
process.stdin.setRawMode(true)
process.stdin.setEncoding('utf8')
process.stdin.on('data', (data) => {
  appendFileSync(join(here, 'input.jsonl'), JSON.stringify({ run, data }) + '\n')
  process.stdout.write(data.replaceAll('\r', '\r\n'))
  const prompts = (typed + data).split('\r')
  typed = prompts.pop()
  const box = join(here, `box-${run}`)
  for (const text of prompts) hook({ hook_event_name: 'UserPromptSubmit', prompt: (existsSync(box) ? readFileSync(box, 'utf8') : '') + text })
})
process.stdin.on('end', () => process.exit(0))

mkdirSync(hooks, { recursive: true })
hook({ hook_event_name: 'SessionStart', source: resumed ? 'resume' : 'startup', cwd: process.cwd() })
process.stdout.write(`send-claude ${run}\r\n`)

const gate = join(here, `lines-${run}`)
setInterval(() => {
  if (!existsSync(gate)) return
  try {
    renameSync(gate, `${gate}.taken`)
  } catch {
    return // The test still writes it.
  }
  for (const { skip, payload } of JSON.parse(readFileSync(`${gate}.taken`, 'utf8'))) hook(payload, skip)
}, 50)
