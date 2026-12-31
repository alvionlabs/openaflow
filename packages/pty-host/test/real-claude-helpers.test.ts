import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, test } from 'vitest'
import { questionOn, run } from './real-claude-helpers.ts'

// `run`'s time limit ends the child's tree only while the child runs. A grandchild that holds the pipes keeps `run`
// waiting after the child exits, as a shim's `claude` can; a limit that fired then would signal an ID that may name
// another program by now.

const env = Object.fromEntries(Object.entries(process.env).filter((e): e is [string, string] => e[1] !== undefined))
let dir: string
let ended: number[]

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'openaflow-run-'))
  ended = []
})
afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
})

/**
 * A child that exits at once and leaves a grandchild holding its stdout and stderr for `ms`. On Windows a Node child's
 * `stdio: 'inherit'` doesn't pass on a pipe, so cmd.exe's `start /b` starts the grandchild, as a shim's cmd.exe does.
 */
function leavesPipes(ms: number): { program: string; args: string[] } {
  const hold = join(dir, 'hold.cjs')
  writeFileSync(hold, `setTimeout(() => {}, ${ms})\n`)
  if (process.platform === 'win32') return { program: process.env.ComSpec ?? 'cmd.exe', args: ['/d', '/c', 'start', '/b', '""', process.execPath, hold] }
  const spawnHold = `require('node:child_process').spawn(process.execPath, [${JSON.stringify(hold)}], { stdio: 'inherit' }).unref()`
  return { program: process.execPath, args: ['-e', spawnHold] }
}

// The screens have the shape that Claude Code 2.1.358 drew: a tool call, a full rule, then the dialog.
const FOLDER = '/home/u/openaflow/packages/workflow/dist/claude-pod'
const rule = '─'.repeat(120)
const asks = (body: string) => `${rule}\n Read file\n${'╌'.repeat(120)}\n${body}\n\n Do you want to proceed?\n ❯ 1. Yes\n   2. No\n`

test.each([
  ['names the folder', asks(` Read(${FOLDER}/workflow.json)`), { namesFolder: true, onYes: true }],
  ['names the folder wrapped over two rows', asks(' │ cat ~/openaflow/packages/workflow/dist/claude-\n │  pod/workflow.json'), { namesFolder: true, onYes: true }],
  ['names only the repo workflow folder', asks(' │ cd /tmp/x/repo/.openaflow && cat workflows/claude-pod/workflow.json\n │  /tmp/x/repo/.openaflow/workflows/claude-pod'), { namesFolder: false, onYes: true }],
  ['names the folder only above the dialog', `● Read(${FOLDER}/workflow.json)\n${asks(' Read(/etc/hostname)')}`, { namesFolder: false, onYes: true }],
  ['asks nothing', `● Do you want to proceed? ${FOLDER}\n${rule}\n❯ \n${rule}\n  ? for shortcuts`, undefined],
])('a permission dialog that %s', (_name, screen, expected) => {
  const q = questionOn(screen, FOLDER)
  expect(q && { namesFolder: q.namesFolder, onYes: q.onYes }).toEqual(expected)
})

describe('run', () => {
  test('a time limit after the child exited signals nothing', async () => {
    const { program, args } = leavesPipes(2_000)
    const started = Date.now()
    const ran = await run(program, args, { cwd: dir, env, timeoutMs: 1_500, kill: (pid) => void ended.push(pid) })
    // The grandchild held the pipes past the limit, so the limit had its chance to fire.
    expect(Date.now() - started).toBeGreaterThan(1_500)
    expect(ended).toEqual([])
    expect(ran.code).toBe(0)
    expect(ran.timedOut).toBe(false)
  })

  test('a child that runs past the limit has its tree ended', async () => {
    const ran = await run(process.execPath, ['-e', 'setTimeout(() => {}, 3_000)'], {
      cwd: dir,
      env,
      timeoutMs: 300,
      kill: (pid) => {
        ended.push(pid)
        process.kill(pid)
      },
    })
    expect(ended).toHaveLength(1)
    expect(ran.timedOut).toBe(true)
  })
})
