import { afterEach, describe, expect, it, vi } from 'vitest'
import { openBoardStream } from './board-client.ts'
import { PROBE_EVERY_MS, type StreamState } from './board-stream.ts'

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

/** The browser build: no preload, an EventSource that stays open with no event, and a fetch the test answers. */
function browserBuild(healthOk: boolean) {
  const streams: string[] = []
  const fetched: string[] = []
  vi.stubGlobal('window', {})
  vi.stubGlobal(
    'EventSource',
    class {
      constructor(url: string) {
        streams.push(url)
      }
      addEventListener() {}
      close() {}
    },
  )
  vi.stubGlobal('fetch', async (url: string) => {
    fetched.push(url)
    return { ok: healthOk } as Response
  })
  return { streams, fetched }
}

describe('openBoardStream', () => {
  it('opens /api/events and checks /api/health while the stream is open', async () => {
    vi.useFakeTimers()
    const page = browserBuild(true)
    const s = openBoardStream(() => {}, () => {})
    expect(page.streams).toEqual(['/api/events'])
    await vi.advanceTimersByTimeAsync(PROBE_EVERY_MS)
    expect(page.fetched).toEqual(['/api/health'])
    s.stop()
  })

  it('reads lost when the health check fails, though the stream still looks open', async () => {
    vi.useFakeTimers()
    browserBuild(false)
    const states: StreamState[] = []
    const s = openBoardStream(() => {}, (st) => states.push(st))
    await vi.advanceTimersByTimeAsync(PROBE_EVERY_MS)
    expect(states).toEqual(['connecting', 'lost'])
    s.stop()
  })
})
