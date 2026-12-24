import { spawn, type ChildProcess } from 'node:child_process'
import { afterEach, describe, expect, test, vi } from 'vitest'
import { endRunning, type StartedChild } from './install-check.ts'

// The end of a proof ends only the processes it started, through their handles. A "stand-in" is a program this test
// starts and holds the handle of, so its ID can't go to anyone else: it plays the program that took the ID of a
// proof's app after that app ended, such as the user's installed app.

const held: ChildProcess[] = []

const standIn = (): ChildProcess => {
  const c = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore', windowsHide: true })
  held.push(c)
  return c
}

/** Resolves with `ended`, or with `running` once `ms` pass. */
const endOf = (c: ChildProcess, ms: number): Promise<string> =>
  c.exitCode !== null || c.signalCode !== null
    ? Promise.resolve('ended')
    : Promise.race([new Promise<string>((resolve) => c.once('exit', () => resolve('ended'))), new Promise<string>((resolve) => setTimeout(() => resolve('running'), ms))])

afterEach(async () => {
  for (const c of held.splice(0)) {
    if (c.exitCode === null && c.signalCode === null) {
      c.kill()
      await endOf(c, 10_000)
    }
  }
})

describe('endRunning', () => {
  test('leaves alone a program that took the ID of an app that ended', async () => {
    const other = standIn()
    await new Promise((resolve) => other.once('spawn', resolve))
    // The proof's app, ended: its handle says so, and its ID now names the stand-in.
    const ended: StartedChild & { pid: number } = { pid: other.pid!, exitCode: 0, signalCode: null, kill: vi.fn(() => true) }
    endRunning([ended])
    expect(ended.kill).not.toHaveBeenCalled()
    expect(await endOf(other, 1_000)).toBe('running')
  })

  test('an app that a signal ended is not signalled again', () => {
    const ended: StartedChild = { exitCode: null, signalCode: 'SIGTERM', kill: vi.fn(() => true) }
    endRunning([ended])
    expect(ended.kill).not.toHaveBeenCalled()
  })

  test('ends a running app through its handle', async () => {
    const app = standIn()
    await new Promise((resolve) => app.once('spawn', resolve))
    endRunning([app])
    expect(await endOf(app, 10_000)).toBe('ended')
  })

  test('nothing started: nothing to end', () => {
    expect(() => endRunning([])).not.toThrow()
  })
})
