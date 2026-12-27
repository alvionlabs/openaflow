// What every run store must do, whatever its database. A provider's test calls it with a way to open its store.

import { beforeEach, describe, expect, test } from 'vitest'
import type { RunStore, StoredRun } from './run-store.ts'

/** `place`: gives a new, empty place for a store, as a function that opens it. Each call opens the same place again. */
export function runStoreSuite(place: () => Promise<(o: { writable: boolean }) => Promise<RunStore>>): void {
  const A = '11111111-1111-4111-8111-111111111111'
  const B = '22222222-2222-4222-8222-222222222222'
  const C = '33333333-3333-4333-8333-333333333333'
  const run = (id: string, startedAt: number, more: Partial<StoredRun> = {}): StoredRun => ({ id, repoPath: '/repos/one', kind: 'work', startedAt, sessions: [], ...more })

  let open: Awaited<ReturnType<typeof place>>
  beforeEach(async () => {
    open = await place()
  })

  /** Closes the store and answers what a new one on the same place lists. */
  const reopened = async (store: RunStore) => {
    await store.close()
    const next = await open({ writable: true })
    try {
      return await next.list()
    } finally {
      await next.close()
    }
  }

  describe('keeps runs', () => {
    test('runs and their sessions are there after a close and an open, oldest first', async () => {
      const store = await open({ writable: true })
      expect(store.status()).toEqual({ state: 'ok' })
      expect(await store.list()).toEqual([])
      expect(await store.imported()).toBe(false)
      await store.apply([
        { do: 'add', run: run(B, 2_000, { kind: 'talk', sessions: ['s3', 's1'], fromStart: true, name: 'a talk', nameFrom: 'text' }) },
        { do: 'add', run: run(A, 1_000.5, { ref: 'alpha', sessions: ['s1'] }) },
      ])
      await store.apply([
        { do: 'set', id: B, fields: { kind: 'work', name: "it's “named” 名", nameFrom: 'user', ref: 'task-x', state: 'running' } },
        // A field left out, or undefined, stays as it is.
        { do: 'set', id: B, fields: { name: undefined, state: 'needs-you' } },
        { do: 'link', id: A, session: 's2' },
        { do: 'link', id: A, session: 's1' },
        // In both runs, `s9` takes the place of `s1`.
        { do: 'relink', from: 's1', to: 's9' },
        { do: 'relink', from: 's9', to: 's9' },
        { do: 'relink', from: 'nobody', to: 's8' },
        { do: 'mark-imported' },
      ])
      const want = [
        run(A, 1_000.5, { ref: 'alpha', sessions: ['s9', 's2'] }),
        run(B, 2_000, { sessions: ['s3', 's9'], fromStart: true, name: "it's “named” 名", nameFrom: 'user', ref: 'task-x', state: 'needs-you' }),
      ]
      expect(await store.list()).toEqual(want)
      expect(await reopened(store)).toEqual(want)

      const again = await open({ writable: true })
      expect(await again.imported()).toBe(true)
      // A run that already has the new session holds it once.
      await again.apply([{ do: 'relink', from: 's2', to: 's9' }])
      expect((await again.list())[0]!.sessions).toEqual(['s9'])
      await again.close()
      await again.close()
      await expect(again.list()).rejects.toThrow()
    })

    test('changes that fail halfway leave nothing, and the next ones work', async () => {
      const store = await open({ writable: true })
      await store.apply([{ do: 'add', run: run(A, 1_000, { name: 'first', sessions: ['s1'] }) }])
      const before = await store.list()
      const good = [{ do: 'add', run: run(B, 2_000, { sessions: ['s2'] }) }, { do: 'set', id: A, fields: { name: 'second' } }, { do: 'relink', from: 's1', to: 's3' }, { do: 'mark-imported' }] as const
      for (const bad of [{ do: 'set', id: C, fields: { name: 'x' } }, { do: 'link', id: C, session: 's' }, { do: 'fold', id: A, into: C }, { do: 'fold', id: A, into: A }, { do: 'add', run: run(A, 1) }] as const) {
        await expect(store.apply([...good, bad]), JSON.stringify(bad)).rejects.toThrow()
        // The caller's mistake, not the store's.
        expect(store.status()).toEqual({ state: 'ok' })
        expect(await store.list()).toEqual(before)
      }
      expect(await store.imported()).toBe(false)
      await store.apply([...good])
      expect((await reopened(store)).map((r) => [r.name, r.sessions])).toEqual([['second', ['s3']], [undefined, ['s2']]])
    })

    test('a folded run is listed only as an id of the run it joined, and a removed one is gone', async () => {
      const store = await open({ writable: true })
      await store.apply([
        { do: 'add', run: run(A, 1_000, { sessions: ['s1', 's2'] }) },
        { do: 'add', run: run(B, 2_000, { sessions: ['s2', 's3'] }) },
        { do: 'add', run: run(C, 3_000, { ref: 'alpha', sessions: ['s4'] }) },
        { do: 'fold', id: A, into: B },
        { do: 'fold', id: B, into: C },
      ])
      expect(await store.list()).toEqual([run(C, 3_000, { ref: 'alpha', sessions: ['s4', 's2', 's3', 's1'], was: [A, B] })])
      await expect(store.apply([{ do: 'set', id: A, fields: { name: 'x' } }])).rejects.toThrow()
      await store.apply([{ do: 'remove', id: C }, { do: 'remove', id: C }])
      expect(await reopened(store)).toEqual([])
    })
  })

  describe('read-only', () => {
    test("a read-only store changes nothing, and sees another server's change", async () => {
      const reader = await open({ writable: false })
      expect(await reader.list()).toEqual([])
      expect(await reader.imported()).toBe(false)
      expect(reader.status()).toEqual({ state: 'ok' })

      const writer = await open({ writable: true })
      expect(await reader.list()).toEqual([])
      await writer.apply([{ do: 'add', run: run(A, 1_000, { sessions: ['s1'] }) }, { do: 'mark-imported' }])
      expect(await reader.list()).toEqual([run(A, 1_000, { sessions: ['s1'] })])
      expect(await reader.imported()).toBe(true)

      await expect(reader.apply([{ do: 'remove', id: A }])).rejects.toThrow()
      expect(await writer.list()).toHaveLength(1)
      await reader.close()
      await writer.close()
    })
  })
}
