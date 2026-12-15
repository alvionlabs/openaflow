import { afterEach, describe, expect, it, vi } from 'vitest'
import { RELOAD } from './actions-client.ts'
import { createReloadFlag } from './reload-flag.ts'
import { createViewLinks, LINK_LIMIT_MS, OPEN_FAILED } from './view-client.ts'

const ID = '0123456789abcdef0123456789abcdef'
const token = () => 'tok-1'
const answer = (body: unknown, status = 200) => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status })

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('view link', () => {
  it('posts exactly {repoId, stateDir} to /api/view with the token, and gives the id', async () => {
    const fetchFn = vi.fn<typeof fetch>(async () => answer({ id: ID }))
    const link = createViewLinks({ fetch: fetchFn, token })
    await expect(link('e--a', '.openaflow/workflows/pod/state')).resolves.toEqual({ ok: true, id: ID })
    expect(fetchFn).toHaveBeenCalledTimes(1)
    const [url, init] = fetchFn.mock.calls[0]!
    expect(url).toBe('/api/view')
    expect(init?.method).toBe('POST')
    expect(JSON.parse(String(init?.body))).toStrictEqual({ repoId: 'e--a', stateDir: '.openaflow/workflows/pod/state' })
    const headers = (init?.headers ?? {}) as Record<string, string>
    expect(headers['X-OpenAFlow-Token']).toBe('tok-1')
    expect(headers['Content-Type']).toBe('application/json')
  })

  it('asks once per repo and state folder: the same pair again, even at once, sends nothing new', async () => {
    const fetchFn = vi.fn<typeof fetch>(async () => answer({ id: ID }))
    const link = createViewLinks({ fetch: fetchFn, token })
    const [a, b] = await Promise.all([link('e--a', 'pod-docs'), link('e--a', 'pod-docs')])
    expect(a).toEqual({ ok: true, id: ID })
    expect(b).toEqual({ ok: true, id: ID })
    await link('e--a', 'pod-docs')
    expect(fetchFn).toHaveBeenCalledTimes(1)
    // Another folder, or another repo with the same folder, is another link.
    await link('e--a', '.openaflow/workflows/x/state')
    await link('e--b', 'pod-docs')
    expect(fetchFn).toHaveBeenCalledTimes(3)
  })

  it('a pair that joins into the same text stays two links', async () => {
    const fetchFn = vi.fn<typeof fetch>(async () => answer({ id: ID }))
    const link = createViewLinks({ fetch: fetchFn, token })
    await link('a b', 'c')
    await link('a', 'b c')
    expect(fetchFn).toHaveBeenCalledTimes(2)
  })

  it('403 bad token gives the reload words and sets the reload flag', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const flag = createReloadFlag()
    const link = createViewLinks({ fetch: async () => answer({ error: 'bad token' }, 403), token, flag })
    await expect(link('e--a', 'pod-docs')).resolves.toEqual({ ok: false, message: RELOAD, reload: true })
    expect(flag.get()).toBe(true)
  })

  it('no token on the page: nothing is sent, the reload words, and the flag is set', async () => {
    const flag = createReloadFlag()
    const fetchFn = vi.fn<typeof fetch>(async () => answer({ id: ID }))
    const link = createViewLinks({ fetch: fetchFn, token: () => null, flag })
    await expect(link('e--a', 'pod-docs')).resolves.toEqual({ ok: false, message: RELOAD, reload: true })
    expect(fetchFn).not.toHaveBeenCalled()
    expect(flag.get()).toBe(true)
  })

  it('404, another refusal, a network error, or a bad answer gives the try-again words, and leaves the flag', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const flag = createReloadFlag()
    const replies: (() => Promise<Response>)[] = [
      async () => answer({ error: 'no state folder' }, 404),
      async () => answer({ error: 'not on the board' }, 404),
      async () => answer({ error: 'forbidden origin' }, 403),
      async () => answer({ error: 'bad request' }, 400),
      async () => answer({ error: 'ambiguous repo' }, 409),
      async () => answer('', 502),
      async () => answer('not json'),
      async () => answer({ id: ID.slice(1) }),
      async () => answer({ id: ID.toUpperCase() }),
      async () => answer({ id: `${ID}/../x` }),
      async () => answer({}),
      async () => {
        throw new TypeError('Failed to fetch')
      },
    ]
    for (const reply of replies) {
      const link = createViewLinks({ fetch: reply, token, flag })
      await expect(link('e--a', 'pod-docs')).resolves.toEqual({ ok: false, message: OPEN_FAILED })
    }
    expect(flag.get()).toBe(false)
    // The exact cause goes to the console.
    expect(warn).toHaveBeenCalled()
  })

  it('a failure is not kept: Try again asks again and can get the id', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    let up = false
    const fetchFn = vi.fn<typeof fetch>(async () => (up ? answer({ id: ID }) : answer({ error: 'not on the board' }, 404)))
    const link = createViewLinks({ fetch: fetchFn, token })
    await expect(link('e--a', 'pod-docs')).resolves.toEqual({ ok: false, message: OPEN_FAILED })
    up = true
    await expect(link('e--a', 'pod-docs')).resolves.toEqual({ ok: true, id: ID })
    await link('e--a', 'pod-docs')
    expect(fetchFn).toHaveBeenCalledTimes(2)
  })

  it('no answer within the limit gives the try-again words', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.useFakeTimers()
    const hung: typeof fetch = (_url, init) =>
      new Promise((_resolve, reject) => init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError'))))
    const link = createViewLinks({ fetch: hung, token })
    const result = link('e--a', 'pod-docs')
    await vi.advanceTimersByTimeAsync(LINK_LIMIT_MS - 1)
    let settled = false
    void result.then(() => (settled = true))
    await vi.advanceTimersByTimeAsync(0)
    expect(settled).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    await expect(result).resolves.toEqual({ ok: false, message: OPEN_FAILED })
  })
})
