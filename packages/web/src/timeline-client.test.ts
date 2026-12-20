import { describe, expect, it } from 'vitest'
import { fetchJsonVia } from './timeline-client.ts'

describe('fetchJsonVia', () => {
  it('asks for a fresh copy, never the cache: each Board event must fetch the new timeline', async () => {
    const inits: (RequestInit | undefined)[] = []
    const reply = await fetchJsonVia(async (_url, init) => {
      inits.push(init)
      return new Response(JSON.stringify({ n: 1 }), { status: 200 })
    })('/api/agents/r/a1/timeline')
    expect(inits).toEqual([{ cache: 'no-store' }])
    expect(reply).toEqual({ status: 200, body: { n: 1 } })
  })

  it('keeps no body from a reply that is not 2xx', async () => {
    const reply = await fetchJsonVia(async () => new Response(JSON.stringify({ error: 'not found' }), { status: 404 }))('/api/agents/r/a1/timeline')
    expect(reply).toEqual({ status: 404, body: undefined })
  })
})
