import { expect, test } from 'vitest'
import { cleanupInTime } from './cleanup-limit.ts'

test('a cleanup that never ends fails at the limit', async () => {
  await expect(cleanupInTime(() => new Promise(() => {}), 20)).rejects.toThrow("the test's cleanup did not end in 20 ms")
})

test("a cleanup that ends passes, and its own error is the one shown", async () => {
  await expect(cleanupInTime(async () => {}, 1_000)).resolves.toBeUndefined()
  await expect(cleanupInTime(async () => Promise.reject(new Error('still running')), 1_000)).rejects.toThrow('still running')
})
