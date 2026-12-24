import { spawn, type ChildProcess } from 'node:child_process'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { CLOCK_SLACK_MS, knownNow, stillRuns } from './known-process.ts'

// The rule that tells an ended process from a later one with its ID. No test here waits for Windows to give an ID out
// again: a program that this test starts plays the later process, and the known time is one from before its start.

const WIN = process.platform === 'win32'

describe('a real process', () => {
  let c: ChildProcess
  let before: number

  beforeEach(async () => {
    before = Date.now() - 60_000
    c = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore', windowsHide: true })
    await new Promise((resolve) => c.once('spawn', resolve))
  })
  const end = async () => {
    if (c.exitCode !== null || c.signalCode !== null) return
    const ended = new Promise((resolve) => c.once('exit', resolve))
    c.kill()
    await ended
  }
  afterEach(end)

  // Windows only: Linux hands IDs out in order, so an ID doesn't come back within a test, and no start time is read.
  test.runIf(WIN)('a later process that holds the ID reads as gone', () => {
    expect(stillRuns({ pid: c.pid!, ranAt: before })).toBe(false)
  })

  test('the same process, still running, reads as running', () => {
    expect(stillRuns(knownNow(c.pid!))).toBe(true)
  })

  test('the same process, ended, reads as gone', async () => {
    const known = knownNow(c.pid!)
    await end()
    expect(stillRuns(known)).toBe(false)
  })
})

describe('the rule', () => {
  const known = { pid: 5108, ranAt: 1_000_000 }
  const reads = (started: number | undefined, runs = true) => ({ alive: () => runs, startTime: vi.fn(() => started) })

  test('a start time that cannot be read never reads as gone', () => {
    expect(stillRuns(known, reads(undefined))).toBe(true)
  })

  test('a line with no known time never reads as gone', () => {
    const line = JSON.parse('{"pid":5108}') as typeof known
    expect(stillRuns(line, reads(known.ranAt))).toBe(true)
  })

  test('a start up to the known time, and the clock slack, is the same process', () => {
    expect(stillRuns(known, reads(known.ranAt - 1))).toBe(true)
    expect(stillRuns(known, reads(known.ranAt))).toBe(true)
    expect(stillRuns(known, reads(known.ranAt + CLOCK_SLACK_MS))).toBe(true)
  })

  test('a start after them is another process', () => {
    expect(stillRuns(known, reads(known.ranAt + CLOCK_SLACK_MS + 1))).toBe(false)
  })

  test('no process with the ID costs no start time read', () => {
    const none = reads(known.ranAt, false)
    expect(stillRuns(known, none)).toBe(false)
    expect(none.startTime).not.toHaveBeenCalled()
  })
})
