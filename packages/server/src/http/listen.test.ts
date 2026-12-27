import { describe, expect, test } from 'vitest'
import { openWithFallback, wantedPort } from './listen.ts'

const failure = (code: string) => Object.assign(new Error(`listen ${code}`), { code })

/** A fake `open`: throws the listed failures in order, then answers with the port it was given. */
function opener(...failures: Error[]) {
  const calls: number[] = []
  const open = async (port: number) => {
    calls.push(port)
    const next = failures.shift()
    if (next) throw next
    return `open on ${port}`
  }
  return { calls, open }
}

test('wantedPort', () => {
  // One port for each version: the page keeps its theme, tab, and sidebar by origin.
  expect(wantedPort({}, 'release')).toEqual({ port: 47800, fallback: true })
  expect(wantedPort({}, 'nightly')).toEqual({ port: 47801, fallback: true })
  expect(wantedPort({}, 'dev')).toEqual({ port: 47802, fallback: true })
  expect(wantedPort({ OPENAFLOW_API_PORT: '' }, 'release')).toEqual({ port: 47800, fallback: true })
  expect(wantedPort({}, 'release', 5123)).toEqual({ port: 5123, fallback: true })
  expect(wantedPort({ OPENAFLOW_API_PORT: '3110' }, 'release')).toEqual({ port: 3110, fallback: false })
  expect(wantedPort({ OPENAFLOW_API_PORT: '3110' }, 'release', 5123)).toEqual({ port: 3110, fallback: false })
  for (const bad of ['abc', '0', '70000', ' 3110', '-1']) {
    expect(() => wantedPort({ OPENAFLOW_API_PORT: bad }, 'release')).toThrow(/OPENAFLOW_API_PORT/)
  }
})

describe('openWithFallback', () => {
  test.each(['EADDRINUSE', 'EACCES'])('falls back when the preferred port is unavailable (%s)', async (code) => {
    const { calls, open } = opener(failure(code))
    await expect(openWithFallback({ port: 5123, fallback: true }, open)).resolves.toBe('open on 0')
    expect(calls).toEqual([5123, 0])
  })

  test('a failure of the fallback itself rejects', async () => {
    const second = failure('EMFILE')
    const { calls, open } = opener(failure('EADDRINUSE'), second)
    await expect(openWithFallback({ port: 5123, fallback: true }, open)).rejects.toBe(second)
    expect(calls).toEqual([5123, 0])
  })

  test('no fallback', async () => {
    // Another listen error rejects as it is, with fallback on or off.
    for (const fallback of [true, false]) {
      const other = failure('EADDRNOTAVAIL')
      const { calls, open } = opener(other)
      await expect(openWithFallback({ port: 5123, fallback }, open)).rejects.toBe(other)
      expect(calls).toEqual([5123])
    }
    // A strict port that is busy or refused rejects naming the variable and the port.
    for (const code of ['EADDRINUSE', 'EACCES']) {
      const { calls, open } = opener(failure(code))
      await expect(openWithFallback({ port: 3110, fallback: false }, open)).rejects.toThrow(/OPENAFLOW_API_PORT.*3110/)
      expect(calls).toEqual([3110])
    }
  })
})
