import { afterEach, describe, expect, it, vi } from 'vitest'
import type { BoardRepo, RemoveRepoResult, RunSummary } from '@openaflow/model'
import { NEED_RELOAD, RESTARTED, UNREACHABLE, type ActionReply } from '../../../actions-client.ts'
import { INITIAL, REMOVE_ERRORS, confirmView, createRemoveFlow, hashAfterRemove, navigateAfterRemove, reduce, removeTarget, repoOfRun, type Post, type RemoveEvent, type RemoveState, type RemoveTarget } from './remove-flow.ts'

const A: RemoveTarget = { repoId: 'ra', name: 'alpha-repo', path: 'C:/code/alpha-repo', isRegistered: true, goes: [], stays: [], runs: 2, returnTo: 'run-menu-trigger' }
const B: RemoveTarget = { repoId: 'rb', name: 'beta-repo', path: 'C:/code/beta-repo', isRegistered: true, goes: [], stays: [], runs: 1, returnTo: 'run-menu-trigger' }

type Call = { path: string; body: object; resolve: (r: ActionReply<unknown>) => void }

function setup() {
  const calls: Call[] = []
  const post: Post = <T,>(path: string, body: object) =>
    new Promise<ActionReply<T>>((resolve) => calls.push({ path, body, resolve: resolve as (r: ActionReply<unknown>) => void }))
  const seen: RemoveState[] = []
  const removed: RemoveTarget[] = []
  const done: [RemoveTarget, string | undefined][] = []
  const flow = createRemoveFlow(
    (s) => seen.push(s),
    (t, after) => {
      removed.push(t)
      done.push([t, after])
    },
    post,
  )
  const tick = () => new Promise((r) => setTimeout(r, 0))
  const answer = async (i: number, reply: ActionReply<unknown>) => {
    expect(calls[i], `request ${i} was sent`).toBeDefined()
    calls[i]!.resolve(reply)
    await tick()
  }
  return { flow, calls, seen, removed, done, answer }
}

const ok: ActionReply<RemoveRepoResult> = { ok: true, data: { outcome: 'removed', path: A.path, logged: true } }
const refused = (message: string, status = 404): ActionReply<RemoveRepoResult> => ({ ok: false, status, message })

describe('remove flow', () => {
  it('opens a confirm, and Cancel (or Escape, which the dialog sends as cancel) closes it without a request', () => {
    const t = setup()
    t.flow.open(A)
    expect(t.flow.state()).toMatchObject({ kind: 'confirm', target: A })
    t.flow.cancel()
    expect(t.flow.state().kind).toBe('idle')
    expect(t.calls).toEqual([])
    expect(t.removed).toEqual([])
  })

  it('Remove posts the repo id once, then closes and reports the removal', async () => {
    const t = setup()
    t.flow.open(A)
    t.flow.remove()
    t.flow.remove()
    expect(t.flow.state().kind).toBe('removing')
    expect(t.calls.map((c) => [c.path, c.body])).toEqual([['remove-repo', { repoId: 'ra', path: A.path, claims: [], kept: [] }]])
    await t.answer(0, ok)
    expect(t.flow.state().kind).toBe('idle')
    expect(t.removed).toEqual([A])
  })

  it('keeps the next-run hash planned when Remove was pressed, though the runs and the selection change before the reply', async () => {
    const run = (repoId: string, name: string, plan: string): RunSummary => ({ repoId, repo: name, plan, where: '', state: 'idle' }) as RunSummary
    const before = [run('rb', 'beta-repo', 'one'), run('ra', 'alpha-repo', 'x'), run('rc', 'gamma', 'two')]
    const t = setup()
    t.flow.open(A)
    t.flow.remove(hashAfterRemove(before, before[1], A))
    // The new Board reaches the page first: A's run is gone and the page fell back to the first run.
    const after = [before[0]!, before[2]!]
    expect(hashAfterRemove(after, after[0], A)).toBeUndefined()
    await t.answer(0, ok)
    expect(t.done).toEqual([[A, '#/rc/two']])
  })

  it('Cancel and Escape do nothing while the remove runs', async () => {
    const t = setup()
    t.flow.open(A)
    t.flow.remove()
    t.flow.cancel()
    t.flow.open(B)
    expect(t.flow.state()).toMatchObject({ kind: 'removing', target: A })
    await t.answer(0, ok)
    expect(t.removed).toEqual([A])
  })

  it('a refusal stays open with the reason, and Remove can be tried again', async () => {
    const t = setup()
    t.flow.open(A)
    // The next run is planned already, and a refusal must not go there.
    t.flow.remove('#/rc/two')
    await t.answer(0, refused('config unreadable', 500))
    expect(t.flow.state()).toMatchObject({ kind: 'error', target: A })
    expect(confirmView(t.flow.state())?.error).toBe("Can't read config.json. Please fix it and try again")
    expect(t.removed).toEqual([])
    t.flow.remove()
    expect(t.calls).toHaveLength(2)
    await t.answer(1, ok)
    expect(t.removed).toEqual([A])
  })

  it('a reply for a confirm that was closed and opened again is dropped', () => {
    // The flow gets one reply per request, so the late second one goes straight to the reducer.
    const late: RemoveEvent = { type: 'removed', seq: 1, reply: ok }
    const steps = (s: RemoveState, ...events: RemoveEvent[]) => events.reduce(reduce, s)
    const refusal: RemoveEvent = { type: 'removed', seq: 1, reply: refused('config unwritable', 500) }
    const again = steps(INITIAL, { type: 'open', target: A }, { type: 'remove' }, refusal, { type: 'cancel' }, { type: 'open', target: B })
    expect(again).toMatchObject({ kind: 'confirm', target: B })
    expect(reduce(again, late)).toBe(again)
    // Also once B's own remove runs: only the reply to that request ends it.
    const removing = steps(again, { type: 'remove' })
    expect(removing).toMatchObject({ kind: 'removing', seq: 2, target: B })
    expect(reduce(removing, late)).toBe(removing)
    expect(reduce(removing, { ...late, seq: 2 }).kind).toBe('idle')
  })
})

describe('error text', () => {
  afterEach(() => vi.restoreAllMocks())
  const failWith = async (message: string, status: number) => {
    const t = setup()
    t.flow.open(A)
    t.flow.remove()
    await t.answer(0, refused(message, status))
    return t
  }

  it('each route word maps to its text', async () => {
    const words: [string, number, string][] = [
      ['not registered', 404, 'This repo is already gone'],
      ['not on the board', 404, 'This repo is already gone'],
      ['config unreadable', 500, "Can't read config.json. Please fix it and try again"],
      ['config unwritable', 500, "Couldn't save that. Please try again"],
      ['ambiguous repo', 409, 'Two repos share this id, so nothing changed'],
      ['claims changed', 409, 'Its port claims changed just now. Please cancel and try again'],
      ['claims unwritable', 500, "Couldn't delete a port claim. Please cancel and try again"],
    ]
    for (const [word, status, text] of words) expect(confirmView((await failWith(word, status)).flow.state())!.error, word).toBe(text)
  })

  it('an unknown word, HTTP 500, or no answer shows the try-again text and sends the raw word and status to the console, once', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    for (const [word, status] of [['something new', 418], ['HTTP 500', 500], [UNREACHABLE, 0], ['forbidden origin', 403], ['constructor', 400]] as const) {
      warn.mockClear()
      const t = await failWith(word, status)
      expect(confirmView(t.flow.state())!.error, word).toBe('Something went wrong. Please try again')
      confirmView(t.flow.state())
      expect(warn, word).toHaveBeenCalledTimes(1)
      expect(warn.mock.calls[0]![0]).toContain(`HTTP ${status}`)
      expect(warn.mock.calls[0]![0]).toContain(word)
    }
  })

  it('a dead or missing token asks for a reload; it and a known word write nothing to the console', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    for (const word of [RESTARTED, NEED_RELOAD]) expect(confirmView((await failWith(word, 403)).flow.state())!.error).toBe('Reload, then try again')
    await failWith('not registered', 404)
    expect(warn).not.toHaveBeenCalled()
  })

  it('no message ends with a period', () => {
    for (const text of [...REMOVE_ERRORS.values(), 'Something went wrong. Please try again', 'Reload, then try again']) expect(text, text).not.toMatch(/\.$/)
    expect(REMOVE_ERRORS.size).toBe(7)
  })
})

describe('dialog view', () => {
  it('has the heading, the detail, and the path as the Folder detail', () => {
    const v = confirmView({ kind: 'confirm', seq: 1, target: A })!
    expect(v).toEqual({
      heading: 'Remove alpha-repo?',
      detail: 'The board stops watching this folder. No files change.',
      details: [{ label: 'Folder', value: A.path }],
      confirmLabel: 'Remove',
      busy: false,
      returnFocusTo: 'run-menu-trigger',
    })
    expect(confirmView({ kind: 'idle', seq: 0 })).toBeUndefined()
  })

  it('a repo that is only registered has no runs line, whatever its run count', () => {
    expect(confirmView({ kind: 'confirm', seq: 1, target: B })!.notes).toBeUndefined()
    expect(confirmView({ kind: 'confirm', seq: 1, target: { ...A, runs: 0 } })!.notes).toBeUndefined()
  })

  it('names each port claim that goes, and each run that may still hold one and so keeps the repo', () => {
    const old = { portBase: 3100, name: 'Old plan' }
    const [one, two] = [{ portBase: 3200, name: 'Fix the clock' }, { portBase: 3300, name: 'Tags' }]
    const view = (over: Partial<RemoveTarget>) => confirmView({ kind: 'confirm', seq: 1, target: { ...A, ...over } })!
    const facts = (over: Partial<RemoveTarget>) => view(over).details!.slice(1).map((f) => `${f.label}: ${f.value}`)
    // All go: the repo leaves.
    expect([facts({ goes: [old] }), view({ goes: [old] }).notes!.join()]).toEqual([['Old port claim 3100: Old plan'], expect.not.stringContaining('stays')])
    // One stays, also on a repo that only claims list. The user reads it before Remove.
    for (const isRegistered of [true, false]) {
      const v = view({ isRegistered, goes: [old], stays: [one] })
      expect([v.confirmLabel, v.notes!.join()]).toEqual(['Remove', expect.stringMatching(/"Fix the clock" may still use port 3200.*stays in the sidebar/)])
    }
    expect(view({ stays: [one, two] }).notes!.join()).toMatch(/"Fix the clock" \(port 3200\) and "Tags" \(port 3300\).*stays in the sidebar/)
    // The run may be over long ago, and the app can't see it: no promise about its end.
    const unread = view({ isRegistered: false, stays: [one, two], unread: true }).notes!.join()
    expect(unread).toMatch(/docs.*"Fix the clock" \(port 3200\) and "Tags" \(port 3300\).*stays in the sidebar/)
    expect(unread).not.toContain('until')
    // Nothing would change: there is nothing to confirm.
    const none = view({ isRegistered: false, stays: [one] })
    expect([none.confirmLabel, none.notes!.join()]).toEqual([undefined, expect.stringContaining('"Fix the clock"')])
  })

  it('sends focus back to the ⋯ it was opened from', () => {
    expect(confirmView({ kind: 'confirm', seq: 1, target: { ...A, returnTo: 'run-more-#/ra/x' } })!.returnFocusTo).toBe('run-more-#/ra/x')
  })

  it('removing disables both buttons and says so', () => {
    const v = confirmView({ kind: 'removing', seq: 2, target: A })!
    expect(v.busy).toBe(true)
    expect(v.status).toBe('Removing…')
  })
})

const repo = (over: Partial<BoardRepo>): BoardRepo =>
  ({ id: 'ra', name: 'alpha-repo', path: A.path, source: 'registered', claims: [], model: { plans: [], queue: [] }, agents: [], prs: [], ...over }) as BoardRepo
const runOf = (repoId: string, name: string, plan?: string): RunSummary => ({ repoId, repo: name, ...(plan ? { plan } : {}), where: '', state: 'idle' }) as RunSummary
const ctx = (repos: BoardRepo[], runs: RunSummary[] = [runOf('ra', 'alpha-repo', 'x'), runOf('ra', 'alpha-repo', 'y')]) => ({ repos, runs, returnTo: 'run-menu-trigger' })

describe('removeTarget', () => {
  it('offers Remove for each repo, with its claims under the names that their runs have', () => {
    expect(removeTarget(repo({}), ctx([repo({})]))).toEqual(A)
    const claim = (portBase: number, plan: string, leftover?: true) => ({ portBase, repoPath: A.path, plan, ...(leftover ? { leftover } : {}) })
    const claims = [claim(3100, 'old', true), claim(3200, 'task-fix-clock', true), claim(3300, 'x'), claim(3400, 'gone-plan')]
    const model = { plans: [{ slug: 'old', title: 'Old plan' }], queue: [] } as unknown as BoardRepo['model']
    const runs = [{ ...runOf('ra', 'alpha-repo', 'x'), name: 'My run' }]
    const target = { ...A, runs: 1, goes: [{ portBase: 3100, name: 'Old plan' }, { portBase: 3200, name: 'Fix clock' }], stays: [{ portBase: 3300, name: 'My run' }, { portBase: 3400, name: 'Gone plan' }] }
    expect(removeTarget(repo({ source: 'both', claims, model }), ctx([repo({})], runs))).toEqual(target)
    expect(removeTarget(repo({ source: 'claim', claims, model }), ctx([repo({})], runs))).toEqual({ ...target, isRegistered: false })
    expect(removeTarget(repo({ source: 'claim', claims: [{ ...claim(3300, 'x'), unread: true }], model }), ctx([repo({})], runs))).toMatchObject({ unread: true })
    expect(removeTarget(undefined, ctx([]))).toBeUndefined()
  })

  it('offers Remove for a repo whose folder is gone', () => {
    expect(removeTarget(repo({ error: 'repo folder not found' }), ctx([repo({})]))).toEqual(A)
  })

  it('counts only that repo runs, and keeps where focus goes back', () => {
    const runs = [runOf('ra', 'alpha-repo', 'x'), runOf('rb', 'beta-repo', 'y'), runOf('ra', 'alpha-repo', 'z'), runOf('ra', 'alpha-repo')]
    expect(removeTarget(repo({}), { repos: [repo({})], runs, returnTo: 'run-more-#/ra/x' })).toEqual({
      ...A,
      runs: 3,
      returnTo: 'run-more-#/ra/x',
    })
  })
})

describe('hashAfterRemove', () => {
  // A run carries its repo's name, as listRuns gives it: `ra` is A (alpha-repo).
  const run = (repoId: string, plan?: string): RunSummary => runOf(repoId, repoId === 'ra' ? A.name : repoId, plan)
  const runs = [run('rb', 'one'), run('ra', 'x'), run('rc', 'two'), run('ra', 'y'), run('rd')]

  it('moves to the next run of another repo after the selected one', () => {
    expect(hashAfterRemove(runs, runs[1], A)).toBe('#/rc/two')
    expect(hashAfterRemove(runs, runs[3], A)).toBe('#/rd')
  })

  it('moves back to the nearest run before it when none comes after', () => {
    const tail = [run('rb', 'one'), run('ra', 'x')]
    expect(hashAfterRemove(tail, tail[1], A)).toBe('#/rb/one')
  })

  it('clears the hash when no run is left, so the empty state shows', () => {
    const only = [run('ra', 'x'), run('ra', 'y')]
    expect(hashAfterRemove(only, only[0], A)).toBe('')
  })

  it('stays put when a claim keeps the repo on the board, and moves on when all its claims go', () => {
    const claim = { portBase: 3100, name: 'X' }
    expect(hashAfterRemove(runs, runs[1], { ...A, stays: [claim] })).toBeUndefined()
    expect(hashAfterRemove(runs, runs[1], { ...A, goes: [claim] })).toBe('#/rc/two')
  })

  it('stays put when the open run belongs to another repo (a remove from the sidebar)', () => {
    expect(hashAfterRemove(runs, runs[0], A)).toBeUndefined()
    expect(hashAfterRemove(runs, runs[2], A)).toBeUndefined()
  })
})

describe('two repos with the same id (chess-web and chess_web)', () => {
  const dash = repo({ id: 'rx', name: 'chess-web', path: 'C:/code/chess-web' })
  const under = repo({ id: 'rx', name: 'chess_web', path: 'C:/code/chess_web' })
  const run = (name: string, plan: string): RunSummary => runOf('rx', name, plan)

  it('a run finds its own repo, not the first one with its id', () => {
    expect(repoOfRun([dash, under], run('chess_web', 'p'))).toBe(under)
    expect(repoOfRun([dash, under], run('chess-web', 'p'))).toBe(dash)
    expect(repoOfRun([dash, under], undefined)).toBeUndefined()
    expect(repoOfRun([dash], run('chess-web', 'p'))).toBe(dash)
  })

  it('Remove is not offered while the id is ambiguous, so nothing can remove the wrong repo', () => {
    expect(removeTarget(under, ctx([dash, under]))).toBeUndefined()
    expect(removeTarget(dash, ctx([dash, under]))).toBeUndefined()
    // With the sibling gone, the confirm names the selected run's repo.
    const t = removeTarget(repoOfRun([under], run('chess_web', 'p')), ctx([under], [run('chess_web', 'p')]))!
    expect(confirmView({ kind: 'confirm', seq: 1, target: t })!.heading).toBe('Remove chess_web?')
  })

  it('hashAfterRemove keeps the sibling run that shares the id', () => {
    const runs = [run('chess-web', 'a'), run('chess_web', 'b')]
    const target: RemoveTarget = { ...A, repoId: 'rx', name: 'chess-web', path: dash.path }
    expect(hashAfterRemove(runs, runs[0], target)).toBe('#/rx/b')
  })
})

describe('navigateAfterRemove: where the page goes when the reply comes', () => {
  const run = (repoId: string, name: string, plan: string): RunSummary => ({ repoId, repo: name, plan, where: '', state: 'idle' }) as RunSummary
  const removed = run('ra', 'alpha-repo', 'x')
  const planned = run('rc', 'gamma', 'two')
  const other = run('rb', 'beta-repo', 'one')

  it('the plain path: the page still shows the removed repo run, so it goes to the planned run', () => {
    expect(navigateAfterRemove(removed, A, '#/rc/two')).toBe('#/rc/two')
  })

  it('the Board-first path: the page already fell back to the planned run, so it goes (stays) there', () => {
    expect(navigateAfterRemove(planned, A, '#/rc/two')).toBe('#/rc/two')
  })

  it('no run on the page: it goes to the planned hash', () => {
    expect(navigateAfterRemove(undefined, A, '')).toBe('')
  })

  it('the user opened another run during the request: the page stays on their choice', () => {
    expect(navigateAfterRemove(other, A, '#/rc/two')).toBeUndefined()
  })

  it('nothing planned: nowhere to go', () => {
    expect(navigateAfterRemove(removed, A, undefined)).toBeUndefined()
  })
})

