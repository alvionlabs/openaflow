// What every run store must do, whatever its database. A provider's test calls it with a way to open its store.

import type { CardFlow } from '@openaflow/model'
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

    test('the other plans and branches of a run, in the order they came', async () => {
      const store = await open({ writable: true })
      await store.apply([{ do: 'add', run: run(A, 1_000, { ref: 'feature/x' }) }, { do: 'add', run: run(B, 2_000, { ref: 'task-y' }) }])
      for (const [name, isBranch] of [['feature/x', true], ['task-z'], ['alpha'], ['task-z']] as const) await store.apply([{ do: 'attach', id: A, name, ...(isBranch ? { isBranch } : {}) }])
      await expect(store.apply([{ do: 'attach', id: C, name: 'task-z' }])).rejects.toThrow()
      const want = [run(A, 1_000, { ref: 'feature/x', names: [{ name: 'feature/x', isBranch: true }, { name: 'task-z' }, { name: 'alpha' }] }), run(B, 2_000, { ref: 'task-y' })]
      const reader = await open({ writable: false })
      expect(await reader.list()).toEqual(want)
      await reader.close()
      expect(await reopened(store)).toEqual(want)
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

  test('a change that follows from what was listed is refused once another server changed the runs', async () => {
    const [one, two] = [await open({ writable: true }), await open({ writable: true })]
    const add = (id: string, at: number) => [{ do: 'add' as const, run: run(id, at, { sessions: ['s1'] }) }]
    const seen = [await one.list(), await two.list()]
    expect(await one.apply(add(A, 1_000), seen[0])).toBe(true)
    expect(await two.apply([...add(B, 2_000), { do: 'mark-imported' }], seen[1])).toBe(false)
    expect([await two.list(), await two.imported(), two.status()]).toEqual([[run(A, 1_000, { sessions: ['s1'] })], false, { state: 'ok' }])

    // Each kind of change counts, also one that adds no run. Read again, it goes through.
    for (const change of [{ do: 'link', id: A, session: 's2' }, { do: 'attach', id: A, name: 'task-x' }, { do: 'archive', id: A, at: 5, by: 'user' }] as const) {
      const before = await two.list()
      expect(await one.apply([change])).toBe(true)
      expect(await two.apply(add(B, 2_000), before), change.do).toBe(false)
    }
    expect(await two.apply(add(B, 2_000), await two.list())).toBe(true)
    expect((await one.list()).map((r) => r.id)).toEqual([A, B])
    await one.close()
    await two.close()
  })

  test('the end of a run', async () => {
    const flow = { slots: [], edges: [] } as unknown as CardFlow
    const record = (name: string) => ({ name, about: 'Task', left: ['the local branch task-x'], pr: { number: 7 } })
    let store = await open({ writable: true })
    await store.apply([
      { do: 'add', run: run(A, 1_000, { ref: 'task-x', sessions: ['s1'], name: 'first' }) },
      { do: 'add', run: run(B, 2_000) },
      { do: 'add', run: run(C, 3_000, { name: 'mine' }) },
      { do: 'finish', id: A, at: 5_000, record: { ...record('first'), flow } },
      { do: 'archive', id: C, at: 6_000.5, by: 'user', record: { ...record('mine'), flow } },
      // Nobody knows more of it than that it ended.
      { do: 'archive', id: B, at: 6_000, by: 'user' },
    ])
    const [first, second, third] = [
      run(A, 1_000, { ref: 'task-x', sessions: ['s1'], name: 'first', finishedAt: 5_000, record: record('first') }),
      run(B, 2_000, { archivedAt: 6_000, archivedBy: 'user' }),
      run(C, 3_000, { name: 'mine', archivedAt: 6_000.5, archivedBy: 'user', record: record('mine') }),
    ]
    expect(await reopened(store)).toEqual([first, second, third])

    // It goes with what was saved when it finished. A name that the user gave later is in it too.
    store = await open({ writable: true })
    expect([await store.flow(A), await store.flow(B), await store.flow('nobody')]).toEqual([flow, undefined, undefined])
    await store.apply([{ do: 'set', id: A, fields: { name: 'better' } }, { do: 'archive', id: A, at: 7_000, by: 'finish' }])
    const gone = { ...first!, name: 'better', record: record('better'), archivedAt: 7_000, archivedBy: 'finish' as const }
    expect((await reopened(store))[0]).toEqual(gone)
    store = await open({ writable: true })
    expect(await store.flow(A)).toEqual(flow)
    await store.apply([{ do: 'seen', id: A }])
    expect((await reopened(store))[0]).toEqual({ ...gone, seen: true })

    // Back in the list, with its record, and archived again.
    store = await open({ writable: true })
    await store.apply([{ do: 'restore', id: C }])
    expect((await store.list())[2]).toEqual(run(C, 3_000, { name: 'mine', record: record('mine') }))
    await store.apply([{ do: 'archive', id: C, at: 8_000, by: 'user', record: record('again') }])
    expect((await store.list())[2]).toEqual({ ...third, archivedAt: 8_000, record: record('again') })
    expect(await store.flow(C)).toBeUndefined()
    // A finished run that goes on is live, as if it never ended.
    await store.apply([{ do: 'restore', id: A }])
    expect((await store.list())[0]).toEqual({ ...run(A, 1_000, { ref: 'task-x', sessions: ['s1'], name: 'better', record: record('better') }) })
    for (const bad of [{ do: 'finish', id: 'nobody', at: 1, record: record('x') }, { do: 'archive', id: 'nobody', at: 1, by: 'user' }, { do: 'restore', id: 'nobody' }] as const) await expect(store.apply([bad]), bad.do).rejects.toThrow()
    const reader = await open({ writable: false })
    expect(await reader.list()).toEqual(await store.list())
    await reader.close()
    await store.close()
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
