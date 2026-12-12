import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import type { PtyHostStarter } from '../terminal/pty-host-starter.ts'
import { installTestHooks } from './test-hooks-main.ts'
import type { JobControl } from '../terminal/windows-jobs.ts'

type Hooks = { __openaflowTest?: { jobs?: { delayAssigns(ms: number): void } } }

function fakeJobs() {
  const calls: string[] = []
  const jobs: JobControl = {
    hold: async (pid) => (calls.push(`hold ${pid}`), true),
    warm: () => void calls.push('warm'),
    assign: async (id, pid, since) => (calls.push(`assign ${id} ${pid} ${since}`), true),
    close: async (id) => void calls.push(`close ${id}`),
    dispose: () => void calls.push('dispose'),
  }
  return { jobs, calls }
}

const starter = {} as PtyHostStarter

beforeEach(() => {
  vi.useFakeTimers()
  delete (globalThis as Hooks).__openaflowTest
})
afterEach(() => {
  vi.useRealTimers()
  delete (globalThis as Hooks).__openaflowTest
})

describe('the job hooks of a test-hooks build', () => {
  test('with no delay, each call reaches the real job control at once', async () => {
    const { jobs, calls } = fakeJobs()
    const hooked = installTestHooks(starter, jobs).jobs!
    expect(await hooked.assign('s', 7, 100)).toBe(true)
    expect(await hooked.hold(3)).toBe(true)
    hooked.warm()
    await hooked.close('s')
    hooked.dispose()
    expect(calls).toEqual(['assign s 7 100', 'hold 3', 'warm', 'close s', 'dispose'])
  })

  test('delayAssigns holds each later session assign back, so only the app job holds what a session starts early', async () => {
    const { jobs, calls } = fakeJobs()
    const hooked = installTestHooks(starter, jobs).jobs!
    ;(globalThis as Hooks).__openaflowTest!.jobs!.delayAssigns(3_000)
    let done = false
    void hooked.assign('s', 7).then(() => (done = true))
    void hooked.hold(3)
    await vi.advanceTimersByTimeAsync(2_999)
    expect(calls).toEqual(['hold 3'])
    expect(done).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    expect(calls).toEqual(['hold 3', 'assign s 7 undefined'])
    expect(done).toBe(true)
  })

  test('with no job control (not Windows) there is nothing to hook', () => {
    expect(installTestHooks(starter).jobs).toBeUndefined()
  })
})
